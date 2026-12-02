// Auto-panner: an LFO moves the sound between left and right with a constant-power law (the level
// holds wherever it sits). The LFO is one of the Orbiter's nine (ps_synth.lib, the bank: its rate,
// Shape and Depth are shared), read the no-jump way (`syn.glide`): a Play or a seek bends the travel
// onto the LFO's phase, never jumps it; a square's edges take 4 ms. A Low cut that splits keeps the
// bass centred. A stereo source is a balance: each side scaled by its own gain, nothing crosses over.
// Spec: ps-fe/planning/audio-modules/audio-effects/autoPanner/SPEC.md
//
// Neutral: Amount 0 % (the default) at Trim 0 dB is the input, bit-exact, at any LFO or Low cut, and
// so is the LFO's connection off: both gains snap to exactly 1. No transcendental call per sample.
declare name "autoPanner";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psch = library("ps_chorus.lib");
syn = library("ps_synth.lib");

// The LFO it reads (0 … 8: LFO 1 X … 3 Z) and its connection's on/off.
lfoInput = hslider("lfoInput", 0, 0, 8, 1);
lfoOn    = hslider("lfoOn", 1, 0, 1, 1) : psmb.glide;
amount   = psmb.smooth(0.0001, hslider("amount", 0, 0, 100, 0.01) / 100) * lfoOn;
lowCutHz = hslider("lowCut", 20, 20, 1000, 1);
trim     = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

//---------------------------------- the motion --------------------------------------------
// The LFO, −1 … 1 at its Depth, then Amount: −1 hard left … +1 hard right.
w   = syn.glide(lfoInput);
ph  = w : _, !, !;
cy  = w : !, _, !;
inc = w : !, !, _;
p   = amount * syn.glideAt(lfoInput, ph, cy, inc);

//---------------------------------- the pan law -------------------------------------------
// Constant power, p −1 hard left … +1 hard right: gL = √2·sin(π/4·(1 − p)), gR = √2·sin(π/4·(1 + p)),
// from the sine table. Both exactly 1 at Amount 0 (snapped, or the connection off), so the input
// passes bit for bit.
SQRT2 = 1.4142135623730951;
gain(q) = select2(amount == 0, SQRT2 * syn.sineLin(q / 8), 1);

// Below the cut the sound isn't panned: a Linkwitz-Riley crossover (ps_chorus.lib), the low band
// centred, the high band panned: lo + g·hi. The bands are in phase at every frequency, so the pan
// never turns round near the cut (the dry minus a 4-pole high-pass, x + (g − 1)·hp(x), comes out
// +4.6 dB on the silent side at the cut). Their sum is an allpass, not the input: so the split
// crossfades in (5 ms) only while the cut is on AND the smoothed Amount is above 0 (it leaves only
// once the gains are back at 1), and with either off the side is g·x exactly (the split removed bit
// for bit; at Amount 0, the input). One crossover per side, routed once.
loOn = psmb.glide(lowCutHz > 20);
on = loOn * psmb.glide(amount > 0);
side(g, x) = x <: _, psch.crossover(lowCutHz) : \(d, lo, hi).((g * d + (lo + g * hi - g * d) * on) * trim);

// The phase, for the screen and the scene: where the sound is now.
lfo = ph : hbargraph("lfo", 0, 1);

process(l, r) = attach(side(gain(1 - p), l), lfo), side(gain(1 + p), r);
