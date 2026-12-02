/**
 * The audio drops of the last minute, read live from the output: how often, and for how long, it ran
 * dry (`AudioContext.playbackStats`, Chromium only). Clicks and crackles a module-weight estimate can
 * never show. Where the browser does not count them (Safari, Firefox) the reading is null, never zero.
 *
 * Sampled on each read (the meter reads once a second): the window keeps the cumulative counts it saw
 * and answers the difference against the oldest one still inside the minute.
 */
import { peekAudioContext } from './audioContextBoot';

/** How far back a reading looks. */
export const DROPS_WINDOW_MS = 60_000;

interface PlaybackStats {
  underrunDuration: number;
  underrunEvents: number;
}

export interface AudioDrops {
  /** Times the output ran dry in the window. */
  events: number;
  /** How long it was dry in all, in ms. */
  ms: number;
  /** How much of the window the reading covers (it starts short, just after the page opens). */
  overMs: number;
}

interface Sample {
  at: number;
  events: number;
  seconds: number;
}

const statsOf = (context: AudioContext | null): PlaybackStats | null =>
  ((context as (AudioContext & { playbackStats?: PlaybackStats }) | null)?.playbackStats) ?? null;

export function createAudioDrops(getContext: () => AudioContext | null = peekAudioContext) {
  const samples: Sample[] = [];
  return {
    /** The drops in the last minute, or null where the browser counts none (or nothing plays yet). */
    read(nowMs: number = performance.now()): AudioDrops | null {
      const stats = statsOf(getContext());
      if (!stats) return null;
      // Only samples inside the minute count: after a long gap (a tab in the background reads seldom)
      // the window starts again at this one rather than stretching back past the minute.
      while (samples.length > 0 && nowMs - samples[0].at > DROPS_WINDOW_MS) samples.shift();
      samples.push({ at: nowMs, events: stats.underrunEvents, seconds: stats.underrunDuration });
      const first = samples[0];
      return {
        events: Math.max(0, stats.underrunEvents - first.events),
        ms: Math.max(0, Math.round((stats.underrunDuration - first.seconds) * 1000)),
        overMs: nowMs - first.at,
      };
    },
  };
}
