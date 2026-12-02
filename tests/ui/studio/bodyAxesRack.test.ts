/**
 * Body axes in the rack: a Star dimension's only, one at most, at the head, taking none of the three
 * effect places; taken out, the mappings onto the World's and Moon's axes go with it.
 */
import { describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { axisMappingsOf } from '../../../src/ui/react/studio/rack/stageRack';
import { validateRack } from '../../../src/rack/validate';
import { docWithBodies } from '../../fixtures/withBodies';

const AXES = 'ps.bodyAxes';
const session = () => createStudioSession({ initialDoc: docWithBodies('Test'), persist: vi.fn() });
const starRack = (s: ReturnType<typeof session>, dimension: 'I' | 'II') =>
  s.getDoc().rack.bodies.star!.dimensions.find((d: { id: string }) => d.id === dimension)!.sound.rack as { slotId: string; moduleId: string }[];

describe('Body axes', () => {
  it("sits only in a Star dimension, one at most, at the head", () => {
    const s = session();
    expect(() => s.addModule({ body: 'world', dimension: 'I', moduleId: AXES })).toThrow(/kindNotAllowed/);
    s.addModule({ body: 'star', dimension: 'I', moduleId: 'ps.reverb' });
    s.addModule({ body: 'star', dimension: 'I', moduleId: AXES, index: 0 });
    expect(starRack(s, 'I').map((slot) => slot.moduleId)).toEqual([AXES, 'ps.reverb']);
    expect(() => s.addModule({ body: 'star', dimension: 'I', moduleId: AXES })).toThrow(/axesThere/);
  });

  it('stays at the head whatever adds or moves: the assistant too', () => {
    const s = session();
    s.addModule({ body: 'star', dimension: 'I', moduleId: 'ps.reverb' });
    // No index: still the head, not the effects' end.
    s.addModule({ body: 'star', dimension: 'I', moduleId: AXES });
    expect(starRack(s, 'I').map((slot) => slot.moduleId)).toEqual([AXES, 'ps.reverb']);
    const reverb = starRack(s, 'I')[1].slotId;
    s.moveModule({ body: 'star', dimension: 'I', slotId: reverb, index: 0 });
    expect(starRack(s, 'I').map((slot) => slot.moduleId)).toEqual([AXES, 'ps.reverb']);
    const raw = s.getDoc().rack;
    raw.bodies.star!.dimensions[0].sound.rack.reverse();
    expect(validateRack(raw).errors.map((e) => e.code)).toContain('BODY_AXES_PLACE');
  });

  it('takes none of the three effect places, and passes the release gate', () => {
    const s = session();
    s.addModule({ body: 'star', dimension: 'I', moduleId: AXES });
    for (const id of ['ps.reverb', 'ps.delay', 'ps.compressor']) s.addModule({ body: 'star', dimension: 'I', moduleId: id });
    expect(starRack(s, 'I')).toHaveLength(4);
    expect(validateRack(s.getDoc().rack).errors.filter((e) => e.path.startsWith('bodies.star'))).toEqual([]);
  });

  it("takes its dimension's mappings onto the bodies' axes with it", () => {
    const s = session();
    s.setDimensionEnabled({ body: 'star', dimension: 'II', enabled: true });
    const axes = s.addModule({ body: 'star', dimension: 'II', moduleId: AXES });
    s.addAxisMapping({ body: 'star', dimension: 'II', axis: 'x', mapping: { module: 'world.I', parameter: 'y' } });
    expect(axisMappingsOf(s.getDoc().rack, 'star', 'II').x).toHaveLength(1);
    s.removeModule({ body: 'star', dimension: 'II', slotId: axes });
    expect(axisMappingsOf(s.getDoc().rack, 'star', 'II').x).toEqual([]);
  });
});
