import { describe, expect, it } from 'vitest';
import { MODULE_CATALOG } from '../../src/audio/modules/catalog';
import { RACK_SCHEMA_VERSION, restingRack } from '../../src/rack';
import {
  PRESET_FORMAT,
  PresetError,
  applyBodyPreset,
  applyModulePreset,
  applyRackPreset,
  createBodyPreset,
  createModulePreset,
  createRackPreset,
  parsePreset,
  presetFilename,
  serializePreset,
} from '../../src/presets';
import { moonFixtureRack } from '../fixtures/moonFixtureRack';

const CREATED = '2026-09-28T12:00:00.000Z';

describe('portable presets', () => {
  it('round-trips the versioned JSON envelope', () => {
    const slot = moonFixtureRack().bodies.moon!.dimensions[1].sound.rack[0];
    const preset = createModulePreset('Crunch', slot, CREATED);

    expect(parsePreset(serializePreset(preset))).toEqual(preset);
    expect(preset).toMatchObject({ format: 'plantasia.orb', formatVersion: 1, kind: 'module', name: 'Crunch' });
    expect(presetFilename(preset)).toBe('crunch.module.orb');
    expect(presetFilename(createBodyPreset('Dreamy moon', 'moon', moonFixtureRack().bodies.moon!, CREATED))).toBe('dreamy-moon.body.orb');
    expect(presetFilename(createRackPreset('Ambient setup', moonFixtureRack(), CREATED))).toBe('ambient-setup.rack.orb');
  });

  it('carries a Drum Sequencer\'s beats, at rest: its anchors were the saving session\'s transport', () => {
    const pattern = { v: 1 as const, beats: [{ bars: 1 as const, hits: [[0, 0, 100, 100, 1, 0], [1, 4, 90, 100, 1, 0]] as [number, number, number, number, number, number][] }] };
    const slot = { slotId: 'd', moduleId: 'ps.drumSequencer', moduleVersion: '1.0.0', params: { swing: 60, beat: 2, beatAt: 5000, beatPrev: 1, beatPrevAt: 4000, fx1At: 4100 }, pattern };
    const preset = createModulePreset('Breaks', slot, CREATED);
    expect(preset.module.pattern).toEqual(pattern);
    expect(preset.module.params).toEqual({ swing: 60, beat: 2 });
    expect(parsePreset(serializePreset(preset))).toEqual(preset);

    const target = { slotId: 'mine', moduleId: 'ps.drumSequencer', moduleVersion: '1.0.0', params: { beatAt: 77 }, pattern: { v: 1 as const, beats: [] } };
    const loaded = applyModulePreset(target, preset, MODULE_CATALOG);
    expect(loaded.pattern).toEqual(pattern);
    expect(loaded.params).toEqual({ swing: 60, beat: 2 });
    expect(loaded.slotId).toBe('mine');
    // A preset saved before presets carried beats keeps the slot's own.
    const { pattern: _beats, ...older } = preset.module;
    expect(applyModulePreset(target, { ...preset, module: older }, MODULE_CATALOG).pattern).toEqual(target.pattern);
  });

  it('stores a rack with every Drum Sequencer at rest, and leaves a rack without one as it is', () => {
    const rack = moonFixtureRack();
    expect(restingRack(rack)).toBe(rack);
    const dimension = rack.bodies.world.dimensions[0];
    dimension.sound.rack.push({ slotId: 'd', moduleId: 'ps.drumSequencer', moduleVersion: '1.0.0', params: { beat: 3, beatAt: 900, fx2At: 12 } });
    const rested = restingRack(rack);
    expect(rested.bodies.world.dimensions[0].sound.rack.at(-1)!.params).toEqual({ beat: 3 });
    expect(rack.bodies.world.dimensions[0].sound.rack.at(-1)!.params).toEqual({ beat: 3, beatAt: 900, fx2At: 12 });
    expect(rested.bodies.moon).toBe(rack.bodies.moon);
  });

  it('rejects unrelated and future files', () => {
    expect(() => parsePreset('{"hello":"world"}')).toThrow(PresetError);
    expect(() => parsePreset({
      format: PRESET_FORMAT,
      formatVersion: 2,
      kind: 'rack',
      name: 'Future',
      createdAt: CREATED,
      rackSchemaVersion: RACK_SCHEMA_VERSION,
      rack: {},
    })).toThrow(/version 1/);
  });

  it('reads the original identifier and canonicalizes it to plantasia.orb', () => {
    const slot = moonFixtureRack().bodies.moon!.dimensions[1].sound.rack[0];
    const legacy = { ...createModulePreset('Legacy', slot, CREATED), format: 'plantasia.preset' };
    expect(parsePreset(legacy).format).toBe('plantasia.orb');
  });

  it('loads a module preset only into the same module and preserves slot identity', () => {
    const slot = { ...moonFixtureRack().bodies.moon!.dimensions[1].sound.rack[0], params: {}, folded: true as const };
    const preset = createModulePreset('Low fidelity', { ...slot, params: { clipLevel: -7, mode: 'fold' } }, CREATED);
    const loaded = applyModulePreset(slot, preset, MODULE_CATALOG);

    expect(loaded).toMatchObject({ slotId: slot.slotId, moduleId: slot.moduleId, params: { clipLevel: -7, mode: 'fold' }, folded: true });
    const wrong = createModulePreset('Wrong', { ...slot, moduleId: 'ps.filters' }, CREATED);
    expect(() => applyModulePreset(slot, wrong, MODULE_CATALOG)).toThrow(/not ps\.bitcrusher/);
  });

  it('copies a body, remints every slot id, and rewrites its internal mappings', () => {
    const rack = moonFixtureRack();
    const source = rack.bodies.moon!;
    const sourceSlot = source.dimensions[0].sound.rack[0];
    const sourceMapping = source.dimensions[0].axes.y.mappings[0];
    const preset = createBodyPreset('Moon filters', 'moon', source, CREATED);
    const loaded = applyBodyPreset(rack, 'moon', preset, MODULE_CATALOG);
    const loadedSlot = loaded.bodies.moon!.dimensions[0].sound.rack[0];
    const loadedMapping = loaded.bodies.moon!.dimensions[0].axes.y.mappings[0];

    expect(loadedSlot.slotId).not.toBe(sourceSlot.slotId);
    expect(loadedMapping.module).toBe(loadedSlot.slotId);
    expect(loadedMapping.parameter).toBe(sourceMapping.parameter);
    expect(() => applyBodyPreset(rack, 'world', preset, MODULE_CATALOG)).toThrow(/for the moon/);
  });

  it('brings a mapping along when its control became a matrix cell: the new key, its range in the cell\'s unit', () => {
    const rack = moonFixtureRack();
    const dimension = rack.bodies.moon!.dimensions[0];
    // A Subtractive Synth saved before the matrix: its LFO's pitch amount, in semitones, on the y axis.
    dimension.sound.rack = [{ slotId: 'synth', moduleId: 'ps.subtractive', moduleVersion: '2.0.0', params: { lfoPitch: 0.6 } }];
    dimension.axes.y.mappings = [{ module: 'synth', parameter: 'lfoPitch', min: 0.3, equilibrium: 0.6, max: 1.2, curveLow: 'lin', curveHigh: 'lin' }];
    const loaded = applyBodyPreset(rack, 'moon', createBodyPreset('Old synth', 'moon', rack.bodies.moon!, CREATED), MODULE_CATALOG).bodies.moon!.dimensions[0];
    expect(loaded.sound.rack[0]).toMatchObject({ moduleId: 'ps.subtractive', moduleVersion: '3.1.0' });
    // 0.6 st of the Pitch row's 12 is 5 %.
    expect(loaded.sound.rack[0].params.m_lfo_pitch).toBeCloseTo(5, 9);
    const [mapping] = loaded.axes.y.mappings;
    expect(mapping.parameter).toBe('m_lfo_pitch');
    expect([mapping.min, mapping.equilibrium, mapping.max].map((value) => +value.toFixed(6))).toEqual([2.5, 5, 10]);
  });

  it('brings a rack preset\'s own look; reads only the current rack schema', () => {
    const own = { ...moonFixtureRack(), look: { ...moonFixtureRack().look, panel: { theme: 'th-002', colors: { primary: '#ff0000' }, fonts: {} } } };
    const preset = createRackPreset('Own look', own, CREATED);
    expect(applyRackPreset(preset, MODULE_CATALOG).look).toEqual(own.look);
    const older = { ...preset, rackSchemaVersion: 6, rack: { ...preset.rack, schemaVersion: 6 } };
    expect(() => parsePreset(older)).toThrow(/rack schema 7/);
  });

  it('refuses an ambiguous hand-edited body with repeated slot ids', () => {
    const rack = moonFixtureRack();
    const body = structuredClone(rack.bodies.moon!);
    body.dimensions[1].sound.rack[0].slotId = body.dimensions[0].sound.rack[0].slotId;
    const preset = createBodyPreset('Broken copy', 'moon', body, CREATED);
    expect(() => applyBodyPreset(rack, 'moon', preset, MODULE_CATALOG)).toThrow(/repeats slot id/);
  });

  it('reads a module preset the way the installed module does', () => {
    const slot = { ...moonFixtureRack().bodies.moon!.dimensions[1].sound.rack[0], params: {} };
    const preset = createModulePreset('Hand edited', { ...slot, params: { clipLevel: -900, mode: 'nope', ghost: 1 } }, CREATED);
    expect(applyModulePreset(slot, preset, MODULE_CATALOG).params).toEqual({ clipLevel: -48 });
    const newer = createModulePreset('From the future', { ...slot, moduleVersion: '99.0.0' }, CREATED);
    expect(() => applyModulePreset(slot, newer, MODULE_CATALOG)).toThrow();
  });

  it('refuses a damaged body or rack file instead of loading what is left of it', () => {
    const rack = moonFixtureRack();
    const body = createBodyPreset('Moon', 'moon', rack.bodies.moon!, CREATED) as unknown as { body: { dimensions: unknown[] } };
    body.body.dimensions = [{}, null];
    expect(() => applyBodyPreset(rack, 'moon', body as never, MODULE_CATALOG)).not.toThrow(TypeError);
    const lossy = createBodyPreset('Moon', 'moon', rack.bodies.moon!, CREATED) as unknown as { body: { dimensions: Array<{ sound: unknown }> } };
    lossy.body.dimensions[0].sound = { chain: rack.bodies.moon!.dimensions[0].sound.rack };
    expect(() => applyBodyPreset(rack, 'moon', lossy as never, MODULE_CATALOG)).toThrow(/damaged/);
    const whole = createRackPreset('Rack', rack, CREATED) as unknown as { rack: { bodies: { world: unknown } } };
    whole.rack.bodies.world = 'x';
    expect(() => applyRackPreset(whole as never, MODULE_CATALOG)).toThrow(/damaged/);
  });

  it('copies and normalizes a whole rack without sharing the source object', () => {
    const source = moonFixtureRack();
    const preset = createRackPreset('Starter rack', source, CREATED);
    const loaded = applyRackPreset(preset, MODULE_CATALOG);

    expect(loaded.bodies.moon!.dimensions[0].sound.rack[0]).toMatchObject({
      moduleId: 'ps.filters',
      moduleVersion: MODULE_CATALOG.get('ps.filters')!.version,
    });
    expect(loaded.schemaVersion).toBe(source.schemaVersion);
    expect(loaded).not.toBe(source);
    expect(loaded.bodies.moon).not.toBe(source.bodies.moon);
  });
});
