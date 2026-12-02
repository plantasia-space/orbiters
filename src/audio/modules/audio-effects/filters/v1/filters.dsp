// Filters: a bipolar low-pass / high-pass sweep on one parameter (DJ-mixer style).
// Spec: ps-fe/planning/audio-modules/audio-effects/filters/SPEC.md
//
// Left of centre a low-pass closes (20 kHz → 20 Hz), right of centre a high-pass
// opens (20 Hz → 20 kHz). Inside the ±3 % dead zone the output is the dry input,
// bit for bit, whatever the resonance: resonance fades in away from centre and
// the filtered signal crossfades in across the second 3 %.
// One state-variable core yields the low-pass and the high-pass from the same
// state, so crossing centre changes the output tap and the cutoff, never the
// topology — no click at the crossover.
// Smoothing lives here, never in the host (MDS §4).
//
// Cost: the coefficients (pow, tan, the resonance curve) are worked out from the
// sliders, which FAUST evaluates once per block, and the per-sample loop only
// smooths them. In wasm every pow / tan / tanh is a call out to JavaScript, so
// they must stay out of that loop: the saturation is a rational tanh for the same
// reason. FAUST also rewrites `x * x` as pow(x, 2), so a per-sample square is
// written `sq` below.
declare name "filters";
declare author "Plantasia Space";
declare version "1.3.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");

DEAD = 0.03;        // dead zone, in |position|
RES_FULL = 0.15;    // |position| where resonance reaches its full value
Q_MIN = 0.707;
Q_MAX = 10;

// Live switches (a toggle can flip them while a voice plays): both sides always run and
// the switch glides from one to the other instead of stepping, so it never clicks. A
// 5 ms one-pole settles 95 % in about 15 ms, instant to the ear. Enum values are option
// indices.
gate = si.smooth(ba.tau2pole(0.005));
slope     = hslider("slope", 1, 0, 1, 1) : gate;   // 0 = 12 dB/oct · 1 = 24 dB/oct
character = hslider("character", 0, 0, 1, 1) : gate; // 0 = clean · 1 = analog

// Float32 si.smoo stalls ~1e-4 short of its target. Snap once within `e`, so the
// centre is exactly dry again after a move.
snapTo(e, target, y) = select2(abs(y - target) < e, y, target);

// si.smoo, but starting AT its first input rather than at 0: a unit built with its
// controls already set runs as set from its first sample, instead of sweeping in
// undamped from 0 Hz on the low-pass tap.
smooFrom = psmb.smoo;

// Block-rate: the raw sliders. Everything derived from them below is too.
position  = hslider("position", 0, -1, 1, 0.01);
resonance = hslider("resonance", 0, 0, 1, 0.01);
// Linear at block rate; the smoother runs on the offset from unity, so it starts at
// exactly 1 (0 dB) and the default stays bit-exact.
trim      = hslider("trim", 0, -24, 12, 0.5) : ba.db2linear : -(1) : si.smoo : +(1);

// A square that stays a multiply: FAUST turns `x * x` into pow(x, 2), a call out to
// JavaScript in wasm. The max is a no-op for every value it is used on (|x| ≤ 3).
sq(x) = x * max(x, -4);

a = abs(position);
// Travel outside the dead zone, 0…1 on each side.
t = max(0, (a - DEAD) / (1 - DEAD));
lpFc = 20000 * pow(20 / 20000, t);
hpFc = 20 * pow(1000, t);
// Close to Nyquist the prewarp blows up, worse with resonance: cap the cutoff.
fc = min(select2(position > 0, lpFc, hpFc), 0.45 * ma.SR);

smoothstep(e0, e1, x) = u * u * (3 - 2 * u) with { u = max(0, min(1, (x - e0) / (e1 - e0))); };
// The per-sample values: each coefficient's block-rate target, smoothed.
k1 = 1 / (Q_MIN + resonance * smoothstep(DEAD, RES_FULL, a) * (Q_MAX - Q_MIN)) : smooFrom;
k2 = 1 / Q_MIN;

// Dry below DEAD, filtered above 2·DEAD.
wetTarget = max(0, min(1, (a - DEAD) / DEAD));
wet = wetTarget : smooFrom : snapTo(0.001, wetTarget);

g = tan(ma.PI * fc / ma.SR) : smooFrom;
// The side, 0 low-pass … 1 high-pass: the tap crossfades, so a jump across the
// centre never clicks.
// Snapped, or the high-pass would keep ~1e-4 of the low-pass forever.
sideTarget = position > 0;
side = sideTarget : smooFrom : snapTo(0.001, sideTarget);

// tanh as a clipped rational (exact at ±3, where it meets ±1): arithmetic only.
softClip(x) = c * (27 + sq(c)) / (27 + 9 * sq(c)) with { c = max(-3, min(3, x)); };
// Clean is linear, Analog saturates: in between, a blend of the two.
sat(x) = x + (softClip(x) - x) * character;

// One TPT state-variable stage (Zavalishin). The first two outputs are the
// integrator states, fed back by `~`; the last two are low-pass and high-pass.
stage(k, s1, s2, x) = 2 * v1 - s1, 2 * v2 - s2, v2, x - k * v1 - v2
with {
  a1 = 1 / (1 + g * (g + k));
  v1 = sat(a1 * s1 + g * a1 * (x - s2));
  v2 = s2 + g * v1;
};
svf(k) = stage(k) ~ (_, _) : !, !, _, _;
// The side picks the tap: high-pass right of centre, low-pass left.
tap(lp, hp) = lp + (hp - lp) * side;
pole(k) = svf(k) : tap;

// The 24 dB second pole always runs; the slope blends it in.
filtered = pole(k1) <: _, (_ : pole(k2)) : blend
with { blend(a, b) = a + (b - a) * slope; };

// Written as x + (y - x)·wet: exactly x whenever wet is 0.
chan(x) = x + (filtered(x) - x) * wet;

process = par(i, 2, chan : *(trim));
