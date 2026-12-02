import { describe, expect, it } from 'vitest';
import {
  RACK_SCHEMA_VERSION,
  claimKeyOf,
  findDoubleClaims,
  mappingsAfterRackEdit,
  normalizeRack,
  ownerSlotOf,
  resolveAxisTarget,
  targetKindOf,
  type AxisMapping,
  type RackRecord,
} from '../../src/rack/index';
import { fixedTargetTests, isReservedTarget } from '../../src/rack/targets';

const at = (module: string, parameter: string): AxisMapping => ({ module, parameter, min: 0, equilibrium: 0.5, max: 1, curveLow: 'lin', curveHigh: 'lin' });

const V1 = 'world.I.visual.1';
const glow = { slotId: V1, moduleId: 'ps.testGlow', moduleVersion: '1.0.0', params: {} };

function rack(): RackRecord {
  return normalizeRack({
    schemaVersion: RACK_SCHEMA_VERSION,
    bodies: {
      world: {
        dimensions: [
          { id: 'I', sound: { rack: [{ slotId: 'w1', moduleId: 'ps.bitcrusher', moduleVersion: '1.0.0' }] }, visual: { rack: [glow] } },
          { id: 'II', sound: { rack: [{ slotId: 'w2', moduleId: 'ps.filters', moduleVersion: '1.0.0' }] } },
        ],
      },
      moon: null,
      star: { dimensions: [{ id: 'I', sound: { rack: [{ slotId: 's1', moduleId: 'ps.filters', moduleVersion: '1.0.0' }] } }] },
    },
  }) as RackRecord;
}

describe('the kinds of mapping target', () => {
  it('names the kind from the ref alone', () => {
    expect(targetKindOf('w1')).toBe('slot');
    expect(targetKindOf(V1)).toBe('visual');
    // Only an id that ends as a visual slot's does.
    expect(targetKindOf('world.I.visual')).toBe('slot');
    expect(targetKindOf('mixer')).toBe('mixer');
    expect(targetKindOf('world.II')).toBe('bodyAxis');
    expect(targetKindOf('moon.I')).toBe('bodyAxis');
    // The Ring is a visual module now: `ring` names nothing of its own.
    expect(targetKindOf('ring')).toBe('slot');
    // Not a body axis: the body or the dimension is unknown, so it is a slot's id like any other.
    expect(targetKindOf('star.I')).toBe('slot');
    expect(targetKindOf('world.IV')).toBe('slot');
  });

  it('reserves every ref that is not a slot, so no slot can take it', () => {
    expect(['mixer', 'world.I', V1].every(isReservedTarget)).toBe(true);
    expect(isReservedTarget('w1')).toBe(false);
  });

  it('says which slot a ref rides on', () => {
    expect(ownerSlotOf('w1')).toBe('w1');
    expect(ownerSlotOf(V1)).toBe(V1);
    expect(['mixer', 'world.I'].map(ownerSlotOf)).toEqual([null, null]);
  });

  it('claims every target once per body', () => {
    const key = (dimensionId: 'I' | 'II', module: string) => claimKeyOf({ dimensionId, module, parameter: 'p' });
    for (const module of ['w1', V1, 'mixer', 'world.I']) expect(key('I', module)).toBe(key('II', module));
  });

  it('refuses one module driven from two dimensions', () => {
    const body = (module: string) => ({
      dimensions: ['I', 'II'].map((id) => ({ id, axes: { x: { mappings: [at(module, 'drive')] } } })),
    });
    expect(findDoubleClaims(body('w1') as never)).toHaveLength(1);
  });
});

describe('what an axis reaches', () => {
  it("reaches a visual slot of its own dimension's visual rack, and no other's", () => {
    expect(resolveAxisTarget(rack(), 'world', 'I', V1, 'amount')).toMatchObject({ kind: 'visual', slot: { slotId: V1, moduleId: 'ps.testGlow' } });
    expect(resolveAxisTarget(rack(), 'world', 'II', 'world.II.visual.1', 'amount')).toBeNull();
    expect(resolveAxisTarget(rack(), 'world', 'II', V1, 'amount')).toBeNull();
  });

  it('gives only the Star fixed targets: its mixer to either kind of mapping, the other bodies\' axes to an axis', () => {
    // The transport is the one fixed target every body's toggles reach, and no axis does.
    for (const body of ['world', 'moon'] as const) {
      const tests = fixedTargetTests(body);
      expect([tests.target(at('mixer', 'moonLevel')), tests.switch(at('mixer', 'moonLevel')), tests.target(at('transport', 'loop')), tests.switch(at('transport', 'loop')), tests.switch(at('transport', 'tempo'))])
        .toEqual([false, false, false, true, false]);
    }
    const star = fixedTargetTests('star', rack().bodies);
    expect([star.target(at('mixer', 'moonLevel')), star.target(at('world.II', 'y')), star.target(at('world.III', 'y')), star.switch(at('mixer', 'moonLevel')), star.switch(at('world.II', 'y'))]).toEqual([true, true, false, true, false]);
  });
});

describe('what a rack edit does to the mappings on each kind', () => {
  const mappings = { x: [at('w1', 'drive'), at(V1, 'amount'), at('mixer', 'moonLevel')], y: [], z: [] };
  const slot = (moduleId: string, moduleVersion = '1.0.0') => [{ slotId: 'w1', moduleId, moduleVersion }];
  const names = (m: typeof mappings) => m.x.map((x) => x.module);

  it('keeps a visual module and what no slot holds when its sound module goes or is replaced', () => {
    expect(names(mappingsAfterRackEdit(mappings, slot('ps.bitcrusher'), []))).toEqual([V1, 'mixer']);
    expect(names(mappingsAfterRackEdit(mappings, slot('ps.bitcrusher'), slot('ps.filters')))).toEqual([V1, 'mixer']);
  });

  it('drops a visual module with its own slot, and keeps the sound module', () => {
    const visual = (moduleId: string) => [{ slotId: V1, moduleId, moduleVersion: '1.0.0' }];
    expect(names(mappingsAfterRackEdit(mappings, visual('ps.testGlow'), []))).toEqual(['w1', 'mixer']);
    expect(names(mappingsAfterRackEdit(mappings, visual('ps.testGlow'), visual('ps.loFi')))).toEqual(['w1', 'mixer']);
  });

  it('keeps a slot across a version only while its parameter is live', () => {
    const next = mappingsAfterRackEdit(mappings, slot('ps.bitcrusher'), slot('ps.bitcrusher', '2.0.0'), () => false);
    expect(names(next)).toEqual([V1, 'mixer']);
  });
});
