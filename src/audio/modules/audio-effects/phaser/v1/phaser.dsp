// Phaser: a stereo phaser. Eight equal first-order all-pass stages per side, tapped after 2, 4, 6
// and 8 (Notches, 1 … 4, crossfades between the taps), their break frequency swept in octaves by one
// of the Orbiter's nine LFOs (ps_synth.lib, the bank: its rate, Shape and Depth are shared), read the
// no-jump way, fed back (positive: a vowel-like peak; negative: hollow)
// at a held level. Mixed with the dry, the copy carves notches that glide up and down together. A
// Linkwitz-Riley low cut keeps the bass out of it.
// Spec: ps-fe/planning/audio-modules/audio-effects/phaser/SPEC.md
//
// Neutral: Dry/wet 0 % (the default) at Trim 0 dB is the input, bit-exact, at any Notches, Feedback,
// Low cut or LFO once settled (the crossover leaves through 20 Hz). Every curve (the level law,
// Centre's log) runs per block from the unsmoothed controls; only the results are
// smoothed. Smoothing lives here, never in the host (MDS §4). No transcendental call per sample.
declare name "phaser";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psph = library("ps_phaser.lib");
syn = library("ps_synth.lib");

// The LFO it reads (0 … 8: LFO 1 X … 3 Z) and its connection's on/off (off: the notches stand at Centre).
lfoInput = hslider("lfoInput", 0, 0, 8, 1);
lfoOn    = hslider("lfoOn", 1, 0, 1, 1) : psmb.glide;
depth    = psmb.smooth(0.0001, hslider("depth", 50, 0, 100, 0.01) / 100);
phase    = hslider("phase", 90, 0, 180, 0.01) / 360 : psmb.smoo;
notches  = nentry("notches", 1, 0, 3, 1);                 // 1 · 2 · 3 · 4 notches (2 · 4 · 6 · 8 stages), 1 = 2
centre   = hslider("centre", 700, 100, 4000, 1);
fbRaw    = hslider("feedback", 40, -95, 95, 0.01) / 100;
fb       = psmb.smooth(0.0001, fbRaw);
lowCutHz = hslider("lowCut", 20, 20, 1000, 1);
mix      = psmb.smooth(0.001, hslider("mix", 0, 0, 100, 0.01) / 100);
// Set by the engine from where the slot sits (1 on a Moon), never by the player: a Moon's return must
// not carry the band under Low cut, the World side already does.
wetOnly  = psmb.glide(checkbox("wetOnly"));
trim     = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

// Octaves either way at Depth 100 %.
RANGE = 3;

//---------------------------------- the sweep ---------------------------------------------
// The LFO, read twice: the left at its phase, the right Phase later (both −1 … 1 at its Depth). A
// Play, a seek, a new rate or another LFO bend the sweep and never jump it (a racing lock would
// whoosh); every peer in a room sweeps together. The phase rides along for the screen.
sweeps = syn.glide(lfoInput) : \(ph, cy, inc).(at(ph, cy, inc, 0), at(ph, cy, inc, phase), ph)
with {
  at(ph, cy, inc, o) = syn.glideAt(lfoInput, ph + o, cy, inc) * lfoOn;
};

// The break frequency: Centre · 2^(3 · depth · s), in octaves, so the notches move evenly to the ear.
logC = log(centre) / log(2) : psmb.smoo;
G(s) = psph.gOf(logC + RANGE * depth * s);

//---------------------------------- the chain ---------------------------------------------
// Notches: four tap weights, faded in ~30 ms, summing to 1.
w1 = psph.tapFade(notches == 0);
w2 = psph.tapFade(notches == 1);
w3 = psph.tapFade(notches == 2);
w4 = psph.tapFade(notches == 3);
// The level law for this many notches, per block from the raw controls, then smoothed.
k = psph.comp(notches, fbRaw) : psmb.smooth(0.0001);

// The Low cut: a 4-pole Linkwitz-Riley crossover, in only while the cut is on and Dry/wet is above 0,
// coming and going through 20 Hz (ps_phaser.lib). Either off, the dry is x exactly.
act = psph.actOf((mix > 0) * (lowCutHz > 20));
on  = psmb.glide(act > 0);
cut = psph.cutG(log(lowCutHz) / log(2) : psmb.smoo, act);

// One side: the input and its sine (the sweep's position). The phaser reads the band above the cut;
// on a Moon (wetOnly) the band under it is left out of the return.
side(x, s) = psph.split(cut, on, x) : \(band, base).(base - (base - band) * wetOnly + (wet(band) - band) * mix)
with {
  wet(band) = psph.phaser(psph.taps(G(s)) : psph.pick(w1, w2, w3, w4), fb, k, band);
};

// The sweep's phase, for the screen: the moons wax and wane with the unit's own sweep, on the beat on the tempo.
lfo = hbargraph("lfo", 0, 1);

process(l, r) = (l, r, sweeps) : \(l, r, sl, sr, ph).(attach(side(l, sl) * trim, ph : lfo), side(r, sr) * trim);
