// Pitch shifter: a stereo delay-line shifter. Per side, a line written every sample and two heads
// reading it at `ratio` speed, half a window apart, each faded by a Hann window so its jump back is
// never heard (the two sum to 1). Feedback sends the shifted copy through again; an elliptic low-pass
// on the line's input keeps an upward shift from folding over Nyquist.
// Spec: ps-fe/planning/audio-modules/audio-effects/pitchShifter/SPEC.md
//
// Neutral: Pitch, Fine and Spread 0 hand the output to the input, bit for bit, at any Dry/wet, on a
// Moon as on the World: a bypass is never a cut, a unit behind this one still hears the sound. Once
// either side is shifted, a Moon (wetOnly) returns the shifted copy alone.
// Every curve (the ratio, the anti-alias cutoff, the feedback law) runs
// per block from the unsmoothed controls; only the results are smoothed. Smoothing lives here, never
// in the host (MDS §4). No transcendental call per sample.
declare name "pitchShifter";
declare author "Plantasia Space";
declare version "1.0.1";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psmd = library("ps_moddelay.lib");

pitch    = hslider("pitch", 0, -24, 24, 1);
fine     = hslider("fine", 0, -50, 50, 1);
spread   = hslider("spread", 0, 0, 50, 0.1);
windowMs = hslider("window", 50, 10, 100, 0.1);
fbRaw    = hslider("feedback", 0, 0, 90, 1) / 100;
fb       = psmb.smooth(0.0001, fbRaw);
mix      = psmb.smooth(0.001, hslider("mix", 50, 0, 100, 0.01) / 100);
// Set by the engine from where the slot sits (1 on a Moon), never by the player: a Moon is a
// parallel return, so once the unit shifts it returns no dry (SPEC §3.7).
wetOnly  = psmb.glide(checkbox("wetOnly"));
trim     = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

// The makeup: between noise (the overlap costs 1.25 dB, the read 1.1 dB more) and a held tone
// (almost nothing), SPEC §3.4.
K = 1.1;

//---------------------------------- the line ----------------------------------------------
// 2^14 floats per side: 170 ms at 96 kHz, above the longest window. 64 KiB per side: the line's
// longest delay is N − 1, since FAUST sizes a delay of n to the next power of two above n.
N = 16384;
// A Lagrange-3 read spans d − 1 … d + 2, so the farthest head (3 + W) stays inside with W ≤ N − 6.
// Above 96 kHz the window is held there: at 192 kHz the knob reads 100 ms and plays 85 ms.
line(d) = de.fdelay3(N - 1, d);

// The window in samples, slew-limited to 0.03 samples per sample: the heads sit at 3 + p·W, so a
// moving W moves them by p·ΔW; limited, a head's speed changes by at most 3 % (half a semitone) and a
// Window turn is a short glide in pitch, never a scrub. For its first 0.1 s a unit takes the knob at
// once, so a saved Window that the host writes a block or two after the unit starts doesn't glide in
// from the default. `age` stops counting there (ba.time would wrap after 12 h at 48 kHz).
SLEW = 0.03;
slewTo(m) = \(y, t).(y + max(0 - m, min(m, t - y)));
age = (+(1) : min(0.1 * ma.SR)) ~ _;
W = min(windowMs * ma.SR / 1000, N - 6) : (slewTo(select2(age < 0.1 * ma.SR, SLEW, 1e9)) ~ _);

//---------------------------------- the window --------------------------------------------
// Hann, sin²(π·q) = ½ − ½·cos(2π·q), from ps_moddelay.lib's interpolated sine table: sin() per
// sample cost 1.55 % per unit. Half a cycle apart, the two heads read opposite table points: they
// still sum to 1.
hann(q) = 0.5 - 0.5 * psmd.sineLin(q + 0.25);

//---------------------------------- one side ----------------------------------------------
// c: this side's detune in cents (−Spread on the left, +Spread on the right).
ratioRaw(c) = psmb.pow2((100 * pitch + fine + c) / 1200);
// Smoothed 10 ms so a stepped Pitch on an axis doesn't zip; started at its value and snapped, so
// the read settles on the exact ratio (a stalled one-pole sat 0.02 ct off).
ratio(c) = ratioRaw(c) : psmb.smoothFromStart(ba.tau2pole(0.01 / 3)) : psmb.snapTo(0.00001, ratioRaw(c));

// The first head's place in the window, 0 … 1: its read delay 3 + phase·W changes by 1 − ratio
// samples per sample, so it plays at `ratio` speed. ps_moddelay.lib's two-part phasor (a plain
// float32 accumulator rounds this tiny increment and puts the pitch off by up to 0.07 ct); it never
// restarts, a Pitch change only changes its speed. The second head reads half a window away.
phase(c) = psmd.phasor((1 - ratio(c)) / W);
shift(c) = _ <: (line(3 + p * W) * hann(p)), (line(3 + q * W) * hann(q)) :> _
with {
  p = phase(c);
  q = psmd.wrap(p + 0.5);
};

// Reading faster than real time decimates: the line's input is low-passed at 0.42·SR / ratio (6th
// order elliptic, block rate from the unsmoothed ratio), inside the loop so each pass is filtered again.
// Going down it sits at 0.45·SR and touches nothing heard.
antiAlias(c) = fi.lowpass6e(min(0.45 * ma.SR, 0.42 * ma.SR / ratioRaw(c)));

// Feedback: the loop's input scaled by √(1 − 0.582·g²) so the passes don't raise the level (block
// rate from the unsmoothed slider, then smoothed); the return high-passed at 30 Hz, so downward
// passes don't pile energy under 20 Hz. The heads sum to at most 1: the loop gain is at most g.
comp = sqrt(1 - 0.582 * fbRaw * fbRaw) : psmb.smoo;
voice(c) = *(comp) : (+ : antiAlias(c) : shift(c)) ~ (*(fb) : fi.highpass(2, 30));

//---------------------------------- the gate ----------------------------------------------
// At ratio 1 the heads stand still: a comb, not the dry. So a side whose detune comes to 0 (Pitch,
// Fine and Spread all 0; or Fine +10 with Spread 10 on the left) hands its shifted path over in 20 ms,
// snapped at both ends: to the dry (bit-exact, no latency). On a Moon that dry follows the unit, not
// the side: with neither side shifted it passes (the bypass), and once either is, a side whose own
// detune is 0 returns nothing instead of the dry a second time.
moved(c) = (100 * pitch + fine + c) != 0;
on(c) = moved(c) : psmb.smoothFromStart(ba.tau2pole(0.02 / 3)) : psmb.snapTo(0.0001, moved(c));

// Dry/wet as the Flanger's x + (side − x)·mix: x exactly, at every Dry/wet, whenever side is x.
ret = wetOnly * max(on(0 - spread), on(spread));
out(c, x) = x + (side - x) * mix
with {
  side = x * (1 - on(c)) * (1 - ret) + on(c) * K * voice(c, x);
};

process(l, r) = attach(out(0 - spread, l) * trim, psmb.clock), out(spread, r) * trim;
