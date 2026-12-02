// Pitch (ps.pitch): moves each note by semitones, or by degrees of the Orbiter's tonality, then keeps
// it inside Lowest … Lowest + Range. SPEC: ps-fe/planning/audio-modules/midi-effects/pitch/SPEC.md.
//
// A MIDI effect: `notes(n)`, n lanes in and out (ps_notes.lib). Per lane, on the sample its gate
// rises: the key is shifted, then fitted to the range (Block drops it: its gate stays 0; Fold moves
// it by octaves; Limit pins it to the nearer edge). The result is latched, so a turn never bends a
// sounding note. The Range LED (a note dropped) is read on the panel from the notes it shows
// (screen.ts), which mirrors this file and is pinned to it by a test.
declare name "pitch";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");

unit      = nentry("unit", 0, 0, 1, 1);                // 0 semitones, 1 degrees
semitones = nentry("semitones", 0, -48, 48, 1);
degrees   = nentry("degrees", 0, -28, 28, 1);
rangeMode = nentry("rangeMode", 1, 0, 2, 1);           // 0 block, 1 fold, 2 limit
bottom    = nentry("lowest", 0, 0, 127, 1);
range     = nentry("range", 127, 0, 127, 1);

lo = bottom;
hi = min(127, bottom + range);

notes(n) = par(i, n, lane)
with {
  lane(g, k, v, b) = g * pass, key, v, b
  with {
    on = g > g';
    shifted = select2(unit, k + semitones, nt.degreeShift(nt.tonalityRoot, nt.tonalityMask, k, degrees));
    key = nt.fit(rangeMode, lo, hi, shifted) : ba.sAndH(on);
    pass = nt.inRange(lo, hi, shifted) | (rangeMode != 0) : ba.sAndH(on);
  };
};

// Standalone it is only compiled (a MIDI effect plays through an instrument): eight lanes.
process = notes(8);
