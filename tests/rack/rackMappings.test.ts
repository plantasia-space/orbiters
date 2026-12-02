import { describe, expect, it } from 'vitest';
import {
  RACK_SCHEMA_VERSION,
  mappingsAfterRackEdit,
  normalizeRack,
  resolveAxisTarget,
  starFixedTarget,
  type AxisMapping,
  type RackRecord,
} from '../../src/rack/index';

const at = (module: string, parameter: string): AxisMapping => ({ module, parameter, min: 0, equilibrium: 0.5, max: 1, curveLow: 'lin', curveHigh: 'lin' });
const none = { x: [] as AxisMapping[], y: [] as AxisMapping[], z: [] as AxisMapping[] };

function rack(): RackRecord {
  return normalizeRack({
    schemaVersion: RACK_SCHEMA_VERSION,
    bodies: {
      world: {
        dimensions: [
          { id: 'I', sound: { rack: [{ slotId: 'w1', moduleId: 'ps.bitcrusher', moduleVersion: '1.0.0' }] } },
          { id: 'II', sound: { rack: [{ slotId: 'w2', moduleId: 'ps.filters', moduleVersion: '1.0.0' }] } },
        ],
      },
      moon: null,
      star: { dimensions: [{ id: 'I', sound: { rack: [{ slotId: 's1', moduleId: 'ps.filters', moduleVersion: '1.0.0' }] } }] },
    },
  }) as RackRecord;
}

describe('what an axis reaches', () => {
  it("reaches its own dimension's racks, not another's", () => {
    expect(resolveAxisTarget(rack(), 'world', 'I', 'w1', 'drive')).toMatchObject({ kind: 'slot', slot: { moduleId: 'ps.bitcrusher' } });
    expect(resolveAxisTarget(rack(), 'world', 'I', 'w2', 'cutoff')).toBeNull();
    expect(resolveAxisTarget(rack(), 'world', 'III', 'w1', 'drive')).toBeNull();
  });

  it("gives the Star its main sound rack and its fixed list only: the mixer and the other bodies' axes", () => {
    const r = rack();
    expect(resolveAxisTarget(r, 'star', 'I', 's1', 'cutoff')).toMatchObject({ kind: 'slot' });
    expect(resolveAxisTarget(r, 'star', 'I', 'mixer', 'moonLevel')).toEqual({ kind: 'mixer', parameter: 'moonLevel' });
    expect(resolveAxisTarget(r, 'star', 'I', 'world.II', 'y')).toEqual({ kind: 'bodyAxis', body: 'world', dimensionId: 'II', axis: 'y' });
    // Not on the list: an unknown mixer parameter, a dimension the World lacks, a Moon it lacks, a free parameter.
    expect(resolveAxisTarget(r, 'star', 'I', 'mixer', 'gain')).toBeNull();
    expect(resolveAxisTarget(r, 'star', 'I', 'world.III', 'x')).toBeNull();
    expect(resolveAxisTarget(r, 'star', 'I', 'moon.I', 'x')).toBeNull();
    expect(resolveAxisTarget(r, 'star', 'I', 'w1', 'drive')).toBeNull();
    // The other bodies never reach the Star's list.
    expect(resolveAxisTarget(r, 'world', 'I', 'mixer', 'moonLevel')).toBeNull();
    expect(starFixedTarget(r.bodies, 'world.I', 'w')).toBeNull();
  });
});

describe('mappings when a rack changes', () => {
  const bit = { slotId: 'a', moduleId: 'ps.bitcrusher', moduleVersion: '1.0.0' };
  const filter = { slotId: 'b', moduleId: 'ps.filters', moduleVersion: '1.0.0' };
  const mapped = { x: [at('a', 'drive'), at('mixer', 'pan')], y: [at('b', 'cutoff')], z: [] };

  it('drops the mappings of a module removed', () => {
    const next = mappingsAfterRackEdit(mapped, [bit, filter], [filter]);
    expect(next.x).toEqual([at('mixer', 'pan')]);
    expect(next.y).toEqual([at('b', 'cutoff')]);
  });

  it('drops them when another module takes the slot, even for a parameter of the same name', () => {
    const next = mappingsAfterRackEdit(mapped, [bit, filter], [{ ...bit, moduleId: 'ps.other' }, filter]);
    expect(next.x).toEqual([at('mixer', 'pan')]);
  });

  it('keeps a mapping across a new version of the module while its parameter is still live there', () => {
    const isLive = (_id: string, version: string | null, key: string) => !(version === '2.0.0' && key === 'drive');
    const next = mappingsAfterRackEdit({ ...none, x: [at('a', 'drive'), at('a', 'resolution')] }, [bit], [{ ...bit, moduleVersion: '2.0.0' }], isLive);
    expect(next.x).toEqual([at('a', 'resolution')]);
  });

  it('changes nothing for a move, or for what the rack does not hold', () => {
    expect(mappingsAfterRackEdit(mapped, [bit, filter], [filter, bit])).toBe(mapped);
    expect(mappingsAfterRackEdit(none, [bit], [])).toBe(none);
  });
});
