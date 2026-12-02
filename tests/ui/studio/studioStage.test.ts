import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { DEFAULT_STAGE_SELECTION, axisMappingsOf, axisOf, dimensionOf, startingRack } from '../../../src/ui/react/studio/rack/stageRack';
import { CHANNEL_SLOT, normalizeRack, validateRack } from '../../../src/rack/index';
import { createAxisDriver } from '../../../src/audio/modules/axisDriver';
import { targetsOf } from '../../audio/modules/drivenFixture';
import { createRackVoice, runningParams } from '../../../src/ui/react/studio/rack/rackVoice';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { addProblemAt, replaceProblem } from '../../../src/ui/react/studio/rack/rackKinds';
import { moonFixtureRack } from '../../fixtures/moonFixtureRack';
import { isVisualSlotId } from '../../../src/rack/constants';
import { withBodies, docWithBodies } from '../../fixtures/withBodies';

/** An axis's mappings onto sound: with Auto visuals, the visual module a device suggested follows its sound's mapping too. */
const soundOnly = <T extends { module: string }>(mappings: readonly T[]) => mappings.filter((m) => !isVisualSlotId(m.module));

function session() {
  return createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: moonFixtureRack() }, persist: vi.fn() });
}

/** A session whose World has its third dimension switched off. */
function sessionWithWorldIIIOff() {
  const rack = moonFixtureRack();
  rack.bodies.world.dimensions[2].enabled = false;
  return createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack }, persist: vi.fn() });
}

describe('the stage fixture rack', () => {
  it('is a legal record with modules that ship today', () => {
    const rack = withBodies(startingRack());
    const kinds: Record<string, string> = { 'ps.trackPlayer': 'instrument', 'ps.bitcrusher': 'effect', 'ps.filters': 'effect' };
    const { errors } = validateRack(rack, { resolveKind: (id: string) => kinds[id] }) as { errors: { code: string; path: string }[] };
    expect(errors).toEqual([]);
  });

  it('starts each body with one dimension: an audio player at its defaults in the World\'s I, II and III off', () => {
    const rack = withBodies(startingRack());
    expect(dimensionOf(rack, 'world', 'I')?.sound.rack).toEqual([
      { slotId: 'world.I.sound.1', moduleId: 'ps.trackPlayer', moduleVersion: '1.0.0', params: {} },
      { slotId: 'world.I.sound.2', ...CHANNEL_SLOT, params: {} },
    ]);
    expect(axisOf(rack, 'world', 'I', 'x')?.mappings).toEqual([]);
    expect(dimensionOf(rack, 'world', 'II')).toBeNull();
    expect(dimensionOf(rack, 'world', 'III')).toBeNull();
    // The Moon and the Star too: I on (empty), II and III off until the author grows the stack.
    // The Moon's rack holds only its Channel (no effect yet), the Star's nothing.
    expect(dimensionOf(rack, 'moon', 'I')?.sound.rack.map((slot) => slot.moduleId)).toEqual(['ps.channel']);
    expect(dimensionOf(rack, 'star', 'I')?.sound.rack).toEqual([]);
    for (const body of ['moon', 'star'] as const) {
      expect(dimensionOf(rack, body, 'II')).toBeNull();
      expect(dimensionOf(rack, body, 'III')).toBeNull();
    }
  });
});

describe('stage selection capabilities', () => {
  it('starts on the World, dimension I, axis x', () => {
    expect(session().view.getSnapshot().stage).toEqual(DEFAULT_STAGE_SELECTION);
  });

  it('keeps a dimension and an axis per body', () => {
    const s = session();
    s.selectDimension('II');
    s.selectAxis('y');
    s.selectBody('moon');
    expect(s.view.getSnapshot().stage.dimension.moon).toBe('I');
    s.selectBody('world');
    expect(s.view.getSnapshot().stage).toMatchObject({ body: 'world', dimension: { world: 'II' }, axis: { world: 'y' } });
  });

  it('lets an off dimension be picked', () => {
    const s = session();
    s.selectDimension('III');
    expect(s.view.getSnapshot().stage.dimension.world).toBe('III');
  });

  it('picks in a named body, switching to it', () => {
    const s = session();
    s.capabilities.invokeSync('studio.selectDimension', { body: 'star', dimension: 'I' }, { source: 'orchidea' });
    expect(s.view.getSnapshot().stage.body).toBe('star');
  });

  it('refuses a body that is not there, and an unknown one', () => {
    const s = session();
    const noMoon = { ...docWithBodies('Test') };
    noMoon.rack = { ...noMoon.rack, bodies: { ...noMoon.rack.bodies, moon: null } };
    s.hydrate(noMoon);
    expect(() => s.selectBody('moon')).toThrow(/noBody/);
    expect(() => s.selectBody('sun')).toThrow();
    const pickIn = (name: string, args: object) => () => s.capabilities.invokeSync(name, { body: 'moon', ...args });
    expect(pickIn('studio.selectDimension', { dimension: 'I' })).toThrow(/noBody/);
    expect(pickIn('studio.selectAxis', { axis: 'y' })).toThrow(/noBody/);
    expect(s.view.getSnapshot().stage.body).toBe('world');
  });

  it('lets go of a body the next rack does not have', () => {
    const s = session();
    s.selectBody('moon');
    const noMoon = { ...docWithBodies('Test') };
    noMoon.rack = { ...noMoon.rack, bodies: { ...noMoon.rack.bodies, moon: null } };
    s.hydrate(noMoon);
    expect(s.view.getSnapshot().stage.body).toBe('world');
  });

  it('describes itself to the assistant', () => {
    const s = session();
    for (const name of ['studio.selectBody', 'studio.selectDimension', 'studio.selectAxis', 'rack.setAxisMappings']) {
      expect(s.capabilities.describe(name)?.description).toBeTruthy();
    }
    expect(s.capabilities.describe('rack.setAxisMappings')?.reversible).toBe(true);
  });
});

describe('rack.setAxisMappings', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const drive = (max: number) => ({ module: 'moon.II.sound.1', parameter: 'drive', min: 0, equilibrium: 6, max, curveLow: 'lin' as const, curveHigh: 'lin' as const });
  const now = (s: ReturnType<typeof session>) => axisMappingsOf(s.getDoc().rack, 'moon', 'II');
  const onY = (s: ReturnType<typeof session>, ...y: ReturnType<typeof drive>[]) => ({ body: 'moon', dimension: 'II', mappings: { ...now(s), y } }) as const;

  it('keeps what the axes drive in the rack, and a handle drag is one undo step', () => {
    const s = session();
    const before = now(s);
    s.setAxisMappings(onY(s, drive(12)), 'preview');
    s.setAxisMappings(onY(s, drive(18)), 'preview');
    s.setAxisMappings(onY(s, drive(24)), 'commit');
    expect(now(s).y).toEqual([drive(24)]);
    s.undo();
    expect(now(s)).toEqual(before);
    s.redo();
    expect(now(s).y).toEqual([drive(24)]);
  });

  it('changes to several axes at once are one step, and the same mappings again are none', () => {
    const s = session();
    const before = now(s);
    s.setAxisMappings({ body: 'moon', dimension: 'II', mappings: { x: [drive(10)], y: [], z: [{ ...drive(20), parameter: 'resolution' }] } }, 'commit');
    s.setAxisMappings({ body: 'moon', dimension: 'II', mappings: { ...now(s) } }, 'commit');
    s.undo();
    expect(now(s)).toEqual(before);
    expect(s.view.getSnapshot().undoRedo.canUndo).toBe(false);
  });

  it('refuses a parameter on two axes', () => {
    const s = session();
    const before = now(s);
    expect(() => s.setAxisMappings({ body: 'moon', dimension: 'II', mappings: { x: [drive(10)], y: [drive(20)], z: [] } }, 'commit')).toThrow(/doubleClaim/);
    expect(now(s)).toEqual(before);
  });

  it('keeps mappings on a dimension that is off, for when it comes back', () => {
    const s = sessionWithWorldIIIOff();
    const slotId = s.addModule({ body: 'world', dimension: 'III', moduleId: 'ps.bitcrusher' });
    const offDrive = { ...drive(24), module: slotId };
    s.setAxisMappings({ body: 'world', dimension: 'III', mappings: { x: [offDrive], y: [], z: [] } }, 'commit');
    expect(axisMappingsOf(s.getDoc().rack, 'world', 'III').x).toEqual([offDrive]);
  });

  it("refuses a parameter the dimension's racks do not hold, and a second owner across the body", () => {
    const s = session();
    expect(() => s.setAxisMappings(onY(s, { ...drive(24), module: 'world.I.sound.1' }), 'commit')).toThrow(/unreachable/);
    // The Star's dimension I drives the Main mix's Moon level: dimension II may not.
    const moonLevel = { module: 'mixer', parameter: 'moonLevel', min: -60, equilibrium: -3, max: 0, curveLow: 'lin' as const, curveHigh: 'lin' as const };
    s.setAxisMappings({ body: 'star', dimension: 'I', mappings: { x: [moonLevel], y: [], z: [] } }, 'commit');
    expect(() => s.setAxisMappings({ body: 'star', dimension: 'II', mappings: { x: [moonLevel], y: [], z: [] } }, 'commit')).toThrow(/doubleClaim/);
  });
});

describe('one mapping at a time', () => {
  const moon = (s: ReturnType<typeof session>) => axisMappingsOf(s.getDoc().rack, 'moon', 'II');
  const steps = (s: ReturnType<typeof session>) => {
    let n = 0;
    while (s.view.getSnapshot().undoRedo.canUndo) {
      s.undo();
      n += 1;
    }
    return n;
  };

  it("adds a parameter at its suggested mapping, at rest where it has no effect, as one undo step", () => {
    const s = session();
    s.addAxisMapping({ body: 'moon', dimension: 'II', axis: 'y', mapping: { module: 'moon.II.sound.1', parameter: 'drive' } });
    expect(moon(s).y).toEqual([{ module: 'moon.II.sound.1', parameter: 'drive', min: 12, equilibrium: 0, max: 36, curveLow: 'lin', curveHigh: 'lin' }]);
    expect(steps(s)).toBe(1);
    expect(moon(s).y).toEqual([]);
  });

  it('keeps a range and curves it is given; a curve left out is the suggested one', () => {
    const s = session();
    s.addAxisMapping({ body: 'moon', dimension: 'II', axis: 'x', mapping: { module: 'moon.II.sound.1', parameter: 'resolution', min: 24, equilibrium: 12, max: 2, curveHigh: 'exp' } });
    expect(moon(s).x[0]).toMatchObject({ min: 24, equilibrium: 12, max: 2, curveLow: 'exp', curveHigh: 'exp' });
  });

  it('gives a parameter one owner: a second claim is refused, on any axis', () => {
    const s = session();
    s.addAxisMapping({ body: 'moon', dimension: 'II', axis: 'y', mapping: { module: 'moon.II.sound.1', parameter: 'drive' } });
    for (const axis of ['x', 'y'] as const) {
      expect(() => s.addAxisMapping({ body: 'moon', dimension: 'II', axis, mapping: { module: 'moon.II.sound.1', parameter: 'drive' } })).toThrow(/doubleClaim/);
    }
    expect(moon(s).y).toHaveLength(1);
  });

  it('reaches live numbers in its own racks only', () => {
    const s = session();
    const add = (dimension: 'I' | 'II', module: string, parameter: string) => () =>
      s.addAxisMapping({ body: 'moon', dimension, axis: 'z', mapping: { module, parameter } });
    expect(add('II', 'moon.I.sound.1', 'cutoff')).toThrow(/unreachable/);
    expect(add('II', 'moon.II.sound.1', 'nope')).toThrow(/unknownParameter/);
    // A menu of more than two options (the bitcrusher's mode) has no axis.
    expect(add('II', 'moon.II.sound.1', 'mode')).toThrow(/notMappable/);
    // A live choice of two (the filter's slope) is a switch: the axis flips it past a point.
    add('I', 'moon.I.sound.1', 'slope')();
    expect(axisMappingsOf(s.getDoc().rack, 'moon', 'I').z).toEqual([expect.objectContaining({ parameter: 'slope', threshold: 0.5 })]);
  });

  it("gives the Star its fixed list: a World axis starts over its whole travel, the mixer where the Main mix suggests", () => {
    const s = session();
    s.addAxisMapping({ body: 'star', dimension: 'II', axis: 'y', mapping: { module: 'world.II', parameter: 'y' } });
    expect(axisMappingsOf(s.getDoc().rack, 'star', 'II').y[0]).toMatchObject({ min: 0, equilibrium: 0.5, max: 1 });
    expect(() => s.addAxisMapping({ body: 'star', dimension: 'III', axis: 'x', mapping: { module: 'world.II', parameter: 'y' } })).toThrow(/doubleClaim/);
    s.addAxisMapping({ body: 'star', dimension: 'II', axis: 'x', mapping: { module: 'mixer', parameter: 'worldLevel' } });
    expect(axisMappingsOf(s.getDoc().rack, 'star', 'II').x[0]).toMatchObject({ min: -60, equilibrium: 0, max: 0 });
    // How play shows it is never on the mapping (a device's Panel says it).
    expect(axisMappingsOf(s.getDoc().rack, 'star', 'II').x[0]).not.toHaveProperty('monitor');
  });

  it('edits a mapping in place: a handle drag is one undo step, and it never renames what it drives', () => {
    const s = session();
    s.addAxisMapping({ body: 'moon', dimension: 'II', axis: 'y', mapping: { module: 'moon.II.sound.1', parameter: 'drive' } });
    const ref = { body: 'moon', dimension: 'II', module: 'moon.II.sound.1', parameter: 'drive' } as const;
    s.editAxisMapping({ ...ref, edit: { max: 30 } }, 'preview');
    s.editAxisMapping({ ...ref, edit: { max: 20, parameter: 'resolution' } as object }, 'preview');
    s.editAxisMapping({ ...ref, edit: { max: 12, curveHigh: 'log' } }, 'commit');
    expect(moon(s).y).toEqual([{ module: 'moon.II.sound.1', parameter: 'drive', min: 12, equilibrium: 0, max: 12, curveLow: 'lin', curveHigh: 'log' }]);
    expect(steps(s)).toBe(2);
  });

  it('removes a mapping as one step; a mapping that is not there is refused', () => {
    const s = session();
    const ref = { body: 'moon', dimension: 'II', module: 'moon.II.sound.1', parameter: 'drive' } as const;
    expect(() => s.removeAxisMapping(ref)).toThrow(/notMapped/);
    expect(() => s.editAxisMapping({ ...ref, edit: { max: 1 } }, 'commit')).toThrow(/notMapped/);
    s.addAxisMapping({ body: 'moon', dimension: 'II', axis: 'y', mapping: { module: ref.module, parameter: ref.parameter } });
    s.removeAxisMapping(ref);
    expect(moon(s).y).toEqual([]);
    s.undo();
    expect(moon(s).y).toHaveLength(1);
  });

  it("reaches the World's own racks in the record", () => {
    const s = session();
    const add = (module: string) => () => s.addAxisMapping({ body: 'world', dimension: 'I', axis: 'z', mapping: { module, parameter: 'clipLevel' } });
    expect(add('world.I.sound.9')).toThrow(/unreachable/);
    const slotId = s.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.bitcrusher' });
    add(slotId)();
    expect(soundOnly(axisMappingsOf(s.getDoc().rack, 'world', 'I').z)).toHaveLength(1);
  });
});

describe('mappings, from the capability to the sound', () => {
  it('round-trip through the stored record', () => {
    const s = session();
    s.addAxisMapping({ body: 'moon', dimension: 'II', axis: 'x', mapping: { module: 'moon.II.sound.1', parameter: 'resolution', min: 24, equilibrium: 12, max: 2, curveLow: 'log', curveHigh: 'exp' } });
    s.addAxisMapping({ body: 'star', dimension: 'II', axis: 'y', mapping: { module: 'world.II', parameter: 'y' } });
    const slotId = s.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.bitcrusher' });
    s.addAxisMapping({ body: 'world', dimension: 'I', axis: 'z', mapping: { module: slotId, parameter: 'drive' } });
    const rack = s.getDoc().rack;
    const stored = normalizeRack(JSON.parse(JSON.stringify(rack)));
    for (const [body, dimension] of [['moon', 'II'], ['star', 'II'], ['star', 'I'], ['world', 'I']] as const) {
      expect(axisMappingsOf(stored as never, body, dimension)).toEqual(axisMappingsOf(rack, body, dimension));
    }
    const { errors } = validateRack(stored) as { errors: { code: string }[] };
    expect(errors.filter((e) => /MAPPING|CLAIM/.test(e.code))).toEqual([]);
  });

  it("drive a bitcrusher's resolution in the running voice", () => {
    const s = session();
    const slotId = s.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.bitcrusher' });
    s.addAxisMapping({ body: 'world', dimension: 'I', axis: 'z', mapping: { module: slotId, parameter: 'resolution', min: 24, equilibrium: 12, max: 2, curveLow: 'lin', curveHigh: 'lin' } });

    // The voice runs the dimension's sound rack (RackVoiceSync's path)...
    const running: Record<string, { slotId: string; moduleId: string }[]> = {};
    const voice = createRackVoice({
      getChains: () => running,
      setChain: async (dimensionId, slots) => void (running[dimensionId] = slots),
      setParam: () => undefined,
      setClips: () => undefined,
      setScenes: () => undefined,
      setPattern: () => undefined,
      setAsset: () => undefined,
    } as Parameters<typeof createRackVoice>[0]);
    voice.play('EW::I', s.getDoc().rack.bodies.world.dimensions[0]);
    // ...and its axes drive what the rack maps, as the engine context builds them.
    const degrees = new Map<string, number>();
    const listeners: { onParameterChanged(name: string, value: number, dimensionId?: string | null): void }[] = [];
    const writes: [string, number][] = [];
    const driver = createAxisDriver({
      subscribe: (controller) => void listeners.push(controller),
      unsubscribe: () => undefined,
      get: (name) => degrees.get(name) ?? 0,
      target: targetsOf({
        slot: (dimensionId, id) => running[dimensionId]?.find((slot) => slot.slotId === id),
        read: () => undefined,
        write: (_dimensionId, slotId, key, value) => void writes.push([`${slotId}.${key}`, Number(value)]),
      }).of,
    });
    // This voice runs sound slots only: the visual module the bitcrusher suggested is the scene runtime's.
    const stored = axisMappingsOf(s.getDoc().rack, 'world', 'I');
    driver.set('EW::I', { x: soundOnly(stored.x), y: soundOnly(stored.y), z: soundOnly(stored.z) });
    const turn = (value: number) => {
      degrees.set('z', value);
      for (const listener of listeners) listener.onParameterChanged('z', value, 'EW::I');
    };
    turn(180);
    turn(-180);
    turn(90);
    // At rest 12 bits, all the way up 2, all the way down 24, half way up 7.
    const r = `${slotId}.resolution`;
    expect(writes).toEqual([[r, 12], [r, 2], [r, 24], [r, 7]]);
    driver.dispose();
  });
});

describe("a dimension's sound rack", () => {
  const world = (s: ReturnType<typeof session>, id: 'I' | 'II' | 'III' = 'I') => dimensionOf(s.getDoc().rack, 'world', id)!;
  // Dimension I's effects: the slots after its audio player, before its Channel.
  const effects = (s: ReturnType<typeof session>) => world(s).sound.rack.slice(1, -1);
  const ids = (s: ReturnType<typeof session>) => effects(s).map((slot) => slot.slotId);
  const at = { body: 'world', dimension: 'I' } as const;

  it('adds a module at its defaults, under an id no other slot carries, as one undo step', () => {
    const s = session();
    const a = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    const b = s.addModule({ ...at, moduleId: 'ps.bitcrusher', index: 0 });
    expect(ids(s)).toEqual([b, a]);
    expect(new Set([a, b, 'moon.I.sound.1', 'moon.II.sound.1']).size).toBe(4);
    expect(effects(s)[0]).toMatchObject({ moduleId: 'ps.bitcrusher', params: {} });
    s.undo();
    expect(ids(s)).toEqual([a]);
  });

  it("maps a cutoff from where its filter type has no effect: open on a low-pass, closed on a high-pass", () => {
    const s = session();
    const lp = s.addModule({ ...at, moduleId: 'ps.multimodeFilter' });
    const hp = s.addModule({ ...at, moduleId: 'ps.multimodeFilter' });
    s.setModuleParam({ ...at, slotId: hp, key: 'type', value: 'hp' }, 'commit');
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: lp, parameter: 'cutoff' } });
    s.addAxisMapping({ ...at, axis: 'y', mapping: { module: hp, parameter: 'cutoff' } });
    const axes = world(s).axes;
    expect(axes.x.mappings[0]).toMatchObject({ min: 400, equilibrium: 20000, max: 80 });
    expect(axes.y.mappings[0]).toMatchObject({ min: 150, equilibrium: 20, max: 2000 });
  });

  it('folds a module and the axes module, kept in the record, one undo step each', () => {
    const s = session();
    const a = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.foldModule({ ...at, module: a, folded: true });
    s.foldModule({ ...at, module: 'axes', folded: true });
    expect(effects(s)[0].folded).toBe(true);
    expect(world(s).axesFolded).toBe(true);
    // Another module in the same place keeps the view it had.
    s.replaceModule({ ...at, slotId: a, moduleId: 'ps.multimodeFilter' });
    expect(effects(s)[0]).toMatchObject({ moduleId: 'ps.multimodeFilter', folded: true });
    s.undo();
    const stored = normalizeRack(JSON.parse(JSON.stringify(s.getDoc().rack)));
    expect(dimensionOf(stored, 'world', 'I')).toMatchObject({ axesFolded: true, sound: { rack: [{ moduleId: 'ps.trackPlayer' }, { slotId: a, folded: true }, { moduleId: 'ps.channel' }] } });
    s.undo();
    expect(world(s).axesFolded).toBeUndefined();
    s.foldModule({ ...at, module: a, folded: false });
    // Open is no flag at all, so an Orbiter that never folds stores nothing new.
    expect('folded' in effects(s)[0]).toBe(false);
    expect(() => s.foldModule({ ...at, module: 'world.I.sound.9', folded: true })).toThrow(/noSlot/);
  });

  it("keeps a module off a body its manifest leaves out: the add and the replace refuse it with why; a stored one loads, bypassed", () => {
    const s = session();
    const moon = { body: 'moon', dimension: 'I' } as const;
    // The picker asks addProblemAt and lists none it refuses this way.
    expect(addProblemAt(s.getDoc().rack, 'moon', 'I', 'ps.limiter')).toBe('wrongBody');
    expect(() => s.addModule({ ...moon, moduleId: 'ps.limiter' })).toThrow(/wrongBody:The Limiter isn't used on a Moon/);
    expect(replaceProblem(s.getDoc().rack, 'moon', 'I', 'moon.I.sound.1', 'ps.limiter')).toBe('wrongBody');
    expect(() => s.replaceModule({ ...moon, slotId: 'moon.I.sound.1', moduleId: 'ps.limiter' })).toThrow(/wrongBody/);
    // The World and the Star take it.
    expect(s.addModule({ ...at, moduleId: 'ps.limiter' })).toEqual(expect.any(String));
    expect(addProblemAt(s.getDoc().rack, 'star', 'I', 'ps.limiter')).toBeNull();
    // A stored rack with one on the Moon (an import, the assistant): loaded as it is, never dropped.
    const stored = JSON.parse(JSON.stringify(s.getDoc().rack));
    stored.bodies.moon.dimensions[0].sound.rack.splice(1, 0, { slotId: 'moon.I.sound.9', moduleId: 'ps.limiter', moduleVersion: '1.0.0', params: {} });
    s.replaceRack(stored);
    expect(dimensionOf(s.getDoc().rack, 'moon', 'I')!.sound.rack.map((slot) => slot.moduleId)).toContain('ps.limiter');
    // Its values still set, saying it runs bypassed there.
    expect(s.setModuleParam({ ...moon, slotId: 'moon.I.sound.9', key: 'threshold', value: -7 }, 'commit')).toMatchObject({ bypassed: expect.stringMatching(/isn't used on a Moon/) });
  });

  it('refuses a fourth module, an unknown one, and one that is not an effect', () => {
    const s = session();
    for (let i = 0; i < 3; i += 1) s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    expect(() => s.addModule({ ...at, moduleId: 'ps.bitcrusher' })).toThrow(/rackFull/);
    expect(() => s.addModule({ body: 'world', dimension: 'II', moduleId: 'ps.nope' })).toThrow(/unknownModule/);
  });

  it('keeps the kind order: one instrument, in a World head dimension, in front of the effects', () => {
    const s = session();
    const a = s.addModule({ ...at, moduleId: 'ps.bitcrusher', index: 0 });
    // An effect never goes before the instrument, nor moves there.
    expect(world(s).sound.rack.map((slot) => slot.moduleId)).toEqual(['ps.trackPlayer', 'ps.bitcrusher', 'ps.channel']);
    s.moveModule({ ...at, slotId: a, index: 0 });
    expect(world(s).sound.rack[1].slotId).toBe(a);
    // A second instrument, an instrument where sound is received, and a swap across kinds are refused.
    expect(() => s.addModule({ ...at, moduleId: 'ps.trackPlayer' })).toThrow(/instrumentThere/);
    expect(() => s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.trackPlayer' })).toThrow(/kindNotAllowed/);
    expect(() => s.replaceModule({ ...at, slotId: a, moduleId: 'ps.trackPlayer' })).toThrow(/kindNotAllowed/);
    expect(() => s.replaceModule({ ...at, slotId: 'world.I.sound.1', moduleId: 'ps.bitcrusher' })).toThrow(/kindNotAllowed/);
    // Taken out, it can come back, in front again.
    s.removeModule({ ...at, slotId: 'world.I.sound.1' });
    s.addModule({ ...at, moduleId: 'ps.trackPlayer' });
    expect(world(s).sound.rack.map((slot) => slot.moduleId)).toEqual(['ps.trackPlayer', 'ps.bitcrusher', 'ps.channel']);
  });

  it('keeps the Channel last: never removed, moved, replaced, bypassed by a toggle, or added again', () => {
    const s = session();
    const utility = world(s).sound.rack.at(-1)!.slotId;
    const a = s.addModule({ ...at, moduleId: 'ps.bitcrusher', index: 9 });
    // Added at the end of the effects: before it.
    expect(world(s).sound.rack.map((slot) => slot.slotId)).toEqual(['world.I.sound.1', a, utility]);
    s.moveModule({ ...at, slotId: a, index: 9 });
    expect(world(s).sound.rack.at(-1)!.slotId).toBe(utility);
    expect(() => s.removeModule({ ...at, slotId: utility })).toThrow(/fixedModule/);
    expect(() => s.moveModule({ ...at, slotId: utility, index: 0 })).toThrow(/fixedModule/);
    expect(() => s.replaceModule({ ...at, slotId: utility, moduleId: 'ps.bitcrusher' })).toThrow(/fixedModule/);
    expect(() => s.replaceModule({ ...at, slotId: a, moduleId: CHANNEL_SLOT.moduleId })).toThrow(/fixedModule/);
    expect(() => s.addModule({ ...at, moduleId: CHANNEL_SLOT.moduleId })).toThrow(/fixedModule/);
    expect(() => s.addModule({ body: 'moon', dimension: 'I', moduleId: CHANNEL_SLOT.moduleId })).toThrow(/fixedModule/);
    expect(() => s.addToggleMapping({ ...at, axis: 'x', mapping: { module: utility, parameter: 'bypass' } })).toThrow(/fixedModule/);
    // Its Solo is a switch a toggle flips, and its values are saved like any module's.
    s.addToggleMapping({ ...at, axis: 'x', mapping: { module: utility, parameter: 'solo' } });
    s.setModuleParam({ ...at, slotId: utility, key: 'level', value: -6 }, 'commit');
    expect(world(s).sound.rack.at(-1)!.params).toEqual({ level: -6 });
  });

  it('moves a module, keeping its mappings', () => {
    const s = session();
    const a = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    const b = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: a, parameter: 'drive' } });
    s.moveModule({ ...at, slotId: a, index: 2 });
    expect(ids(s)).toEqual([b, a]);
    expect(soundOnly(axisMappingsOf(s.getDoc().rack, 'world', 'I').x)).toHaveLength(1);
    s.undo();
    expect(ids(s)).toEqual([a, b]);
  });

  it('removes a module with its mappings, and one undo brings back both', () => {
    const s = session();
    const a = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addAxisMapping({ ...at, axis: 'y', mapping: { module: a, parameter: 'drive' } });
    s.removeModule({ ...at, slotId: a });
    expect(ids(s)).toEqual([]);
    // Its own mappings go; the visual module it suggested stays, with its Amount where it was mapped.
    expect(soundOnly(axisMappingsOf(s.getDoc().rack, 'world', 'I').y)).toEqual([]);
    s.undo();
    expect(ids(s)).toEqual([a]);
    expect(soundOnly(axisMappingsOf(s.getDoc().rack, 'world', 'I').y)).toHaveLength(1);
    expect(() => s.removeModule({ ...at, slotId: 'gone' })).toThrow(/noSlot/);
  });

  // The filter is in the dev build's catalogue (as it is under test), not yet in production's.
  (MODULE_CATALOG.get('ps.filters') ? it : it.skip)('replaces a module in place: same slot, its defaults, its mappings gone', () => {
    const s = session();
    const a = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.setModuleParam({ ...at, slotId: a, key: 'drive', value: 12 }, 'commit');
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: a, parameter: 'resolution' } });
    s.replaceModule({ ...at, slotId: a, moduleId: 'ps.filters' });
    expect(effects(s)).toEqual([{ slotId: a, moduleId: 'ps.filters', moduleVersion: expect.any(String), params: {} }]);
    expect(soundOnly(axisMappingsOf(s.getDoc().rack, 'world', 'I').x)).toEqual([]);
    // The same module again is no edit.
    const before = s.getDoc().rack;
    s.replaceModule({ ...at, slotId: a, moduleId: 'ps.filters' });
    expect(s.getDoc().rack).toBe(before);
    s.undo();
    expect(effects(s)[0]).toMatchObject({ moduleId: 'ps.bitcrusher', params: { drive: 12 } });
    expect(soundOnly(axisMappingsOf(s.getDoc().rack, 'world', 'I').x)).toHaveLength(1);
  });

  it('sets a parameter: a knob turn is one undo step, out of range is refused', () => {
    const s = session();
    const a = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    const target = { ...at, slotId: a, key: 'drive' };
    s.setModuleParam({ ...target, value: 6 }, 'preview');
    s.setModuleParam({ ...target, value: 9 }, 'preview');
    s.setModuleParam({ ...target, value: 12 }, 'commit');
    expect(effects(s)[0].params).toEqual({ drive: 12 });
    s.undo();
    expect(effects(s)[0].params).toEqual({});
    expect(() => s.setModuleParam({ ...target, value: 99 }, 'commit')).toThrow(/outOfRange/);
    expect(() => s.setModuleParam({ ...target, key: 'mode', value: 'nope' }, 'commit')).toThrow(/outOfRange/);
    expect(() => s.setModuleParam({ ...target, key: 'nope', value: 1 }, 'commit')).toThrow(/unknownParameter/);
  });

  it("keeps a drag moving two of a module's parameters one undo step, and a default already there no edit", () => {
    const s = session();
    const a = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    const one = { ...at, slotId: a };
    // A screen point: two parameters every frame, then both let go.
    s.setModuleParam({ ...one, key: 'drive', value: 6 }, 'preview');
    s.setModuleParam({ ...one, key: 'resolution', value: 12 }, 'preview');
    s.setModuleParam({ ...one, key: 'drive', value: 9 }, 'preview');
    s.setModuleParam({ ...one, key: 'resolution', value: 10 }, 'preview');
    s.setModuleParam({ ...one, key: 'drive', value: 9 }, 'commit');
    s.setModuleParam({ ...one, key: 'resolution', value: 10 }, 'commit');
    expect(effects(s)[0].params).toEqual({ drive: 9, resolution: 10 });
    s.undo();
    expect(effects(s)[0].params).toEqual({});
    // Its default, on a parameter the rack never changed: nothing to undo.
    const before = s.getDoc().rack;
    s.setModuleParam({ ...one, key: 'resolution', value: runningParams(effects(s)[0]).resolution }, 'commit');
    expect(s.getDoc().rack).toBe(before);
  });

  it('lets an axis go of a parameter where the axis left it, in the same step', () => {
    const s = session();
    const a = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: a, parameter: 'drive' } });
    s.removeAxisMapping({ ...at, module: a, parameter: 'drive', value: 30 });
    expect(effects(s)[0].params).toEqual({ drive: 30 });
    s.undo();
    expect(effects(s)[0].params).toEqual({});
    expect(soundOnly(axisMappingsOf(s.getDoc().rack, 'world', 'I').x)).toHaveLength(1);
  });
});

describe('axis names, monitors, moves and mutes', () => {
  const moon = (s: ReturnType<typeof session>) => axisMappingsOf(s.getDoc().rack, 'moon', 'II');
  const ref = { body: 'moon', dimension: 'II', module: 'moon.II.sound.1', parameter: 'drive' } as const;

  it("names an axis, one undo step each; a blank name clears it back to automatic", () => {
    const s = session();
    // The Moon starts with I only: grow its stack, as the author would.
    s.setDimensionEnabled({ body: 'moon', dimension: 'II', enabled: true });
    s.setDimensionEnabled({ body: 'moon', dimension: 'III', enabled: true });
    s.setAxisName({ body: 'moon', dimension: 'II', axis: 'x', name: '  Cuts ' });
    expect(axisOf(s.getDoc().rack, 'moon', 'II', 'x')?.name).toBe('Cuts');
    s.setAxisName({ body: 'moon', dimension: 'II', axis: 'x', name: '   ' });
    expect(axisOf(s.getDoc().rack, 'moon', 'II', 'x')).not.toHaveProperty('name');
    s.undo();
    expect(axisOf(s.getDoc().rack, 'moon', 'II', 'x')?.name).toBe('Cuts');
    expect(() => s.setAxisName({ body: 'moon', dimension: 'III', axis: 'x', name: 'x'.repeat(25) })).toThrow();
  });

  it("sets how play shows the Main mix on its Panel, in Star I only, and keeps it in the record", () => {
    const s = session();
    const star = { body: 'star', dimension: 'I' } as const;
    const mixerPanel = (rack: unknown) => dimensionOf(rack as never, 'star', 'I')!.visual.panels.find((panel: { slotId: string }) => panel.slotId === 'mixer');
    s.setDevicePanel({ ...star, slotId: 'mixer', show: 'mapping' });
    expect(mixerPanel(s.getDoc().rack)).toMatchObject({ on: true, show: 'mapping' });
    // A saved Orbiter keeps it, first among Star I's Panels.
    expect(mixerPanel(normalizeRack(s.getDoc().rack))).toMatchObject({ on: true, show: 'mapping' });
    expect(dimensionOf(normalizeRack(s.getDoc().rack), 'star', 'I')!.visual.panels[0].slotId).toBe('mixer');
    expect(() => s.setDevicePanel({ body: 'star', dimension: 'II', slotId: 'mixer', on: false })).toThrow(/noSlot/);
    expect(() => s.setDevicePanel({ body: 'world', dimension: 'I', slotId: 'mixer', on: false })).toThrow(/noSlot/);
  });

  it("sets how play shows a module on its Panel, one undo step; a new module gets one, and it goes with the module", () => {
    const s = session();
    const at = { body: 'world', dimension: 'I' } as const;
    const panels = () => dimensionOf(s.getDoc().rack, 'world', 'I')!.visual.panels;
    const panelOf = (slotId: string) => panels().find((panel) => panel.slotId === slotId);
    const slotId = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    // It comes in on, showing its screen, where it sits in the sound rack.
    expect(panelOf(slotId)).toEqual({ slotId, on: true, show: 'screen' });
    s.setDevicePanel({ ...at, slotId, on: false });
    expect(panelOf(slotId)).toEqual({ slotId, on: false, show: 'screen' });
    // Off keeps the choice; what is left out stays as it is.
    s.setDevicePanel({ ...at, slotId, show: 'mapping' });
    expect(panelOf(slotId)).toEqual({ slotId, on: false, show: 'mapping' });
    s.undo();
    expect(panelOf(slotId)).toEqual({ slotId, on: false, show: 'screen' });
    expect(() => s.setDevicePanel({ ...at, slotId, show: 'loud' as 'screen' })).toThrow();
    expect(() => s.setDevicePanel({ ...at, slotId: 'world.I.sound.9', on: false })).toThrow(/noSlot/);
    // Another module in the slot keeps its Panel, its place in play with it.
    s.setDevicePanel({ ...at, slotId, on: true, show: 'mapping' });
    s.moveDevicePanel({ ...at, slotId, index: 0 });
    s.replaceModule({ ...at, slotId, moduleId: 'ps.multimodeFilter' });
    expect(panels()[0]).toEqual({ slotId, on: true, show: 'mapping' });
    s.removeModule({ ...at, slotId });
    expect(panelOf(slotId)).toBeUndefined();
  });

  it("moves a Panel in the Panels' own order, one undo step, leaving the sound rack's alone", () => {
    const s = session();
    const at = { body: 'world', dimension: 'I' } as const;
    const order = () => dimensionOf(s.getDoc().rack, 'world', 'I')!.visual.panels.map((panel) => panel.slotId);
    const sound = () => dimensionOf(s.getDoc().rack, 'world', 'I')!.sound.rack.map((slot) => slot.slotId);
    const crush = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    const before = order();
    const rack = sound();
    s.moveDevicePanel({ ...at, slotId: crush, index: 0 });
    expect(order()).toEqual([crush, ...before.filter((id) => id !== crush)]);
    expect(sound()).toEqual(rack);
    s.undo();
    expect(order()).toEqual(before);
    expect(() => s.moveDevicePanel({ ...at, slotId: 'world.I.sound.9', index: 0 })).toThrow(/noSlot/);
  });

  it('keeps six Panels on at most: a seventh comes on only once one goes off, and a module added past six arrives off', () => {
    const s = session();
    const at = { body: 'world', dimension: 'I' } as const;
    const panels = () => dimensionOf(s.getDoc().rack, 'world', 'I')!.visual.panels;
    const panelOf = (slotId: string) => panels().find((panel) => panel.slotId === slotId)!;
    const lit = () => panels().filter((panel) => panel.on).length;
    // A notes chain long enough to pass six: an instrument, MIDI effects before it, effects after it.
    const player = dimensionOf(s.getDoc().rack, 'world', 'I')!.sound.rack[0].slotId;
    s.replaceModule({ ...at, slotId: player, moduleId: 'ps.subtractive' });
    for (const moduleId of ['ps.scale', 'ps.pitch', 'ps.velocity', 'ps.bitcrusher', 'ps.reverb']) s.addModule({ ...at, moduleId });
    expect(lit()).toBe(6);
    // The seventh arrived off.
    const late = panels().find((panel) => !panel.on)!;
    expect(() => s.setDevicePanel({ ...at, slotId: late.slotId, on: true })).toThrow(/panelsFull/);
    // Its choice of what to show is still its own.
    s.setDevicePanel({ ...at, slotId: late.slotId, show: 'mapping' });
    expect(panelOf(late.slotId)).toMatchObject({ on: false, show: 'mapping' });
    const first = panels().find((panel) => panel.on)!.slotId;
    s.setDevicePanel({ ...at, slotId: first, on: false });
    s.setDevicePanel({ ...at, slotId: late.slotId, on: true });
    expect(lit()).toBe(6);
    expect(panelOf(late.slotId).on).toBe(true);
  });

  it('moves a mapping to another axis as it is, one undo step', () => {
    const s = session();
    s.addAxisMapping({ body: 'moon', dimension: 'II', axis: 'y', mapping: { module: ref.module, parameter: ref.parameter, max: 20 } });
    s.moveAxisMapping({ ...ref, axis: 'z' });
    expect(moon(s).y).toEqual([]);
    expect(moon(s).z[0]).toMatchObject({ parameter: 'drive', max: 20 });
    s.undo();
    expect(moon(s).y).toHaveLength(1);
    expect(() => s.moveAxisMapping({ ...ref, parameter: 'resolution', axis: 'x' })).toThrow(/notMapped/);
  });

  it('mutes a mapping for the session only: no undo step, nothing saved, gone with the mapping', () => {
    const s = session();
    s.addAxisMapping({ body: 'moon', dimension: 'II', axis: 'y', mapping: { module: ref.module, parameter: ref.parameter } });
    const doc = s.getDoc();
    const canUndo = s.view.getSnapshot().undoRedo;
    s.muteAxisMapping({ ...ref, muted: true });
    expect(s.view.getSnapshot().mutedMappings).toHaveLength(1);
    expect(s.getDoc()).toBe(doc);
    expect(s.view.getSnapshot().undoRedo).toEqual(canUndo);
    s.removeAxisMapping(ref);
    expect(s.view.getSnapshot().mutedMappings).toEqual([]);
    expect(() => s.muteAxisMapping({ ...ref, muted: true })).toThrow(/notMapped/);
  });

  it("forgets a mute when its module leaves, so the next module in that slot starts heard", () => {
    const s = session();
    const at = { body: 'world', dimension: 'I' } as const;
    const crusher = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addAxisMapping({ ...at, axis: 'x', mapping: { module: crusher, parameter: 'drive' } });
    s.muteAxisMapping({ ...at, module: crusher, parameter: 'drive', muted: true });
    s.removeModule({ ...at, slotId: crusher });
    expect(s.view.getSnapshot().mutedMappings).toEqual([]);
    // Undone, the mapping is back and heard.
    s.undo();
    expect(soundOnly(axisMappingsOf(s.getDoc().rack, 'world', 'I').x)).toHaveLength(1);
    expect(s.view.getSnapshot().mutedMappings).toEqual([]);
  });
});

describe('toggles', () => {
  const at = { body: 'world', dimension: 'I' } as const;
  const line = (s: ReturnType<typeof session>) => s.getDoc().rack.bodies.world.dimensions[0].toggles[0];

  it('gives every dimension one line of X/Y/Z toggles, off and flipping nothing', () => {
    const s = session();
    for (const body of ['world', 'moon', 'star'] as const) {
      for (const d of s.getDoc().rack.bodies[body]!.dimensions) {
        expect(d.toggles).toEqual([{ x: { mappings: [] }, y: { mappings: [] }, z: { mappings: [] } }]);
      }
    }
  });

  it('maps a module bypass and a live switch, each to one toggle of the body', () => {
    const s = session();
    const crusher = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addToggleMapping({ ...at, axis: 'y', mapping: { module: crusher, parameter: 'bypass' } });
    expect(line(s).y.mappings).toEqual([{ module: crusher, parameter: 'bypass' }]);
    expect(() => s.addToggleMapping({ ...at, axis: 'x', mapping: { module: crusher, parameter: 'bypass' } })).toThrow(/doubleClaim/);
    // A number is set to a value (see crossTypeMapping); a module elsewhere is out of reach.
    expect(() => s.addToggleMapping({ ...at, axis: 'x', mapping: { module: 'moon.II.sound.1', parameter: 'bypass' } })).toThrow(/unreachable/);
    expect(() => s.addToggleMapping({ ...at, axis: 'x', mapping: { module: 'moon.II.sound.1', parameter: 'bypass' } })).toThrow(/unreachable/);
    const filter = s.addModule({ ...at, moduleId: 'ps.multimodeFilter' });
    s.addToggleMapping({ ...at, axis: 'x', mapping: { module: filter, parameter: 'lfoOn' } });
    s.addToggleMapping({ ...at, axis: 'x', mapping: { module: filter, parameter: 'envEnabled', inverse: true } });
    expect(line(s).x.mappings).toEqual([{ module: filter, parameter: 'lfoOn' }, { module: filter, parameter: 'envEnabled', inverse: true }]);
    expect(() => s.addToggleMapping({ ...at, axis: 'z', mapping: { module: filter, parameter: 'type' } })).toThrow(/notToggleable/);
  });

  it('maps the voice\'s transport from any body, one toggle for each of its switches in the whole record', () => {
    const s = session();
    s.addToggleMapping({ ...at, axis: 'x', mapping: { module: 'transport', parameter: 'loop' } });
    expect(line(s).x.mappings).toEqual([{ module: 'transport', parameter: 'loop' }]);
    // Not a switch of it; nor one an axis could drive.
    expect(() => s.addToggleMapping({ ...at, axis: 'y', mapping: { module: 'transport', parameter: 'tempo' } })).toThrow(/unknownParameter/);
    expect(() => s.addAxisMapping({ ...at, axis: 'y', mapping: { module: 'transport', parameter: 'loop' } })).toThrow();
    // The same switch from another body is a second claim; another switch is free.
    expect(() => s.addToggleMapping({ body: 'star', dimension: 'I', axis: 'x', mapping: { module: 'transport', parameter: 'loop' } })).toThrow(/doubleClaim/);
    s.addToggleMapping({ body: 'star', dimension: 'I', axis: 'x', mapping: { module: 'transport', parameter: 'stop' } });
    expect(s.getDoc().rack.bodies.star!.dimensions[0].toggles[0].x.mappings).toEqual([{ module: 'transport', parameter: 'stop' }]);
  });

  it('edits what toggle on sets, names and removes, one undo step each', () => {
    const s = session();
    const crusher = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    const sw = { ...at, module: crusher, parameter: 'bypass' };
    s.addToggleMapping({ ...at, axis: 'z', mapping: { module: crusher, parameter: 'bypass' } });
    s.editToggleMapping({ ...sw, inverse: true });
    expect(line(s).z.mappings[0].inverse).toBe(true);
    s.setToggleName({ ...at, axis: 'z', name: 'Dry' });
    expect(line(s).z).toMatchObject({ name: 'Dry' });
    s.removeToggleMapping(sw);
    expect(line(s).z.mappings).toEqual([]);
    s.undo();
    s.undo();
    expect(line(s).z).toEqual({ mappings: [{ module: crusher, parameter: 'bypass', inverse: true }] });
    expect(() => s.removeToggleMapping({ ...sw, parameter: 'drive' })).toThrow(/notMapped/);
  });

  it('lets a module that leaves take its switches along, and brings them back on undo', () => {
    const s = session();
    const crusher = s.addModule({ ...at, moduleId: 'ps.bitcrusher' });
    s.addToggleMapping({ ...at, axis: 'x', mapping: { module: crusher, parameter: 'bypass' } });
    s.removeModule({ ...at, slotId: crusher });
    expect(line(s).x.mappings).toEqual([]);
    s.undo();
    expect(line(s).x.mappings).toHaveLength(1);
  });
});
