// Flanger: a stereo flanger. One short line per side, its time swept in octaves by one of the
// Orbiter's nine LFOs (ps_synth.lib, the bank: its rate, Shape and Depth are shared), read the no-jump
// way, fed back into itself (positive: the jet; negative: hollow) at a held
// level. Classic, or Through-zero: the dry 5 ms late and an inverted copy swept through it, so the
// sound cancels at the crossing (tape flanging). A low cut keeps the bass out of it.
// Spec: ps-fe/planning/audio-modules/audio-effects/flanger/SPEC.md
//
// Neutral: Dry/wet 0 % (the default) at Trim 0 dB is the input, bit-exact, in Classic; in
// Through-zero it is the input exactly D0 samples late. Low cut at 20 Hz is crossfaded out. Every
// curve (the level laws) runs per block from the unsmoothed controls; only the
// results are smoothed. Smoothing lives here, never in the host (MDS §4). No transcendental call
// per sample.
declare name "flanger";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psmd = library("ps_moddelay.lib");
syn = library("ps_synth.lib");

// The LFO it reads (0 … 8: LFO 1 X … 3 Z) and its connection's on/off (off: the line stands at Time).
lfoInput = hslider("lfoInput", 0, 0, 8, 1);
lfoOn    = hslider("lfoOn", 1, 0, 1, 1) : psmb.glide;
depth    = psmb.smooth(0.0001, hslider("depth", 50, 0, 100, 0.01) / 100);
phase    = hslider("phase", 90, 0, 180, 0.01) / 360 : psmb.smoo;
mode     = hslider("mode", 0, 0, 1, 1);                   // 0 Classic · 1 Through-zero
timeMs   = hslider("time", 1.2, 0.2, 5, 0.001);
time     = psmb.smooth(0.0001, timeMs);
fbRaw    = hslider("feedback", 50, -95, 95, 0.01) / 100;
fb       = psmb.smooth(0.0001, fbRaw);
lowCutHz = hslider("lowCut", 20, 20, 1000, 1);
mix      = psmb.smooth(0.001, hslider("mix", 0, 0, 100, 0.01) / 100);
// Set by the engine from where the slot sits (1 on a Moon), never by the player: a Moon's return must
// not carry the band under Low cut, the World side already does. That band leaves once the flanger
// is in: at Dry/wet 0 % the unit is a bypass on a Moon too, never a cut. A glided switch, not a ramp:
// the band above the cut is turned in phase around it, so a held blend of the two would notch there.
wetOnly  = psmb.glide(checkbox("wetOnly"));
ret      = wetOnly * psmb.glide(mix > 0);
trim     = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

//---------------------------------- the sweep ---------------------------------------------
// The LFO, read twice: the left at its phase, the right Phase later (both −1 … 1 at its Depth). A
// Play, a seek, a loop wrap, a new rate or another LFO bend the sweep, never jump the read; every
// peer in a room sweeps together. The phase rides along for the screen.
sweeps = syn.glide(lfoInput) : \(ph, cy, inc).(at(ph, cy, inc, 0), at(ph, cy, inc, phase), ph)
with {
  at(ph, cy, inc, o) = syn.glideAt(lfoInput, ph + o, cy, inc) * lfoOn;
};

//---------------------------------- the lines ---------------------------------------------
ms = ma.SR / 1000;
// Through-zero: the dry is this late, so the copy can be early.
// Rounded up, so at 44.1 kHz too the sweep's early end (D0 − 5 ms) stays above the read's 2-sample floor.
D0 = int(ceil(5 * ms)) + 2;
// Classic: the line swept in octaves around Time, ±2 octaves at Depth 100 %. Through-zero: linearly
// around D0, ±Time·Depth.
// The line's read holds each read's slope under a sample a sample (ps_moddelay.lib `slewRead`): a
// square's edge or a deep fast sweep never runs the read backwards.
classicD(s) = time * ms * psmb.pow2(2 * depth * s);
tzD(s) = D0 + time * ms * depth * s;

// The level: Classic scales the comb's input (ps_moddelay.lib). The comb's first peak (at 0 Hz with
// positive feedback, half a step up with negative) is wide on a short line and narrow on a long one,
// where a mix has most of its energy, so the exponents slide with Time in octaves: measured within
// −2.1 … +0.4 dB from 0.2 to 5 ms at every Feedback (pink noise). Through-zero can't touch its copy
// (it must equal the late dry at the crossing), so one gain on its whole output, growing with Dry/wet.
octaves = log(timeMs / 1.2) / log(2);
comp   = psmb.smooth(0.0001, psmd.comp(0.7 - 0.06 * octaves, 0.345 + 0.04 * octaves, fbRaw));
tzLaw  = psmb.smooth(0.0001, pow(1 - abs(fbRaw), 0.4));
tzGain = 1 + mix * (tzLaw - 1);
// The mode switch crossfades the two lines' outputs in ~30 ms, exact at both ends.
tz = mode : psmb.smoothFromStart(ba.tau2pole(0.0075)) : psmb.snapTo(0.001, mode);
lowCutOn = psmb.glide(lowCutHz > 20);

// One side: the input, its sweep's position (−1 … 1), the output.
side(x, s) = select2(tz > 0, classic, select2(tz < 1, zero, classic + (zero - classic) * tz))
with {
  h = psmd.split(lowCutHz, lowCutOn, x);
  // The band under Low cut: dry on an insert, left out on a Moon once the flanger is in (ret).
  classic = x - (x - h) * ret + (psmd.flange(classicD(s), fb, comp, h) - h) * mix;
  // The gain holds the flanged band's level only: the band under Low cut passes dry, as in Classic.
  zero = (x - h) @ D0 * (1 - ret) + (h @ D0 + (psmd.throughZero(D0, tzD(s), fb, h) - 2 * (h @ D0)) * mix) * tzGain;
};

// The sweep's phase, for the screen: the hub turns with it.
lfo = hbargraph("lfo", 0, 1);

process(l, r) = (l, r, sweeps) : \(l, r, sl, sr, ph).(attach(side(l, sl) * trim, ph : lfo), side(r, sr) * trim);
