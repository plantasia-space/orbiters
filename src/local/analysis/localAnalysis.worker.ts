/**
 * @file src/local/analysis/localAnalysis.worker.ts
 * @description The analysis worker: decoded audio in, peaks, tempo and loudness out, never on
 * the thread that renders sound.
 *
 * The main thread decodes (`decodeAudioData` runs in the browser's own decoder pool, not on the
 * audio rendering thread) and TRANSFERS the channel buffers here; everything CPU-bound — the peak
 * scan, the tempo estimate, the K-weighted loudness, the 4× true-peak search — runs in this worker.
 * Peaks go back first, on their own message, because they are all a stage needs to draw and play:
 * the entry is stageable from that moment.
 *
 * Then tempo, also on its own message, and only then loudness. That order is deliberate and it is
 * about the gap, not the arithmetic. Loudness is by far the longest pass — on a seven-minute track
 * it is roughly ten times the tempo pass — and until a tempo exists the deck refuses to warp at all.
 * Sending tempo second puts it in the release payload seconds after the card becomes stageable
 * rather than tens of seconds after, so the window in which a file can be staged and not warp is as
 * short as the work allows. (It cannot be closed here, only narrowed: peaks land first by design.
 * The library closes it by handing a late tempo to any voice already playing the entry.)
 *
 * Every pass yields between slices, so a `cancel` for the running job is honoured within a slice.
 */
import { computePeaks } from './peaks';
import { computeLoudness } from './loudness';
import { computeTempo } from './tempo';
import { computePlaybackGain } from './playbackGain';

/** What the queue sends: one file's decoded channels to analyse, or a cancel for one. */
export type AnalysisRequest =
  | { type: 'analyse'; id: string; channels: Float32Array[]; sampleRate: number; pixelsPerSecond: number; bits: number }
  | { type: 'cancel'; id: string };

const cancelled = new Set<string>();

self.onmessage = async (event: MessageEvent<AnalysisRequest | null>) => {
  const message = (event.data || {}) as AnalysisRequest;
  if (message.type === 'cancel') {
    cancelled.add(message.id);
    return;
  }
  if (message.type !== 'analyse') return;
  const { id, channels, sampleRate, pixelsPerSecond, bits } = message;
  const shouldStop = () => cancelled.has(id);
  const frames = channels?.[0]?.length ?? 0;
  const durationSec = sampleRate > 0 ? frames / sampleRate : 0;
  try {
    const peaks = await computePeaks(
      { channels, sampleRate, pixelsPerSecond, bits },
      { shouldStop, onProgress: (fraction) => self.postMessage({ type: 'progress', id, phase: 'peaks', fraction }) },
    );
    if (!peaks) {
      self.postMessage({ type: 'cancelled', id });
      return;
    }
    self.postMessage({ type: 'coarse', id, peaks, durationSec });
    const tempo = await computeTempo(
      { channels, sampleRate },
      { shouldStop, onProgress: (fraction) => self.postMessage({ type: 'progress', id, phase: 'tempo', fraction }) },
    );
    if (!tempo) {
      self.postMessage({ type: 'cancelled', id });
      return;
    }
    // `tempoBpm` is null whenever the estimate did not clear its confidence floor. That absence is
    // the answer, not a failure, and it is forwarded as one: the resolver already treats a track
    // with no tempo as a track with no grid.
    self.postMessage({ type: 'tempo', id, tempoBpm: tempo.tempoBpm });
    const loudness = await computeLoudness(
      { channels, sampleRate },
      { shouldStop, onProgress: (fraction) => self.postMessage({ type: 'progress', id, phase: 'loudness', fraction }) },
    );
    if (!loudness) {
      self.postMessage({ type: 'cancelled', id });
      return;
    }
    const gain = computePlaybackGain(loudness.integratedLufs, loudness.truePeakDb);
    self.postMessage({ type: 'done', id, durationSec, loudness: { ...loudness, ...gain } });
  } catch (error) {
    self.postMessage({ type: 'error', id, message: (error as Error | null)?.message || String(error) });
  } finally {
    cancelled.delete(id);
  }
};
