// FM Synth: four operators A – D in phase modulation (DX-style), the classic eight four-operator
// algorithms as switches that glide, a wave per operator (the TX81Z's sine family), stepped ratios
// with Fine, feedback on D, one Timbre envelope for the modulators, the amp envelope; one LFO for the
// whole instrument, and the modulation matrix (the instruments standard §3.3).
// Spec: ps-fe/planning/audio-modules/instruments/fm/SPEC.md
//
// Modulation flows downward only, D → C → B → A: an algorithm is six routes switched on or off
// (D→C, D→B, D→A, C→B, C→A, B→A) and which operators are heard. A is always heard. All four
// operators run in every algorithm, so every algorithm costs the same.
//
// Polyphony lives in the DSP, as in every notes instrument (ps_notes.lib): N lanes, one note voice
// each. Once per instrument: the LFO, the vibrato, the matrix's instrument-wide sources (bend, pressure,
// the wheel, the LFO) summed per target, the algorithm's switches, the wave weights, the ratios, every
// smoothed knob. Per note voice: the phases, the operators, the envelopes, the guard, the matrix's
// per-note sources (velocity, key, random).
// Per sample nothing calls a transcendental function (in wasm each is a call out to JavaScript).
declare name "fm";
declare author "Plantasia Space";
declare version "2.1.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
syn = library("ps_synth.lib");
tm = library("ps_time.lib");
fm = library("ps_fm.lib");

// Polyphony: structural. Standalone it plays this many; composed, `play` gets the lanes that reach it.
N = 8;
// The module's place in the rack, for its random draws: the composer passes it.
SLOT = 0;

// A 5 ms one-pole: every switch, selector and level lands through it, so nothing clicks.
s5 = si.smooth(ba.tau2pole(0.005));
clamp(lo, hi) = max(lo) : min(hi);
// Hold a value from a strike on: a two-cell table (never `ba.sAndH` over a long expression).
latch = \(t, x).(rwtable(2, 0.0, int(t == 0), x, 0));

// ── The engine's controls (never parameters) ───────────────────────────────
// Pitch bend arrives in semitones over the engine's ±2: the matrix reads it as −1 … 1.
bend = hslider("bend[ps_notes:bend]", 0, -48, 48, 0.001) / 2 : clamp(-1, 1) : si.smoo;
mod = hslider("mod[ps_notes:mod]", 0, 0, 1, 0.001) : si.smoo;
pressure = hslider("pressure[ps_notes:pressure]", 0, 0, 1, 0.001) : si.smoo;

// ── Parameters ─────────────────────────────────────────────────────────────
// Enums are option indices, in the manifest's order.
algorithm = hslider("algorithm", 0, 0, 7, 1);          // algorithms 1 … 8
aWave = hslider("aWave", 0, 0, 3, 1);                  // sine · half · abs · alt
bWave = hslider("bWave", 0, 0, 3, 1);
cWave = hslider("cWave", 0, 0, 3, 1);
dWave = hslider("dWave", 0, 0, 3, 1);
bOn = hslider("bOn", 1, 0, 1, 1);                      // 0 Off · 1 On
cOn = hslider("cOn", 1, 0, 1, 1);
dOn = hslider("dOn", 1, 0, 1, 1);

// A ratio is an index into RATIOS: ×½, then ×1 … ×16 (the manifest's table).
ratioOf(i) = max(0.5, i);
aRatio = hslider("aRatio", 1, 0, 16, 1) : ratioOf;
bRatio = hslider("bRatio", 1, 0, 16, 1) : ratioOf;
cRatio = hslider("cRatio", 2, 0, 16, 1) : ratioOf;
dRatio = hslider("dRatio", 3, 0, 16, 1) : ratioOf;
bFine = hslider("bFine", 0, 0, 100, 1) / 100;
cFine = hslider("cFine", 0, 0, 100, 1) / 100;
dFine = hslider("dFine", 0, 0, 100, 1) / 100;
bLevel = hslider("bLevel", 0, 0, 100, 1) / 100;
cLevel = hslider("cLevel", 0, 0, 100, 1) / 100;
dLevel = hslider("dLevel", 0, 0, 100, 1) / 100;
feedback = hslider("feedback", 0, 0, 100, 1) / 100 : s5;

tAttack  = hslider("tAttack", 1, 1, 5000, 1) / 1000;
tDecay   = hslider("tDecay", 600, 1, 5000, 1) / 1000;
tSustain = hslider("tSustain", 100, 0, 100, 0.1) / 100;
tRelease = hslider("tRelease", 300, 1, 10000, 1) / 1000;
tAttackCurve  = hslider("tAttackCurve", 0, -100, 100, 1) / 100;
tDecayCurve   = hslider("tDecayCurve", 0, -100, 100, 1) / 100;
tReleaseCurve = hslider("tReleaseCurve", 0, -100, 100, 1) / 100;

attack   = hslider("attack", 5, 1, 5000, 1) / 1000;
decay    = hslider("decay", 300, 1, 5000, 1) / 1000;
sustain  = hslider("sustain", 100, 0, 100, 0.1) / 100;
release  = hslider("release", 200, 1, 10000, 1) / 1000;
attackCurve  = hslider("attackCurve", 0, -100, 100, 1) / 100;
decayCurve   = hslider("decayCurve", 0, -100, 100, 1) / 100;
releaseCurve = hslider("releaseCurve", 0, -100, 100, 1) / 100;
velocity = hslider("velocity", 100, 0, 100, 1);
level    = hslider("level", 0, -60, 6, 0.1) : ba.db2linear : si.smoo;

// The LFO is one of the Orbiter's nine (ps_synth.lib, the bank): which one, and its connection's on/off.
lfoInput  = hslider("lfoInput", 0, 0, 8, 1);
lfoOn     = hslider("lfoOn", 1, 0, 1, 1) : s5;
lfoAmount = hslider("lfoAmount", 100, 0, 100, 1) / 100 : si.smoo;

glide = hslider("glide", 0, 0, 2000, 1) / 1000;

// ── The LFO, once per instrument: the bank's, at its Depth (a switch of input glides) ─
lfo = syn.bank(lfoInput) : s5;

// ── The matrix: one amount a cell (−100 … 100 %), as a fraction of its target's full scale ──
// Pitch's full scale is 12 semitones, Vibrato's 1 semitone, the rest 100 %. A cell is smoothed once,
// here; the full scale is folded into it.
amt   = /(100) : si.smoo;
amt12 = *(0.12) : si.smoo;

// Each target's cells for the sources a note has of its own: Velocity, Key, Random.
own(0) = (hslider("m_velocity_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_key_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_random_pitch", 0, -100, 100, 0.1) : amt12);
own(1) = (hslider("m_velocity_timbre", 0, -100, 100, 1) : amt), (hslider("m_key_timbre", 0, -100, 100, 1) : amt), (hslider("m_random_timbre", 0, -100, 100, 1) : amt);
own(2) = (hslider("m_velocity_level", 0, -100, 100, 1) : amt), (hslider("m_key_level", 0, -100, 100, 1) : amt), (hslider("m_random_level", 0, -100, 100, 1) : amt);
own(3) = (hslider("m_velocity_feedback", 0, -100, 100, 1) : amt), (hslider("m_key_feedback", 0, -100, 100, 1) : amt), (hslider("m_random_feedback", 0, -100, 100, 1) : amt);
own(4) = (hslider("m_velocity_vibrato", 0, -100, 100, 1) : amt), (hslider("m_key_vibrato", 0, -100, 100, 1) : amt), (hslider("m_random_vibrato", 0, -100, 100, 1) : amt);
TARGETS = 5;

// The instrument-wide sources, summed once per target: bend, pressure and the wheel times their cells.
// The bend's cell on Pitch rests at 2 semitones (100 / 6 % of 12): the bend every instrument starts with.
held(a, b, c) = bend * a + pressure * b + mod * c;
// The LFO's amount: its knob, and what bend, pressure and the wheel add to it ("the wheel brings the LFO in").
lfoDepth = lfoAmount + held(hslider("m_bend_lfo", 0, -100, 100, 1) : amt, hslider("m_pressure_lfo", 0, -100, 100, 1) : amt, hslider("m_wheel_lfo", 0, -100, 100, 1) : amt) : clamp(0, 1);
L = lfoDepth * lfoOn * lfo;
wide(0) = held(hslider("m_bend_pitch", 16.6667, -100, 100, 0.1) : amt12, hslider("m_pressure_pitch", 0, -100, 100, 0.1) : amt12, hslider("m_wheel_pitch", 0, -100, 100, 0.1) : amt12)
          + L * (hslider("m_lfo_pitch", 0, -100, 100, 0.1) : amt12);
wide(1) = held(hslider("m_bend_timbre", 0, -100, 100, 1) : amt, hslider("m_pressure_timbre", 0, -100, 100, 1) : amt, hslider("m_wheel_timbre", 0, -100, 100, 1) : amt)
          + L * (hslider("m_lfo_timbre", 0, -100, 100, 1) : amt);
wide(2) = held(hslider("m_bend_level", 0, -100, 100, 1) : amt, hslider("m_pressure_level", 0, -100, 100, 1) : amt, hslider("m_wheel_level", 0, -100, 100, 1) : amt);
wide(3) = held(hslider("m_bend_feedback", 0, -100, 100, 1) : amt, hslider("m_pressure_feedback", 0, -100, 100, 1) : amt, hslider("m_wheel_feedback", 0, -100, 100, 1) : amt)
          + L * (hslider("m_lfo_feedback", 0, -100, 100, 1) : amt);
wide(4) = held(hslider("m_bend_vibrato", 0, -100, 100, 1) : amt, hslider("m_pressure_vibrato", 0, -100, 100, 1) : amt, hslider("m_wheel_vibrato", 50, -100, 100, 1) : amt);

// The instrument's fixed vibrato: a 5.5 Hz sine, a semitone at a Vibrato row's 100 %.
vibrato = syn.lfo(0, 5.5, 1, 1, 0, 0, SLOT);
// The strike's sixteenth on the transport: what makes Random's draw differ per strike and agree
// between room peers.
sixteenth = tm.whole * 4 + floor(tm.frac * 4);
// Random's salt, apart from the vibrato's (SLOT).
RND = 8192;

// ── The algorithm's switches, once per instrument ─────────────────────────
// Per algorithm 1 … 8: routes D→C, D→B, D→A, C→B, C→A, B→A, and heard B, C, D (A always).
pick(t0, t1, t2, t3, t4, t5, t6, t7) = ba.selectn(8, algorithm, t0, t1, t2, t3, t4, t5, t6, t7);
onDC = pick(1, 0, 0, 1, 1, 1, 1, 0);
onDB = pick(0, 1, 0, 0, 0, 1, 0, 0);
onDA = pick(0, 0, 1, 0, 0, 1, 0, 0);
onCB = pick(1, 1, 1, 0, 0, 0, 0, 0);
onCA = pick(0, 0, 0, 1, 0, 0, 0, 0);
onBA = pick(1, 1, 1, 1, 1, 0, 0, 0);
heardB = pick(0, 0, 0, 0, 0, 1, 1, 1);
heardC = pick(0, 0, 0, 0, 1, 1, 1, 1);
heardD = pick(0, 0, 0, 0, 0, 0, 0, 1);

// The ratios with Fine; A has none.
fA = aRatio;
fB = bRatio * (1 + bFine);
fC = cRatio * (1 + cFine);
fD = dRatio * (1 + dFine);

// Each modulator's highest target, for the guard: from the switches as set (not glided) and the
// targets' ratios. A modulator with no route left modulates nothing, so its cap doesn't matter.
tB = onBA * fA;
tC = max(onCB * fB, onCA * fA);
tD = max(max(onDC * fC, onDB * fB), onDA * fA);

// Each operator's level: Off multiplies it by 0 through the same glide as a Level move. Modulating,
// its index scale is 2 · L² cycles (DX's deepest, ≈ 13 sidebands; squared, so the low half is fine);
// the note voice multiplies it by its Timbre. Heard, L is its loudness against A.
level2(on, lv) = on * lv : s5;
lB = level2(bOn, bLevel);
lC = level2(cOn, cLevel);
lD = level2(dOn, dLevel);
idxScale(l) = 2 * l * l;
hB = (heardB : s5) * lB;
hC = (heardC : s5) * lC;
hD = (heardD : s5) * lD;
// Equal power: algorithm 8 at full Levels is as loud (RMS) as A alone.
norm = 1 / sqrt(1 + hB * hB + hC * hC + hD * hD);

// Feedback on D, in cycles (0.25 ≈ π / 2 rad at 100 %); D off silences it too. The note voice adds
// its own amounts to the knob's, then scales.
betaScale = 0.25 * dOn : s5;

// One operator's wave weights, one-hot, each glided: a changed wave crossfades.
weights(w) = par(i, 4, w == i : s5);

// What every note voice reads from the instrument, computed once and routed in as wires (named
// inside the voice, it would expand once per voice: seconds of compile time each). The matrix's
// targets arrive as their instrument-wide sums: Pitch, Feedback with its knob, then Timbre, Level
// and Vibrato after the wave weights, with the vibrato's sine and the strike's sixteenth.
shared = wide(0),
         idxScale(lB), idxScale(lC), idxScale(lD),
         (onDC : s5), (onDB : s5), (onDA : s5), (onCB : s5), (onCA : s5), (onBA : s5),
         hB, hC, hD, norm,
         fA, fB, fC, fD, 1 / fB, 1 / fC, 1 / fD, tB, tC, tD, feedback + wide(3), betaScale,
         weights(aWave), weights(bWave), weights(cWave), weights(dWave),
         wide(1), wide(2), wide(4), vibrato, sixteenth;
SHARED = 47;

// ── One note voice ─────────────────────────────────────────────────────────
// Below −90 dB the voice is silent: a strike from there restarts every phase at 0.
SILENT = 3.16e-5;

voice(i, g, k, v,
      iPt, mB, mC, mD, rDC, rDB, rDA, rCB, rCA, rBA, hlB, hlC, hlD, nrm,
      rA, rB, rC, rD, iB, iC, iD, tgB, tgC, tgD, iFb, fbScale,
      aS, aH, aA, aL, bS, bH, bA, bL, cS, cH, cA, cL, dS, dH, dA, dL,
      iTm, iLv, iVb, vib, step) =
  (nt.glide(glide, g, k), (trig, 2 * nt.draw(SLOT + RND, k + 128 * step) - 1 : latch)) : \(kg, rnd).(
    // The matrix's per-note part, each target's sum with its instrument-wide part.
    (v / 127, ((kg - 60) / 60 : clamp(-1, 1)), rnd) : \(vl, ks, rn).(par(d, TARGETS, own(d) : \(av, ak, ar).(vl * av + ks * ak + rn * ar)))
    : \(mPt, mTm, mLv, mFb, mVb).(
      // Each value is a wire from here on (composition), so the chain D → C → B → A is computed once.
      // The key from the table: bend, vibrato and every pitch amount are semitones on it, no `pow` per sample.
      (kg + iPt + mPt + (iVb + mVb) * vib : clamp(0, 127) : nt.hzf), amp,
      // The Timbre envelope times the Timbre row: what every modulator's index follows.
      e * max(0, 1 + iTm + mTm), max(0, 1 + iLv + mLv), clamp(0, 1)(iFb + mFb) * fbScale : body))
with {
  trig = g > g';
  amp = g : syn.adsr(attack, decay, sustain, release, attackCurve, decayCurve, releaseCurve);
  e = g : syn.adsr(tAttack, tDecay, tSustain, tRelease, tAttackCurve, tDecayCurve, tReleaseCurve);

  body(f, a, env, lv, fb) = phases, caps, fb : ops : *(nrm * a * gain)
  with {
    reset = trig * (a' < SILENT);
    inc = f / ma.SR;
    phases = fm.phase(inc * rA, reset), fm.phase(inc * rB, reset), fm.phase(inc * rC, reset), fm.phase(inc * rD, reset);
    // 0.45 · SR in multiples of the key: one division a voice.
    top = 0.45 * ma.SR / max(1, f);
    caps = min(mB * env, fm.cap(top, tgB, iB)), min(mC * env, fm.cap(top, tgC, iC)), min(mD * env, fm.cap(top, tgD, iD));
    // ≈ 1 ms: short enough to be the steal fade, long enough to never click.
    gain = nt.velocity(velocity, v) * lv : si.smooth(ba.tau2pole(0.001));
  };
  ops(pa, pb, pc, pd, xb, xc, xd, fb) = pd : fm.feedback(dS, dH, dA, dL, fb) : \(od).(
    pc + rDC * xd * od : fm.wave(cS, cH, cA, cL) : \(oc).(
      pb + rDB * xd * od + rCB * xc * oc : fm.wave(bS, bH, bA, bL) : \(ob).(
        (pa + rDA * xd * od + rCA * xc * oc + rBA * xb * ob : fm.wave(aS, aH, aA, aL)) + hlB * ob + hlC * oc + hlD * od)));
};

// n lanes in, one note voice each, summed once; the same fixed headroom per note voice whatever n
// is, so a lone note is as loud at polyphony 1 as at 16. Half and Abs carry an offset where they are
// heard: a 5 Hz DC blocker on the sum takes it out, once.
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
