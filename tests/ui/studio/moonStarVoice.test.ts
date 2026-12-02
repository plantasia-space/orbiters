/**
 * The Moon and the Star in the voice: what the rack hands the main bus, what their axes and toggles
 * drive (through the parameter manager, as the World's), and the Studio's mixer edit.
 */
import { describe, expect, it, vi } from 'vitest';

import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { mixerOf, rackSwitches, startingRack, voiceAxesOf, type Rack } from '../../../src/ui/react/studio/rack/stageRack';
import { BUS_DIMENSIONS, busOf } from '../../../src/ui/react/studio/rack/rackVoice';
import { BUS_DIMENSION_IDS, MIXER_DEFAULTS } from '../../../src/audio/mainBus';
import { NO_VOICE_AXES } from '../../../src/audio/modules/axisNames';
import { captionOf, fixedTargetOf, moduleNameOf } from '../../../src/audio/modules/mappingTargets';
import { crossMonitor } from '../../../src/ui/react/regions/crossMonitorModel';
import type { EngineModuleSlot } from '../../../src/ui/react/engine/engineTypes';
import { withBodies, docWithBodies } from '../../fixtures/withBodies';

function session(rack: Rack = withBodies(startingRack())) {
  return createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack }, persist: vi.fn() });
}

/** The fixture with a bitcrusher in the Moon's I, its drive on x. */
function moonWithCrusher(): Rack {
  const rack = withBodies(startingRack());
  const I = rack.bodies.moon!.dimensions[0];
  I.sound.rack = [{ slotId: 'moon.I.sound.1', moduleId: 'ps.bitcrusher', moduleVersion: '1.0.0', params: {} }];
  I.axes.x.mappings = [{ module: 'moon.I.sound.1', parameter: 'drive', min: 0, equilibrium: 0, max: 48, curveLow: 'lin', curveHigh: 'lin' }];
  return rack;
}

const WORLD = ['EW::I', 'EW::II', 'EW::III'];

/**
 * A voice as the Studio has it: the World's axes and toggles and the Moon's and the Star's, in one
 * parameter manager (as the edit mode registers them), and an engine that records what it is told.
 */
function voice() {
  const parameterManager = new ParameterManager();
  for (const axis of ['x', 'y', 'z']) {
    parameterManager.addMultidimensionalParameter(axis, WORLD, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    parameterManager.addMultidimensionalParameter(axis, BUS_DIMENSION_IDS, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    parameterManager.addMultidimensionalParameter(`${axis}-toggle`, [...WORLD, ...BUS_DIMENSION_IDS], 0, 0, 1, { scope: 'DIMENSION' });
  }
  const engine = {
    setModuleChain: vi.fn(async () => true),
    setModuleParam: vi.fn(() => true),
    setModuleBypass: vi.fn(() => true),
    setMixer: vi.fn(),
    setMoon: vi.fn(),
    setBusRouting: vi.fn(async () => true),
  };
  const dimensionProvider = {
    getAvailableDimensions: () => WORLD.map((id) => ({ id, label: id })),
    getActiveDimensionId: () => 'EW::I',
    setActiveDimension: () => undefined,
  };
  const { modules } = createEngineContext({
    parameterManager, audioEngineProvider: () => engine, dimensionProvider,
  } as unknown as Parameters<typeof createEngineContext>[0]);
  /** A hand on an axis, at the stage knobs' priority. */
  const hand = { onParameterChanged: () => undefined };
  return { parameterManager, engine, modules, hand };
}

describe('busOf', () => {
  it('hands the fixture as a pass-through: a Moon with nothing in it, an empty Star, the default mixer', () => {
    const bus = busOf(withBodies(startingRack()));
    expect(bus.moon).toBe(true);
    expect(bus.mixer).toEqual(MIXER_DEFAULTS);
    // The Moon and the Star start with dimension I only.
    expect(bus.routing.moon.flat()).toEqual(['I']);
    expect(bus.routing.star.flat()).toEqual(['I']);
  });

  it('drops a switched-off dimension from its body stages', () => {
    const rack = withBodies(startingRack());
    rack.bodies.star!.dimensions[2].enabled = false;
    expect(busOf(rack).routing.star.flat()).not.toContain('III');
  });

  it('hands the mixer as stored: what the axes drive is the voice\'s own', () => {
    expect(busOf(withBodies(startingRack())).mixer).toEqual(MIXER_DEFAULTS);
  });

  it('has no Moon when the rack has none', () => {
    const rack = withBodies(startingRack());
    rack.bodies.moon = null;
    expect(busOf(rack).moon).toBe(false);
    expect(busOf(rack).routing.moon).toEqual([]);
  });
});

describe('the Moon and the Star on the parameter manager', () => {
  it('names every Moon and Star dimension for the voice', () => {
    expect(BUS_DIMENSIONS.map((d) => d.id)).toEqual(['moon:I', 'moon:II', 'moon:III', 'star:I', 'star:II', 'star:III']);
  });

  it("drives a Moon chain from the Moon's own axis, from any source, never from the World's", async () => {
    const { parameterManager, engine, modules } = voice();
    const rack = moonWithCrusher();
    await modules.setChain('moon:I', [{ slotId: 'moon.I.sound.1', moduleId: 'ps.bitcrusher', params: { drive: 0 } }]);
    modules.setAxes('moon:I', voiceAxesOf(rack, 'moon', 'I', []));
    const before = engine.setModuleParam.mock.calls.length;
    parameterManager.setDimensionValue('x', 'EW::I', 180, 'midi', 1);
    expect(engine.setModuleParam.mock.calls.length).toBe(before);
    parameterManager.setDimensionValue('x', 'moon:I', 180, 'midi', 1);
    expect(engine.setModuleParam).toHaveBeenLastCalledWith('moon:I', 'moon.I.sound.1', 'drive', 48);
  });

  it("drives the Star's mixer, holds it over the stored value, and gives the stored one back when let go", () => {
    const { parameterManager, engine, modules } = voice();
    const rack = withBodies(startingRack());
    // The Moon level (−60 → −3 → 0 dB) on the Star's x.
    rack.bodies.star!.dimensions[0].axes.x.mappings.push({ module: 'mixer', parameter: 'moonLevel', min: -60, equilibrium: -3, max: 0, curveLow: 'lin' as const, curveHigh: 'lin' as const });
    modules.setBus(busOf(rack));
    modules.setAxes('star:I', voiceAxesOf(rack, 'star', 'I', []));
    parameterManager.setDimensionValue('x', 'star:I', 180, 'midi', 1);
    expect(modules.getMixer().moonLevel).toBe(0);
    expect(engine.setMixer).toHaveBeenLastCalledWith({ moonLevel: 0 });
    // A stored change while the axis drives it: the axis keeps it.
    rack.mixer = { params: { moonLevel: -12, worldLevel: -6 } };
    modules.setBus(busOf(rack));
    expect(modules.getMixer()).toMatchObject({ moonLevel: 0, worldLevel: -6 });
    // No axis drives it any more: the stored value runs.
    modules.setAxes('star:I', NO_VOICE_AXES);
    expect(modules.getMixer().moonLevel).toBe(-12);
  });

  it("turns a World or a Moon axis from a Star axis, and the last write wins", () => {
    const now = vi.spyOn(Date, 'now');
    const { parameterManager, modules, hand } = voice();
    const rack = withBodies(startingRack());
    rack.bodies.star!.dimensions[1].axes.y.mappings = [
      { module: 'world.II', parameter: 'x', min: 0, equilibrium: 0.5, max: 1, curveLow: 'lin', curveHigh: 'lin' },
      { module: 'moon.I', parameter: 'z', min: 0.5, equilibrium: 0.5, max: 0.75, curveLow: 'lin', curveHigh: 'lin' },
    ];
    modules.setAxes('star:II', voiceAxesOf(rack, 'star', 'II', []));
    now.mockReturnValue(1_000);
    parameterManager.setDimensionValue('y', 'star:II', 180, 'midi', 1);
    expect(parameterManager.getDimensionValue('x', 'EW::II')).toBe(180);
    expect(parameterManager.getDimensionValue('z', 'moon:I')).toBe(90);
    // A hand in the same instant takes the World's axis (it outranks a Star axis)…
    now.mockReturnValue(1_010);
    expect(parameterManager.setDimensionValue('x', 'EW::II', -90, hand, 2)).toBe(true);
    now.mockReturnValue(1_020);
    parameterManager.setDimensionValue('y', 'star:II', 90, 'midi', 1);
    expect(parameterManager.getDimensionValue('x', 'EW::II')).toBe(-90);
    // …and once the instant has passed, the Star's next move wins again.
    now.mockReturnValue(2_000);
    parameterManager.setDimensionValue('y', 'star:II', 0, 'midi', 1);
    expect(parameterManager.getDimensionValue('x', 'EW::II')).toBe(0);
    now.mockRestore();
  });

  it("never snaps a World axis to the Star's when the mapping is set or the Star's chain changes", async () => {
    const now = vi.spyOn(Date, 'now');
    const { parameterManager, modules, hand } = voice();
    const rack = withBodies(startingRack());
    rack.bodies.star!.dimensions[0].axes.z.mappings = [
      { module: 'world.I', parameter: 'x', min: 0, equilibrium: 0.5, max: 1, curveLow: 'lin', curveHigh: 'lin' },
    ];
    now.mockReturnValue(1_000);
    parameterManager.setDimensionValue('x', 'EW::I', 90, hand, 2);
    now.mockReturnValue(2_000);
    modules.setAxes('star:I', voiceAxesOf(rack, 'star', 'I', []));
    expect(parameterManager.getDimensionValue('x', 'EW::I')).toBe(90);
    await modules.setChain('star:I', [{ slotId: 'star.I.sound.1', moduleId: 'ps.bitcrusher', params: {} }]);
    expect(parameterManager.getDimensionValue('x', 'EW::I')).toBe(90);
    // The Star's axis moving is what writes it.
    parameterManager.setDimensionValue('z', 'star:I', 180, 'midi', 1);
    expect(parameterManager.getDimensionValue('x', 'EW::I')).toBe(180);
    now.mockRestore();
  });

  it('lets a Moon toggle hold its switch while on, like a World toggle', async () => {
    const { parameterManager, engine, modules } = voice();
    const rack = moonWithCrusher();
    rack.bodies.moon!.dimensions[0].toggles[0].x.mappings = [{ module: 'moon.I.sound.1', parameter: 'bypass' }];
    await modules.setChain('moon:I', [{ slotId: 'moon.I.sound.1', moduleId: 'ps.bitcrusher', params: {} }]);
    modules.setAxes('moon:I', voiceAxesOf(rack, 'moon', 'I', []));
    parameterManager.setDimensionValue('x-toggle', 'moon:I', 1, 'midi', 1);
    expect(engine.setModuleBypass).toHaveBeenLastCalledWith('moon:I', 'moon.I.sound.1', 1);
    parameterManager.setDimensionValue('x-toggle', 'moon:I', 0, 'midi', 1);
    expect(engine.setModuleBypass).toHaveBeenLastCalledWith('moon:I', 'moon.I.sound.1', 0);
  });

  it("drives nothing from a Star dimension's axes once they are let go (a dimension switched off)", () => {
    const { parameterManager, modules } = voice();
    const rack = withBodies(startingRack());
    modules.setBus(busOf(rack));
    modules.setAxes('star:I', voiceAxesOf(rack, 'star', 'I', []));
    modules.setAxes('star:I', NO_VOICE_AXES);
    parameterManager.setDimensionValue('x', 'star:I', 180, 'midi', 1);
    expect(modules.getMixer().moonLevel).toBe(MIXER_DEFAULTS.moonLevel);
  });
});

describe('rack.setMixerParam', () => {
  it('sets one mixer value; a knob turn is one undo step', () => {
    const s = session();
    s.setMixerParam({ key: 'moonLevel', value: -12 }, 'preview');
    s.setMixerParam({ key: 'moonLevel', value: -18 }, 'preview');
    s.setMixerParam({ key: 'moonLevel', value: -18 }, 'commit');
    expect(mixerOf(s.getDoc().rack).moonLevel).toBe(-18);
    s.undo();
    expect(mixerOf(s.getDoc().rack).moonLevel).toBe(MIXER_DEFAULTS.moonLevel);
  });

  it('refuses a key it does not have, or a value out of range', () => {
    const s = session();
    expect(() => s.setMixerParam({ key: 'width', value: 1 }, 'commit')).toThrow();
    expect(() => s.setMixerParam({ key: 'pan', value: 0 }, 'commit')).toThrow();
    expect(() => s.setMixerParam({ key: 'moonLevel', value: 80 }, 'commit')).toThrow(/outOfRange/);
  });
});

describe('rack.setMixSwitch', () => {
  it('piles Solos up, and a ⌘-press clears the others in one undo step', () => {
    const s = session();
    const soloed = () => rackSwitches(s.getDoc().rack, 'solo').filter((x) => x.on).map((x) => `${x.body}${x.dimension ? `:${x.dimension}` : ''}`);
    const channels = rackSwitches(s.getDoc().rack, 'solo').filter((x) => x.dimension);
    expect(channels.length).toBeGreaterThan(0);
    const [first] = channels;
    s.setMixSwitch({ kind: 'solo', body: first.body, dimension: first.dimension, on: true });
    s.setMixSwitch({ kind: 'solo', body: 'moon', on: true });
    expect(soloed()).toEqual([`${first.body}:${first.dimension}`, 'moon']);
    // ⌘ on the Main mix's World Solo (off): it is the only one left on.
    s.setMixSwitch({ kind: 'solo', body: 'world', on: true, only: true });
    expect(soloed()).toEqual(['world']);
    s.undo();
    expect(soloed()).toEqual([`${first.body}:${first.dimension}`, 'moon']);
    // ⌘ on one that is on: every Solo off.
    s.setMixSwitch({ kind: 'solo', body: 'moon', on: false, only: true });
    expect(soloed()).toEqual([]);
    // Mutes are their own set.
    s.setMixSwitch({ kind: 'mute', body: 'world', on: true, only: true });
    expect(mixerOf(s.getDoc().rack).worldMute).toBe('on');
  });
});

describe('mapping the mixer', () => {
  it("starts a Star axis on the mixer where the Main mix suggests, no range needed", () => {
    const s = session();
    s.addAxisMapping({ body: 'star', dimension: 'II', axis: 'y', mapping: { module: 'mixer', parameter: 'worldLevel' } });
    const star = s.getDoc().rack.bodies.star!.dimensions.find((d: { id: string }) => d.id === 'II')!;
    expect(star.axes.y.mappings[0]).toMatchObject({ module: 'mixer', parameter: 'worldLevel', min: -60, equilibrium: MIXER_DEFAULTS.worldLevel, max: 0 });
  });
});

describe('letting go of a mixer mapping', () => {
  it('keeps the mixer where the axis left it, in the same step', () => {
    const s = session();
    s.addAxisMapping({ body: 'star', dimension: 'I', axis: 'x', mapping: { module: 'mixer', parameter: 'moonLevel' } });
    // Where the voice has it (the drawer reads it there).
    const left = -20;
    s.removeAxisMapping({ body: 'star', dimension: 'I', module: 'mixer', parameter: 'moonLevel', value: left });
    expect(mixerOf(s.getDoc().rack).moonLevel).toBe(left);
    s.undo();
    expect(mixerOf(s.getDoc().rack).moonLevel).toBe(MIXER_DEFAULTS.moonLevel);
  });

  it('refuses a mixer value that is not a number', () => {
    expect(() => session().setMixerParam({ key: 'moonLevel', value: Number.NaN }, 'commit')).toThrow();
  });
});

describe("the Star's fixed targets as a reader shows them", () => {
  it('names and reads the mixer and a World or Moon axis', () => {
    expect(fixedTargetOf('mixer', 'moonLevel')).toMatchObject({ type: 'Main mix', param: { caption: 'Moon' } });
    expect(fixedTargetOf('mixer', 'crossfade')).toBeUndefined();
    const axis = fixedTargetOf('world.II', 'x')!;
    expect(axis.type).toBe('World II');
    expect(axis.param.caption).toBe('X');
    expect(axis.format(0.75)).toBe('90°');
    expect(fixedTargetOf('mixer', 'width')).toBeUndefined();
    expect(fixedTargetOf('sun.I', 'x')).toBeUndefined();
    expect([moduleNameOf([], 'moon.I'), captionOf([], 'moon.I', 'z')]).toEqual(['Moon I', 'Z']);
  });

  it("reads a Star axis's mixer and body-axis mappings as its value; the Main mix's Panel and Body axes' show them", () => {
    const rack = withBodies(startingRack());
    rack.bodies.star!.dimensions[0].axes.x.mappings.push({ module: 'mixer', parameter: 'moonLevel', min: -60, equilibrium: -3, max: 0, curveLow: 'lin' as const, curveHigh: 'lin' as const });
    rack.bodies.star!.dimensions[0].axes.y.mappings.push({ module: 'world.I', parameter: 'x', min: 0, equilibrium: 0.5, max: 1, curveLow: 'lin', curveHigh: 'lin' });
    const monitor = crossMonitor(voiceAxesOf(rack, 'star', 'I', []), [], { x: 180, y: 180, z: 0 });
    expect([monitor.values.x, monitor.values.y]).toEqual(['0.0 dB', '180°']);
    // The Main mix has a Panel of its own, first in Star I, as a new module has.
    expect(monitor.places.map((p) => p.id)).toEqual(['mixer']);
    // The Main mix's Panel on, set to its screen: a place with its screen and its line.
    const mixer = { worldLevel: 0, moonLevel: 0, worldSolo: 'off' };
    rack.bodies.star!.dimensions[0].visual.panels = [{ slotId: 'mixer', on: true, show: 'screen' }];
    const shown = crossMonitor(voiceAxesOf(rack, 'star', 'I', []), [], { x: 180, y: 180, z: 0 }, 'muted', mixer);
    expect(shown.places.map((p) => [p.id, p.screen?.definition.manifest.type, p.lines.map((l) => l.label)])).toEqual([['mixer', 'Main mix', ['Main mix · Moon']]]);
    // A body's Solo an axis flips reads on or off, as it runs.
    rack.bodies.star!.dimensions[0].axes.z.mappings.push({ module: 'mixer', parameter: 'worldSolo', min: 0, equilibrium: 0, max: 1, curveLow: 'lin', curveHigh: 'lin', threshold: 0.5 });
    const flips = crossMonitor(voiceAxesOf(rack, 'star', 'I', []), [], { x: 180, y: 180, z: 0 }, 'muted', mixer);
    expect(flips.values.z).toBe('off');
    expect(flips.places[0].lines.map((l) => l.label)).toContain('Main mix · World solo');
    // With Body axes in the chain and its Panel on, a World axis's line is its place's.
    const axesSlot = { slotId: 'star.I.sound.9', moduleId: 'ps.bodyAxes', moduleVersion: '1.0.0', params: {} } as unknown as EngineModuleSlot;
    rack.bodies.star!.dimensions[0].visual.panels = [{ slotId: 'mixer', on: false, show: 'screen' }, { slotId: 'star.I.sound.9', on: true, show: 'mapping' }];
    const owned = crossMonitor(voiceAxesOf(rack, 'star', 'I', []), [axesSlot], { x: 180, y: 180, z: 0 }, 'muted', mixer);
    expect(owned.places.map((p) => [p.id, p.name, p.lines.map((l) => l.label)])).toEqual([['star.I.sound.9', 'Body axes', ['World I · X']]]);
  });
});

describe('an effect on a Moon starts fully wet', () => {
  const slotOn = (s: ReturnType<typeof session>, body: 'moon' | 'star', id: string) =>
    s.getDoc().rack.bodies[body]!.dimensions.find((d: { id: string }) => d.id === 'I')!.sound.rack.find((slot: { slotId: string }) => slot.slotId === id)!;

  it('a Reverb added to a Moon stores Dry/wet 100 %; on the Star it keeps its default', () => {
    const s = session();
    const moon = s.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.reverb' });
    expect(slotOn(s, 'moon', moon).params).toEqual({ mix: 100 });
    const star = s.addModule({ body: 'star', dimension: 'I', moduleId: 'ps.reverb' });
    expect(slotOn(s, 'star', star).params).toEqual({});
  });

  it('a replace onto a Moon does the same; a module already at 100 % or without Dry/wet stores nothing', () => {
    const s = session(moonWithCrusher());
    s.replaceModule({ body: 'moon', dimension: 'I', slotId: 'moon.I.sound.1', moduleId: 'ps.reverb' });
    expect(slotOn(s, 'moon', 'moon.I.sound.1').params).toEqual({ mix: 100 });
    s.replaceModule({ body: 'moon', dimension: 'I', slotId: 'moon.I.sound.1', moduleId: 'ps.compressor' });
    expect(slotOn(s, 'moon', 'moon.I.sound.1').params).toEqual({});
    s.replaceModule({ body: 'moon', dimension: 'I', slotId: 'moon.I.sound.1', moduleId: 'ps.oneReverb' });
    expect(slotOn(s, 'moon', 'moon.I.sound.1').params).toEqual({});
  });
});
