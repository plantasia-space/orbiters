// What a rack slot's `pattern` holds, by its module (a Drum Sequencer's beats, a Step Sequencer's
// patterns), and a rack as it is stored: every sequencer at rest. Kept apart from drumPattern.ts, which
// the note layer's drum player imports and must stay dependency-free.

import type { DrumPattern, RackBody, RackDimension, RackRecord, SlotPattern } from './types';
import { DRUM_SEQUENCER_ID, normalizeDrumPattern, restingDrumParams } from './drumPattern';
import { restingClipSet } from './clipSet';
import { STEP_SEQUENCER_ID, isStepPatterns, normalizeStepPatterns, restingStepParams } from './stepPatterns';

/** A slot's content as a Drum Sequencer's beats, or undefined (none, or another module's). */
export const drumPatternOf = (content: SlotPattern | null | undefined): DrumPattern | undefined =>
  (content && !isStepPatterns(content) ? content : undefined);

/** A slot's content as stored, by its module: a Step Sequencer's patterns, else a Drum Sequencer's beats. */
export const normalizeSlotPattern = (moduleId: string, content: unknown): SlotPattern =>
  (moduleId === STEP_SEQUENCER_ID ? normalizeStepPatterns(content) : normalizeDrumPattern(content));

/** A slot's values at rest, by its module: no anchor of one session's transport is stored. */
export function restingSlotParams<T extends Record<string, unknown>>(moduleId: string, params: T): T {
  if (moduleId === DRUM_SEQUENCER_ID) return restingDrumParams(params);
  if (moduleId === STEP_SEQUENCER_ID) return restingStepParams(params);
  return params;
}

/**
 * A body as it is stored: every Drum Sequencer and Step Sequencer at rest, and every clip set (the same
 * object when nothing changes).
 */
export function restingBody<B extends RackBody | null>(b: B): B {
  if (!b) return b;
  let changed = false;
  const dimensions = b.dimensions.map((dimension) => {
    const slots = dimension.sound.rack;
    const rack = slots.some((slot) => slot.moduleId === DRUM_SEQUENCER_ID || slot.moduleId === STEP_SEQUENCER_ID)
      ? slots.map((slot) => {
        const params = restingSlotParams(slot.moduleId, slot.params);
        return params === slot.params ? slot : { ...slot, params };
      })
      : slots;
    const clips = dimension.sound.clips && restingClipSet(dimension.sound.clips);
    if (clips === dimension.sound.clips && rack.every((slot, i) => slot === slots[i])) return dimension;
    changed = true;
    return { ...dimension, sound: { ...dimension.sound, rack, ...(clips ? { clips } : {}) } } as RackDimension;
  });
  return changed ? { ...b, dimensions } : b;
}

/**
 * A rack as it is stored: every sequencer at rest (the same object when there is none). Runs where
 * a rack crosses the storage boundary (saved, read back, made a preset), never on the live one.
 */
export function restingRack<R extends RackRecord | null>(rack: R): R {
  if (!rack) return rack;
  const { world, moon, star } = rack.bodies;
  const bodies = { world: restingBody(world), moon: restingBody(moon), star: restingBody(star) };
  return bodies.world === world && bodies.moon === moon && bodies.star === star ? rack : { ...rack, bodies } as R;
}
