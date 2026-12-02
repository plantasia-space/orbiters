/**
 * Cross-type mapping in the Studio: an axis drives a two-state switch past a flip point, a toggle
 * drives a number to a value, and one parameter still has one driver of either kind.
 */
import { describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { axisMappingsOf, startingRack, toggleMappingsOf } from '../../../src/ui/react/studio/rack/stageRack';
import { withBodies, docWithBodies } from '../../fixtures/withBodies';

const session = () => createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: withBodies(startingRack()) }, persist: vi.fn() });
const at = { body: 'world', dimension: 'I' } as const;
const axisOf = (s: ReturnType<typeof session>, axis: 'x' | 'y' | 'z') => axisMappingsOf(s.getDoc().rack, 'world', 'I')[axis];
const toggleOf = (s: ReturnType<typeof session>, axis: 'x' | 'y' | 'z') => toggleMappingsOf(s.getDoc().rack, 'world', 'I', 0)[axis];

describe('an axis drives a switch', () => {
  it('starts at the middle of the travel, off at rest, and keeps the flip point it is given', () => {
    const s = session();
    const filter = s.addModule({ ...at, moduleId: 'ps.multimodeFilter' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: filter, parameter: 'lfoOn' } });
    expect(axisOf(s, 'x')[0]).toMatchObject({ module: filter, parameter: 'lfoOn', threshold: 0.5 });
    expect(axisOf(s, 'x')[0]).not.toHaveProperty('inverse');
    s.addAxisMapping({ ...at, axis: 'y', mapping: { module: filter, parameter: 'envEnabled', threshold: 0.25, inverse: true } });
    expect(axisOf(s, 'y')[0]).toMatchObject({ threshold: 0.25, inverse: true });
  });

  it('gives a switch the middle of the travel when a whole list is set without a flip point', () => {
    const s = session();
    const filter = s.addModule({ ...at, moduleId: 'ps.multimodeFilter' });
    const flip = { module: filter, parameter: 'lfoOn', min: 0, equilibrium: 0.5, max: 1, curveLow: 'lin' as const, curveHigh: 'lin' as const };
    s.setAxisMappings({ ...at, mappings: { x: [flip], y: [], z: [] } }, 'commit');
    expect(axisOf(s, 'x')[0]).toMatchObject({ parameter: 'lfoOn', threshold: 0.5 });
  });

  it("maps a module's bypass, but not the Channel's", () => {
    const s = session();
    const crusher = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: crusher, parameter: 'bypass' } });
    expect(axisOf(s, 'x')[0]).toMatchObject({ parameter: 'bypass', threshold: 0.5 });
    const channel = s.getDoc().rack.bodies.world!.dimensions[0].sound.rack.find((slot) => slot.moduleId === 'ps.channel')!;
    expect(() => s.addAxisMapping({ ...at, axis: 'z', mapping: { module: channel.slotId, parameter: 'bypass' } })).toThrow(/fixedModule/);
  });

  it('still refuses a menu of more than two options, and the Main mix has no switch', () => {
    const s = session();
    const crusher = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    expect(() => s.addAxisMapping({ ...at, axis: 'x', mapping: { module: crusher, parameter: 'mode' } })).toThrow(/notMappable/);
    expect(() => s.addAxisMapping({ body: 'star', dimension: 'I', axis: 'y', mapping: { module: 'mixer', parameter: 'bypass' } })).toThrow();
  });

  it('edits the flip point and its direction on a switch only, one undo step each', () => {
    const s = session();
    const filter = s.addModule({ ...at, moduleId: 'ps.multimodeFilter' });
    const crusher = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: filter, parameter: 'lfoOn' } });
    s.addAxisMapping({ ...at, axis: 'y', mapping: { module: crusher, parameter: 'drive' } });
    s.editAxisMapping({ ...at, module: filter, parameter: 'lfoOn', edit: { threshold: 0.8, inverse: true } }, 'commit');
    expect(axisOf(s, 'x')[0]).toMatchObject({ threshold: 0.8, inverse: true });
    s.editAxisMapping({ ...at, module: filter, parameter: 'lfoOn', edit: { inverse: false } }, 'commit');
    expect(axisOf(s, 'x')[0]).not.toHaveProperty('inverse');
    s.undo();
    expect(axisOf(s, 'x')[0]).toMatchObject({ threshold: 0.8, inverse: true });
    // A number has no flip point.
    expect(() => s.editAxisMapping({ ...at, module: crusher, parameter: 'drive', edit: { threshold: 0.2 } }, 'commit')).toThrow(/notASwitch/);
  });
});

describe('a toggle drives a number', () => {
  it('sets its maximum by default, and the value it is given inside its range', () => {
    const s = session();
    const crusher = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addToggleMapping({ ...at, axis: 'x', mapping: { module: crusher, parameter: 'drive' } });
    expect(toggleOf(s, 'x')).toEqual([{ module: crusher, parameter: 'drive' }]);
    s.addToggleMapping({ ...at, axis: 'y', mapping: { module: crusher, parameter: 'clipLevel', on: -12 } });
    expect(toggleOf(s, 'y')).toEqual([{ module: crusher, parameter: 'clipLevel', on: -12 }]);
    expect(() => s.addToggleMapping({ ...at, axis: 'z', mapping: { module: crusher, parameter: 'resolution', on: 99999 } })).toThrow(/outOfRange/);
  });

  it('takes a value for a number only', () => {
    const s = session();
    const filter = s.addModule({ ...at, moduleId: 'ps.multimodeFilter' });
    expect(() => s.addToggleMapping({ ...at, axis: 'x', mapping: { module: filter, parameter: 'lfoOn', on: 1 } })).toThrow(/notNumber/);
  });

  it('edits and clears the value, one undo step each', () => {
    const s = session();
    const crusher = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addToggleMapping({ ...at, axis: 'x', mapping: { module: crusher, parameter: 'drive' } });
    s.editToggleMapping({ ...at, module: crusher, parameter: 'drive', on: 24 });
    expect(toggleOf(s, 'x')).toEqual([{ module: crusher, parameter: 'drive', on: 24 }]);
    s.editToggleMapping({ ...at, module: crusher, parameter: 'drive', on: null });
    expect(toggleOf(s, 'x')).toEqual([{ module: crusher, parameter: 'drive' }]);
    s.undo();
    expect(toggleOf(s, 'x')[0]).toMatchObject({ on: 24 });
  });

  it("reaches a visual module's knobs (the Ring's) and the Star's Main mix, not another body's axis", () => {
    const s = session();
    const ring = s.addVisual({ ...at, moduleId: 'ps.ring' }) as string;
    s.addToggleMapping({ ...at, axis: 'x', mapping: { module: ring, parameter: 'tilt' } });
    expect(toggleOf(s, 'x')).toEqual([{ module: ring, parameter: 'tilt' }]);
    s.addToggleMapping({ body: 'star', dimension: 'I', axis: 'y', mapping: { module: 'mixer', parameter: 'worldLevel', on: -6 } });
    expect(toggleMappingsOf(s.getDoc().rack, 'star', 'I', 0).y).toEqual([{ module: 'mixer', parameter: 'worldLevel', on: -6 }]);
    expect(() => s.addToggleMapping({ body: 'star', dimension: 'I', axis: 'z', mapping: { module: 'world.I', parameter: 'x' } })).toThrow(/notToggleable/);
  });

  it('keeps a menu of more than two options out of reach', () => {
    const s = session();
    const filter = s.addModule({ ...at, moduleId: 'ps.multimodeFilter' });
    expect(() => s.addToggleMapping({ ...at, axis: 'x', mapping: { module: filter, parameter: 'type' } })).toThrow(/notToggleable/);
  });
});

describe('one driver per parameter, of either kind', () => {
  it('refuses a toggle on what an axis drives, and an axis on what a toggle drives', () => {
    const s = session();
    const crusher = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: crusher, parameter: 'drive' } });
    expect(() => s.addToggleMapping({ ...at, axis: 'y', mapping: { module: crusher, parameter: 'drive' } })).toThrow(/doubleClaim/);
    s.addToggleMapping({ ...at, axis: 'y', mapping: { module: crusher, parameter: 'clipLevel' } });
    expect(() => s.addAxisMapping({ ...at, axis: 'z', mapping: { module: crusher, parameter: 'clipLevel' } })).toThrow(/doubleClaim/);
  });

  it('frees the parameter when its driver goes', () => {
    const s = session();
    const crusher = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: crusher, parameter: 'drive' } });
    s.removeAxisMapping({ ...at, module: crusher, parameter: 'drive' });
    s.addToggleMapping({ ...at, axis: 'y', mapping: { module: crusher, parameter: 'drive' } });
    expect(toggleOf(s, 'y')).toEqual([{ module: crusher, parameter: 'drive' }]);
  });
});
