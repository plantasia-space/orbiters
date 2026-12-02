// Random (ps.random): by chance, moves a note up or down by a whole number of intervals, in semitones
// or in degrees of the Orbiter's tonality. SPEC: ps-fe/planning/audio-modules/midi-effects/random/SPEC.md.
//
// A MIDI effect: `notes(n)`, n lanes in and out (ps_notes.lib). Per lane, on the sample its gate rises
// (latched, so a held note keeps its key and a change applies from the next note):
//   1. moved when its draw < Chance, drawn from (room, slot, the beat it started on, its key)
//      (ps_notes.lib `noteDraw`, as Velocity's);
//   2. the move: Random draws one of the list from (beat, key + 2^20); Alternate takes the list in
//      turn, one place per note (moved or not), counted from every note the module has seen
//      (`walkedPlace`: the walk's count, then its turn among the notes beginning with it);
//   3. the list (SPEC §3.1): + is +1 … +N, − is −1 … −N, ± is +1, −1, +2, −2 … +N, −N;
//   4. m intervals: k + m · semitones, or `degreeShift` by m · degrees of the Orbiter's scale;
//   5. folded into 0 … 127 by whole octaves.
// Gate, velocity and beat pass, and so does every note Chance leaves alone, key included: at Chance
// 0 % every lane passes unchanged, bit-exact. A moved note's key is latched, so it keeps it while held.
//
// The second draw's salt (+ 2^20) keeps it apart from the first. The draws need nothing carried: a
// note reads the same on every peer, however late it reached it. The walk's count is the module's only state; a late joiner
// gets it from the room (`nt.carry`). src/audio/modules/midi-effects/random/v1/notes.ts holds the list
// and the move on the main thread; tests/audio/modules/midiEffects/random.test.ts pins them.
declare name "random";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");

// The composer passes the module's place: its part of the draws' seed.
SLOT = 0;

//---------------------------------- parameters --------------------------------------------
chance  = hslider("chance", 0, 0, 100, 1) / 100;
mode    = nentry("mode", 0, 0, 1, 1);                  // 0 random, 1 alternate
choices = nentry("choices", 1, 1, 24, 1);
sign    = nentry("sign", 2, 0, 2, 1);                  // 0 up, 1 down, 2 both
follow  = nentry("followTonality", 0, 0, 1, 1);        // 0 off, 1 on (Scale's order)
semis   = nentry("semitones", 12, 1, 24, 1);
degs    = nentry("degrees", 7, 1, 14, 1);

// The second draw's entries, past every first draw's.
SECOND = 1048576;

// The list of moves (SPEC §3.1) as arithmetic: L places, place x moves m intervals.
// Written point-free: a function's argument is copied wherever its parameter appears, and the place
// holds a hash, so `moveAt(x)` with x four times compiled four hashes (faust-performance rule 7b).
L = int(choices) * (1 + (sign == 2));
moveAt = _ <: +(1), (\(x).(-1 - x)), (_ <: (/(2) : int : +(1)), (%(2) : *(2) : \(y).(1 - y)) : *)
       : \(up, down, both).(select3(int(sign), up, down, both));

//---------------------------------- notes(n) ----------------------------------------------
notes(n) = nt.walked(n) : (si.bus(W) <: par(i, n, lane(i)))
with {
  W = 4 * n + 1;
  lane(i) = si.bus(W) <: nt.walkedLane(n, i), nt.walkedPlace(n, i) : \(g, k, v, b, p).(g, key, v, b
  with {
    o = g > g';
    moved = nt.noteDraw(SLOT, b, k) < chance;
    // Which move: drawn (Random) or the walk's place (Alternate).
    place = (nt.noteDraw(SLOT, b, k + SECOND), p) : \(d, q).(select2(mode, int(d * L), int(q) % L));
    // m intervals of semitones, or of degrees of the Orbiter's scale; folded into 0 … 127.
    shift = _ <: (*(semis) : +(k)), (*(degs) : \(d).(nt.degreeShift(nt.tonalityRoot, nt.tonalityMask, k, d))) : select2(follow);
    // Only a moved note is held: a note Chance left alone passes as it comes, its key included.
    key = select2(moved : ba.sAndH(o), k, place : moveAt : shift : nt.foldMidi : ba.sAndH(o));
  });
};

// Standalone it is only compiled (a MIDI effect plays through an instrument): eight lanes.
process = notes(8);
