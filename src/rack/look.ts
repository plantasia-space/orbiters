// The look a body's dimension shows, and the edits that change it. The record holds the tied look;
// a dimension may untie its Panel and keep its own copy (`visual.look`). Pure, like
// everything under src/rack/.

import type { BodyKey, DimensionId } from './constants';
import type { DimensionLook, LookPanel, RackBody, RackDimension, RackLook, RackRecord } from './types';

/** A new look: the default theme, nothing of its own. */
export function defaultLook(): RackLook {
  return { panel: { theme: null, colors: {}, fonts: {} } };
}

/** The parts of a look a dimension may untie. */
export const LOOK_PARTS = Object.freeze(['panel'] as const);
export type LookPart = (typeof LOOK_PARTS)[number];
export type LookPartValue<P extends LookPart> = RackLook[P];

const dimensionIn = (record: RackRecord, body: BodyKey, id: DimensionId): RackDimension | null =>
  record.bodies[body]?.dimensions.find((d) => d.id === id) ?? null;

/** The look a dimension shows: its own part where it has one, the record's elsewhere. */
export function lookOf(record: RackRecord, body: BodyKey, id: DimensionId): RackLook {
  const own = dimensionIn(record, body, id)?.visual.look;
  return { panel: own?.panel ?? record.look.panel };
}

/** Whether the dimension keeps its own `part` (untied) instead of the record's. */
export function isUntied(record: RackRecord, body: BodyKey, id: DimensionId, part: LookPart): boolean {
  return !!dimensionIn(record, body, id)?.visual.look?.[part];
}

/** Whether any part of the dimension's look is its own (the dimension ladder marks it). */
export function hasOwnLook(record: RackRecord, body: BodyKey, id: DimensionId): boolean {
  return LOOK_PARTS.some((part) => isUntied(record, body, id, part));
}

/** The record with one dimension's own look replaced (null: none left, the dimension is tied). */
function withOwnLook(record: RackRecord, body: BodyKey, id: DimensionId, look: DimensionLook | null): RackRecord {
  const current = record.bodies[body];
  if (!current) return record;
  const dimensions = current.dimensions.map((d) => {
    if (d.id !== id) return d;
    const { look: _old, ...visual } = d.visual;
    return { ...d, visual: look?.panel ? { ...visual, look } : visual };
  });
  return { ...record, bodies: { ...record.bodies, [body]: { ...current, dimensions } as RackBody } };
}

/**
 * The record with `part` of the look a dimension shows set to `value`: its own copy when that part is
 * untied, else the tied look every tied dimension shows.
 */
export function withLookPart<P extends LookPart>(record: RackRecord, body: BodyKey, id: DimensionId, part: P, value: LookPartValue<P>): RackRecord {
  if (!isUntied(record, body, id, part)) return { ...record, look: { ...record.look, [part]: value } };
  const own = dimensionIn(record, body, id)!.visual.look!;
  return withOwnLook(record, body, id, { ...own, [part]: value });
}

/**
 * Tie or untie one part of a dimension's look. Untying copies the tied look to edit; tying drops the
 * dimension's own copy, which is lost.
 */
export function withTie(record: RackRecord, body: BodyKey, id: DimensionId, part: LookPart, tied: boolean): RackRecord {
  const dimension = dimensionIn(record, body, id);
  if (!dimension || tied === !isUntied(record, body, id, part)) return record;
  const { [part]: _dropped, ...rest } = dimension.visual.look ?? {};
  const next: DimensionLook = tied ? rest : { ...rest, [part]: structuredCopy(record.look[part]) };
  return withOwnLook(record, body, id, next);
}

/** A part's copy, so the untied one never shares an object with the tied one. */
function structuredCopy<T extends LookPanel>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
