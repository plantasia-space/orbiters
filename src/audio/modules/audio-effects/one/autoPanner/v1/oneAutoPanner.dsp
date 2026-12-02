// One Auto-panner: the Auto-panner's core on one bipolar knob. Turned left, the Chop: a square, one
// side per beat (a 2-beat cycle phase-locked to the transport), its edges 20 → 3 ms with Amount.
// Turned right, the Drift: a sine, free, one trip in 12.5 → 5 s. Constant power either way, and the
// bass under 120 Hz stays centred.
// Spec: ps-fe/planning/audio-modules/audio-effects/one/autoPanner/SPEC.md (and ../../autoPanner/SPEC.md)
//
// Neutral: Amount 0 is the input, bit for bit (both gains snap to 1, the split crossfades out). The edge and the Drift's rate
// come from the unsmoothed Amount (per block); the character and the travel from the SIGNED Amount
// smoothed, so a jump through 0 glides through the centre. Both motions always run, the no-jump way
// (ps_synth.lib: the Chop pulled onto the beat, the Drift free; never jumped): either side picks up where its
// motion already is. No transcendental call per sample.
declare name "oneAutoPanner";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psmd = library("ps_moddelay.lib");
tm = library("ps_time.lib");
syn = library("ps_synth.lib");

amount = hslider("amount", 0, -100, 100, 0.01) / 100;
a = abs(amount);
// The signed Amount smoothed and snapped: its sign picks the character, its size is the travel.
s = psmb.smooth(0.0001, amount);
travel = abs(s);
neg = s < 0;

// The Chop: one cycle per 2 beats, pulled onto the transport (never past ½ of its speed), each
// 20 − 17a ms edge ending on its beat (the sine read 1 / (2πG) early). The edge's width per block,
// smoothed (ps_moddelay.lib edgeWidth: a tempo jump never steepens an edge), G and the lead from it.
fC   = tm.rate * ma.SR / 2;
eC   = min(1, 2 * (20 - 17 * a) / 1000 * max(fC, 0.001));
wC   = psmd.edgeWidth(eC);
GC   = 1 / wC;
lead = wC / (2 * ma.PI);
phC  = syn.glideBeats(2, 1) : _, !;
chop = 0 - max(-1, min(1, GC * psmd.sineLin(phC + lead)));

// The Drift: 0.08 → 0.2 Hz, free (its rate follows Amount: a turn changes its speed only).
phD   = syn.glideHz(0.08 + 0.12 * a) : _, !;
drift = 0 - psmd.sineLin(phD);

p = travel * select2(neg, drift, chop);

// Constant power (the Auto-panner's law), both gains exactly 1 at 0.
SQRT2 = 1.4142135623730951;
gain(q) = select2(travel == 0, SQRT2 * psmd.sineLin(q / 8), 1);

// The bass under 120 Hz isn't panned: the full Auto-panner's Linkwitz-Riley crossover (8-pole, each
// band a 4-pole Butterworth squared), here at a fixed cut, so with fixed coefficients (the swept one
// smooths its cut per sample, which doubled the unit's cost). The low band centred, the high band
// panned, in phase at every frequency. Its sum is an allpass, so it crossfades in only while Amount
// is off 0 (the smoothed travel: it leaves only once the gains are back at 1): at 0 the side is x.
on = psmb.glide(travel > 0);
side(g, x) = x <: _, (fi.lowpass(4, 120) : fi.lowpass(4, 120)), (fi.highpass(4, 120) : fi.highpass(4, 120))
  : \(d, lo, hi).(d + (lo + g * hi - d) * on);

// The heard phasor's phase, for the screen and the scene.
lfo = select2(neg, phD, phC) : hbargraph("lfo", 0, 1);

// The input's level, for the screen's ladder (as on every One screen).
inLevel(l, r) = psmb.meter(l, r) : hbargraph("level", 0, 1);

process(l, r) = attach(attach(side(gain(1 - p), l), lfo), inLevel(l, r)), side(gain(1 + p), r);
