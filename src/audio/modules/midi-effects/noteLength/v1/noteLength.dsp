// Note Length (ps.noteLength): gives each note a new length: as played and stretched, a fixed time
// or a synced division, a share of it (Gate), longer for low keys or high ones (Key scale). It can
// strike notes on key-up (Key up, velocity × Decay) or hold them until a new chord (Latch).
// SPEC: ps-fe/planning/audio-modules/midi-effects/noteLength/SPEC.md.
//
// A MIDI effect that adds no lanes: `notes(n)`, n lanes in, n out (ps_notes.lib). It never moves a
// key. Each lane works alone, except Latch's "no key down", an OR over the input gates.
//
// Per lane:
// * The input's edges, a held-time counter (samples the key has been down, kept after the key-up),
//   and the rules latched when the input note starts: Length mode, Trigger and the fixed length
//   (Time or Sync × Gate × Key scale). Played reads Gate at the key-up, when its length is decided.
// * `rem`, the samples the output still sounds past now. Key down strikes on the input's rise
//   (Time / Sync: rem = L; Played: the output is the input's gate, and at its fall rem = the extra
//   length, 0 at Gate 100 %, so the output falls on the input's own sample: bit-exact). Key up
//   strikes on the fall, length L, at v × max(0, 1 − held / decay), silent under 1.
// * A strike while the output is up dips it for one sample (the instrument strikes again).
// * Key and velocity pass live under Key down (the allocator's steal fade reaches the instrument);
//   a Key up strike latches them, and so does a key-down that strikes nothing (Key up), so a sounding
//   note's key never moves.
// * Latch (Key down only): a note struck while Latch is on holds until a new chord: the first note
//   struck while no input gate is up, on any lane. Released too by Latch off, Trigger → Key up, the
//   slot's bypass, a transport jump (`tm.jump`) and a panic (`nt.panicked`); the last two also end
//   every lengthened note whose key is up.
// * The 60 s cap on the held time and on every length. Key scale's 2^x is `pow2` (no `pow`).
declare name "noteLength";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
tm = library("ps_time.lib");
mx = library("ps_mixbus.lib");

// The composer passes the module's place (no lanes added).
SLOT = 0;
// Decay's top reads ∞ (spec §4): the played velocity. notes.ts DECAY_MAX holds the same.
DECAY_MAX = 10;
// The cap, in samples: 60 s (2.88 M at 48 kHz, exact in float32).
CAP = 60 * ma.SR;

//---------------------------------- parameters --------------------------------------------
mode     = nentry("length", 0, 0, 2, 1);                 // 0 played, 1 time, 2 sync
timeMs   = hslider("timeMs", 250, 1, 4000, 1);
rate     = nentry("rate", 13, 4, 16, 1);                 // tm.noteN / noteD: 4 = 1/2 … 16 = 1/32T, 13 = 1/16
gate     = hslider("gate", 100, 1, 400, 1) / 100;
keyScale = hslider("keyScale", 0, -100, 100, 1) / 100;
decay    = hslider("decay", DECAY_MAX, 0.05, DECAY_MAX, 0.01);
trigger  = nentry("trigger", 0, 0, 1, 1);                // 0 key down, 1 key up
latch    = nentry("latch", 0, 0, 1, 1);
// The slot's own switch: the composer's `hgroup("sN", nt.bypass(…))` has `checkbox("bypass")` at
// the same path, so FAUST makes the two one control (a test holds it).
bypass   = checkbox("bypass");

// A step's n / d beats: the shared note values (ps_time.lib).
rateN = tm.noteN(rate);
rateD = tm.noteD(rate);

// A fixed length for key k, in samples: Time or Sync × Gate × Key scale's K, capped.
fixed(k) = rint(min(CAP, base * gate * mx.pow2(keyScale * (60 - k) / 24)))
with {
  base = select2(mode == 2, timeMs * ma.SR / 1000, tm.samples(rateN, rateD));
};

// Released at once: a transport jump (a pause, a stop, a seek) or a panic.
kill = tm.jump | nt.panicked;
// Latch acts while it is on, under Key down, and the slot isn't bypassed.
latching = (latch > 0) & (trigger == 0) & (bypass == 0);

// v held from the sample t is 1 (ba.sAndH: 0 before the first).
hold(t, v) = v : ba.sAndH(t);

//---------------------------------- one lane ----------------------------------------------
// In: one lane and `chord` (1 on the sample a new chord starts). Out: the lane. Its beat moves as its key does.
lane(g, k, v, b, chord) = gOut, kOut, vOut, bOut
with {
  up = g > 0;
  rise = up > up';
  fall = up < up';
  // Samples the key has been down: counts while up, kept after the key-up.
  held = (\(h).(select2(rise, select2(up, h, min(CAP, h + 1)), 1))) ~ _;
  // The rules, as they were when this note began.
  modeR = hold(rise, mode);
  trigR = hold(rise, trigger);
  fixedR = hold(rise, fixed(k));
  played = modeR == 0;

  strikeDown = rise & (trigR == 0);
  heldSec = held / ma.SR;
  rawUp = v * select2(decay >= DECAY_MAX, max(0, 1 - heldSec / decay), 1);
  strikeUp = fall & (trigR == 1) & (rawUp >= 1) & (1 - kill);
  velUp = select2(decay >= DECAY_MAX, min(127, rint(rawUp)), v);
  strike = strikeDown | strikeUp;

  // The samples it still sounds past now (Played under Key down: past the input's gate).
  lenDown = select2(played, fixedR, 0);
  lenUp = select2(played, fixedR, rint(min(CAP, held * gate)));
  extra = rint(min(CAP, held * max(0, gate - 1)));
  // Ended at once, key up: a jump or a panic (a panic's own key-ups land on its sample), or its latch let go.
  ends = (kill | (latched' & (1 - latched))) & (1 - up);
  rem = (\(r).(select2(strikeDown, select2(strikeUp,
          select2(ends, select2(fall & (trigR == 0) & played, max(0, r - 1), extra), 0),
          lenUp), lenDown))) ~ _;

  // Latched: set by a key-down strike while latching; cleared by a new chord, Latch off (or Trigger,
  // or bypass) and, for a key that is up, a jump or a panic. While latched, its length is ignored.
  latched = (\(l).(select2(strikeDown, l * (1 - chord) * latching * (1 - kill * (1 - up)), latching))) ~ _;

  sounds = (up & played & (trigR == 0)) | (rem > 0) | latched;
  dip = strike & sounds';
  gOut = sounds * (1 - dip);

  // Live under Key down. A rise that strikes nothing keeps the sounding note's key; Key up latches its own.
  live = 1 - hold(strike | rise, 1 - strikeDown);
  kOut = (\(x).(select2(live, select2(strikeUp, x, k), k))) ~ _;
  vOut = (\(x).(select2(live, select2(strikeUp, x, velUp), v))) ~ _;
  bOut = (\(x).(select2(live, select2(strikeUp, x, b), b))) ~ _;
};

//---------------------------------- notes(n) ----------------------------------------------
// A new chord: a note struck while no other key is down, on any lane: the lanes up now, less the
// ones rising on this sample. A key let go on the sample the next is struck (legato steps) is up no
// more, so the next starts a new chord.
chordOf(n) = par(i, n, (_, !, !, !)) <: (rises, held) : \(r, h).(r * (h == 0))
with {
  rises = par(i, n, \(g).((g > 0) > (g' > 0))) :> _ > 0;
  held = par(i, n, \(g).((g > 0) * ((g' > 0) >= (g > 0)))) :> _;
};

// Each lane with the chord signal beside it.
notes(n) = si.bus(4 * n) <: (si.bus(4 * n), (chordOf(n) <: si.bus(n)))
         : route(5 * n, 5 * n, par(i, n, par(s, 4, (4 * i + s + 1, 5 * i + s + 1)), (4 * n + i + 1, 5 * i + 5)))
         : par(i, n, lane);

// Standalone it is only compiled (a MIDI effect plays through an instrument): eight lanes.
process = notes(8);
