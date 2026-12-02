// Tremolo: an LFO moves the level up and down, from a smooth swell to a hard chop. The LFO is one of
// the Orbiter's nine (ps_synth.lib, the bank: its rate, Shape and Depth are shared), read the no-jump
// way (`syn.glide`): a Play or a seek bends the pulse onto the LFO's phase, never jumps it. The peaks
// stay at the input's level; Depth sets how far it dips. Spread lets the right side's pulse trail
// the left's by up to a quarter of a cycle.
// Spec: ps-fe/planning/audio-modules/audio-effects/tremolo/SPEC.md
//
// Neutral: Depth 0 % (the default) at Trim 0 dB is the input, bit-exact, at any LFO, Spread or
// Dry/wet, and so is the LFO's connection off: both gains snap to exactly 1. No transcendental call
// per sample.
declare name "tremolo";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
syn = library("ps_synth.lib");

// The LFO it reads (0 … 8: LFO 1 X … 3 Z) and its connection's on/off.
lfoInput = hslider("lfoInput", 0, 0, 8, 1);
lfoOn    = hslider("lfoOn", 1, 0, 1, 1) : psmb.glide;
depth    = psmb.smooth(0.0001, hslider("depth", 0, 0, 100, 0.01) / 100);
spreadT  = hslider("spread", 0, 0, 90, 0.01) / 360;        // the right side's lag, in cycles
mix      = psmb.smooth(0.001, hslider("mix", 100, 0, 100, 0.01) / 100);
trim     = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

//---------------------------------- the motion --------------------------------------------
// Where the LFO is: its phase, its cycle, its speed. The right side has its own phase, kept Spread
// behind the left's, its speed 0.5 … 1.5× the LFO's whatever moves it (a Spread jump, a seek, both at
// once), so its edges never get shorter than ⅔ of their length.
w   = syn.glide(lfoInput);
ph  = w : _, !, !;
cy  = w : !, _, !;
inc = w : !, !, _;
rw  = syn.trail(ph, cy, inc, spreadT);

//---------------------------------- the gain law ------------------------------------------
// Open (1) where the LFO is −1, down to 1 − Depth·Dry/wet where it is +1 (the LFO's own Depth scales
// its swing first). The peaks stay at the input's level, the average drops with Depth (SPEC §3.1).
// Exactly 1 at Depth 0. Dry/wet on a gain is a shallower dip: x + (g·x − x)·mix is the same law at
// Depth·Dry/wet, so the two fold into one amount (exactly 0, so both gains exactly 1, when either is).
dip = depth * mix * lfoOn;
gain(p, c) = select2(dip == 0, 1 - dip * (1 + syn.glideAt(lfoInput, p, c, inc)) / 2, 1);
gL = gain(ph, cy);
// At Spread 0°, once the right phase has caught up, the right side takes the left's gain itself (a
// mono input stays mono, bit for bit): its own read crossfades out (5 ms, snapped) when it no longer
// differs.
pR = rw : _, !;
rOn = psmb.glide((spreadT > 0) | (abs(syn.wrap(pR - ph + 0.5) - 0.5) > 0.00001));
gR = gL + ((rw : gain) - gL) * rOn;

// The phase, for the screen and the scene: where the pulse is now.
lfo = ph : hbargraph("lfo", 0, 1);

process(l, r) = attach(l * gL * trim, lfo), r * gR * trim;
