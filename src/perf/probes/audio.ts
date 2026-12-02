/**
 * @file src/perf/probes/audio.ts
 * @description The audio device's health while the page runs: the output's missed deadlines
 * (`AudioContext.playbackStats`: underrun events and their duration, Chromium), the render thread's
 * load where the browser offers it (`renderCapacity`), and the context's latencies.
 *
 * Read from the app's one native context. What the browser does not offer the snapshot reports as
 * null, never as zero.
 */
import { getAudioContext } from '../../audio/audioContextBoot';
import { perfOnReset, perfReader, perfSample } from '../perf';

interface CapacityEvent extends Event {
  averageLoad: number;
  peakLoad: number;
  underrunRatio: number;
}

interface RenderCapacity extends EventTarget {
  start(options?: { updateInterval?: number }): void;
}

/** Chromium's `AudioPlaybackStats`: cumulative since the context started. */
interface PlaybackStats {
  underrunDuration: number;
  underrunEvents: number;
  totalDuration: number;
  averageLatency: number;
  maximumLatency: number;
}

type Native = AudioContext & { renderCapacity?: RenderCapacity; playbackStats?: PlaybackStats };

function nativeContext(): Native | null {
  try {
    return getAudioContext() as Native | null;
  } catch {
    return null;
  }
}

let watched: Native | null = null;
/** The playback statistics when the window started: a window reports what happened in it. */
let atReset: PlaybackStats | null = null;

const readStats = (native: Native | null): PlaybackStats | null => {
  const stats = native?.playbackStats;
  return stats ? { underrunDuration: stats.underrunDuration, underrunEvents: stats.underrunEvents, totalDuration: stats.totalDuration, averageLatency: stats.averageLatency, maximumLatency: stats.maximumLatency } : null;
};

function watch(): void {
  const native = nativeContext();
  atReset = readStats(native);
  if (!native || native === watched || !native.renderCapacity) return;
  watched = native;
  native.renderCapacity.addEventListener('update', (event) => {
    const e = event as CapacityEvent;
    perfSample('audio.load.avg', e.averageLoad);
    perfSample('audio.load.peak', e.peakLoad);
    perfSample('audio.underrunRatio', e.underrunRatio);
  });
  native.renderCapacity.start({ updateInterval: 1 });
}

const ms = (seconds: number) => Math.round(seconds * 10000) / 10;

export function installAudioProbe(): void {
  watch();
  perfOnReset(watch);
  perfReader('audio', () => {
    const native = nativeContext();
    const stats = readStats(native);
    return {
      state: native?.state ?? null,
      sampleRate: native?.sampleRate ?? null,
      baseLatencyMs: native ? ms(native.baseLatency) : null,
      outputLatencyMs: native && 'outputLatency' in native ? ms(native.outputLatency) : null,
      renderCapacity: !!native?.renderCapacity,
      // In this window: how often, and for how long, the output ran dry.
      underrunEvents: stats && atReset ? stats.underrunEvents - atReset.underrunEvents : null,
      underrunMs: stats && atReset ? ms(stats.underrunDuration - atReset.underrunDuration) : null,
      playedMs: stats && atReset ? ms(stats.totalDuration - atReset.totalDuration) : null,
      averageLatencyMs: stats ? ms(stats.averageLatency) : null,
      maximumLatencyMs: stats ? ms(stats.maximumLatency) : null,
    };
  });
}
