// One Limiter: the Limiter's core with every choice made, on one bipolar knob. Right, Loud: up to
// +12 dB into a −1 dB ceiling, a fast release. Left, Dense: the same push with a slow release, and
// the level the push added taken back off (from the gain it actually applies), so it gets denser,
// not louder. Sample peak, linked stereo, a fixed 1.5 ms look-ahead.
// Spec: ps-fe/planning/audio-modules/audio-effects/one/limiter/SPEC.md
//
// Neutral: Amount 0 is the input bit for bit, D samples late (D = 71 at 48 kHz): no drive, and the
// ceiling at +23 dB, which no mix reaches. It comes down to −1 dB over Amount's first 10 %, so the
// effect grows from 0. Always the same path: nothing switches around 0, so nothing clicks or combs.
// No transcendental call per sample: every curve runs on the knob's target, its result smoothed.
declare name "oneLimiter";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");

amount  = hslider("amount", 0, -100, 100, 0.01);
a       = abs(amount) / 100;
// 0 Loud · 1 Dense, glided: both sides meet at 0, where drive and ceiling are at rest.
dense   = psmb.glide(amount < 0);
drive   = psmb.smooth(0.001, 12 * a) : psmb.db2lin;
ceiling = psmb.smooth(0.001, -1 + 24 * (1 - min(1, a / 0.1))) : psmb.db2lin;
// Release: Loud 40 ms, Dense 400 ms; Auto on both (the slow follower at 4 × Release).
relPole  = ba.tau2pole(0.04) + (ba.tau2pole(0.4) - ba.tau2pole(0.04)) * dense;
slowPole = ba.tau2pole(0.16) + (ba.tau2pole(1.6) - ba.tau2pole(0.16)) * dense;

// What the screen reads (definition `readings`): psmb.limitReading / limitLevel.
process(xl, xr) = attach(attach(yl, psmb.limitReading(g)), psmb.limitLevel(yl, yr)), yr
with {
  ul = xl * drive;
  ur = xr * drive;
  g = psmb.limitGain(0, relPole, slowPole, 1, ceiling, ul, ur);
  // Dense: the drive times the gain averaged over ~1 s is what the push added; take it back off.
  // Never above 1, so the ceiling holds; exactly 1 at Amount 0 (drive 1, gain 1).
  avg = g : psmb.smoothFromStart(ba.tau2pole(1));
  back = min(1, 1 / max(1e-6, drive * avg));
  out = 1 + (back - 1) * dense;
  yl = psmb.limitApply(0, ceiling, g, ul) * out;
  yr = psmb.limitApply(0, ceiling, g, ur) * out;
};
