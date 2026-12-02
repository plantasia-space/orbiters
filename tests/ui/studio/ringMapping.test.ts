/**
 * The World's Ring in the Studio: a visual module of a World dimension's rack, mapped by its own slot
 * like any other (its knobs to an axis or a toggle's value); the Moon and the Star have none.
 */
import { describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { axisMappingsOf, startingRack, toggleMappingsOf, visualRackOf } from '../../../src/ui/react/studio/rack/stageRack';
import { withBodies, docWithBodies } from '../../fixtures/withBodies';

const at = { body: 'world', dimension: 'I' } as const;
const RING = 'world.I.visual.1';
// A new Orbiter holds no visual module: the author adds the Ring to the World's I.
const session = () => {
  const s = createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: withBodies(startingRack()) }, persist: vi.fn() });
  s.addVisual({ ...at, moduleId: 'ps.ring' });
  return s;
};

describe("the World's Ring in the Studio", () => {
  it('maps a knob to an axis at its designed sweep, moves and unmaps it, in one undo step each', () => {
    const s = session();
    s.addAxisMapping({ ...at, axis: 'y', mapping: { module: RING, parameter: 'tilt' } });
    expect(axisMappingsOf(s.getDoc().rack, 'world', 'I').y).toEqual([
      expect.objectContaining({ module: RING, parameter: 'tilt', min: -30, equilibrium: 15, max: 45 }),
    ]);
    s.moveAxisMapping({ ...at, module: RING, parameter: 'tilt', axis: 'z' });
    expect(axisMappingsOf(s.getDoc().rack, 'world', 'I').z.map((m) => m.module)).toEqual([RING]);
    s.removeAxisMapping({ ...at, module: RING, parameter: 'tilt' });
    expect(axisMappingsOf(s.getDoc().rack, 'world', 'I').z).toEqual([]);
    s.undo();
    expect(axisMappingsOf(s.getDoc().rack, 'world', 'I').z.map((m) => m.module)).toEqual([RING]);
  });

  it('lets a toggle set one of its knobs; its power is its own switch, mapped by nothing', () => {
    const s = session();
    s.addToggleMapping({ ...at, axis: 'y', mapping: { module: RING, parameter: 'tilt' } });
    expect(toggleMappingsOf(s.getDoc().rack, 'world', 'I', 0).y).toEqual([{ module: RING, parameter: 'tilt' }]);
    expect(() => s.addToggleMapping({ ...at, axis: 'x', mapping: { module: RING, parameter: 'bypass' } })).toThrow();
    expect(() => s.addToggleMapping({ ...at, axis: 'z', mapping: { module: RING, parameter: 'nope' } })).toThrow();
  });

  it('is its own module in each World dimension: each maps its own Ring to its own axis', () => {
    const s = session();
    s.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true });
    s.addVisual({ body: 'world', dimension: 'II', moduleId: 'ps.ring' });
    const second = visualRackOf(s.getDoc().rack, 'world', 'II')[0].slotId;
    expect(second).toBe('world.II.visual.1');
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: RING, parameter: 'radius' } });
    s.addAxisMapping({ body: 'world', dimension: 'II', axis: 'y', mapping: { module: second, parameter: 'radius' } });
    expect(axisMappingsOf(s.getDoc().rack, 'world', 'II').y.map((m) => m.module)).toEqual([second]);
    // One knob, one axis; and a dimension reaches only its own Ring.
    expect(() => s.addAxisMapping({ ...at, axis: 'y', mapping: { module: RING, parameter: 'radius' } })).toThrow();
    expect(() => s.addAxisMapping({ ...at, axis: 'z', mapping: { module: second, parameter: 'tilt' } })).toThrow(/unreachable/);
  });

  it('has none on the Moon or the Star', () => {
    const s = session();
    expect(visualRackOf(s.getDoc().rack, 'moon', 'I')).toEqual([]);
    expect(() => s.addAxisMapping({ body: 'moon', dimension: 'I', axis: 'x', mapping: { module: RING, parameter: 'radius' } })).toThrow(/unreachable/);
  });
});
