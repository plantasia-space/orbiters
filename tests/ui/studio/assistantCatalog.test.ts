import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildToolList, fromStrictArgs, toStrictSchema } from 'plantasia.space-orchidea/assistant';
import { UnknownCapabilityError } from 'plantasia.space-orchidea/capabilities';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { NOT_FOR_ASSISTANT, studioAssistantRegistry } from '../../../src/ui/react/studio/assistant/assistantCapabilities';
import { currentPreset } from '../../../src/ui/react/studio/rack/presetTargets';
import { rackOf } from '../../../src/ui/react/studio/rack/stageRack';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { describeParam } from '../../../src/audio/modules/capabilities';
import { findParam, listParams } from '../../../src/audio/modules/schema';
import { listOrbiterPresets, createOrbiterPreset } from '../../../src/api/orbiterPresetService';
import { officialPreset, officialPresets } from '../../../src/presets/presetLibrary';
import { normalizeRack, type RackRecord } from '../../../src/rack/index';
import { moonFixtureRack } from '../../fixtures/moonFixtureRack';
import { docWithBodies } from '../../fixtures/withBodies';

vi.mock('../../../src/api/orbiterPresetService', async (original) => ({
  ...(await original<typeof import('../../../src/api/orbiterPresetService')>()),
  listOrbiterPresets: vi.fn(),
  createOrbiterPreset: vi.fn(),
}));
vi.mock('../../../src/presets/presetLibrary', async (original) => ({
  ...(await original<typeof import('../../../src/presets/presetLibrary')>()),
  officialPresets: vi.fn(),
  officialPreset: vi.fn(),
}));

const session = () => createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack: normalizeRack(moonFixtureRack())! }, persist: vi.fn() });
type Session = ReturnType<typeof session>;
const orchidea = { source: 'orchidea' } as const;
const rackNow = (s: Session) => s.getDoc().rack as RackRecord;
/** The Moon's Filters, in the fixture. */
const FILTERS = { body: 'moon', dimension: 'I', slotId: 'moon.I.sound.1' } as const;
const resonance = (s: Session) => rackOf(rackNow(s), 'moon', 'I').find((slot) => slot.slotId === FILTERS.slotId)!.params.resonance ?? 0;


beforeEach(() => vi.clearAllMocks());

describe('the Studio assistant catalog', () => {
  it('is every Studio capability but those that affect others and the never ones: described, strict, none skipped', () => {
    const s = session();
    const list = buildToolList(studioAssistantRegistry(s.capabilities));
    expect(list.skipped).toEqual([]);
    const all = s.capabilities.list().filter((info) => info.risk !== 'others' && !NOT_FOR_ASSISTANT.includes(info.name)).map((info) => info.name);
    expect(s.capabilities.list().filter((info) => info.risk === 'others').map((info) => info.name).sort()).toEqual(['orbiter.release', 'orbiter.setAccess', 'orbiter.setLicence', 'orbiter.setRoles']);
    expect(list.tools.map((tool) => tool.capability).sort()).toEqual(all.sort());
    for (const tool of list.tools) {
      expect(tool.description.length, tool.name).toBeGreaterThan(20);
      expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
      expect(tool.risk, tool.name).not.toBe('others');
    }
  });

  it('turns every Studio capability into strict tool JSON, but the whole-rack load no assistant gets', () => {
    for (const info of session().capabilities.list()) {
      expect(info.description, info.name).toBeTruthy();
      expect(info.inputSchema, info.name).toMatchObject({ type: 'object' });
      if (info.name === 'rack.replace') expect(() => toStrictSchema(info.inputSchema)).toThrow(/free-form/);
      else expect(() => toStrictSchema(info.inputSchema), info.name).not.toThrow();
    }
  });

  it('reads a null the model sends for a left-out optional as left out: a visual keeps its colour and input', async () => {
    const s = session();
    const assistant = studioAssistantRegistry(s.capabilities);
    const slotId = await assistant.invoke('visual.add', { body: 'world', dimension: 'I', moduleId: 'ps.glow' }, orchidea) as string;
    const tool = buildToolList(assistant).resolve('visual_set')!.tool;
    const args = fromStrictArgs(tool.sourceSchema, { body: 'world', dimension: 'I', slotId, on: null, params: [{ key: 'amount', value: 80 }], color: null, input: null, react: null, stopped: null });
    await expect(assistant.invoke('visual.set', args as Record<string, unknown>, orchidea)).resolves.not.toThrow();
  });

  it('gives a map back as the map: the assistant sets several values, draws a clip and a beat', async () => {
    const s = session();
    const assistant = studioAssistantRegistry(s.capabilities);
    const tool = (name: string) => buildToolList(assistant).resolve(name)!.tool;
    // As the model sends them: maps as { key, value } lists, optionals as null.
    await assistant.invoke('rack.setModuleParams', fromStrictArgs(tool('rack_setModuleParams').sourceSchema, { ...FILTERS, values: [{ key: 'resonance', value: 0.4 }, { key: 'position', value: -0.5 }] }) as Record<string, unknown>, orchidea);
    expect(resonance(s)).toBe(0.4);
    await assistant.invoke('rack.setClip', fromStrictArgs(tool('rack_setClip').sourceSchema, { body: 'world', dimension: 'I', clip: { notes: [{ id: null, pitch: 60, start: 0, length: 1, velocity: null, release: null, chance: null, muted: null }], loopStart: null, loopLength: null } }) as Record<string, unknown>, orchidea);
    expect(rackNow(s).bodies.world.dimensions[0].sound.clips?.clips[0]?.notes).toHaveLength(1);
    s.undo();
    s.undo();
    expect(resonance(s)).toBe(0);
  });

  it('never lists or runs releasing, sharing, the whole document or a whole-rack load', async () => {
    const assistant = studioAssistantRegistry(session().capabilities);
    expect(assistant.isAvailable('orbiter.release')).toBe(false);
    await expect(assistant.invoke('orbiter.release', {}, orchidea)).rejects.toBeInstanceOf(UnknownCapabilityError);
    await expect(assistant.invoke('orbiter.setAccess', { access: { isRestricted: false, publicRole: 'viewer' } }, orchidea)).rejects.toBeInstanceOf(UnknownCapabilityError);
    await expect(assistant.invoke('rack.replace', { rack: {} }, orchidea)).rejects.toBeInstanceOf(UnknownCapabilityError);
    await expect(assistant.invoke('studio.getState', {}, orchidea)).rejects.toBeInstanceOf(UnknownCapabilityError);
  });

  it('edits through the registry as the assistant, and the edit undoes like the UI\'s', async () => {
    const s = session();
    await studioAssistantRegistry(s.capabilities).invoke('rack.setModuleParam', { ...FILTERS, key: 'resonance', value: 0.6 }, orchidea);
    expect(resonance(s)).toBe(0.6);
    s.undo();
    expect(resonance(s)).toBe(0);
  });

  it('takes a number a model wrote as text, and still refuses text that is no number', async () => {
    const s = session();
    const assistant = studioAssistantRegistry(s.capabilities);
    await assistant.invoke('rack.setModuleParam', { ...FILTERS, key: 'resonance', value: '0.4' }, orchidea);
    expect(resonance(s)).toBe(0.4);
    await assistant.invoke('rack.setModuleParams', { ...FILTERS, values: { resonance: '0.7' } }, orchidea);
    expect(resonance(s)).toBe(0.7);
    await assistant.invoke('rack.setModuleParam', { ...FILTERS, key: 'resonance', value: '+.2' }, orchidea);
    expect(resonance(s)).toBe(0.2);
    await expect(assistant.invoke('rack.setModuleParam', { ...FILTERS, key: 'resonance', value: '\u22120.5' }, orchidea)).rejects.toThrow(/outOfRange/);
    await expect(assistant.invoke('rack.setModuleParam', { ...FILTERS, key: 'resonance', value: 'loud' }, orchidea)).rejects.toThrow(/outOfRange/);
  });
});

describe('what the assistant can look up', () => {
  it('lists the modules of a kind, each kind within a result the assistant does not cut', async () => {
    const s = session();
    const effects = await s.capabilities.invoke('modules.list', { kind: 'effect' }, orchidea) as string;
    expect(effects).toContain('ps.oneReverb Reverb (one knob)');
    expect(effects).not.toContain('ps.granular');
    for (const kind of ['instrument', 'effect', 'generator', 'midi']) {
      expect((await s.capabilities.invoke('modules.list', { kind }, orchidea) as string).length).toBeLessThan(1400);
    }
  });

  it('describes a module page by page, every parameter it can set once, and one parameter in full', async () => {
    const s = session();
    const moduleId = 'ps.analog';
    const seen: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = await s.capabilities.invoke('modules.describe', { moduleId, offset }, orchidea) as { params: string[]; next: number | null };
      // What fits in a result the assistant does not cut.
      expect(JSON.stringify(page).length).toBeLessThan(1600);
      seen.push(...page.params.map((line) => line.split(':')[0]));
      offset = page.next;
    }
    const settable = listParams(MODULE_CATALOG.get(moduleId)!.manifest).filter(({ param }) => !param.monitor).map(({ param }) => param.key);
    expect(seen).toEqual(settable);
    const manifest = MODULE_CATALOG.get('ps.filters')!.manifest;
    expect(await s.capabilities.invoke('modules.describe', { moduleId: 'ps.filters', key: 'resonance' }, orchidea)).toBe(describeParam(manifest, findParam(manifest, 'resonance')!));
    await expect(s.capabilities.invoke('modules.describe', { moduleId: 'ps.nope' }, orchidea)).rejects.toMatchObject({ reason: 'unknownModule' });
    // A monitor control is never a value to set, listed or not.
    await expect(s.capabilities.invoke('modules.describe', { moduleId: 'ps.utility', key: 'soloMid' }, orchidea)).rejects.toMatchObject({ reason: 'monitorControl' });
  });

  it('lists the visual modules, saying where each may go, and describes their knobs as visual.set takes them', async () => {
    const s = session();
    const visuals = await s.capabilities.invoke('modules.list', { kind: 'visual' }, orchidea) as string;
    expect(visuals).toContain('ps.glow Glow');
    expect(visuals).toContain('ps.ring Ring (world only)');
    expect(visuals).toMatch(/ps\.grainDisk Grain disk \(comes with its instrument/);
    const glow = await s.capabilities.invoke('modules.describe', { moduleId: 'ps.glow' }, orchidea) as { module: string; params: string[] };
    expect(glow.module).toBe('ps.glow Glow, visual');
    expect(glow.params.map((line) => line.split(':')[0])).toEqual(['amount', 'size']);
    await expect(s.capabilities.invoke('modules.describe', { moduleId: 'ps.glow', key: 'nope' }, orchidea)).rejects.toMatchObject({ reason: 'unknownParameter' });
  });

  it('describes the module in a slot when given its slot id', async () => {
    const s = session();
    const bySlot = await s.capabilities.invoke('modules.describe', { moduleId: 'moon.I.sound.1' }, orchidea) as { module: string };
    expect(bySlot.module).toMatch(/^ps\.filters /);
    await s.capabilities.invoke('visual.add', { body: 'moon', dimension: 'I', moduleId: 'ps.glow' }, orchidea);
    const summary = await s.capabilities.invoke('rack.summary', {}, orchidea) as string;
    const slotId = /Visuals: (\S+) Glow/.exec(summary)?.[1];
    expect(slotId).toBeTruthy();
    expect((await s.capabilities.invoke('modules.describe', { moduleId: slotId }, orchidea) as { module: string }).module).toBe('ps.glow Glow, visual');
  });

  it('sums the Orbiter up in words, with the slot ids its edits take', async () => {
    const summary = await session().capabilities.invoke('rack.summary', {}, orchidea) as string;
    expect(summary).toContain('moon.I.sound.1 Filters');
    expect(summary).toContain('y → Resonance [moon.I.sound.1.resonance]');
    expect(summary.length / 3).toBeLessThan(300);
  });

  it('pages a summary too long for one result', async () => {
    const s = session();
    // Every dimension of every body on and full: far past one page.
    for (const body of ['world', 'moon', 'star'] as const) {
      if (body !== 'world') await s.capabilities.invoke('rack.setBody', { body, present: true }, orchidea).catch(() => {});
      for (const dimension of ['II', 'III'] as const) await s.capabilities.invoke('rack.setDimensionEnabled', { body, dimension, enabled: true }, orchidea).catch(() => {});
      for (const dimension of ['I', 'II', 'III'] as const) {
        for (const moduleId of ['ps.reverb', 'ps.delay', 'ps.chorus']) await s.capabilities.invoke('rack.addModule', { body, dimension, moduleId }, orchidea).catch(() => {});
      }
    }
    const lines: string[] = [];
    let page = await s.capabilities.invoke('rack.summary', {}, orchidea) as { summary: string; next: number | null } | string;
    expect(typeof page).toBe('object');
    while (typeof page === 'object') {
      expect(page.summary.length).toBeLessThan(1500);
      lines.push(...page.summary.split('\n'));
      if (page.next === null) break;
      page = await s.capabilities.invoke('rack.summary', { offset: page.next }, orchidea) as typeof page;
    }
    if (typeof page === 'string') lines.push(...page.split('\n'));
    expect(lines.filter((line) => line.startsWith('star:'))).toHaveLength(1);
  });

  it('says what holds the release back, as the release checks it: an empty Moon is left out, not a problem', async () => {
    const s = session();
    await s.capabilities.invoke('rack.setBody', { body: 'star', present: true }, orchidea);
    const report = await s.capabilities.invoke('rack.validate', {}, orchidea) as { blockers: string[]; issues: string[]; unmappedKnobs: string[] };
    expect(report.blockers).toEqual(expect.arrayContaining(['cover', 'unmapped']));
    expect(report.unmappedKnobs).toContain('world I x');
    expect(report.issues.filter((issue) => issue.includes('star'))).toEqual([]);
  });

  it("lists a module's presets from the libraries and the user's own", async () => {
    vi.mocked(officialPresets).mockResolvedValue([{ library: { id: 'core', name: 'Core', version: 1 }, presets: [{ id: 'wide', name: 'Wide', description: '', tags: [], kind: 'module', moduleId: 'ps.filters', moduleVersion: null, bodyKind: null }] }]);
    vi.mocked(listOrbiterPresets).mockResolvedValue([]);
    const listed = await session().capabilities.invoke('presets.list', { kind: 'module', moduleId: 'ps.filters' }, orchidea);
    expect(listed).toEqual({ presets: ['core/wide: Wide'], next: null });
    expect(listOrbiterPresets).toHaveBeenCalledWith({ kind: 'module', moduleId: 'ps.filters' });
  });
});

describe('presets for the assistant', () => {
  /** A Filters preset at `value` resonance, made the way the dialog saves one. */
  const filtersPreset = (name: string, value: number) => {
    const s = session();
    s.capabilities.invokeSync('rack.setModuleParam', { ...FILTERS, key: 'resonance', value }, { source: 'ui' });
    return currentPreset(name, rackNow(s), { kind: 'module', ...FILTERS });
  };
  const entry = (id: string, document: ReturnType<typeof filtersPreset>) => ({ id, name: document.name, document, stored: document, createdAt: '', updatedAt: '' });

  it("loads the user's own preset into a slot, one undo step", async () => {
    vi.mocked(listOrbiterPresets).mockResolvedValue([entry('p1', filtersPreset('Bright', 0.7))]);
    const s = session();
    await expect(studioAssistantRegistry(s.capabilities).invoke('preset.apply', { kind: 'module', ...FILTERS, id: 'p1' }, orchidea)).resolves.toEqual({ loaded: 'Bright' });
    expect(resonance(s)).toBe(0.7);
    s.undo();
    expect(resonance(s)).toBe(0);
  });

  it("loads a library's preset and remembers where it came from", async () => {
    vi.mocked(officialPresets).mockResolvedValue([{ library: { id: 'core', name: 'Core', version: 1 }, presets: [{ id: 'wide', name: 'Wide', description: '', tags: [], kind: 'module', moduleId: 'ps.filters', moduleVersion: null, bodyKind: null }] }]);
    vi.mocked(officialPreset).mockResolvedValue(filtersPreset('Wide', 0.5));
    const s = session();
    await s.capabilities.invoke('preset.apply', { kind: 'module', ...FILTERS, library: 'core', id: 'wide' }, orchidea);
    const slot = rackOf(rackNow(s), 'moon', 'I').find((item) => item.slotId === FILTERS.slotId)!;
    expect(slot.params.resonance).toBe(0.5);
    expect(slot.preset).toMatchObject({ library: 'core', id: 'wide' });
    await expect(s.capabilities.invoke('preset.apply', { kind: 'module', ...FILTERS, library: 'core', id: 'gone' }, orchidea)).rejects.toThrow('presetNotFound');
  });

  it('never loads one module\'s preset into another that took its slot meanwhile', async () => {
    const s = session();
    vi.mocked(listOrbiterPresets).mockImplementation(async () => {
      s.capabilities.invokeSync('rack.replaceModule', { ...FILTERS, moduleId: 'ps.reverb' }, { source: 'ui' });
      return [entry('p1', filtersPreset('Bright', 0.7))];
    });
    await expect(s.capabilities.invoke('preset.apply', { kind: 'module', ...FILTERS, id: 'p1' }, orchidea)).rejects.toThrow('slotChanged');
    expect(rackOf(rackNow(s), 'moon', 'I').find((slot) => slot.slotId === FILTERS.slotId)!.moduleId).toBe('ps.reverb');
  });

  it('refuses a place that is not there before anything is fetched', async () => {
    const s = session();
    await expect(s.capabilities.invoke('preset.apply', { kind: 'module', body: 'moon', dimension: 'I', slotId: 'moon.I.sound.9', id: 'p1' }, orchidea)).rejects.toMatchObject({ reason: 'noSlot' });
    await expect(s.capabilities.invoke('preset.save', { kind: 'body', name: 'Moon' }, orchidea)).rejects.toMatchObject({ reason: 'incompleteTarget' });
    expect(listOrbiterPresets).not.toHaveBeenCalled();
  });

  it('makes two presets and leaves the Orbiter as it was: set, save, set, save, set back', async () => {
    vi.mocked(createOrbiterPreset).mockImplementation(async (document) => ({ id: document.name, name: document.name, document, stored: document, createdAt: '', updatedAt: '' }));
    const s = session();
    const assistant = studioAssistantRegistry(s.capabilities);
    for (const [name, value] of [['Soft', 0.2], ['Sharp', 0.9]] as const) {
      await assistant.invoke('rack.setModuleParam', { ...FILTERS, key: 'resonance', value }, orchidea);
      await expect(assistant.invoke('preset.save', { kind: 'module', ...FILTERS, name }, orchidea)).resolves.toEqual({ id: name, name });
    }
    await assistant.invoke('rack.setModuleParam', { ...FILTERS, key: 'resonance', value: 0 }, orchidea);
    const saved = vi.mocked(createOrbiterPreset).mock.calls.map(([document]) => document);
    expect(saved.map((document) => [document.name, document.kind === 'module' && document.module.params.resonance])).toEqual([['Soft', 0.2], ['Sharp', 0.9]]);
    expect(resonance(s)).toBe(0);
  });

  it('saves without an undo step of its own: the Orbiter does not change', async () => {
    vi.mocked(createOrbiterPreset).mockImplementation(async (document) => ({ id: 'x', name: document.name, document, stored: document, createdAt: '', updatedAt: '' }));
    const s = session();
    const before = JSON.stringify(s.getDoc());
    await s.capabilities.invoke('preset.save', { kind: 'rack', name: 'Whole' }, orchidea);
    expect(JSON.stringify(s.getDoc())).toBe(before);
    expect(s.view.getSnapshot().undoRedo.canUndo).toBe(false);
  });
});
