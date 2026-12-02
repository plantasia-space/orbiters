// Axis Notes (ps.axisNotes): three inputs (Pitch, Velocity, Length) become notes inside set ranges,
// on the transport's grid, whenever the Pitch input moves onto a new note. SPEC:
// ps-fe/planning/audio-modules/midi-effects/axisNotes/SPEC.md.
//
// A generator: `notes(n)`, n lanes in and out (ps_notes.lib). While the transport runs, voice v (one to
// three, each its own notes, velocity and length ranges) plays on lane v and the keys coming in sound nowhere; stopped or paused,
// the keys pass through plain and the voices are silent (as the Step Sequencer).
//
// What a voice plays at step s depends only on s, the parameters and the Pitch input at s and s − 1:
// it strikes when its key at s differs from its key at the step before (and on the first step after
// Start), so a still input is silence. No counter, nothing carried: every peer works the same notes
// from the inputs it holds (MIDI standard §7).
// Clocked by another dimension (ps_time.lib, the clock): s is the hit count since beat 0, its notes
// land on the hits instead of the grid, and a note's length is measured in the span to the next hit.
// With Repeat on hits (on by default), every hit strikes the key the input stands on, still or not;
// playing on hits (the hits only gate its own steps, `clockGated`) a still input stays silent.
declare name "axisNotes";
declare author "Plantasia Space";
declare version "1.2.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
tm = library("ps_time.lib");
sc = library("ps_scales.lib");

// The composer passes the module's place in the rack and the Random section's program constant
// (1 off: no draw in the program; 2 on). Standalone: the first slot, Random compiled in, so the
// committed artifact carries every control.
SLOT = 0;
RANDOM = 2;
VOICES = 3;
LEN_SALT = 65536;

//---------------------------------- parameters --------------------------------------------
pitch     = hslider("pitch", 50, 0, 100, 0.01) / 100;
velIn     = hslider("velocity", 50, 0, 100, 0.01) / 100;
lenIn     = hslider("length", 50, 0, 100, 0.01) / 100;
rate      = nentry("rate", 13, 0, 16, 1);            // tm.noteN / noteD: 8 bars … 1/32T; 13 = 1/16
repeat    = nentry("repeat", 1, 0, 1, 1);            // 0 off, 1 on: clocked, every hit strikes
clockGated = nentry("psClockGated[ps_time:clockGated][hide:1]", 0, 0, 1, 1);
voiceOn(0) = 1;                                      // voice 1 always plays; 2 and 3 have their switch
voiceOn(1) = nentry("voice2", 0, 0, 1, 1);
voiceOn(2) = nentry("voice3", 0, 0, 1, 1);
follow    = nentry("followTonality", 1, 0, 1, 1);
ownRoot   = nentry("root", 0, 0, 11, 1);
scaleId   = nentry("scale", 1, 0, 35, 1);            // 0 none, then SCALES order
low(0)    = nentry("low1", 60, 0, 127, 1);
low(1)    = nentry("low2", 48, 0, 127, 1);
low(2)    = nentry("low3", 72, 0, 127, 1);
high(0)   = nentry("high1", 84, 0, 127, 1);
high(1)   = nentry("high2", 72, 0, 127, 1);
high(2)   = nentry("high3", 96, 0, 127, 1);
velLow(0)  = nentry("velLow1", 40, 1, 127, 1);
velLow(1)  = nentry("velLow2", 50, 1, 127, 1);
velLow(2)  = nentry("velLow3", 30, 1, 127, 1);
velHigh(0) = nentry("velHigh1", 110, 1, 127, 1);
velHigh(1) = nentry("velHigh2", 100, 1, 127, 1);
velHigh(2) = nentry("velHigh3", 90, 1, 127, 1);
lenLow(0)  = nentry("lenLow1", 0.5, 0.25, 16, 0.25);
lenLow(1)  = nentry("lenLow2", 1, 0.25, 16, 0.25);
lenLow(2)  = nentry("lenLow3", 0.25, 0.25, 16, 0.25);
lenHigh(0) = nentry("lenHigh1", 4, 0.25, 16, 0.25);
lenHigh(1) = nentry("lenHigh2", 8, 0.25, 16, 0.25);
lenHigh(2) = nentry("lenHigh3", 2, 0.25, 16, 0.25);
slideOn   = nentry("expressionOn", 0, 0, 1, 1) * nentry("slide", 0, 0, 1, 1);
slideAmount = nentry("slideAmount", 100, 0, 100, 1) / 100;
chance    = nentry("chance", 100, 0, 100, 1);
velRandom = nentry("velRandom", 0, 0, 64, 1);
lenRandom = nentry("lenRandom", 0, 0, 100, 1) / 100;

//---------------------------------- the step ----------------------------------------------
// The Step Sequencer's step, without swing: s since beat 0, exact, and u, how far into it.
rateN = tm.noteN(rate);
rateD = tm.noteD(rate);
imod(x, n) = int(x) % int(n);
stepNow = s, u
with {
  wd = tm.whole * rateD;
  r = imod(wd, rateN);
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
starting = tm.running * (1 - tm.running');
fresh = (tm.jump + starting) > 0;
// Clocked: each hit is a step, at its own time.
trig = select2(tm.clocked, tm.running * (((gridS != gridS') * (1 - tm.jump) + (gridU == 0) * fresh) > 0), tm.clockStrike);
// The step's beat, in ticks: clocked, the hit's.
tick = select2(tm.clocked, nt.stepTick(s, rateN, rateD), tm.clockTick);
// The first step after Start or a seek strikes every voice: there is no step before it. Set by a start
// or a seek, held through the strike it forces (a start mid-step waits for the next boundary), cleared
// on the sample after that strike.
first = (\(was).(max(fresh, was * (1 - trig')))) ~ _;

//---------------------------------- the tonality ------------------------------------------
copying = (+(1) : %(12)) ~ _;
ownMask = select2(scaleId > 0, 4095, sc.mask(max(0, scaleId - 1)));
root = select2(follow, ownRoot, nt.tonalityRoot);
mask = select2(follow, ownMask, nt.tonalityMask);
// Each helper is a block its arguments reach by `:`, as wires: called as f(x) with a long x, the
// compiler expands x again inside f wherever f names it (the voices took it seconds to compile).
degrees = nt.countTo(mask, 11);
scaleNote = \(x).(rwtable(16, 0.0, int(copying), nt.nth(mask, copying), int(x) & 15));
// The degree of the scale note at or below key k (k ≥ −1), counted from the root of octave −1.
deg = \(k).(floor(r / 12) * degrees + nt.countTo(mask, nt.mod12(r)) - 1 - degrees
with { r = k - root + 12; });
keyOf = \(d).(root + 12 * o + (d - o * degrees : scaleNote)
with { o = floor(d / degrees); });

// Voice v's key for an input p: the round(p · (c − 1))-th scale note of its range, Low to High (a
// High below Low runs the range downwards). A range with no scale note in it plays its first.
keyAt(v) = degreeAt(v) : rint : keyOf : nt.foldMidi;

// Where p stands in voice v's range in degrees, unrounded: Low's degree at 0, High's at 1. The range's
// ends depend on the controls only: worked once, then reached by p.
degreeAt(v) = (range(v), _) : \(a, span, p).(a + p * span);
range(v) = (lo : deg), (lo - 1 : deg), (hi - 1 : deg), (hi : deg) : \(dLo, dBelowLo, dBelowHi, dHi).(a, span
with {
  up = hi >= lo;
  a = select2(up, dLo, dBelowLo + 1);
  b = select2(up, dBelowHi + 1, dHi);
  span = select2(up, min(0, b - a), max(0, b - a));
})
with { lo = low(v); hi = high(v); };

// Slide (Expression): the key p stands at between two notes of the range, so a held note's key can
// follow it, and lands on the note at the next strike.
glidedKey(v) = degreeAt(v) : \(x).(((x : floor), x) : \(d, x).((d : keyOf), (d + 1 : keyOf), d, x))
  : \(k0, k1, d, x).(k0 + (k1 - k0) * (x - d));

//---------------------------------- the voices --------------------------------------------
pNow = pitch : ba.sAndH(trig);
pPrev = pNow : mem : ba.sAndH(trig);
velNow(v) = rint(velLow(v) + (velHigh(v) - velLow(v)) * velIn) : max(1) : min(127);
lenNow(v) = lenLow(v) + (lenHigh(v) - lenLow(v)) * lenIn;

// The voice's key now and at the step before come in as wires: named in the voice, they are used
// several times.
voice(v) = (pNow : keyAt(v)), (pPrev : keyAt(v)), (pitch : glidedKey(v)) : \(k, kPrev, glided).(gate, key, vel, beat
with {
  moved = (k != kPrev) | first | (tm.clocked * repeat * (1 - clockGated));
  passes = select2(RANDOM == 2, 1, (chance >= 100) | (nt.draw(SLOT, s * 4 + v) * 100 < chance));
  strike = trig * voiceOn(v) * moved * passes;
  beat = tick : ba.sAndH(strike);
  held = k : ba.sAndH(strike);
  // Slide: the sounding key follows the Pitch input from the note it holds, up to ±2 semitones (the
  // instruments read a lane's key on every sample). It starts 64 samples after the strike, so a MIDI
  // effect after it, which takes a key when the gate rises, still takes the whole note. Off, the key
  // holds as every module's does.
  since = (\(n).(select2(strike, min(n + 1, 64), 0))) ~ _;
  key = held + (since >= 64) * slideOn * slideAmount * max(-2, min(2, glided - held));
  jitter(salt, amount) = select2(RANDOM == 2, 0, amount * (2 * nt.noteDraw(SLOT + salt, tick, k) - 1));
  vel = rint(velNow(v) + jitter(0, velRandom)) : max(1) : min(127) : ba.sAndH(strike);
  len = lenNow(v) * (1 + jitter(LEN_SALT, lenRandom)) : max(0.25) : ba.sAndH(strike);
  fromS = s : ba.sAndH(strike);
  fromU = u : ba.sAndH(strike);
  elapsed = (s - fromS) + (u - fromU);
  active = (\(was).(max(strike, was * tm.running * (1 - tm.jump)))) ~ _;
  gate = active * tm.running * (elapsed >= 0) * (elapsed < len) * (1 - strike);
});

// Lane j is voice j's while the transport runs (j < 3; past that, no voice: the compiler folds it
// away), else the key on lane j. Key, velocity and beat follow the note that began on the lane, so a
// release sounds where it was. With fewer than three lanes, the voices past them are dropped.
voiceOr(j) = which(j < VOICES)
with {
  which(1) = voice(min(j, VOICES - 1));
  which(0) = 0, 0, 0, 0;
};

notes(n) = si.bus(4 * n) <: par(j, n, (passed(j), voiceOr(j) : merge))
with {
  passed(j) = si.bus(4 * n) <: (ba.selector(4 * j, 4 * n) * (1 - tm.running), ba.selector(4 * j + 1, 4 * n),
    ba.selector(4 * j + 2, 4 * n), ba.selector(4 * j + 3, 4 * n));
  merge(ig, ik, iv, ib, pg, pk, pv, pb) = gate, select2(fromVoice, ik, pk), select2(fromVoice, iv, pv), select2(fromVoice, ib, pb)
  with {
    gate = pg + ig;
    fromVoice = tm.running : ba.sAndH(gate > gate');
  };
};

process = notes(8);
