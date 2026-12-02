// Multimode Filter: a resonant filter for tone and movement, with an LFO (one of the Orbiter's nine,
// ps_synth.lib's bank, read the no-jump way and in stereo by Phase or Spin) and an envelope follower
// moving its cutoff.
// Spec: ps-fe/planning/audio-modules/audio-effects/multimodeFilter/SPEC.md
//
// Two circuits, both always running (the cost is flat, spec §5):
//   Clean  — a TPT state-variable stage (Zavalishin, the same core as filters.dsp),
//            whose low-pass, band-pass and high-pass taps are weighted per type, so
//            Morph is a crossfade of the taps and the stage never changes. 24 dB
//            runs the weighted output through a second stage at Q 0.71.
//   Ladder — a four-pole transistor ladder: zero-delay feedback solved per sample,
//            then tanh on the stage input, so it self-oscillates near 100 % and
//            stays bounded. 12 dB taps the second pole, 24 dB the fourth.
// The modulation sum is per sample, in octaves (spec §3):
//   cutoff · 2^(lfoAmount/2 · lfo(t) + envAmount · env(t)), per channel.
// Smoothing lives here, never in the host (MDS §4).
//
// Per sample it calls no transcendental function: in wasm each one is a call out to
// JavaScript, and a moving cutoff would need a tan, a pow and more per sample per channel.
// Curves of a knob's value (dB → gain, resonance → Q) run before its smoothing, once per
// block; the cutoff's tan(π·2^oct/SR), the LFO's sine and the ladder's tanh come from a
// table or a rational curve.
declare name "multimodeFilter";
declare author "Plantasia Space";
declare version "1.3.0";

import("stdfaust.lib");
fi2 = library("ps_filters.lib");
syn = library("ps_synth.lib");

// Enum values are option indices, in the manifest's order. Type is structural: it only
// moves on explicit edits (locked while a voice plays). Model and Slope are live
// switches, gliding like the modulators' (below).
type        = hslider("type", 0, 0, 4, 1);          // 0 LP · 1 HP · 2 BP · 3 Notch · 4 Morph
model       = hslider("model", 0, 0, 1, 1) : gate;  // 0 Clean · 1 Ladder
slope       = hslider("slope", 0, 0, 1, 1) : gate;  // 0 = 12 dB/oct · 1 = 24 dB/oct

// Live. The cutoff is smoothed in octaves, so a sweep moves evenly across the range.
cutoffOct   = hslider("cutoff", 20000, 20, 20000, 1) : log : /(log(2)) : si.smoo;
resonanceIn = hslider("resonance", 0, 0, 100, 1) / 100;
resonance   = resonanceIn : si.smoo;
morph       = hslider("morph", 0, 0, 1, 0.01) : si.smoo;
drive       = hslider("drive", 0, 0, 24, 0.5) : ba.db2linear : si.smoo;
lfoAmount   = hslider("lfoAmount", 2, 0, 8, 0.1) : si.smoo;
lfoInput    = hslider("lfoInput", 0, 0, 8, 1);      // the LFO it reads, 0 … 8: LFO 1 X … 3 Z
lfoPhase    = hslider("lfoPhase", 0, 0, 360, 1) / 360 : si.smoo;
lfoSpin     = hslider("lfoSpin", 0, 0, 50, 0.5) / 100 : si.smoo;
envAmount   = hslider("envAmount", 3, -8, 8, 0.1) : si.smoo;
envFull     = hslider("envSensitivity", -20, -40, 0, 0.5) : ba.db2linear : si.smoo;
envAttack   = hslider("envAttack", 10, 1, 500, 1) / 1000;
envRelease  = hslider("envRelease", 200, 10, 2000, 1) / 1000;
mix         = hslider("mix", 100, 0, 100, 0.01) / 100 : si.smoo;
trim        = hslider("trim", 0, -24, 12, 0.01) : ba.db2linear : si.smoo;

// Live switches: both modulators always run, so Off / On only gates their depth; both
// circuits and both slopes always run, so Model and Slope blend one into the other. Each
// glides instead of stepping, so a switch flipped while a voice plays never clicks.
// Not si.smoo: its time constant is about 23 ms (95 % in about 70 ms), a lag you hear
// on a switch. A 5 ms one-pole settles 95 % in about 15 ms: quick enough to feel instant,
// slow enough that the cutoff glides to its new place rather than jumping there.
gate = si.smooth(ba.tau2pole(0.005));
// A switch's two sides, a to b as it goes 0 → 1.
blend(w, a, b) = a + (b - a) * w;
lfoOn       = hslider("lfoOn", 0, 0, 1, 1) : gate;
envEnabled  = hslider("envEnabled", 0, 0, 1, 1) : gate;

K2 = 1 / 0.7071;                  // the 24 dB Clean second stage: Q 0.71
// The cutoff's range and curves are ps_filters.lib's (shared with the Subtractive Synth).
O_MIN = fi2.O_MIN;
oMax = fi2.oMax;
lerpTable = fi2.lerpTable;
gAt = fi2.gAt;

// ── Modulators ──────────────────────────────────────────────────────────────

// The LFO, −1 … +1 at its Depth, per channel: the left at its phase, the right Phase later, or with
// Spin above 0 on its own phasor at the LFO's own rate · (1 + Spin) (landed on the left's, then
// free): the LFO's rate, not the left's speed, which runs faster or slower while it is pulled onto
// its seconds or the beat. A random Shape draws per channel: Phase and Spin make the stereo.
lfos = syn.glide(lfoInput) : \(ph, cy, inc).(at(ph, cy, inc), right(ph, cy, inc))
with {
  at(ph, cy, inc) = syn.glideAt(lfoInput, ph, cy, inc);
  spun = syn.glideRate(lfoInput) * (1 + lfoSpin);
  right(ph, cy, inc) = select2(lfoSpin > 0, at(ph + lfoPhase, cy, inc), syn.track(1 - 1', 1, 0, spun, cy, ph) : \(p, c).(at(p, c, spun)));
};

// The follower listens to the module's own input, summed to mono.
follower(xl, xr) = abs(xl + xr) * 0.5 : an.amp_follower_ud(envAttack, envRelease) : /(envFull) : min(1);

// ── Circuits ────────────────────────────────────────────────────────────────

// The output weights of the Clean stage's low-pass, band-pass and high-pass taps.
// Notch is low-pass + high-pass. Morph runs LP → BP → HP → Notch → LP, a quarter each.
seg = min(3, int(morph * 4));
u = morph * 4 - seg;
wLp = ba.selectn(5, type, 1, 0, 0, 1, ba.selectn(4, seg, 1 - u, 0, u, 1));
wBp = ba.selectn(5, type, 0, 0, 1, 0, ba.selectn(4, seg, u, 1 - u, 0, 0));
wHp = ba.selectn(5, type, 0, 1, 0, 1, ba.selectn(4, seg, 0, u, 1, 1 - u));

// The TPT state-variable stage is ps_filters.lib's: integrator states, then BP, LP, HP.
cleanStage(g, k) = fi2.svfStage(g, k) ~ (_, _) : !, !, _, _, _ : (*(wBp), *(wLp), *(wHp)) :> _;
clean(g, k) = cleanStage(g, k) <: _, cleanStage(g, K2) : blend(slope);

// Clean never self-oscillates: Q 0.71 … about 11.7.
cleanK = 1 / (0.7071 + pow(resonanceIn, 1.6) * 11) : si.smoo;

// The ladder is ps_filters.lib's: four one-pole TPT stages, the loop solved without a delay, the
// stage input through softClip, where Drive pushes. Outputs: four states, then v and the four poles.
//
// Low-pass taps a pole; high-pass is the input less the low-pass in binomial form. A
// stored BP / Notch / Morph plays as low-pass: Ladder offers LP and HP only.
ladder(g, k) = fi2.ladderStage(drive, g, k) ~ (_, _, _, _) : !, !, !, !, taps : *(1 + 0.5 * k)
with {
  taps(v, y1, y2, y3, y4) = select2(type == 1,
    blend(slope, y2, y4),
    blend(slope, v - 2 * y1 + y2, v - 4 * y1 + 6 * y2 - 4 * y3 + y4));
};
// Self-oscillation begins just under 100 %.
ladderK = 4.2 * resonance;

// ── The channel ─────────────────────────────────────────────────────────────

// The cutoff in octaves, modulation summed, inside 20 Hz … the Nyquist clamp.
cutoffAt(lfo, env) = cutoffOct + lfoOn * lfoAmount * 0.5 * lfo + envEnabled * envAmount * env
  : max(O_MIN) : min(oMax);

chan(oct, x) = x + (wet - x) * mix : *(trim)
with {
  g = gAt(oct);
  wet = x <: clean(g, cleanK), ladder(g, ladderK) : blend(model);
};

// Where the cutoff is right now, per channel, for the screen's moving lines: each side as
// hundredths of an octave above 20 Hz (0 … 997), packed L · 1024 + R into one bargraph
// so a unit sends one reading, not two. Exact in single precision.
hundredths(oct) = rint((oct - O_MIN) * 100);
cutoffNow(ol, or) = hundredths(ol) * 1024 + hundredths(or) : hbargraph("cutoffNow", 0, 1048576);

process(xl, xr) = (xl, xr, lfos) : \(xl, xr, lfoL, lfoR).(attach(chan(ol, xl), cutoffNow(ol, or)), chan(or, xr)
with {
  env = follower(xl, xr);
  ol = cutoffAt(lfoL, env);
  or = cutoffAt(lfoR, env);
});
