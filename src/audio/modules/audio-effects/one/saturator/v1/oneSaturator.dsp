// One Saturator: warmth to light crunch on one knob. Amount fades the saturation in, then raises
// the drive into the Warm curve; the top end closes gently and the level is compensated.
// Spec: ps-fe/planning/audio-modules/audio-effects/one/saturator/SPEC.md
//
// Neutral: Amount 0 % is the input, bit for bit (the blend snaps to 0: the curve is faded out,
// not just driven softly). Smoothing lives here, never in the host (MDS §4).
declare name "oneSaturator";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");

amountTarget = hslider("amount", 25, 0, 100, 0.01) / 100;
a = amountTarget : si.smoo : psmb.snapTo(0.001, amountTarget);

// What Amount moves (SPEC §3). The blend rises over the first quarter, so the start is a fade-in.
blend = min(1, 4 * a);
// Drive into the curve: 0 · 4 · 9 · 20 dB at 0 · 25 · 50 · 100 %, straight between.
driveDb(t) = select2(t <= 0.25, select2(t <= 0.5, 9 + 22 * (t - 0.5), 4 + 20 * (t - 0.25)), 16 * t);
// The top end: open to 25 %, then a 1-pole low-pass on the wet fades in and closes, 20 → 16 → 9 kHz.
topHz(t) = select2(t <= 0.5, 16000 - 14000 * (t - 0.5), 20000 - 16000 * (max(0.25, t) - 0.25));
topIn = max(0, min(1, 4 * (a - 0.25)));
// Level compensation, dB, a fixed curve of the drive: loudness within ±1.5 dB across the sweep on
// pink noise at −18 dBFS RMS (tests/audio/modules/oneModules.test.ts measures it).
// Fitted to the measured loudness at 4, 9, 14.5, 17.8 and 20 dB of drive.
COMP1 = -0.968;
COMP2 = 0.01273;
compDb(d) = COMP1 * d + COMP2 * d * d;

// Gains and the filter's pole from the target, per block (pow and exp never run per sample),
// then smoothed.
t0 = amountTarget;
drive = ba.db2linear(driveDb(t0)) : si.smoo;
comp = ba.db2linear(compDb(driveDb(t0))) : si.smoo;
lpB = 1 - exp(-2 * ma.PI * topHz(t0) / ma.SR) : si.smoo;
lp(x) = x * lpB : + ~ *(1 - lpB);

// Written as x + (wet − x)·blend, so blend 0 is exactly x.
chan(x) = x + (wet - x) * blend
with {
  shaped = x * drive : psmb.warm;
  wet = shaped + (lp(shaped) - shaped) * topIn : *(comp);
};

// The input's level, for the screen: the plant breathes and leans with it.
level(l, r) = psmb.meter(l, r) : hbargraph("level", 0, 1);

process(l, r) = attach(chan(l), level(l, r)), chan(r);
