/**
 * @file src/input/enableParams.ts
 * @description The on/off switches of the tools that drive an axis — the axis's LFO output (labelled with its LFO, `1cX`) and
 * the device sensor (`1sX`, `sensorName`) — as parameter-manager values, like the jam panel's toggles (`tX`, see
 * `toggleParam`). Per dimension, 0 off and 1 on, so a room, MIDI and the hexagon flip the same
 * value, and the tool follows it by subscribing, as the toggle driver follows `x-toggle`.
 */
import { AXIS_KEYS, type AxisKey } from '../rack';
import { DIMENSION_IDS, WORLD_DIMENSION_KEYS } from '../rack/constants';
import { isToggleOn } from '../audio/modules/toggleDriver';

/** The switch of an axis's LFO output (its connection to the bank): `x-lfo-on`. */
export const lfoOnParam = (axis: AxisKey | string): string => `${axis}-lfo-on`;

/** The device sensor's switch on an axis: `x-sensor-enable`. */
export const sensorEnableParam = (axis: AxisKey | string): string => `${axis}-sensor-enable`;

/**
 * A sensor's name, as the Cosmic LFO's (`1cX`): the dimension's number, `s`, the axis (`1sX`, `2sY`).
 * The number is the dimension's place, a World one (`EW::II`) or a Moon's or Star's (`moon:II`); one
 * not known yet reads as the first, as the LFO's does. The phone draws the same names.
 */
export function sensorName(dimensionId: string | null | undefined, axis: AxisKey | string): string {
  const id = dimensionId ?? '';
  const world = WORLD_DIMENSION_KEYS.indexOf(id);
  const own = DIMENSION_IDS.indexOf(id.slice(id.indexOf(':') + 1) as (typeof DIMENSION_IDS)[number]);
  const index = world >= 0 ? world : id.includes(':') ? own : -1;
  return `${Math.max(0, index) + 1}s${axis.toUpperCase()}`;
}

export const LFO_ON_PARAMS: readonly string[] = Object.freeze(AXIS_KEYS.map(lfoOnParam));
export const SENSOR_ENABLE_PARAMS: readonly string[] = Object.freeze(AXIS_KEYS.map(sensorEnableParam));

/** Every tool switch, registered and routed the way the jam toggles are. */
export const ENABLE_PARAMS: readonly string[] = Object.freeze([...LFO_ON_PARAMS, ...SENSOR_ENABLE_PARAMS]);

/** The reads a switch needs from a parameter manager. */
export interface SwitchReader {
  getDimensionIds?(name: string): string[] | null;
  getRawValue?(name: string): number | null;
  getDimensionValue(name: string, dimensionId?: string | null): number | null;
}

/**
 * A switch's state on a dimension (the active one when none is named): on, off, or null when there
 * is no switch there — none registered, or a dimension it does not have. A single (not yet
 * per-dimension) switch answers for every dimension. `dims` is its dimension list, when the caller
 * already has it.
 */
export function readSwitch(
  pm: SwitchReader,
  name: string,
  dimensionId: string | null,
  dims: readonly string[] | null = pm.getDimensionIds?.(name) ?? null,
): boolean | null {
  if (!dims) {
    const raw = pm.getRawValue?.(name);
    return raw == null ? null : isToggleOn(raw);
  }
  if (dimensionId && !dims.includes(dimensionId)) return null;
  return isToggleOn(pm.getDimensionValue(name, dimensionId));
}
