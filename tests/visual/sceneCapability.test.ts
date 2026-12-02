/**
 * The visual rack in the Studio document: its modules are added, removed, moved, replaced and set
 * through capabilities (validated, undoable, a knob turn is one step), independent of the sound rack.
 * Auto visuals adds the module a sound module suggests and maps its Amount with its sound, at the
 * moment of adding and of mapping only.
 */
import { describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../src/ui/react/studio/session/studioSession';
import { axisMappingsOf, dimensionOf, startingRack, visualRackOf, type Rack } from '../../src/ui/react/studio/rack/stageRack';
import { normalizeRack } from '../../src/rack';
import { autoAxisName } from '../../src/audio/modules/axisNames';
import { captionOf, moduleNameOf } from '../../src/audio/modules/mappingTargets';
import { withBodies, docWithBodies } from '../fixtures/withBodies';

/** The fixture without the Ring each World dimension starts with: these tests fill the visual rack themselves. */
const bare = () => {
  const rack = withBodies(startingRack());
  const world = { ...rack.bodies.world, dimensions: rack.bodies.world.dimensions.map((d) => ({ ...d, visual: { ...d.visual, rack: [] } })) };
  return { ...rack, bodies: { ...rack.bodies, world } };
};
const session = (rack: Rack = bare()) => createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack }, persist: vi.fn() });
const at = { body: 'world', dimension: 'I' } as const;
const V1 = 'world.I.visual.1';
const visual = (s: ReturnType<typeof session>) => visualRackOf(s.getDoc().rack, 'world', 'I');
const x = (s: ReturnType<typeof session>) => axisMappingsOf(s.getDoc().rack, 'world', 'I').x;

describe('a visual module, on its own', () => {
  it('is added to the visual rack with no sound module of its own, on, reacting to its body at its designed React', () => {
    const s = session();
    const slotId = s.addVisual({ ...at, moduleId: 'ps.loFi' });
    expect(slotId).toBe(V1);
    expect(visual(s)).toEqual([{ slotId: V1, moduleId: 'ps.loFi', moduleVersion: '1.0.0', on: true, params: {}, input: 'world', react: 60 }]);
    // On the Star it listens to the Star: its own body's group.
    s.addVisual({ body: 'star', dimension: 'I', moduleId: 'ps.loFi' });
    expect(visualRackOf(s.getDoc().rack, 'star', 'I')[0]).toMatchObject({ slotId: 'star.I.visual.1', input: 'star' });
    s.undo();
    s.undo();
    expect(visual(s)).toEqual([]);
  });

  it('holds three at most, and refuses a module the catalogue does not have', () => {
    const s = session();
    for (let n = 0; n < 3; n += 1) s.addVisual({ ...at, moduleId: 'ps.testGlow' });
    expect(visual(s).map((slot) => slot.slotId)).toEqual([V1, 'world.I.visual.2', 'world.I.visual.3']);
    expect(() => s.addVisual({ ...at, moduleId: 'ps.testGlow' })).toThrow(/rackFull/);
    expect(() => s.addVisual({ body: 'world', dimension: 'II', moduleId: 'ps.nope' })).toThrow(/unknownModule/);
  });

  it('sets its power, knobs, Input, React and Stopped, sparse, each switch or turn one undo step', () => {
    const s = session();
    s.addVisual({ ...at, moduleId: 'ps.loFi' });
    s.setVisual({ ...at, slotId: V1, params: { clip: 20 } }, 'preview');
    s.setVisual({ ...at, slotId: V1, params: { clip: 70 } }, 'commit');
    expect(visual(s)[0].params).toEqual({ clip: 70 });
    s.undo();
    expect(visual(s)[0].params).toEqual({});
    s.setVisual({ ...at, slotId: V1, input: 'star', react: 100, stopped: true, on: false });
    expect(visual(s)[0]).toMatchObject({ on: false, input: 'star', react: 100, stopped: true });
    // None, 0 and off are stored as absent.
    s.setVisual({ ...at, slotId: V1, input: null, react: 0, stopped: false });
    expect(visual(s)[0]).toEqual({ slotId: V1, moduleId: 'ps.loFi', moduleVersion: '1.0.0', on: false, params: {} });
    s.undo();
    expect(visual(s)[0]).toMatchObject({ input: 'star', react: 100, stopped: true });
  });

  it('refuses an unknown knob, a value out of range, an unknown Input and a slot that is not there', () => {
    const s = session();
    s.addVisual({ ...at, moduleId: 'ps.loFi' });
    expect(() => s.setVisual({ ...at, slotId: V1, params: { loud: 1 } })).toThrow(/unknownParameter/);
    expect(() => s.setVisual({ ...at, slotId: V1, params: { amount: 101 } })).toThrow(/outOfRange/);
    expect(() => s.setVisual({ ...at, slotId: V1, react: 120 })).toThrow();
    expect(() => s.setVisual({ ...at, slotId: V1, input: 'sun' as never })).toThrow(/invalidInput/);
    expect(() => s.setVisual({ ...at, slotId: 'world.I.visual.9', on: true })).toThrow(/noSlot/);
  });

  it('is mapped by its own slot id, keeps where the axis left it when unmapped, and takes its mappings when removed', () => {
    const s = session();
    s.addVisual({ ...at, moduleId: 'ps.loFi' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: V1, parameter: 'clip' } });
    expect(x(s)).toEqual([expect.objectContaining({ module: V1, parameter: 'clip' })]);
    expect(() => s.addAxisMapping({ ...at, axis: 'y', mapping: { module: V1, parameter: 'nope' } })).toThrow();
    s.removeAxisMapping({ ...at, module: V1, parameter: 'clip', value: 87 });
    expect(visual(s)[0].params).toEqual({ clip: 87 });
    expect(x(s)).toEqual([]);
    s.undo();
    expect(x(s)).toHaveLength(1);
    expect(visual(s)[0].params).toEqual({});
    s.removeVisual({ ...at, slotId: V1 });
    expect(visual(s)).toEqual([]);
    expect(x(s)).toEqual([]);
    s.undo();
    expect(x(s)).toHaveLength(1);
  });

  it('moves in its rack with its mappings, and is replaced in place without them', () => {
    const s = session();
    s.addVisual({ ...at, moduleId: 'ps.loFi' });
    const glow = s.addVisual({ ...at, moduleId: 'ps.testGlow' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: V1, parameter: 'clip' } });
    s.moveVisual({ ...at, slotId: V1, index: 1 });
    expect(visual(s).map((slot) => slot.slotId)).toEqual([glow, V1]);
    expect(x(s)).toHaveLength(1);
    s.setVisual({ ...at, slotId: V1, on: false });
    s.replaceVisual({ ...at, slotId: V1, moduleId: 'ps.testGlow' });
    // The same slot, another module: it arrives as a new one does, keeping the slot's power.
    expect(visual(s)[1]).toEqual({ slotId: V1, moduleId: 'ps.testGlow', moduleVersion: '1.0.0', on: false, params: {}, input: 'world' });
    expect(x(s)).toEqual([]);
  });
});

describe('Auto visuals', () => {
  it('adds the visual module a new sound module suggests, in the same undo step, and remembers who suggested it', () => {
    const s = session();
    const slotId = s.addModule({ ...at, moduleId: 'ps.filters' });
    expect(visual(s)).toEqual([{ slotId: V1, moduleId: 'ps.testGlow', moduleVersion: '1.0.0', on: true, params: {}, input: 'world', suggestedBy: slotId }]);
    // A module that suggests none adds none.
    s.addModule({ ...at, moduleId: 'ps.compressor' });
    expect(visual(s)).toHaveLength(1);
    s.undo();
    s.undo();
    expect(visual(s)).toEqual([]);
  });

  it('never ties them: removing the sound module keeps the visual module and its mappings, without the memory', () => {
    const s = session();
    const slotId = s.addModule({ ...at, moduleId: 'ps.filters' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: V1, parameter: 'amount' } });
    s.removeModule({ ...at, slotId });
    expect(visual(s)).toEqual([{ slotId: V1, moduleId: 'ps.testGlow', moduleVersion: '1.0.0', on: true, params: {}, input: 'world' }]);
    expect(x(s).map((m) => m.module)).toEqual([V1]);
  });

  it('never ties them: removing the visual module keeps the sound module, and a later mapping never brings it back', () => {
    const s = session();
    const slotId = s.addModule({ ...at, moduleId: 'ps.filters' });
    s.removeVisual({ ...at, slotId: V1 });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: slotId, parameter: 'position' } });
    expect(visual(s)).toEqual([]);
    expect(x(s).map((m) => m.module)).toEqual([slotId]);
  });

  it("maps the suggested module's Amount to the axis its sound is mapped to, at the designed sweep, in the same step", () => {
    const s = session();
    const slotId = s.addModule({ ...at, moduleId: 'ps.filters' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: slotId, parameter: 'position' } });
    expect(x(s)).toEqual([
      expect.objectContaining({ module: slotId, parameter: 'position' }),
      expect.objectContaining({ module: V1, parameter: 'amount', min: 0, equilibrium: 60, max: 100 }),
    ]);
    s.undo();
    expect(x(s)).toEqual([]);
  });

  it('drops the Amount that followed a sound when the axis stops driving that sound, and names the axis automatically again', () => {
    const s = session();
    const slotId = s.addModule({ ...at, moduleId: 'ps.filters' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: slotId, parameter: 'position' } });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: slotId, parameter: 'resonance' } });
    s.setAxisName({ ...at, axis: 'x', name: 'Sweep' });
    // Another parameter of the sound is still on the axis: the Amount keeps following, the name stays.
    s.removeAxisMapping({ ...at, module: slotId, parameter: 'position' });
    expect(x(s).map((m) => m.module)).toEqual([V1, slotId]);
    expect(dimensionOf(s.getDoc().rack, 'world', 'I')!.axes.x.name).toBe('Sweep');
    // The last one: the axis drives nothing, so play hides it, and it has no name of its own.
    s.removeAxisMapping({ ...at, module: slotId, parameter: 'resonance' });
    expect(x(s)).toEqual([]);
    expect(dimensionOf(s.getDoc().rack, 'world', 'I')!.axes.x).not.toHaveProperty('name');
    s.undo();
    expect(x(s).map((m) => m.module)).toEqual([V1, slotId]);
    expect(dimensionOf(s.getDoc().rack, 'world', 'I')!.axes.x.name).toBe('Sweep');
  });

  it('lets the Amount go however the sound leaves the axis, but not while Auto visuals is off or another axis keeps its own', () => {
    const s = session();
    const slotId = s.addModule({ ...at, moduleId: 'ps.filters' });
    const y = () => axisMappingsOf(s.getDoc().rack, 'world', 'I').y;
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: slotId, parameter: 'position' } });
    // Moved to Y: X no longer drives the sound, so its Amount goes; Y has none (it follows one axis).
    s.moveAxisMapping({ ...at, module: slotId, parameter: 'position', axis: 'y' });
    expect(x(s)).toEqual([]);
    expect(y().map((m) => m.module)).toEqual([slotId]);
    s.undo();
    // Auto visuals off: the Amount is the author's to remove.
    s.setAutoVisuals({ ...at, auto: false });
    s.removeAxisMapping({ ...at, module: slotId, parameter: 'position' });
    expect(x(s).map((m) => m.module)).toEqual([V1]);
  });

  it("follows one axis only, an author's removal stays, and a module added by hand follows nothing", () => {
    const s = session();
    const slotId = s.addModule({ ...at, moduleId: 'ps.filters' });
    const own = s.addVisual({ ...at, moduleId: 'ps.loFi' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: slotId, parameter: 'position' } });
    s.addAxisMapping({ ...at, axis: 'y', mapping: { module: slotId, parameter: 'resonance' } });
    expect(axisMappingsOf(s.getDoc().rack, 'world', 'I').y.map((m) => m.module)).toEqual([slotId]);
    expect(x(s).map((m) => m.module)).not.toContain(own);
    s.removeAxisMapping({ ...at, module: V1, parameter: 'amount' });
    s.editAxisMapping({ ...at, module: slotId, parameter: 'position', edit: { max: 0.5 } }, 'commit');
    expect(x(s).map((m) => m.module)).toEqual([slotId]);
  });

  it('acts when adding and when mapping only: off, nothing is added or mapped; switching it on later adds nothing by itself', () => {
    const s = session();
    s.setAutoVisuals({ ...at, auto: false });
    expect(dimensionOf(s.getDoc().rack, 'world', 'I')!.visual.auto).toBe(false);
    const slotId = s.addModule({ ...at, moduleId: 'ps.filters' });
    expect(visual(s)).toEqual([]);
    // Back on (stored as absent): nothing appears for the module already there.
    s.setAutoVisuals({ ...at, auto: true });
    expect(dimensionOf(s.getDoc().rack, 'world', 'I')!.visual).not.toHaveProperty('auto');
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: slotId, parameter: 'position' } });
    expect(visual(s)).toEqual([]);
    expect(x(s).map((m) => m.module)).toEqual([slotId]);
    // A suggested module there, Auto visuals off: its sound is mapped alone.
    const second = s.addModule({ ...at, moduleId: 'ps.filters' });
    s.setAutoVisuals({ ...at, auto: false });
    s.addAxisMapping({ ...at, axis: 'y', mapping: { module: second, parameter: 'position' } });
    expect(axisMappingsOf(s.getDoc().rack, 'world', 'I').y.map((m) => m.module)).toEqual([second]);
  });

  it('keeps its one suggested module when the sound module is replaced by another that suggests the same', () => {
    const s = session();
    const slotId = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.setVisual({ ...at, slotId: V1, params: { clip: 40 } });
    s.replaceModule({ ...at, slotId, moduleId: 'ps.saturator' });
    expect(visual(s)).toEqual([expect.objectContaining({ slotId: V1, moduleId: 'ps.loFi', params: { clip: 40 }, suggestedBy: slotId })]);
    // One that suggests another module (or none) leaves it there, without the memory, and brings its own.
    s.replaceModule({ ...at, slotId, moduleId: 'ps.filters' });
    expect(visual(s).map((v) => [v.moduleId, v.suggestedBy])).toEqual([['ps.loFi', undefined], ['ps.testGlow', slotId]]);
  });

  it('adds nothing to a full visual rack, and never suggests the same module twice for one sound module', () => {
    const s = session();
    for (let n = 0; n < 3; n += 1) s.addVisual({ ...at, moduleId: 'ps.loFi' });
    s.addModule({ ...at, moduleId: 'ps.filters' });
    expect(visual(s).map((slot) => slot.moduleId)).toEqual(['ps.loFi', 'ps.loFi', 'ps.loFi']);
  });
});

describe('a visual module embedded in its instrument (the Granular\'s Grain disk)', () => {
  const granular = (s: ReturnType<typeof session>) => {
    for (const slot of dimensionOf(s.getDoc().rack, 'world', 'I')!.sound.rack) if (slot.moduleId === 'ps.trackPlayer') s.removeModule({ ...at, slotId: slot.slotId });
    return s.addModule({ ...at, moduleId: 'ps.granular' }) as string;
  };

  it('comes with its instrument, whatever Auto visuals says, and takes none of the three places', () => {
    const s = session();
    s.setAutoVisuals({ ...at, auto: false });
    const slotId = granular(s);
    expect(visual(s)).toEqual([{ slotId: V1, moduleId: 'ps.grainDisk', moduleVersion: '1.0.0', on: true, params: {}, link: slotId, suggestedBy: slotId }]);
    for (let n = 0; n < 3; n += 1) s.addVisual({ ...at, moduleId: 'ps.loFi' });
    expect(visual(s).map((v) => v.moduleId)).toEqual(['ps.loFi', 'ps.loFi', 'ps.loFi', 'ps.grainDisk']);
    expect(() => s.addVisual({ ...at, moduleId: 'ps.loFi' })).toThrow(/rackFull/);
  });

  it('is never added, removed, moved or replaced on its own: it is switched off and on', () => {
    const s = session();
    expect(() => s.addVisual({ ...at, moduleId: 'ps.grainDisk' })).toThrow(/embedded/);
    const slotId = granular(s);
    // Its Granular holds one already.
    expect(() => s.addVisual({ ...at, moduleId: 'ps.grainDisk', link: slotId })).toThrow(/embedded/);
    expect(() => s.removeVisual({ ...at, slotId: V1 })).toThrow(/embedded/);
    expect(() => s.moveVisual({ ...at, slotId: V1, index: 0 })).toThrow(/embedded/);
    expect(() => s.replaceVisual({ ...at, slotId: V1, moduleId: 'ps.loFi' })).toThrow(/embedded/);
    const loFi = s.addVisual({ ...at, moduleId: 'ps.loFi' }) as string;
    expect(() => s.replaceVisual({ ...at, slotId: loFi, moduleId: 'ps.grainDisk' })).toThrow(/embedded/);
    s.setVisual({ ...at, slotId: V1, on: false });
    expect(visual(s).find((v) => v.slotId === V1)).toMatchObject({ on: false, link: slotId });
    expect(() => s.setVisual({ ...at, slotId: V1, input: 'world' })).toThrow(/embedded/);
  });

  it('switches with its instrument\'s Panel in one step, and comes back to a Granular saved without it', () => {
    const s = session();
    const slotId = granular(s);
    const halves = () => [dimensionOf(s.getDoc().rack, 'world', 'I')!.visual.panels.find((panel) => panel.slotId === slotId)?.on, visual(s).find((v) => v.link === slotId)?.on];
    s.setDevicePanel({ ...at, slotId, on: false, scene: false });
    expect(halves()).toEqual([false, false]);
    s.undo();
    expect(halves()).toEqual([true, true]);
    // A module with no embedded visual module has no such half.
    const filter = s.addModule({ ...at, moduleId: 'ps.filters' }) as string;
    expect(() => s.setDevicePanel({ ...at, slotId: filter, scene: true })).toThrow(/noScene/);
  });

  it('is one per instrument in a record: an orphan and a second one are dropped when it is read', () => {
    const s = session();
    const slotId = granular(s);
    const rack = s.getDoc().rack;
    const world = rack.bodies.world;
    const disk = visual(s)[0];
    const dimensions = world.dimensions.map((d) => (d.id === 'I' ? { ...d, visual: { ...d.visual, rack: [
      { ...disk, slotId: 'world.I.visual.7', link: undefined },
      disk,
      { ...disk, slotId: 'world.I.visual.8' },
      { slotId: 'world.I.visual.9', moduleId: 'ps.loFi', moduleVersion: '1.0.0', on: true, params: {}, link: slotId },
    ] } } : d));
    const read = normalizeRack({ ...rack, bodies: { ...rack.bodies, world: { ...world, dimensions } } })!;
    expect(read.bodies.world!.dimensions[0].visual.rack.map((v) => [v.slotId, v.moduleId, v.link])).toEqual([
      [V1, 'ps.grainDisk', slotId],
      ['world.I.visual.9', 'ps.loFi', undefined],
    ]);
  });

  it('leaves with its instrument, and the mappings of its knobs with it', () => {
    const s = session();
    const slotId = granular(s);
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: V1, parameter: 'amount' } });
    expect(x(s).map((m) => m.module)).toEqual([V1]);
    s.removeModule({ ...at, slotId });
    expect(visual(s)).toEqual([]);
    expect(x(s)).toEqual([]);
    s.undo();
    expect(visual(s)).toMatchObject([{ moduleId: 'ps.grainDisk', link: slotId }]);
    expect(x(s).map((m) => m.module)).toEqual([V1]);
  });
});

describe("the World's Ring", () => {
  const RING = 'world.I.visual.1';

  it('is a visual module no new Orbiter starts with: the author adds it, and removes it like any other', () => {
    const s = session(withBodies(startingRack()));
    expect(visual(s)).toEqual([]);
    expect(s.addVisual({ ...at, moduleId: 'ps.ring' })).toBe(RING);
    s.removeVisual({ ...at, slotId: RING });
    expect(visual(s)).toEqual([]);
    expect(s.addVisual({ ...at, moduleId: 'ps.ring' })).toBe(RING);
    // It reacts to its body's group like any other, at React 0 until the author turns it up.
    expect(visual(s)[0]).toEqual({ slotId: RING, moduleId: 'ps.ring', moduleVersion: '1.0.0', on: true, params: {}, input: 'world' });
  });

  it('belongs to the World alone', () => {
    const s = session(withBodies(startingRack()));
    expect(() => s.addVisual({ body: 'star', dimension: 'I', moduleId: 'ps.ring' })).toThrow(/wrongBody/);
    s.addVisual({ body: 'star', dimension: 'I', moduleId: 'ps.loFi' });
    expect(() => s.replaceVisual({ body: 'star', dimension: 'I', slotId: 'star.I.visual.1', moduleId: 'ps.ring' })).toThrow(/wrongBody/);
  });

  it('maps its knobs by its slot, per World dimension, and keeps its own colour beside them', () => {
    const s = session(withBodies(startingRack()));
    s.addVisual({ ...at, moduleId: 'ps.ring' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: RING, parameter: 'tilt' } });
    expect(x(s)).toEqual([expect.objectContaining({ module: RING, parameter: 'tilt', min: -30, equilibrium: 15, max: 45 })]);
    s.setVisual({ ...at, slotId: RING, color: '#00FF00' });
    s.setVisual({ ...at, slotId: RING, params: { radius: 2 } });
    expect(visual(s)[0].params).toEqual({ radius: 2, color: '#00ff00' });
    s.setVisual({ ...at, slotId: RING, color: null });
    expect(visual(s)[0].params).toEqual({ radius: 2 });
    expect(() => s.setVisual({ ...at, slotId: RING, color: 'green' })).toThrow(/badColor/);
    // A module without a colour of its own takes none.
    const loFi = s.addVisual({ ...at, moduleId: 'ps.loFi' }) as string;
    expect(() => s.setVisual({ ...at, slotId: loFi, color: '#00ff00' })).toThrow(/noColor/);
  });
});

describe("a visual module's knob in the mapping list", () => {
  it('reads its own module, then the knob', () => {
    const slots = [{ slotId: 'f', moduleId: 'ps.filters' }, { slotId: V1, moduleId: 'ps.testGlow' }];
    expect(moduleNameOf(slots, V1)).toBe('Test glow');
    expect(captionOf(slots, V1, 'amount')).toBe('Amount');
    expect(autoAxisName([{ module: V1, parameter: 'amount', min: 0, equilibrium: 0, max: 100, curveLow: 'lin', curveHigh: 'lin' }], slots)).toContain('Amount');
  });
});
