// What a mapping's `module` can name, decoded in one place: a sound slot, a visual slot, the Star's Main
// mix, or a World or Moon axis (the Star's). Each rule that depends on the kind (what
// the ref rides on, who may reach it, what one claim owns) lives here, so callers never parse a ref.
// Pure; see constants.ts. Whether a slot's parameter is live is the module manifest's to say.

import {
  AXIS_KEYS,
  STAR_MIXER,
  STAR_MIXER_PARAMS,
  TRANSPORT_SWITCHES,
  TRANSPORT_TARGET,
  isOneOf,
  isVisualSlotId,
  parseBodyAxisRef,
  type AxisKey,
  type BodyKey,
  type DimensionId,
  type StarAxisTargetBody,
  type StarMixerParam,
} from './constants';
import type { AxisMapping, DomainRack, RackBody, RackRecord, RackSlot, VisualSlot } from './types';

/** The five things a mapping's `module` can name. */
export const TARGET_KINDS = Object.freeze(['slot', 'visual', 'mixer', 'bodyAxis', 'transport'] as const);
export type TargetKind = (typeof TARGET_KINDS)[number];

/** What an axis or a toggle mapping names: the slot (or fixed target) and its parameter or switch. */
export type NamedTarget = Pick<AxisMapping, 'module' | 'parameter'>;

/** A mapping's `module`, decoded: its kind, and what the ref carries. */
export type TargetRef =
  | { kind: 'slot'; slotId: string }
  | { kind: 'visual'; slotId: string }
  | { kind: 'mixer' }
  | { kind: 'bodyAxis'; body: StarAxisTargetBody; dimensionId: DimensionId }
  | { kind: 'transport' };

/** What a mapping's `module` names, from the ref alone. Any other id is a sound slot's. */
export function decodeTarget(module: string): TargetRef {
  if (module === STAR_MIXER) return { kind: 'mixer' };
  if (module === TRANSPORT_TARGET) return { kind: 'transport' };
  const axis = parseBodyAxisRef(module);
  if (axis) return { kind: 'bodyAxis', ...axis };
  if (isVisualSlotId(module)) return { kind: 'visual', slotId: module };
  return { kind: 'slot', slotId: module };
}

/** Which kind a mapping's `module` names. */
export const targetKindOf = (module: string): TargetKind => decodeTarget(module).kind;

/**
 * The slot a mapping's `module` rides on (a sound slot or a visual slot, each in its own rack), or null
 * for the targets no slot holds. What happens to the slot (removed, replaced) happens to the mapping.
 */
export function ownerSlotOf(module: string): string | null {
  const ref = decodeTarget(module);
  return ref.kind === 'slot' || ref.kind === 'visual' ? ref.slotId : null;
}

/** What one claim owns: `module.parameter`, once per body. */
export function claimKeyOf(claim: { dimensionId: DimensionId; module: string; parameter: string }): string {
  return `${claim.module}\u0000${claim.parameter}`;
}

/** A dimension's sound slots: what its axes and toggles reach, with its visual slots. */
export function dimensionSlots(dimension: Readonly<{ sound: DomainRack }>): RackSlot[] {
  return dimension.sound.rack;
}

/** A slot as far as mappings care: its id, and the module (and version) it holds. */
export interface MappedSlot {
  slotId: string;
  moduleId: string;
  moduleVersion?: string | null;
}

/** What `module.parameter` names from a dimension's axes. */
export type AxisTarget =
  | { kind: 'slot'; slot: MappedSlot }
  | { kind: 'visual'; slot: VisualSlot }
  | { kind: 'mixer'; parameter: StarMixerParam }
  | { kind: 'bodyAxis'; body: StarAxisTargetBody; dimensionId: DimensionId; axis: AxisKey };

/**
 * One of the Star's fixed targets: a mixer parameter, or an axis of a World or Moon dimension the
 * record has (on or off).
 */
export function starFixedTarget(
  bodies: { world: RackBody | null; moon: RackBody | null } | null | undefined,
  module: string,
  parameter: string,
): Exclude<AxisTarget, { kind: 'slot' | 'visual' }> | null {
  if (module === STAR_MIXER) return isOneOf(STAR_MIXER_PARAMS, parameter) ? { kind: 'mixer', parameter } : null;
  const ref = parseBodyAxisRef(module);
  if (!ref || !isOneOf(AXIS_KEYS, parameter)) return null;
  const body = bodies?.[ref.body];
  if (!body || !body.dimensions.some((dimension) => dimension.id === ref.dimensionId)) return null;
  return { kind: 'bodyAxis', body: ref.body, dimensionId: ref.dimensionId, axis: parameter };
}

/**
 * What a mapping onto `module.parameter` from `bodyKey`'s dimension would drive, or null when that
 * dimension's axes cannot reach it. A slot answers without looking at the parameter: whether it is live
 * is the manifest's, a visual slot's as a sound slot's.
 */
export function resolveAxisTarget(
  rack: RackRecord | null | undefined,
  bodyKey: BodyKey,
  dimensionId: DimensionId,
  module: string,
  parameter: string,
): AxisTarget | null {
  const dimension = rack?.bodies?.[bodyKey]?.dimensions.find((d) => d.id === dimensionId);
  if (!dimension) return null;
  const ref = decodeTarget(module);
  if (ref.kind === 'slot') {
    const slot = dimensionSlots(dimension).find((s) => s.slotId === ref.slotId);
    return slot ? { kind: 'slot', slot } : null;
  }
  if (ref.kind === 'visual') {
    const slot = dimension.visual.rack.find((s) => s.slotId === ref.slotId);
    return slot ? { kind: 'visual', slot } : null;
  }
  return bodyKey === 'star' ? starFixedTarget(rack?.bodies, module, parameter) : null;
}

/** The refs a dimension's own racks hold: its sound slot ids and its visual slot ids. */
export function dimensionRefs(rack: readonly RackSlot[], visual: readonly VisualSlot[]): Set<string> {
  return new Set([...rack, ...visual].map((slot) => slot.slotId));
}

export interface FixedTargetTests {
  target(mapping: NamedTarget): boolean;
  switch(mapping: NamedTarget): boolean;
}

/**
 * The fixed targets a body's dimensions may name beyond their own racks, as the stored record keeps
 * them: for `target` an axis mapping, for `switch` a toggle's. Every body's toggles reach the voice's
 * transport (a switch only: it has no range an axis could drive). The Star's also reach its mixer
 * (either sort of control) and, for axes only, the other bodies' axes (no switch, and no resting value
 * to hand back).
 */
export function fixedTargetTests(bodyKey: BodyKey, bodies?: { world: RackBody | null; moon: RackBody | null }): FixedTargetTests {
  const transport = (m: NamedTarget) => m.module === TRANSPORT_TARGET && isOneOf(TRANSPORT_SWITCHES, m.parameter);
  if (bodyKey !== 'star') return { target: () => false, switch: transport };
  return {
    target: (m) => starFixedTarget(bodies, m.module, m.parameter) !== null,
    switch: (m) => transport(m) || (m.module === STAR_MIXER && isOneOf(STAR_MIXER_PARAMS, m.parameter)),
  };
}

/** A module id no slot may take, because a mapping's `module` would then mean two things. */
export const isReservedTarget = (id: string): boolean => targetKindOf(id) !== 'slot';
