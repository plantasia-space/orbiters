// 8-bit Synth: the sound of the Commodore 64's SID chip, then an analog boost after it.
//
// Per note voice: one oscillator with the chip's waves (Triangle, Saw, Pulse, Noise and their
// combinations as 12-bit ANDs), ring and sync against a partner phase at the Interval, the chip
// arpeggio, the noise hit and the pitch drop, the amp envelope, the matrix's per-note cells. Once
// per instrument, as on the chip: one filter after the voices (a 6581 and an 8580 voicing,
// crossfaded), its retriggerable AD envelope, the boost, the LFO and the matrix's wide sums.
//
// Every live switch runs both sides and crossfades (Wave, Sync, Filter mode, Chip). Per sample
// nothing calls a transcendental function: pitch through `nt.hzf` and `psmb.pow2`, the cutoff
// through tables of 2^x and tan, the boost's gain and its compensation through tables filled at init.
declare name "sid";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
syn = library("ps_synth.lib");
tm = library("ps_time.lib");
fi2 = library("ps_filters.lib");
psmb = library("ps_mixbus.lib");

// Polyphony: structural. Standalone it plays the chip's three; composed, the voice gives `play`
// the lanes that reach it.
N = 3;
SLOT = 0;

s5 = si.smooth(ba.tau2pole(0.005));
clamp(lo, hi) = max(lo) : min(hi);
latch = \(t, x).(rwtable(2, 0.0, int(t == 0), x, 0));
LOG2 = 0.6931471805599453;

// ── The engine's controls (never parameters) ───────────────────────────────
bend = hslider("bend[ps_notes:bend]", 0, -48, 48, 0.001) / 2 : clamp(-1, 1) : si.smoo;
mod = hslider("mod[ps_notes:mod]", 0, 0, 1, 0.001) : si.smoo;
pressure = hslider("pressure[ps_notes:pressure]", 0, 0, 1, 0.001) : si.smoo;

// ── Parameters ─────────────────────────────────────────────────────────────
// Enums are option indices, in the manifest's order.
wave       = hslider("wave", 2, 0, 7, 1);
pulseWidth = hslider("pulseWidth", 50, 1, 99, 1) / 100 : si.smoo;
octave     = hslider("octave", 0, -2, 2, 1) : s5;

filterMode = hslider("filterMode", 0, 0, 4, 1);
chip       = hslider("chip", 0, 0, 1, 1);
cutoffOct  = hslider("cutoff", 12000, 30, 12000, 1) : log : /(LOG2) : si.smoo;
resonance  = hslider("resonance", 0, 0, 100, 1) / 100 : si.smoo;
envAmount  = hslider("envAmount", 0, -5, 5, 0.01) : si.smoo;
fAttack    = hslider("fAttack", 2, 1, 5000, 1) / 1000;
fDecay     = hslider("fDecay", 400, 6, 10000, 1) / 1000;
fAttackCurve = hslider("fAttackCurve", 0, -100, 100, 1) / 100;
fDecayCurve  = hslider("fDecayCurve", 0, -100, 100, 1) / 100;

attack    = hslider("attack", 2, 2, 8000, 1) / 1000;
decay     = hslider("decay", 300, 6, 24000, 1) / 1000;
sustain   = hslider("sustain", 100, 0, 100, 0.1) / 100;
release   = hslider("release", 200, 6, 24000, 1) / 1000;
attackCurve  = hslider("attackCurve", 0, -100, 100, 1) / 100;
decayCurve   = hslider("decayCurve", 0, -100, 100, 1) / 100;
releaseCurve = hslider("releaseCurve", 0, -100, 100, 1) / 100;
velocity  = hslider("velocity", 100, 0, 100, 1);
boost     = hslider("boost", 0, 0, 24, 0.1) : si.smoo;
level     = hslider("level", 0, -60, 6, 0.1) : ba.db2linear : si.smoo;

ring      = hslider("ring", 0, 0, 1, 1) : s5;
sync      = hslider("sync", 0, 0, 1, 1) : s5;
interval  = hslider("interval", 12, 0, 48, 0.01) : si.smoo;
fine      = hslider("fine", 0, -50, 50, 1) / 100 : si.smoo;

arp2      = hslider("arp2", 0, 0, 24, 1);
arp3      = hslider("arp3", 0, 0, 24, 1);
arp4      = hslider("arp4", 0, 0, 24, 1);
arpSpeed  = hslider("arpSpeed", 50, 10, 60, 0.1);

noiseHit  = hslider("noiseHit", 0, 0, 60, 0.1) / 1000;
pitchDrop = hslider("pitchDrop", 0, 0, 48, 0.1);
dropTime  = hslider("dropTime", 80, 5, 1000, 1) / 1000;

lfoInput  = hslider("lfoInput", 0, 0, 8, 1);
lfoOn     = hslider("lfoOn", 1, 0, 1, 1) : s5;
lfoAmount = hslider("lfoAmount", 100, 0, 100, 1) / 100 : si.smoo;
lfoDelay  = hslider("lfoDelay", 0, 0, 2000, 1) / 1000;

glide     = hslider("glide", 0, 0, 2000, 1) / 1000;

// ── The LFO, once per instrument: the bank's, at its Depth ─────────────────
lfo = syn.bank(lfoInput) : s5;

// ── The matrix: one amount a cell, as a fraction of its target's full scale ─
// Pitch and Interval: 12 semitones; Cutoff: 5 octaves; Vibrato: 1 semitone; the rest 100 %
// (Width of its 0 … 1, Boost of its 24 dB).
amt   = /(100) : si.smoo;
amt12 = *(0.12) : si.smoo;
amt5  = *(0.05) : si.smoo;

// The per-note cells (Velocity, Key, Random) of Pitch, Width, Interval, Level, Vibrato.
own(0) = (hslider("m_velocity_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_key_pitch", 0, -100, 100, 0.1) : amt12), (hslider("m_random_pitch", 0, -100, 100, 0.1) : amt12);
own(1) = (hslider("m_velocity_width", 0, -100, 100, 1) : amt), (hslider("m_key_width", 0, -100, 100, 1) : amt), (hslider("m_random_width", 0, -100, 100, 1) : amt);
own(2) = (hslider("m_velocity_interval", 0, -100, 100, 0.1) : amt12), (hslider("m_key_interval", 0, -100, 100, 0.1) : amt12), (hslider("m_random_interval", 0, -100, 100, 0.1) : amt12);
own(3) = (hslider("m_velocity_level", 0, -100, 100, 1) : amt), (hslider("m_key_level", 0, -100, 100, 1) : amt), (hslider("m_random_level", 0, -100, 100, 1) : amt);
own(4) = (hslider("m_velocity_vibrato", 0, -100, 100, 1) : amt), (hslider("m_key_vibrato", 0, -100, 100, 1) : amt), (hslider("m_random_vibrato", 0, -100, 100, 1) : amt);
TARGETS = 5;

held(a, b, c) = bend * a + pressure * b + mod * c;
lfoDepth = lfoAmount + held(hslider("m_bend_lfo", 0, -100, 100, 1) : amt, hslider("m_pressure_lfo", 0, -100, 100, 1) : amt, hslider("m_wheel_lfo", 0, -100, 100, 1) : amt) : clamp(0, 1);
L = lfoDepth * lfoOn * lfo;

// The instrument-wide sums. The LFO's share of a per-note row comes apart from the rest: each
// note fades it in over the LFO Delay from its strike.
heldPitch = held(hslider("m_bend_pitch", 16.6667, -100, 100, 0.1) : amt12, hslider("m_pressure_pitch", 0, -100, 100, 0.1) : amt12, hslider("m_wheel_pitch", 0, -100, 100, 0.1) : amt12);
lfoPitch  = L * (hslider("m_lfo_pitch", 0, -100, 100, 0.1) : amt12);
heldWidth = held(hslider("m_bend_width", 0, -100, 100, 1) : amt, hslider("m_pressure_width", 0, -100, 100, 1) : amt, hslider("m_wheel_width", 0, -100, 100, 1) : amt);
lfoWidth  = L * (hslider("m_lfo_width", 0, -100, 100, 1) : amt);
heldIntv  = held(hslider("m_bend_interval", 0, -100, 100, 0.1) : amt12, hslider("m_pressure_interval", 0, -100, 100, 0.1) : amt12, hslider("m_wheel_interval", 0, -100, 100, 0.1) : amt12);
lfoIntv   = L * (hslider("m_lfo_interval", 0, -100, 100, 0.1) : amt12);
wideLevel = held(hslider("m_bend_level", 0, -100, 100, 1) : amt, hslider("m_pressure_level", 0, -100, 100, 1) : amt, hslider("m_wheel_level", 0, -100, 100, 1) : amt);
wideVib   = held(hslider("m_bend_vibrato", 0, -100, 100, 1) : amt, hslider("m_pressure_vibrato", 0, -100, 100, 1) : amt, hslider("m_wheel_vibrato", 50, -100, 100, 1) : amt);
// One filter and one boost for every note: only the instrument-wide sources reach them.
wideCutoff = held(hslider("m_bend_cutoff", 0, -100, 100, 1) : amt5, hslider("m_pressure_cutoff", 0, -100, 100, 1) : amt5, hslider("m_wheel_cutoff", 0, -100, 100, 1) : amt5)
           + L * (hslider("m_lfo_cutoff", 0, -100, 100, 1) : amt5);
wideBoost  = held(hslider("m_bend_boost", 0, -100, 100, 1) : amt, hslider("m_pressure_boost", 0, -100, 100, 1) : amt, hslider("m_wheel_boost", 0, -100, 100, 1) : amt)
           + L * (hslider("m_lfo_boost", 0, -100, 100, 1) : amt);

vibrato = syn.lfo(0, 5.5, 1, 1, 0, 0, SLOT);
sixteenth = tm.whole * 4 + floor(tm.frac * 4);
RND = 8192;

// ── The waves ──────────────────────────────────────────────────────────────
// Each plain wave's gain: the same RMS as the Pulse at 50 % (a ±½ square). The combined waves
// 6 dB under it at 50 % (measured), quieter as on the chip: Saw + Tri, Pulse + Tri, Pulse + Saw, All three.
G_RMS = 0.8660254;
G_ST = 0.575;
G_PT = 0.389;
G_PS = 0.32;
G_A = 0.525;

// The partner's top bit flipping the triangle (ring), as a gain: 1, or −1 in the partner's top half.
flipOf(q) = 1 - 2 * (q >= 0.5);

// The plain waves read naively at phase t (no corrections): the triangle (rung by rf), the saw,
// the pulse (two saws' difference, zero-mean at any width).
naive(wT, wS, wP, rf, pw, t) = wT * G_RMS * (1 - 4 * abs(t - 0.5)) * rf + wS * G_RMS * (2 * t - 1) + wP * (t - ma.frac(t + pw));

// The combined waves from the 12-bit integers (the chip's), −1 … 1, uncentred: the voice blocks their DC.
// The Pulse + Tri combination rings as the triangle does (its bits inverted in the partner's top half).
comb(wST, wPT, wPS, wA, r, fb, pw, t) = wST * G_ST * u(s & tri12) + wPT * G_PT * ((1 - r) * u(mask & tri12) + r * u(mask & triR))
  + wPS * G_PS * u(mask & s) + wA * G_A * u(mask & s & tri12)
with {
  s = int(4096 * t) & 4095;
  tri12 = ((s xor select2(s >= 2048, 0, 4095)) & 2047) << 1;
  triR = tri12 xor (fb * 4094);
  mask = select2(t >= 1 - pw, 0, 4095);
  u(x) = x * (2.0 / 4095) - 1;
};

// The chip's noise, held 16 times a cycle of t (its own pitch), redrawn on every strike; white from
// SR / 16 up. `n` is the voice's noise, running every sample.
noiseHeld(n, on, hz, t) = (\(prev).(select2((16 * hz >= ma.SR) | (c != c') | on, prev, n))) ~ _
with {
  c = int(16 * t);
};

// ── One note voice ─────────────────────────────────────────────────────────
// What every voice reads from the instrument, as wires: the pitch's held and LFO parts, the width's,
// the interval's, the Level and Vibrato sums, the vibrato's sine, the strike's sixteenth, the eight
// wave weights, Ring and Sync.
shared = heldPitch + 12 * octave, lfoPitch, pulseWidth + heldWidth, lfoWidth, interval + fine + heldIntv, lfoIntv,
  wideLevel, wideVib, vibrato, sixteenth, par(k, 8, (wave == k) : s5), ring, sync;
SHARED = 20;

voice(i, g, k, v, iPt, lPt, iWd, lWd, iIv, lIv, iLv, iVb, vib, step, w0, w1, w2, w3, w4, w5, w6, w7, r, y) =
  (nt.glide(glide, g, k), (on, 2 * nt.draw(SLOT + RND, k + 128 * step) - 1 : latch), since) : \(kg, rnd, t).(
    (v / 127, ((kg - 60) / 60 : clamp(-1, 1)), rnd) : \(vl, ks, rn).(par(d, TARGETS, own(d) : \(av, ak, ar).(vl * av + ks * ak + rn * ar)))
    : \(mPt, mWd, mIv, mLv, mVb).(
      // The LFO's per-note share, faded in over the LFO Delay from the strike.
      (select2(lfoDelay > 0, 1, min(1, t * fadeRate)) : \(fade).(
        kg + arpOff + dropBy + iPt + lPt * fade + mPt + (iVb + mVb) * vib : clamp(0, 127),
        iIv + lIv * fade + mIv,
        clamp(0.01, 0.99)(iWd + lWd * fade + mWd)))
      , max(0, 1 + iLv + mLv), t
      : \(key, iv, pw, lv, t).(body(key, iv, pw, lv, t))))
with {
  on = g > g';
  // Seconds since the strike; a legato retarget keeps the gate up and runs on. Clamped at 10 s.
  since = (\(tp).(select2(on, min(tp + 1 / ma.SR, 10), 0))) ~ _;
  fadeRate = 1 / max(lfoDelay, 1e-6);

  // The chip arpeggio: a step phase 0 … 4 at Speed steps a second, from the strike; integrated, so a
  // change of Speed keeps its place. Hard steps, as the chip's.
  ap = (\(a).(select2(on, a + arpSpeed / ma.SR : \(b).(b - 4 * (b >= 4)), 0))) ~ _;
  arpOff = ba.selectn(4, int(ap), 0, arp2, arp3, arp4);
  // The drop: from Drop at the strike, ≈ 99 % of the way down in Time.
  dropBy = (\(d).(select2(on, d * dropPole, pitchDrop))) ~ _;
  dropPole = exp(-4.6 / max(1, dropTime * ma.SR));

  body(key, iv, pw, lv, t) = osc * syn.adsr(attack, decay, sustain, release, attackCurve, decayCurve, releaseCurve, g) * gain
  with {
    hzKey = nt.hzf(key) : min(0.45 * ma.SR);
    hzUp = hzKey * psmb.pow2(iv / 12) : min(0.45 * ma.SR);
    dt = hzKey / ma.SR;
    du = hzUp / ma.SR;
    // Every strike starts the oscillator and the partner at 0: every strike, and every peer, the same.
    phasor(d) = (\(q).(select2(on, ma.frac(q + d), 0))) ~ _;
    p = phasor(dt);
    q = phasor(du);
    fb = q >= 0.5;
    rf = 1 - r + r * flipOf(q);
    nz = syn.voiceNoise(i);

    // Free: the oscillator at the key, band-limited where it steps (the kit's polyBLEP).
    plainFree = syn.saw(dt, p), syn.saw(dt, ma.frac(p + pw)) : \(sa, sb).(w0 * G_RMS * (1 - 4 * abs(p - 0.5)) * rf + w1 * G_RMS * sa + w2 * 0.5 * (sa - sb));
    // Synced: at the Interval, restarted on the free phase's wrap at its sub-sample position, with the
    // Analog Synth's reset correction (its own wrap corrections step aside around a reset, the reset's
    // jump rounded over the sample each side, out one sample late).
    // A strike restarts the synced side at 0 instead.
    reset = (p < p') * (1 - on);
    okPre = 1 - (p > 1 - dt);
    dd = min(1, p / max(dt, 1e-9));
    ps = (reset, dd * du, du) : ((\(pp, rs, q0, d).(select2(on, select2(rs, ma.frac(pp + d), ma.frac(q0)), 0))) ~ _);
    plainSync = (ps : \(t).(naive(w0, w1, w2, rf, pw, t)
        - (w1 * G_RMS + w2 * 0.5) * syn.blepG(du, t, okPre, 1 - reset)
        + w2 * 0.5 * syn.blepG(du, ma.frac(t + pw), okPre, 1 - reset))),
      reset * ((ma.frac(ps' + du) : naive(w0, w1, w2, rf, pw)) - (ps : naive(w0, w1, w2, rf, pw))) * 0.5
      : \(raw, c).(raw' + (c * (1 - dd) * (1 - dd))' - c * dd * dd);

    plain = plainFree + y * (plainSync - plainFree);
    combined = (p : comb(w4, w5, w6, w7, r, fb, pw)) * (1 - y) + (ps : comb(w4, w5, w6, w7, r, fb, pw)) * y : fi.dcblockerat(10);
    noiseFree = noiseHeld(nz, on, hzKey, p);
    noise = w3 * G_RMS * (noiseFree * (1 - y) + noiseHeld(nz, on, hzUp, ps) * y);
    wv = plain + combined + noise;

    // The noise hit: noise instead of the wave for its first milliseconds, through a 1 ms one-pole.
    h = (t < noiseHit) : si.smooth(ba.tau2pole(0.001));
    osc = wv + h * (noiseFree * G_RMS - wv);
    gain = nt.velocity(velocity, v) * lv : si.smooth(ba.tau2pole(0.001));
  };
};

// ── Once per instrument ────────────────────────────────────────────────────
// The filter envelope: an AD every strike restarts, from the level it is at, whether the key is held
// or not. Its attack rises at 1 / (Attack · SR) a sample, so from a level f it takes (1 − f) of the
// Attack; then the decay to 0. Both phases step by the current times every sample, so a live change
// of Attack or Decay bends the slope from where it is, never jumps. `s` is the sum of the lanes'
// rising edges.
fEnv(s) = s : (step ~ (_, _, _, _, _)) : !, !, !, !, _
with {
  ia = 1 / max(1, fAttack * ma.SR);
  id = 1 / max(1, fDecay * ma.SR);
  // on: struck at least once; ua, ud: how far along the attack and the decay (0 … 1); f: the level
  // the attack rose from; e: the level.
  step(onp, uap, udp, fp, ep, st) = on, ua, ud, f, e
  with {
    hit = st > 0;
    on = hit | onp;
    f = select2(hit, fp, ep);
    ua = select2(hit, min(1, uap + ia / max(1 - f, 1e-6)), 0);
    ud = select2(hit, select2(uap < 1, min(1, udp + id), 0), 0);
    e = on * select2(ua < 1, 1 - syn.curve(fDecayCurve, ud), f + (1 - f) * syn.curve(fAttackCurve, ua));
  };
};

// The chip's cutoff range, in octaves.
O_LO = log(30) / LOG2;
O_HI = log(12000) / LOG2;
O_220 = log(220) / LOG2;

// The TPT coefficient tan(π·f/SR) of a cutoff in octaves, as `al.gOf` (2^oct, then tan, each from a
// table filled at init, rate-free), its two tables one cell longer: the reads need no integer `min`
// (a call per sample). The cutoff stays inside the chip's range, under every rate's 0.45 · SR.
lerp(n, wave, t) = a + (b - a) * (x - i)
with {
  x = t : clamp(0, n - 1);
  i = int(x);
  a = rdtable(n + 1, wave, i);
  b = rdtable(n + 1, wave, i + 1);
};
T_N = 1024;
X_TOP = 0.45 * ma.PI;
gOf(o) = lerp(T_N, pow(2, float(ba.time) * (fi2.O_MAX - fi2.O_MIN) / (T_N - 1) + fi2.O_MIN), (o - fi2.O_MIN) / (fi2.O_MAX - fi2.O_MIN) * (T_N - 1))
  : \(f).(lerp(T_N, tan(float(ba.time) * X_TOP / (T_N - 1)), f * ((T_N - 1) * ma.PI / X_TOP / ma.SR)));

// One TPT state-variable filter on (g, k, x) → band-pass, low-pass, high-pass; the 6581 clips its
// input and its band state (its filter's distortion).
svf8580 = (\(s1, s2, g, k, x).(fi2.svfStage(g, k, s1, s2, x))) ~ (_, _) : !, !, _, _, _;
svf6581 = (\(s1, s2, g, k, x).(fi2.svfStage(g, k, s1, s2, fi2.softClip(1.5 * x) / 1.5) : fi2.softClip, _, _, _, _)) ~ (_, _) : !, !, _, _, _;

// The modes from the stage's outputs, each a glided weight; Off lets the input through.
modeW(j) = (filterMode == j) : s5;
modes(bp, lp, hp) = modeW(1) * lp + modeW(2) * bp + modeW(3) * hp + modeW(4) * (lp + hp);

filter(x, oct) = modeW(0) * x + (1 - c) * (f6 + 0.01 * (1 - modeW(0)) * x) + c * f8
with {
  c = (chip == 1) : s5;
  // The 8580: the knob's octave as it is, Q 0.5 … 10.
  f8 = (oct : gOf), 2 - 1.9 * resonance, x : svf8580 : modes;
  // The 6581: the knob's travel through a smoothstep onto 220 Hz … 12 kHz (it never closes as far, the
  // middle moves fast), a weaker resonance (Q up to ≈ 3).
  xo = (oct - O_LO) / (O_HI - O_LO);
  f6 = (O_220 + (O_HI - O_220) * xo * xo * (3 - 2 * xo) : gOf), 2 - 1.67 * resonance, x : svf6581 : modes;
};

// ── The analog boost ───────────────────────────────────────────────────────
// Asymmetric (even harmonics), centred and of unit slope at 0: softClip(0.25) = 0.245465, its
// slope there 0.946319.
warm(u) = (fi2.softClip(u + 0.25) - 0.245465) / 0.946319;
// Its gain and level compensation over 0 … 24 dB in quarter decibels, filled at init: the
// compensation holds the calibration signal (a lone note's ±0.251 square, −12 dBFS) at its RMS.
B_CELLS = 97;
CAL = 0.2511886;
gainAt(db) = pow(10, db / 20);
compAt(db) = CAL / max(1e-9, (warm(gainAt(db) * CAL) - warm(0 - gainAt(db) * CAL)) / 2);
boostTable(f, db) = lerp(B_CELLS, f(float(ba.time) / 4), db * 4);

boosted(x) = x + w * (warm(boostTable(gainAt, db) * x) : fi.lowpass(1, 9000) : *(boostTable(compAt, db)) : -(x))
with {
  db = boost + 24 * wideBoost : clamp(0, 24);
  // 0 dB is off: the boosted path fades out over the first decibel.
  w = min(1, db);
};

// ── The instrument ─────────────────────────────────────────────────────────
// A lone note (Pulse 50 %, full velocity, filter off, boost 0) peaks at −12 dBFS at Level 0 dB.
HEADROOM = 1 / sqrt(8);
G_CAL = 0.2511886 / (0.5 * HEADROOM);

instrument(mix, s) = mix * (HEADROOM * G_CAL), (cutoffOct + envAmount * fEnv(s) + wideCutoff : clamp(O_LO, O_HI))
  : filter : boosted : fi.dcblockerat(5) : *(level);

// The lanes' strikes: each lane's rising gate, summed before any audio.
strikes(n) = par(i, n, (_ <: _, _' : >), !, !) :> _;

// Lane i's gate, key and vel, then the shared signals, into note voice i; the voices summed once.
voices(n) = (si.bus(3 * n), (shared <: si.bus(SHARED * n))) : route(nIn, nIn, par(i, n, wires(i))) : par(i, n, voice(i)) :> _
with {
  W = 3 + SHARED;
  nIn = W * n;
  wires(i) = par(j, 3, (3 * i + j + 1, W * i + j + 1)), par(j, SHARED, (3 * n + SHARED * i + j + 1, W * i + 3 + j + 1));
};

play(n) = si.bus(3 * n) <: voices(n), strikes(n) : instrument <: _, _;

process = nt.entry(N) : play(N);
