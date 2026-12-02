// Delay: a stereo feedback delay with Ping-pong as a toggle, synced to the tempo (1/8D) or free in
// ms, Feedback up to 95 %, Low / High cut in the loop and Freeze. Moving the time bends the repeats
// like tape (ps_delay.lib).
// Spec: ps-fe/planning/audio-modules/audio-effects/delay/SPEC.md
//
// Neutral: Dry/wet 0 % (the default) at Trim 0 dB is the input, bit-exact: the module loads as a
// bypass. Low cut at 20 Hz and High cut at 20 kHz are crossfaded out of the loop. Smoothing lives
// here, never in the host (MDS §4). No transcendental call per sample.
declare name "delay";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psdl = library("ps_delay.lib");
tm = library("ps_time.lib");

sync      = hslider("sync", 1, 0, 1, 1);                 // 0 Off (ms) · 1 On (the tempo)
rate      = nentry("rate", 3, 0, 11, 1);                 // RATES (arp.ts): 1/2 … 1/32T, 3 = 1/8D
timeMs    = hslider("timeMs", 250, 1, 2000, 1);
pingPong  = hslider("pingPong", 0, 0, 1, 1);             // 0 Off (Stereo) · 1 On
feedback  = psmb.smooth(0.0001, hslider("feedback", 35, 0, 95, 0.01) / 100);
lowCutHz  = hslider("lowCut", 20, 20, 2000, 1);
highCutHz = hslider("highCut", 20000, 1000, 20000, 10);
freeze    = hslider("freeze", 0, 0, 1, 1);               // 0 Off · 1 On
mix       = psmb.smooth(0.001, hslider("mix", 0, 0, 100, 0.01) / 100);
trim      = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

// The rate as n / d beats, in RATES' order.
rateN = ba.selectn(12, rate, 2, 3, 1, 3, 2, 1, 3, 1, 1, 1, 1, 1);
rateD = ba.selectn(12, rate, 1, 2, 1, 4, 3, 2, 8, 3, 4, 6, 8, 12);

// The time: from the unsmoothed controls, at block rate (Sync is not glided), then the tape glide.
d = select2(sync, timeMs * ma.SR / 1000, tm.samples(rateN, rateD)) : psdl.target : psdl.tape;

// Live switches glide over 5 ms (MDS §6.1).
p   = psmb.glide(pingPong);
frz = psmb.glide(freeze);
// Frozen: the input fades out, the loop holds at unity and the cuts leave it, so the pattern holds
// without darkening away.
g    = feedback * (1 - frz) + psdl.FROZEN * frz;
// The cuts read Off at their ends as the panel does: 20 Hz, and 19 990 Hz and up (High cut steps by 10).
loop = psdl.guard : psdl.cuts(lowCutHz, psmb.glide(lowCutHz > 20) * (1 - frz), highCutHz, psmb.glide(highCutHz < 19990) * (1 - frz));

wet(l, r) = psdl.feed(p, l * (1 - frz), r * (1 - frz)) : psdl.pair(d, p, g, loop);

// Each line's level as it leaves, for the screen and the echoes scene: 0 at Dry/wet 0 %.
wetL(w) = psdl.side(w * mix) : hbargraph("wetL", 0, 1);
wetR(w) = psdl.side(w * mix) : hbargraph("wetR", 0, 1);

// x·(1 − mix) + wet·mix: exactly x at 0 %, exactly the wet at 100 % (on a Moon nothing of the dry
// leaks through). The readings and the clock ride on the outputs.
process(l, r) = attach(attach(out(l, wl), wetL(wl)), psmb.clock), attach(out(r, wr), wetR(wr))
with {
  w = (l, r) : wet;
  wl = w : _, !;
  wr = w : !, _;
  out(x, y) = (x * (1 - mix) + y * mix) * trim;
};
