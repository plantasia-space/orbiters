import { describe, expect, it, vi } from 'vitest';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { addProblemAtPoint, insertPoints, kindOf, removeProblem, replaceProblem } from '../../../src/ui/react/studio/rack/rackKinds';
import { newOrbiterRack, rackOf, startingRack, withRack, type BodyKey, type Rack } from '../../../src/ui/react/studio/rack/stageRack';
import { toStudioDoc } from '../../../src/ui/react/studio/session/orbiterRecord';
import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { docWithBodies, withBodies } from '../../fixtures/withBodies';

const slot = (n: number, moduleId: string) => ({ slotId: `world.I.sound.${n}`, moduleId, moduleVersion: MODULE_CATALOG.get(moduleId)!.version, params: {} });
/** The rack an Orbiter saved before racks opens on: the fixture, with the Ring its Worlds drew. */

const worldI = (moduleIds: string[]) => withRack(withBodies(startingRack()), 'world', 'I', moduleIds.map((id, i) => slot(i + 1, id)));

/** What each place the drawer offers would list as addable (not greyed), by kind. */
function offered(rack: Rack, body: BodyKey = 'world') {
  return insertPoints(rackOf(rack, body, 'I')).map((point) => ({
    point,
    kinds: [...new Set(MODULE_CATALOG.list().filter((d) => !addProblemAtPoint(rack, body, 'I', d.id, point)).map((d) => kindOf(d.id)))].sort(),
  }));
}

describe('a new Orbiter', () => {
  it('starts as the World alone, with nothing in its I but its Channel', () => {
    expect(newOrbiterRack().bodies.moon).toBeNull();
    expect(newOrbiterRack().bodies.star).toBeNull();
    expect(rackOf(newOrbiterRack(), 'world', 'I').map((slot) => slot.moduleId)).toEqual(['ps.channel']);
    expect(toStudioDoc({ status: 'placeholder' }).rack).toEqual(newOrbiterRack());
  });

  it('keeps the audio player for an Orbiter that plays a track and has no rack yet', () => {
    expect(toStudioDoc({ status: 'draft', entitiesPreview: { trackId: 't1' } }).rack).toEqual(startingRack());
    // One with no track picked plays nothing: it starts empty, as a new one does.
    expect(toStudioDoc({ status: 'draft' }).rack).toEqual(newOrbiterRack());
    // A session this Studio cannot read is never taken for none.
    expect(toStudioDoc({ status: 'placeholder', orbiterSession: { bodies: {}, schemaVersion: 999 } }).rack).toEqual(startingRack());
  });
});

describe('where the drawer offers to add a module', () => {
  it('an empty rack that makes the sound: one place, an instrument first', () => {
    expect(offered(withBodies(newOrbiterRack()))).toEqual([{ point: { from: 0, at: 0 }, kinds: ['instrument'] }]);
  });

  it('refuses an effect before a sound-making dimension has its instrument, wherever it comes from', () => {
    const s = createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: withBodies(newOrbiterRack()) }, persist: vi.fn() });
    expect(() => s.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.bitcrusher' })).toThrow(/instrumentFirst/);
  });

  it('an audio player: nothing in front of it (the drawer hides that place), effects after it', () => {
    expect(offered(worldI(['ps.trackPlayer']))).toEqual([
      { point: { from: 0, at: 0 }, kinds: [] },
      { point: { from: 1, at: 1 }, kinds: ['effect'] },
    ]);
  });

  it('a notes instrument: the note chain in front of it, effects after it', () => {
    expect(offered(worldI(['ps.subtractive']))).toEqual([
      { point: { from: 0, at: 0 }, kinds: ['generator', 'midi'] },
      { point: { from: 1, at: 1 }, kinds: ['effect'] },
    ]);
  });

  it('a sequencer is offered in front of the synth even behind a MIDI effect, and goes first', () => {
    const rack = worldI(['ps.scale', 'ps.subtractive']);
    const [front] = insertPoints(rackOf(rack, 'world', 'I'));
    expect(front).toEqual({ from: 0, at: 1 });
    expect(addProblemAtPoint(rack, 'world', 'I', 'ps.stepSequencer', front)).toBeNull();
  });

  it('a Moon: effects at the end only', () => {
    const moon = withRack(withBodies(startingRack()), 'moon', 'I', [{ ...slot(1, 'ps.bitcrusher'), slotId: 'moon.I.sound.1' }]);
    expect(offered(moon, 'moon')).toEqual([
      { point: { from: 0, at: 0 }, kinds: [] },
      { point: { from: 1, at: 1 }, kinds: ['effect'] },
    ]);
  });
});

describe('an audio player in the place of a synth that MIDI modules play into', () => {
  const at = { body: 'world', dimension: 'I' } as const;
  const studio = () => createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: worldI(['ps.stepSequencer', 'ps.scale', 'ps.subtractive']) }, persist: vi.fn() });
  const ids = (s: ReturnType<typeof studio>) => rackOf(s.getDoc().rack as Rack, 'world', 'I').map((slot) => slot.moduleId);

  it('says why, so the drawer can ask first', () => {
    const rack = worldI(['ps.stepSequencer', 'ps.scale', 'ps.subtractive']);
    expect(replaceProblem(rack, 'world', 'I', 'world.I.sound.3', 'ps.trackPlayer')).toBe('needsNotes');
    expect(removeProblem(rack, 'world', 'I', 'world.I.sound.3')).toBe('needsNotes');
    expect(removeProblem(rack, 'world', 'I', 'world.I.sound.2')).toBeNull();
  });

  it('is refused unless the MIDI modules go too, then done in one undo step', () => {
    const s = studio();
    expect(() => s.replaceModule({ ...at, slotId: 'world.I.sound.3', moduleId: 'ps.trackPlayer' })).toThrow(/needsNotes/);
    s.replaceModule({ ...at, slotId: 'world.I.sound.3', moduleId: 'ps.trackPlayer', dropNotes: true });
    expect(ids(s)).toEqual(['ps.trackPlayer']);
    s.undo();
    expect(ids(s)).toEqual(['ps.stepSequencer', 'ps.scale', 'ps.subtractive']);
  });

  it('removing the synth takes them too when asked', () => {
    const s = studio();
    expect(() => s.removeModule({ ...at, slotId: 'world.I.sound.3' })).toThrow(/needsNotes/);
    s.removeModule({ ...at, slotId: 'world.I.sound.3', dropNotes: true });
    expect(ids(s)).toEqual([]);
  });
});
