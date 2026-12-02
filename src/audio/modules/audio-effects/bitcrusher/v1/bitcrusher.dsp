// Bitcrusher: bit-depth and sample-rate reduction with a fold / clip / wrap stage.
// Spec: ps-fe/planning/audio-modules/audio-effects/bitcrusher/SPEC.md
//
// Neutral (all defaults) is bit-exact identity for any input, overs included: the
// shaper is off until engaged, the quantiser is off at 24 bits, and the hold fires
// every sample.
// Smoothing lives here, never in the host (MDS §4).
declare name "bitcrusher";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");

// Controls. dB parameters are converted to linear at block rate and smoothed as
// the offset from unity, so the smoother's zero initial state is already the
// neutral value (1.0). Converting per sample would call out to JavaScript (wasm
// has no pow) three times a sample.
mode       = hslider("mode", 1, 0, 2, 1);                       // 0 fold · 1 clip · 2 wrap
clipLevelDb = hslider("clipLevel", 0, -48, 0, 0.01);
driveDb     = hslider("drive", 0, 0, 48, 0.01);
// Float32 si.smoo stalls ~1e-4 short of its target. Snap once within `e`: an
// inaudible last step, after which a neutral target is exactly neutral again.
snapTo(e, target, y) = select2(abs(y - target) < e, y, target);
unitySmooth(target) = target - 1 : si.smoo : +(1);
// Clip level and drive also gate the stage (below), so they are snapped: back at
// 0 dB each reads exactly 1, and the stage turns off only once both have settled.
clipTarget = clipLevelDb : ba.db2linear;
driveTarget = driveDb : ba.db2linear;
// Linear gains snap within 1e-4 of their target, relative (≈ 0.001 dB), and never
// closer than 5e-5: near -48 dB the smoother's float32 stall is wider than 1e-4 of
// the target, and a window inside the stall would never close.
snapGain(target) = snapTo(max(5e-5, 1e-4 * target), target);
clipLevel  = unitySmooth(clipTarget) : snapGain(clipTarget);
drive      = unitySmooth(driveTarget) : snapGain(driveTarget);
resolution = hslider("resolution", 24, 1, 24, 1);
downsample = hslider("downsample", 1, 1, 100, 1);
mixTarget  = hslider("mix", 100, 0, 100, 0.01) / 100;
// Unsnapped, 100 % would leak dry at about -77 dB.
mix        = mixTarget : si.smoo : snapTo(0.001, mixTarget);
trim       = hslider("trim", 0, -24, 12, 0.01) : ba.db2linear : unitySmooth;

// Shapers over threshold t (t >= 10^(-48/20) ≈ 0.004, so no division by zero).
posmod(p, x) = x - p * floor(x / p);
fold(t, x)   = abs(posmod(4 * t, x - t) - 2 * t) - t;
clip(t, x)   = max(-t, min(t, x));
wrap(t, x)   = posmod(2 * t, x + t) - t;

// The stage engages only once drive or clip level leaves neutral. At defaults
// even overs (> 0 dBFS) pass untouched; once engaged, nothing leaves the stage
// above ±t. Both are read smoothed: a raw 0 would turn the ceiling off while the
// smoothed gain is still decaying from up to +48 dB, or the smoothed ceiling is
// still low (a step from clipped to full level).
engaged = (clipLevel < 1) | (drive > 1);

shape(x) = select2(engaged & (abs(x) > t), x, ba.selectn(3, int(mode), fold(t, x), clip(t, x), wrap(t, x)))
with { t = clipLevel; };

// Quantiser: mid-tread, same formula as Tone's BitCrusher worklet. Off at 24.
crush(x) = select2(resolution < 24, x, q * floor(x / q + 0.5))
with { q = 2.0 ^ (1 - resolution); };

// One hold trigger for both channels, so L and R hold in lock-step.
trig = ba.pulse(int(downsample));

// Written as x + (wet - x)·mix, not x·(1 - mix) + wet·mix: when wet == x this is
// exactly x for any mix, which the textbook form is not (it rounds by 1 ulp).
chan(x) = x + (wet - x) * mix
with { wet = x * drive : shape : ba.sAndH(trig) : crush; };

process = par(i, 2, chan : *(trim));
