// One Echo: the Delay's core on one bipolar knob. Right: a dub echo, ping-pong at 1/8D of the tempo,
// one soft repeat growing into a long, darker trail. Left: a slapback, one quick centred repeat right
// behind the sound (80 → 140 ms), on its own short line. The level stays where it was.
// Spec: ps-fe/planning/audio-modules/audio-effects/one/echo/SPEC.md
//
// Neutral: Amount 0 is the input, bit for bit (both sides' levels snap to 0), on a Moon too: the dry
// leaves over Amount's first 5 %, not at the switch. Every inside value comes
// from the unsmoothed Amount, so its pow runs per block; the results are smoothed. Smoothing lives
// here, never in the host (MDS §4).
declare name "oneEcho";
declare author "Plantasia Space";
declare version "1.0.1";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psdl = library("ps_delay.lib");
tm = library("ps_time.lib");

amount = hslider("amount", 0, -100, 100, 0.01) / 100;
// Each side's depth, 0 … 1; the other side's is 0.
up   = max(0, amount);
down = max(0, -amount);
// On a Moon the unit returns its echoes alone once there are any (the World side carries the dry). Set by the engine
// from where the slot sits (a context control), never by the player.
wetOnly = psmb.glide(checkbox("wetOnly"));

// What Amount moves (SPEC §3), per side. Both lines run all the time, so crossing 0 never retimes a
// tail: each side's repeats fade with their own level.
mUp   = psmb.smooth(0.0001, pow(up, 0.8));
mDown = psmb.smooth(0.0001, pow(down, 0.8));

// Right: the dub echo. Ping-pong at 1/8D, feedback 15 → 60 %, High cut 9 → 2.5 kHz in the loop.
dubD    = tm.samples(3, 4) : psdl.target : psdl.tape;
dubG    = psmb.smooth(0.0001, 0.15 + 0.45 * up);
dubLoop = psdl.guard : psdl.cuts(150, 1, 9000 * pow(2500 / 9000, up), 1);
dub(l, r) = psdl.feed(1, l, r) : psdl.pair(dubD, 1, dubG, dubLoop);

// Left: the slapback. Free time 80 → 140 ms, feedback 0 → 20 %, bright (120 Hz / 12 kHz), centred.
slapD    = (80 + 60 * down) * ma.SR / 1000 : rint : psdl.tape;
slapG    = psmb.smooth(0.0001, 0.2 * down);
slapLoop = psdl.guard : psdl.cuts(120, 1, 12000, 1);
slap(l, r) = (l + r) * 0.5 : psdl.slap(slapD, slapG, slapLoop);

// The level law, one for both sides: the dry dips by 12 % of the echoes' level (decorrelated echoes
// add power, not amplitude): within ±1.5 dB across Amount (SPEC §3). On a Moon the dry is gone once
// the echo is in (ret reaches 1 at Amount 5 %); at 0 it passes.
ret = wetOnly * min(1, (mUp + mDown) / 0.09);
chan(x, e) = x * (1 - 0.12 * (mUp + mDown)) * (1 - ret) + e;

// Each side's echoes as they leave, for the screen and the echoes scene: 0 at Amount 0.
wetL(e) = psdl.side(e) : hbargraph("wetL", 0, 1);
wetR(e) = psdl.side(e) : hbargraph("wetR", 0, 1);

process(l, r) = attach(attach(chan(l, el), wetL(el)), psmb.clock), attach(chan(r, er), wetR(er))
with {
  dw = (l, r) : dub;
  s = slap(l, r);
  el = mUp * (dw : _, !) + mDown * s;
  er = mUp * (dw : !, _) + mDown * s;
};
