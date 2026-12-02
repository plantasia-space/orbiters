// The benchmark's reference synth voice: what a subtractive notes instrument costs per note voice,
// before the real one exists. Benchmark only; no module, no manifest, never in a picker.
//
// One note voice: a saw, a square a few cents up, a sub square an octave down and noise, through a
// four-pole ladder low-pass whose cutoff follows its own envelope, the key and the velocity every
// sample; then the amplitude envelope and Velocity. Glide and the mod wheel's vibrato on the key.
// Every per-sample curve goes through a table or a rational curve, as the Multimode Filter does
// (multimodeFilter.dsp): a real voice is written that way, so its number is the one to hold a SPEC to.
declare name "benchSynth";
declare version "1.0.0";
declare author "Plantasia Space";

import("stdfaust.lib");
nt = library("ps_notes.lib");
syn = library("ps_synth.lib");

N = 8;

bend = hslider("bend[ps_notes:bend]", 0, -48, 48, 0.001);
mod = hslider("mod[ps_notes:mod]", 0, 0, 1, 0.001) : si.smoo;

attack   = hslider("attack", 5, 1, 5000, 1) / 1000;
decay    = hslider("decay", 300, 1, 5000, 1) / 1000;
sustain  = hslider("sustain", 70, 0, 100, 0.1) / 100;
release  = hslider("release", 300, 1, 10000, 1) / 1000;
velocity = hslider("velocity", 100, 0, 100, 1);
glide    = hslider("glide", 50, 0, 2000, 1) / 1000;
fAttack  = hslider("fAttack", 2, 1, 5000, 1) / 1000;
fDecay   = hslider("fDecay", 400, 1, 5000, 1) / 1000;
fSustain = hslider("fSustain", 30, 0, 100, 0.1) / 100;
fRelease = hslider("fRelease", 300, 1, 10000, 1) / 1000;
cutoff   = hslider("cutoff", 9, 4.3, 14.3, 0.01);        // octaves above 1 Hz: 20 Hz … 20 kHz
envAmount = hslider("envAmount", 3, -5, 5, 0.01);         // octaves
keyTrack = hslider("keyTrack", 50, 0, 100, 1) / 100;
resonance = hslider("resonance", 60, 0, 100, 1) / 100;
detune   = hslider("detune", 7, 0, 100, 1) / 100;         // semitones
subLevel = hslider("sub", 50, 0, 100, 1) / 100;
noiseLevel = hslider("noise", 5, 0, 100, 1) / 100;
level    = hslider("level", 0, -60, 6, 0.1) : ba.db2linear : si.smoo;

// ── Tables and curves (multimodeFilter.dsp) ─────────────────────────────────
lerpTable(n, wave, t) = a + (b - a) * (t - i)
with {
  i = int(t);
  a = rdtable(n, wave, i);
  b = rdtable(n, wave, min(n - 1, i + 1));
};
LOG2 = log(2);
O_MIN = log(20) / LOG2;
O_MAX = log(20000) / LOG2;
fMax = min(20000, 0.45 * ma.SR);
F_SIZE = 1024;
fWave = pow(2, float(ba.time) * (O_MAX - O_MIN) / (F_SIZE - 1) + O_MIN);
hzAt(o) = lerpTable(F_SIZE, fWave, (max(O_MIN, min(O_MAX, o)) - O_MIN) / (O_MAX - O_MIN) * (F_SIZE - 1));
tanOf = \(w).(w * (945 - 105 * w * w + w * w * w * w) / (945 - 420 * w * w + 15 * w * w * w * w));
gAt(o) = ma.PI * min(fMax, hzAt(o)) / ma.SR : tanOf;
softClip(x) = x * (27 + x * x) / (27 + 9 * x * x) : max(-1) : min(1);

// ── The ladder: four one-pole TPT stages, the loop solved without a delay ──
ladderStage(g, k, s1, s2, s3, s4, x) = 2 * y1 - s1, 2 * y2 - s2, 2 * y3 - s3, 2 * y4 - s4, y4
with {
  G = g / (1 + g);
  b = 1 / (1 + g);
  S = G * G * G * b * s1 + G * G * b * s2 + G * b * s3 + b * s4;
  G4 = G * G * G * G;
  estimate = (G4 * x + S) / (1 + k * G4);
  v = softClip(x - k * estimate);
  y1 = G * v + b * s1;
  y2 = G * y1 + b * s2;
  y3 = G * y2 + b * s3;
  y4 = G * y3 + b * s4;
};
ladder(g, k) = ladderStage(g, k) ~ (_, _, _, _) : !, !, !, !, _ : *(1 + 0.5 * k);

// ── One note voice ─────────────────────────────────────────────────────────
vibrato = syn.lfo(0, 5.5, 1, 1, 0, 0, 0) * mod * 0.5;
bendRatio = pow(2, bend / 12);

voice(g, k, v) = (osc : ladder(gAt(cutoffOct), 4.2 * resonance)) * en.adsr(attack, decay, sustain, release, g) * gain
with {
  key = nt.glide(glide, g, k) + vibrato;
  f = nt.hzf(key) * bendRatio;
  f2 = nt.hzf(key + detune) * bendRatio;
  osc = (os.sawtooth(f) + os.square(f2) + subLevel * os.square(f / 2) + noiseLevel * no.noise) * 0.3;
  fEnv = en.adsr(fAttack, fDecay, fSustain, fRelease, g);
  cutoffOct = cutoff + envAmount * fEnv + keyTrack * (k - 60) / 12 + (v / 127 - 0.5);
  gain = nt.velocity(velocity, v) : si.smooth(ba.tau2pole(0.001));
};

HEADROOM = 1 / sqrt(8);
play(n) = par(i, n, voice) :> *(level * HEADROOM) <: _, _;

process = nt.entry(N) : play(N);
