// Analog Drum Synth: a kit of sixteen pads, each a small subtractive voice. Two morphing oscillators
// (sine → triangle → saw → square), a tone ↔ noise balance with the noise before or after the
// filters, a pitch envelope, a 24 dB ladder low-pass with audio-rate cutoff mod, a 12 dB high-pass,
// drive (the output fed back before the ladder), a one-shot attack–hold–decay amp envelope.
// Spec: ps-fe/planning/audio-modules/instruments/analogDrumSynth/SPEC.md
//
// A kit (instruments standard §3.8): N lanes shared by the pads. The note layer writes the struck
// pad's values into its lane (the controls below with a lane number, tagged `ps_notes:lane`), then
// strikes it with a one-frame gate. The values arrive converted (the definition's `kit`): a key, not
// Hz; octaves; fractions; seconds; gains. The kit row (Tune, Tone …) stays here, one control each,
// folded into every lane in its own domain.
//
// Per sample nothing calls a transcendental function (in wasm each is a call out to JavaScript): the
// pitch and the cutoffs come from tables, the envelopes are recurrences whose factors are computed
// from controls only (once per block), the drive's saturation is a rational curve.
declare name "analogDrumSynth";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
syn = library("ps_synth.lib");
dr = library("ps_drums.lib");
fi2 = library("ps_filters.lib");

// Voices: structural (a rebuild, never axis-mappable). Standalone it plays this many; composed, the
// voice gives `play` the lanes that reach it. 6 by default: a voice costs about 1.3 % of a core, so
// 8 went past a head's budget (measured; Bruna's call, 2026-10-09).
N = 6;

clamp(lo, hi) = max(lo) : min(hi);
// Counted up to 20 s, past any ring (8 s × 4 at the kit's longest Decay is clipped there).
TOP = 20 * 192000;
// Below this the amp envelope is silent (−60 dB, where it drops to 0): a strike from there restarts
// the oscillators at the pad's start phase.
SILENT = 0.001;

// ── The engine's controls (never parameters) ──────────────────────────────
bend = hslider("bend[ps_notes:bend]", 0, -48, 48, 0.001);
// The wheel brightens the kit: up to three octaves on every cutoff.
mod = hslider("mod[ps_notes:mod]", 0, 0, 1, 0.001) : si.smoo;

// ── The kit row: offsets every pad takes ───────────────────────────────────
kTune      = hslider("tune", 0, -24, 24, 0.1);
kTone      = hslider("tone", 0, -4, 4, 0.1);
kResonance = hslider("resonance", 0, -100, 100, 1) / 100;
kAudioMod  = hslider("audioMod", 0, -100, 100, 1) / 100;
kHighPass  = hslider("highPass", 0, -4, 4, 0.1);
kDrive     = hslider("drive", 0, -100, 100, 1) / 100;
// Time factors: never smoothed, so the envelopes' factors stay once per block (a jump in a time
// changes a slope, never a level).
kAttack    = hslider("attackScale", 100, 25, 400, 1) / 100;
kDecay     = hslider("decayScale", 100, 25, 400, 1) / 100;
velocity   = hslider("velocity", 100, 0, 100, 1);
level      = hslider("level", 0, -60, 6, 0.1) : ba.db2linear : si.smoo;

// ── One lane's pad ─────────────────────────────────────────────────────────
// Lane i's values, as the note layer writes them (`<name><lane>`).
tuneKey(i)    = nentry("tuneKey%i[ps_notes:lane][hide:1]", 43, -100, 200, 0);   // Osc 1's key (from the pad's Hz)
shapeA(i)     = nentry("shapeA%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);          // Osc 1's morph, 0 sine … 1 square
shapeB(i)     = nentry("shapeB%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
interval(i)   = nentry("interval%i[ps_notes:lane][hide:1]", 0, -24, 24, 0);     // Osc 2 against Osc 1, st
mix(i)        = nentry("mix%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);             // 0 Osc 1 … 1 Osc 2
gTone(i)      = nentry("gTone%i[ps_notes:lane][hide:1]", 1, 0, 1, 0);           // tone ↔ noise, then the noise pre ↔ post: three gains
gPre(i)       = nentry("gPre%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
gPost(i)      = nentry("gPost%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
pitch(i)      = nentry("pitch%i[ps_notes:lane][hide:1]", 0, -24, 36, 0);        // the pitch envelope's start, st
pitchDecay(i) = nentry("pitchDecay%i[ps_notes:lane][hide:1]", 0.05, 0.001, 2, 0);  // s
cutoffOct(i)  = nentry("cutoffOct%i[ps_notes:lane][hide:1]", 14.29, 4, 15, 0);  // log2 of the cutoff
reso(i)       = nentry("reso%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
audioMod(i)   = nentry("audioMod%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
fEnv(i)       = nentry("fEnv%i[ps_notes:lane][hide:1]", 0, -6, 6, 0);           // oct
fDecay(i)     = nentry("fDecay%i[ps_notes:lane][hide:1]", 0.2, 0.001, 5, 0);    // s
hpOct(i)      = nentry("hpOct%i[ps_notes:lane][hide:1]", 3.32, 3, 15, 0);       // log2 of the high-pass
drive(i)      = nentry("drive%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
attack(i)     = nentry("attack%i[ps_notes:lane][hide:1]", 0.0001, 0, 0.5, 0);   // s
hold(i)       = nentry("hold%i[ps_notes:lane][hide:1]", 0, 0, 0.5, 0);          // s
decay(i)      = nentry("decay%i[ps_notes:lane][hide:1]", 0.3, 0.005, 8, 0);     // s
levelGain(i)  = nentry("levelGain%i[ps_notes:lane][hide:1]", 1, 0, 2, 0);
panL(i)       = nentry("panL%i[ps_notes:lane][hide:1]", 0.7071, 0, 1, 0);
panR(i)       = nentry("panR%i[ps_notes:lane][hide:1]", 0.7071, 0, 1, 0);
phase0(i)     = nentry("phase%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);           // Osc 1's start phase (Osc 2 half a turn on)

// ── The oscillator: one morph, by formula ──────────────────────────────────
// Every shape is computed and weighted (FAUST computes every branch of a select anyway): the
// triangle and the sine from the phase (the sine a polynomial of the triangle), the saw with one
// blep, the square as two saws half a turn apart. w = shape · 3; each shape's weight is a hat.
osc(dt, p, shape) = sine * hat(0) + tri * hat(1) + saw * hat(2) + square * hat(3)
with {
  w = shape * 3;
  hat(j) = max(0, 1 - abs(w - j));
  tri = 1 - 4 * abs(p - 0.5);
  sine = tri * (1.5 - 0.5 * tri * tri);
  saw = syn.saw(dt, p);
  square = (saw - syn.saw(dt, ma.frac(p + 0.5))) * 0.5;
};

// The ladder (the Subtractive Synth's): G from ps_filters.lib's table, the feedback solve divided.
// `on` 0 clears its state: a silent lane's ladder never rings on (at full resonance it would
// oscillate by itself) into the next strike.
solve = \(a, u).(a / (1 + u));
// G arrives as one wire (`:` into a lambda): the cutoff moves with Osc 1 every sample, and a G passed
// as an argument is copied into every place the ladder uses it (compile 18 s → see the notebook).
ladder(oct, k, on) = (oct : fi2.hzAt : min(fi2.fMax) : fi2.ladderGOf), _
  : \(G, x).(x : fi2.ladderCore(G, 1 - G, solve, 1, k) ~ par(j, 4, *(on)) : !, !, !, !, !, !, !, !, _) : *(1 + 0.5 * k);
// The high-pass: a TPT state-variable stage, k = √2 (Butterworth, flat), g from its table. The
// cutoff table starts at 20 Hz: below it (down to the parameter's 10 Hz) it reads an octave up, halved.
HP_MIN = log(10) / log(2);
highPass(oct, on) = fi2.svfStage(g, sqrt(2)) ~ (*(on), *(on)) : !, !, !, !, _
with {
  // Both branches are computed: each reads its table inside the table.
  hz = select2(oct < fi2.O_MIN, fi2.hzAt(max(fi2.O_MIN, oct)), 0.5 * fi2.hzAt(min(fi2.O_MAX, max(fi2.O_MIN, oct + 1))));
  g = hz : min(fi2.fMax) : fi2.svfGOf;
};

// What every lane reads from the kit, computed once and routed in as wires (a voice that named them
// would smooth them once per voice):
//   kt  pitch, st (Tune + bend)       kc  cutoff, oct (Tone + the wheel)
//   kr  resonance  ka  audio mod      kh  high-pass, oct      kd  drive
shared = (kTune + bend : si.smoo), (kTone + 3 * mod : si.smoo), (kResonance : si.smoo), (kAudioMod : si.smoo), (kHighPass : si.smoo), (kDrive : si.smoo);
SHARED = 6;

voice(i, g, k, v, kt, kc, kr, ka, kh, kd) = attach(y * (levelGain(i) : glide), k) <: *(panL(i) : glide), *(panR(i) : glide)
with {
  t = dr.strike(g);
  n = t : dr.since(TOP);
  // Every lane value glides (5 ms) while a pad rings, and jumps on the strike. Gliding only what
  // moves the sound mid-hit (the budget's first fallback) measured no cheaper: not worth the zipper.
  glide = dr.glide(t);
  sr = ma.SR;

  // The envelopes (block-rate factors from the lane's times and the kit's).
  amp = (n, t) : dr.ahd(attack(i) * kAttack * sr, hold(i) * sr, dr.fallOf(decay(i) * kDecay * sr));
  pEnv = (n, t) : dr.ahd(1, 0, dr.fallOf(pitchDecay(i) * kDecay * sr));
  fe = (n, t) : dr.ahd(1, 0, dr.fallOf(fDecay(i) * kDecay * sr));

  // The steal's and the choke's fade (vel to 0), 5 ms; a strike takes its level at once.
  gain = nt.velocity(velocity, v) : si.smooth(ba.tau2pole(0.005) * (1 - t));

  // Pitch: keys, then Hz from the table (never above 0.45 · SR).
  k1 = (tuneKey(i) : glide) + kt + (pitch(i) : glide) * pEnv : clamp(0, 127);
  k2 = k1 + (interval(i) : glide) : clamp(0, 127);
  dt1 = nt.hzf(k1) : min(0.45 * sr) : /(sr);
  dt2 = nt.hzf(k2) : min(0.45 * sr) : /(sr);
  // A strike on a silent lane starts both phases at the pad's own place; on a ringing one they run on.
  reset = t & (amp' < SILENT);
  p1 = dr.phase(dt1, reset) + phase0(i) : ma.frac;
  p2 = dr.phase(dt2, reset) + phase0(i) + 0.5 : ma.frac;
  o1 = osc(dt1, p1, shapeA(i) : glide);
  o2 = osc(dt2, p2, shapeB(i) : glide);
  m = mix(i) : glide;
  tone = (1 - m) * o1 + m * o2;

  // The filters hear the lane, and keep a state, only while it sounds: a strike from silence finds
  // them at rest, so the same hit sounds the same every time and on every peer.
  alive = (amp' > 0) | t;
  noise = dr.laneNoise(i);
  pre = ((gTone(i) : glide) * tone + (gPre(i) : glide) * noise) * alive;
  post = (gPost(i) : glide) * noise;

  // The cutoff, in octaves: the pad's, the kit's and the wheel's, the filter envelope, and Osc 1 at audio rate.
  am = (audioMod(i) : glide) + ka : clamp(0, 1);
  oct = (cutoffOct(i) : glide) + kc + (fEnv(i) : glide) * fe + am * 4 * o1 : clamp(fi2.O_MIN, fi2.oMax);
  lk = 4.2 * ((reso(i) : glide) + kr : clamp(0, 1));
  hpo = (hpOct(i) : glide) + kh : clamp(HP_MIN, fi2.oMax);
  d = (drive(i) : glide) + kd : clamp(0, 1);

  // Drive: the voice's output, after the amp envelope, back before the ladder through a soft clip
  // (loop gain at most 1.1). At 0 the loop multiplies by 0.
  y = (+(pre) : ladder(oct, lk, alive) : highPass(hpo, alive) : +(post) : *(amp * gain)) ~ (fi2.softClip : *(1.1 * d));
};

// n lanes in, summed in stereo by each pad's pan; the same fixed headroom per lane whatever n is.
HEADROOM = 1 / sqrt(8);
// Lane i's gate, key and vel, then the kit's wires, into lane i's voice.
play(n) = (si.bus(3 * n), (shared <: si.bus(SHARED * n))) : route(nIn, nIn, par(i, n, wires(i))) : par(i, n, voice(i))
  :> par(s, 2, *(level * HEADROOM) : fi.dcblockerat(5))
with {
  W = 3 + SHARED;
  nIn = W * n;
  wires(i) = par(j, 3, (3 * i + j + 1, W * i + j + 1)), par(j, SHARED, (3 * n + SHARED * i + j + 1, W * i + 3 + j + 1));
};

process = nt.entry(N) : play(N);
