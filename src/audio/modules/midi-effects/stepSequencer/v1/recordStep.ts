/**
 * A note played into a Step Sequencer while it records: the step it lands on and the values it writes.
 * A step holds no offset, so a note goes into the nearest step, as the sequencer reads that step (each
 * lane at its own place: the lanes loop on their own lengths). The step keeps the last note played
 * into it. Its pitch is kept in semitones above the root, as a step stores it: the sequencer plays it
 * in its scale.
 */
import type { ParamValues } from '../../../../../rack/types';
import { clampTo as clamp } from '../../../../../rack/guards';
import { STEP_FIELD_RANGE, patternKey } from '../../../../../rack/stepPatterns';
import { stepEvent, stepFraction, tonalityInUse, type Bar, type StepContext } from './steps';

/** Another dimension's clock, when it steps the sequencer: its last hit (the step), its beat and its span. */
export type StepClock = { count: number; beat: number; span: number } | null | undefined;

/** A step's length in beats at the sequencer's rate. */
export function stepBeats(values: ParamValues, bar?: Bar): number {
  const { n, d } = stepFraction(Number(values.rate), bar);
  return n / d;
}

/**
 * The step nearest `heard` (beats from 0, as heard), counted as the sequencer counts them: from beat 0
 * at its rate, or by the hits of the dimension that clocks it.
 */
export function nearestStep(values: ParamValues, heard: number, bar?: Bar, clock?: StepClock): number {
  const x = clock && clock.span > 0 ? clock.count + (heard - clock.beat) / clock.span : heard / stepBeats(values, bar);
  // With Swing every second step sounds late (up to half a step): the nearest step as it is heard.
  const swing = clamp(Number(values.swing) || 0, 0, 100) / 200;
  const heardAt = (s: number) => s + (s % 2 === 1 ? swing : 0);
  let best = Math.max(0, Math.floor(x) - 1);
  for (let s = best + 1; s <= Math.floor(x) + 1; s += 1) if (Math.abs(heardAt(s) - x) < Math.abs(heardAt(best) - x)) best = s;
  return Math.max(0, best);
}

/** Step `s` turned on, playing `pitch` at `velocity` (1 … 127): the values to write. */
export function noteIntoStep(values: ParamValues, context: StepContext, s: number, pitch: number, velocity: number): Record<string, number> {
  const { stored } = stepEvent(values, s, context);
  const { root } = tonalityInUse(values, context.tonality);
  const shift = Math.round(Number(values.octaveShift) || 0);
  const rel = pitch - 60 - root - 12 * shift;
  const oct = clamp(Math.floor(rel / 12), STEP_FIELD_RANGE.oct.min, STEP_FIELD_RANGE.oct.max);
  // Past the octaves a step reaches, the note folds by octaves: it keeps its pitch class.
  let note = rel - 12 * oct;
  while (note > STEP_FIELD_RANGE.note.max) note -= 12;
  while (note < STEP_FIELD_RANGE.note.min) note += 12;
  return {
    [patternKey('on', stored.pitch)]: 1,
    [patternKey('note', stored.pitch)]: note,
    [patternKey('oct', stored.oct)]: oct,
    [patternKey('vel', stored.vel)]: clamp(Math.round(velocity), STEP_FIELD_RANGE.vel.min, STEP_FIELD_RANGE.vel.max),
  };
}

/**
 * Step `s` held `beats` long: its length, in steps (a quarter step at least, as the lane holds it), so
 * that with the sequencer's Gate it plays as long as it was held.
 */
export function lengthOfStep(values: ParamValues, context: StepContext, s: number, beats: number, bar?: Bar, clock?: StepClock): Record<string, number> {
  const { stored } = stepEvent(values, s, context);
  const { min, max, step } = STEP_FIELD_RANGE.len;
  const gate = Math.max(1, Number(values.gate) || 100) / 100;
  const span = clock && clock.span > 0 ? clock.span : stepBeats(values, bar);
  const steps = Math.round(beats / span / gate / step) * step;
  return { [patternKey('len', stored.len)]: clamp(steps, min, max) };
}
