// Analog Synth: two complete paths in one voice. Osc 1 (with its sub), Osc 2
// (Free · Sync · Ring · AM) and noise feed two state-variable filters (LP · BP · HP · Notch · Vowel,
// 12 or 24 dB, in series or in parallel), each into its own amp with a pan; four looping envelopes,
// two LFOs, the modulation matrix (the instruments standard §3.3), drift, and unison as stacked
// oscillator sets.
// Spec: ps-fe/planning/audio-modules/instruments/analog/SPEC.md
//
// Polyphony lives in the DSP, as in every notes instrument (ps_notes.lib): N lanes, one note voice
// each; mono and legato are the allocator's. Unison is structural too: U oscillator sets per note
// voice, a constant of the program like N, so Off costs nothing; so are the choices made only in
// the editor (Osc 2's mode, the loops, the filter types): only the chosen one is built. The waves
// stay live (a release's recipe takes at most eight program constants a module). Once per instrument: both LFOs, the
// vibrato, the matrix's instrument-wide sources (bend, pressure, the wheel, the LFOs) summed per
// target, every one-hot and gain, routed into the voices as wires. Per note voice: the oscillators,
// the noise, the four envelopes, the two filters, the amps, the matrix's per-note sources (velocity,
// key, random).
// Per sample nothing calls a transcendental function (in wasm each is a call out to JavaScript).
declare name "analog";
declare author "Plantasia Space";
declare version "3.2.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
syn = library("ps_synth.lib");
tm = library("ps_time.lib");
fi2 = library("ps_filters.lib");
fm = library("ps_fm.lib");
al = library("ps_analog.lib");

// Polyphony: structural. Standalone it plays this many; composed, `play` gets the lanes that reach it.
// 6 by default (spec §5, Q5): two paths cost about twice a plain synth's voice.
N = 6;
// Unison: oscillator sets per note voice, 1 (Off), 2 or 4. Structural: the composer passes it.
U = 1;
// The choices made only in the editor, built in or out (the composer passes them), each 1 … n in the
// manifest's order: only the chosen option is in the program, the others cost nothing.
MODE2 = 1;    // free · sync · ring · am
LOOP_A1 = 1;  // off · AD-R · ADR-R
LOOP_A2 = 1;
LOOP_F1 = 1;
LOOP_F2 = 1;
TYPE1 = 1;    // lp · bp · hp · notch · formant
TYPE2 = 1;
// The module's place in the rack, for its random draws: the composer passes it.
SLOT = 0;

// A 5 ms one-pole: every switch, selector and level lands through it, so nothing clicks.
s5 = si.smooth(ba.tau2pole(0.005));
clamp(lo, hi) = max(lo) : min(hi);
// A 0 … 100 % slider as a smoothed fraction (a slider's label must be written out: these compose).
pct = /(100) : si.smoo;
// An enum's option i as a gliding weight: the one-hot a change crossfades through.
hot(x, i) = x == i : s5;
// A built-in choice's option i: a constant, so every other option's code folds away.
is(x, i) = x == i;
// Hold a value from a strike on: a two-cell table (never `ba.sAndH` over a long expression).
latch = \(t, x).(rwtable(2, 0.0, int(t == 0), x, 0));

// ── The engine's controls (never parameters) ───────────────────────────────
// Pitch bend arrives in semitones over the engine's ±2: the matrix reads it as −1 … 1.
bend = hslider("bend[ps_notes:bend]", 0, -48, 48, 0.001) / 2 : clamp(-1, 1) : si.smoo;
mod = hslider("mod[ps_notes:mod]", 0, 0, 1, 0.001) : si.smoo;
pressure = hslider("pressure[ps_notes:pressure]", 0, 0, 1, 0.001) : si.smoo;

// ── Parameters ─────────────────────────────────────────────────────────────
// Enums are option indices, in the manifest's order.
o1On = (hslider("o1On", 1, 0, 1, 1) : s5);
o1Shape = hslider("o1Shape", 1, 0, 2, 1);                // sine · saw · pulse
o1Width = hslider("o1Width", 50, 5, 50, 1) / 100 : si.smoo;
o1Pitch = hslider("o1Octave", 0, -3, 3, 1) * 12 + hslider("o1Semi", 0, -12, 12, 1) + (hslider("o1Detune", 0, -100, 100, 1) / 100 : si.smoo);
o1Level = (hslider("o1Level", 100, 0, 100, 1) : pct);
o1Sub = (hslider("o1Sub", 0, 0, 100, 1) : pct);
o1PitchEnv = hslider("o1PitchEnv", 0, -48, 48, 0.1) : si.smoo;
o1PitchTime = hslider("o1PitchTime", 100, 1, 5000, 1) / 1000;

o2On = (hslider("o2On", 0, 0, 1, 1) : s5);
o2Mode = MODE2 - 1;
o2Shape = hslider("o2Shape", 1, 0, 2, 1);
o2Width = hslider("o2Width", 50, 5, 50, 1) / 100 : si.smoo;
o2Pitch = hslider("o2Octave", 0, -3, 3, 1) * 12 + hslider("o2Semi", 0, -12, 12, 1) + (hslider("o2Detune", 0, -100, 100, 1) / 100 : si.smoo);
o2Level = (hslider("o2Level", 100, 0, 100, 1) : pct);
// Sync: how far above its own pitch Osc 2's phase runs, in octaves, as a ratio (block-rate pow, then smoothed).
o2SyncRatio = pow(2, hslider("o2Sync", 0, 0, 4, 0.01)) : si.smoo;
o2PitchEnv = hslider("o2PitchEnv", 0, -48, 48, 0.1) : si.smoo;
o2PitchTime = hslider("o2PitchTime", 100, 1, 5000, 1) / 1000;

noiseOn = (hslider("noiseOn", 0, 0, 1, 1) : s5);
noiseLevel = (hslider("noiseLevel", 50, 0, 100, 1) : pct);
// Color: a one-pole low-pass from 200 Hz (0 %) to 20 kHz (100 %) on an exp curve; its pole per block.
noisePole = exp(-2 * ma.PI * 200 * pow(100, hslider("noiseColor", 100, 0, 100, 1) / 100) / ma.SR) : si.smoo;

// F1 ↔ F2: equal-power gains, cos / sin at block rate, then smoothed.
balL = /(100) : *(ma.PI / 2) : cos : si.smoo;
balR = /(100) : *(ma.PI / 2) : sin : si.smoo;

// Filters: the cutoff in octaves before smoothing (no `log` per sample).
cutOct = log : /(log(2)) : si.smoo;
f1Type = TYPE1 - 1;
f2Type = TYPE2 - 1;
f1Slope = hslider("f1Slope", 1, 0, 1, 1) : s5;           // 12 · 24
f2Slope = hslider("f2Slope", 1, 0, 1, 1) : s5;
f1Res = (hslider("f1Resonance", 0, 0, 100, 1) : pct);
f2Res = (hslider("f2Resonance", 0, 0, 100, 1) : pct);
f1Vowel = (hslider("f1Vowel", 0, 0, 100, 1) : pct);
f2Vowel = (hslider("f2Vowel", 0, 0, 100, 1) : pct);
f1Drive = (hslider("f1Drive", 0, 0, 100, 1) : pct);
f2Drive = (hslider("f2Drive", 0, 0, 100, 1) : pct);
f1Env = hslider("f1Env", 0, -5, 5, 0.01) : si.smoo;
f2Env = hslider("f2Env", 0, -5, 5, 0.01) : si.smoo;
f1ToF2 = (hslider("f1ToF2", 0, 0, 100, 1) : pct);
f2Follow = (hslider("f2Follow", 0, 0, 1, 1) : s5);
f2Offset = hslider("f2Offset", 0, -5, 5, 0.01) : si.smoo;

// The envelopes as functions of the gate (by composition, `adsrLoopOf`).
f1Envelope = syn.adsrLoopOf(hslider("f1Attack", 2, 1, 5000, 1) / 1000, hslider("f1Decay", 400, 1, 5000, 1) / 1000,
  hslider("f1Sustain", 0, 0, 100, 1) / 100, hslider("f1Release", 300, 1, 10000, 1) / 1000,
  hslider("f1AttackCurve", 0, -100, 100, 1) / 100, hslider("f1DecayCurve", 0, -100, 100, 1) / 100,
  hslider("f1ReleaseCurve", 0, -100, 100, 1) / 100, (LOOP_F1 - 1));
f2Envelope = syn.adsrLoopOf(hslider("f2Attack", 2, 1, 5000, 1) / 1000, hslider("f2Decay", 400, 1, 5000, 1) / 1000,
  hslider("f2Sustain", 0, 0, 100, 1) / 100, hslider("f2Release", 300, 1, 10000, 1) / 1000,
  hslider("f2AttackCurve", 0, -100, 100, 1) / 100, hslider("f2DecayCurve", 0, -100, 100, 1) / 100,
  hslider("f2ReleaseCurve", 0, -100, 100, 1) / 100, (LOOP_F2 - 1));
// Amp 1's envelope is the kit's: attack, decay, sustain, release and their curves.
a1Envelope = syn.adsrLoopOf(hslider("attack", 5, 1, 5000, 1) / 1000, hslider("decay", 300, 1, 5000, 1) / 1000,
  hslider("sustain", 100, 0, 100, 0.1) / 100, hslider("release", 200, 1, 10000, 1) / 1000,
  hslider("attackCurve", 0, -100, 100, 1) / 100, hslider("decayCurve", 0, -100, 100, 1) / 100,
  hslider("releaseCurve", 0, -100, 100, 1) / 100, (LOOP_A1 - 1));
a2Envelope = syn.adsrLoopOf(hslider("a2Attack", 5, 1, 5000, 1) / 1000, hslider("a2Decay", 300, 1, 5000, 1) / 1000,
  hslider("a2Sustain", 100, 0, 100, 0.1) / 100, hslider("a2Release", 200, 1, 10000, 1) / 1000,
  hslider("a2AttackCurve", 0, -100, 100, 1) / 100, hslider("a2DecayCurve", 0, -100, 100, 1) / 100,
  hslider("a2ReleaseCurve", 0, -100, 100, 1) / 100, (LOOP_A2 - 1));

// −60 dB is off: silent, not a thousandth (Serial mutes Amp 1 with it).
off60 = \(db).(select2(db <= -60, ba.db2linear(db), 0));
ampGain = off60 : si.smoo;
// Equal-power pan, centre at 0 dB on each side (× √2): one path at the centre is as loud as a mono synth.
panL = /(100) : +(1) : *(ma.PI / 4) : cos : *(sqrt(2)) : si.smoo;
panR = /(100) : +(1) : *(ma.PI / 4) : sin : *(sqrt(2)) : si.smoo;

// Each LFO is one of the Orbiter's nine (ps_synth.lib, the bank): which one, and its connection's on/off.
lfoInput(1) = hslider("lfo1Input", 0, 0, 8, 1);
lfoInput(2) = hslider("lfo2Input", 1, 0, 8, 1);
lfoOn(1) = hslider("lfo1On", 1, 0, 1, 1) : s5;
lfoOn(2) = hslider("lfo2On", 1, 0, 1, 1) : s5;
lfoAmount(1) = (hslider("lfo1Amount", 100, 0, 100, 1) : pct);
lfoAmount(2) = (hslider("lfo2Amount", 100, 0, 100, 1) : pct);

glide = hslider("glide", 0, 0, 2000, 1) / 1000;
drift = hslider("drift", 0, 0, 50, 1) / 100 : si.smoo;   // semitones
velocity = hslider("velocity", 100, 0, 100, 1);
level = hslider("level", 0, -60, 6, 0.1) : off60 : si.smoo;
// Unison's spread, in cents. Without a stack it moves nothing; `attach` keeps its control in the
// program all the same, so every build binds the same parameters.
uniDetune = hslider("uniDetune", 12, 0, 50, 1);

// ── The LFOs, once per instrument: the bank's, at their Depth (a switch of input glides) ─
lfo(n) = syn.bank(lfoInput(n)) : s5;

// ── The matrix: one amount a cell (−100 … 100 %), as a fraction of its target's full scale ──
// Pitch's full scale is 12 semitones (Pitch moves both oscillators, Pitch 2 Osc 2 on top), a
// cutoff's and a filter envelope's amount 5 octaves, Vibrato's 1 semitone, the rest 100 %. A cell is
// smoothed once, here; the full scale is folded into it.
amt   = /(100) : si.smoo;
amt12 = *(0.12) : si.smoo;
amt5  = *(0.05) : si.smoo;

// Each target's cells for the sources a note has of its own: Velocity, Key, Random. In order: Pitch,
// Pitch 2, Tone 1, Tone 2, Cutoff 1, Cutoff 2, Resonance 1, Resonance 2, Envelope 1, Envelope 2,
// Amp 1, Amp 2, Level, Noise, Vibrato.
own(0) = (hslider("m_velocity_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_key_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_random_pitch", 0, -100, 100, 0.1) : amt12);
own(1) = (hslider("m_velocity_pitch2", 0, -100, 100, 0.1) : amt12), (hslider("m_key_pitch2", 0, -100, 100, 0.1) : amt12), (hslider("m_random_pitch2", 0, -100, 100, 0.1) : amt12);
own(2) = (hslider("m_velocity_tone1", 0, -100, 100, 1) : amt), (hslider("m_key_tone1", 0, -100, 100, 1) : amt), (hslider("m_random_tone1", 0, -100, 100, 1) : amt);
own(3) = (hslider("m_velocity_tone2", 0, -100, 100, 1) : amt), (hslider("m_key_tone2", 0, -100, 100, 1) : amt), (hslider("m_random_tone2", 0, -100, 100, 1) : amt);
own(4) = (hslider("m_velocity_cutoff1", 0, -100, 100, 1) : amt5), (hslider("m_key_cutoff1", 0, -100, 100, 1) : amt5), (hslider("m_random_cutoff1", 0, -100, 100, 1) : amt5);
own(5) = (hslider("m_velocity_cutoff2", 0, -100, 100, 1) : amt5), (hslider("m_key_cutoff2", 0, -100, 100, 1) : amt5), (hslider("m_random_cutoff2", 0, -100, 100, 1) : amt5);
own(6) = (hslider("m_velocity_res1", 0, -100, 100, 1) : amt), (hslider("m_key_res1", 0, -100, 100, 1) : amt), (hslider("m_random_res1", 0, -100, 100, 1) : amt);
own(7) = (hslider("m_velocity_res2", 0, -100, 100, 1) : amt), (hslider("m_key_res2", 0, -100, 100, 1) : amt), (hslider("m_random_res2", 0, -100, 100, 1) : amt);
own(8) = (hslider("m_velocity_env1", 0, -100, 100, 1) : amt5), (hslider("m_key_env1", 0, -100, 100, 1) : amt5), (hslider("m_random_env1", 0, -100, 100, 1) : amt5);
own(9) = (hslider("m_velocity_env2", 0, -100, 100, 1) : amt5), (hslider("m_key_env2", 0, -100, 100, 1) : amt5), (hslider("m_random_env2", 0, -100, 100, 1) : amt5);
own(10) = (hslider("m_velocity_amp1", 0, -100, 100, 1) : amt), (hslider("m_key_amp1", 0, -100, 100, 1) : amt), (hslider("m_random_amp1", 0, -100, 100, 1) : amt);
own(11) = (hslider("m_velocity_amp2", 0, -100, 100, 1) : amt), (hslider("m_key_amp2", 0, -100, 100, 1) : amt), (hslider("m_random_amp2", 0, -100, 100, 1) : amt);
own(12) = (hslider("m_velocity_level", 0, -100, 100, 1) : amt), (hslider("m_key_level", 0, -100, 100, 1) : amt), (hslider("m_random_level", 0, -100, 100, 1) : amt);
own(13) = (hslider("m_velocity_noise", 0, -100, 100, 1) : amt), (hslider("m_key_noise", 0, -100, 100, 1) : amt), (hslider("m_random_noise", 0, -100, 100, 1) : amt);
own(14) = (hslider("m_velocity_vibrato", 0, -100, 100, 1) : amt), (hslider("m_key_vibrato", 0, -100, 100, 1) : amt), (hslider("m_random_vibrato", 0, -100, 100, 1) : amt);
TARGETS = 15;

// The instrument-wide sources, summed once per target: bend, pressure and the wheel times their cells,
// and each LFO times its own. The bend's cell on Pitch rests at 2 semitones (100 / 6 % of 12): the
// bend every instrument starts with.
sent(a, b, c) = bend * a + pressure * b + mod * c;
// An LFO's amount: its knob, and what bend, pressure and the wheel add to it ("the wheel brings the LFO in").
lfoDepth(1) = lfoAmount(1) + sent(hslider("m_bend_lfo1", 0, -100, 100, 1) : amt, hslider("m_pressure_lfo1", 0, -100, 100, 1) : amt, hslider("m_wheel_lfo1", 0, -100, 100, 1) : amt) : clamp(0, 1);
lfoDepth(2) = lfoAmount(2) + sent(hslider("m_bend_lfo2", 0, -100, 100, 1) : amt, hslider("m_pressure_lfo2", 0, -100, 100, 1) : amt, hslider("m_wheel_lfo2", 0, -100, 100, 1) : amt) : clamp(0, 1);
L1 = lfoDepth(1) * lfoOn(1) * lfo(1);
L2 = lfoDepth(2) * lfoOn(2) * lfo(2);
wide(0) = sent(hslider("m_bend_pitch", 16.6667, -100, 100, 0.1) : amt12, hslider("m_pressure_pitch", 0, -100, 100, 0.1) : amt12, hslider("m_wheel_pitch", 0, -100, 100, 0.1) : amt12)
          + L1 * (hslider("m_lfo1_pitch", 0, -100, 100, 0.1) : amt12)
          + L2 * (hslider("m_lfo2_pitch", 0, -100, 100, 0.1) : amt12);
wide(1) = sent(hslider("m_bend_pitch2", 0, -100, 100, 0.1) : amt12, hslider("m_pressure_pitch2", 0, -100, 100, 0.1) : amt12, hslider("m_wheel_pitch2", 0, -100, 100, 0.1) : amt12)
          + L1 * (hslider("m_lfo1_pitch2", 0, -100, 100, 0.1) : amt12)
          + L2 * (hslider("m_lfo2_pitch2", 0, -100, 100, 0.1) : amt12);
wide(2) = sent(hslider("m_bend_tone1", 0, -100, 100, 1) : amt, hslider("m_pressure_tone1", 0, -100, 100, 1) : amt, hslider("m_wheel_tone1", 0, -100, 100, 1) : amt)
          + L1 * (hslider("m_lfo1_tone1", 0, -100, 100, 1) : amt)
          + L2 * (hslider("m_lfo2_tone1", 0, -100, 100, 1) : amt);
wide(3) = sent(hslider("m_bend_tone2", 0, -100, 100, 1) : amt, hslider("m_pressure_tone2", 0, -100, 100, 1) : amt, hslider("m_wheel_tone2", 0, -100, 100, 1) : amt)
          + L1 * (hslider("m_lfo1_tone2", 0, -100, 100, 1) : amt)
          + L2 * (hslider("m_lfo2_tone2", 0, -100, 100, 1) : amt);
wide(4) = sent(hslider("m_bend_cutoff1", 0, -100, 100, 1) : amt5, hslider("m_pressure_cutoff1", 0, -100, 100, 1) : amt5, hslider("m_wheel_cutoff1", 0, -100, 100, 1) : amt5)
          + L1 * (hslider("m_lfo1_cutoff1", 0, -100, 100, 1) : amt5)
          + L2 * (hslider("m_lfo2_cutoff1", 0, -100, 100, 1) : amt5);
wide(5) = sent(hslider("m_bend_cutoff2", 0, -100, 100, 1) : amt5, hslider("m_pressure_cutoff2", 0, -100, 100, 1) : amt5, hslider("m_wheel_cutoff2", 0, -100, 100, 1) : amt5)
          + L1 * (hslider("m_lfo1_cutoff2", 0, -100, 100, 1) : amt5)
          + L2 * (hslider("m_lfo2_cutoff2", 0, -100, 100, 1) : amt5);
wide(6) = sent(hslider("m_bend_res1", 0, -100, 100, 1) : amt, hslider("m_pressure_res1", 0, -100, 100, 1) : amt, hslider("m_wheel_res1", 0, -100, 100, 1) : amt)
          + L1 * (hslider("m_lfo1_res1", 0, -100, 100, 1) : amt)
          + L2 * (hslider("m_lfo2_res1", 0, -100, 100, 1) : amt);
wide(7) = sent(hslider("m_bend_res2", 0, -100, 100, 1) : amt, hslider("m_pressure_res2", 0, -100, 100, 1) : amt, hslider("m_wheel_res2", 0, -100, 100, 1) : amt)
          + L1 * (hslider("m_lfo1_res2", 0, -100, 100, 1) : amt)
          + L2 * (hslider("m_lfo2_res2", 0, -100, 100, 1) : amt);
wide(8) = sent(hslider("m_bend_env1", 0, -100, 100, 1) : amt5, hslider("m_pressure_env1", 0, -100, 100, 1) : amt5, hslider("m_wheel_env1", 0, -100, 100, 1) : amt5)
          + L1 * (hslider("m_lfo1_env1", 0, -100, 100, 1) : amt5)
          + L2 * (hslider("m_lfo2_env1", 0, -100, 100, 1) : amt5);
wide(9) = sent(hslider("m_bend_env2", 0, -100, 100, 1) : amt5, hslider("m_pressure_env2", 0, -100, 100, 1) : amt5, hslider("m_wheel_env2", 0, -100, 100, 1) : amt5)
          + L1 * (hslider("m_lfo1_env2", 0, -100, 100, 1) : amt5)
          + L2 * (hslider("m_lfo2_env2", 0, -100, 100, 1) : amt5);
wide(10) = sent(hslider("m_bend_amp1", 0, -100, 100, 1) : amt, hslider("m_pressure_amp1", 0, -100, 100, 1) : amt, hslider("m_wheel_amp1", 0, -100, 100, 1) : amt)
          + L1 * (hslider("m_lfo1_amp1", 0, -100, 100, 1) : amt)
          + L2 * (hslider("m_lfo2_amp1", 0, -100, 100, 1) : amt);
wide(11) = sent(hslider("m_bend_amp2", 0, -100, 100, 1) : amt, hslider("m_pressure_amp2", 0, -100, 100, 1) : amt, hslider("m_wheel_amp2", 0, -100, 100, 1) : amt)
          + L1 * (hslider("m_lfo1_amp2", 0, -100, 100, 1) : amt)
          + L2 * (hslider("m_lfo2_amp2", 0, -100, 100, 1) : amt);
wide(12) = sent(hslider("m_bend_level", 0, -100, 100, 1) : amt, hslider("m_pressure_level", 0, -100, 100, 1) : amt, hslider("m_wheel_level", 0, -100, 100, 1) : amt);
wide(13) = sent(hslider("m_bend_noise", 0, -100, 100, 1) : amt, hslider("m_pressure_noise", 0, -100, 100, 1) : amt, hslider("m_wheel_noise", 0, -100, 100, 1) : amt)
          + L1 * (hslider("m_lfo1_noise", 0, -100, 100, 1) : amt)
          + L2 * (hslider("m_lfo2_noise", 0, -100, 100, 1) : amt);
wide(14) = sent(hslider("m_bend_vibrato", 0, -100, 100, 1) : amt, hslider("m_pressure_vibrato", 0, -100, 100, 1) : amt, hslider("m_wheel_vibrato", 50, -100, 100, 1) : amt);

// The instrument's fixed vibrato: a 5.5 Hz sine on both oscillators, a semitone at a Vibrato row's 100 %.
vibrato = syn.lfo(0, 5.5, 1, 1, 0, 0, SLOT);

// ── What every note voice reads, computed once ────────────────────────────
// The sources' levels with their On switches, and the mix law's divisor: it only ever attenuates.
// The oscillators' part over √U: a stack is as loud as one set.
l1 = o1Level * o1On;
l2 = o2Level * o2On;
lN = noiseLevel * noiseOn;
mixNorm = min(1, 1 / sqrt(max(1e-6, l1 * l1 * (1 + o1Sub * o1Sub) + l2 * l2 + lN * lN)));
uNorm = 1 / sqrt(U);

// A filter's shared part: its type's weights, the slope, its resonance, the drive and its
// normalizer, and the vowel's two formants in octaves.
// The vowels' first two formants, F1 / F2 (Hz): A, E, I, O, U.
F1V = (800, 400, 270, 450, 325);
F2V = (1150, 1600, 2300, 800, 700);
vowelOct(table, v) = a + (b - a) * f
with {
  u = v * 4;
  i = min(3, floor(u));
  f = u - i;
  // log2 of the constants, folded at compile time: no `log` per sample.
  octs = table : par(q, 5, \(x).(log(x) / log(2)));
  a = octs : ba.selectn(5, i);
  b = octs : ba.selectn(5, i + 1);
};
filterShared(type, slope, res, drive, vowel) = is(type, 0), is(type, 1), is(type, 2), is(type, 3), fmv, slope,
  res, drive, 1 / fi2.softClip(1 + 3 * drive), vowelOct(F1V, vowel), f2Ratio
with {
  fmv = is(type, 4);
  // F2 over F1, from the 2^x table (no `pow`): the second band-pass sits that far above the first.
  f2Ratio = fi2.hzAt(fi2.O_MIN + vowelOct(F2V, vowel) - vowelOct(F1V, vowel)) / fi2.F_MIN;
};

// Both stages' damping from a note's resonance (its knob and its matrix row), by composition.
//   k12: Butterworth (√2, flat) at rest, Q ≈ 12 at full. At 24 dB both stages take √k12, so both
//   slopes peak alike. In Vowel both stages are band-passes at Q 10.
damping = \(fmv, slope, res).(
  (sqrt(2) - (sqrt(2) - 0.08) * res) <: _, sqrt : \(k12, k24).(
    (1 - fmv) * ((1 - slope) * k12 + slope * k24) + fmv * 0.1, (1 - fmv) * k24 + fmv * 0.1));
// A pulse's width folded (w and 1 − w are the same pulse inverted).
fold = \(x).(max(0.05, 0.5 - abs(0.5 - x)));

// The strike's sixteenth on the transport: what makes a per-strike draw differ per strike and agree
// between peers (the Sampler's round-robin rule).
sixteenth = tm.whole * 4 + floor(tm.frac * 4);

// Each matrix target reaches the voices as its knob with its instrument-wide sum.
shared = o1Pitch + wide(0), o2Pitch + wide(0) + wide(1),
         o1Width + wide(2), o2Width + wide(3),
         hot(o1Shape, 0), hot(o1Shape, 1), hot(o1Shape, 2), hot(o2Shape, 0), hot(o2Shape, 1), hot(o2Shape, 2),
         is(o2Mode, 0) + is(o2Mode, 1), is(o2Mode, 2), is(o2Mode, 3), is(o2Mode, 1),
         1 + is(o2Mode, 1) * (o2SyncRatio - 1), o1Sub,
         l1 * (hslider("o1Balance", 0, 0, 100, 1) : balL) * mixNorm * uNorm, l1 * (hslider("o1Balance", 0, 0, 100, 1) : balR) * mixNorm * uNorm,
         l2 * (hslider("o2Balance", 0, 0, 100, 1) : balL) * mixNorm * uNorm, l2 * (hslider("o2Balance", 0, 0, 100, 1) : balR) * mixNorm * uNorm,
         noiseOn * (hslider("noiseBalance", 0, 0, 100, 1) : balL) * mixNorm, noiseOn * (hslider("noiseBalance", 0, 0, 100, 1) : balR) * mixNorm, noisePole,
         noiseLevel + wide(13),
         (hslider("f1Cutoff", 20000, 20, 20000, 1) : cutOct) + wide(4), (hslider("f2Cutoff", 20000, 20, 20000, 1) : cutOct) + wide(5),
         f2Follow, f2Offset,
         filterShared(f1Type, f1Slope, f1Res + wide(6), f1Drive, f1Vowel),
         filterShared(f2Type, f2Slope, f2Res + wide(7), f2Drive, f2Vowel),
         f1Env + wide(8), f2Env + wide(9),
         (hslider("amp1Level", 0, -60, 6, 0.1) : ampGain) * (hslider("amp1Pan", 0, -100, 100, 1) : panL), (hslider("amp1Level", 0, -60, 6, 0.1) : ampGain) * (hslider("amp1Pan", 0, -100, 100, 1) : panR),
         (hslider("amp2Level", 0, -60, 6, 0.1) : ampGain) * (hslider("amp2Pan", 0, -100, 100, 1) : panL), (hslider("amp2Level", 0, -60, 6, 0.1) : ampGain) * (hslider("amp2Pan", 0, -100, 100, 1) : panR),
         wide(10), wide(11), wide(12), wide(14), vibrato,
         sixteenth;
SHARED = 62;

// ── One filter ─────────────────────────────────────────────────────────────
// Two TPT state-variable stages; the type is a mix of their outputs (LP, BP, HP, notch = LP + HP),
// 12 dB one stage, 24 dB both. Vowel turns the two stages into two parallel band-passes at the
// vowel's formants, moved by the cutoff (open = the natural vowel). Drive is a crossfade to a
// normalised softClip: exactly the input at 0, unit peak at 100 %. Inputs: the octave, the signal.
svf = \(g, k, x).(x : (fi2.svfStage(g, k) ~ (_, _)) : !, !, _, _, _);
filter(tLP, tBP, tHP, tN, fmv, sl, kS1, kS2, d, dn, vA, rB) = \(oct, x).(
  (x + d * (fi2.softClip(x * (1 + 3 * d)) * dn - x)) : \(xd).(
    (oct : stageOct(vA) : al.gOf) : \(g1).((g1, kS1, xd) : svf : \(bp1, lp1, hp1).(
      tLP * lp1 + tBP * bp1 + tHP * hp1 + tN * (lp1 + hp1) : \(y1).(
        (g1 * (1 + fmv * (rB - 1)), kS2, y1 + fmv * xd) : svf : \(bp2, lp2, hp2).(
          sl * (tLP * lp2 + tBP * bp2 + tHP * hp2 + tN * (lp2 + hp2)) + (1 - sl) * y1 + fmv * (bp1 + 0.5 * bp2)))))))
with {
  // Stage 1's octave: the filter's, or in Vowel its first formant shifted by the cutoff (−3.3 oct
  // at 20 Hz). Stage 2 takes stage 1's coefficient times F2 / F1: one table read per filter, and
  // under the formants' ≤ 2.3 kHz tan is near enough a straight line that the ratio holds.
  stageOct(v) = \(o).((1 - fmv) * o + fmv * (v + (o - fi2.O_MAX) / 3));
};

// ── One note voice ─────────────────────────────────────────────────────────
// Each note voice's phases start at their own places (golden-ratio spaced, the same on every peer):
// a chord struck at once doesn't wrap all its saws on one sample, which would add their peaks.
GOLD = 0.6180339887;
// The drift's salts and Random's, apart from the vibrato's (SLOT).
D1 = 8192;
D2 = 12288;
RND = 16384;

voice(i, g, k, v,
      pm1, pm2, wd1, wd2, s1S, s1W, s1P, s2S, s2W, s2P, mFS, mR, mA, mS, syncF, subAmt,
      g1L, g1R, g2L, g2R, gNL, gNR, nb, nzL, cm1, cm2, fol, f2Off,
      tLP1, tBP1, tHP1, tN1, fm1, sl1, rs1, d1, dn1, vA1, rB1,
      tLP2, tBP2, tHP2, tN2, fm2, sl2, rs2, d2, dn2, vA2, rB2,
      en1, en2, t1L, t1R, t2L, t2R, iA1, iA2, iLv, iVb, vib, step) =
  (nt.glide(glide, g, k), (rise, 2 * nt.draw(SLOT + RND, k + 128 * step) - 1 : latch)) : \(kg, rnd).(
    // The matrix's per-note part, each target's sum; its instrument-wide part is in the wires above.
    (v / 127, ((kg - 60) / 60 : clamp(-1, 1)), rnd) : \(vl, ks, rn).(par(q, TARGETS, own(q) : \(av, ak, ar).(vl * av + ks * ak + rn * ar)))
    : \(mPt, mP2, mT1, mT2, mC1, mC2, mR1, mR2, mE1, mE2, mA1, mA2, mLv, mNs, mVb).(
      // Each target's value reaches the voice as a wire: both oscillators' pitch amount (with the
      // vibrato) and Osc 2's own, the widths, the cutoffs' amounts, each filter's two dampings, the
      // envelopes' amounts in octaves, the amps', the note's level and the noise's.
      (mPt + (iVb + mVb) * vib), mP2, (wd1 + mT1 : fold), (wd2 + mT2 : fold), mC1, mC2,
      ((fm1, sl1, clamp(0, 1)(rs1 + mR1)) : damping), ((fm2, sl2, clamp(0, 1)(rs2 + mR2)) : damping),
      clamp(-5, 5)(en1 + mE1), clamp(-5, 5)(en2 + mE2),
      max(0, 1 + iA1 + mA1), max(0, 1 + iA2 + mA2), max(0, 1 + iLv + mLv), clamp(0, 1)(nzL + mNs)
      : \(dP, dP2, w1, w2, dC1, dC2, kA1, kB1, kA2, kB2, e1, e2, a1, a2, lv, nl).(
        body(kg, dP, dP2, w1, w2, dC1, dC2, kA1, kB1, kA2, kB2, e1, e2, a1, a2, lv, nl))))
with {
  rise = g > g';

  body(kg, dP, dP2, w1, w2, dC1, dC2, kA1, kB1, kA2, kB2, e1, e2, a1, a2, lv, nl) =
    drifted(D1, 1), drifted(D2, 2), pitchEnv(o1PitchTime), pitchEnv(o2PitchTime) : \(dr1, dr2, pe1, pe2).(
      // The key from the table: bend, vibrato and every pitch amount are semitones on it, no `pow` per sample.
      (kg + pm1 + dP + dr1 + o1PitchEnv * pe1 : clamp(0, 127) : nt.hzf),
      (kg + pm2 + dP + dP2 + dr2 + o2PitchEnv * pe2 : clamp(0, 127) : nt.hzf)
      <: par(j, U, oscSet(j)) :> \(a, b).(
        noise * nl : \(nz).(
          (g : f1Envelope), (g : f2Envelope) : \(fe1, fe2).(
            (cm1 + dC1 + e1 * fe1 : clamp(fi2.O_MIN, fi2.oMax)),
            (cm2 + dC2 + e2 * fe2) : \(oct1, oct2own).(
              (oct1, g1L * a + g2L * b + gNL * nz) : filter(tLP1, tBP1, tHP1, tN1, fm1, sl1, kA1, kB1, d1, dn1, vA1, rB1) : \(y1).(
                (fol * (oct1 + f2Off) + (1 - fol) * oct2own : clamp(fi2.O_MIN, fi2.oMax)),
                (g1R * a + g2R * b + gNR * nz + f1ToF2 * y1)
                : filter(tLP2, tBP2, tHP2, tN2, fm2, sl2, kA2, kB2, d2, dn2, vA2, rB2) : \(y2).(
                  (y1 * (g : a1Envelope) * gain * a1), (y2 * (g : a2Envelope) * gain * a2) : \(o1, o2).(
                    o1 * t1L + o2 * t2L, o1 * t1R + o2 * t2R))))))))
  with {
    // The pulses' scale 0.5 / (1 − w): unit peak, zero mean.
    pn1 = 0.5 / (1 - w1);
    pn2 = 0.5 / (1 - w2);
    // ≈ 1 ms: short enough to be the steal fade, long enough to never click.
    gain = nt.velocity(velocity, v) * lv : si.smooth(ba.tau2pole(0.001));

    // The pitch envelope: 1 on a strike (not on a legato retarget), falling to 0, ≈ 95 % in its time.
    pitchEnv(time) = rise : ((\(p, r).(select2(r, p * pole, 1))) ~ _)
    with { pole = ba.tau2pole(time / 3); };

    // Drift, per oscillator: an offset drawn on the strike from the room's seed, held for the note,
    // plus a slow per-voice wander (a timbre, like noise: not the same on every peer).
    drifted(salt, n) = drift * (0.5 * held(2 * nt.draw(SLOT + salt, k + 128 * step) - 1) + 0.5 * wander(n));
    held(x) = (rise, x) : \(w, x).(rwtable(2, 0.0, int(w == 0), x, 0));
    WANDER_POLE = exp(-2 * ma.PI * 0.5 / ma.SR);
    // Unit spread: white noise (σ² = 1/3) through the one-pole keeps (1 − p) / (1 + p) of its variance.
    wander(n) = syn.voiceNoise(3 * i + n) : *(1 - WANDER_POLE) : + ~ *(WANDER_POLE)
      : *(sqrt(3 * (1 + WANDER_POLE) / (1 - WANDER_POLE)));

    // The noise, its own sequence per note voice, through the Color one-pole.
    noise = syn.voiceNoise(3 * i) : *(1 - nb) : + ~ *(nb);

    // One oscillator set: Osc 1 with its sub, and Osc 2 after its mode. Inputs: both Hz. Outputs:
    // Osc 1 + sub, and Osc 2's mode out, one sample late (so the sync reset's correction can reach
    // the sample before it).
    oscSet(j) = \(h1, h2).(
      uni <: (h1 * _ / ma.SR), (h2 * _ / ma.SR * syncF) : \(dt1, dt2).(
        ((+(dt1) : ma.frac) ~ _) + ma.frac(i * GOLD + j * 0.4142135624) : ma.frac : \(p1).(
          osc1(dt1, p1), ((dt1, p1) : al.sub(s1S)), osc2(dt1, p1, dt2) : \(o1, sb, o2).(
            o1', sb', o2 : \(o1d, sbd, o2d).(
              o1d + subAmt * sbd, mFS * o2d + mR * o1d * o2d + mA * o1d * (1 + o2d) * 0.5)))))
    with {
      // The stack's spread: U = 2 at ± Detune / 2, U = 4 at ± Detune / 2 and ± Detune / 6.
      off = select2(U > 1, 0, (j - (U - 1) / 2) / max(1, U - 1));
      uni = pow(2, off * uniDetune / 1200) : si.smoo;
    };

    // Osc 1: its three shapes from one phase, the pulse sharing the saw already read.
    osc1(dt1, p1) = s1S * (p1 : fm.sine) + (syn.saw(dt1, p1), syn.saw(dt1, ma.frac(p1 + w1))
      : \(sa, sb).(s1W * sa + s1P * pn1 * (sa - sb)));

    // Osc 2: one phase, reset by Osc 1's wrap while Sync holds (at the sub-sample position of the
    // wrap), at Sync's ratio above its own pitch. Its own wrap corrections step aside around a reset;
    // the reset's jump (the mixed wave before and after) is rounded over the sample each side of it.
    // Out one sample late: the sample before the reset gets its share once the reset is known.
    osc2(dt1, p1, dt2) = (reset, dd * dt2, dt2) : ((\(p, r, q, d).(select2(r, ma.frac(p + d), ma.frac(q)))) ~ _) : \(p2).(
      (p2 : naive2) - (s2W + s2P * pn2) * al.blepG(dt2, p2, okPre, 1 - reset) + s2P * pn2 * al.blepG(dt2, ma.frac(p2 + w2), okPre, 1 - reset),
      reset * ((ma.frac(p2' + dt2) : naive2) - (p2 : naive2)) * 0.5
      : \(raw, c).(raw' + (c * (1 - dd) * (1 - dd))' - c * dd * dd))
    with {
      syncOn = mS > 0.5;
      reset = syncOn * (p1 < p1');
      // Osc 1 wraps on the next sample: Osc 2's own look-ahead would round a wrap that won't come.
      okPre = 1 - syncOn * (p1 > 1 - dt1);
      // How far past its wrap Osc 1 is, in samples (0 … 1), on a reset; Osc 2 restarts that far in.
      // Clamped: unclamped (it runs far past 1 between wraps) the voice measured 0.4 %/voice dearer.
      dd = min(1, p1 / dt1);
    };
    // Osc 2's mixed wave with no corrections, at phase t.
    naive2 = \(t).(s2S * (t : fm.sine) + s2W * (2 * t - 1) + s2P * pn2 * (2 * t - 2 * ma.frac(t + w2)));
  };
};

// The controls only some built options read (Sync's ratio, Vowel, and under Vowel the slope and the
// resonance, with the matrix's Res rows): `attach` keeps them in every build, unread, so every build
// binds the same parameters. Once per instrument, never per voice.
kept = o2SyncRatio + f1Vowel + f2Vowel + f1Slope + f2Slope + f1Res + f2Res + wide(6) + wide(7) + (own(6), own(7) :> _);

// n lanes in, one note voice each, summed once; the same fixed headroom per note voice whatever n
// is, so a lone note is as loud at polyphony 1 as at 16. A 5 Hz DC blocker on each side of the sum.
HEADROOM = 1 / sqrt(8);
// Lane i's gate, key and vel, then the shared signals, into note voice i.
play(n) = (si.bus(3 * n), (shared <: si.bus(SHARED * n))) : route(nIn, nIn, par(i, n, wires(i))) : par(i, n, voice(i))
  :> *(level * HEADROOM), *(level * HEADROOM) : fi.dcblockerat(5), (fi.dcblockerat(5) : attach(_, uniDetune) : attach(_, kept))
with {
  W = 3 + SHARED;
  nIn = W * n;
  wires(i) = par(j, 3, (3 * i + j + 1, W * i + j + 1)), par(j, SHARED, (3 * n + SHARED * i + j + 1, W * i + 3 + j + 1));
};

process = nt.entry(N) : play(N);
