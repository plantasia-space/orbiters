// Multimode Filter: a resonant filter for tone and movement, with a stereo LFO and an
// envelope follower moving its cutoff.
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
declare version "1.2.0";

import("stdfaust.lib");

// Enum values are option indices, in the manifest's order. Type is structural: it only
// moves on explicit edits (locked while a voice plays). Model and Slope are live
// switches, gliding like the modulators' (below).
type        = hslider("type", 0, 0, 4, 1);          // 0 LP · 1 HP · 2 BP · 3 Notch · 4 Morph
model       = hslider("model", 0, 0, 1, 1) : gate;  // 0 Clean · 1 Ladder
slope       = hslider("slope", 0, 0, 1, 1) : gate;  // 0 = 12 dB/oct · 1 = 24 dB/oct

// Live. The cutoff is smoothed in octaves, so a sweep moves evenly across the range.
cutoffOct   = hslider("cutoff", 350, 20, 20000, 1) : log : /(log(2)) : si.smoo;
resonanceIn = hslider("resonance", 20, 0, 100, 1) / 100;
resonance   = resonanceIn : si.smoo;
morph       = hslider("morph", 0, 0, 1, 0.01) : si.smoo;
drive       = hslider("drive", 0, 0, 24, 0.5) : ba.db2linear : si.smoo;
lfoAmount   = hslider("lfoAmount", 2, 0, 8, 0.1) : si.smoo;
lfoRate     = hslider("lfoRate", 1.2, 0.01, 20, 0.01) : si.smoo;
lfoShape    = hslider("lfoShape", 0, 0, 6, 1);      // live: every shape is computed, this picks one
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
lfoEnabled  = hslider("lfoEnabled", 0, 0, 1, 1) : gate;
envEnabled  = hslider("envEnabled", 0, 0, 1, 1) : gate;

F_MIN = 20;
fMax = min(20000, 0.45 * ma.SR);   // the Nyquist clamp Filters uses
K2 = 1 / 0.7071;                  // the 24 dB Clean second stage: Q 0.71
LOG2 = log(2);
O_MIN = log(F_MIN) / LOG2;         // the cutoff's range in octaves: 20 Hz …
O_MAX = log(20000) / LOG2;         // … 20 kHz
oMax = log(fMax) / LOG2;

// A table read between its two nearest entries: `wave` is the table's init signal.
lerpTable(n, wave, t) = a + (b - a) * (t - i)
with {
  i = int(t);
  a = rdtable(n, wave, i);
  b = rdtable(n, wave, min(n - 1, i + 1));
};

// The stage coefficient tan(π·f/SR) for a cutoff in octaves. 2^oct comes from a table
// over the cutoff's range (a hundredth of an octave apart, far finer than the ear hears);
// tan from a rational curve, within 0.003 % up to the Nyquist clamp. A table's contents
// are made before the sample rate is known, so none of them depends on it.
F_SIZE = 1024;
fWave = pow(2, float(ba.time) * (O_MAX - O_MIN) / (F_SIZE - 1) + O_MIN);
hzAt(o) = lerpTable(F_SIZE, fWave, (o - O_MIN) / (O_MAX - O_MIN) * (F_SIZE - 1));
// Taken through `:`, so its argument is one wire however often the curve uses it.
tanOf = \(w).(w * (945 - 105 * w * w + w * w * w * w) / (945 - 420 * w * w + 15 * w * w * w * w));
gAt(o) = ma.PI * min(fMax, hzAt(o)) / ma.SR : tanOf;

// sin(2π·x) for a phase 0…1, from a table.
S_SIZE = 2048;
sine(x) = lerpTable(S_SIZE + 1, os.sinwaveform(S_SIZE) , x * S_SIZE);

// tanh as a rational curve (exact at 0, 1 from |x| = 3 on): a saturator, not maths.
softClip(x) = x * (27 + x * x) / (27 + 9 * x * x) : max(-1) : min(1);

// ── Modulators ──────────────────────────────────────────────────────────────

// One cycle of a shape at phase x (0…1), −1…+1. The S&H shapes are taken separately.
wave(x) = ba.selectn(5, min(4, lfoShape),
  sine(x),
  select2(x < 0.25, select2(x < 0.75, 4 * x - 4, 2 - 4 * x), 4 * x),
  2 * x - 1,
  1 - 2 * x,
  select2(x < 0.5, -1, 1));

// The left LFO's phase drives both S&H shapes: Phase and Spin do nothing on them (spec §2).
phaseL = os.lf_sawpos(lfoRate);
// Spin overrides the fixed offset while it is above 0: the right LFO runs at rate · (1 + spin).
phaseR = select2(lfoSpin > 0, ma.frac(phaseL + lfoPhase), os.lf_sawpos(lfoRate * (1 + lfoSpin)));
// Two independent noises, each held from one wrap of the left phase to the next.
wrapped = phaseL < phaseL';
noiseL = no.multinoise(2) : _, ! : ba.sAndH(wrapped);
noiseR = no.multinoise(2) : !, _ : ba.sAndH(wrapped);
// 5 S&H stereo: L and R random apart · 6 S&H mono: one random value for both.
lfoL = select2(lfoShape >= 5, wave(phaseL), noiseL);
lfoR = select2(lfoShape >= 5, wave(phaseR), select2(lfoShape >= 6, noiseR, noiseL));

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

// One TPT state-variable stage. The first two outputs are the integrator states, fed
// back by `~`; then band-pass (unit peak), low-pass and high-pass.
svfStage(g, k, s1, s2, x) = 2 * v1 - s1, 2 * v2 - s2, k * v1, v2, x - k * v1 - v2
with {
  a1 = 1 / (1 + g * (g + k));
  v1 = a1 * s1 + g * a1 * (x - s2);
  v2 = s2 + g * v1;
};
cleanStage(g, k) = svfStage(g, k) ~ (_, _) : !, !, _, _, _ : (*(wBp), *(wLp), *(wHp)) :> _;
clean(g, k) = cleanStage(g, k) <: _, cleanStage(g, K2) : blend(slope);

// Clean never self-oscillates: Q 0.71 … about 11.7.
cleanK = 1 / (0.7071 + pow(resonanceIn, 1.6) * 11) : si.smoo;

// Four one-pole TPT stages in a feedback loop. The loop is solved without a delay
// (the linear estimate of y4), then the stage input is saturated: tanh bounds the
// self-oscillation near 100 % and is where Drive pushes. Outputs: the four states
// (fed back by `~`), then the stage input and the four pole outputs.
ladderStage(g, k, s1, s2, s3, s4, x) = 2 * y1 - s1, 2 * y2 - s2, 2 * y3 - s3, 2 * y4 - s4, v, y1, y2, y3, y4
with {
  G = g / (1 + g);
  b = 1 / (1 + g);
  S = G * G * G * b * s1 + G * G * b * s2 + G * b * s3 + b * s4;
  G4 = G * G * G * G;
  estimate = (G4 * x + S) / (1 + k * G4);
  v = softClip(drive * (x - k * estimate));
  y1 = G * v + b * s1;
  y2 = G * y1 + b * s2;
  y3 = G * y2 + b * s3;
  y4 = G * y3 + b * s4;
};
// Low-pass taps a pole; high-pass is the input less the low-pass in binomial form. A
// stored BP / Notch / Morph plays as low-pass: Ladder offers LP and HP only.
ladder(g, k) = ladderStage(g, k) ~ (_, _, _, _) : !, !, !, !, taps : *(1 + 0.5 * k)
with {
  taps(v, y1, y2, y3, y4) = select2(type == 1,
    blend(slope, y2, y4),
    blend(slope, v - 2 * y1 + y2, v - 4 * y1 + 6 * y2 - 4 * y3 + y4));
};
// Self-oscillation begins just under 100 %.
ladderK = 4.2 * resonance;

// ── The channel ─────────────────────────────────────────────────────────────

// The cutoff in octaves, modulation summed, inside 20 Hz … the Nyquist clamp.
cutoffAt(lfo, env) = cutoffOct + lfoEnabled * lfoAmount * 0.5 * lfo + envEnabled * envAmount * env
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

process(xl, xr) = attach(chan(ol, xl), cutoffNow(ol, or)), chan(or, xr)
with {
  env = follower(xl, xr);
  ol = cutoffAt(lfoL, env);
  or = cutoffAt(lfoR, env);
};
