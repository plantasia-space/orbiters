// Velocity (ps.velocity): reshapes each note's velocity through a curve, from an input window to an
// output range, with an optional random spread. SPEC: ps-fe/planning/audio-modules/midi-effects/velocity/SPEC.md.
//
// A MIDI effect: `notes(n)`, n lanes in and out (ps_notes.lib). Per lane, on the sample its gate rises
// (latched, so a held note keeps its velocity and a change applies from the next note):
//   1. the window lo … hi = Lowest … Lowest + Range; outside it Clip pins, Gate drops the note, Fixed
//      plays everything at Fixed;
//   2. x = where v sits in the window, 0 … 1;
//   3. Drive: x^(4^−drive); Compand: ½ + ½ · sign(u) · |u|^(4^−compand), u = 2x − 1. No `pow` per
//      sample (MDS §4.1): a^g is 2^(g · log2 a) through ps_mixbus.lib's arithmetic and tables; at 0 %
//      a curve is skipped, so the defaults stay exact;
//   4. y = Out low + (Out high − Out low) · x, plus Random · (2 · draw − 1), rounded into 1 … 127.
// At the defaults every velocity passes unchanged, bit-exact.
//
// Random draws per note from (room, slot, the beat the note started on, its key) (ps_notes.lib
// `noteDraw`): a note late on one peer still draws what it draws everywhere, and a late joiner needs
// nothing carried.
//
// src/audio/modules/midi-effects/velocity/v1/curve.ts is this file on the main thread (the plot and
// the mirror); tests/audio/modules/midiEffects/velocity.test.ts holds the two equal.
declare name "velocity";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
mx = library("ps_mixbus.lib");

// The composer passes the module's place: its part of the draws' seed.
SLOT = 0;

//---------------------------------- parameters --------------------------------------------
drive   = hslider("drive", 0, -100, 100, 1) / 100;
compand = hslider("compand", 0, -100, 100, 1) / 100;
random  = hslider("random", 0, 0, 64, 1);
mode    = nentry("mode", 0, 0, 2, 1);                  // 0 clip, 1 gate, 2 fixed
bottom  = nentry("lowest", 1, 1, 127, 1);
range   = nentry("range", 126, 0, 126, 1);
fixed   = nentry("fixed", 100, 1, 127, 1);
outLow  = nentry("outLow", 1, 1, 127, 1);
outHigh = nentry("outHigh", 127, 1, 127, 1);

lo = bottom;
hi = min(127, bottom + range);
// a^g without pow: 2^(g · log2 a), log2 a = dB / 6.0206.
powA = \(a, g).(g * (max(a, 0.000001) : mx.lin2db) * 0.16609640474436813 : mx.pow2);
gDrive = mx.pow2(-2 * drive);
gComp  = mx.pow2(-2 * compand);
// The defaults change nothing: the played velocity passes as it came (a fraction too).
neutral = (mode == 0) * (bottom == 1) * (range == 126) * (outLow == 1) * (outHigh == 127) * (drive == 0) * (compand == 0) * (random == 0);

// v held from the last sample w was 1 (ba.sAndH): written to a table's first cell only then.
hold = \(w, v).(rwtable(2, 0.0, int(w == 0), v, 0));

// The curve, steps 1 … 3 and the output range: a velocity in, its place on the curve out (no Random).
curve = \(v).(select2(mode == 2, outLow + (outHigh - outLow) * x, fixed)
with {
  x0 = select2(hi > lo, 1, (min(hi, max(lo, v)) - lo) / max(1, hi - lo));
  x1 = select2(drive != 0, x0, powA(x0, gDrive));
  u = 2 * x1 - 1;
  x = select2(compand != 0, x1, 0.5 + 0.5 * ma.signum(u) * powA(abs(u), gComp));
});

// Velocities are whole numbers, so the curve is a table of every one, 0 … 127: one cell worked out a
// sample (a full turn every 128 samples, 2.7 ms), read by every lane. One curve a sample, not one a
// lane: the log and the power are the module's cost.
filling = (+(1) : %(128)) ~ _;
curved = \(v).(rwtable(128, 0.0, int(filling), filling : curve, int(max(0, min(127, rint(v))))));

//---------------------------------- notes(n) ----------------------------------------------
notes(n) = par(i, n, lane)
with {
  lane(g, k, v, b) = g * pass, k, vel, b
  with {
    o = g > g';
    inside = nt.inRange(lo, hi, v);
    jitter = random * (2 * nt.noteDraw(SLOT, b, k) - 1);
    shaped = max(1, min(127, rint((v : curved) + jitter)));
    vel = (o, select2(neutral, shaped, v)) : hold;
    pass = (o, inside | (mode != 1)) : hold;
  };
};

// Standalone it is only compiled (a MIDI effect plays through an instrument): eight lanes.
process = notes(8);
