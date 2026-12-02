// The test MIDI effect: the note equivalent of faustTestGain, the smallest `midi` module that proves
// a note chain end to end. It moves every note by `semitones`. Only a development build offers it
// (devNoteModules.ts, ?noteModules=1); the product Pitch module is its own.
//
// A MIDI effect is `notes(n)`: n lanes in, n lanes out (ps_notes.lib). It changes `key` only; `gate`
// and `vel` pass. A key moves only on a rising gate, so turning the knob never bends a note that is
// sounding, and a release keeps the pitch it had.
declare name "noteTestTranspose";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");

semitones = nentry("semitones", 0, -48, 48, 1);

notes(n) = par(i, n, lane)
with {
  lane(g, k, v, b) = g, (k + semitones : max(0) : min(127) : ba.sAndH(g > g')), v, b;
};

// Standalone it is only compiled (a MIDI effect plays through an instrument): eight lanes.
process = notes(8);
