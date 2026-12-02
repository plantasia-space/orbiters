// One Saturator: a bipolar knob, a character per side. Positive is Warm: odd harmonics, warmth to
// light crunch, the top end closing gently. Negative is Tube: the same curve biased, so even
// harmonics, body and sweetness, the top end left open. Each side fades in from 0, then raises the
// drive; the level is compensated.
// v2: the knob went bipolar; v1 racks migrate (an absent Amount becomes v1's default, 25).
// Spec: ps-fe/planning/audio-modules/audio-effects/one/saturator/SPEC.md
//
// Neutral: Amount 0 is the input, bit for bit (the blend snaps to 0: the curve is faded out, not
// just driven softly). Smoothing lives here, never in the host (MDS §4).
declare name "oneSaturatorV2";
declare author "Plantasia Space";
declare version "2.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");

// Signed, smoothed as one value: a sweep through the centre passes through the bypass. The side
// switches on the smoothed sign, inside a dead zone where the blend is exactly 0: the output is the
// input bit for bit while the curve changes, and the ADAA's one-sample memory settles before the
// blend comes back. The dead zone is wider than the smoother's largest step (2 × 0.001 for a full
// −100 ↔ +100 jump), so no crossing steps over it.
amountTarget = hslider("amount", 0, -100, 100, 0.01) / 100;
s = amountTarget : si.smoo : psmb.snapTo(0.001, amountTarget);
a = abs(s);
t0 = abs(amountTarget);
// The side in play: from the smoothed value, so everything that depends on the side (curve, drive,
// compensation) follows the side fading out until the centre, never the one coming in.
tube = s < 0;
DEAD = 0.003;

// What Amount moves (SPEC §3). The blend rises over the first quarter, so the start is a fade-in
// (from the dead zone's edge, still full at 25 %).
blend = max(0, min(1, (4 * a - 4 * DEAD) / (1 - 4 * DEAD)));
// Drive into the curve, straight between its points. Warm: 0 · 4 · 9 · 20 dB at 0 · 25 · 50 · 100 %,
// into crunch. Tube: 0 · 3 · 7 · 12 dB, so its even harmonics stay on top across the whole side
// (driven to 20 dB the odd ones take over and both sides meet in the same crunch).
warmDb(t) = select2(t <= 0.25, select2(t <= 0.5, 9 + 22 * (t - 0.5), 4 + 20 * (t - 0.25)), 16 * t);
tubeDb(t) = select2(t <= 0.25, select2(t <= 0.5, 7 + 10 * (t - 0.5), 3 + 16 * (t - 0.25)), 12 * t);
driveDb(t) = select2(tube, warmDb(t), tubeDb(t));
// Warm's top end: open to 25 %, then a 1-pole low-pass on the wet fades in and closes,
// 20 → 16 → 9 kHz. Tube keeps it open: its low-pass weight is 0.
topHz(t) = select2(t <= 0.5, 16000 - 14000 * (t - 0.5), 20000 - 16000 * (max(0.25, t) - 0.25));
topIn = max(0, min(1, 4 * (max(0, s) - 0.25)));
// Level compensation, dB, a fixed curve of the drive per side: loudness within ±1.5 dB across the
// sweep on pink noise at −18 dBFS RMS (tests/audio/modules/oneModules.test.ts measures it).
// Warm: fitted to the measured loudness at 4, 9, 14.5, 17.8 and 20 dB of drive. Tube: at 3, 5.4, 7,
// 9.5 and 12 dB.
WARM1 = -0.968;
WARM2 = 0.01273;
TUBE1 = -0.675;
TUBE2 = -0.0206;
compDb(d) = select2(tube, WARM1 * d + WARM2 * d * d, TUBE1 * d + TUBE2 * d * d);

// The Tube bias, centred (silence stays 0) and normalised (slope 1 at 0), as constants per side.
// 0.8, stronger than the full Saturator's Tube (0.3): the 2nd harmonic sits 11 … 13 dB under the
// fundamental across the side, so the two sides are told apart at once. Never glided: a moving
// offset through the ADAA leaves its float32 rounding (~1e-4 on silence); it switches inside the
// dead zone instead.
TUBE_BIAS = 0.8;
TUBE_CENTRE = 0.664036770267849;      // tanh(0.8)
TUBE_SLOPE = 0.559055167732244;       // 1 − tanh(0.8)²
bias = select2(tube, 0, TUBE_BIAS);
centre = select2(tube, 0, TUBE_CENTRE);
invSlope = select2(tube, 1, 1 / TUBE_SLOPE);

// Drive and compensation per sample from the smoothed Amount and side, through the native db2lin
// (no pow call). The filter's pole from the target, per block, then smoothed (Warm only).
drive = psmb.db2lin(driveDb(a));
comp = psmb.db2lin(compDb(driveDb(a)));
lpB = 1 - exp(-2 * ma.PI * topHz(t0) / ma.SR) : si.smoo;
lp(x) = x * lpB : + ~ *(1 - lpB);

// Tube's DC blocker: 5 Hz, except just after the side flips into Tube. Its curve's DC arrives as a
// step there, and grows as the blend and drive fade in (~30 ms); a 5 Hz blocker would let it out as
// a slow thump (~0.1 on a 0.5 tone). Just after the flip the corner sits at 80 Hz and eases back to
// 5 Hz over ~150 ms, so the DC is taken out as it builds (the wet's lows thin for that moment only).
// A one-pole high-pass with its pole moving: no pow or exp per sample.
DC_SLOW = exp(-2 * ma.PI * 5 / ma.SR);
DC_FAST = exp(-2 * ma.PI * 50 / ma.SR);
fresh = (tube != tube') : max ~ *(ba.tau2pole(0.12));
dcPole = DC_SLOW + (DC_FAST - DC_SLOW) * fresh;
dcBlock(x) = (x - x') * (1 + dcPole) / 2 : + ~ *(dcPole);

// Written as x + (wet − x)·blend, so blend 0 is exactly x.
chan(x) = x + (wet - x) * blend
with {
  // The antialiased tanh at an offset is the same ADAA (the mean over the step, shifted): one
  // curve for both sides, the cost of Warm alone.
  // On the sample the side flips, the ADAA would average tanh across the bias's jump (a one-sample
  // error the DC blocker would stretch into a 30 ms tail): the curve's small-signal value there
  // (exact for quiet input, masked under loud), a multiply instead of a second curve per sample.
  biased = select2(tube != tube', (psmb.warm(x * drive + bias) - centre) * invSlope, x * drive);
  // The asymmetry's DC, removed on the Tube side only: Warm passes it untouched.
  shaped = select2(tube, biased, dcBlock(biased));
  wet = shaped + (lp(shaped) - shaped) * topIn : *(comp);
};

// The input's level, for the screen: the plant breathes and leans with it.
level(l, r) = psmb.meter(l, r) : hbargraph("level", 0, 1);

process(l, r) = attach(chan(l), level(l, r)), chan(r);
