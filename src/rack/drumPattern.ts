// A Drum Sequencer's pattern as stored on its rack slot (RackSlot.pattern): its limits and its
// normalizer. Pure and dependency-free: the note layer's drum player imports the limits too.

import type { DrumHit, DrumPattern } from './types';

/** Voices and beats, at most (2 × 16 pads). */
export const MAX_VOICES = 32;
/** Steps in a bar (16ths of 4/4). */
export const STEPS_PER_BAR = 16;
/** A module's hits, at most: what a saved Orbiter and one room message carry. */
export const MAX_DRUM_HITS = 16384;
export const BEAT_BARS = Object.freeze([1, 2, 4, 8] as const);
/** A beat's name, at most (characters). */
export const BEAT_NAME_LENGTH = 12;
/** A hit's tune, at most, either way (semitones). */
export const MAX_TUNE = 48;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const num = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * A pattern as stored: hits clamped into range, sorted by (voice, step), one per cell; at most
 * {@link MAX_DRUM_HITS}, the earliest beats first; a beat's name trimmed and cut to {@link BEAT_NAME_LENGTH}. Idempotent. Hits past a beat's length or the pads'
 * voices are kept (a longer beat or more pads brings them back).
 */
export function normalizeDrumPattern(input: unknown): DrumPattern {
  const raw = input as { beats?: unknown } | null;
  const beats = Array.isArray(raw?.beats) ? raw!.beats.slice(0, MAX_VOICES) : [];
  let budget = MAX_DRUM_HITS;
  return {
    v: 1,
    beats: beats.map((beat) => {
      const b = beat as { bars?: unknown; hits?: unknown; name?: unknown } | null;
      const name = typeof b?.name === 'string' ? b.name.trim().slice(0, BEAT_NAME_LENGTH).trim() : '';
      const bars = (BEAT_BARS as readonly number[]).includes(Number(b?.bars)) ? Number(b!.bars) as 1 | 2 | 4 | 8 : 1;
      const cells = new Map<number, DrumHit>();
      for (const h of Array.isArray(b?.hits) ? b!.hits : []) {
        if (!Array.isArray(h)) continue;
        const voice = Math.round(num(h[0], -1));
        const step = Math.round(num(h[1], -1));
        if (voice < 0 || voice >= MAX_VOICES || step < 0 || step >= 8 * STEPS_PER_BAR) continue;
        const hit: DrumHit = [
          voice, step,
          clamp(Math.round(num(h[2], 100)), 1, 127),
          clamp(Math.round(num(h[3], 100)), 0, 100),
          clamp(Math.round(num(h[4], 1)), 1, 4),
          clamp(Math.round(num(h[5], 0)), -50, 50),
        ];
        // A tune (semitones from the voice's note, a hit recorded from Tunings) only when it has one.
        const tune = clamp(Math.round(num(h[6], 0)), -MAX_TUNE, MAX_TUNE);
        if (tune) hit.push(tune);
        cells.set(voice * 1024 + step, hit);
      }
      const hits = [...cells.entries()].sort((x, y) => x[0] - y[0]).map(([, hit]) => hit);
      const kept = hits.slice(0, Math.max(0, budget));
      budget -= kept.length;
      return name ? { bars, hits: kept, name } : { bars, hits: kept };
    }),
  };
}


/** The Drum Sequencer's module id on a rack slot. */
export const DRUM_SEQUENCER_ID = 'ps.drumSequencer';

/**
 * Where the playing beat, the beat before it and each strip started: steps of one session's
 * transport. Stored (a saved Orbiter, a preset) they would point into another session's: an Orbiter
 * reopened at step 0 with the beat switched at step 5 000 would play the beat before until then.
 */
const ANCHORS = ['beatAt', 'beatPrev', 'beatPrevAt', 'fx1At', 'fx2At', 'beatRollAt', 'muteAt'] as const;

/** A voice's mute key, `mute01` … `mute32`. */
const MUTE_KEY = /^mute\d\d$/;

/**
 * A Drum Sequencer's values at rest: the beat from step 0, nothing waiting, the strips anchored at 0;
 * and its mutes as the switches they are ('off' / 'on'), where the first racks held them as 0 / 1.
 */
export function restingDrumParams<T extends Record<string, unknown>>(params: T): T {
  const numericMutes = Object.keys(params).filter((key) => MUTE_KEY.test(key) && typeof params[key] === 'number');
  if (!numericMutes.length && !ANCHORS.some((key) => key in params)) return params;
  const out: Record<string, unknown> = { ...params };
  for (const key of ANCHORS) delete out[key];
  for (const key of numericMutes) out[key] = (params[key] as number) > 0 ? 'on' : 'off';
  return out as T;
}
