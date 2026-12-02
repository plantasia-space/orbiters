// Parametric EQ: eight bands for shaping and correction, with no character of its own.
// Spec: ps-fe/planning/audio-modules/audio-effects/parametricEq/SPEC.md
//
// Each band is one TPT state-variable stage (Zavalishin / Simper, the same core as
// filters.dsp) whose band-pass and low-pass taps are mixed with the input per shape:
// every shape comes from the same two integrators, and the stage stays stable while
// its frequency is swept by an axis. A 24 dB cut adds a second stage; together they
// are a 4th-order Butterworth at Q 0.71.
//
// At 0 dB every bell and shelf mixes to exactly its input, so the defaults are
// bit-transparent. Nothing compiles out: every band always runs, on or off, so the
// cost is the same whatever the layout (spec §8). A band's on is a live switch: it
// glides between the input and the band, so it can be flipped (by a toggle) while a
// voice plays without a click; a band's shape is structural.
// Smoothing lives here, never in the host (MDS §4).
declare name "parametricEq";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");

// A 4th-order Butterworth's two stage Qs, and the Q at which a 24 dB cut is exactly one.
BW1 = 0.5412;
BW2 = 1.3066;
Q0 = 0.7071;

// Float32 si.smoo stalls short of its target: snap once within `e`, so 0 dB is exact.
snapTo(e, target, y) = select2(abs(y - target) < e, y, target);

scale = hslider("scale", 100, 0, 200, 1) / 100;
trim = hslider("trim", 0, -24, 12, 0.01) : si.smoo : ba.db2linear;

// A live switch's glide: a 5 ms one-pole settles 95 % in about 15 ms, instant to the
// ear and without a click (the Multimode Filter's LFO and Envelope switches use the
// same). Snapped to its end, so an off band is exactly its input again.
gate = si.smooth(ba.tau2pole(0.005));

// One TPT state-variable stage. The first two outputs are the integrator states, fed
// back by `~`; the last two are the band-pass (v1) and low-pass (v2) taps.
stage(g, k, s1, s2, x) = 2 * v1 - s1, 2 * v2 - s2, v1, v2
with {
  a1 = 1 / (1 + g * (g + k));
  v1 = a1 * s1 + g * a1 * (x - s2);
  v2 = s2 + g * v1;
};
svf(g, k) = stage(g, k) ~ (_, _) : !, !, _, _;
// The input and the two taps, weighted: m0·x + m1·v1 + m2·v2.
mixed(g, k, m0, m1, m2) = _ <: _, svf(g, k) : *(m0), *(m1), *(m2) :> _;

// shape: 0 low cut 24 · 1 low cut 12 · 2 low shelf · 3 bell · 4 notch · 5 high shelf ·
// 6 high cut 12 · 7 high cut 24 (the manifest's option order).
band(on, shape, freq, gainDb, q) = _ <: _, (first : second) : blend
with {
  onNow = on : gate : snapTo(0.0005, on);
  // Written as x + (y − x)·on: exactly the input whenever the band is off.
  blend(x, y) = x + (y - x) * onNow;
  usesGain = (shape == 2) | (shape == 3) | (shape == 5);
  cut24 = (shape == 0) | (shape == 7);
  // Control rate: tan and pow run once per block, not per sample.
  fc = max(20, min(freq, 0.45 * ma.SR));
  A = pow(10, usesGain * gainDb * scale / 40);
  t = tan(ma.PI * fc / ma.SR);
  // Smoothed per sample. (A − 1) starts at 0, so a band at 0 dB is neutral from the first sample.
  g = ba.selectn(8, shape, t, t, t / sqrt(A), t, t, t * sqrt(A), t, t) : si.smoo;
  k = ba.selectn(8, shape, 1 / BW1, 1 / q, 1 / q, 1 / (q * A), 1 / q, 1 / q, 1 / q, 1 / BW1) : si.smoo;
  k2 = Q0 / (BW2 * q) : si.smoo;
  a = (A - 1) : si.smoo : snapTo(0.0001, A - 1) : +(1);
  m0 = ba.selectn(8, shape, 1, 1, 1, 1, 1, a * a, 0, 0);
  m1 = ba.selectn(8, shape, 0 - k, 0 - k, k * (a - 1), k * (a * a - 1), 0 - k, k * (1 - a) * a, 0, 0);
  m2 = ba.selectn(8, shape, -1, -1, a * a - 1, 0, 0, 1 - a * a, 1, 1);
  first = mixed(g, k, m0, m1, m2);
  // A 24 dB cut's second stage: high-pass for a low cut, low-pass for a high cut.
  second = _ <: _, mixed(g, k2, shape < 1, (shape < 1) * (0 - k2), select2(shape < 1, 1, -1)) : select2(cut24);
};

b1 = band(hslider("band1On", 0, 0, 1, 1), hslider("band1Shape", 0, 0, 7, 1), hslider("band1Freq", 30, 20, 20000, 0.1), hslider("band1Gain", 0, -15, 15, 0.1), hslider("band1Q", 0.71, 0.1, 18, 0.01));
b2 = band(hslider("band2On", 1, 0, 1, 1), hslider("band2Shape", 2, 0, 7, 1), hslider("band2Freq", 120, 20, 20000, 0.1), hslider("band2Gain", 0, -15, 15, 0.1), hslider("band2Q", 0.71, 0.1, 18, 0.01));
b3 = band(hslider("band3On", 0, 0, 1, 1), hslider("band3Shape", 3, 0, 7, 1), hslider("band3Freq", 300, 20, 20000, 0.1), hslider("band3Gain", 0, -15, 15, 0.1), hslider("band3Q", 0.71, 0.1, 18, 0.01));
b4 = band(hslider("band4On", 1, 0, 1, 1), hslider("band4Shape", 3, 0, 7, 1), hslider("band4Freq", 750, 20, 20000, 0.1), hslider("band4Gain", 0, -15, 15, 0.1), hslider("band4Q", 0.7, 0.1, 18, 0.01));
b5 = band(hslider("band5On", 0, 0, 1, 1), hslider("band5Shape", 3, 0, 7, 1), hslider("band5Freq", 1500, 20, 20000, 0.1), hslider("band5Gain", 0, -15, 15, 0.1), hslider("band5Q", 0.71, 0.1, 18, 0.01));
b6 = band(hslider("band6On", 0, 0, 1, 1), hslider("band6Shape", 3, 0, 7, 1), hslider("band6Freq", 2500, 20, 20000, 0.1), hslider("band6Gain", 0, -15, 15, 0.1), hslider("band6Q", 0.71, 0.1, 18, 0.01));
b7 = band(hslider("band7On", 1, 0, 1, 1), hslider("band7Shape", 5, 0, 7, 1), hslider("band7Freq", 3500, 20, 20000, 0.1), hslider("band7Gain", 0, -15, 15, 0.1), hslider("band7Q", 0.71, 0.1, 18, 0.01));
b8 = band(hslider("band8On", 0, 0, 1, 1), hslider("band8Shape", 7, 0, 7, 1), hslider("band8Freq", 18000, 20, 20000, 0.1), hslider("band8Gain", 0, -15, 15, 0.1), hslider("band8Q", 0.71, 0.1, 18, 0.01));

chan = b1 : b2 : b3 : b4 : b5 : b6 : b7 : b8 : *(trim);

process = par(i, 2, chan);
