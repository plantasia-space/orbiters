/**
 * @file src/rack/bodies.ts
 * @description The Moon and the Star as bodies an Orbiter may not have: it is the World alone until its
 * author adds a Moon or a Star, and a body with nothing in it is not there (not offered in play, not
 * released).
 *
 * Record-level only (no module catalog), so the play loader can read it without the Studio.
 */
import { AXIS_KEYS, DIMENSION_IDS, SEND_DIMENSIONS, isChannel, sendKey, type DimensionId } from './constants';
import { normalizeRack } from './normalize';
import type { RackBody, RackDimension, RackRecord } from './types';

// ─── Empty ─────────────────────────────────────────────────────────────────────────────────────

/** A Moon or a Star as it comes: its I on and empty (a Moon's with its Channel, once read), II and III off. */
export function emptyBody() {
  return { dimensions: [{ id: 'I' }, { id: 'II', enabled: false }, { id: 'III', enabled: false }] };
}

/** The bodies an Orbiter may go without. */
export const OPTIONAL_BODIES = Object.freeze(['moon', 'star'] as const);
export type OptionalBody = (typeof OPTIONAL_BODIES)[number];

/**
 * A Moon or Star dimension with nothing in it: no sound module but its Channel, no visual module, and
 * no knob or toggle mapped. Play has nothing to offer there.
 */
export function isUnusedDimension(dimension: RackDimension): boolean {
  return !dimension.sound.rack.some((slot) => !isChannel(slot))
    && !dimension.visual.rack.length
    && !AXIS_KEYS.some((axis) => dimension.axes[axis].mappings.length > 0)
    && !dimension.toggles.some((line) => AXIS_KEYS.some((axis) => line[axis].mappings.length > 0));
}

/**
 * A Moon or Star with nothing in it: every dimension unused, on or off (an off one keeps what it holds).
 * The Main mix is the Orbiter's, so it never keeps a Star.
 */
export function isEmptyBody(body: RackBody | null | undefined): boolean {
  return !!body && body.dimensions.every(isUnusedDimension);
}

/**
 * The record without the Moon or the Star, read again (null for an unreadable one): the Star's mappings
 * onto the Moon's axes go with the Moon, and so do the World Channels' sends to it and what drove them.
 * Every removal goes through here (the Studio's, a load's, a release's).
 */
export function withoutBody(rack: RackRecord, body: OptionalBody): RackRecord | null {
  const bodies: Record<string, unknown> = { ...rack.bodies, [body]: null };
  if (body === 'moon') bodies.world = withoutMoonSends(rack.bodies.world);
  return normalizeRack({ ...rack, bodies });
}

/** The World without its sends to the Moon: each Channel's send levels back to off, the mappings and toggles that drove them gone. */
function withoutMoonSends(world: RackBody): RackBody {
  const sends = new Set<string>(SEND_DIMENSIONS.map(sendKey));
  return {
    ...world,
    dimensions: world.dimensions.map((d) => {
      const channel = d.sound.rack.find(isChannel);
      if (!channel) return d;
      const drivesSend = (m: { module: string; parameter: string }) => m.module === channel.slotId && sends.has(m.parameter);
      const params = Object.fromEntries(Object.entries(channel.params).filter(([key]) => !sends.has(key)));
      return {
        ...d,
        sound: { ...d.sound, rack: d.sound.rack.map((slot) => (slot === channel ? { ...slot, params } : slot)) },
        axes: Object.fromEntries(AXIS_KEYS.map((axis) => [axis, { ...d.axes[axis], mappings: d.axes[axis].mappings.filter((m) => !drivesSend(m)) }])) as RackDimension['axes'],
        toggles: d.toggles.map((line) => Object.fromEntries(AXIS_KEYS.map((axis) => [axis, { ...line[axis], mappings: line[axis].mappings.filter((m) => !drivesSend(m)) }])) as typeof line),
      };
    }),
  };
}

/** The record without an empty Moon or Star (the same record when there is none). */
export function withoutEmptyBodies<R extends RackRecord | null>(rack: R): R {
  if (!rack) return rack;
  let next: RackRecord = rack;
  for (const key of OPTIONAL_BODIES) if (isEmptyBody(next.bodies[key])) next = withoutBody(next, key) ?? next;
  return next as R;
}

/** What a release left out: whole bodies, and the Moon's or the Star's last dimensions with nothing in them. */
export interface ReleaseDrops {
  bodies: OptionalBody[];
  dimensions: { body: OptionalBody; dimensionId: DimensionId }[];
}

/**
 * The record as it is released: an empty Moon or Star goes, and so do a kept body's dimensions with
 * nothing in them from its last one down (dimensions go from the last, so a middle one stays). Read
 * again, so the release gate checks what is released.
 */
export function releasedBodies(rack: RackRecord): { rack: RackRecord; dropped: ReleaseDrops } {
  const dropped: ReleaseDrops = { bodies: [], dimensions: [] };
  let next: RackRecord = rack;
  for (const key of OPTIONAL_BODIES) {
    const body = next.bodies[key];
    if (!body) continue;
    if (isEmptyBody(body)) {
      next = withoutBody(next, key) ?? next;
      dropped.bodies.push(key);
      continue;
    }
    const on = DIMENSION_IDS.filter((id) => body.dimensions.some((d) => d.id === id && d.enabled));
    const off = new Set<DimensionId>();
    for (let i = on.length - 1; i > 0; i -= 1) {
      if (!isUnusedDimension(body.dimensions.find((d) => d.id === on[i])!)) break;
      off.add(on[i]);
      dropped.dimensions.push({ body: key, dimensionId: on[i] });
    }
    if (!off.size) continue;
    const trimmed = {
      ...body,
      dimensions: body.dimensions.map((d) => (off.has(d.id) ? { ...d, enabled: false } : d)),
      routing: { stages: body.routing.stages.map((stage) => stage.filter((id) => !off.has(id))).filter((stage) => stage.length > 0) },
    };
    next = normalizeRack({ ...next, bodies: { ...next.bodies, [key]: trimmed } }) ?? next;
  }
  return { rack: next, dropped };
}
