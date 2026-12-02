/**
 * @file src/ui/react/studio/dimensions/routingPresets.ts
 * @description Which ways a body's dimensions may be wired, and switched on or off. The Dimensions
 * tab offers only what these allow, and the capabilities refuse the rest, so the drawer, the assistant
 * and MCP get the same answer.
 *
 * - Only the last enabled dimension can be switched off, and only the next one up switched on;
 *   dimension I is always on.
 * - The routing is one of the common shapes for the enabled count. Switching one on wires the Moon
 *   side by side (I + II + III), the other bodies serial.
 * - In the World, the first stage is where the instruments are: it holds exactly dimension I and
 *   every enabled dimension whose chain has an instrument. A shape that would put an instrument
 *   after another dimension, or a dimension without one in the first stage, is not offered. Where
 *   no common shape fits (an instrument in III but none in II), the World takes that first stage
 *   then II. (A wiring change never adds or removes an instrument.)
 * - In the Star, dimension I runs first and alone: it shows the Main mix, which is ahead of every Star
 *   dimension, so a shape with I beside another would look as if that one skipped the mix.
 */
import { kindOf } from '../rack/rackKinds';
import { DIMENSIONS, bodyOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';

type Stages = readonly (readonly DimensionId[])[];

const [I, II, III] = DIMENSIONS;

/** The common shapes for one, two and three enabled dimensions, serial first. */
const SHAPES: Readonly<Record<number, Stages[]>> = {
  1: [[[I]]],
  2: [[[I], [II]], [[I, II]]],
  3: [[[I], [II], [III]], [[I], [II, III]], [[I, II], [III]], [[I, II, III]]],
};

const sameSet = (a: readonly DimensionId[], b: readonly DimensionId[]) => a.length === b.length && a.every((id) => b.includes(id));

export const sameStages = (a: Stages, b: Stages) => a.length === b.length && a.every((stage, i) => sameSet(stage, b[i]));

/** The dimensions switched on, in order. */
export function enabledOf(rack: Rack | null | undefined, body: BodyKey): DimensionId[] {
  return bodyOf(rack, body)?.dimensions.filter((d) => d.enabled).map((d) => d.id) ?? [];
}

/** The World's first stage must hold exactly these: dimension I and every enabled one with an instrument. */
function headOf(rack: Rack | null | undefined, enabled: readonly DimensionId[]): DimensionId[] {
  const world = bodyOf(rack, 'world');
  return enabled.filter((id) => id === I || !!world?.dimensions.find((d) => d.id === id)?.sound.rack.some((s) => kindOf(s.moduleId) === 'instrument'));
}

function legalFor(rack: Rack | null | undefined, body: BodyKey, enabled: readonly DimensionId[], stages: Stages): boolean {
  if (!SHAPES[enabled.length]?.some((shape) => sameStages(shape, stages))) return false;
  // The Star's I shows the Main mix, ahead of every Star dimension: it runs first, alone.
  if (body === 'star') return sameSet(stages[0] ?? [], [I]);
  return body !== 'world' || sameSet(stages[0] ?? [], headOf(rack, enabled));
}

/** The head stage, then each other dimension on its own. */
function headThenSerial(rack: Rack | null | undefined, body: BodyKey, enabled: readonly DimensionId[]): DimensionId[][] {
  const head = body === 'world' ? headOf(rack, enabled) : [I];
  return [head, ...enabled.filter((id) => !head.includes(id)).map((id) => [id])];
}

/**
 * The shapes a body may take once `enabled` are on, serial first: the common ones that fit, or — for
 * a World whose instruments no common shape seats — its head stage then the rest in series.
 */
function shapesFor(rack: Rack | null | undefined, body: BodyKey, enabled: readonly DimensionId[]): DimensionId[][][] {
  const common = (SHAPES[enabled.length] ?? []).filter((shape) => legalFor(rack, body, enabled, shape));
  if (common.length || body !== 'world' || !SHAPES[enabled.length]) return common.map((shape) => shape.map((stage) => [...stage]));
  return [headThenSerial(rack, body, enabled)];
}

/** The shapes this body may take now, serial first. */
export function legalShapes(rack: Rack | null | undefined, body: BodyKey): Stages[] {
  return shapesFor(rack, body, enabledOf(rack, body));
}

/** Why `stages` can't be this body's routing, or null. */
export function routingProblem(rack: Rack | null | undefined, body: BodyKey, stages: Stages): string | null {
  if (!bodyOf(rack, body)) return 'noBody';
  return legalShapes(rack, body).some((shape) => sameStages(shape, stages)) ? null : 'illegalRouting';
}

/** Why `dimension` can't be switched `on` / off, or null. */
export function enableProblem(rack: Rack | null | undefined, body: BodyKey, dimension: DimensionId, on: boolean): string | null {
  const b = bodyOf(rack, body);
  if (!b) return 'noBody';
  if (!b.dimensions.some((d) => d.id === dimension)) return 'noDimension';
  const count = enabledOf(rack, body).length;
  const index = DIMENSIONS.indexOf(dimension);
  if (on) return index === count ? null : index < count ? 'alreadyOn' : 'notNext';
  if (index >= count) return 'alreadyOff';
  return index === count - 1 && count > 1 ? null : index === 0 ? 'alwaysOn' : 'notLast';
}

/**
 * The routing a body takes once `enabled` are on: the Moon side by side (I + II + III, each taking the
 * World's sends); any other body the first shape it may take (serial first), or — should there be
 * none — the head stage then each other dimension on its own.
 */
export function routingFor(rack: Rack | null | undefined, body: BodyKey, enabled: readonly DimensionId[]): DimensionId[][] {
  const shapes = shapesFor(rack, body, enabled);
  return (body === 'moon' ? shapes.at(-1) : shapes[0]) ?? headThenSerial(rack, body, enabled);
}
