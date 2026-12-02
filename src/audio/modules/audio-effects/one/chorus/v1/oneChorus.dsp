// One Chorus: the Chorus's Classic core on one bipolar knob. Turned right, Sway: the sound gets wider
// and softly moving, slow and wide. Turned left, Shimmer: fast and shallow, glassy. The bass stays
// dry below a fixed 120 Hz split, and the level stays where it was. On a Moon the engine sets
// `wetOnly` (a context control, not a parameter) and it returns the wet alone.
// Spec: ps-fe/planning/audio-modules/audio-effects/one/chorus/SPEC.md
//
// Neutral: Amount 0 is the input, bit for bit (m snaps to 0), on a Moon too: the dry leaves over
// Amount's first 5 %, not at the switch.
// Every inside value comes from the unsmoothed Amount, so its pow runs per block; the results are
// smoothed. Smoothing lives here, never in the host (MDS §4).
declare name "oneChorus";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psch = library("ps_chorus.lib");
syn = library("ps_synth.lib");

// Amount is bipolar: + Sway, − Shimmer, 0 off. `a` is the side's depth, 0 … 1.
amount = hslider("amount", 0, -100, 100, 0.01) / 100;
a = abs(amount);
neg = amount < 0;
// Set by the engine from where the slot sits (1 on a Moon), never by the player.
wetOnly = psmb.glide(checkbox("wetOnly"));

// What Amount moves (SPEC §3), per side. Both sides are the same graph: the cost doesn't depend on
// the sign, and the jump between them at 0 is silent (m is 0 there).
side(pos, nega) = select2(neg, pos, nega);
m     = psmb.smooth(0.0001, pow(a, 0.7));
hz    = side(0.4 + 0.7 * a, 2.5 + 3.5 * a);
swing = side(0.6 + 3.9 * a, 0.15 + 0.65 * a) * ma.SR / 1000 : psmb.smoo;

// The sway, the no-jump way (ps_synth.lib `glideHz`: free, its speed glided, never jumped): a delay line's.
// Classic: 7 ms, L and R in antiphase.
sways = syn.glideHz(hz) : _, ! <: syn.sineLin, (+(0.5) : syn.sineLin);
dA = sways : _, ! : *(swing) : +(ma.SR * 7 / 1000);
dB = sways : !, _ : *(swing) : +(ma.SR * 7 / 1000);

// The level law (insert): x + m·(0.7·wet − 0.3·hp(x)). The dry is the baseline, the dip and the wet
// act above the 120 Hz cut only, so the bass is untouched and Amount 0 is exact. On a Moon, once the
// chorus is in: m·wet, high-passed on purpose (the World's dry already carries the bass).
ret = wetOnly * min(1, m / 0.12);
voice(x, d) = ins + (mw - ins) * ret, mw
with {
  h = psch.hp(120, x);
  mw = m * (h : psch.line(d));
  ins = x + 0.7 * mw - 0.3 * m * h;
};

// The wet's level as it leaves, for the screen: 0 at Amount 0. The clock rides on the left output,
// for the screen's motion.
level(wl, wr) = psmb.meter(wl, wr) : hbargraph("level", 0, 1);

process(l, r) = attach(attach(outL, level(wl, wr)), psmb.clock), outR
with {
  vl = voice(l, dA);
  vr = voice(r, dB);
  outL = vl : _, !;
  wl = vl : !, _;
  outR = vr : _, !;
  wr = vr : !, _;
};
