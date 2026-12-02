/**
 * @file src/local/analysis/loudness.ts
 * @description Integrated loudness and true peak, the two numbers the backend's `loudnorm` pass
 * reports (`input_i`, `input_tp`) and the gain rule turns into `playbackGainDb`.
 *
 * ITU-R BS.1770-4, implemented directly: K-weighting (a high shelf then a high-pass, coefficients
 * derived for the actual sample rate the way libebur128 derives them), 400 ms blocks with 75 %
 * overlap, the −70 LUFS absolute gate and the −10 LU relative gate. True peak is measured on a
 * 4× oversampled signal; the interpolator is a windowed sinc rather than the standard's published
 * taps, which agrees with ffmpeg to within the tenth of a dB that matters for a gain decision.
 *
 * Pure and chunked like the peaks pass, for the same reason.
 */
import type { AnalysisHooks } from './peaks';

const ABSOLUTE_GATE_LUFS = -70;
const RELATIVE_GATE_LU = -10;
const BLOCK_SEC = 0.4;
const STEP_SEC = 0.1;
const OVERSAMPLE = 4;
const SINC_TAPS_PER_PHASE = 12;

/**
 * Channel weights per BS.1770, by the decoder's channel order: L R C [LFE] Ls Rs. Surrounds count
 * 1.41, the LFE (index 3 of a six-channel layout) is excluded, everything else counts 1.
 */
function channelWeight(index: number, channelCount: number) {
  if (channelCount === 6) {
    if (index === 3) return 0;
    return index === 4 || index === 5 ? 1.41 : 1;
  }
  if (channelCount === 5) return index === 3 || index === 4 ? 1.41 : 1;
  return 1;
}

/** K-weighting biquad pairs for a sample rate (libebur128's derivation of the 48 kHz constants). */
export function kWeightingCoefficients(sampleRate: number) {
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sampleRate);
  const Vh = 10 ** (G / 20);
  const Vb = Vh ** 0.4996667741545416;
  const a0 = 1 + K / Q + K * K;
  const shelf = {
    b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0],
    a: [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0],
  };
  const f1 = 38.13547087602444;
  const Q1 = 0.5003270373238773;
  K = Math.tan((Math.PI * f1) / sampleRate);
  const d0 = 1 + K / Q1 + K * K;
  const highpass = {
    b: [1, -2, 1],
    a: [1, (2 * (K * K - 1)) / d0, (1 - K / Q1 + K * K) / d0],
  };
  return { shelf, highpass };
}

function makeBiquad({ b, a }: { b: number[]; a: number[] }) {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return (x: number) => {
    const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

function buildSincPhases() {
  const taps = SINC_TAPS_PER_PHASE;
  const phases = [];
  for (let p = 0; p < OVERSAMPLE; p += 1) {
    const phase = new Float64Array(taps);
    const frac = p / OVERSAMPLE;
    let sum = 0;
    for (let k = 0; k < taps; k += 1) {
      const t = k - (taps / 2 - 1) - frac;
      const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
      // Blackman window over the tap span.
      const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * (k + 0.5)) / taps) + 0.08 * Math.cos((4 * Math.PI * (k + 0.5)) / taps);
      phase[k] = sinc * w;
      sum += phase[k];
    }
    for (let k = 0; k < taps; k += 1) phase[k] /= sum;
    phases.push(phase);
  }
  return phases;
}

const SINC_PHASES = buildSincPhases();

function dbfs(linear: number) {
  return linear > 0 ? 20 * Math.log10(linear) : -Infinity;
}

/** What a loudness pass measures. */
export interface LoudnessResult {
  integratedLufs: number | null;
  truePeakDb: number | null;
  samplePeakDb: number | null;
}

/** The loudness of decoded channels, or null when stopped. */
export async function computeLoudness(
  { channels, sampleRate }: { channels: Float32Array[]; sampleRate: number },
  { onProgress = null, shouldStop = null, sliceFrames = 48000 * 10 }: AnalysisHooks & { sliceFrames?: number } = {},
): Promise<LoudnessResult | null> {
  const channelCount = channels?.length ?? 0;
  const frames = channelCount ? channels[0].length : 0;
  if (!frames) return { integratedLufs: null, truePeakDb: null, samplePeakDb: null };

  const coefficients = kWeightingCoefficients(sampleRate);
  const filters = channels.map(() => ({ shelf: makeBiquad(coefficients.shelf), highpass: makeBiquad(coefficients.highpass) }));
  const blockFrames = Math.round(BLOCK_SEC * sampleRate);
  const stepFrames = Math.round(STEP_SEC * sampleRate);
  // Per channel: the running sum of squares over the last `blockFrames` weighted samples, kept
  // with a ring of per-step partial sums so overlapping blocks cost one add and one subtract.
  const stepsPerBlock = Math.round(blockFrames / stepFrames);
  const stepSums = channels.map(() => new Float64Array(stepsPerBlock));
  const stepAccum = new Float64Array(channelCount);
  let stepFill = 0;
  let stepIndex = 0;
  let stepsSeen = 0;
  const blockPowers = []; // Σ G_i · z_i per block (linear)

  let samplePeak = 0;
  let truePeak = 0;
  const taps = SINC_TAPS_PER_PHASE;
  const history = channels.map(() => new Float64Array(taps));
  const historyPos = new Int32Array(channelCount);

  for (let start = 0; start < frames; start += sliceFrames) {
    if (shouldStop?.()) return null;
    const end = Math.min(frames, start + sliceFrames);
    for (let i = start; i < end; i += 1) {
      for (let c = 0; c < channelCount; c += 1) {
        const x = channels[c][i];
        const ax = Math.abs(x);
        if (ax > samplePeak) samplePeak = ax;
        // True peak: push into the ring, evaluate the four sub-sample phases.
        const h = history[c];
        h[historyPos[c]] = x;
        historyPos[c] = (historyPos[c] + 1) % taps;
        for (let p = 0; p < OVERSAMPLE; p += 1) {
          const ph = SINC_PHASES[p];
          let acc = 0;
          let idx = historyPos[c];
          for (let k = 0; k < taps; k += 1) {
            acc += ph[k] * h[idx];
            idx = (idx + 1) % taps;
          }
          const aacc = Math.abs(acc);
          if (aacc > truePeak) truePeak = aacc;
        }
        // Loudness: K-weight, accumulate the square.
        const y = filters[c].highpass(filters[c].shelf(x));
        stepAccum[c] += y * y;
      }
      stepFill += 1;
      if (stepFill === stepFrames) {
        for (let c = 0; c < channelCount; c += 1) {
          stepSums[c][stepIndex] = stepAccum[c];
          stepAccum[c] = 0;
        }
        stepIndex = (stepIndex + 1) % stepsPerBlock;
        stepsSeen += 1;
        stepFill = 0;
        if (stepsSeen >= stepsPerBlock) {
          let power = 0;
          for (let c = 0; c < channelCount; c += 1) {
            let sum = 0;
            for (let s = 0; s < stepsPerBlock; s += 1) sum += stepSums[c][s];
            power += channelWeight(c, channelCount) * (sum / blockFrames);
          }
          blockPowers.push(power);
        }
      }
    }
    onProgress?.(end / frames);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const loudnessOf = (power: number) => -0.691 + 10 * Math.log10(power);
  const absoluteGateLinear = 10 ** ((ABSOLUTE_GATE_LUFS + 0.691) / 10);
  const aboveAbsolute = blockPowers.filter((p) => p > absoluteGateLinear);
  let integratedLufs = null;
  if (aboveAbsolute.length) {
    const meanAbs = aboveAbsolute.reduce((a, b) => a + b, 0) / aboveAbsolute.length;
    const relativeGateLinear = meanAbs * 10 ** (RELATIVE_GATE_LU / 10);
    const gated = aboveAbsolute.filter((p) => p > relativeGateLinear);
    if (gated.length) {
      const mean = gated.reduce((a, b) => a + b, 0) / gated.length;
      integratedLufs = loudnessOf(mean);
    }
  }
  const truePeakDb = truePeak > 0 ? dbfs(Math.max(truePeak, samplePeak)) : null;
  return {
    integratedLufs: Number.isFinite(integratedLufs) ? integratedLufs : null,
    truePeakDb: Number.isFinite(truePeakDb) ? truePeakDb : null,
    samplePeakDb: samplePeak > 0 ? dbfs(samplePeak) : null,
  };
}
