// One Reverb: the Reverb's core on one bipolar knob. Turned up, a close room opens into a long,
// darker hall; turned down, a bright plate blooms out of a growing gap. The level stays where it was.
// On a Moon the engine sets `wetOnly` (a context control, not a parameter) and it returns the wet alone,
// once there is any: at Amount 0 it is a bypass there as everywhere.
// Spec: ps-fe/planning/audio-modules/audio-effects/one/reverb/SPEC.md
//
// Neutral: Amount 0 is the input, bit for bit (the blend snaps to 0), on a Moon too: the dry leaves
// over Amount's first 5 %, not at the switch. Every inside value comes from the unsmoothed Amount, so its pow runs per block;
// the results are smoothed (ps_reverb.lib). Smoothing lives here, never in the host (MDS §4).
declare name "oneReverb";
declare author "Plantasia Space";
declare version "1.0.1";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psrv = library("ps_reverb.lib");

// Amount is bipolar: + is a natural room that opens into a long, darker hall; − a bright, thin plate
// that blooms out of a growing pre-delay. 0 is off. `a` is the side's depth, 0 … 1.
amount = hslider("amount", 0, -100, 100, 0.01) / 100;
a = abs(amount);
neg = amount < 0;
// Set by the engine from where the slot sits (1 on a Moon), never by the player.
wetOnly = psmb.glide(checkbox("wetOnly"));

// What Amount moves (SPEC §3), per side, from the unsmoothed knob (its pow runs per block). The
// blend and the level law are the same on both sides; the switch at 0 is silent (m is 0 there).
m        = psmb.smooth(0.0001, 0.35 * pow(a, 0.8));
side(pos, nega) = select2(neg, pos, nega);
decay    = side(0.4 * pow(4.5 / 0.4, a), 0.6 * pow(6 / 0.6, a));
bass     = side(1 - 0.4 * a, 1 - 0.5 * a);
damping  = side(12000 * pow(4500 / 12000, a), 14000 * pow(20000 / 14000, a));
pre      = side(25 * a, 10 + 90 * a);
lowCut   = side(250, 250 + 350 * a);
// The + side's tail is held under 12 kHz; the − side's top stays open.
highCutOn = psmb.glide(1 - neg);

wet = psrv.core(pre, decay * bass, decay, damping, 0, 1, lowCut, 1, 12000, highCutOn);

// The level law: the dry lowered by less than the blend, the wet lifted by 3 (a decorrelated tail
// adds power, not amplitude): within ±0.35 dB across Amount (SPEC §3). On a Moon the dry is gone
// once the reverb is in (ret reaches 1 at Amount 5 %); at 0 it passes.
ret = wetOnly * min(1, m / 0.032);
chan(x, w) = x * (1 - 0.3 * m) * (1 - ret) + 3 * m * w;

// The wet's level as it leaves, for the screen: the tail rings on it. 0 at Amount 0.
level(wl, wr) = psmb.meter(3 * m * wl, 3 * m * wr) : hbargraph("level", 0, 1);

process(l, r) = attach(attach(chan(l, wl), level(wl, wr)), psrv.clock), chan(r, wr)
with {
  wl = (l, r) : wet : _, !;
  wr = (l, r) : wet : !, _;
};
