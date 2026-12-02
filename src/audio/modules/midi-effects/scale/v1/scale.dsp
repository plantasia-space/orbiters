// Scale (ps.scale): moves each note outside a scale onto it, or drops it. SPEC:
// ps-fe/planning/audio-modules/midi-effects/scale/SPEC.md.
//
// A MIDI effect: `notes(n)`, n lanes in and out (ps_notes.lib). Per lane, on the sample its gate
// rises: a key outside Lowest … Lowest + Range passes untouched; one inside is transposed (folded
// into 0 … 127), then snapped to the scale in use: the Orbiter's tonality while following, else
// Root and Scale (or the User mask). The result is latched, so a held note never moves and its
// release sounds where it began. Block drops a note outside the scale: its gate stays 0.
declare name "scale";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
sc = library("ps_scales.lib");

follow    = nentry("followTonality", 1, 0, 1, 1);     // 0 off, 1 on
ownRoot   = nentry("root", 0, 0, 11, 1);
scaleId   = nentry("scale", 0, 0, 35, 1);              // SCALES order; 35 = user
userScale = nentry("userScale", 2741, 0, 4095, 1);
direction = nentry("direction", 0, 0, 3, 1);           // 0 nearest, 1 down, 2 up, 3 block
transpose = nentry("transpose", 0, -36, 36, 1);
bottom    = nentry("lowest", 0, 0, 127, 1);
range     = nentry("range", 127, 0, 127, 1);

// The root is always in the scale.
ownMask = select2(scaleId >= sc.COUNT, sc.mask(scaleId), int(userScale) | 1);
root = select2(follow, ownRoot, nt.tonalityRoot);
mask = select2(follow, ownMask, nt.tonalityMask);

notes(n) = par(i, n, lane)
with {
  lane(g, k, v, b) = g * pass, key, v, b
  with {
    on = g > g';
    inside = nt.inRange(bottom, min(127, bottom + range), k);
    t = nt.foldMidi(k + transpose);
    snapped = nt.snap(direction, root, mask, t);
    key = select2(inside, k, (snapped : _, !)) : ba.sAndH(on);
    pass = (1 - inside) | (direction != 3) | (snapped : !, _) : ba.sAndH(on);
  };
};

// Standalone it is only compiled (a MIDI effect plays through an instrument): eight lanes.
process = notes(8);
