import { describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { legalShapes } from '../../../src/ui/react/studio/dimensions/routingPresets';
import { normalizeRack } from '../../../src/rack/normalize';
import { docWithBodies } from '../../fixtures/withBodies';

// II and III take notes instruments (only I plays the track): the catalog's test synth, behind its
// development flag, set before the catalog loads.
vi.hoisted(() => {
  (globalThis as { location?: { search: string } }).location = { search: '?noteModules=1' };
});
const SYNTH = 'test.notes.instrument';

function session() {
  return createStudioSession({ initialDoc: docWithBodies('Test'), persist: vi.fn() });
}
/** A Notes Orbiter: World I plays the synth, so II and III may hold one too (an Audio Orbiter's hold effects). */
function notesSession() {
  const s = session();
  const track = s.docStore.getSnapshot().doc.rack.bodies.world.dimensions[0].sound.rack.find((slot: { moduleId: string }) => slot.moduleId === 'ps.trackPlayer');
  if (track) s.replaceModule({ body: 'world', dimension: 'I', slotId: track.slotId, moduleId: SYNTH });
  else s.addModule({ body: 'world', dimension: 'I', moduleId: SYNTH });
  return s;
}
const rack = (s: ReturnType<typeof session>) => s.docStore.getSnapshot().doc.rack;
const stagesOf = (s: ReturnType<typeof session>, body: 'world' | 'moon' | 'star') => rack(s).bodies[body]!.routing.stages;
/** A body starts with dimension I only: grow its stack to three, as the author would. */
const growStack = (s: ReturnType<typeof session>, body: 'moon' | 'star') => {
  s.setDimensionEnabled({ body, dimension: 'II', enabled: true });
  s.setDimensionEnabled({ body, dimension: 'III', enabled: true });
};
const enabledOf = (s: ReturnType<typeof session>, body: 'world' | 'moon' | 'star') =>
  rack(s).bodies[body]!.dimensions.filter((d: { enabled: boolean }) => d.enabled).map((d: { id: string }) => d.id);

describe('switching dimensions on and off', () => {
  it('switches on only the next one up, and wires it after the instrument', () => {
    const s = session();
    expect(enabledOf(s, 'world')).toEqual(['I']);
    expect(() => s.setDimensionEnabled({ body: 'world', dimension: 'III', enabled: true })).toThrow(/notNext/);
    s.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true });
    expect(enabledOf(s, 'world')).toEqual(['I', 'II']);
    // II has no instrument, so it can only come after I.
    expect(stagesOf(s, 'world')).toEqual([['I'], ['II']]);
  });

  it('switches off only the last one, never I, and one undo brings it back', () => {
    const s = session();
    expect(enabledOf(s, 'moon')).toEqual(['I']);
    growStack(s, 'moon');
    expect(enabledOf(s, 'moon')).toEqual(['I', 'II', 'III']);
    // The Moon switches on side by side.
    expect(stagesOf(s, 'moon')).toEqual([['I', 'II', 'III']]);
    expect(() => s.setDimensionEnabled({ body: 'moon', dimension: 'II', enabled: false })).toThrow(/notLast/);
    s.setRouting({ body: 'moon', stages: [['I'], ['II'], ['III']] });
    s.setDimensionEnabled({ body: 'moon', dimension: 'III', enabled: false });
    expect(enabledOf(s, 'moon')).toEqual(['I', 'II']);
    expect(stagesOf(s, 'moon')).toEqual([['I', 'II']]);
    s.undo();
    expect(enabledOf(s, 'moon')).toEqual(['I', 'II', 'III']);
    expect(stagesOf(s, 'moon')).toEqual([['I'], ['II'], ['III']]);

    const one = session();
    expect(() => one.setDimensionEnabled({ body: 'world', dimension: 'I', enabled: false })).toThrow(/alwaysOn/);
  });
});

describe('wiring a body', () => {
  it('takes any common shape in the Moon', () => {
    const s = session();
    growStack(s, 'moon');
    expect(legalShapes(rack(s), 'moon')).toHaveLength(4);
    s.setRouting({ body: 'moon', stages: [['I'], ['II', 'III']] });
    expect(stagesOf(s, 'moon')).toEqual([['I'], ['II', 'III']]);
    expect(() => s.setRouting({ body: 'moon', stages: [['II'], ['I', 'III']] })).toThrow(/illegalRouting/);
  });

  it("runs the Star's I first and alone: the Main mix it shows is ahead of every Star dimension", () => {
    const s = session();
    s.setDimensionEnabled({ body: 'star', dimension: 'II', enabled: true });
    expect(legalShapes(rack(s), 'star')).toEqual([[['I'], ['II']]]);
    expect(() => s.setRouting({ body: 'star', stages: [['I', 'II']] })).toThrow(/illegalRouting/);
    s.setDimensionEnabled({ body: 'star', dimension: 'III', enabled: true });
    expect(legalShapes(rack(s), 'star')).toEqual([[['I'], ['II'], ['III']], [['I'], ['II', 'III']]]);
    s.setRouting({ body: 'star', stages: [['I'], ['II', 'III']] });
    expect(stagesOf(s, 'star')).toEqual([['I'], ['II', 'III']]);
    expect(() => s.setRouting({ body: 'star', stages: [['I', 'II', 'III']] })).toThrow(/illegalRouting/);

    // A Star saved beside I (before the rule) loads with I first, the rest as they were after it.
    const doc = docWithBodies('Test');
    for (const d of doc.rack.bodies.star!.dimensions) d.enabled = true;
    doc.rack.bodies.star!.routing.stages = [['I', 'II'], ['III']];
    expect(normalizeRack(doc.rack)!.bodies.star!.routing.stages).toEqual([['I'], ['II'], ['III']]);
    doc.rack.bodies.star!.routing.stages = [['I', 'II', 'III']];
    expect(normalizeRack(doc.rack)!.bodies.star!.routing.stages).toEqual([['I'], ['II', 'III']]);
  });

  it("keeps the World's first stage to I and the dimensions with an instrument", () => {
    const s = session();
    s.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true });
    // II holds no instrument: side by side with I is not offered, and refused.
    expect(legalShapes(rack(s), 'world')).toEqual([[['I'], ['II']]]);
    expect(() => s.setRouting({ body: 'world', stages: [['I', 'II']] })).toThrow(/illegalRouting/);

    // With an instrument (as a loaded Orbiter may have), II belongs in the first stage, beside I.
    const doc = docWithBodies('Test');
    const ii = doc.rack.bodies.world.dimensions[1];
    ii.enabled = true;
    ii.sound.rack = [{ slotId: 'world.II.sound.1', moduleId: SYNTH, moduleVersion: '1.0.0', params: {} }];
    doc.rack.bodies.world.routing.stages = [['I'], ['II']];
    const withTwo = createStudioSession({ initialDoc: doc, persist: vi.fn() });
    expect(legalShapes(rack(withTwo), 'world')).toEqual([[['I', 'II']]]);
    withTwo.setRouting({ body: 'world', stages: [['I', 'II']] });
    expect(stagesOf(withTwo, 'world')).toEqual([['I', 'II']]);
  });

  it("re-wires the World when taking out an instrument leaves a first stage it may no longer have", () => {
    const doc = docWithBodies('Test');
    const ii = doc.rack.bodies.world.dimensions[1];
    ii.enabled = true;
    ii.sound.rack = [{ slotId: 'world.II.sound.1', moduleId: SYNTH, moduleVersion: '1.0.0', params: {} }];
    doc.rack.bodies.world.routing.stages = [['I', 'II']];
    const s = createStudioSession({ initialDoc: doc, persist: vi.fn() });
    s.removeModule({ body: 'world', dimension: 'II', slotId: 'world.II.sound.1' });
    expect(stagesOf(s, 'world')).toEqual([['I'], ['II']]);
    s.undo();
    expect(stagesOf(s, 'world')).toEqual([['I', 'II']]);
  });
});

describe('a second instrument in the World', () => {
  it('moves the dimension into the first stage with the instrument, and one undo brings back both', () => {
    const s = notesSession();
    s.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true });
    expect(stagesOf(s, 'world')).toEqual([['I'], ['II']]);

    const slotId = s.addModule({ body: 'world', dimension: 'II', moduleId: SYNTH });
    expect(rack(s).bodies.world.dimensions[1].sound.rack.map((slot: { slotId: string }) => slot.slotId)).toEqual([slotId, 'world.II.sound.1']);
    expect(stagesOf(s, 'world')).toEqual([['I', 'II']]);
    // The Dimensions tab offers only the shape that seats both instruments.
    expect(legalShapes(rack(s), 'world')).toEqual([[['I', 'II']]]);
    expect(() => s.setRouting({ body: 'world', stages: [['I'], ['II']] })).toThrow(/illegalRouting/);

    s.undo();
    expect(rack(s).bodies.world.dimensions[1].sound.rack.map((slot: { moduleId: string }) => slot.moduleId)).toEqual(['ps.channel']);
    expect(stagesOf(s, 'world')).toEqual([['I'], ['II']]);
    expect(legalShapes(rack(s), 'world')).toEqual([[['I'], ['II']]]);
  });

  it('takes one instrument per dimension, and none in a dimension that is off or outside the World', () => {
    const s = notesSession();
    s.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true });
    // Only I plays the track: a track instrument in II is refused.
    expect(() => s.addModule({ body: 'world', dimension: 'II', moduleId: 'ps.trackPlayer' })).toThrow(/trackInFirstOnly/);
    s.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: false });
    expect(() => s.addModule({ body: 'world', dimension: 'II', moduleId: SYNTH })).toThrow(/kindNotAllowed/);
    s.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true });
    s.addModule({ body: 'world', dimension: 'II', moduleId: SYNTH });
    expect(() => s.addModule({ body: 'world', dimension: 'II', moduleId: SYNTH })).toThrow(/instrumentThere/);
    expect(() => s.addModule({ body: 'moon', dimension: 'II', moduleId: SYNTH })).toThrow(/kindNotAllowed/);
  });

  it('seats an instrument in III beside I, with II after them', () => {
    const s = notesSession();
    s.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true });
    s.setDimensionEnabled({ body: 'world', dimension: 'III', enabled: true });
    expect(stagesOf(s, 'world')).toEqual([['I'], ['II'], ['III']]);

    s.addModule({ body: 'world', dimension: 'III', moduleId: SYNTH });
    expect(stagesOf(s, 'world')).toEqual([['I', 'III'], ['II']]);
    expect(legalShapes(rack(s), 'world')).toEqual([[['I', 'III'], ['II']]]);
    s.setRouting({ body: 'world', stages: [['I', 'III'], ['II']] });

    // An instrument in II too: all three side by side.
    s.addModule({ body: 'world', dimension: 'II', moduleId: SYNTH });
    expect(stagesOf(s, 'world')).toEqual([['I', 'II', 'III']]);
    s.undo();
    expect(stagesOf(s, 'world')).toEqual([['I', 'III'], ['II']]);
    s.undo();
    expect(stagesOf(s, 'world')).toEqual([['I'], ['II'], ['III']]);
  });
});

describe('one track per Orbiter', () => {
  it('swaps no track instrument into II: it plays notes, beside the notes in I', () => {
    const s = notesSession();
    s.setDimensionEnabled({ body: 'world', dimension: 'II', enabled: true });
    const slotId = s.addModule({ body: 'world', dimension: 'II', moduleId: SYNTH });
    expect(() => s.replaceModule({ body: 'world', dimension: 'II', slotId, moduleId: 'ps.trackPlayer' })).toThrow(/trackInFirstOnly/);
  });
});
