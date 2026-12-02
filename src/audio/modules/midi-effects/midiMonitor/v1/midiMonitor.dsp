// MIDI Monitor (ps.midiMonitor): notes in, the same notes out. It shows what reaches it and changes
// nothing. SPEC: ps-fe/planning/audio-modules/midi-effects/midiMonitor/SPEC.md.
//
// A MIDI effect: `notes(n)`, n lanes in and out (ps_notes.lib). gate, key and velocity pass as they
// are. View and Freeze only choose what the screen shows; they are read here so they stay controls of
// the compiled unit (a toggle, an axis, a preset and a room reach them like any parameter), by a
// comparison that can never change a key: a key is 0 or more, and the other side is 0 or less.
declare name "midiMonitor";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");

view   = nentry("view", 0, 0, 1, 1);     // 0 keys, 1 log
freeze = nentry("freeze", 0, 0, 1, 1);   // 0 off, 1 on

notes(n) = par(i, n, lane)
with {
  lane(g, k, v, b) = g, (k : max(0 - view - freeze)), v, b;
};

// Standalone it is only compiled (a MIDI effect plays through an instrument): eight lanes.
process = notes(8);
