// Pitched Percussion: a mallet strikes a body of twelve modes (marimba, vibraphone, glockenspiel,
// kalimba, tubular bells, bowl), and a two-operator FM pair rings beside it, mixed by one knob.
// Spec: ps-fe/planning/audio-modules/instruments/pitchedPercussion/SPEC.md
//
// Polyphony lives in the DSP, as in every notes instrument (ps_notes.lib): N lanes, one note voice
// each; mono and legato are the allocator's. Per note voice: the mallet, the twelve modes
// (ps_modal.lib), the FM pair, the amp envelope, the modulation matrix's per-note sources (velocity,
// key, random). Once per instrument: the vibrato, the matrix's instrument-wide sources (bend,
// pressure, the wheel) summed per target, and every smoothed knob, routed into the voices as wires.
//
// The voice is deterministic: the mallet is a pulse, the FM phases restart at the strike, there is
// no noise and no free LFO; the matrix's Random is drawn from the room's seed. Every room peer hears
// the same samples for the same notes.
//
// Per sample nothing calls a transcendental function (in wasm each is a call out to JavaScript):
// each mode's angle comes from a polynomial, its pole radius from a polynomial of a block-rate
// exponent, its decay share raised to Damping from a table (ps_modal.lib).
declare name "pitchedPercussion";
declare author "Plantasia Space";
declare version "2.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
syn = library("ps_synth.lib");
tm = library("ps_time.lib");
md = library("ps_modal.lib");

// Polyphony: structural (a rebuild, never axis-mappable). Standalone it plays this many; composed,
// the voice gives `play` the lanes that reach it.
N = 8;
// The module's place in the rack, for its random draws: the composer passes it.
SLOT = 0;

s5 = si.smooth(ba.tau2pole(0.005));
clamp(lo, hi) = max(lo) : min(hi);
// A square that stays a multiply: `x * x` compiles to a `pow` call on every sample.
sq = abs <: _ * max(_, 0);
// Hold a value from a strike on: a two-cell table (never `ba.sAndH` over a long expression).
latch = \(t, x).(rwtable(2, 0.0, int(t == 0), x, 0));

// ── The engine's controls (never parameters) ───────────────────────────────
// Pitch bend arrives in semitones over the engine's ±2: the matrix reads it as −1 … 1.
bend = hslider("bend[ps_notes:bend]", 0, -48, 48, 0.001) / 2 : clamp(-1, 1) : si.smoo;
mod = hslider("mod[ps_notes:mod]", 0, 0, 1, 0.001) : si.smoo;
pressure = hslider("pressure[ps_notes:pressure]", 0, 0, 1, 0.001) : si.smoo;

// ── Parameters ─────────────────────────────────────────────────────────────
// Enums are option indices, in the manifest's order.
body      = hslider("body", 0, 0, 5, 1);                  // marimba · vibraphone · glockenspiel · kalimba · tubular · bowl
ring      = hslider("ring", 100, 10, 400, 1) / 100 : s5;
position  = hslider("position", 0, 0, 100, 1) / 100;
stretch   = hslider("stretch", 0, -50, 50, 1) / 100 : s5;
damping   = hslider("damping", 50, 0, 100, 1) / 100;

hardness  = hslider("hardness", 50, 0, 100, 1) / 100;

mix       = hslider("mix", 0, 0, 100, 1) / 100;
fmRatio   = hslider("fmRatio", 3.5, 0.5, 12, 0.01) : s5;
fmIndex   = hslider("fmIndex", 3, 0, 10, 0.01) : s5;
fmSweep   = hslider("fmSweep", 400, 5, 5000, 1) / 1000;

attack    = hslider("attack", 1, 1, 5000, 1) / 1000;
decay     = hslider("decay", 300, 1, 5000, 1) / 1000;
sustain   = hslider("sustain", 100, 0, 100, 0.1) / 100;
release   = hslider("release", 4000, 1, 10000, 1) / 1000;
attackCurve  = hslider("attackCurve", 0, -100, 100, 1) / 100;
decayCurve   = hslider("decayCurve", 0, -100, 100, 1) / 100;
releaseCurve = hslider("releaseCurve", 0, -100, 100, 1) / 100;
velocity  = hslider("velocity", 100, 0, 100, 1);
level     = hslider("level", 0, -60, 6, 0.1) : ba.db2linear : si.smoo;

glide     = hslider("glide", 0, 0, 2000, 1) / 1000;

// ── The matrix: one amount a cell (−100 … 100 %), as a fraction of its target's full scale ──
// Pitch's full scale is 12 semitones, Vibrato's 1 semitone, the FM index's its knob's 10 (here in
// cycles of the carrier's phase), the rest 100 %. A cell is smoothed once, here; the full scale is
// folded into it.
amt   = /(100) : si.smoo;
amt12 = *(0.12) : si.smoo;
amtIx = *(0.1 / (2 * ma.PI)) : si.smoo;

// Each target's cells for the sources a note has of its own: Velocity, Key, Random.
own(0) = (hslider("m_velocity_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_key_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_random_pitch", 0, -100, 100, 0.1) : amt12);
own(1) = (hslider("m_velocity_hardness", 0, -100, 100, 1) : amt), (hslider("m_key_hardness", 0, -100, 100, 1) : amt), (hslider("m_random_hardness", 0, -100, 100, 1) : amt);
own(2) = (hslider("m_velocity_level", 0, -100, 100, 1) : amt), (hslider("m_key_level", 0, -100, 100, 1) : amt), (hslider("m_random_level", 0, -100, 100, 1) : amt);
own(3) = (hslider("m_velocity_index", 0, -100, 100, 1) : amtIx), (hslider("m_key_index", 0, -100, 100, 1) : amtIx), (hslider("m_random_index", 0, -100, 100, 1) : amtIx);
own(4) = (hslider("m_velocity_position", 0, -100, 100, 1) : amt), (hslider("m_key_position", 0, -100, 100, 1) : amt), (hslider("m_random_position", 0, -100, 100, 1) : amt);
own(5) = (hslider("m_velocity_damping", 0, -100, 100, 1) : amt), (hslider("m_key_damping", 0, -100, 100, 1) : amt), (hslider("m_random_damping", 0, -100, 100, 1) : amt);
own(6) = (hslider("m_velocity_mix", 0, -100, 100, 1) : amt), (hslider("m_key_mix", 0, -100, 100, 1) : amt), (hslider("m_random_mix", 0, -100, 100, 1) : amt);
own(7) = (hslider("m_velocity_vibrato", 0, -100, 100, 1) : amt), (hslider("m_key_vibrato", 0, -100, 100, 1) : amt), (hslider("m_random_vibrato", 0, -100, 100, 1) : amt);
TARGETS = 8;

// The instrument-wide sources, summed once per target: bend, pressure and the wheel times their cells.
// The bend's cell on Pitch rests at 2 semitones (100 / 6 % of 12): the bend every instrument starts with.
held(a, b, c) = bend * a + pressure * b + mod * c;
wide(0) = held(hslider("m_bend_pitch", 16.6667, -100, 100, 0.1) : amt12, hslider("m_pressure_pitch", 0, -100, 100, 0.1) : amt12, hslider("m_wheel_pitch", 0, -100, 100, 0.1) : amt12);
wide(1) = held(hslider("m_bend_hardness", 0, -100, 100, 1) : amt, hslider("m_pressure_hardness", 0, -100, 100, 1) : amt, hslider("m_wheel_hardness", 0, -100, 100, 1) : amt);
wide(2) = held(hslider("m_bend_level", 0, -100, 100, 1) : amt, hslider("m_pressure_level", 0, -100, 100, 1) : amt, hslider("m_wheel_level", 0, -100, 100, 1) : amt);
wide(3) = held(hslider("m_bend_index", 0, -100, 100, 1) : amtIx, hslider("m_pressure_index", 0, -100, 100, 1) : amtIx, hslider("m_wheel_index", 0, -100, 100, 1) : amtIx);
wide(4) = held(hslider("m_bend_position", 0, -100, 100, 1) : amt, hslider("m_pressure_position", 0, -100, 100, 1) : amt, hslider("m_wheel_position", 0, -100, 100, 1) : amt);
wide(5) = held(hslider("m_bend_damping", 0, -100, 100, 1) : amt, hslider("m_pressure_damping", 0, -100, 100, 1) : amt, hslider("m_wheel_damping", 0, -100, 100, 1) : amt);
wide(6) = held(hslider("m_bend_mix", 0, -100, 100, 1) : amt, hslider("m_pressure_mix", 0, -100, 100, 1) : amt, hslider("m_wheel_mix", 0, -100, 100, 1) : amt);
wide(7) = held(hslider("m_bend_vibrato", 0, -100, 100, 1) : amt, hslider("m_pressure_vibrato", 0, -100, 100, 1) : amt, hslider("m_wheel_vibrato", 50, -100, 100, 1) : amt);

// ── Once per instrument ────────────────────────────────────────────────────
// The instrument's fixed vibrato: a 5.5 Hz sine, a semitone at a Vibrato row's 100 % (the wheel's
// cell rests at 50 %: ±½ semitone at full).
vibrato = syn.lfo(0, 5.5, 1, 1, 0, 0, SLOT);
// The strike's sixteenth on the transport: what makes Random's draw differ per strike and agree
// between room peers.
sixteenth = tm.whole * 4 + floor(tm.frac * 4);
// Random's salt.
RND = 8192;
// A mode's exponent before its key and its decay share: ln(0.001) / (SR · Ring).
ringK = log(0.001) / (ma.SR * ring);
// Body ↔ FM, equal power; the knob's cosine and sine at block rate, then glided. A note voice turns
// them by what the matrix adds to Mix. FMTRIM matches the FM pair's loudness to the body's at the
// defaults.
FMTRIM = 1.27;
mixBody = cos(mix * ma.PI / 2) : s5;
mixFm = sin(mix * ma.PI / 2) : s5;
// The FM index falls by this much a sample: exp(−1 / (Sweep · SR)), block rate.
sweepK = exp(-1 / (fmSweep * ma.SR));
// The FM index in cycles of the carrier's phase.
indexK = fmIndex / (2 * ma.PI);

// What every note voice reads from the instrument, computed once and routed in as wires: each
// target's knob with its instrument-wide sum (Pitch, Hardness, Level, the FM index, Position,
// Damping), Mix's knob and its cosine and sine with Mix's sum, Vibrato's sum, the vibrato's sine and
// the strike's sixteenth; then Stretch, Ring's exponent and the FM ratio.
shared = wide(0), hardness + wide(1), wide(2), indexK + wide(3), position + wide(4), damping + wide(5),
         (mix : s5), mixBody, mixFm, wide(6), wide(7), vibrato, sixteenth,
         1 + stretch, ringK, fmRatio;
SHARED = 16;

// The current body's strike gains, at the centre and from there to the edge: they act only while
// the mallet touches (the strike's few ms), so a ringing note keeps the Body and Position it was
// struck with.
B12 = int(body) * md.MODES;
gainCentre(j) = md.centre(B12 + j) * md.level(body);
gainToEdge(j) = (md.edge(B12 + j) - md.centre(B12 + j)) * md.level(body);

// ── One note voice ─────────────────────────────────────────────────────────
voice(i, g, k, v, iPt, iHd, iLv, iIx, iPs, iDm, mixAt, mixC, mixS, iMx, iVb, vib, step, sk, rk, fr) =
  (nt.glide(glide, g, k), (strike, 2 * nt.draw(SLOT + RND, k + 128 * step) - 1 : latch)) : \(kg, rnd).(
    // The matrix's per-note part, each target's sum with its instrument-wide part.
    (v / 127, ((kg - 60) / 60 : clamp(-1, 1)), rnd) : \(vl, ks, rn).(par(d, TARGETS, own(d) : \(av, ak, ar).(vl * av + ks * ak + rn * ar)))
    : \(mPt, mHd, mLv, mIx, mPs, mDm, mMx, mVb).(
      // Each target's value reaches the voice as a wire. The key from the table: bend, vibrato and
      // every pitch amount are semitones on it, no `pow` per sample. Mix's amount as an angle, kept
      // inside the knob's travel.
      (kg + iPt + mPt + (iVb + mVb) * vib : clamp(0, 127) : nt.hzf), iHd + mHd, max(0, 1 + iLv + mLv), max(0, iIx + mIx),
      clamp(0, 1)(iPs + mPs), md.row(100 * (iDm + mDm)), (iMx + mMx : max(0 - mixAt) : min(1 - mixAt) : *(ma.PI / 2))
      : body))
with {
  strike = g > g';

  body(hz, hd, lv, fi, ps, drow, turn) = (cm * modal + sm * fm * fmA) * amp
  with {
    // A repeated key drops the gate for one frame and strikes again: the envelope bridges that frame,
    // so the ringing isn't cut to nothing under the new strike (a click on every repeated note).
    // The velocity's ≈ 1 ms glide: short enough to be the steal fade, long enough to never click.
    amp = (max(g, g') : syn.adsrOf(attack, decay, sustain, release, attackCurve, decayCurve, releaseCurve))
        * (nt.velocity(velocity, v) * lv : si.smooth(ba.tau2pole(0.001)));
    // A strike on a silent note voice (a free one, or a stolen one faded to nothing) starts from a
    // body at rest: the last note's tail never comes back at the new pitch. A strike on a note still
    // ringing (a repeated key) adds to it, as on a real bar.
    keep = 1 - strike * (amp' < 0.0001);

    // The body is latched at the strike: a ringing note never re-tunes to another body.
    b12 = (\(p).(select2(strike, p, B12))) ~ _;

    // The mallet reads its hardness at the strike.
    pulse = (hd, g) : md.mallet;

    // Body ↔ FM: the knob's cosine and sine turned by the matrix's angle (its cosine and sine from
    // their series: within a thousandth over the quarter turn, no call out of wasm).
    q = sq(turn);
    cT = 1 - q / 2 * (1 - q / 12 * (1 - q / 30));
    sT = turn * (1 - q / 6 * (1 - q / 20 * (1 - q / 42)));
    cm = max(0, mixC * cT - mixS * sT);
    sm = max(0, mixS * cT + mixC * sT) * FMTRIM;

    // Mode j: its angle from the key and the body's ratio (Stretch scales the distance from the
    // key), its pole radius from the decay table and the key's factor (half the ring time two
    // octaves up: √(hz / C3)), its input the strike's gain where it lands. A mode outside 20 Hz …
    // 0.45 · SR gets no input.
    x0 = hz * (ma.PI / ma.SR);
    kv = rk * sqrt(hz * (1 / md.C3));
    modeIn(j, x0, kv, b12, keep, p, pe, drow, sk) = e, r, u
    with {
      xr = x0 * (1 + md.ratioM1(b12 + j) * sk);
      e = max(md.LO, min(md.TOP, xr)) : md.eOf;
      r = (kv * md.decay(drow + b12 + j) : md.rOf) * keep;
      u = (p * gainCentre(j) + pe * gainToEdge(j)) * (xr > md.LO) * (xr < md.TOP);
    };
    modal = (x0, kv, b12, keep, pulse, pulse * ps, drow, sk) : md.bank(md.MODES, 8, modeIn);

    // The FM pair: both phases and the index restart at the strike; its level follows the body's
    // mode on the key (the tubular bells' strike tone, not their faint low hum), so Ring, Damping and
    // the key act on both layers alike.
    dt = hz / ma.SR;
    phase(d) = (\(p).(select2(strike, ma.frac(p + d), 0))) ~ _;
    iEnv = (\(e).(select2(strike, e * sweepK, 1))) ~ _;
    fm = syn.sine(phase(dt) + fi * iEnv * syn.sine(phase(dt * fr)));
    r0 = kv * md.decay(drow + b12 + md.keyMode(b12)) : md.rOf;
    fmA = (\(a).(select2(strike, a * r0, 1))) ~ _;
  };
};

// n lanes in, one note voice each, summed once; the same fixed headroom per note voice whatever n
// is, so a lone note is as loud at polyphony 1 as at 16, or behind a chord effect. Struck notes add
// in phase at the strike, so a struck chord peaks higher than a synth's: at 1/4 (3 dB under the
// Subtractive Synth's 1/√8) an 8-note chord at the defaults stays under 0.8 on every body; the
// hardest edge strike with full Touch reaches about 1.7, which the master limiter catches.
HEADROOM = 1 / 4;
// Lane i's gate, key and vel, then the shared signals, into note voice i.
play(n) = (si.bus(3 * n), (shared <: si.bus(SHARED * n))) : route(nIn, nIn, par(i, n, wires(i))) : par(i, n, voice(i))
  :> *(level * HEADROOM) <: _, _
with {
  W = 3 + SHARED;
  nIn = W * n;
  wires(i) = par(j, 3, (3 * i + j + 1, W * i + j + 1)), par(j, SHARED, (3 * n + SHARED * i + j + 1, W * i + 3 + j + 1));
};

process = nt.entry(N) : play(N);
