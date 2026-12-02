// Wavetable Synth: two scanning wavetable oscillators (sixteen built-in tables × 8 frames) with one
// effect each (FM · Sync · Warp · Fold, only the chosen one built), a sine sub, one 12 dB state-variable filter (LP · BP · HP ·
// Notch) with its own envelope, an amp envelope, a mod envelope, two LFOs, the modulation matrix
// (the instruments standard §3.3: nine sources × ten targets, one amount a cell, and the LFOs' own
// amounts) and unison (1 … 4 copies of each oscillator).
// Spec: ps-fe/planning/audio-modules/instruments/wavetable/SPEC.md
//
// Polyphony lives in the DSP, as in every notes instrument (ps_notes.lib): N lanes, one note voice
// each; mono and legato are the allocator's. Unison is structural too: U copies of each oscillator
// per note voice, a constant of the program like N, so 1 costs nothing. Once per instrument: both
// LFOs, the matrix's instrument-wide products (LFOs, wheel, bend, pressure), every one-hot and gain, routed into the
// voices as wires. Per note voice: the oscillators, the sub, the three envelopes, the filter, the
// matrix's per-voice products.
//
// The tables are data, never code: one soundfile, one part a table (src/audio/wavetables), written
// by our worklet layer (`withSamples`, url 'ps.wavetable'). Silent until they land.
// Per sample nothing calls a transcendental function (in wasm each is a call out to JavaScript).
declare name "wavetable";
declare author "Plantasia Space";
declare version "2.2.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
syn = library("ps_synth.lib");
tm = library("ps_time.lib");
fi2 = library("ps_filters.lib");
fm = library("ps_fm.lib");
al = library("ps_analog.lib");
wt = library("ps_wavetable.lib");

// Polyphony: structural. Standalone it plays this many; composed, `play` gets the lanes that reach it.
N = 8;
// Unison: copies of each oscillator per note voice, 1 … 4. Structural: the composer passes it.
U = 1;
// Each oscillator's effect, 1 FM · 2 Sync · 3 Warp · 4 Fold: chosen only in the editor, so built in
// or out (the composer passes it). Only the chosen effect is in the program; the others cost nothing.
FX1 = 1;
FX2 = 1;
// The module's place in the rack, for its random draws: the composer passes it.
SLOT = 0;

// A 5 ms one-pole: every switch, selector and level lands through it, so nothing clicks.
s5 = si.smooth(ba.tau2pole(0.005));
clamp(lo, hi) = max(lo) : min(hi);
// A 0 … 100 % slider as a smoothed fraction (a slider's label must be written out: these compose).
pct = /(100) : si.smoo;
// An enum's option i as a gliding weight: the one-hot a change crossfades through.
hot(x, i) = x == i : s5;
// Hold a value from a strike on: a two-cell table (never `ba.sAndH` over a long expression).
latch = \(t, x).(rwtable(2, 0.0, int(t == 0), x, 0));

// ── The tables ─────────────────────────────────────────────────────────────
// Named `tables`: stdfaust takes `sf`. Its url is how the loader finds it.
tables = soundfile("wavetables[url:{'ps.wavetable'}]", 1);
// One table read: part (the table), cell → the value.
cellOf = \(part, i).((part, i) : tables : !, !, _);
// A wave at frame coordinate P (0 … 7), mip m, phase θ (0 … 1): two frames × two cells, linear both
// ways. Frame 8 repeats 7 and every cycle has a guard cell, so neither k + 1 nor i + 1 needs a `min`.
read = \(part, P, m, th).((1 - u) * (a0 + fx * (a1 - a0)) + u * (b0 + fx * (b1 - b0))
with {
  fk = int(P);
  u = P - fk;
  // Held under 1: `ma.frac` of a tiny negative phase (FM) is 1.0 in float32, a cell past the guard.
  x = min(th, 0.9999999) * wt.mipLength(m);
  ix = int(x);
  fx = x - ix;
  at = wt.cellAt(fk, m) + ix;
  a0 = cellOf(part, at);
  a1 = cellOf(part, at + 1);
  b0 = cellOf(part, at + wt.FRAME);
  b1 = cellOf(part, at + wt.FRAME + 1);
});

// ── The engine's controls (never parameters) ───────────────────────────────
// Pitch bend arrives in semitones over the engine's ±2: the matrix reads it as −1 … 1.
bend = hslider("bend[ps_notes:bend]", 0, -48, 48, 0.001) / 2 : clamp(-1, 1) : si.smoo;
mod = hslider("mod[ps_notes:mod]", 0, 0, 1, 0.001) : si.smoo;
pressure = hslider("pressure[ps_notes:pressure]", 0, 0, 1, 0.001) : si.smoo;

// ── Parameters ─────────────────────────────────────────────────────────────
// Enums are option indices, in the manifest's order. Tables latch at the strike.
osc1On = hslider("osc1On", 1, 0, 1, 1) : s5;
osc2On = hslider("osc2On", 0, 0, 1, 1) : s5;
subOn = hslider("subOn", 0, 0, 1, 1) : s5;
table1 = hslider("table1", 0, 0, 15, 1);
table2 = hslider("table2", 0, 0, 15, 1);
pos1 = hslider("pos1", 0, 0, 100, 0.1) : pct;
pos2 = hslider("pos2", 0, 0, 100, 0.1) : pct;
semi1 = hslider("semi1", 0, -24, 24, 1);
semi2 = hslider("semi2", 0, -24, 24, 1);
pitch1 = semi1 + (hslider("detune1", 0, -50, 50, 1) / 100 : si.smoo);
pitch2 = semi2 + (hslider("detune2", 0, -50, 50, 1) / 100 : si.smoo);
gain1 = hslider("gain1", 100, 0, 100, 1) : pct;
gain2 = hslider("gain2", 100, 0, 100, 1) : pct;
fxAmt1 = hslider("fxAmt1", 0, 0, 100, 1) : pct;
fxAmt2 = hslider("fxAmt2", 0, 0, 100, 1) : pct;
subGain = hslider("subGain", 60, 0, 100, 1) : pct;
subOctave = hslider("subOctave", -1, -2, -1, 1);

filterType = hslider("filterType", 0, 0, 3, 1);           // lp · bp · hp · notch
// The cutoff in octaves before smoothing (no `log` per sample).
cutOct = log : /(log(2)) : si.smoo;
resonance = hslider("resonance", 0, 0, 100, 1) : pct;
envAmount = hslider("envAmount", 0, -5, 5, 0.01) : si.smoo;

// The envelopes as functions of the gate (by composition, `adsrOf`).
ampEnvelope = syn.adsrOf(hslider("attack", 5, 1, 5000, 1) / 1000, hslider("decay", 300, 1, 5000, 1) / 1000,
  hslider("sustain", 100, 0, 100, 0.1) / 100, hslider("release", 200, 1, 10000, 1) / 1000,
  hslider("attackCurve", 0, -100, 100, 1) / 100, hslider("decayCurve", 0, -100, 100, 1) / 100,
  hslider("releaseCurve", 0, -100, 100, 1) / 100);
filterEnvelope = syn.adsrOf(hslider("fAttack", 2, 1, 5000, 1) / 1000, hslider("fDecay", 400, 1, 5000, 1) / 1000,
  hslider("fSustain", 0, 0, 100, 1) / 100, hslider("fRelease", 300, 1, 10000, 1) / 1000,
  hslider("fAttackCurve", 0, -100, 100, 1) / 100, hslider("fDecayCurve", 0, -100, 100, 1) / 100,
  hslider("fReleaseCurve", 0, -100, 100, 1) / 100);
modEnvelope = syn.adsrOf(hslider("mAttack", 1, 1, 5000, 1) / 1000, hslider("mDecay", 800, 1, 5000, 1) / 1000,
  hslider("mSustain", 0, 0, 100, 0.1) / 100, hslider("mRelease", 300, 1, 10000, 1) / 1000,
  hslider("mAttackCurve", 0, -100, 100, 1) / 100, hslider("mDecayCurve", 0, -100, 100, 1) / 100,
  hslider("mReleaseCurve", 0, -100, 100, 1) / 100);
velocity = hslider("velocity", 100, 0, 100, 1);
level = hslider("level", 0, -60, 6, 0.1) : ba.db2linear : si.smoo;

// Each LFO is one of the Orbiter's nine (ps_synth.lib, the bank): which one, and its connection's on/off.
lfoInput(1) = hslider("l1Input", 0, 0, 8, 1);
lfoInput(2) = hslider("l2Input", 1, 0, 8, 1);
lfoOn(1) = hslider("l1On", 1, 0, 1, 1) : s5;
lfoOn(2) = hslider("l2On", 1, 0, 1, 1) : s5;
lfoAmount(1) = hslider("l1Amount", 100, 0, 100, 1) : pct;
lfoAmount(2) = hslider("l2Amount", 100, 0, 100, 1) : pct;

unisonMode = hslider("unisonMode", 0, 0, 1, 1);           // classic · position
unisonAmount = hslider("unisonAmount", 30, 0, 100, 1) : pct;
glide = hslider("glide", 0, 0, 2000, 1) / 1000;

// ── The matrix: one amount a cell (−100 … 100 %), as a fraction of its target's full scale ──
// Rows are the targets (Position 1, Position 2, Pitch, Pitch 2, Effect 1, Effect 2, Gain 2,
// Cutoff, Resonance, Unison). Each row's seven cells: Mod env, LFO 1, LFO 2, Velocity, Key, Mod
// wheel, Random; `more` holds its two others, Pitch bend and Pressure. Pitch's full scale is 12
// semitones, Cutoff's 5 octaves, the rest 100 %.
amt = /(100) : si.smoo;
amt12 = *(0.12) : si.smoo;
amt5 = *(0.05) : si.smoo;
row(0) = (hslider("m_modEnv_pos1", 0, -100, 100, 1) : amt),
         (hslider("m_lfo1_pos1", 0, -100, 100, 1) : amt),
         (hslider("m_lfo2_pos1", 0, -100, 100, 1) : amt),
         (hslider("m_velocity_pos1", 0, -100, 100, 1) : amt),
         (hslider("m_key_pos1", 0, -100, 100, 1) : amt),
         (hslider("m_wheel_pos1", 0, -100, 100, 1) : amt),
         (hslider("m_random_pos1", 0, -100, 100, 1) : amt);
row(1) = (hslider("m_modEnv_pos2", 0, -100, 100, 1) : amt),
         (hslider("m_lfo1_pos2", 0, -100, 100, 1) : amt),
         (hslider("m_lfo2_pos2", 0, -100, 100, 1) : amt),
         (hslider("m_velocity_pos2", 0, -100, 100, 1) : amt),
         (hslider("m_key_pos2", 0, -100, 100, 1) : amt),
         (hslider("m_wheel_pos2", 0, -100, 100, 1) : amt),
         (hslider("m_random_pos2", 0, -100, 100, 1) : amt);
row(2) = (hslider("m_modEnv_pitch", 0, -100, 100, 0.1) : amt12),
         (hslider("m_lfo1_pitch", 0, -100, 100, 0.1) : amt12),
         (hslider("m_lfo2_pitch", 0, -100, 100, 0.1) : amt12),
         (hslider("m_velocity_pitch", 0, -100, 100, 0.1) : amt12),
         (hslider("m_key_pitch", 0, -100, 100, 0.1) : amt12),
         (hslider("m_wheel_pitch", 0, -100, 100, 0.1) : amt12),
         (hslider("m_random_pitch", 0, -100, 100, 0.1) : amt12);
row(3) = (hslider("m_modEnv_pitch2", 0, -100, 100, 0.1) : amt12),
         (hslider("m_lfo1_pitch2", 0, -100, 100, 0.1) : amt12),
         (hslider("m_lfo2_pitch2", 0, -100, 100, 0.1) : amt12),
         (hslider("m_velocity_pitch2", 0, -100, 100, 0.1) : amt12),
         (hslider("m_key_pitch2", 0, -100, 100, 0.1) : amt12),
         (hslider("m_wheel_pitch2", 0, -100, 100, 0.1) : amt12),
         (hslider("m_random_pitch2", 0, -100, 100, 0.1) : amt12);
row(4) = (hslider("m_modEnv_fx1", 0, -100, 100, 1) : amt),
         (hslider("m_lfo1_fx1", 0, -100, 100, 1) : amt),
         (hslider("m_lfo2_fx1", 0, -100, 100, 1) : amt),
         (hslider("m_velocity_fx1", 0, -100, 100, 1) : amt),
         (hslider("m_key_fx1", 0, -100, 100, 1) : amt),
         (hslider("m_wheel_fx1", 0, -100, 100, 1) : amt),
         (hslider("m_random_fx1", 0, -100, 100, 1) : amt);
row(5) = (hslider("m_modEnv_fx2", 0, -100, 100, 1) : amt),
         (hslider("m_lfo1_fx2", 0, -100, 100, 1) : amt),
         (hslider("m_lfo2_fx2", 0, -100, 100, 1) : amt),
         (hslider("m_velocity_fx2", 0, -100, 100, 1) : amt),
         (hslider("m_key_fx2", 0, -100, 100, 1) : amt),
         (hslider("m_wheel_fx2", 0, -100, 100, 1) : amt),
         (hslider("m_random_fx2", 0, -100, 100, 1) : amt);
row(6) = (hslider("m_modEnv_gain2", 0, -100, 100, 1) : amt),
         (hslider("m_lfo1_gain2", 0, -100, 100, 1) : amt),
         (hslider("m_lfo2_gain2", 0, -100, 100, 1) : amt),
         (hslider("m_velocity_gain2", 0, -100, 100, 1) : amt),
         (hslider("m_key_gain2", 0, -100, 100, 1) : amt),
         (hslider("m_wheel_gain2", 0, -100, 100, 1) : amt),
         (hslider("m_random_gain2", 0, -100, 100, 1) : amt);
row(7) = (hslider("m_modEnv_cutoff", 0, -100, 100, 1) : amt5),
         (hslider("m_lfo1_cutoff", 0, -100, 100, 1) : amt5),
         (hslider("m_lfo2_cutoff", 0, -100, 100, 1) : amt5),
         (hslider("m_velocity_cutoff", 0, -100, 100, 1) : amt5),
         (hslider("m_key_cutoff", 0, -100, 100, 1) : amt5),
         (hslider("m_wheel_cutoff", 0, -100, 100, 1) : amt5),
         (hslider("m_random_cutoff", 0, -100, 100, 1) : amt5);
row(8) = (hslider("m_modEnv_resonance", 0, -100, 100, 1) : amt),
         (hslider("m_lfo1_resonance", 0, -100, 100, 1) : amt),
         (hslider("m_lfo2_resonance", 0, -100, 100, 1) : amt),
         (hslider("m_velocity_resonance", 0, -100, 100, 1) : amt),
         (hslider("m_key_resonance", 0, -100, 100, 1) : amt),
         (hslider("m_wheel_resonance", 0, -100, 100, 1) : amt),
         (hslider("m_random_resonance", 0, -100, 100, 1) : amt);
row(9) = (hslider("m_modEnv_unison", 0, -100, 100, 1) : amt),
         (hslider("m_lfo1_unison", 0, -100, 100, 1) : amt),
         (hslider("m_lfo2_unison", 0, -100, 100, 1) : amt),
         (hslider("m_velocity_unison", 0, -100, 100, 1) : amt),
         (hslider("m_key_unison", 0, -100, 100, 1) : amt),
         (hslider("m_wheel_unison", 0, -100, 100, 1) : amt),
         (hslider("m_random_unison", 0, -100, 100, 1) : amt);

// The bend's cell on Pitch rests at 2 semitones (100 / 6 % of 12): the bend every instrument starts with.
more(0) = (hslider("m_bend_pos1", 0, -100, 100, 1) : amt), (hslider("m_pressure_pos1", 0, -100, 100, 1) : amt);
more(1) = (hslider("m_bend_pos2", 0, -100, 100, 1) : amt), (hslider("m_pressure_pos2", 0, -100, 100, 1) : amt);
more(2) = (hslider("m_bend_pitch", 16.6667, -100, 100, 0.1) : amt12), (hslider("m_pressure_pitch", 0, -100, 100, 0.1) : amt12);
more(3) = (hslider("m_bend_pitch2", 0, -100, 100, 0.1) : amt12), (hslider("m_pressure_pitch2", 0, -100, 100, 0.1) : amt12);
more(4) = (hslider("m_bend_fx1", 0, -100, 100, 1) : amt), (hslider("m_pressure_fx1", 0, -100, 100, 1) : amt);
more(5) = (hslider("m_bend_fx2", 0, -100, 100, 1) : amt), (hslider("m_pressure_fx2", 0, -100, 100, 1) : amt);
more(6) = (hslider("m_bend_gain2", 0, -100, 100, 1) : amt), (hslider("m_pressure_gain2", 0, -100, 100, 1) : amt);
more(7) = (hslider("m_bend_cutoff", 0, -100, 100, 1) : amt5), (hslider("m_pressure_cutoff", 0, -100, 100, 1) : amt5);
more(8) = (hslider("m_bend_resonance", 0, -100, 100, 1) : amt), (hslider("m_pressure_resonance", 0, -100, 100, 1) : amt);
more(9) = (hslider("m_bend_unison", 0, -100, 100, 1) : amt), (hslider("m_pressure_unison", 0, -100, 100, 1) : amt);

// ── The LFOs, once per instrument: the bank's, at their Depth (a switch of input glides) ─
lfo(n) = syn.bank(lfoInput(n)) : s5;
// An LFO's amount: its knob, and what bend, pressure and the wheel add to it ("the wheel brings the LFO in").
held(a, b, c) = bend * a + pressure * b + mod * c;
lfoDepth(1) = lfoAmount(1) + held(hslider("m_bend_lfo1", 0, -100, 100, 1) : amt, hslider("m_pressure_lfo1", 0, -100, 100, 1) : amt, hslider("m_wheel_lfo1", 0, -100, 100, 1) : amt) : clamp(0, 1);
lfoDepth(2) = lfoAmount(2) + held(hslider("m_bend_lfo2", 0, -100, 100, 1) : amt, hslider("m_pressure_lfo2", 0, -100, 100, 1) : amt, hslider("m_wheel_lfo2", 0, -100, 100, 1) : amt) : clamp(0, 1);
L1 = lfoDepth(1) * lfoOn(1) * lfo(1);
L2 = lfoDepth(2) * lfoOn(2) * lfo(2);

// ── What every note voice reads, computed once ────────────────────────────
// The matrix's instrument-wide part: LFO 1, LFO 2, the wheel, the bend and the pressure times their
// cells, one sum a target.
wide(d) = (row(d) : \(ae, a1, a2, av, ak, aw, ar).(L1 * a1 + L2 * a2 + mod * aw)) + (more(d) : \(ab, ap).(bend * ab + pressure * ap));
// The strike's sixteenth on the transport: what makes a per-strike draw differ per strike and agree
// between peers (the Sampler's round-robin rule).
sixteenth = tm.whole * 4 + floor(tm.frac * 4);

shared = par(d, 10, wide(d)),
         (hslider("cutoff", 20000, 20, 20000, 1) : cutOct), sixteenth,
         hot(filterType, 0), hot(filterType, 1), hot(filterType, 2), hot(filterType, 3),
         osc1On * gain1 * gain1, osc2On, subOn * subGain * subGain, hot(subOctave, -2),
         hot(unisonMode, 0), hot(unisonMode, 1);
SHARED = 22;

// ── One note voice ─────────────────────────────────────────────────────────
// Below −90 dB the voice is silent: a strike from there restarts every phase at its fixed offset.
SILENT = 3.16e-5;
// Each note voice's phases start at their own places (golden-ratio spaced, the same on every peer):
// a chord struck at once doesn't wrap all its waves on one sample, which would add their peaks.
GOLD = 0.6180339887;
// Random's salt, apart from the module's own draws (SLOT).
RND = 8192;

// A phase in cycles moving `inc` a sample, restarting at `start` on the sample `reset` is 1.
phase(inc, reset, start) = (\(p).(select2(reset, ma.frac(p + inc), start))) ~ _;

voice(i, g, k, v,
      iP1, iP2, iPt, iPt2, iF1, iF2, iG2, iCt, iRs, iUn,
      cutBase, step, kLP, kBP, kHP, kN, g1, on2, gS, wO, wC, wP) =
  (g : ampEnvelope), (g : filterEnvelope), (g : modEnvelope), nt.glide(glide, g, k),
  (trig, 2 * nt.draw(SLOT + RND, k + 128 * step) - 1 : latch) : \(amp, fe, me, kg, rnd).(
    // The matrix's per-voice part, each target's sum with its instrument-wide part.
    (me, v / 127, ((kg - 60) / 60 : clamp(-1, 1)), rnd) : \(e, vl, ks, rn).(
      par(d, 10, row(d) : \(ae, a1, a2, av, ak, aw, ar).(e * ae + vl * av + ks * ak + rn * ar)))
    : \(mP1, mP2, mPt, mPt2, mF1, mF2, mG2, mCt, mRs, mUn).(
      (iP1 + mP1, iP2 + mP2, iPt + mPt, iPt2 + mPt2, iF1 + mF1, iF2 + mF2, iG2 + mG2, iCt + mCt, iRs + mRs, iUn + mUn)
      : \(dP1, dP2, dPt, dPt2, dF1, dF2, dG2, dCt, dRs, dUn).(
        body(amp, fe, kg, dP1, dP2, dPt, dPt2, dF1, dF2, dG2, dCt, dRs, dUn))))
with {
  trig = g > g';
  // ≈ 1 ms: short enough to be the steal fade, long enough to never click.
  gain = nt.velocity(velocity, v) : si.smooth(ba.tau2pole(0.001));

  body(amp, fe, kg, dP1, dP2, dPt, dPt2, dF1, dF2, dG2, dCt, dRs, dUn) =
    pair, sub, clamp(0, 1)(gain2 + dG2) : \(o1, o2, sb, g2).(g1 * o1 + on2 * g2 * g2 * o2 + gS * sb)
    : filter : *(amp * gain)
  with {
    reset = trig * (amp' < SILENT);
    // Unison: copies spread symmetrically, Classic in pitch (±50 ct), Position across the table
    // (±25 %, and ±5 ct); A is Amount with its matrix row.
    A = clamp(0, 1)(unisonAmount + dUn);
    spread = A * (wC * 0.5 + wP * 0.05);
    posSpread = A * wP * 0.25;

    // Per oscillator: its key (semitones), Position, effect amount, latched table and effect, mip.
    key1 = kg + pitch1 + dPt;
    key2 = kg + pitch2 + dPt + dPt2;
    // The mip a key starts on, latched at a strike and at a legato retarget (the key changes while
    // the gate stays up); it moves up for the pitch above the latched key (glide, the matrix, the bend in it).
    mipBase(semi) = (trig | ((k + semi) != (k + semi)'), wt.mipOfKey(k + semi)) : latch;
    mip(semi, keyNow, shiftFx) = min(wt.MIPS - 1, mipBase(semi) + wt.mipUp(keyNow - k - semi) + shiftFx);

    // The pair: osc 2 hears osc 1 one sample late (its FM source), osc 1 hears osc 2 now, so there
    // is no loop. Outputs: osc 1, osc 2, each its copies summed over √U.
    pair = (\(o1late).(
      osc(2, table2, FX2, key2, clamp(0, 1)(pos2 + dP2), clamp(0, 1)(fxAmt2 + dF2), semi2, o1late, key1)
      : \(y20, s2, m2).(
        osc(1, table1, FX1, key1, clamp(0, 1)(pos1 + dP1), clamp(0, 1)(fxAmt1 + dF1), semi1, y20, key2)
        : \(y10, s1, m1).(y10, s1, s2)))) ~ _ : !, _, _;

    // One oscillator: U copies; out its copy 0 (the other's FM source), the copies' sum, its mip.
    // `fx` is a constant: every other effect's weight is 0 and its code folds away.
    osc(o, tab, fx, keyO, pos, a, semi, other, keyOther) = par(j, U, copy(j)) <: (ba.selector(0, U), (si.bus(U) :> /(sqrt(U)))), m
    with {
      part = (trig, tab) : latch : int;
      wFM = fx == 1;
      wSync = fx == 2;
      wWarp = fx == 3;
      wFold = fx == 4;
      r = wt.syncRatio(a);
      b = wt.warpB(a);
      shiftFx = wSync * ceil(3 * a) + wWarp * wt.warpShift(b) + wFold * floor(2 * a + 0.5);
      m = mip(semi, keyO, shiftFx);
      // FM's index, cycles, held under Carson's rule from the other's fundamental (as the FM Synth's
      // guard): its harmonics are already band-limited by their mip, the index spreads them by I · f.
      f0 = keyO : clamp(0, 127) : nt.hzf;
      fOther = keyOther : clamp(0, 127) : nt.hzf;
      cap = max(0, (0.45 * ma.SR - f0) / fOther - 1) * (1 / (2 * ma.PI));
      idx = wFM * min(2 * a * a, cap);
      aFold = wFold * min(1, 4 * a);
      drive = 0.25 * (1 + 3 * a);
      dip = wSync * min(1, 4 * a);

      copy(j) = phase(f / ma.SR, reset, start) : \(ph).(
        wFM * ma.frac(ph + idx * other) + wSync * ma.frac(ph * r) + wWarp * wt.warpPhase(ph, b) + wFold * ph
        : \(th).((part, P, m, th) : read)
        : \(y).(y + aFold * (fm.sine(drive * y) - y))
        : *(1 - dip * (1 - min(1, since(ph) * 0.5))))
      with {
        c = select2(U > 1, 0, (2 * j - (U - 1)) / max(1, U - 1));
        f = keyO + c * spread : clamp(0, 127) : nt.hzf;
        P = clamp(0, 1)(pos + c * posSpread) * 7;
        // Each oscillator and copy its own constant on top of the note voice's.
        start = ma.frac(i * GOLD + o * 0.3 + j * 0.4142135624);
        // Samples since the phase last wrapped (Sync's 2-sample dip), held at 2.
        since(ph) = (\(n).(select2(ph < ph', min(2, n + 1), 0))) ~ _;
      };
    };

    // The sub: a sine at the key (with the matrix's pitch), one or two octaves down, on its own phase
    // counted over four cycles of the key; both octaves run, crossfaded by the Octave glide.
    sub = phase((kg + dPt : clamp(0, 127) : nt.hzf) / (4 * ma.SR), reset, 0)
      : \(q).(fm.sine(2 * q) + wO * (fm.sine(q) - fm.sine(2 * q)));

    // The filter: a TPT state-variable stage, its coefficients from tables, in octaves.
    filter = \(x).((oct : al.gOf), kd, x : svf : \(bp, lp, hp).(kLP * lp + kBP * bp + kHP * hp + kN * (lp + hp)))
    with {
      oct = cutBase + envAmount * fe + dCt;
      r = clamp(0, 1)(resonance + dRs);
      // 1 / Q = 2 · 2^(−5.64 r): Q 0.5 … 25, from the 2^x table.
      kd = 2 * fi2.F_MIN / fi2.hzAt(fi2.O_MIN + 5.64 * r);
      svf = \(gg, kk, xx).(xx : (fi2.svfStage(gg, kk) ~ (_, _)) : !, !, _, _, _);
    };
  };
};

// n lanes in, one note voice each, summed once; the same fixed headroom per note voice whatever n
// is, so a lone note is as loud at polyphony 1 as at 16. A 5 Hz DC blocker on the sum takes out any
// table's or Fold's offset. Mono: L = R.
HEADROOM = 1 / sqrt(8);
// Without copies (U = 1) unison's controls move nothing; `attach` keeps them in the program all the
// same, so every build binds the same parameters.
unisonControls = unisonAmount + unisonMode + (row(9) :> _) + (more(9) :> _);
// Lane i's gate, key and vel, then the shared signals, into note voice i.
play(n) = (si.bus(3 * n), (shared <: si.bus(SHARED * n))) : route(nIn, nIn, par(i, n, wires(i))) : par(i, n, voice(i))
  :> *(level * HEADROOM) : fi.dcblockerat(5) : attach(_, unisonControls) <: _, _
with {
  W = 3 + SHARED;
  nIn = W * n;
  wires(i) = par(j, 3, (3 * i + j + 1, W * i + j + 1)), par(j, SHARED, (3 * n + SHARED * i + j + 1, W * i + 3 + j + 1));
};

process = nt.entry(N) : play(N);
