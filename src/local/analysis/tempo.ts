/**
 * @file src/local/analysis/tempo.ts
 * @description The tempo a local file plays at, in the field the sync engine already reads.
 *
 * WHY THIS METHOD. The backend's own pass (`spore/scripts/audio_analysis.py`) is
 * `librosa.beat.tempo`: a mel spectral-flux onset envelope, a windowed autocorrelation tempogram,
 * a log-normal prior around 120 BPM, and the median across windows. This is a faithful port of
 * that, and the fidelity is the point — a local file and a hosted file must agree about the same
 * audio. A "better" detector that disagreed with the hosted path would be worse here: two files
 * from the same session would warp to two different grids. (The giveaway is the backend's own
 * example value, 123.046875 — that is exactly `60 * sr / hop / k` on librosa's lag grid.)
 *
 * WHERE IT DEPARTS, AND WHY IT HAS TO. That lag grid is coarse: near 120 BPM consecutive lags are
 * 2.5 BPM apart, and 2.5 BPM held over a five-minute track is five seconds of drift. Good enough to
 * display, useless to warp against. So the coarse estimate is only a starting point; the period is
 * then pinned by autocorrelating the whole envelope at a LONG lag — near M periods rather than one —
 * and dividing back down, which divides the lag error by M as well. The ladder climbs M as long as
 * the peak stays sharp, so a machine pulse coherent over thirty seconds ends up accurate to about
 * 0.01 BPM, and a rubato take that has no such coherence stops the ladder early and says so.
 *
 * WRONG IS WORSE THAN ABSENT. `tempo_bpm` missing is a state the resolver already handles, and a
 * deck with no native tempo simply refuses to warp. A confidently wrong number instead fights the
 * sync engine silently. So two independent things must both hold, and their product has to clear
 * `CONFIDENCE_FLOOR` or this returns no tempo at all:
 *
 *   AGREEMENT — how much of the track's own length settled on this tempo rather than wandering.
 *   PULSE CLARITY — how much of the envelope a steady grid at this period actually explains.
 *
 * Both were chosen against a corpus rather than guessed, by rendering each track at exactly known
 * time-stretch factors and asking whether the answers, divided back down, agreed with each other.
 * Every answer that turned out to be wrong had a pulse clarity at or below 0.15 — including tracks
 * whose windows agreed with each other 83 % of the time, which is why agreement alone is not
 * enough. Peak height inside a single window, and how many bars the pulse stayed coherent over,
 * were both measured too and both failed to separate right answers from wrong ones, so neither is
 * computed here.
 *
 * Pure and chunked like the peaks and loudness passes, for the same reason: it runs in the worker,
 * yields between slices, and honours `shouldStop`.
 */

/** librosa's canonical analysis rate. The decimation to it is most of the cost saving. */
import type { AnalysisHooks } from './peaks';

type StopCheck = AnalysisHooks['shouldStop'];

const ANALYSIS_RATE = 11025;
const FFT_SIZE = 1024;
/**
 * The onset envelope's hop. librosa's own default works out to 43 fps, and this is deliberately
 * TWICE that — the one place where copying the backend exactly made the answer worse.
 *
 * The tempogram scores integer lags, so a tempo lands well only if its beat period is close to a
 * whole number of frames. At 43 fps, 120 BPM sits at lag 21.5 — dead between two lags — and its
 * energy splits across both, while a tempo that happens to land on a whole lag keeps all of its
 * own. On real material that is enough to lose: a 120 BPM techno track read 161.5 instead, because
 * 161.5 fell exactly on lag 16. At 86 fps the same beat is lag 43, a whole number, and it wins.
 * Halving the hop doubles this pass, which is still around a tenth of the loudness pass beside it.
 */
const HOP = 128;
const BANDS = 64;
/** `power_to_db`'s floor, and the cap on a single band's frame-to-frame rise (librosa `top_db`). */
const AMIN = 1e-10;
const TOP_DB = 80;

/** `librosa.beat.tempo` defaults, kept verbatim so the coarse estimate matches the backend's. */
const AC_SIZE_SEC = 8;
const START_BPM = 120;
const STD_BPM = 1;
const MIN_BPM = 30;
const MAX_BPM = 320;

/** Tempogram columns every half second — dense enough to describe stability, cheap to compute. */
const WINDOW_STEP_SEC = 0.5;
/** How far the long-lag ladder may reach: a pulse coherent over this long is as much as we ask. */
const MAX_LADDER_LAG_SEC = 30;
/** Two estimates this close (relative) are the same tempo. */
const AGREEMENT_TOLERANCE = 0.04;
/** Pulse clarity at or below this earned no credit at all; at or above the second, full credit.
 *  The lower bound is where wrong answers stopped appearing in the corpus. */
const PULSE_NONE = 0.15;
const PULSE_FULL = 0.6;
/** Below this there is no answer worth writing. */
const CONFIDENCE_FLOOR = 0.5;
/** Nothing shorter can support an 8-second autocorrelation window. */
const MIN_DURATION_SEC = 6;

/* ------------------------------------------------------------------ small numeric helpers */

function median(values: ArrayLike<number>) {
  if (!values.length) return null;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function clamp01(value: number) {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * The vertex of the parabola through three consecutive samples, as an offset in [-1, 1] from the
 * middle one. This is what turns an integer lag into a fractional one, and it is the whole reason
 * the refined period beats the lag grid it was found on.
 */
function parabolicOffset(left: number, centre: number, right: number) {
  const denominator = left - 2 * centre + right;
  if (!Number.isFinite(denominator) || denominator === 0) return 0;
  const offset = (0.5 * (left - right)) / denominator;
  return Number.isFinite(offset) && Math.abs(offset) <= 1 ? offset : 0;
}

/* ------------------------------------------------------------------ the transform */

/**
 * An in-place radix-2 complex FFT, built once per size. Written here rather than pulled in because
 * the worker must not import the audio engine: importing `tone` would CREATE an AudioContext on a
 * thread that has no business owning one.
 */
function makeFft(size: number) {
  const levels = Math.round(Math.log2(size));
  const half = size >> 1;
  const cosTable = new Float64Array(half);
  const sinTable = new Float64Array(half);
  for (let i = 0; i < half; i += 1) {
    cosTable[i] = Math.cos((2 * Math.PI * i) / size);
    sinTable[i] = Math.sin((2 * Math.PI * i) / size);
  }
  const reversed = new Uint32Array(size);
  for (let i = 0; i < size; i += 1) {
    let r = 0;
    for (let bit = 0; bit < levels; bit += 1) if (i & (1 << bit)) r |= 1 << (levels - 1 - bit);
    reversed[i] = r;
  }
  return (re: Float64Array, im: Float64Array) => {
    for (let i = 0; i < size; i += 1) {
      const j = reversed[i];
      if (j > i) {
        let swap = re[i];
        re[i] = re[j];
        re[j] = swap;
        swap = im[i];
        im[i] = im[j];
        im[j] = swap;
      }
    }
    for (let length = 2; length <= size; length <<= 1) {
      const span = length >> 1;
      const step = size / length;
      for (let start = 0; start < size; start += length) {
        for (let j = 0, k = 0; j < span; j += 1, k += step) {
          const l = start + j;
          const r = l + span;
          const c = cosTable[k];
          const s = -sinTable[k];
          const xr = re[r] * c - im[r] * s;
          const xi = re[r] * s + im[r] * c;
          re[r] = re[l] - xr;
          im[r] = im[l] - xi;
          re[l] += xr;
          im[l] += xi;
        }
      }
    }
  };
}

/* ------------------------------------------------------------------ front end */

function melFromHz(hz: number) {
  return 2595 * Math.log10(1 + hz / 700);
}

function hzFromMel(mel: number) {
  return 700 * (10 ** (mel / 2595) - 1);
}

/**
 * Triangular mel bands over the FFT bins, as a sparse list.
 *
 * The lowest bands are narrower than a bin at this FFT size — mel spacing is near-linear down
 * there and the bins are 10.8 Hz apart — so an empty triangle is given the single bin nearest its
 * centre. A silent band would otherwise contribute a constant zero to every frame's mean and
 * quietly dilute the flux; the kick drum lives in exactly those bands and is the strongest onset
 * cue most music has.
 */
function buildMelBands(sampleRate: number, fftSize: number, bands: number) {
  const bins = fftSize / 2 + 1;
  const nyquist = sampleRate / 2;
  const lowMel = melFromHz(30);
  const highMel = melFromHz(nyquist);
  const edges = new Float64Array(bands + 2);
  for (let i = 0; i < bands + 2; i += 1) {
    edges[i] = hzFromMel(lowMel + ((highMel - lowMel) * i) / (bands + 1));
  }
  const binHz = sampleRate / fftSize;
  const filters = [];
  for (let b = 0; b < bands; b += 1) {
    const lower = edges[b];
    const centre = edges[b + 1];
    const upper = edges[b + 2];
    const from = Math.max(0, Math.ceil(lower / binHz));
    const to = Math.min(bins - 1, Math.floor(upper / binHz));
    const weights = [];
    let total = 0;
    for (let bin = from; bin <= to; bin += 1) {
      const hz = bin * binHz;
      const weight = hz <= centre ? (hz - lower) / (centre - lower || 1) : (upper - hz) / (upper - centre || 1);
      const clamped = weight > 0 ? weight : 0;
      weights.push(clamped);
      total += clamped;
    }
    if (total <= 0) {
      const bin = Math.min(bins - 1, Math.max(0, Math.round(centre / binHz)));
      filters.push({ from: bin, weights: Float64Array.of(1) });
      continue;
    }
    const normalised = new Float64Array(weights.length);
    for (let i = 0; i < weights.length; i += 1) normalised[i] = weights[i] / total;
    filters.push({ from, weights: normalised });
  }
  return filters;
}

/**
 * Mono, decimated to `ANALYSIS_RATE`, in one pass.
 *
 * Each output sample is the mean of the input window that maps onto it — a box filter, which is a
 * blunt anti-alias but an adequate one here: what folds down is broadband high-frequency energy,
 * and the thing being measured is broadband energy against time. Nothing downstream cares about
 * the spectrum's exact shape, only about when it changes.
 */
async function toMonoAtAnalysisRate(channels: Float32Array[], sampleRate: number, shouldStop: StopCheck) {
  const channelCount = channels.length;
  const frames = channels[0].length;
  if (sampleRate <= ANALYSIS_RATE) {
    const out = new Float32Array(frames);
    for (let i = 0; i < frames; i += 1) {
      if ((i & 0xfffff) === 0 && i > 0) {
        if (shouldStop?.()) return null;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      let sum = 0;
      for (let c = 0; c < channelCount; c += 1) sum += channels[c][i];
      out[i] = sum / channelCount;
    }
    return { samples: out, sampleRate };
  }
  const ratio = sampleRate / ANALYSIS_RATE;
  const length = Math.floor(frames / ratio);
  const out = new Float32Array(length);
  for (let j = 0; j < length; j += 1) {
    // This walks every sample of the source, which on a long set is tens of millions of them. Left
    // unbroken it would run to the end before the worker could even read a cancel — the message is
    // waiting in a queue this loop never yields to.
    if ((j & 0xfffff) === 0 && j > 0) {
      if (shouldStop?.()) return null;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const from = Math.floor(j * ratio);
    const to = Math.min(frames, Math.floor((j + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let i = from; i < to; i += 1) {
      for (let c = 0; c < channelCount; c += 1) sum += channels[c][i];
      count += channelCount;
    }
    out[j] = count ? sum / count : 0;
  }
  return { samples: out, sampleRate: ANALYSIS_RATE };
}

/**
 * The onset strength envelope: half-wave-rectified mel spectral flux, averaged over bands.
 *
 * Only the previous frame's band values are kept, so a two-hour set costs the same working memory
 * as a two-minute one. That is also why the dB floor is absolute (`AMIN`) rather than librosa's
 * `ref=max`: the reference is not knowable without holding the whole spectrogram, and since flux is
 * a DIFFERENCE of dB values the reference cancels anyway. All `ref=max` really does is bound the
 * rise out of digital silence, and capping each band's rise at `TOP_DB` bounds it identically.
 */
async function computeOnsetEnvelope(samples: Float32Array, sampleRate: number, { shouldStop, onProgress }: AnalysisHooks) {
  const frameCount = samples.length >= FFT_SIZE ? 1 + Math.floor((samples.length - FFT_SIZE) / HOP) : 0;
  if (frameCount <= 1) return null;
  const fft = makeFft(FFT_SIZE);
  const window = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i += 1) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE);
  const filters = buildMelBands(sampleRate, FFT_SIZE, BANDS);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const power = new Float64Array(FFT_SIZE / 2 + 1);
  const bandDb = new Float64Array(BANDS);
  const previousDb = new Float64Array(BANDS);
  const envelope = new Float32Array(frameCount);
  const sliceFrames = 512;

  for (let frame = 0; frame < frameCount; frame += 1) {
    if (frame % sliceFrames === 0) {
      if (shouldStop?.()) return null;
      if (frame > 0) {
        onProgress?.(frame / frameCount);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    const offset = frame * HOP;
    for (let i = 0; i < FFT_SIZE; i += 1) {
      re[i] = samples[offset + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let bin = 0; bin < power.length; bin += 1) power[bin] = re[bin] * re[bin] + im[bin] * im[bin];
    let flux = 0;
    for (let b = 0; b < BANDS; b += 1) {
      const filter = filters[b];
      let energy = 0;
      for (let i = 0; i < filter.weights.length; i += 1) energy += filter.weights[i] * power[filter.from + i];
      const db = 10 * Math.log10(energy + AMIN);
      bandDb[b] = db;
      if (frame > 0) {
        const rise = db - previousDb[b];
        if (rise > 0) flux += rise > TOP_DB ? TOP_DB : rise;
      }
    }
    envelope[frame] = frame > 0 ? flux / BANDS : 0;
    previousDb.set(bandDb);
  }
  onProgress?.(1);
  return envelope;
}

/* ------------------------------------------------------------------ the tempogram */

/**
 * `librosa.beat.tempo` over one 8-second window: the Hann-windowed autocorrelation of the onset
 * envelope, scored against a log-normal prior centred on 120 BPM, argmax over the lags that fall
 * inside the plausible tempo range. One window's answer; the track's is the median of them.
 */
function estimateWindow(envelope: Float32Array, from: number, windowFrames: number, fps: number, lagFrom: number, lagTo: number, priors: Float64Array, hann: Float64Array) {
  let mean = 0;
  for (let i = 0; i < windowFrames; i += 1) mean += envelope[from + i];
  mean /= windowFrames;
  const segment = new Float64Array(windowFrames);
  for (let i = 0; i < windowFrames; i += 1) segment[i] = (envelope[from + i] - mean) * hann[i];

  let zeroLag = 0;
  for (let i = 0; i < windowFrames; i += 1) zeroLag += segment[i] * segment[i];
  if (zeroLag <= 0) return null;

  let bestScore = -Infinity;
  let bestLag = -1;
  for (let lag = lagFrom; lag <= lagTo; lag += 1) {
    let acf = 0;
    for (let i = 0; i + lag < windowFrames; i += 1) acf += segment[i] * segment[i + lag];
    // librosa scores log(1e-10 + tempogram) + logprior and takes the argmax.
    const score = Math.log(1e-10 + Math.max(0, acf / zeroLag)) + priors[lag - lagFrom];
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  return bestLag < 0 ? null : (60 * fps) / bestLag;
}

/**
 * True when two estimates are the same pulse counted at a different metrical level.
 *
 * Only powers of two are forgiven. Half- and double-time describe the same grid — beats still land
 * on beats, so warping is unharmed — whereas a 3:2 relation is a genuinely different grid and is
 * counted as the disagreement it is.
 */
function agreesWithin(candidate: number, reference: number, tolerance: number) {
  for (const ratio of [1, 2, 0.5, 4, 0.25]) {
    if (Math.abs((candidate * ratio) / reference - 1) <= tolerance) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ the long-lag ladder */

/** The autocorrelation of the whole (mean-removed) envelope at one integer lag. */
function autocorrelationAt(envelope: Float32Array, mean: number, lag: number) {
  let sum = 0;
  const limit = envelope.length - lag;
  for (let i = 0; i < limit; i += 1) sum += (envelope[i] - mean) * (envelope[i + lag] - mean);
  return limit > 0 ? sum / limit : 0;
}

/**
 * How much of the envelope a constant-tempo grid at this period actually explains.
 *
 * The autocorrelation at the period and its first few multiples, normalised by the envelope's own
 * variance: 1 would be a signal that repeats exactly every beat, 0 a signal in which the beat
 * period is no more special than any other spacing. This is the direct question — does a steady
 * grid describe this track — asked of the whole track at the refined period, rather than inferred
 * from how tall a peak looked inside one eight-second window.
 */
function pulseClarity(envelope: Float32Array, period: number, shouldStop: StopCheck) {
  const length = envelope.length;
  let mean = 0;
  for (let i = 0; i < length; i += 1) mean += envelope[i];
  mean /= length;
  let variance = 0;
  for (let i = 0; i < length; i += 1) {
    const d = envelope[i] - mean;
    variance += d * d;
  }
  variance /= length;
  if (!(variance > 0)) return 0;
  let total = 0;
  let counted = 0;
  for (let multiple = 1; multiple <= 4; multiple += 1) {
    if (shouldStop?.()) return 0;
    const lag = period * multiple;
    const floor = Math.floor(lag);
    if (floor < 1 || floor + 1 >= length) break;
    // The period is fractional, so the two neighbouring integer lags are interpolated between.
    const fraction = lag - floor;
    const low = autocorrelationAt(envelope, mean, floor);
    const high = autocorrelationAt(envelope, mean, floor + 1);
    total += (low * (1 - fraction) + high * fraction) / variance;
    counted += 1;
  }
  return counted ? Math.max(0, total / counted) : 0;
}

/**
 * Turn the coarse period into a precise one by measuring it across many beats at once.
 *
 * The autocorrelation of a pulse train peaks at every multiple of the period, and the peak near
 * `M` periods sits at `M · p`. Locating THAT peak to a tenth of a frame therefore locates `p` to a
 * tenth of a frame divided by `M`. So the ladder climbs `M` — as far as the current estimate's own
 * error allows without stepping onto the neighbouring lobe — and each rung pays for the next.
 *
 * A rung is only taken if its peak is genuinely a peak (above the mean of its neighbourhood, and
 * not against the edge of the search window). Material with no coherent pulse over that many bars
 * fails that test and the ladder simply stops, leaving the estimate at the precision it had earned
 * so far — which is the honest answer, not a failure.
 */
async function refinePeriod(envelope: Float32Array, coarsePeriod: number, fps: number, shouldStop: StopCheck) {
  let mean = 0;
  for (let i = 0; i < envelope.length; i += 1) mean += envelope[i];
  mean /= envelope.length;

  const maxLag = Math.min(Math.floor(envelope.length / 2), Math.round(MAX_LADDER_LAG_SEC * fps));
  let period = coarsePeriod;
  // The coarse lag grid quantises the period by half a frame; that, relative, is the error we start
  // from, plus slack for the tempo not being exactly on the grid.
  let relativeError = Math.max(0.5 / coarsePeriod, 0.005);
  let multiple = 1;

  for (let rung = 0; rung < 8; rung += 1) {
    // A rung reads the whole envelope at every lag in its window, so it is a slice like any other:
    // the pass yields before each one and answers a cancel there, which is what the file header
    // promises of every pass in this worker.
    if (shouldStop?.()) return null;
    await new Promise((resolve) => setTimeout(resolve, 0));
    const allowed = Math.floor(0.4 / relativeError);
    const half = Math.max(2, Math.round(period * 0.45));
    // The whole search window has to FIT under `maxLag`, not just its centre. A rung centred on the
    // last reachable lag gets its window clipped, so the peak sits against the edge, the edge guard
    // below reads that as "not a peak", and the ladder stops before it has refined anything.
    const next = Math.min(allowed, Math.floor((maxLag - half) / period));
    if (next <= multiple) break;
    multiple = next;
    const centre = multiple * period;
    const from = Math.max(1, Math.round(centre - half));
    const to = Math.min(maxLag, Math.round(centre + half));
    if (to - from < 2) break;

    let bestLag = -1;
    let bestValue = -Infinity;
    let total = 0;
    const values = new Float64Array(to - from + 1);
    for (let lag = from; lag <= to; lag += 1) {
      const value = autocorrelationAt(envelope, mean, lag);
      values[lag - from] = value;
      total += value;
      if (value > bestValue) {
        bestValue = value;
        bestLag = lag;
      }
    }
    // A rung that lands on the edge of its window is not a peak, it is the window cutting one off.
    if (bestLag <= from || bestLag >= to) break;
    if (!(bestValue > total / values.length)) break;

    const index = bestLag - from;
    const offset = parabolicOffset(values[index - 1], values[index], values[index + 1]);
    const refined = (bestLag + offset) / multiple;
    if (!Number.isFinite(refined) || refined <= 0) break;
    period = refined;
    relativeError = 0.15 / (multiple * period);
  }
  return period;
}

/* ------------------------------------------------------------------ the pass */

/** A tempo answer, with the two factors its confidence is the product of. */
export interface TempoResult {
  tempoBpm: number | null;
  confidence: number;
  detail: { agreement: number; pulse: number; coarseBpm: number } | null;
}

/** The tempo of decoded channels; null only when cancelled. */
export async function computeTempo(
  { channels, sampleRate }: { channels: Float32Array[]; sampleRate: number },
  { onProgress = null, shouldStop = null }: AnalysisHooks = {},
): Promise<TempoResult | null> {
  const none: TempoResult = { tempoBpm: null, confidence: 0, detail: null };
  const channelCount = channels?.length ?? 0;
  const frames = channelCount ? channels[0].length : 0;
  if (!frames || !(sampleRate > 0)) return none;
  if (frames / sampleRate < MIN_DURATION_SEC) return none;

  const mono = await toMonoAtAnalysisRate(channels, sampleRate, shouldStop);
  if (mono === null || shouldStop?.()) return null;
  // The onset envelope is the whole cost of this pass; the rest works on a 43 fps signal.
  const envelope = await computeOnsetEnvelope(mono.samples, mono.sampleRate, {
    shouldStop,
    onProgress: (fraction: number) => onProgress?.(fraction * 0.9),
  });
  if (envelope === null) return shouldStop?.() ? null : none;

  const fps = mono.sampleRate / HOP;
  const lagFrom = Math.max(1, Math.ceil((60 * fps) / MAX_BPM));
  const lagTo = Math.floor((60 * fps) / MIN_BPM);
  // The autocorrelation window is eight seconds where there are eight seconds to spare, but never
  // more than half the track: at the full length a short file yields ONE window, and one estimate
  // cannot agree or disagree with anything, so the pass below discards it. A six-second loop with a
  // machine pulse has a tempo, and this is what lets it say so.
  const windowFrames = Math.min(Math.floor(envelope.length / 2), Math.round(AC_SIZE_SEC * fps));
  if (lagTo <= lagFrom || windowFrames <= lagTo) return none;

  const priors = new Float64Array(lagTo - lagFrom + 1);
  for (let lag = lagFrom; lag <= lagTo; lag += 1) {
    const bpm = (60 * fps) / lag;
    const deviation = (Math.log2(bpm) - Math.log2(START_BPM)) / STD_BPM;
    priors[lag - lagFrom] = -0.5 * deviation * deviation;
  }
  const hann = new Float64Array(windowFrames);
  for (let i = 0; i < windowFrames; i += 1) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / windowFrames);

  const step = Math.max(1, Math.round(WINDOW_STEP_SEC * fps));
  const estimates = [];
  let window = 0;
  for (let from = 0; from + windowFrames <= envelope.length; from += step) {
    if (shouldStop?.()) return null;
    const estimate = estimateWindow(envelope, from, windowFrames, fps, lagFrom, lagTo, priors, hann);
    if (estimate) estimates.push(estimate);
    // The windows are cheap, but a long set has thousands of them; yield on the same cadence the
    // other passes use so a cancel is still answered inside a slice. Counted on the windows rather
    // than on the answers: a track where none of them resolves still has to reach the end.
    window += 1;
    if (window % 256 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  onProgress?.(0.95);
  if (estimates.length < 2) return none;

  // The backend's aggregation, verbatim: the median of the per-window tempi.
  const coarseBpm = median(estimates);
  if (coarseBpm === null || !(coarseBpm > 0)) return none;

  const agreement = estimates.filter((bpm) => agreesWithin(bpm, coarseBpm, AGREEMENT_TOLERANCE)).length / estimates.length;

  const period = await refinePeriod(envelope, (60 * fps) / coarseBpm, fps, shouldStop);
  if (period === null || shouldStop?.()) return null;
  const refinedBpm = (60 * fps) / period;
  // The ladder may only sharpen the coarse answer, never replace it. If it has wandered off the
  // starting estimate it has locked onto a different lobe, and the coarse answer is the honest one.
  const tempoBpm = Math.abs(refinedBpm / coarseBpm - 1) <= 0.08 ? refinedBpm : coarseBpm;
  const pulse = pulseClarity(envelope, (60 * fps) / tempoBpm, shouldStop);
  if (shouldStop?.()) return null;

  const confidence = agreement * clamp01((pulse - PULSE_NONE) / (PULSE_FULL - PULSE_NONE));
  onProgress?.(1);
  // Both factors travel with the answer. A number that decides whether a feature works at all
  // should be auditable, and the tests pin each factor rather than only their product.
  const detail = {
    agreement: Math.round(agreement * 1000) / 1000,
    pulse: Math.round(pulse * 1000) / 1000,
    coarseBpm: Math.round(coarseBpm * 1000) / 1000,
  };
  const scored = { confidence: Math.round(confidence * 1000) / 1000, detail };
  if (!(confidence >= CONFIDENCE_FLOOR)) return { tempoBpm: null, ...scored };
  if (!(tempoBpm >= MIN_BPM && tempoBpm <= MAX_BPM)) return { tempoBpm: null, ...scored };
  // Three decimals is far past what any grid can hear and keeps the stored value from carrying a
  // tail of floating-point noise.
  return { tempoBpm: Math.round(tempoBpm * 1000) / 1000, ...scored };
}

export const TEMPO_CONFIDENCE_FLOOR = CONFIDENCE_FLOOR;
