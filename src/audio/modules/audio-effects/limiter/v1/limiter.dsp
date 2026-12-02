// Limiter: a brickwall peak limiter with a fixed 1.5 ms look-ahead, linked stereo, a true-peak
// detector and an automatic release. The core is ps_mixbus.lib's `limitGain` (its comment has the
// proof that no sample passes the ceiling).
// Spec: ps-fe/planning/audio-modules/audio-effects/limiter/SPEC.md
//
// The gain into the limiter is Ceiling − Threshold (the L2's rule): limiting starts at the
// Threshold, and everything under it comes out louder by that difference. No Output section: the
// output is the limited signal itself.
//
// Neutral: at Threshold = Ceiling (the defaults, −1 dB) the gain is 0 dB, and every sample whose
// true peak stays under the ceiling passes bit-exact, D samples late (D = 77 at 48 kHz), also once a
// reduction has let go. Smoothing lives here, never in the host (MDS §4). No transcendental
// call per sample: gains are smoothed in dB and turned linear by psmb.db2lin; the poles' exp runs
// once per block.
declare name "limiter";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");

// The detector: 1 true peak (BS.1770 4× estimate), 0 sample peak. A compile-time choice.
TRUE_PEAK = 1;

threshDb = hslider("threshold", -1, -24, 0, 0.1);
ceilDb   = hslider("ceiling", -1, -12, 0, 0.1);
gain     = psmb.smooth(0.001, ceilDb - threshDb) : psmb.db2lin;
ceiling  = psmb.smooth(0.001, ceilDb) : psmb.db2lin;
// Release in seconds (the control reads ms). Coefficients: not smoothed, their exp runs per block.
release  = hslider("release", 100, 1, 1000, 1) / 1000;
relPole  = ba.tau2pole(release);
slowPole = ba.tau2pole(4 * release);
auto     = psmb.glide(hslider("releaseMode", 1, 0, 1, 1));   // 0 Manual · 1 Auto

// What the screen reads (definition `readings`): psmb.limitReading / limitLevel.
process(xl, xr) = attach(attach(yl, psmb.limitReading(g)), psmb.limitLevel(yl, yr)), yr
with {
  ul = xl * gain;
  ur = xr * gain;
  g = psmb.limitGain(TRUE_PEAK, relPole, slowPole, auto, ceiling, ul, ur);
  yl = psmb.limitApply(TRUE_PEAK, ceiling, g, ul);
  yr = psmb.limitApply(TRUE_PEAK, ceiling, g, ur);
};
