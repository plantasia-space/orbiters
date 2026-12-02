// One Compressor: a bipolar knob, a character per side. Positive is Glue: Amount moves threshold,
// ratio and attack together, the mix sits tighter. Negative is Lift: a hard, fast compressor
// blended under the dry (parallel, "New York"), so the quiet detail comes up and the transients
// stay whole. Knee, sidechain high-pass, link, release and make-up are fixed or automatic.
// v2: the knob went bipolar; v1 racks migrate (an absent Amount becomes v1's default, 30).
// Spec: ps-fe/planning/audio-modules/audio-effects/one/compressor/SPEC.md
//
// Neutral: Amount 0 is the input, bit for bit (both blends snap to 0).
// Smoothing lives here, never in the host (MDS §4).
declare name "oneCompressorV2";
declare author "Plantasia Space";
declare version "2.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");

// Signed, smoothed as one value: a sweep through the centre passes through the bypass.
amountTarget = hslider("amount", 0, -100, 100, 0.01) / 100;
s = amountTarget : si.smoo : psmb.snapTo(0.001, amountTarget);
a = max(0, s);          // Glue's share
b = max(0, -s);         // Lift's share
// The side in play, from the smoothed value: the reading follows the side fading out until the centre.
lift = s < 0;

KNEE = 10;
MAKEUP_REF = -18;

// ── Glue (SPEC §3) ─────────────────────────────────────────────────────────
// Threshold 0 → −28 dB, ratio 1 + 3a² (2:1 at half, 4:1 at full). Strength (1 − 1/ratio) is
// derived from the snapped Amount, so it lands on 0 exactly.
thresh   = -28 * a;
strength = 1 - 1 / (1 + 3 * a * a);
// Attack 30 → 10 ms, from the target: its pole is per block, not per sample.
attPole = ba.tau2pole((30 - 20 * max(0, amountTarget)) / 1000);
// Automatic make-up: the static reduction a peak at MAKEUP_REF would get. The peak detector's
// average reduction on a mix at −18 dBFS RMS comes out close to that static figure, so the whole
// of it is given back: loudness stays within ±1.5 dB across the sweep (measured on pink noise,
// tests/audio/modules/oneModules.test.ts).
makeup = psmb.reduction(strength, thresh, KNEE, MAKEUP_REF);
// The internal blend: parallel over the first quarter, fully compressed from 25 %.
blend = min(1, 4 * a);

// ── Lift (SPEC §3) ─────────────────────────────────────────────────────────
// Fixed and hard: −40 dB, 10:1, instant attack. The squashed copy is of the band above 90 Hz (the
// detector's own signal, so it costs no second detector, and the made-up copy never carries a sub
// its detector didn't hear); it is made up to the mix's level and blended under the dry by Amount
// (0 … LIFT_MIX); the sum is brought back to the dry's loudness
// by a fixed curve of the blend, so loud passages come down a little and quiet ones come up.
// Instant attack: the copy carries ~20 dB of make-up, so any attack time would let a hit after a
// quiet passage through that hot (an over); the dry carries the transients.
LIFT_THRESH = -40;
LIFT_STRENGTH = 0.9;
LIFT_ATT = 0;
LIFT_MAKEUP = psmb.reduction(LIFT_STRENGTH, LIFT_THRESH, KNEE, MAKEUP_REF);
LIFT_MIX = 1;
liftMix = LIFT_MIX * b;
// The sum back to the dry's loudness, dB, a fixed curve of the blend m, fitted on pink noise at
// −18 dBFS RMS. From the smoothed blend itself, so it moves with it and is exactly 1 at m = 0
// (native db2lin: no pow per sample).
LIFT1 = -2.33;
LIFT2 = 0.06;
liftComp = psmb.db2lin(LIFT1 * liftMix + LIFT2 * liftMix * liftMix);

// The detector ignores the sub (90 Hz high-pass), so kicks don't pump the mix. One level for both
// sides (the only log), two gain computers.
SC_HP = 90;
grGlue(lv) = lv : psmb.reduction(strength, thresh, KNEE) : psmb.autoRelease(attPole);
grLift(lv) = lv : psmb.reduction(LIFT_STRENGTH, LIFT_THRESH, KNEE) : psmb.autoRelease(LIFT_ATT);

// Written as x + (wet − x)·blend and (x + wet·m)·c, so blend 0 and m 0 (c exactly 1) are x.
// xh is x above 90 Hz: Lift's copy.
chan(gG, gL, x, xh) = (x + (x * gG - x) * blend) + xh * gL * liftMix : *(liftComp);

// The reduction the side in use applies, 0 … 60 dB in tenths: a steady reading doesn't redraw.
// Lift's is its copy's reduction weighted by the blend, so it grows with Amount as Glue's does.
reading(rG, rL) = select2(lift, rG * (blend > 0), rL * liftMix)
  : \(r).(rint(min(60, r) * 10) / 10) : hbargraph("gainReduction", 0, 60);

// The input's level, for the screen: the mix breathes with it.
inLevel(l, r) = psmb.meter(l, r) : hbargraph("level", 0, 1);

process(l, r) = attach(attach(chan(gG, gL, l, hl), reading(rG, rL)), inLevel(l, r)), chan(gG, gL, r, hr)
with {
  hl = l : fi.highpass(2, SC_HP);
  hr = r : fi.highpass(2, SC_HP);
  lv = psmb.linkedLevelDb(hl, hr);
  rG = grGlue(lv);
  rL = grLift(lv);
  gG = ba.db2linear(makeup - rG);
  gL = psmb.db2lin(LIFT_MAKEUP - rL);
};
