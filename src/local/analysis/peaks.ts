/**
 * @file src/local/analysis/peaks.ts
 * @description Waveform peaks in the exact JSON shape the backend's `audiowaveform` emits.
 *
 * The stage draws hosted tracks from `audiowaveform -o out.json --pixels-per-second 20 --bits 8`
 * (spore `audioProcess.js`), through `peaksFromWaveformData` in the design lib. A local file has to
 * produce the SAME document so the same code draws it — version 2, one channel, 8-bit min/max
 * pairs — rather than a second waveform format with a second renderer.
 *
 * `audiowaveform` mixes to one channel by taking the lowest minimum and the highest maximum across
 * channels for each pixel, and scales 16-bit samples to 8-bit by dropping the low byte. Both are
 * reproduced here from float samples.
 *
 * Pure and chunked: `computePeaks` walks the audio in slices and yields between them, so a worker
 * running it can report progress and honour a cancel between slices.
 */

const INT16_MAX = 32767;

/** Samples per pixel for a sample rate at the backend's resolution. */
export function samplesPerPixel(sampleRate: number, pixelsPerSecond: number): number {
  return Math.max(1, Math.round(sampleRate / pixelsPerSecond));
}

function toInt8(sample: number): number {
  // 16-bit scale first, then the byte drop audiowaveform does (`sample >> 8`), floored like C's
  // arithmetic shift on negatives.
  const int16 = Math.max(-INT16_MAX - 1, Math.min(INT16_MAX, Math.round(sample * INT16_MAX)));
  return int16 >> 8;
}

/** The audiowaveform v2 document the stage draws. */
export interface PeaksDocument {
  version: 2;
  channels: 1;
  sample_rate: number;
  samples_per_pixel: number;
  bits: number;
  length: number;
  data: number[];
}

/** Hooks a chunked analysis step reports through and is stopped by. */
export interface AnalysisHooks {
  onProgress?: ((fraction: number) => void) | null;
  shouldStop?: (() => boolean) | null;
}

/**
 * Build the peaks document from decoded channels: the audiowaveform v2 document, or null when stopped.
 */
export async function computePeaks(
  { channels, sampleRate, pixelsPerSecond, bits }: { channels: Float32Array[]; sampleRate: number; pixelsPerSecond: number; bits: number },
  { onProgress = null, shouldStop = null, yieldEveryPixels = 400 }: AnalysisHooks & { yieldEveryPixels?: number } = {},
): Promise<PeaksDocument | null> {
  const channelCount = channels?.length ?? 0;
  const frames = channelCount ? channels[0].length : 0;
  const perPixel = samplesPerPixel(sampleRate, pixelsPerSecond);
  const length = Math.ceil(frames / perPixel);
  const data = new Array<number>(length * 2);

  for (let pixel = 0; pixel < length; pixel += 1) {
    const start = pixel * perPixel;
    const end = Math.min(frames, start + perPixel);
    let min = Infinity;
    let max = -Infinity;
    for (let c = 0; c < channelCount; c += 1) {
      const samples = channels[c];
      for (let k = start; k < end; k += 1) {
        const v = samples[k];
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    data[pixel * 2] = toInt8(min);
    data[pixel * 2 + 1] = toInt8(max);
    if (pixel % yieldEveryPixels === yieldEveryPixels - 1) {
      if (shouldStop?.()) return null;
      onProgress?.(end / frames);
      // Yield so the caller's message loop runs (progress out, cancel in).
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  onProgress?.(1);

  return {
    version: 2,
    channels: 1,
    sample_rate: sampleRate,
    samples_per_pixel: perPixel,
    bits,
    length,
    data,
  };
}
