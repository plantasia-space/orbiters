import { freezeManifest, type ModuleManifest, type NumberParam } from '../../../schema';
import { BODY_AXIS_PARAM } from '../../../axisMapping';
import { AXIS_KEYS, DIMENSION_IDS, isOneOf, parseBodyAxisRef, type AxisKey, type DimensionId, type StarAxisTargetBody } from '../../../../../rack/constants';

// Body axes: a Star dimension's knobs for the World's and the Moon's axes (`BODY_AXES_SLOT`). Its knobs are
// the bodies' axes themselves, so it stores no value: a knob reads and turns its axis where the voice keeps
// it, and a mapping onto one names the axis (`world.I`, parameter `x`). The panel shows the dimensions that
// are on (`bodyAxesPanel`). It makes no sound (`render: 'engine'`, and the engine runs nothing for it): the
// Star's sound passes it untouched.

/** A knob's key: `world_I_x`. */
export const bodyAxisKey = (ref: string, axis: AxisKey): string => `${ref.replace('.', '_')}_${axis}`;

/** What a knob's key names: the mapping's target (`world.I`), its body, dimension and axis. */
export function parseBodyAxisKey(key: string): { ref: string; body: StarAxisTargetBody; dimensionId: DimensionId; axis: AxisKey } | null {
  const [body, dimension, axis, ...rest] = key.split('_');
  const ref = `${body}.${dimension}`;
  const target = rest.length ? null : parseBodyAxisRef(ref);
  return target && isOneOf(AXIS_KEYS, axis) ? { ref, ...target, axis } : null;
}

/** The knob a body axis is drawn with: 64 px where its rows fit the drawer, else the 38 px trim. */
export type AxisKnob = 'knob' | 'knob-s';

const axisParam = (body: StarAxisTargetBody, dimensionId: DimensionId, axis: AxisKey, control: AxisKnob): NumberParam => ({
  ...BODY_AXIS_PARAM,
  key: bodyAxisKey(`${body}.${dimensionId}`, axis),
  // "X · I": "X I" set tight reads as the numeral XI.
  caption: `${axis.toUpperCase()} · ${dimensionId}`,
  // A thousandth of the travel: finer than a degree, as smooth as the stage's knob.
  step: 0.001,
  // From the Star's axis, the whole travel, rest in the middle.
  mapping: { min: 0, equilibrium: 0.5, max: 1 },
  control,
  // The axis's own knob: the compass rose, its travel either way of rest.
  knob: { origin: 'center', rose: true },
  description: `Turns ${body === 'world' ? 'the World' : 'the Moon'}'s dimension ${dimensionId} ${axis.toUpperCase()} axis, as the stage does. Map an axis of this Star dimension to it to move it from the Star.`,
}) as NumberParam;

/**
 * A body's group: X Y Z across, a row per dimension, at most `rows` rows: the dimensions past them go
 * at the right (in two rows, I and III side by side over II), in the one group.
 */
export function axesGroup(body: StarAxisTargetBody, dimensions: readonly DimensionId[], control: AxisKnob = 'knob-s', rows = dimensions.length) {
  const caption = body === 'world' ? 'World' : 'Moon';
  const knobs = (ds: readonly DimensionId[]) => ds.flatMap((d) => AXIS_KEYS.map((axis) => axisParam(body, d, axis, control)));
  if (rows >= dimensions.length) return { id: `${body}-axes`, caption, rows: dimensions.length, params: knobs(dimensions) };
  // Filled row by row: row r holds dimensions r, r + rows, r + 2 × rows…
  const blocks = Math.ceil(dimensions.length / rows);
  const order = Array.from({ length: rows }, (_, r) => Array.from({ length: blocks }, (_, b) => dimensions[b * rows + r])).flat().filter((d) => d !== undefined);
  return { id: `${body}-axes`, caption, cols: blocks * AXIS_KEYS.length, params: knobs(order) };
}

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.bodyAxes',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Body axes',
  label: null,
  // Every axis of every dimension; the panel keeps those of the dimensions that are on.
  groups: [axesGroup('world', DIMENSION_IDS), axesGroup('moon', DIMENSION_IDS)],
  scene: null,
  render: 'engine',
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
