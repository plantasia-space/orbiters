// Arpeggiator (ps.arpeggiator): plays the held notes one after another (or together) on the
// transport's steps, in an order, across shifted cycles, with an optional rhythm grid. SPEC:
// ps-fe/planning/audio-modules/midi-effects/arpeggiator/SPEC.md.
//
// A generator: `notes(n)`, n lanes in and out (ps_notes.lib). A step sounds on the lane that holds
// the note it picks, with its key shifted; a chord step on every held lane. Stopped or paused, the
// keys pass through plain on their own lanes. Hold is not here: the note router keeps a latched
// note held, so this file sees it as any other held lane (`hold` is a control only).
//
// What a step plays is a function of the step s (counted from beat 0, ps_time.lib), the held set at
// that moment and the parameters, never of when a gate rose or of a running counter, so every peer
// in a room plays the same steps (MDS §4.4):
// * the held lanes are ranked by key, a tie by velocity (louder first), then by lane (§7);
// * the event index e counts the steps that play since the restart origin (§3.3); with the Grid on,
//   only its active steps (§3.6);
// * the order turns e into the rank that sounds (§3.2), Shift turns the cycle number into a key
//   offset (§3.3), velocity and length follow §3.5 and §3.6.
// * Each lane holds the note it struck (key, velocity, length: ba.sAndH) and sounds until its length
//   ends or the lane strikes again (its gate low for a sample). So Gate up to 150 % needs no look-back.
//   A seek, a Stop or a pause clears the hold.
// * clocked by another dimension (ps_time.lib, the clock): s is the hit count since beat 0, each hit
//   strikes, a note's length is measured in the span to the next hit, and Swing does nothing. Restart
//   stays on the bar: the first hit at or after the line it names starts the figure again.
//
// src/audio/modules/midi-effects/arpeggiator/v1/arp.ts is this file on the main thread, for the
// screen and the surface; tests/audio/modules/midiEffects/arpeggiator.test.ts holds the two equal.
declare name "arpeggiator";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
tm = library("ps_time.lib");

// The composer passes the module's place in the rack; standalone it is the first.
SLOT = 0;
// The draws' streams on the slot (arp.ts): Random's pick, Shuffle's order, velocity Random.
RANDOM_SALT = 0;
SHUFFLE_SALT = 131072;
VELOCITY_SALT = 196608;
GRID = 16;
REPEATS_INFINITE = 17;

//---------------------------------- parameters --------------------------------------------
order       = nentry("order", 0, 0, 12, 1);          // ORDERS (arp.ts): 0 up … 11 shuffle, 12 chord
rate        = nentry("rate", 13, 4, 16, 1);          // tm.noteN / noteD: 4 = 1/2 … 16 = 1/32T, 13 = 1/16
gatePct     = nentry("gate", 50, 1, 150, 1);
swing       = nentry("swing", 0, 0, 100, 1) / 100;
shiftMode   = nentry("shiftMode", 0, 0, 2, 1);       // 0 semitones, 1 degrees, 2 inversions
distance    = nentry("distance", 12, -24, 24, 1);
distanceDeg = nentry("distanceDeg", 7, -14, 14, 1);
steps       = nentry("steps", 0, 0, 8, 1);
restart     = nentry("restart", 0, 0, 5, 1);         // 0 off, 1 beat, 2 bar, 3 2 bars, 4 4 bars, 5 8 bars
repeats     = nentry("repeats", 17, 1, 17, 1);       // 17 = ∞
velAmount   = nentry("velAmount", 100, 0, 100, 1) / 100;
velFixed    = nentry("velFixed", 100, 1, 127, 1);
velRandom   = nentry("velRandom", 0, 0, 100, 1) / 100;
crescendo   = nentry("crescendo", 0, -32, 32, 1);
grid        = nentry("grid", 0, 0, 1, 1);
// Hold lives in the note router (a latched note stays held there); the control is kept for the rack.
holdSwitch  = nentry("hold", 0, 0, 1, 1);
gridLength  = nentry("gridLength", 16, 1, 16, 1);

// The grid: 16 steps × four values, `on01` … `chord16`.
on(i)    = nentry("on%i", 1, 0, 1, 1);
lvl(i)   = nentry("lvl%i", 100, 0, 100, 1);
len(i)   = nentry("len%i", 100, 0, 100, 1);
chord(i) = nentry("chord%i", 0, 0, 1, 1);

//---------------------------------- helpers -----------------------------------------------
// Each helper is a block its arguments reach by `:`, as signals. Called as f(x) with a long x, the
// compiler expands x again inside f, and the arpeggio's arithmetic grew past what it can hold.

// x mod n and x div n for whole x ≥ 0 and n ≥ 1, in integers (`/` divides as floats; exactly here,
// since x − x mod n is a multiple of n).
imod = \(x, n).(int(x) % int(n));
idiv = \(x, n).(int((int(x) - int(x) % int(n)) / int(n)));

// v held from the last sample w was 1 (ba.sAndH): written to a table's first cell only then.
hold = \(w, v).(rwtable(2, 0.0, int(w == 0), v, 0));

//---------------------------------- the step ----------------------------------------------
// A step is n / d beats. whole · d stays an exact integer (ps_time.lib).
rateN = tm.noteN(rate);
rateD = tm.noteD(rate);

// s, the step since beat 0, exact, and how far into it (0 … 1).
stepNow = s, u
with {
  wd = tm.whole * rateD;
  r = (wd, rateN) : imod;
  inStep = r + tm.frac * rateD;
  more = floor(inStep / rateN);
  s = (wd - r) / rateN + more;
  u = (inStep - rateN * more) / rateN;
};
gridS = stepNow : _, !;
gridU = stepNow : !, _;
// Clocked, the hit count and how far into the span to the next hit.
s = select2(tm.clocked, gridS, tm.clockCount);
u = select2(tm.clocked, gridU, tm.clockU);

// The steps that start, swing included: every second step (odd s) starts `swing × ½` of a step late.
swungAt = swing * 0.5;
odd = (gridS, 2) : imod;
// A step starts on the sample s changes. Counted from s itself, not from ps_time's phase: off a
// whole number of samples per step the two round apart by a sample, and a trigger a sample early
// read the step before (a step missed, or the one before played twice). Play, and landing after a
// seek, start only on a boundary, as tm.step does.
starting = tm.running * (1 - tm.running');
// 0 or 1: a step changing on the very sample Play lands on a boundary is still one strike.
boundary = tm.running * (((gridS != gridS') * (1 - tm.jump) + (gridU == 0) * ((tm.jump + starting) > 0)) > 0);
swungOnset = tm.running * (1 - tm.jump) * (gridS == gridS') * (gridU >= swungAt) * (gridU' < swungAt);
// Clocked: each hit strikes, at its own time (the source's swing and Human in it).
trig = select2(tm.clocked, select2(odd * (swungAt > 0), boundary, swungOnset), tm.clockStrike);

//---------------------------------- the event (§3.3, §3.6) --------------------------------
// The restart, n / d beats (Off: none). The steps since its origin are the remainder of the step's
// start over it, in whole numbers: s · rateN · d mod rateD · n, divided back.
restarts = restart > 0;
restartBars = ba.selectn(6, restart, 0, 0, 1, 2, 4, 8);
restartN = select2(restart == 1, restartBars * tm.barN, 1);
restartD = select2(restart == 1, tm.barD, 1);
sinceRestart = (int(s) * int(rateN) * int(restartD), max(1, int(rateD) * int(restartN))) : imod;
// Clocked, the restart stays on the bar: the hits since the first one at or after the last line. The
// note layer writes that hit's count with each hit (clockPlayer.ts, `origin`), from the position, so a
// seek or a late joiner is at the same place in the figure. Only this module reads it.
clockOrigin = nentry("psClockOrigin[ps_time:clockOrigin][hide:1]", 0, 0, 16777215, 1);
since = select2(restarts, s, select2(tm.clocked, (sinceRestart, int(rateN) * int(restartD)) : idiv, s - clockOrigin));

// The grid step, and the event index: the active steps before this one.
gl = gridLength;
g = (since, gl) : imod;
active = sum(i, GRID, on(i + 1) * (i < gl));
before = sum(i, GRID, on(i + 1) * (i < g));
at(f) = sum(i, GRID, f(i + 1) * (i == g));
gridRest = grid * ((active == 0) | (at(on) == 0));
e = int(select2(grid, since, ((since, gl) : idiv) * active + before));

stepLevel = select2(grid, 100, at(lvl)) / 100;
stepLength = gatePct / 100 * select2(grid, 100, at(len)) / 100;
chordStep = (order == 12) | (grid * at(chord));

//---------------------------------- draws --------------------------------------------------
// A step draws one number (0 … 32767) from (room, slot, i) (ps_notes.lib), and each rank x its own
// from it: number · A(x) mod 65521, a prime, A(x) a fixed odd number per rank. One hash a step, not
// one a rank. arp.ts draws the same.
P = 65521;
A(x) = ba.take(x + 1, (56703, 4815, 55185, 24521, 38047, 53071, 51387, 35639, 54405, 42601, 12185, 36397, 48997, 61091, 16601, 2035));
// A rank's own number when the rank is a signal (velocity's): an affine A.
affine = \(x).((int(x) * 9973 + 4099) % P);
draw15(salt) = \(i).(nt.seed(SLOT + salt, i) & 32767);

//---------------------------------- degrees (§4) -------------------------------------------
// The Orbiter's scale as two tables of 12, filled from the mask one entry a sample: the degree of
// each interval (the scale note at or below it), and the interval of each degree. A shift by
// degrees is then three reads, where nt.degreeShift is hundreds of terms per lane.
mask = int(nt.tonalityMask) | 1;
root = nt.tonalityRoot;
degrees = nt.countTo(mask, 11);
filling = (+(1) : %(12)) ~ _;
degreeOf = \(r).(rwtable(12, 0.0, int(filling), nt.countTo(mask, filling) - 1, int(r) % 12));
intervalOf = \(i).(rwtable(12, 0.0, int(filling), nt.nth(mask, filling), int(i) % 12));
degreeShift = \(k, d).(k - r + 12 * oct + (j - oct * degrees : intervalOf) + r - (i : intervalOf)
with {
  r = k - root : nt.mod12;
  i = r : degreeOf;
  j = i + d;
  oct = floor(j / degrees);
});

//---------------------------------- notes(n) ----------------------------------------------
notes(n) = si.bus(4 * n) <: par(j, n, lane(j))
with {
  G(j) = ba.selector(4 * j, 4 * n);
  K(j) = ba.selector(4 * j + 1, 4 * n);
  V(j) = ba.selector(4 * j + 2, 4 * n);
  B(j) = ba.selector(4 * j + 3, 4 * n);
  held(j) = G(j) > 0;

  // Held lanes below lane j: lower key, a tie by velocity (louder first), then by lane.
  below(j, i) = si.bus(4 * n) <: held(i), K(i), V(i), K(j), V(j)
              : \(h, ki, vi, kj, vj).(h * ((ki < kj) | ((ki == kj) & ((vi > vj) | ((vi == vj) & (i < j))))));
  rank(j) = si.bus(4 * n) <: par(i, n, below(j, i)) :> int;
  count = si.bus(4 * n) <: par(i, n, held(i)) :> int;

  // The step: what every lane shares, from the number of held notes c. Out: c, the rank that sounds
  // t, the cycle r, the figure, and whether the step plays at all.
  step = \(c).(c, t, r, figure, plays
  with {
    cycle = ba.selectn(13, order, c, c, 2 * c - 2, 2 * c, c, c, 2 * c - 2, 2 * c - 2, select2(c < 3, 3 * (c - 2), c), c, c, c, 1);
    L = int(select2(c <= 1, max(1, cycle), 1));
    span = int(steps + 1) * L;
    figure = (e, span) : idiv;
    r = ((e, span) : imod, L) : idiv;
    q = (e, L) : imod;
    even = (q, 2) : imod == 0;
    m = (c, 2) : idiv;
    random = min(c - 1, floor(((e : draw15(RANDOM_SALT)) / 32768.0) * c));
    // Shuffle: each cycle, the ranks in the order of their numbers (a tie to the lower rank); the
    // rank at place q sounds.
    shuffled = ((e, L) : idiv : draw15(SHUFFLE_SALT)) : \(R).(sum(x, n, x * (x < c) * (place(R, x) == q)));
    num(R, x) = R * A(x) % P;
    place(R, x) = sum(y, n, (y < c) * ((num(R, y) < num(R, x)) | ((num(R, y) == num(R, x)) & (y < x))));
    t = int(select2(c <= 1, ba.selectn(13, order,
          q,
          c - 1 - q,
          select2(q < c, 2 * c - 2 - q, q),
          select2(q < c, 2 * c - 1 - q, q),
          select2(even, (q - 1) / 2, c - 1 - q / 2),
          select2(even, m - 1 - (q - 1) / 2, m + q / 2),
          select2(even, c - 1, q / 2),
          select2(even, (q + 1) / 2, 0),
          select2(c < 3, ((q, 3) : idiv) + ((q, 3) : imod), q),
          select2((q xor 1) < c, q, q xor 1),
          random,
          shuffled,
          0), 0));
    repeatsRest = restarts * (repeats < REPEATS_INFINITE) * (figure >= repeats);
    plays = (c > 0) * (1 - gridRest) * (1 - repeatsRest);
  });

  lane(j) = si.bus(4 * n) <: (count : step), rank(j), G(j), K(j), V(j), B(j) : play;

  // One lane: what it strikes, how long it holds it, and the keys coming in while the transport waits.
  play = \(c, t, r, figure, plays, b, gi, ki, vi, bi).(gate, key, vel, beat
  with {
    cc = max(1, c);
    // Inversions: rank b plays the note of rank a, lifted by the octaves it wrapped (§3.3).
    shifted = int(shiftMode == 2) * r;
    a = (b - shifted + 9 * cc, cc) : imod;
    lift = (a + shifted - b, cc) : idiv;
    sounds = plays * (gi > 0) * (chordStep | (a == t));

    // §3.3: the key, folded back into 0 … 127.
    key0 = ba.selectn(3, shiftMode, ki + r * distance, (ki, r * distanceDeg) : degreeShift, ki + 12 * lift) : nt.foldMidi;
    // §3.5: the velocity.
    u01 = ((e : draw15(VELOCITY_SALT)) * (a : affine) % P) / float(P);
    v = (velFixed + (vi - velFixed) * velAmount + restarts * crescendo * figure + velRandom * 63 * (2 * u01 - 1)) * stepLevel;
    vel0 = max(1, min(127, floor(v + 0.5)));

    // The note held: at a strike, its key, velocity, length, and where it began.
    strike = trig * sounds;
    heldKey = (strike, key0) : hold;
    heldVel = (strike, vel0) : hold;
    heldLen = (strike, stepLength) : hold;
    // The beat a struck note started on: its step's (before swing), clocked the hit's.
    heldBeat = (strike, select2(tm.clocked, nt.stepTick(s, rateN, rateD), tm.clockTick)) : hold;
    fromS = (strike, s) : hold;
    fromU = (strike, u) : hold;
    elapsed = (s - fromS) + (u - fromU);
    // Held from a strike until a seek, a Stop or a pause.
    struck = strike : (max ~ *(tm.running * (1 - tm.jump)));
    // A loop wrap takes the beat back: the note ends there.
    arp = struck * tm.running * (elapsed >= 0) * (elapsed < heldLen) * (1 - strike);

    // The keys pass plain until the first step after Play, and again once the transport stops,
    // a sample after the arpeggio's gates close, so a lane never changes note under a held gate.
    armed = trig : (max ~ *(tm.running));
    plain = (gi > 0) * (1 - armed) * (1 - armed');

    gate = arp + plain : attach(_, holdSwitch);
    // Its key, velocity and beat follow the note that began on it, so a release sounds where it was.
    fromArp = (gate > gate', armed) : hold;
    key = select2(fromArp, ki, heldKey);
    vel = select2(fromArp, vi, heldVel);
    beat = select2(fromArp, bi, heldBeat);
  });
};

// Standalone it is only compiled (a generator plays through an instrument): eight lanes.
process = notes(8);
