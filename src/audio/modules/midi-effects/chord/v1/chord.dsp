// Chord (ps.chord): each played note becomes a chord of up to six notes, from a chord set (one chord
// for each note of the octave, counted from the Orbiter's root) or built In key on the Orbiter's
// scale; then inverted, tilted and optionally strummed.
// SPEC: ps-fe/planning/audio-modules/midi-effects/chord/SPEC.md.
//
// A MIDI effect that adds lanes: `notes(n)`, n lanes in, n × N out (ps_notes.lib), N the structural
// Notes the composer passes as LANES_OUT. Copy c of lane i is lane c · n + i: c = 0 the chord's first
// note (the played note in every factory set and shape), c = 1 … N − 1 the rest, low to high as stored.
//
// Per input lane, everything is latched on its rising gate (SPEC §3.1): a knob, a set edit or a
// tonality change never alters a sounding chord.
// * Pitch per copy (§3.3, §3.4): Set, chord j = (k − root) mod 12, k + its cell (−25 empty); In key,
//   nt.degreeShift by the shape's step c, on the played note's major scale when there is no scale.
// * Invert (§3.5): the eligible copies (not empty) ranked by (pitch, c); each moves by octaves; ranked
//   again. With N ≤ 6 a rank is a sum of compares, unrolled at compile time.
// * Velocity (§3.6): tilt by the rank after inverting; Level on the added notes; under 1 silent; a key
//   outside 0 … 127 silent (it keeps its rank).
// * Strum (§3.7): a per-lane onset counter, reset by the lane's rising gate, opens each copy's gate
//   r · strum later (r the rank, from the top for Down); every copy ends with the key. 1 ms plays as 0.
//
// src/audio/modules/midi-effects/chord/v1/chord.ts is this file on the main thread (the screen and
// routeNote); tests/audio/modules/midiEffects/chord.test.ts holds the two equal.
declare name "chord";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
sc = library("ps_scales.lib");
ch = library("ps_chords.lib");

// The composer passes the module's place and its lanes out per lane in (Notes).
SLOT = 0;
LANES_OUT = 3;
N = LANES_OUT;
MAX_NOTES = 6;
MAJOR = sc.mask(0);

//---------------------------------- parameters --------------------------------------------
source     = nentry("source", 0, 0, 1, 1);                  // 0 set, 1 in key
shape      = nentry("shape", 0, 0, 11, 1);
// Whole percents: a velocity is worked out from whole numbers and one division (§3.6), so the unit
// and its mirror round it the same way.
level      = hslider("level", 0, 0, 100, 1);
tilt       = hslider("tilt", 0, -100, 100, 1);
invert     = nentry("invert", 0, -5, 5, 1);
strum      = hslider("strum", 1, 1, 500, 1);                // 1 ms at the knob's foot is 0 (§3.7)
strumOrder = nentry("strumOrder", 0, 0, 1, 1);              // 0 up, 1 down
// Every cell exists whatever Notes is (a rack stores all 72): attached to the first lane out, so none
// is compiled away.
controls = par(j, 12, par(c, MAX_NOTES, ch.cell(j, c))) :> _;

// The strum in samples between two ranks.
strumSamples = select2(strum <= 1, strum, 0) * (ma.SR / 1000);

//---------------------------------- ranks ---------------------------------------------------
// From a bus of N pitches then N eligibles: copy c's place among the eligible, by pitch then by c.
rank(c) = si.bus(2 * N) <: par(d, N, below(d)) :> _
with {
  below(d) = si.bus(2 * N) <: (ba.selector(d, 2 * N), ba.selector(N + d, 2 * N), ba.selector(c, 2 * N))
           : \(pd, ed, pc).(ed * ((pd < pc) | ((pd == pc) & (d < c))));
};
count = si.bus(2 * N) : (si.block(N), si.bus(N)) :> _;

// Invert (§3.5): pitches and eligibles in, the moved pitches and the same eligibles out.
inverted = si.bus(2 * N) <: (par(c, N, moved(c)), (si.block(N), si.bus(N)))
with {
  moved(c) = si.bus(2 * N) <: (ba.selector(c, 2 * N), rank(c), count) : \(p, r, m).(p + shift(r, max(1, m)));
  shift(r, m) = select2(invert >= 0, 0 - 12 * floor((r - invert) / m), 12 * floor((m - 1 - r + invert) / m));
};

//---------------------------------- one lane ----------------------------------------------
// In: one lane. Out: its N copies, lane by lane, each with the beat its note started on.
lane(g, k, v, b) = (par(c, N, pitch(c)), par(c, N, eligible(c))) : inverted
              <: (par(c, N, ba.selector(c, 2 * N)), par(c, N, ba.selector(N + c, 2 * N)), par(c, N, rank(c)), count)
              : route(3 * N + 1, 4 * N, par(c, N, (c + 1, 4 * c + 1, N + c + 1, 4 * c + 2, 2 * N + c + 1, 4 * c + 3, 3 * N + 1, 4 * c + 4)))
              : par(c, N, copy(c))
with {
  on = g > g';
  // Samples since this lane's note began: 0 on its rising gate (capped, exact in single precision).
  onset = (\(x).(select2(on, min(x + 1, 1048576), 0))) ~ _;

  root = nt.tonalityRoot;
  mask = nt.tonalityMask;
  // No scale: the shape is built on the played note's major scale (§3.4).
  noScale = mask == 4095;
  keyRoot = select2(noScale, root, nt.mod12(k));
  keyMask = select2(noScale, mask, MAJOR);
  j = nt.mod12(k - root);

  offset(c) = par(jj, 12, ch.cell(jj, c)) : ba.selectn(12, j);
  step(c) = ch.step(c, shape);
  pitch(c) = select2(source, k + offset(c), nt.degreeShift(keyRoot, keyMask, k, max(0, step(c))));
  eligible(c) = select2(source, offset(c) != ch.EMPTY, step(c) >= 0);

  // Copy c from its moved pitch q, eligibility e, rank after inverting r and the count m.
  copy(c) = \(q, e, r, m).(gate, key, vel, beat
  with {
    // g = 1 + tilt · (2 r / (m − 1) − 1) as a fraction of whole numbers: top / bottom (g = 1 for m ≤ 1).
    span = max(1, m - 1);
    top = 100 * span + select2(m > 1, 0, tilt * (2 * r - span));
    // The added notes also carry Level (a whole percent): one more 100 under them.
    bottom = 100 * span * select2(c == 0, 100, 1);
    raw = (v * select2(c == 0, level, 1) * top) / bottom;
    // The first note untilted is the played velocity as it came, so the defaults pass bit-exact.
    played = (c == 0) & (top == 100 * span);
    velNow = select2(played, max(0, min(127, rint(raw))), v);
    sounds = e * (q >= 0) * (q <= 127) * select2(played, velNow >= 1, v > 0);
    delay = rint(select2(strumOrder, r, m - 1 - r) * strumSamples);
    key = q : ba.sAndH(on);
    vel = velNow : ba.sAndH(on);
    beat = b : ba.sAndH(on);
    gate = g * (sounds : ba.sAndH(on)) * (onset >= (delay : ba.sAndH(on)));
  });
};

//---------------------------------- notes(n) ----------------------------------------------
// Lane by lane: each lane's N copies; then copy-major, copy c of lane i at c · n + i.
notes(n) = par(i, n, lane) : route(T, T, par(i, n, par(c, N, par(s, 4, ((i * N + c) * 4 + s + 1, (c * n + i) * 4 + s + 1)))))
         : (attach(_, controls), si.bus(T - 1))
with {
  T = 4 * N * n;
};

// Standalone it is only compiled (a MIDI effect plays through an instrument): five lanes of triads.
process = notes(5);
