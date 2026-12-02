// Compressor: a feed-forward, linked-stereo peak compressor with a soft knee and a side-chain
// high-pass on its detector.
// Spec: ps-fe/planning/audio-modules/audio-effects/compressor/SPEC.md
//
// Neutral, and the defaults, so the module loads as a bypass: ratio 1:1 (strength snapped to exactly
// 0), makeup 0 dB and trim 0 dB pass the input
// bit-exact; so does Dry/wet 0 % at trim 0 dB. Smoothing lives here, never in the host (MDS §4).
// No transcendental call per sample (ps_mixbus.lib).
declare name "compressor";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");

// The ratio is smoothed as the strength, 1 − 1/ratio: a smoothed ratio stalls just above 1:1 in
// float32 and would leave a hair of reduction; the strength snaps onto 0.
ratio      = hslider("ratio", 1, 1, 20, 0.1);
strength   = psmb.smooth(0.001, 1 - 1 / ratio);
threshold  = hslider("threshold", -18, -60, 0, 0.5) : psmb.smoo;
knee       = hslider("knee", 6, 0, 24, 0.5) : psmb.smoo;
// The follower's times, in seconds (the controls read ms). Coefficients: not smoothed.
attack     = hslider("attack", 12, 0.1, 200, 0.1) / 1000;
release    = hslider("release", 180, 5, 2000, 1) / 1000;
// 20 Hz is Off: the detector hears the raw input. Above it the high-pass glides in.
hpHz       = hslider("sidechainHp", 20, 20, 500, 1);
hpOn       = psmb.glide(hpHz > 20.5);
// Gains are smoothed in dB and turned into gains per sample by psmb.db2lin (no call). psmb's
// smoothers start at their target, so a fresh unit starts at its values instead of fading in.
makeupDb   = psmb.smooth(0.001, hslider("makeup", 0, 0, 24, 0.01));
mix        = psmb.smooth(0.001, hslider("mix", 100, 0, 100, 0.01) / 100);
trim       = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

// What the screen reads, per update (definition `readings`):
// gainReduction — the reduction applied now, positive dB (0 … 60).
// levels — the level the detector hears and the input's, each an envelope with the module's own
//   attack and release, in tenths of a dB above −100 (0 … 1100), packed detector · 2048 + input
//   into one bargraph so a unit sends one reading, not two. Exact in single precision.
env(x) = x : abs : si.onePoleSwitching(attack, release) : psmb.lin2db;
tenths(db) = rint((max(-100, min(10, db)) + 100) * 10);
reduction(g) = -g : min(60) : hbargraph("gainReduction", 0, 60);
levels(det, in) = tenths(env(det)) * 2048 + tenths(env(in)) : hbargraph("levels", 0, 4194304);

// x + (wet − x)·mix, not x·(1 − mix) + wet·mix: exactly x at 0 % (see bitcrusher.dsp).
chan(gain, x) = x + (x * gain - x) * mix : *(trim);

process(xl, xr) = attach(attach(chan(gain, xl), reduction(g)), levels(max(abs(dl), abs(dr)), max(abs(xl), abs(xr)))), chan(gain, xr)
with {
  dl = psmb.detector(hpHz, hpOn, xl);
  dr = psmb.detector(hpHz, hpOn, xr);
  g = psmb.compGainLinked(strength, threshold, knee, attack, release, dl, dr);
  gain = psmb.db2lin(g + makeupDb);
};
