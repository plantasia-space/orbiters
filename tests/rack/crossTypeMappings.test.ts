// A knob drives a switch past a flip point; a toggle drives a number. The stored format keeps what
// says so (`threshold` / `inverse` on an axis mapping, `on` on a toggle mapping), and one parameter
// still has one driver, of either kind.
import { describe, expect, it } from 'vitest';
import {
  RACK_ERRORS,
  RACK_SCHEMA_VERSION,
  findCrossClaims,
  normalizeRack,
  validateRack,
  type AxisMapping,
  type RackRecord,
  type ToggleMapping,
} from '../../src/rack/index';

const knob = (module: string, parameter: string, extra: Record<string, unknown> = {}) => ({
  module, parameter, min: 0, equilibrium: 0.5, max: 1, curveLow: 'lin', curveHigh: 'lin', ...extra,
});

const toggles = (x: unknown[] = [], y: unknown[] = []) => [{
  x: { mappings: x },
  y: { mappings: y },
  z: { mappings: [] },
}];

function rackWith(world: { x?: unknown[]; y?: unknown[]; tx?: unknown[]; ty?: unknown[] }, star?: { tx?: unknown[]; x?: unknown[] }): RackRecord {
  const dimension = (axes: { x?: unknown[]; y?: unknown[] }, line: ReturnType<typeof toggles>, slot = 'w1') => ({
    id: 'I',
    sound: { rack: [{ slotId: slot, moduleId: 'ps.bitcrusher', moduleVersion: '1.0.0' }] },
    axes: { x: { mappings: axes.x ?? [] }, y: { mappings: axes.y ?? [] }, z: { mappings: [] } },
    toggles: line,
  });
  return normalizeRack({
    schemaVersion: RACK_SCHEMA_VERSION,
    bodies: {
      world: { dimensions: [dimension(world, toggles(world.tx, world.ty))] },
      moon: null,
      star: star
        ? { dimensions: [dimension({ x: star.x }, toggles(star.tx), 's1')] }
        : undefined,
    },
  }) as RackRecord;
}

const worldAxes = (rack: RackRecord) => rack.bodies.world!.dimensions[0].axes;
const worldToggles = (rack: RackRecord) => rack.bodies.world!.dimensions[0].toggles[0];

describe('the stored format of a cross-type mapping', () => {
  it("keeps a switch's flip point and direction on an axis mapping", () => {
    const rack = rackWith({ x: [knob('w1', 'bypass', { threshold: 0.3, inverse: true })] });
    expect(worldAxes(rack).x.mappings).toEqual([expect.objectContaining({ module: 'w1', parameter: 'bypass', threshold: 0.3, inverse: true })]);
  });

  it('keeps the flip point inside the axis travel and drops what is no flip point', () => {
    const rack = rackWith({
      x: [knob('w1', 'bypass', { threshold: 4 })],
      y: [knob('w1', 'drive', { threshold: Number.NaN, inverse: false })],
    });
    expect(worldAxes(rack).x.mappings[0].threshold).toBe(1);
    expect(worldAxes(rack).y.mappings[0]).not.toHaveProperty('threshold');
    expect(worldAxes(rack).y.mappings[0]).not.toHaveProperty('inverse');
  });

  it("keeps the value a toggle sets on a number, and drops one that is not a number", () => {
    const rack = rackWith({ tx: [{ module: 'w1', parameter: 'drive', on: 12 }], ty: [{ module: 'w1', parameter: 'clipLevel', on: 'loud' }] });
    expect(worldToggles(rack).x.mappings).toEqual([{ module: 'w1', parameter: 'drive', on: 12 }]);
    expect(worldToggles(rack).y.mappings).toEqual([{ module: 'w1', parameter: 'clipLevel' }]);
  });

  it('stores nothing new for a mapping that has none of it', () => {
    const rack = rackWith({ x: [knob('w1', 'drive')], tx: [{ module: 'w1', parameter: 'bypass', inverse: true }] });
    const mapping: AxisMapping = worldAxes(rack).x.mappings[0];
    const toggle: ToggleMapping = worldToggles(rack).x.mappings[0];
    expect(Object.keys(mapping).sort()).toEqual(['curveHigh', 'curveLow', 'equilibrium', 'max', 'min', 'module', 'parameter']);
    expect(toggle).toEqual({ module: 'w1', parameter: 'bypass', inverse: true });
  });
});

describe('what the fixed targets accept from the other kind', () => {
  it("lets a Star toggle drive the Main mix, and still not another body's axis", () => {
    const rack = rackWith({}, { tx: [{ module: 'mixer', parameter: 'worldLevel', on: 0.2 }, { module: 'world.I', parameter: 'x' }] });
    const star = rack.bodies.star!.dimensions[0].toggles[0];
    expect(star.x.mappings).toEqual([{ module: 'mixer', parameter: 'worldLevel', on: 0.2 }]);
  });
});

describe('one driver per parameter, of either kind', () => {
  it('finds a toggle on a parameter an axis already drives', () => {
    const rack = rackWith({ x: [knob('w1', 'drive')], tx: [{ module: 'w1', parameter: 'drive' }, { module: 'w1', parameter: 'bypass' }] });
    expect(findCrossClaims(rack.bodies.world)).toEqual([
      expect.objectContaining({ module: 'w1', parameter: 'drive', ownedBy: expect.objectContaining({ axis: 'x' }) }),
    ]);
  });

  it('finds none when no parameter has both', () => {
    const rack = rackWith({ x: [knob('w1', 'drive')], tx: [{ module: 'w1', parameter: 'bypass' }] });
    expect(findCrossClaims(rack.bodies.world)).toEqual([]);
  });
});

describe('validating one driver of either kind', () => {
  it('reports a toggle on a parameter an axis drives, and nothing for separate parameters', () => {
    const crossed = rackWith({ x: [knob('w1', 'drive')], tx: [{ module: 'w1', parameter: 'drive' }] });
    expect(validateRack(crossed).errors.map((issue) => issue.code)).toContain(RACK_ERRORS.CROSS_CLAIM);
    const apart = rackWith({ x: [knob('w1', 'drive')], tx: [{ module: 'w1', parameter: 'bypass' }] });
    expect(validateRack(apart).errors.map((issue) => issue.code)).not.toContain(RACK_ERRORS.CROSS_CLAIM);
  });
});
