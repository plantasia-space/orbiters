// One Compressor: mix-bus glue on one knob. Amount moves threshold, ratio and attack together;
// knee, sidechain high-pass, link, release and make-up are fixed or automatic.
// Spec: ps-fe/planning/audio-modules/audio-effects/one/compressor/SPEC.md
//
// Neutral: Amount 0 % is the input, bit for bit (the internal blend snaps to 0).
// Smoothing lives here, never in the host (MDS §4).
declare name "oneCompressor";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");

amountTarget = hslider("amount", 30, 0, 100, 0.01) / 100;
a = amountTarget : si.smoo : psmb.snapTo(0.001, amountTarget);

// What Amount moves (SPEC §3): threshold 0 → −28 dB, ratio 1 + 3a² (2:1 at half, 4:1 at full).
// Strength (1 − 1/ratio) is derived from the snapped Amount, so it lands on 0 exactly.
thresh   = -28 * a;
strength = 1 - 1 / (1 + 3 * a * a);
KNEE = 10;
// Attack 30 → 10 ms, from the target: its pole is per block, not per sample.
attPole = ba.tau2pole((30 - 20 * amountTarget) / 1000);
// Automatic make-up: MAKEUP_SHARE of the static reduction a peak at MAKEUP_REF would get. The peak
// detector's average reduction on a mix at −18 dBFS RMS comes out close to that static figure, so
// the whole of it is given back: loudness stays within ±1.5 dB across the sweep (measured on pink
// noise, tests/audio/modules/oneModules.test.ts).
MAKEUP_REF = -18;
MAKEUP_SHARE = 1;
makeup = MAKEUP_SHARE * psmb.reduction(strength, thresh, KNEE, MAKEUP_REF);
// The internal blend: parallel over the first quarter, fully compressed from 25 %.
blend = min(1, 4 * a);

// The detector ignores the sub (90 Hz high-pass), so kicks don't pump the mix.
SC_HP = 90;
gr(l, r) = (l : fi.highpass(2, SC_HP)), (r : fi.highpass(2, SC_HP))
  : psmb.linkedLevelDb : psmb.reduction(strength, thresh, KNEE) : psmb.autoRelease(attPole);

// Written as x + (wet − x)·blend, so blend 0 is exactly x.
chan(g, x) = x + (x * g - x) * blend;

// The reduction the compressor applies, 0 … 60 dB in tenths: a steady reading doesn't redraw.
reading(r) = rint(min(60, r) * 10) / 10 * (blend > 0) : hbargraph("gainReduction", 0, 60);

// The input's level, for the screen: the mix breathes with it.
level(l, r) = psmb.meter(l, r) : hbargraph("level", 0, 1);

process(l, r) = attach(attach(chan(g, l), reading(red)), level(l, r)), chan(g, r)
with {
  red = gr(l, r);
  g = ba.db2linear(makeup - red);
};
