// Chorus: modulated short delays. Classic (two voices, L and R in antiphase) or Ensemble (three
// voices at 120° plus a shimmer), swayed by one of the Orbiter's nine LFOs (ps_synth.lib, the bank:
// its rate, Shape and Depth are shared) read the no-jump way (`syn.glide`: a Play, a seek, a new rate
// bend the sway, never jump a read), Feedback, Width and a Low cut that splits: below it the sound
// stays dry and centred (ps_chorus.lib).
// Spec: ps-fe/planning/audio-modules/audio-effects/chorus/SPEC.md
//
// Neutral: Dry/wet 0 % (the default) at Trim 0 dB is the input, bit-exact: the module loads as a
// bypass. Low cut at 20 Hz is crossfaded out, so the chorus then reads the input itself. Smoothing
// lives here, never in the host (MDS §4). No transcendental call per sample.
declare name "chorus";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psch = library("ps_chorus.lib");
syn = library("ps_synth.lib");

mode     = hslider("mode", 0, 0, 1, 1);                  // 0 Classic · 1 Ensemble
// The LFO it reads (0 … 8: LFO 1 X … 3 Z) and its connection's on/off (off: the voices stand still).
lfoInput = hslider("lfoInput", 0, 0, 8, 1);
lfoOn    = hslider("lfoOn", 1, 0, 1, 1) : psmb.glide;
depth    = hslider("depth", 50, 0, 100, 0.01) / 100 : psmb.smoo;
feedback = psmb.smooth(0.0001, hslider("feedback", 0, 0, 50, 0.01) / 100);
width    = hslider("width", 100, 0, 100, 0.01) / 100 : psmb.smoo;
lowCutHz = hslider("lowCut", 20, 20, 1000, 1);
mix      = psmb.smooth(0.001, hslider("mix", 0, 0, 100, 0.01) / 100);
trim     = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

// The live switches glide over 5 ms (MDS §6.1): Mode crossfades the Classic and Ensemble reads.
e    = psmb.glide(mode);
loOn = psmb.glide(lowCutHz > 20);

// Where the LFO is; each voice reads it at its own place in the cycle (Classic A and B half a cycle
// apart, Ensemble A B C a third), −1 … 1 at the LFO's Depth: four sways on wires (A, B Classic,
// B Ensemble, C), then the shimmer. Passed on wires, not by name: a name used five times is five
// copies for the compiler.
sways = syn.glide(lfoInput) : \(ph, cy, inc).(par(i, 4, syn.glideAt(lfoInput, ph + ba.take(i + 1, (0, 0.5, 1 / 3, 2 / 3)), cy, inc) * lfoOn)), shimmer;
// The Ensemble's shimmer: its own 5.7 Hz (no LFO of the bank: part of the Ensemble's sound), ±0.12 ms
// at full depth, opposite on A and B, never jumping; still with the LFO's connection off, as the voices.
shimmer = syn.glideHz(5.7) : syn.sineLin, ! : *(ma.SR * 0.00012 * depth * lfoOn);

// Delay times in samples (SPEC §3.1), `v` a voice's sway (−1 … 1), the module's Depth 0 … 1.
// Classic: 7 ms, ±3 ms at full depth. Ensemble: 10 ms, ±2 ms, plus the shimmer `sh` (samples).
classic(v) = ma.SR * (7 + 3 * depth * v) / 1000;
ensemble(v, sh) = ma.SR * (10 + 2 * depth * v) / 1000 + sh;

wet(hl, hr, a0, b5, b3, c6, sh) = (a + c, b + c) : psch.width(width)
with {
  a = hl : psch.pair(classic(a0), ensemble(a0, sh), e, feedback);
  b = hr : psch.pair(classic(b5), ensemble(b3, 0 - sh), e, feedback);
  // The centre voice: the mid, faded in with Ensemble, −3 dB to each side.
  c = (hl + hr) * 0.5 : psch.single(ensemble(c6, sh), feedback) : *(0.7071067811865476 * e);
};

// x + (wet − hp(x))·mix: exactly x at 0 %; below the cut the dry passes at every Dry/wet. The clock
// rides on the left output, for the screen's motion.
process(l, r) = (l, r, sways) : \(l, r, a0, b5, b3, c6, sh).(attach(out(l, hl, wl), psmb.clock), out(r, hr, wr)
with {
  hl = psch.split(lowCutHz, loOn, l);
  hr = psch.split(lowCutHz, loOn, r);
  w = wet(hl, hr, a0, b5, b3, c6, sh);
  wl = w : _, !;
  wr = w : !, _;
  out(x, h, y) = (x + (y - h) * mix) * trim;
});
