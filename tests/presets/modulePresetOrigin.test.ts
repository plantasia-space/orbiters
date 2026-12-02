/**
 * A module remembers the preset its values were loaded from (its name shows on the module), and a
 * module added to a rack opens with the default preset pinned for it in a published library.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MODULE_CATALOG } from '../../src/audio/modules/catalog';
import { applyModulePreset, createModulePreset, type ModulePreset } from '../../src/presets';
import type { ModuleDefaultPreset } from '../../src/presets/presetLibrary';
import { normalizeRack, type RackSlot } from '../../src/rack';
import { createStageCapabilities } from '../../src/ui/react/studio/stage/stageCapabilities';
import { noteChainProblem } from '../../src/ui/react/studio/rack/rackKinds';
import { DEFAULT_STAGE_SELECTION, newOrbiterRack, rackOf, type Rack } from '../../src/ui/react/studio/rack/stageRack';
import { withBodies } from '../fixtures/withBodies';

const pinned = new Map<string, ModuleDefaultPreset>();
vi.mock('../../src/presets/presetLibrary', async (original) => ({
  ...(await original<typeof import('../../src/presets/presetLibrary')>()),
  moduleDefaultPreset: (moduleId: string) => pinned.get(moduleId),
}));

const preset = (moduleId: string, name: string, params: Record<string, number>, moduleVersion = '1.0.0'): ModulePreset => ({
  format: 'plantasia.orb', formatVersion: 1, kind: 'module', name, createdAt: '2026-10-12T10:00:00.000Z',
  module: { moduleId, moduleVersion, params },
});
const reverb = (name: string, params: Record<string, number>, moduleVersion?: string) => preset('ps.reverb', name, params, moduleVersion);
const pin = (document: ModulePreset) => pinned.set(document.module.moduleId, {
  moduleId: document.module.moduleId,
  library: { owner: 'builtin', id: 'drafts', name: 'Drafts', version: 3 },
  preset: { id: 'long-hall', name: document.name, document },
});

type Args = Record<string, unknown>;
function studio() {
  let rack: Rack = withBodies(newOrbiterRack());
  let stage = DEFAULT_STAGE_SELECTION;
  let muted: readonly string[] = [];
  const { descriptors } = createStageCapabilities({
    getRack: () => rack,
    setRack: (next) => { rack = next; },
    getStage: () => stage,
    setStage: (next) => { stage = next; },
    markDirty: () => {},
    getMuted: () => muted,
    setMuted: (next) => { muted = next; },
  });
  const run = (name: string, args: Args) => {
    const descriptor = descriptors.find((d: { name: string }) => d.name === name) as unknown as { precheck: (args: Args) => { ok: boolean; reason?: string }; execute: (args: Args) => unknown };
    const verdict = descriptor.precheck(args);
    if (!verdict.ok) throw new Error(`${name} refused: ${verdict.reason}`);
    return descriptor.execute(args);
  };
  // A World dimension takes effects once it has an instrument.
  run('rack.addModule', { body: 'world', dimension: 'I', moduleId: 'ps.subtractive' });
  return {
    run,
    slots: () => rackOf(rack, 'world', 'I'),
    slot: (body: 'world' | 'moon', slotId: unknown) => rackOf(rack, body, 'I').find((slot) => slot.slotId === slotId)!,
  };
}

describe('the preset a module was loaded from', () => {
  const slot: RackSlot = { slotId: 'a', moduleId: 'ps.reverb', moduleVersion: '1.0.0', params: {} };

  it('is remembered by name, and by where a library lists it', () => {
    const own = applyModulePreset(slot, reverb('Small room', { decay: 1.2 }), MODULE_CATALOG);
    expect(own.preset).toEqual({ name: 'Small room' });
    expect(own.params).toEqual({ decay: 1.2 });
    const listed = applyModulePreset(own, reverb('Long hall', { decay: 9 }), MODULE_CATALOG, { library: 'drafts', id: 'long-hall' });
    expect(listed.preset).toEqual({ name: 'Long hall', library: 'drafts', id: 'long-hall' });
    // Saving the module as a preset stores its values, not where they came from.
    expect('preset' in createModulePreset('Mine', listed).module).toBe(false);
  });

  it('is kept by the rack format, and anything that is not one is dropped', () => {
    const stored = (preset: unknown) => {
      const rack = withBodies(newOrbiterRack());
      rack.bodies.world.dimensions[0].sound.rack.push({ ...slot, preset } as RackSlot);
      return normalizeRack(JSON.parse(JSON.stringify(rack)))!.bodies.world.dimensions[0].sound.rack.find((item) => item.slotId === 'a')!.preset;
    };
    expect(stored({ name: 'Long hall', library: 'drafts', id: 'long-hall' })).toEqual({ name: 'Long hall', library: 'drafts', id: 'long-hall' });
    expect(stored({ name: '  Small room  ' })).toEqual({ name: 'Small room' });
    // Half of where it is listed says nothing: the name alone stays.
    expect(stored({ name: 'Long hall', library: 'drafts' })).toEqual({ name: 'Long hall' });
    expect(stored({ name: 'Long hall', library: '../x', id: 'long-hall' })).toEqual({ name: 'Long hall' });
    expect(stored({ name: '' })).toBeUndefined();
    expect(stored('Long hall')).toBeUndefined();
  });
});

describe('a module added to a rack', () => {
  beforeEach(() => pinned.clear());

  it('opens at its own defaults when no preset is pinned for it', () => {
    const s = studio();
    const added = s.slot('world', s.run('rack.addModule', { body: 'world', dimension: 'I', moduleId: 'ps.reverb' }));
    expect(added.preset).toBeUndefined();
    // The World's starting Dry/wet.
    expect(added.params).toEqual({ mix: 50 });
  });

  it('opens with the pinned preset, and remembers it', () => {
    pin(reverb('Long hall', { decay: 9, mix: 30 }));
    const s = studio();
    const added = s.slot('world', s.run('rack.addModule', { body: 'world', dimension: 'I', moduleId: 'ps.reverb' }));
    // The preset's own Dry/wet wins over the World's starting one.
    expect(added.params).toEqual({ decay: 9, mix: 30 });
    expect(added.preset).toEqual({ name: 'Long hall', library: 'drafts', id: 'long-hall' });
    expect(added.moduleVersion).toBe(MODULE_CATALOG.get('ps.reverb')!.version);
  });

  it('keeps the starting Dry/wet of its place where the preset has none, and a Moon fully wet', () => {
    pin(reverb('Long hall', { decay: 9 }));
    const s = studio();
    expect(s.slot('world', s.run('rack.addModule', { body: 'world', dimension: 'I', moduleId: 'ps.reverb' })).params).toEqual({ decay: 9, mix: 50 });
    pin(reverb('Long hall', { decay: 9, mix: 30 }));
    expect(s.slot('moon', s.run('rack.addModule', { body: 'moon', dimension: 'I', moduleId: 'ps.reverb' })).params).toEqual({ decay: 9, mix: 100 });
  });

  it('opens at its own defaults when the pinned preset cannot be read', () => {
    pin(reverb('From the future', { decay: 9 }, '99.0.0'));
    const s = studio();
    const added = s.slot('world', s.run('rack.addModule', { body: 'world', dimension: 'I', moduleId: 'ps.reverb' }));
    expect(added.params).toEqual({ mix: 50 });
    expect(added.preset).toBeUndefined();
  });

  it('opens with the pinned preset when it replaces another module', () => {
    const s = studio();
    const slotId = s.run('rack.addModule', { body: 'world', dimension: 'I', moduleId: 'ps.delay' });
    expect(s.slot('world', slotId).preset).toBeUndefined();
    pin(reverb('Long hall', { decay: 9, mix: 30 }));
    s.run('rack.replaceModule', { body: 'world', dimension: 'I', slotId, moduleId: 'ps.reverb' });
    expect(s.slot('world', slotId)).toMatchObject({ moduleId: 'ps.reverb', params: { decay: 9, mix: 30 }, preset: { name: 'Long hall' } });
  });

  it('keeps a Moon effect fully wet where the module already rests there', () => {
    const top = MODULE_CATALOG.get('ps.multimodeFilter')!.manifest.groups.find((group) => group.id === 'output')!.params.find((param) => param.key === 'mix') as { default: number; max: number };
    expect(top.default).toBe(top.max);
    pin(preset('ps.multimodeFilter', 'Half', { mix: 30 }, MODULE_CATALOG.get('ps.multimodeFilter')!.version));
    const s = studio();
    const added = s.slot('moon', s.run('rack.addModule', { body: 'moon', dimension: 'I', moduleId: 'ps.multimodeFilter' }));
    expect(added.preset).toEqual({ name: 'Half', library: 'drafts', id: 'long-hall' });
    expect('mix' in added.params).toBe(false);
  });

  it('passes over a pinned preset whose lanes do not fit when it replaces another module', () => {
    const version = MODULE_CATALOG.get('ps.noteEcho')!.version;
    const s = studio();
    const slotId = s.run('rack.addModule', { body: 'world', dimension: 'I', moduleId: 'ps.chord' });
    // One repeat fits: the preset opens.
    pin(preset('ps.noteEcho', 'Once', { repeats: 1, feedback: 12 }, version));
    s.run('rack.replaceModule', { body: 'world', dimension: 'I', slotId, moduleId: 'ps.noteEcho' });
    expect(s.slot('world', slotId).preset?.name).toBe('Once');
    expect(noteChainProblem(s.slots())).toBeNull();

    // As many repeats as there are, past the lane budget: the module's own defaults instead.
    s.run('rack.replaceModule', { body: 'world', dimension: 'I', slotId, moduleId: 'ps.chord' });
    const repeats = MODULE_CATALOG.get('ps.noteEcho')!.manifest.groups.flatMap((group) => group.params).find((param) => param.key === 'repeats') as { max: number };
    pin(preset('ps.noteEcho', 'Many', { repeats: repeats.max }, version));
    const many = s.slots().map((slot) => (slot.slotId === slotId ? { ...slot, moduleId: 'ps.noteEcho', params: { repeats: repeats.max } } : slot));
    expect(noteChainProblem(many)).toBe('laneBudget');
    s.run('rack.replaceModule', { body: 'world', dimension: 'I', slotId, moduleId: 'ps.noteEcho' });
    expect(s.slot('world', slotId).preset).toBeUndefined();
    expect(noteChainProblem(s.slots())).toBeNull();
  });
});
