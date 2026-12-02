// Stereo widener: mid/side width. Width makes the image narrower (0 % is mono) or wider (200 %: the
// side doubled); Spread opens a mono sound into stereo (a 12 ms copy of the mid added to one side and
// taken from the other, so it cancels in the mono sum); Bass mono takes the side's lows out (a 4-pole
// high-pass on the side only). The level is held: both sides scale by a measured gain, so a wider
// sound isn't a louder one and a mono input passes untouched.
// Spec: ps-fe/planning/audio-modules/audio-effects/stereoWidener/SPEC.md (v1.2)
//
// Neutral: Width 100 %, Spread 0 %, Bass mono Off (the defaults) is the input, bit-exact, at any
// Dry/wet: the whole image path crossfades out (5 ms, snapped), since m + s is not l in float. Dry/wet
// 0 % is the input at any setting. The cut's tan runs per block; nothing per sample calls a
// transcendental (the level hold's sqrt is wasm's own f32.sqrt).
declare name "stereoWidener";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psch = library("ps_chorus.lib");

widthC  = hslider("width", 100, 0, 200, 0.01);
spreadC = hslider("spread", 0, 0, 100, 0.01);
bassC   = hslider("bassMono", 20, 20, 500, 1);            // 20 = Off
width   = psmb.smooth(0.0001, widthC / 100);
spread  = psmb.smooth(0.0001, spreadC / 100);
mix     = psmb.smooth(0.001, hslider("mix", 100, 0, 100, 0.01) / 100);
trim    = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

// Anything to do at all (SPEC §2 "neutral"). From the smoothed Width and Spread (each snaps onto its
// target), so a jump back to 100 % glides there before the image path fades out, never cut mid-glide.
// Bass mono is Off up to 20.5 Hz, where its knob reads "Off" (an axis near Off can send 20.3).
on     = psmb.glide((width != 1) | (spread > 0) | (bassC > 20.5));
bassOn = psmb.glide(bassC > 20.5);

//---------------------------------- Spread and Bass mono -----------------------------------
// Spread's copy: the mid 12 ms late (Lauridsen, SPEC §3.2). A 4096 line: 2304 samples at 192 kHz.
deco = de.delay(4096, int(0.012 * ma.SR));

// Bass mono (SPEC §3.3): the shared phase-matched filter (`psch.bassMono`, ps_chorus.lib, the Utility's
// too) on the mid and the side, and its high band on Spread's copy. Each crossfades out when Off, bit for bit.
bassG = psch.bassG(bassC);

//---------------------------------- the level held -----------------------------------------
// SPEC §3.1: against the image as Bass mono leaves it at Width 100 % and no Spread (m² + sb²), the
// image's m² + s'², each a one-pole average over 0.1 s; both sides × √(ref / image), capped at +6 dB.
// The image's side power is built from averages taken before Width and Spread scale it,
// P(s') = w²·(P(sb) + k²·P(db) + 2k·P(sb·db)), so a knob move lands at once and only the music's own
// changes go through the follower. A mono input (s = 0, Spread 0) reads exactly 1. Squares written
// a · max(a, 0) (a = |x|), the knobs' too: FAUST turns x · x into pow.
sq(x) = abs(x) <: _ * max(_, 0);
avg = si.smooth(ba.tau2pole(0.1));
EPS = 1e-12;
GMAX = 2;
gain(m, sb, db) = min(GMAX, sqrt((pm + psb + EPS) / (pm + sq(width) * pu + EPS)))
with {
  pm  = sq(m) : avg;
  psb = sq(sb) : avg;
  pu  = psb + sq(spread) * (sq(db) : avg) + 2 * spread * (sb * db : avg);
};

//---------------------------------- the readings -------------------------------------------
// The mid and the side, each a peak follower (10 ms up, 150 ms down) in twentieths, packed
// mid · 32 + side (0 … 20 each): the screen's width is side / mid, its correlation
// (mid² − side²) / (mid² + side²). `imageIn` is the input's, `image` the output's; the unit's clock
// (ps_mixbus.lib) moves the waves, as every moving picture.
fol(x) = abs(x) : psmb.follow(psmb.METER_UP, psmb.METER_DOWN) : min(1) : *(20) : rint;
packed(l, r) = fol((l + r) * 0.5) * 32 + fol((l - r) * 0.5);

//---------------------------------- out ----------------------------------------------------
// x + (y − x)·k: exactly the input at k = 0 (the bypass, Dry/wet 0 %), exactly the image at k = 1 (so
// Width 0 gives L = R bit for bit).
k = mix * on;
chan(x, y) = select2(k == 1, x + (y - x) * k, y);

// The output's reading is taken before Trim: a level, not the image, so it can't push the mid into the
// followers' ceiling and skew the correlation.
process(l, r) = attach(attach(attach(oL * trim, packed(l, r) : hbargraph("imageIn", 0, 1024)), packed(oL, oR) : hbargraph("image", 0, 1024)), psmb.clock), oR * trim
with {
  m  = (l + r) * 0.5;
  s  = (l - r) * 0.5;
  mb = (m, s) : psch.bassMono(bassG, bassOn) : _, !;
  sb = (m, s) : psch.bassMono(bassG, bassOn) : !, _;
  db = m : deco : psch.bassHi(bassG, bassOn);
  sd = (sb + spread * db) * width;
  g  = gain(mb, sb, db);
  oL = chan(l, (mb + sd) * g);
  oR = chan(r, (mb - sd) * g);
};
