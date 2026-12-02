// Vibrato: one short line per side whose read sways, so the pitch wavers above and below the note.
// Depth in cents; the sway is one of the Orbiter's nine LFOs (ps_synth.lib, the bank: its rate, Shape
// and Depth are shared), read the no-jump way; Spread swings the two sides apart. Depth is in tune
// with a sine (its cents are the sine's peaks); another Shape bends the pitch its own way.
// Spec: ps-fe/planning/audio-modules/audio-effects/vibrato/SPEC.md
//
// Neutral: Depth 0 ct (the default), or the LFO's connection off, is the input, bit-exact and with no
// latency, at any LFO, Spread or Dry/wet: the read's base drains to exactly 0 and the side passes the dry itself
// (ps_moddelay.lib `sway`). Dry/wet 0 % is the input too. On a Moon as on the World: a bypass is
// never a cut, a unit behind this one still hears the sound. No transcendental call per sample.
declare name "vibrato";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psmd = library("ps_moddelay.lib");
syn = library("ps_synth.lib");

// The LFO it reads (0 … 8: LFO 1 X … 3 Z) and its connection's on/off.
lfoInput = hslider("lfoInput", 0, 0, 8, 1);
lfoOn   = hslider("lfoOn", 1, 0, 1, 1) : psmb.glide;
depth   = hslider("depth", 0, 0, 300, 0.01);
spread  = hslider("spread", 0, 0, 100, 0.01) / 100;
mix     = psmb.smooth(0.001, hslider("mix", 100, 0, 100, 0.01) / 100);
trim    = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

//---------------------------------- the motion --------------------------------------------
// The LFO the read sways on: its phase, cycle and speed. On the tempo and running, it is on the
// transport's phase, so the cycle starts on the beat: in tune and rising. A Play or a seek bends it
// there (at most ±½ of its speed), never jumps it.

// The right side's phase offset, half a cycle × Spread, moving at most ¼ of the speed: a moving
// offset is a pitch, so a Spread jump swings the right side at most 1.25× (SPEC §3.4).
rOff(inc) = (\(y).(y + max(0 - 0.25 * inc, min(0.25 * inc, 0.5 * spread - y)))) ~ _;

// The speed swing asked, snapped to 0, and 0 with the LFO's connection off (the read then drains to
// the dry). A read's speed swings 1 ± k, so its pitch peaks are log2(1 + k) up and log2(1 − k) down:
// k = tanh(cents · ln 2 / 1200) makes their mean exactly Depth (a plain k = cents · ln 2 / 1200 heard
// 300 ct as +277 / −329). The tanh runs per block, on the knob.
CENT = 0.000577622650466621;
k = psmb.smooth(0.000001, ma.tanh(depth * CENT)) * lfoOn;

// The line: 2^13 floats per side, so the swing can reach 30 ms (300 ct down to 0.92 Hz) up to 96 kHz;
// above, it is held to what the line holds (21 ms at 192 kHz).
NV = 8192;
AMAX = min(0.030 * ma.SR, (NV - 3 - psmd.FLOOR) / 2);

//---------------------------------- one side ----------------------------------------------
// The read d = B + A·c, c the LFO a quarter cycle on (cos θ for a sine) at its Depth; under the
// guard the line crossfades to the dry by B / 2, and at B = 0
// the side is the dry itself, even if the line held a non-finite value (above the guard it holds no
// dry at all, so a Moon's return needs no switch). Then
// Dry/wet as the Chorus's x + (side − x)·mix: x exactly at 0 %, and at every Dry/wet whenever the
// side is x.
// The line's read holds its slope under a sample a sample (ps_moddelay.lib `slewRead`): a square's
// edge at a deep Depth never runs it backwards.
side(c, inc, x) = psmd.sway(AMAX, k, inc, c) : \(B, d).(out(B, d))
with {
  out(B, d) = (x + (v - x) * mix) * trim
  with {
    g = min(1, B / psmd.FLOOR);
    v = select2(B == 0, x * (1 - g) + g * psmd.lineN(NV, d, x), x);
  };
};

// The LFO a quarter cycle on, each side's (the right Spread later), the speed, and the phase.
sways = syn.glide(lfoInput) : \(ph, cy, inc).(at(ph, cy, inc, 0.25), at(ph, cy, inc, 0.25 + rOff(inc)), inc, ph)
with {
  at(ph, cy, inc, o) = syn.glideAt(lfoInput, ph + o, cy, inc);
};

// The phase, for the screen and the scene: the cycle in hundredths.
lfo = hbargraph("lfo", 0, 1);

process(l, r) = (l, r, sways) : \(l, r, cl, cr, inc, ph).(attach(side(cl, inc, l), ph : lfo), side(cr, inc, r));
