// Hybrid Drum Synth: a kit of sixteen pads, each a type (Kick, Snare, Tom …) built from three
// layers: an oscillator (a swept sine, two tones, or the six-square metal), a struck body (a bank of
// eight modes: membrane, wood, bell or jingles) and filtered noise (a click, wires, air bursts …).
// Spec: ps-fe/planning/audio-modules/instruments/hybridDrumSynth/SPEC.md
//
// A kit (instruments standard §3.8): N lanes shared by the pads. The note layer writes the struck
// pad's values into its lane (the controls below with a lane number, tagged `ps_notes:lane`), then
// strikes it with a one-frame gate. Every lane holds every layer; the pad's type is in its values
// (which layers sound, which modes ring), so a type changes live, with no rebuild. An Empty pad
// never reaches a lane.
//
// The values arrive as coefficients (the definition's `kit`, in JavaScript, at the context's
// sample rate): nothing here computes a transcendental function. What moves while a pad rings (a
// knob, an axis, a type change) glides over ≈ 5 ms and jumps on a strike (ps_drums.lib `glide`).
declare name "hybridDrumSynth";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
dr = library("ps_drums.lib");
fi2 = library("ps_filters.lib");

// Voices: structural (a rebuild, never axis-mappable). Standalone it plays this many; composed, the
// voice gives `play` the lanes that reach it.
N = 8;

// ── The kit's own controls (parameters) ───────────────────────────────────
velocity = hslider("velocity", 100, 0, 100, 1);
level    = hslider("level", 0, -60, 6, 0.1) : ba.db2linear : si.smoo;
// The kit's high-pass, Hz: its g is worked out once a block (the slider's rate), then smoothed.
hpG      = hslider("highPass", 10, 10, 4000, 1) : \(hz).(tan(ma.PI * min(hz, 0.45 * ma.SR) / ma.SR)) : si.smoo;

// The oscillator's attack: 0.5 ms from wherever it is.
ATTACK = int(0.0005 * ma.SR) + 1;
KA = 0.25;
// The excitation's noise burst: a linear fall over 2 ms.
BURST = 0.002 * ma.SR;
// Below this the oscillator is silent (−80 dB): a strike from there starts its phase at 0.
SILENT = 0.0001;
// Counted up to 20 s, past any ring.
TOP = 20 * 192000;

// ── One lane ───────────────────────────────────────────────────────────────
// Lane i's values, as the note layer writes them (`<name><lane>`). Every one is a ready number: a
// key, a gain, or a coefficient at this sample rate (the definition's `kit`).
oKey(i)     = nentry("oKey%i[ps_notes:lane][hide:1]", 0, -1000, 1000, 0);     // the sine's key, tuned
oSweep(i)   = nentry("oSweep%i[ps_notes:lane][hide:1]", 0, 0, 128, 0);       // how far above it the strike starts, st
oSweepK(i)  = nentry("oSweepK%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);        // the sweep's fall a sample
oSine(i)    = nentry("oSine%i[ps_notes:lane][hide:1]", 0, 0, 100, 0);        // the first sine's gain
oTwo(i)     = nentry("oTwo%i[ps_notes:lane][hide:1]", 0, 0, 100, 0);         // the second sine's gain
oRatio(i)   = nentry("oRatio%i[ps_notes:lane][hide:1]", 1, 0, 100, 0);       // the second sine against the first
oMetal(i)   = nentry("oMetal%i[ps_notes:lane][hide:1]", 0, 0, 100, 0);       // the metal's gain
oMetalHz(i) = nentry("oMetalHz%i[ps_notes:lane][hide:1]", 205, 0, 100000, 0); // the metal's lowest square, Hz
oBpG(i)     = nentry("oBpG%i[ps_notes:lane][hide:1]", 0.5, 0, 100, 0);       // its band-pass, g and k
oBpK(i)     = nentry("oBpK%i[ps_notes:lane][hide:1]", 1, 0, 100, 0);
oDecay(i)   = nentry("oDecay%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);         // the oscillator's fall a sample
bExcLo(i)   = nentry("bExcLo%i[ps_notes:lane][hide:1]", 0.8, 0, 1, 0);       // the strike's low-pass pole at velocity 0
bExcHi(i)   = nentry("bExcHi%i[ps_notes:lane][hide:1]", 0.6, 0, 1, 0);       // … and at 127
// The eight modes: input gain g, and c = −2R·cos w, r = R².
gA(i) = nentry("gA%i[ps_notes:lane][hide:1]", 0, -100, 100, 0);
cA(i) = nentry("cA%i[ps_notes:lane][hide:1]", 0, -2, 2, 0);
rA(i) = nentry("rA%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
gB(i) = nentry("gB%i[ps_notes:lane][hide:1]", 0, -100, 100, 0);
cB(i) = nentry("cB%i[ps_notes:lane][hide:1]", 0, -2, 2, 0);
rB(i) = nentry("rB%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
gC(i) = nentry("gC%i[ps_notes:lane][hide:1]", 0, -100, 100, 0);
cC(i) = nentry("cC%i[ps_notes:lane][hide:1]", 0, -2, 2, 0);
rC(i) = nentry("rC%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
gD(i) = nentry("gD%i[ps_notes:lane][hide:1]", 0, -100, 100, 0);
cD(i) = nentry("cD%i[ps_notes:lane][hide:1]", 0, -2, 2, 0);
rD(i) = nentry("rD%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
gE(i) = nentry("gE%i[ps_notes:lane][hide:1]", 0, -100, 100, 0);
cE(i) = nentry("cE%i[ps_notes:lane][hide:1]", 0, -2, 2, 0);
rE(i) = nentry("rE%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
gF(i) = nentry("gF%i[ps_notes:lane][hide:1]", 0, -100, 100, 0);
cF(i) = nentry("cF%i[ps_notes:lane][hide:1]", 0, -2, 2, 0);
rF(i) = nentry("rF%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
gG(i) = nentry("gG%i[ps_notes:lane][hide:1]", 0, -100, 100, 0);
cG(i) = nentry("cG%i[ps_notes:lane][hide:1]", 0, -2, 2, 0);
rG(i) = nentry("rG%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
gH(i) = nentry("gH%i[ps_notes:lane][hide:1]", 0, -100, 100, 0);
cH(i) = nentry("cH%i[ps_notes:lane][hide:1]", 0, -2, 2, 0);
rH(i) = nentry("rH%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);
// The noise: its state-variable stage (g, k) and the band-pass and high-pass it mixes; its envelope.
nG(i)      = nentry("nG%i[ps_notes:lane][hide:1]", 0.5, 0, 100, 0);
nK(i)      = nentry("nK%i[ps_notes:lane][hide:1]", 1.4, 0, 100, 0);
nBp(i)     = nentry("nBp%i[ps_notes:lane][hide:1]", 0, 0, 100, 0);
nHp(i)     = nentry("nHp%i[ps_notes:lane][hide:1]", 0, 0, 100, 0);
nCount(i)  = nentry("nCount%i[ps_notes:lane][hide:1]", 0, 0, 16, 0);        // bursts
nGap(i)    = nentry("nGap%i[ps_notes:lane][hide:1]", 1, 1, 1e6, 0);         // samples between them
nBurstK(i) = nentry("nBurstK%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);        // a burst's fall a sample
nTailAt(i) = nentry("nTailAt%i[ps_notes:lane][hide:1]", 0, 0, 1e6, 0);      // the tail's start, samples
nSwell(i)  = nentry("nSwell%i[ps_notes:lane][hide:1]", 1, 0, 1, 0);         // 1 / its rise, samples
nTailK(i)  = nentry("nTailK%i[ps_notes:lane][hide:1]", 0, 0, 1, 0);         // its fall a sample
nTail(i)   = nentry("nTail%i[ps_notes:lane][hide:1]", 0, 0, 100, 0);        // its level
// The lane's level (the pad's, every layer's at once) and its equal-power pan.
outGain(i) = nentry("out%i[ps_notes:lane][hide:1]", 0, 0, 100, 0);
panL(i)    = nentry("panL%i[ps_notes:lane][hide:1]", 0.7071, 0, 1, 0);
panR(i)    = nentry("panR%i[ps_notes:lane][hide:1]", 0.7071, 0, 1, 0);
// 1 on a strike that brings a pad new to the lane (a steal, a lane a choke freed): its modes start clear.
fresh(i)   = nentry("fresh%i[ps_notes:lane][hide:1]", 0, 0, 1, 1);

voice(i, g, k, v) = (out * gain <: *(panL(i) : glide), *(panR(i) : glide)) : attach(_, k), _
with {
  t = dr.strike(g);
  n = t : dr.since(TOP);
  // The steal's and the choke's fade (vel to 0), 5 ms; a strike takes its level at once (a fade-in
  // would round off the attack). A strike clears the modes when its pad is new to the lane (a stolen
  // ring would sound through it: the fade is only 5 ms old) or the lane had faded out.
  gain = nt.velocity(velocity, v) : si.smooth(ba.tau2pole(0.005) * (1 - t));
  clear = t & ((fresh(i) > 0.5) | (gain' < 0.01));
  glide = dr.glide(t);

  // The oscillator: a sine (or two) swept down in keys from the strike, or the metal.
  sweep = t : dr.fall(oSweepK(i));
  hz = nt.hzf(oKey(i) + oSweep(i) * sweep);
  env = n : dr.ad(ATTACK, KA, oDecay(i));
  reset = t & (env' < SILENT);
  sines = (oSine(i) : glide) * dr.sine(dr.phase(hz / ma.SR, reset)) + (oTwo(i) : glide) * dr.sine(dr.phase(hz * oRatio(i) / ma.SR, reset));
  metal = dr.metal(oMetalHz(i), reset) : (fi2.svfStage(oBpG(i) : glide, oBpK(i) : glide) ~ (_, _)) : !, !, _, !, !;
  osc = (sines + (oMetal(i) : glide) * metal) * env;

  // The body: an impulse and a 2 ms burst of noise, through the strike's low-pass, into the modes.
  noise = dr.laneNoise(i);
  burst = max(0, 1 - n / BURST);
  // The strike's brightness: the pad's low-pass pole, between its poles at velocity 0 and 127 (a
  // velocity a MIDI effect moves stays one multiply-add a sample).
  exc = t + 0.4 * noise * burst : si.smooth(bExcLo(i) + (bExcHi(i) - bExcLo(i)) * v / 127);
  body = dr.bank8(clear, exc,
    gA(i), cA(i) : glide, rA(i) : glide, gB(i), cB(i) : glide, rB(i) : glide,
    gC(i), cC(i) : glide, rC(i) : glide, gD(i), cD(i) : glide, rD(i) : glide,
    gE(i), cE(i) : glide, rE(i) : glide, gF(i), cF(i) : glide, rF(i) : glide,
    gG(i), cG(i) : glide, rG(i) : glide, gH(i), cH(i) : glide, rH(i) : glide);

  // The noise: its filter (band-pass and high-pass mixed) and its envelope.
  filtered = noise : (fi2.svfStage(nG(i) : glide, nK(i) : glide) ~ (_, _)) : !, !, _, !, _ : \(bp, hp).((nBp(i) : glide) * bp + (nHp(i) : glide) * hp);
  hiss = filtered * (n : dr.noiseEnv(nCount(i), nGap(i), nBurstK(i), nTailAt(i), nSwell(i), nTailK(i), nTail(i)));

  out = (osc + body + hiss) * (outGain(i) : glide);
};

// n lanes in, summed in stereo by each pad's pan; the same fixed headroom per lane whatever n is.
// Measured, not assumed (spec §5.6): at 1/√8 kick, snare, open hat and crash struck together peaked at
// +2.8 dBFS; this keeps them under −1 dBFS. A lone pad at its defaults peaks near −10 dBFS.
HEADROOM = 0.225;
// The kit's high-pass on each side: a TPT state-variable stage, k = √2 (Butterworth, flat), 12 dB.
highPass = fi2.svfStage(hpG, sqrt(2)) ~ (_, _) : !, !, !, !, _;
play(n) = par(i, n, voice(i)) :> par(s, 2, *(level * HEADROOM) : fi.dcblockerat(5) : highPass);

process = nt.entry(N) : play(N);
