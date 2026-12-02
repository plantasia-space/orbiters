// One Phaser: the Phaser's core on one bipolar knob. Turned right, the Swirl: a slow, wide sweep of
// four stages, the sides a quarter-turn apart, with positive feedback. Turned left, the Throb: a fast,
// narrower sweep of eight stages, both sides together, with negative feedback. The bass under 120 Hz
// stays out of it and the level stays where it was. On a Moon the engine sets `wetOnly` (a context
// control, not a parameter) and it returns the phaser alone.
// Spec: ps-fe/planning/audio-modules/audio-effects/one/phaser/SPEC.md
//
// Neutral: Amount 0 is the input, bit for bit (the wet's level snaps to 0 and the crossover leaves
// through 20 Hz), on a Moon too: the dry leaves over Amount's first 5 %, not at the switch. The character is picked by the smoothed
// Amount's sign, so wherever it switches the wet is 0. Every inside value comes from the unsmoothed
// Amount (per block: its pows run once a block), picked by that sign, then glided in 4 ms. Both sides
// are the same graph: the cost doesn't depend on the sign.
declare name "onePhaser";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psph = library("ps_phaser.lib");
syn = library("ps_synth.lib");

amount = hslider("amount", 0, -100, 100, 0.01) / 100;
a = abs(amount);
// Set by the engine from where the slot sits (1 on a Moon), never by the player.
wetOnly = psmb.glide(checkbox("wetOnly"));

// The signed, shaped Amount, smoothed: its sign picks the character, its size is the wet.
sm  = psmb.smooth(0.0001, ma.signum(amount) * pow(a, 0.7));
neg = sm < 0;
m   = abs(sm);

// What Amount moves (SPEC §3), per side: Swirl (right) or Throb (left), from the raw |Amount|, picked
// by the smoothed sign, then glided in 4 ms: they arrive while the wet (τ ≈ 23 ms) is still near 0.
fast = psmb.smoothFromStart(ba.tau2pole(0.004));
side2(swirl, throb) = select2(neg, swirl, throb);
rateHz = side2(0.08 + 0.12 * a, 2 + 4 * a);                                   // one sweep in 12.5 → 5 s; 2 → 6 Hz
oct    = side2(1.5 + 1.5 * a, 0.6 + 0.4 * a) : fast;                          // ± octaves
logC   = side2(9.228818690495881, 9.965784284662087) : fast;                  // log2 600 Hz, log2 1 kHz
g      = 0.2 + 0.4 * a;                                                       // |feedback|
fb     = side2(g, 0 - g) : fast;
// The level law and the wet's make-up per side (SPEC §3: Swirl k 0.62 c 0.38, Throb k 0.66 c 0.34),
// both from the raw |Amount| (their pows run per block), then picked.
k      = side2(0.62 * pow(1 - g, 0.3), 0.66 * pow(1 - g * g, 0.38)) : fast;
c      = side2(0.38, 0.34) : fast;
// The Swirl turns across the image (R a quarter-turn after L); the Throb pulses as one.
off    = side2(0.25, 0) : fast;
// Swirl 4 stages (2 notches), Throb 8 (4 notches): the Phaser's chain, its taps glided 5 ms.
w2 = psmb.glide(neg == 0);
w4 = psmb.glide(neg);

// The sweep, the no-jump way (ps_synth.lib `glideHz`: free, its speed glided, never jumped).
ph = syn.glideHz(rateHz) : _, !;
G(s) = psph.gOf(logC + oct * s);

// The bass under 120 Hz stays out: a 4-pole Linkwitz-Riley crossover, in only while the wet is on (its
// sum is an all-pass), coming and going through 20 Hz as the full Phaser's. On a Moon it follows the
// return mix, not the placement switch: in while any dry remains (so moving the slot at a touch of
// Amount doesn't move the bass), out once the dry is gone (on a return it would double the World's bass).
act = psph.actOf((m > 0) * (ret < 1));
on  = psmb.glide(act > 0);
cut = psph.cutG(6.906890595608519, act);                                      // log2 120 Hz

// One side → its dry base, the band the phaser reads, and the wet (the make-up applied).
chain(x, s) = psph.split(cut, on, x) : \(band, base).(base, band, k * psph.phaser(psph.taps(G(s)) : psph.pick(0, w2, 0, w4), fb, 1, band));
// Insert: the band above 120 Hz is (1 − c) dry + k phased at full Amount, the bass dry. On a Moon,
// once the phaser is in (ret reaches 1 at Amount 5 %): the wet alone. At 0 it is the insert's bypass.
ret = wetOnly * min(1, m / 0.12);
out(base, band, w) = base * (1 - ret) + m * (w - c * band * (1 - ret));

// The wet's level as it leaves (the ladder), 0 at Amount 0, and the sweep's phase (the lunation).
level(wl, wr) = psmb.meter(m * wl, m * wr) : hbargraph("level", 0, 1);
lfo = ph : hbargraph("lfo", 0, 1);

process(l, r) = chain(l, syn.sineLin(ph)), chain(r, syn.sineLin(ph + off))
  : \(bl, hl, wl, br, hr, wr).(attach(attach(out(bl, hl, wl), lfo), level(wl, wr)), out(br, hr, wr));
