/**
 * @file src/audio/modules/axisMapping.ts
 * @description What a dimension's axes drive: each axis's mappings onto module parameters, the
 * one-owner rule, and the value a mapped parameter takes for an axis position. Pure.
 *
 * A mapping is the rack's own (`AxisMapping`: the slot as `module`, the parameter's key as
 * `parameter`), so the drawer, the driver and the stored record read one shape. It holds where its
 * parameter sits with the axis all the way down (min), at rest (equilibrium) and all the way up
 * (max), and a curve for each half of the travel. Min above max inverts it; an equilibrium outside
 * [min, max] folds it. Nothing is clamped but the parameter's own range.
 */
import { AXIS_KEYS, DEFAULT_CURVE, type AxisKey, type AxisMapping, type Curve } from '../../rack';
import { findParam, isMappable, mappingDefaults, switchValues, type ModuleManifest, type NumberParam, type ParamValue } from './schema';

export type { AxisKey, AxisMapping, Curve };

/** The axis travel, in degrees either way of rest. */
export const AXIS_MIN = -180;
export const AXIS_MAX = 180;
/** The axes' own resolution; a readout shows whole degrees, but a turn never rounds the value. */
export const AXIS_STEP = 0.01;

/** A rack axis value (0…1, rest at 0.5) as degrees, and back. */
export const rackToDegrees = (value: number) => AXIS_MIN + value * (AXIS_MAX - AXIS_MIN);
/**
 * A World or Moon axis as a Star mapping drives it: its 0…1 travel (0.5 at rest), the units a body
 * axis mapping is stored in. The voice turns the value into degrees (`rackToDegrees`).
 */
export const BODY_AXIS_PARAM: NumberParam = Object.freeze({
  key: 'axis', caption: 'Axis', unit: null, type: 'float',
  min: 0, max: 1, default: 0.5, step: 0, precision: 3,
  curve: 'lin', display: null, reactivity: 'live',
}) as NumberParam;
export const degreesToRack = (degrees: number) => (Math.min(AXIS_MAX, Math.max(AXIS_MIN, degrees)) - AXIS_MIN) / (AXIS_MAX - AXIS_MIN);

export type AxisMappings = Readonly<Record<AxisKey, readonly AxisMapping[]>>;

export const NO_MAPPINGS: AxisMappings = Object.freeze({ x: [], y: [], z: [] });

/** A mapping's id: its parameter, which one axis at most can own. */
export const mappingId = (module: string, parameter: string) => `${module}:${parameter}`;

const shape = (u: number, curve: Curve) => (curve === 'exp' ? u * u : curve === 'log' ? Math.sqrt(u) : u);

/** The parameter's value for an axis at `degrees`: min at −180, equilibrium at 0, max at +180. */
export function drivenValue(mapping: AxisMapping, degrees: number): number {
  const t = (Math.min(AXIS_MAX, Math.max(AXIS_MIN, degrees)) - AXIS_MIN) / (AXIS_MAX - AXIS_MIN);
  return t <= 0.5
    ? mapping.min + (mapping.equilibrium - mapping.min) * shape(t / 0.5, mapping.curveLow)
    : mapping.equilibrium + (mapping.max - mapping.equilibrium) * shape((t - 0.5) / 0.5, mapping.curveHigh);
}

/**
 * Whether a switch's mapping holds it on with the axis at `degrees`: strictly above the threshold of
 * the travel (strictly below it with `inverse`), the middle when none is stored.
 */
export function switchIsOn(mapping: AxisMapping, degrees: number): boolean {
  const t = degreesToRack(degrees);
  const threshold = mapping.threshold ?? 0.5;
  return mapping.inverse ? t < threshold : t > threshold;
}

/**
 * The mapping as a muted one holds it: a number at its resting value (its range collapsed onto the
 * equilibrium), a switch in the state the axis at rest leaves it (its flip point pushed past either end).
 */
export function heldMapping(mapping: AxisMapping): AxisMapping {
  const held: AxisMapping = { ...mapping, min: mapping.equilibrium, max: mapping.equilibrium };
  if (mapping.threshold === undefined) return held;
  delete held.inverse;
  held.threshold = switchIsOn(mapping, 0) ? -1 : 2;
  return held;
}

/**
 * Whether a mapping flips a switch rather than sweeping a number: by what the target is (the module's
 * manifest), not by what the record happens to carry.
 */
export function isFlipMapping(mapping: Pick<AxisMapping, 'module' | 'parameter'>, manifest: ModuleManifest | null | undefined): boolean {
  return !!manifest && !isMappable(findParam(manifest, mapping.parameter)) && !!switchValues(manifest, mapping.parameter);
}

/**
 * Everything the axis sweeps the parameter through, low to high: the lowest and highest of min,
 * equilibrium and max. The equilibrium can sit outside min … max (20 ← 0 → 80 passes 0 at rest),
 * so min and max alone would miss part of the travel.
 */
export const mappingTravel = (mapping: Pick<AxisMapping, 'min' | 'equilibrium' | 'max'>): [number, number] => [
  Math.min(mapping.min, mapping.equilibrium, mapping.max),
  Math.max(mapping.min, mapping.equilibrium, mapping.max),
];

/** A driven value the parameter can take: inside its range, on its step. */
export function fitToParam(value: number, param: NumberParam): number {
  const clamped = Math.min(param.max, Math.max(param.min, value));
  const step = param.step ?? (param.type === 'int' ? 1 : 0);
  return step > 0 ? Math.min(param.max, Math.max(param.min, param.min + Math.round((clamped - param.min) / step) * step)) : clamped;
}

/** Which axis owns the parameter, if any. */
export function ownerOf(mappings: AxisMappings, module: string, parameter: string): AxisKey | null {
  return AXIS_KEYS.find((axis) => mappings[axis].some((m) => m.module === module && m.parameter === parameter)) ?? null;
}

/**
 * The mappings with `param` added to `axis`, starting at its full range with equilibrium at its
 * default. Unchanged when the parameter is already mapped: to this axis (nothing to do) or to another
 * (one owner per parameter; the second claim is refused).
 */
export function addMapping(mappings: AxisMappings, axis: AxisKey, module: string, param: NumberParam, optionOf?: (key: string) => ParamValue | undefined): AxisMappings {
  if (ownerOf(mappings, module, param.key)) return mappings;
  const start = mappingDefaults(param, optionOf);
  const mapping: AxisMapping = { module, parameter: param.key, ...start, curveLow: start.curveLow ?? DEFAULT_CURVE, curveHigh: start.curveHigh ?? DEFAULT_CURVE };
  return { ...mappings, [axis]: [...mappings[axis], mapping] };
}

/** Drops mappings onto slots no longer in the chain. */
export function keepSlots(mappings: AxisMappings, slotIds: ReadonlySet<string>): AxisMappings {
  if (AXIS_KEYS.every((axis) => mappings[axis].every((m) => slotIds.has(m.module)))) return mappings;
  const next = { ...mappings } as Record<AxisKey, readonly AxisMapping[]>;
  for (const axis of AXIS_KEYS) next[axis] = mappings[axis].filter((m) => slotIds.has(m.module));
  return next;
}
