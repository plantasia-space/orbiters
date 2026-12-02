// Sampler: a real instrument under the keys. An instrument is a set of samples and a key map
// (zones, velocity layers, round robins) read from an SFZ by the library import; the note voice
// reads the zone a strike picked, at the key's pitch, through the amp envelope.
// Spec: ps-fe/planning/audio-modules/instruments/sampler/SPEC.md
//
// Polyphony lives in the DSP, as in every notes instrument: N lanes, one note voice each; mono and
// legato are the allocator's. Once per instrument: the LFO, the vibrato, the modulation matrix's
// instrument-wide sources (bend, pressure, the wheel, the LFO) summed per target. Per note voice: the
// zone, the read, the envelope, the matrix's per-note sources (velocity, key, random).
//
// The instrument is data, never code. One soundfile holds it, written by our worklet layer
// (`withSamples`): parts 0 … 254 are the zones' samples, part 255 the tables that pick them. A new
// instrument is new memory under the same program: nothing recompiles.
//
//   part 255, cell key · 128 + vel     the zone set: count · 256 + its first zone (0 = no zone)
//   part 255, cell 16384 + p           zone p's root key (fractional: the SFZ's tune is in it)
//   part 255, cell 16640 + p           zone p's gain, linear
//
// A zone set's round robins are consecutive zones; a strike draws one (room-safe, `nt.draw`).
declare name "sampler";
declare author "Plantasia Space";
declare version "3.1.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
syn = library("ps_synth.lib");
tm = library("ps_time.lib");

// Polyphony: structural. Standalone it plays this many; composed, the lanes that reach it.
N = 8;
// The module's place in the rack, for its random draws: the composer passes it.
SLOT = 0;

// A 5 ms one-pole: every switch and selector lands through it, so nothing clicks.
s5 = si.smooth(ba.tau2pole(0.005));
clamp(lo, hi) = max(lo) : min(hi);

// ── The instrument ─────────────────────────────────────────────────────────
// Named `smp`: stdfaust takes `sf`. Its url is how the loader finds it.
smp = soundfile("instrument[url:{'ps.sampler'}]", 1);
TABLES = 255;
ROOTS = 16384;
GAINS = 16640;
// One read of the soundfile: part, frame → the sample. Reached by composition (rule: never a helper
// called with a long argument).
read = \(p, i).((int(p) : clamp(0, 255), i) : smp : !, !, _);
len = \(p).((int(p) : clamp(0, 255), 0) : smp : _, !, !);

// ── The engine's controls (never parameters) ───────────────────────────────
// Pitch bend arrives in semitones over the engine's ±2: the matrix reads it as −1 … 1.
bend = hslider("bend[ps_notes:bend]", 0, -48, 48, 0.001) / 2 : clamp(-1, 1) : si.smoo;
mod = hslider("mod[ps_notes:mod]", 0, 0, 1, 0.001) : si.smoo;
pressure = hslider("pressure[ps_notes:pressure]", 0, 0, 1, 0.001) : si.smoo;

// ── Parameters ─────────────────────────────────────────────────────────────
// Enums are option indices, in the manifest's order.
start     = hslider("start", 0, 0, 100, 0.1) / 100;
end       = hslider("end", 100, 0, 100, 0.1) / 100 : si.smoo;
loopStart = hslider("loopStart", 50, 0, 100, 0.1) / 100 : si.smoo;
transpose = hslider("transpose", 0, -24, 24, 1);
fine      = hslider("fine", 0, -100, 100, 1) / 100 : si.smoo;
oneShot   = hslider("oneShot", 0, 0, 1, 1);             // 0 Off · 1 On
loop      = hslider("loop", 0, 0, 1, 1);                // 0 Off · 1 On

attack    = hslider("attack", 1, 1, 5000, 1) / 1000;
decay     = hslider("decay", 300, 1, 5000, 1) / 1000;
sustain   = hslider("sustain", 100, 0, 100, 0.1) / 100;
release   = hslider("release", 200, 1, 10000, 1) / 1000;
// The bends of attack, decay and release, −100 … 100 %: + fast at the start (ps_synth.lib `adsr`).
attackCurve  = hslider("attackCurve", 0, -100, 100, 1) / 100;
decayCurve   = hslider("decayCurve", 0, -100, 100, 1) / 100;
releaseCurve = hslider("releaseCurve", 0, -100, 100, 1) / 100;
velocity  = hslider("velocity", 100, 0, 100, 1);
level     = hslider("level", 0, -60, 6, 0.1) : ba.db2linear : si.smoo;

// The LFO is one of the Orbiter's nine (ps_synth.lib, the bank): which one, and its connection's on/off.
lfoInput  = hslider("lfoInput", 0, 0, 8, 1);
lfoOn     = hslider("lfoOn", 1, 0, 1, 1) : s5;
lfoAmount = hslider("lfoAmount", 100, 0, 100, 1) / 100 : si.smoo;

glide     = hslider("glide", 0, 0, 2000, 1) / 1000;

// ── The LFO, once per instrument: the bank's, at its Depth (a switch of input glides) ─
lfo = syn.bank(lfoInput) : s5;

// ── The matrix: one amount a cell (−100 … 100 %), as a fraction of its target's full scale ──
// Pitch's full scale is 12 semitones, Vibrato's 1 semitone, Level's 100 %. A cell is smoothed once,
// here; the full scale is folded into it.
amt   = /(100) : si.smoo;
amt12 = *(0.12) : si.smoo;

// Each target's cells for the sources a note has of its own: Velocity, Key, Random.
own(0) = (hslider("m_velocity_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_key_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_random_pitch", 0, -100, 100, 0.1) : amt12);
own(1) = (hslider("m_velocity_level", 0, -100, 100, 1) : amt), (hslider("m_key_level", 0, -100, 100, 1) : amt), (hslider("m_random_level", 0, -100, 100, 1) : amt);
own(2) = (hslider("m_velocity_vibrato", 0, -100, 100, 1) : amt), (hslider("m_key_vibrato", 0, -100, 100, 1) : amt), (hslider("m_random_vibrato", 0, -100, 100, 1) : amt);
TARGETS = 3;

// The instrument-wide sources, summed once per target: bend, pressure and the wheel times their cells.
// The bend's cell on Pitch rests at 2 semitones (100 / 6 % of 12): the bend every instrument starts with.
held(a, b, c) = bend * a + pressure * b + mod * c;
// The LFO's amount: its knob, and what bend, pressure and the wheel add to it ("the wheel brings the LFO in").
lfoDepth = lfoAmount + held(hslider("m_bend_lfo", 0, -100, 100, 1) : amt, hslider("m_pressure_lfo", 0, -100, 100, 1) : amt, hslider("m_wheel_lfo", 0, -100, 100, 1) : amt) : clamp(0, 1);
L = lfoDepth * lfoOn * lfo;
wide(0) = held(hslider("m_bend_pitch", 16.6667, -100, 100, 0.1) : amt12, hslider("m_pressure_pitch", 0, -100, 100, 0.1) : amt12, hslider("m_wheel_pitch", 0, -100, 100, 0.1) : amt12)
          + L * (hslider("m_lfo_pitch", 0, -100, 100, 0.1) : amt12);
wide(1) = held(hslider("m_bend_level", 0, -100, 100, 1) : amt, hslider("m_pressure_level", 0, -100, 100, 1) : amt, hslider("m_wheel_level", 0, -100, 100, 1) : amt)
          + L * (hslider("m_lfo_level", 0, -100, 100, 1) : amt);
wide(2) = held(hslider("m_bend_vibrato", 0, -100, 100, 1) : amt, hslider("m_pressure_vibrato", 0, -100, 100, 1) : amt, hslider("m_wheel_vibrato", 50, -100, 100, 1) : amt);

// The instrument's fixed vibrato: a 5.5 Hz sine, a semitone at a Vibrato row's 100 %.
vibrato = syn.lfo(0, 5.5, 1, 1, 0, 0, SLOT);
// Random's salt, apart from the vibrato's and the round robin's (SLOT).
RND = 8192;

// What every note voice reads from the instrument, computed once and routed in as wires (named
// inside the voice, it would be expanded once per voice at compile time): each target's
// instrument-wide sum (Pitch, Level, Vibrato), the vibrato's sine, and the strike's sixteenth on the
// transport (the round robin's draw and Random's).
shared = wide(0), wide(1), wide(2), vibrato, tm.whole * 4 + floor(tm.frac * 4);
SHARED = 5;

// Hold a value from a strike on: a two-cell table (never `ba.sAndH` over a long expression).
latch = \(t, x).(rwtable(2, 0.0, int(t == 0), x, 0));

// A strike's own tune, semitones: the note layer writes it with the strike while the instrument is a
// kit (a Drum Sequencer's Tunings: the key picks the sound, the tune its pitch), at most two octaves.
tune(i) = nentry("tune%i[ps_notes:tune][hide:1]", 0, -24, 24, 0);

// ── One note voice ─────────────────────────────────────────────────────────
voice(i, g, k, v, iPt, iLv, iVb, vib, step) =
  (nt.glide(glide, g, k), (trig, 2 * nt.draw(SLOT + RND, k + 128 * step) - 1 : latch)) : \(kg, rnd).(
    // The matrix's per-note part, each target's sum with its instrument-wide part.
    (v / 127, ((kg - 60) / 60 : clamp(-1, 1)), rnd) : \(vl, ks, rn).(par(d, TARGETS, own(d) : \(av, ak, ar).(vl * av + ks * ak + rn * ar)))
    : \(mPt, mLv, mVb).(
      // Each target's value reaches the voice as a wire: an expression handed to `body` as an argument
      // would be copied wherever `body` names it (compile time).
      (iPt + mPt + (iVb + mVb) * vib, max(0, 1 + iLv + mLv)) : \(pm, lv).(body(kg, pm, lv))))
with {
  // Every strike is a rising gate (a steal fades, then strikes; mono without legato drops the gate
  // for a frame). A legato note keeps its gate: no strike, the zone plays on and only its pitch moves.
  trig = g > g';

  body(kg, pm, lv) = x * gainOf(part) * env * vgain * tail * has
  with {
    // The strike (spec §5.1): the zone set at (key, vel), one of its round robins, held for the note.
    set = read(TABLES, int(k) * 128 + int(v));
    count = floor(set / 256);
    first = set - 256 * count;
    drawn = first + floor(nt.draw(SLOT, k + 128 * step) * count);
    // Packed: the zone + 1 (0: no zone, silent), and One-shot as the strike found it.
    held = (trig, (count > 0) * (drawn + 1) + 256 * oneShot) : latch;
    shot = held >= 256;
    part = held - 256 * shot - 1 : clamp(-1, 254);
    has = part >= 0;

    // Where the read runs, in the zone's frames (spec §5.4). Start is the strike's.
    L = len(part);
    s = (trig, start * L) : latch;
    e = max(s + 64, end * L);
    ls = s + loopStart * (e - s);
    span = max(32, e - ls);
    looping = loop * (1 - shot);

    // The pitch (§5.2): the glided key against the zone's root; bend, vibrato and every pitch amount
    // are semitones on the key. No `pow` per sample.
    key = kg + transpose + fine + pm + tune(i) : clamp(0, 127);
    ratio = nt.hzf(key) / nt.hzf(rootOf(part));

    // The read: from `s` at a strike, then on by the ratio; looping, it turns back before `e`.
    pos = (\(p).(select2(trig, turn(p + ratio), s))) ~ _
    with {
      turn(q) = q - looping * (q >= e) * span;
    };
    at = \(q).(read(part, i0) + (read(part, i0 + 1) - read(part, i0)) * (q - i0) with { i0 = floor(q); });
    // The loop's crossfade: the last X frames before `e` mix in the read one loop back, so the turn
    // never clicks. Both reads run every sample (FAUST computes both sides).
    X = min(0.01 * ma.SR, span * 0.5);
    w = looping * clamp(0, 1, (pos - (e - X)) / X);
    x = at(pos) * (1 - w) + at(pos - span) * w;

    // Loop Off, the voice ends at `e`, with a 2 ms fade before it so an `end` inside the sample never
    // clicks. One-shot holds the envelope's gate until then, whatever the note-off does.
    playing = pos < e;
    tail = select2(looping, clamp(0, 1, (e - pos) / (ratio * 0.002 * ma.SR + 1)), 1);
    env = syn.adsr(attack, decay, sustain, release, attackCurve, decayCurve, releaseCurve, select2(shot, g, playing * has));
    // ≈ 1 ms: short enough to be the steal fade, long enough to never click.
    vgain = nt.velocity(velocity, v) * lv : si.smooth(ba.tau2pole(0.001));
  };
};
rootOf = \(p).(read(TABLES, ROOTS + p));
gainOf = \(p).(read(TABLES, GAINS + p));

// n lanes in, one note voice each, summed once; the same fixed headroom per note voice whatever n
// is, so a lone note is as loud at polyphony 1 as at 16. Mono samples: L = R.
HEADROOM = 1 / sqrt(8);
play(n) = (si.bus(3 * n), (shared <: si.bus(SHARED * n))) : route(nIn, nIn, par(i, n, wires(i))) : par(i, n, voice(i))
  :> *(level * HEADROOM) <: _, _
with {
  W = 3 + SHARED;
  nIn = W * n;
  wires(i) = par(j, 3, (3 * i + j + 1, W * i + j + 1)), par(j, SHARED, (3 * n + SHARED * i + j + 1, W * i + 3 + j + 1));
};

process = nt.entry(N) : play(N);
