// Subtractive Synth: the plain synth every Orbiter can start from. One morphing oscillator (saw →
// square → narrow pulse) with a sub and noise, a 24 dB ladder low-pass with its own envelope, the
// amp envelope; one LFO for the whole instrument, and the modulation matrix (the instruments
// standard §3.3): what the player sends and the LFO, each with an amount on every target.
// Spec: ps-fe/planning/audio-modules/instruments/subtractive/SPEC.md
//
// Polyphony lives in the DSP, as in every notes instrument (noteTest.dsp, ps_notes.lib): N lanes,
// one note voice each, mono and legato are the allocator's. Per note voice: the oscillator, the
// envelopes, the ladder, the matrix's per-note sources (velocity, key, random). Once per instrument:
// the LFO, the vibrato, the matrix's instrument-wide sources (bend, pressure, the wheel, the LFO)
// summed per target, every smoothed knob.
//
// Per sample nothing calls a transcendental function (in wasm each is a call out to JavaScript).
// The moving cutoff, the expensive part of a synth voice, takes the ladder's one-pole gain G from a
// table over the normalized frequency (spec §5): measured in Node, 2.3 % → 0.9 % of a core per
// note voice against the Multimode Filter's tan curve and divisions. A second table for the
// feedback solve's divisor saved nothing measurable, so the solve divides.
declare name "subtractive";
declare author "Plantasia Space";
declare version "3.1.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
syn = library("ps_synth.lib");
tm = library("ps_time.lib");
fi2 = library("ps_filters.lib");

// Polyphony: structural (a rebuild, never axis-mappable). Standalone it plays this many; composed,
// the voice gives `play` the lanes that reach it.
N = 8;
// The module's place in the rack, for its random draws: the composer passes it.
SLOT = 0;

// A 5 ms one-pole: every switch and selector lands through it, so nothing clicks (spec §4.4).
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
wave      = hslider("wave", 0, 0, 100, 1) / 100 : s5;
sub       = hslider("sub", 0, 0, 100, 1) / 100 : si.smoo;
noise     = hslider("noise", 0, 0, 100, 1) / 100 : si.smoo;

cutoffOct = hslider("cutoff", 20000, 20, 20000, 1) : log : /(log(2)) : si.smoo;
resonance = hslider("resonance", 0, 0, 100, 1) / 100 : si.smoo;
envAmount = hslider("envAmount", 0, -5, 5, 0.01) : si.smoo;
fAttack   = hslider("fAttack", 2, 1, 5000, 1) / 1000;
fDecay    = hslider("fDecay", 400, 1, 5000, 1) / 1000;
fSustain  = hslider("fSustain", 0, 0, 100, 1) / 100;
fRelease  = hslider("fRelease", 300, 1, 10000, 1) / 1000;
fAttackCurve  = hslider("fAttackCurve", 0, -100, 100, 1) / 100;
fDecayCurve   = hslider("fDecayCurve", 0, -100, 100, 1) / 100;
fReleaseCurve = hslider("fReleaseCurve", 0, -100, 100, 1) / 100;

attack    = hslider("attack", 5, 1, 5000, 1) / 1000;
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
// Pitch's full scale is 12 semitones, Cutoff's 5 octaves, Vibrato's 1 semitone, the rest 100 %.
// A cell is smoothed once, here; the full scale is folded into it.
amt   = /(100) : si.smoo;
amt12 = *(0.12) : si.smoo;
amt5  = *(0.05) : si.smoo;

// Each target's cells for the sources a note has of its own: Velocity, Key, Random.
own(0) = (hslider("m_velocity_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_key_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_random_pitch", 0, -100, 100, 0.1) : amt12);
own(1) = (hslider("m_velocity_wave", 0, -100, 100, 1) : amt), (hslider("m_key_wave", 0, -100, 100, 1) : amt), (hslider("m_random_wave", 0, -100, 100, 1) : amt);
own(2) = (hslider("m_velocity_cutoff", 0, -100, 100, 1) : amt5), (hslider("m_key_cutoff", 0, -100, 100, 1) : amt5), (hslider("m_random_cutoff", 0, -100, 100, 1) : amt5);
own(3) = (hslider("m_velocity_level", 0, -100, 100, 1) : amt), (hslider("m_key_level", 0, -100, 100, 1) : amt), (hslider("m_random_level", 0, -100, 100, 1) : amt);
own(4) = (hslider("m_velocity_resonance", 0, -100, 100, 1) : amt), (hslider("m_key_resonance", 0, -100, 100, 1) : amt), (hslider("m_random_resonance", 0, -100, 100, 1) : amt);
own(5) = (hslider("m_velocity_sub", 0, -100, 100, 1) : amt), (hslider("m_key_sub", 0, -100, 100, 1) : amt), (hslider("m_random_sub", 0, -100, 100, 1) : amt);
own(6) = (hslider("m_velocity_noise", 0, -100, 100, 1) : amt), (hslider("m_key_noise", 0, -100, 100, 1) : amt), (hslider("m_random_noise", 0, -100, 100, 1) : amt);
own(7) = (hslider("m_velocity_vibrato", 0, -100, 100, 1) : amt), (hslider("m_key_vibrato", 0, -100, 100, 1) : amt), (hslider("m_random_vibrato", 0, -100, 100, 1) : amt);
TARGETS = 8;

// The instrument-wide sources, summed once per target: bend, pressure and the wheel times their cells.
// The bend's cell on Pitch rests at 2 semitones (100 / 6 % of 12): the bend every instrument starts with.
held(a, b, c) = bend * a + pressure * b + mod * c;
// The LFO's amount: its knob, and what bend, pressure and the wheel add to it ("the wheel brings the LFO in").
lfoDepth = lfoAmount + held(hslider("m_bend_lfo", 0, -100, 100, 1) : amt, hslider("m_pressure_lfo", 0, -100, 100, 1) : amt, hslider("m_wheel_lfo", 0, -100, 100, 1) : amt) : clamp(0, 1);
L = lfoDepth * lfoOn * lfo;
wide(0) = held(hslider("m_bend_pitch", 16.6667, -100, 100, 0.1) : amt12, hslider("m_pressure_pitch", 0, -100, 100, 0.1) : amt12, hslider("m_wheel_pitch", 0, -100, 100, 0.1) : amt12)
          + L * (hslider("m_lfo_pitch", 0, -100, 100, 0.1) : amt12);
wide(1) = held(hslider("m_bend_wave", 0, -100, 100, 1) : amt, hslider("m_pressure_wave", 0, -100, 100, 1) : amt, hslider("m_wheel_wave", 0, -100, 100, 1) : amt)
          + L * (hslider("m_lfo_wave", 0, -100, 100, 1) : amt);
wide(2) = held(hslider("m_bend_cutoff", 0, -100, 100, 1) : amt5, hslider("m_pressure_cutoff", 0, -100, 100, 1) : amt5, hslider("m_wheel_cutoff", 0, -100, 100, 1) : amt5)
          + L * (hslider("m_lfo_cutoff", 0, -100, 100, 1) : amt5);
wide(3) = held(hslider("m_bend_level", 0, -100, 100, 1) : amt, hslider("m_pressure_level", 0, -100, 100, 1) : amt, hslider("m_wheel_level", 0, -100, 100, 1) : amt);
wide(4) = held(hslider("m_bend_resonance", 0, -100, 100, 1) : amt, hslider("m_pressure_resonance", 0, -100, 100, 1) : amt, hslider("m_wheel_resonance", 0, -100, 100, 1) : amt)
          + L * (hslider("m_lfo_resonance", 0, -100, 100, 1) : amt);
wide(5) = held(hslider("m_bend_sub", 0, -100, 100, 1) : amt, hslider("m_pressure_sub", 0, -100, 100, 1) : amt, hslider("m_wheel_sub", 0, -100, 100, 1) : amt)
          + L * (hslider("m_lfo_sub", 0, -100, 100, 1) : amt);
wide(6) = held(hslider("m_bend_noise", 0, -100, 100, 1) : amt, hslider("m_pressure_noise", 0, -100, 100, 1) : amt, hslider("m_wheel_noise", 0, -100, 100, 1) : amt)
          + L * (hslider("m_lfo_noise", 0, -100, 100, 1) : amt);
wide(7) = held(hslider("m_bend_vibrato", 0, -100, 100, 1) : amt, hslider("m_pressure_vibrato", 0, -100, 100, 1) : amt, hslider("m_wheel_vibrato", 50, -100, 100, 1) : amt);

// The instrument's fixed vibrato: a 5.5 Hz sine, a semitone at a Vibrato row's 100 %.
vibrato = syn.lfo(0, 5.5, 1, 1, 0, 0, SLOT);
// The strike's sixteenth on the transport: what makes Random's draw differ per strike and agree
// between room peers.
sixteenth = tm.whole * 4 + floor(tm.frac * 4);
// Random's salt, apart from the vibrato's (SLOT).
RND = 8192;

// ── One note voice ─────────────────────────────────────────────────────────
// The band-limited saw, the sub's square and the per-voice noise are ps_synth.lib's (the Analog
// Synth shares them): `syn.saw`, `syn.subSquare`, `syn.voiceNoise`.
saw = syn.saw;
subSquare = syn.subSquare;
voiceNoise = syn.voiceNoise;

// The ladder's G = tan(x) / (1 + tan(x)) from a table over the normalized frequency (ps_filters.lib
// ladderGOf); b = 1 − G.
solve = \(a, u).(a / (1 + u));

// Self-oscillation begins just under 100 %.
ladderOf(rs, oct) = fi2.ladderCore(G, 1 - G, solve, 1, K) ~ (_, _, _, _) : !, !, !, !, !, !, !, !, _ : *(1 + 0.5 * K)
with {
  K = 4.2 * rs;
  G = fi2.hzAt(oct) : min(fi2.fMax) : fi2.ladderGOf;
};

// What every note voice reads from the instrument, computed once and routed in as wires (a voice
// that named them would expand the LFO once per voice: seconds of compile time each): each target's
// knob with its instrument-wide sum (Pitch, Wave, Cutoff in octaves, Level, Resonance, Sub, Noise,
// Vibrato), then the vibrato's sine and the strike's sixteenth.
shared = wide(0), wave + wide(1), cutoffOct + wide(2), wide(3), resonance + wide(4), sub + wide(5), noise + wide(6), wide(7), vibrato, sixteenth;
SHARED = 10;

voice(i, g, k, v, iPt, iWv, iCt, iLv, iRs, iSb, iNs, iVb, vib, step) =
  (nt.glide(glide, g, k), (trig, 2 * nt.draw(SLOT + RND, k + 128 * step) - 1 : latch)) : \(kg, rnd).(
    // The matrix's per-note part, each target's sum with its instrument-wide part.
    (v / 127, ((kg - 60) / 60 : clamp(-1, 1)), rnd) : \(vl, ks, rn).(par(d, TARGETS, own(d) : \(av, ak, ar).(vl * av + ks * ak + rn * ar)))
    : \(mPt, mWv, mCt, mLv, mRs, mSb, mNs, mVb).(
      // Each target's value reaches the voice as a wire: an expression handed to `body` as an argument
      // would be copied wherever `body` names it (compile time).
      (iPt + mPt + (iVb + mVb) * vib, clamp(0, 1)(iWv + mWv), iCt + mCt, max(0, 1 + iLv + mLv), clamp(0, 1)(iRs + mRs), clamp(0, 1)(iSb + mSb), clamp(0, 1)(iNs + mNs))
      : \(pm, w, cm, lv, rs, sb, ns).(body(kg, pm, w, cm, lv, rs, sb, ns))))
with {
  trig = g > g';

  body(kg, pm, w, cm, lv, rs, sb, ns) = osc : ladderOf(rs, oct) : *(syn.adsr(attack, decay, sustain, release, attackCurve, decayCurve, releaseCurve, g) * gain)
  with {
    // The key from the table: bend, vibrato and every pitch amount are semitones on it, no `pow` per sample.
    hz = kg + pm : clamp(0, 127) : nt.hzf;
    dt = hz / ma.SR;
    // Each note voice's phase starts at its own place (golden-ratio spaced, the same on every peer):
    // a chord struck at once doesn't wrap all its saws on one sample, which would add their peaks.
    p = ((+(dt) : ma.frac) ~ _) + ma.frac(i * 0.6180339887) : ma.frac;
    // The oscillator's morph: saw → square (the second saw fades in), then square → 10 % pulse.
    m = min(1, 2 * w);
    d = 0.5 - 0.8 * max(0, w - 0.5);
    main = (saw(dt, p) - m * saw(dt, ma.frac(p + d))) / (1 + m);
    // The mix law's equal-power divisor: a full sub or noise never piles up into the ladder.
    osc = (main + sb * subSquare(dt, p) + ns * voiceNoise(i)) / sqrt(1 + sq(sb) + sq(ns));

    fEnv = syn.adsr(fAttack, fDecay, fSustain, fRelease, fAttackCurve, fDecayCurve, fReleaseCurve, g);
    oct = cm + envAmount * fEnv : clamp(fi2.O_MIN, fi2.oMax);

    // ≈ 1 ms: short enough to be the steal fade, long enough to never click.
    gain = nt.velocity(velocity, v) * lv : si.smooth(ba.tau2pole(0.001));
  };
};

// n lanes in, one note voice each, summed once; the same fixed headroom per note voice whatever n
// is, so a lone note is as loud at polyphony 1 as at 16, or behind a chord effect.
// The ladder's saturation turns an uneven wave (a narrow pulse) into a small offset: a 5 Hz DC
// blocker on the sum takes it out, once, under the lowest sub.
HEADROOM = 1 / sqrt(8);
// Lane i's gate, key and vel, then the shared signals, into note voice i.
play(n) = (si.bus(3 * n), (shared <: si.bus(SHARED * n))) : route(nIn, nIn, par(i, n, wires(i))) : par(i, n, voice(i))
  :> *(level * HEADROOM) : fi.dcblockerat(5) <: _, _
with {
  W = 3 + SHARED;
  nIn = W * n;
  wires(i) = par(j, 3, (3 * i + j + 1, W * i + j + 1)), par(j, SHARED, (3 * n + SHARED * i + j + 1, W * i + 3 + j + 1));
};

process = nt.entry(N) : play(N);
