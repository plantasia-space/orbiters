// Ephemeris · Step Sequencer (ps.stepSequencer): a row of 32 steps plays a melody on the transport's
// steps. SPEC: ps-fe/planning/audio-modules/midi-effects/stepSequencer/SPEC.md.
//
// A generator: `notes(n)`, n lanes in and out (ps_notes.lib). While the transport runs, the pattern
// sounds on lane 0 and the keys coming in sound nowhere: the lowest held one transposes the pattern
// (§3.5). Stopped or paused, the keys pass through plain on their own lanes and the pattern is silent.
//
// What a step plays is a function of the step s (counted from beat 0, ps_time.lib) and the held set,
// never of a running counter, so every peer in a room plays the same steps (MDS §4.4):
// * five lanes (pitch = on + note, octave, length, velocity, chance), each looping over its own length
//   from Start, in the same Direction (§3.1); Random draws one position a step for every lane;
// * a step plays when it is on and passes its chance, drawn from (room, slot, s) (§3.2); while Euclid
//   is on, its rhythm over the loop Length stands in for the stored On row, which stays as it is;
// * the key: the Orbiter's root (or its own) in the octave of 60, plus the step's note snapped down to
//   the scale, plus 12 × octave (§3.3);
// * one note at a time: at a step that plays, its key, velocity and length are held (ba.sAndH), and the
//   note sounds until its length ends or the next step that plays strikes (its gate low for a sample).
//   No look-back, so the cost is flat in Length. A seek, a Stop or a pause clears the hold.
// * clocked by another dimension (ps_time.lib, the clock): s is the hit count since beat 0, a step
//   strikes on each hit, and its length is measured in the span to the next hit. Swing does nothing.
//
// src/audio/modules/midi-effects/stepSequencer/v1/steps.ts is this file on the main thread, for the
// screen and the surface; tests/audio/modules/midiEffects/stepSequencer.test.ts holds the two equal.
declare name "stepSequencer";
declare author "Plantasia Space";
declare version "1.2.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
tm = library("ps_time.lib");
sc = library("ps_scales.lib");

// The composer passes the module's place in the rack; standalone it is the first.
SLOT = 0;
// Random direction draws from its own stream on the slot, so a step's chance and its position don't
// move together (§3.2).
DIRECTION_SALT = 65536;
STEPS = 32;

//---------------------------------- parameters --------------------------------------------
rate         = nentry("rate", 13, 0, 16, 1);         // tm.noteN / noteD: 8 bars … 1/32T, longest first; 13 = 1/16
direction    = nentry("direction", 0, 0, 3, 1);      // 0 forward, 1 backward, 2 ping-pong, 3 random
gateScale    = nentry("gate", 100, 10, 200, 1) / 100;
swing        = nentry("swing", 0, 0, 100, 1) / 100;
start        = nentry("start", 1, 1, 32, 1) - 1;
length       = nentry("length", 16, 1, 32, 1);
octLength    = nentry("octLength", 0, 0, 32, 1);      // 0 = Loop: follows Length
lenLength    = nentry("lenLength", 0, 0, 32, 1);
velLength    = nentry("velLength", 0, 0, 32, 1);
chanceLength = nentry("chanceLength", 0, 0, 32, 1);
octaveShift  = nentry("octaveShift", 0, -3, 3, 1);
follow       = nentry("followTonality", 1, 0, 1, 1);  // 0 off, 1 on
ownRoot      = nentry("root", 0, 0, 11, 1);
scaleId      = nentry("scale", 0, 0, 35, 1);           // 0 none, then SCALES order
keyTranspose = nentry("keyTranspose", 1, 0, 1, 1);    // 0 off, 1 on
euclid       = nentry("euclid", 0, 0, 1, 1);          // 0 off, 1 on: plays in place of the On row
euclidHits   = nentry("euclidHits", 4, 0, 32, 1);
euclidRotate = nentry("euclidRotate", 0, 0, 31, 1);

// The pattern: 32 steps × six values, `on01` … `chance32`. The default pulses on the root on every
// beat of the first bar: steps 1, 5, 9, 13 on, half a step long.
on(i)     = nentry("on%i", (i % 4 == 1) & (i < 16), 0, 1, 1);
note(i)   = nentry("note%i", 0, 0, 24, 1);
oct(i)    = nentry("oct%i", 0, -3, 3, 1);
len(i)    = nentry("len%i", 0.5, 0.25, 16, 0.25);
vel(i)    = nentry("vel%i", 100, 1, 127, 1);
chance(i) = nentry("chance%i", 100, 0, 100, 1);

// Step i (0 … 31) of a lane. Each lane is copied into a table of 32, one step a sample (through f,
// when given), and read once: a select tree over 32 controls on a position this complex takes the
// compiler minutes, a table read none. The index is masked so the compiler sees its range without
// working it out. An edit reaches its step within 32 samples; a unit is ready 32 samples after it
// starts.
copying = (+(1) : %(STEPS)) ~ _;
tabled(f, lane, i) = rwtable(STEPS, 0.0, int(copying), par(j, STEPS, lane(j + 1)) : ba.selectn(STEPS, copying) : f, int(i) & 31);
pick = tabled(_);

//---------------------------------- the step ----------------------------------------------
// A step is n / d beats (the bar's from the meter). whole · d stays an exact integer (ps_time.lib).
rateN = tm.noteN(rate);
rateD = tm.noteD(rate);

// x mod n for whole x ≥ 0 and n ≥ 1, in integers: exact, and one operation for the compiler where
// ps_time's float version repeats x three times (nested, that took it a minute).
imod(x, n) = int(x) % int(n);

// s, the step since beat 0, exact: whole · d splits into the whole steps before it (an exact
// quotient) and what is left, which with the beat's fraction stays small.
gridNow = s, u
with {
  wd = tm.whole * rateD;
  r = imod(wd, rateN);
  inStep = r + tm.frac * rateD;
  more = floor(inStep / rateN);
  s = (wd - r) / rateN + more;
  u = (inStep - rateN * more) / rateN;    // how far into the step, 0 … 1
};
gridS = gridNow : _, !;
gridU = gridNow : !, _;
// Clocked, the hit count and how far into the span to the next hit.
s = select2(tm.clocked, gridS, tm.clockCount);
u = select2(tm.clocked, gridU, tm.clockU);

// The steps that start, swing included: every second step (odd s) starts `swing × ½` of a step late.
swungAt = swing * 0.5;
odd = imod(gridS, 2);
// A step starts on the sample s changes. Counted from s itself, not from ps_time's phase: off a
// whole number of samples per step the two round apart by a sample, and a trigger a sample early
// read the step before (a note missed, or the one before played twice). Play, and landing after a
// seek, start only on a boundary, as tm.step does.
starting = tm.running * (1 - tm.running');
// Either reason is enough, and both on one sample (Play landing where s changes) is still one strike.
boundary = tm.running * (((gridS != gridS') * (1 - tm.jump) + (gridU == 0) * ((tm.jump + starting) > 0)) > 0);
swungOnset = tm.running * (1 - tm.jump) * (gridS == gridS') * (gridU >= swungAt) * (gridU' < swungAt);
// Clocked: each hit strikes, at its own time (the source's swing and Human in it).
trig = select2(tm.clocked, select2(odd * (swungAt > 0), boundary, swungOnset), tm.clockStrike);

//---------------------------------- positions (§3.1) --------------------------------------
dirDraw = nt.draw(SLOT + DIRECTION_SALT, s);

// The position at step s of a lane l steps long, then the stored step it plays.
position(l) = ba.selectn(4, direction, fwd, l - 1 - fwd, ping, rnd)
with {
  fwd = imod(s, l);
  q = imod(s, max(1, 2 * l - 2));
  ping = select2(l <= 1, select2(q < l, 2 * l - 2 - q, q), 0);
  rnd = min(l - 1, floor(dirDraw * l));
};
stored(l) = imod(start + position(l), STEPS);
// A lane's own length; 0 is Loop.
own(x) = select2(x > 0, length, x);

pitchAt  = stored(length);
octAt    = stored(own(octLength));
lenAt    = stored(own(lenLength));
velAt    = stored(own(velLength));
chanceAt = stored(own(chanceLength));

//---------------------------------- does it play (§3.2) -----------------------------------
// Euclid, live: `euclidHits` onsets spread as evenly as they go over the loop Length, turned later by
// `euclidRotate`: position p plays when ((p − rotate) mod L) · hits mod L < hits. 32 · L keeps the
// difference positive (rotate ≤ 31).
euclidOn = (position(length) + 32 * length - euclidRotate, length) : imod : *(euclidHits) : \(x).(imod(x, length) < euclidHits);
stepOn = select2(euclid, pick(on, pitchAt), euclidOn);
stepChance = pick(chance, chanceAt);
plays = stepOn * ((stepChance >= 100) | ((stepChance > 0) & (nt.draw(SLOT, s) * 100 < stepChance)));

//---------------------------------- the tonality (§4) -------------------------------------
ownMask = select2(scaleId > 0, 4095, sc.mask(max(0, scaleId - 1)));
root = select2(follow, ownRoot, nt.tonalityRoot);
mask = select2(follow, ownMask, nt.tonalityMask);

// The pitch is worked in degrees of the scale (with no scale, a degree is a semitone): a step's note
// is the degree of the scale note at or below it (the snap, §4), and a degree goes back to a key
// through the scale's notes, a table of 12. Both tables fill from the mask, one entry a sample, so
// the compiler compares only plain values (see `pick`).
degrees = nt.countTo(mask, 11);
// The degree of the scale note at or below r semitones above the root (r ≥ 0).
degreeOf(r) = floor(r / 12) * degrees + nt.countTo(mask, nt.mod12(r)) - 1;
scaleNote(x) = rwtable(16, 0.0, int(copying % 12), nt.nth(mask, copying % 12), int(x) & 15);
keyOf(d) = 60 + root + 12 * octave + scaleNote(d - octave * degrees)
with {
  octave = floor(d / degrees);
};

notes(n) = si.bus(4 * n) <: (pattern, par(j, n, passed(j))) : out
with {
  G(j) = ba.selector(4 * j, 4 * n);
  K(j) = ba.selector(4 * j + 1, 4 * n);
  V(j) = ba.selector(4 * j + 2, 4 * n);
  B(j) = ba.selector(4 * j + 3, 4 * n);

  // The lowest held key (128: none), the same on every peer whatever lanes the keys took.
  lowestKey = si.bus(4 * n) <: par(j, n, (G(j), K(j) : \(g, k).(select2(g > 0, 128, k)))) : ba.parallelMin(n);

  // The pattern's lane: gate, key, velocity, and the beat its note started on (its step's).
  pattern = lowestKey : patternOf;
  patternOf(low) = gate, heldKey, heldVel, heldBeat
  with {
    // §3.3: the root in the octave of 60, the step's note snapped down, 12 × the octaves. Then the
    // keys (§3.5): the lowest held key's degree above 60's.
    steering = tm.running * keyTranspose * (low < 128);
    keys = steering * (degreeOf(low - root) - degreeOf(60 - root));
    degree = tabled(degreeOf, note, pitchAt) + degrees * (pick(oct, octAt) + octaveShift) + keys;
    key = nt.foldMidi(keyOf(degree));

    // The hold (§3.4): at a step that plays, its key, velocity, length, and where it began.
    strike = trig * plays;
    heldKey = key : ba.sAndH(strike);
    heldVel = pick(vel, velAt) : ba.sAndH(strike);
    heldBeat = select2(tm.clocked, nt.stepTick(s, rateN, rateD), tm.clockTick) : ba.sAndH(strike);
    heldLen = pick(len, lenAt) * gateScale : ba.sAndH(strike);
    fromS = s : ba.sAndH(strike);
    fromU = u : ba.sAndH(strike);
    elapsed = (s - fromS) + (u - fromU);
    // Held from a strike until a seek, a Stop or a pause.
    active = (\(was).(max(strike, was * tm.running * (1 - tm.jump)))) ~ _;
    // A loop wrap takes the beat back: the note ends there.
    gate = active * tm.running * (elapsed >= 0) * (elapsed < heldLen) * (1 - strike);
  };

  // A key coming in sounds only while the transport is stopped or paused.
  passed(j) = G(j) * (1 - tm.running), K(j), V(j), B(j);

  // Lane 0 is the pattern's while it runs, else the key on lane 0; its key, velocity and beat follow
  // the note that began on it, so a release sounds where it was.
  out = route0, si.bus(4 * (n - 1))
  with {
    route0(pg, pk, pv, pb, ig, ik, iv, ib) = gate, key, vel, beat
    with {
      gate = pg + ig;
      fromPattern = tm.running : ba.sAndH(gate > gate');
      key = select2(fromPattern, ik, pk);
      vel = select2(fromPattern, iv, pv);
      beat = select2(fromPattern, ib, pb);
    };
  };
};

// Standalone it is only compiled (a generator plays through an instrument): eight lanes.
process = notes(8);
