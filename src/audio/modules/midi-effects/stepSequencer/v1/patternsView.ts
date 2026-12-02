/**
 * The step sequencer's 16 patterns as its surface and its screen show them, and what a tap on one
 * writes. Pure: from the slot's values (the pattern that plays), its stored patterns
 * (src/rack/stepPatterns.ts) and the transport.
 */
import type { ParamValues } from '../../../../../rack/types';
import {
  PATTERN_AT_PARAM, PATTERN_COUNT, PATTERN_NEXT_PARAM, STEP_COUNT, patternAt, patternEdited, patternKey, patternName, patternValues,
  playingPattern, queuedPattern, storedValues, type PatternValues, type StepPatterns,
} from '../../../../../rack/stepPatterns';
import { beatsLeft, launchPlan, type LaunchClock } from './launch';

/** One step of a pattern's ring: it plays, and how far its spoke reaches (0 … 1, the higher the longer). */
export interface RingStep { on: boolean; level: number }

export type PadState = 'playing' | 'queued' | 'idle' | 'empty';

export interface PatternPadView {
  number: number;
  /** Its own name, if it has one. */
  name?: string;
  state: PadState;
  /** The playing pattern was edited since it was stored. */
  edited?: boolean;
  steps: RingStep[];
}

export interface PatternsView {
  playing: number;
  /** The pattern waiting for the launch grid, the beat it starts on and the beats left. */
  queued: { pattern: number; at: number; beats: number } | null;
  edited: boolean;
  pads: PatternPadView[];
  /** "3 Walk up": the playing pattern's number and name. */
  name: string;
  /** "3 Walk up plays, edited": the accented part of the status line. */
  plays: string;
  /** "5 Night bass in 2 beats", or '' with nothing waiting. */
  waits: string;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const mod = (a: number, n: number) => ((a % n) + n) % n;

/**
 * One pass of a pattern's loop, a step each from its Start: on, and its note's height (an octave
 * under the root short, three above long, as the Orbit draws them).
 */
export function ringSteps(values: PatternValues): RingStep[] {
  const start = Math.round(values.start) - 1;
  const length = Math.max(1, Math.round(values.length));
  return Array.from({ length }, (_, j) => {
    const i = mod(start + j, STEP_COUNT);
    const height = values[patternKey('note', i)] + 12 * values[patternKey('oct', i)];
    return { on: values[patternKey('on', i)] > 0, level: 0.15 + 0.8 * clamp01((height + 12) / 48) };
  });
}

/** "3 Walk up": a pattern's number, then its name when it has one. */
const numbered = (content: StepPatterns | null | undefined, n: number): string => {
  const name = content?.patterns[n - 1]?.name;
  return name ? `${n} ${name}` : patternName(content, n);
};

export function patternsView(content: StepPatterns | null | undefined, values: ParamValues, clock?: LaunchClock | null): PatternsView {
  const playing = playingPattern(values);
  const waiting = queuedPattern(values);
  const edited = patternEdited(content, values);
  const live = patternValues(values);
  const pads = Array.from({ length: PATTERN_COUNT }, (_, k): PatternPadView => {
    const n = k + 1;
    const stored = content ? patternAt(content, n) : null;
    const name = stored?.name;
    if (n === playing) return { number: n, ...(name ? { name } : {}), state: 'playing', edited, steps: ringSteps(live) };
    const state: PadState = waiting?.pattern === n ? 'queued' : stored ? 'idle' : 'empty';
    return { number: n, ...(name ? { name } : {}), state, steps: stored ? ringSteps(storedValues(stored)) : [] };
  });
  const beats = waiting ? beatsLeft(waiting.at, clock) : 0;
  return {
    playing,
    queued: waiting ? { ...waiting, beats } : null,
    edited,
    pads,
    name: numbered(content, playing),
    plays: `${numbered(content, playing)} plays${edited ? ', edited' : ''}`,
    waits: waiting ? `${numbered(content, waiting.pattern)} ${waiting.at > 0 && clock?.running ? `in ${beats} beat${beats === 1 ? '' : 's'}` : 'next'}` : '',
  };
}

/**
 * What a tap on pattern n writes into the slot's values, or null (nothing to do). The switch itself
 * is made where the launch is heard (the pattern's values, and which one plays, once its beat comes):
 * a tap only names the pattern and its beat, so every peer that hears it makes the same switch.
 *
 * - A pattern waiting: tapping it, or the one that plays, takes the switch back.
 * - The pattern that plays, edited: its stored state comes back. Not edited: nothing.
 * - Any other: it waits for the launch grid's next boundary, or (stopped, the grid off, or Shift
 *   flipping the grid) switches at once: beat 0.
 */
export function pickPattern(content: StepPatterns | null | undefined, values: ParamValues, n: number, clock: LaunchClock | null | undefined, shift: boolean): ParamValues | null {
  const playing = playingPattern(values);
  const waiting = queuedPattern(values);
  if (waiting && (n === playing || n === waiting.pattern)) return { [PATTERN_NEXT_PARAM]: 0 };
  if (n === playing && !patternEdited(content, values)) return null;
  return { [PATTERN_NEXT_PARAM]: n, [PATTERN_AT_PARAM]: launchPlan(clock, shift).at ?? 0 };
}
