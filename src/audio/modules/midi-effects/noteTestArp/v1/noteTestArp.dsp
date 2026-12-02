// The test arpeggiator: the smallest generator that proves notes in rooms. Only a development build
// offers it (devNoteModules.ts, behind ?noteModules=1); the product Arpeggiator is its own module.
//
// A generator is `notes(n)`: n lanes in, n lanes out (ps_notes.lib). Lane i out is the note held on
// lane i in, sounding only on the steps that pick it.
//
// It keeps no state. What sounds on a step is a function of the step (from the transport, ps_time.lib)
// and the held set (the lanes' gates and keys) at that moment, never of when a gate rose. So a peer
// that hears a note late plays the same step as everyone else from the first step after it arrives:
// the rule every generator follows (MODULE_DESIGN_STANDARD.md §4.4, "Rooms").
//
// * Up / Down: the held keys in pitch order (a tie in pitch goes by lane), one per step.
// * Random: one of the held keys per step, drawn from (room, slot, step), so every peer draws the same.
// * A note sounds for the first half of its step, so the same key on two steps strikes twice.
// * Stopped, it plays nothing.
declare name "noteTestArp";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
tm = library("ps_time.lib");

// The composer passes the module's place in the rack; standalone it is the first.
SLOT = 0;

rate = nentry("rate", 4, 1, 8, 1);      // steps per beat
mode = nentry("mode", 0, 0, 2, 1);      // 0 Up, 1 Down, 2 Random

notes(n) = si.bus(4 * n) <: par(i, n, out(i))
with {
  G(j) = ba.selector(4 * j, 4 * n);
  K(j) = ba.selector(4 * j + 1, 4 * n);
  V(j) = ba.selector(4 * j + 2, 4 * n);
  held(j) = G(j) > 0;

  // Held notes below lane i in pitch order, and how many are held.
  below(i, j) = (si.bus(4 * n) <: held(j), ((si.bus(4 * n) <: K(j), K(i)) : <), ((si.bus(4 * n) <: K(j), K(i)) : ==))
              : \(h, lower, same).(h * (lower + same * (j < i) > 0));
  rank(i) = si.bus(4 * n) <: par(j, n, below(i, j)) :> _;
  count = si.bus(4 * n) <: par(j, n, held(j)) :> _;

  out(i) = si.bus(4 * n) <: (rank(i), count, held(i), K(i), V(i)) : lane;

  lane(r, c, h, k, v) = gate, (k : ba.sAndH(gate)), (v : ba.sAndH(gate)), ((int(tm.whole) * 24 + int(floor(tm.frac * rate) * 24 / rate)) % nt.BEAT_TICKS : ba.sAndH(gate))
  with {
    // The step, from the anchor: whole · rate is an exact integer (≤ 2^24), so it never rounds.
    inBeat = tm.frac * rate;
    step = tm.whole * rate + floor(inBeat);
    size = max(c, 1);
    at = tm.imod(step, size);
    drawn = min(floor(nt.draw(SLOT, step) * size), size - 1);
    target = ba.selectn(3, int(mode), at, size - 1 - at, drawn);
    gate = tm.running * h * (c > 0) * (r == target) * ((inBeat - floor(inBeat)) < 0.5);
  };
};

// Standalone it is only compiled (a generator plays through an instrument): eight lanes.
process = notes(8);
