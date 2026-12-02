// Note Echo (ps.noteEcho): plays each note again after a delay, a set number of times, each repeat
// quieter (or louder) and optionally transposed. SPEC: ps-fe/planning/audio-modules/midi-effects/noteEcho/SPEC.md.
//
// A MIDI effect that adds lanes: `notes(n)`, n lanes in, n × (R + 1) out (ps_notes.lib), R the
// structural Repeats the composer passes as LANES_OUT = R + 1. Copy c of lane i is lane c · n + i:
// c = 0 the dry note, c = 1 … R the repeats.
//
// * Each input lane is written into one delay line as one packed word (SPEC §3.2):
//     p = gate ? 1 + 128 · key + vel + 32768 · onset : 0
//   (1 + 128 · 127 + 127 = 16384, so the onset sits one bit higher than the spec's sketch; at most
//   2^21, exact in float32). `onset` counts the lane's rising gates mod 64, so a note struck again on
//   the same lane is a new note even where a read head steps over its one-sample dip.
// * Repeat c starts on its note's beat moved c · (2^20 + 1) ticks (ps_notes.lib, the lane's fourth
//   signal, wrapped): never a whole number of beats (the stride is prime to 24), and hours of beats
//   away, so a module after it draws each repeat apart from its note and every note near it, the same
//   on every peer. (Two echoes in a row can give two of their copies one beat.) Each lane keeps the beats of its last
//   64 notes by onset, and a repeat reads its note's.
// * Copy c reads it with an integer delay, round(c · D): one buffer per lane, shared by its taps. A
//   repeat starts when the word it reads turns into a new note, and keeps the played note's length.
// * D moves like tape (§3.4): towards its target at most 1 / (R + 1) samples per sample, so every read
//   head moves forward and each note echoes exactly once while the delay changes.
// * On a repeat's start it latches its key (k + c · pitch), velocity (v · level · feedback^(c−1), the
//   power unrolled at compile time) and whether it sounds: in 0 … 127, at least 1, not muted, inside
//   the echo window, and written after the last jump (a seek, a pause or a stop drops pending repeats,
//   §5). So every parameter applies from the next repeat, and a sounding repeat ends as it began.
//
// src/audio/modules/midi-effects/noteEcho/v1/echo.ts is this file on the main thread (the screen);
// tests/audio/modules/midiEffects/noteEcho.test.ts holds the two equal.
declare name "noteEcho";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
tm = library("ps_time.lib");

// The composer passes the module's place and its lanes out per lane in (Repeats + 1).
SLOT = 0;
LANES_OUT = 2;
R = LANES_OUT - 1;
MAX_REPEATS = 15;
// The echo window: samples per input lane (SPEC §3.2, §8). echo.ts WINDOW holds the same.
W = 131072;

//---------------------------------- parameters --------------------------------------------
sync     = nentry("sync", 1, 0, 1, 1);
rate     = nentry("rate", 8, 4, 16, 1);                 // tm.noteN / noteD: 4 = 1/2 … 16 = 1/32T, 8 = 1/8D
timeMs   = hslider("timeMs", 250, 1, 1000, 1);          // 1 ms at the knob's foot is 0 (§4)
level    = hslider("level", 0, 0, 100, 1) / 100;
feedback = hslider("feedback", 100, 10, 150, 1) / 100;
pitch    = nentry("pitch", 0, -12, 12, 1);
input    = nentry("input", 0, 0, 1, 1);                 // 0 thru, 1 mute
mute(c)  = nentry("mute%c", 0, 0, 1, 1);
// Every control exists whatever Repeats is (a rack stores fifteen mutes; with one repeat nothing
// reads Feedback): attached to the first lane out, so none is compiled away.
controls = (par(c, MAX_REPEATS, mute(c + 1)), feedback) :> _;

//---------------------------------- the delay ---------------------------------------------
// A step's n / d beats: the shared note values (ps_time.lib).
rateN = tm.noteN(rate);
rateD = tm.noteD(rate);
target = select2(sync, select2(timeMs <= 1, timeMs * ma.SR / 1000, 0), tm.samples(rateN, rateD));
// Like tape: towards the target at most 1 / (R + 1) samples per sample; at the unit's start, there.
slew = 1.0 / (R + 1);
D = (\(d).(select2(1 - 1', d + max(0 - slew, min(slew, target - d)), target))) ~ _;
age = tm.sinceJump(W);

// feedback^(c − 1), unrolled.
fbPow = case { (1) => 1; (c) => feedback * fbPow(c - 1); };

// v held from the last sample w was 1 (ba.sAndH): written to a table's first cell only then.
hold = \(w, v).(rwtable(2, 0.0, int(w == 0), v, 0));

//---------------------------------- one lane ----------------------------------------------
whole(x) = int(max(0, min(127, rint(x))));

// In: one lane. Out: the dry note, then the packed word for its delay line, the onset and the beat.
inLane(g, k, v, b) = g * (1 - muted), k, v, b, word, onset, b
with {
  on = g > g';
  muted = (on, input) : hold;
  onset = (+(on) : %(64)) ~ _;
  word = (g > 0) * (1 + 128 * whole(k) + whole(v) + 32768 * onset);
};

// Copy c of a lane, from its packed word.
echo(c) = \(p, at, b).(gate, keyOut, velOut, beatOut
with {
  t = p @ int(min(W - 1, max(0, rint(c * D))));
  q = t - 1;
  ix = floor(q / 32768);
  r = q - 32768 * ix;
  k = floor(r / 128);
  v = r - 128 * k;
  g = t > 0;
  // A new note under the head: from nothing, or a word of another onset (a re-strike stepped over).
  start = g * ((t' <= 0) | (ix != ix'));
  // Struck again with no gap between: one sample down, so the instrument strikes it again too.
  dip = start * (t' > 0);
  key = k + c * pitch;
  raw = v * level * fbPow(c);
  ok = (raw >= 1) * (key >= 0) * (key <= 127) * (1 - mute(c)) * (c * target <= W - 1) * (c * D <= age);
  sounds = (start, ok) : hold;
  keyOut = (start, key) : hold;
  velOut = (start, min(127, rint(raw))) : hold;
  // The lane's beats by onset, written as each note starts; the repeat reads its note's, moved apart.
  beatOut = (start, (int(rwtable(64, 0.0, int(at), b, int(max(0, ix)))) + c * 1048577) % nt.BEAT_TICKS) : hold;
  gate = g * sounds * (1 - dip);
});

lane = inLane : si.bus(4), (si.bus(3) <: par(c, R, echo(c + 1)));

//---------------------------------- notes(n) ----------------------------------------------
// Lane by lane: the dry note and its R copies; then copy-major, copy c of lane i at c · n + i.
notes(n) = par(i, n, lane) : route(N, N, par(i, n, par(c, R + 1, par(s, 4, ((i * (R + 1) + c) * 4 + s + 1, (c * n + i) * 4 + s + 1)))))
         : (attach(_, controls), si.bus(N - 1))
with {
  N = 4 * (R + 1) * n;
};

// Standalone it is only compiled (a MIDI effect plays through an instrument): eight lanes, one repeat.
process = notes(8);
