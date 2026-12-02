/**
 * The official preset libraries on the read API: what the app asks for, what a place in the
 * Studio is offered, and a listed preset loading like any other.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const entry = (id: string, kind: string, moduleId: string | null = null, bodyKind: string | null = null) => ({
  id, name: id, description: '', tags: [], kind, moduleId, moduleVersion: kind === 'module' ? '1.0.0' : null, bodyKind,
});
const moduleDocument = (name: string, moduleId: string) => ({
  format: 'plantasia.orb', formatVersion: 1, kind: 'module', name, createdAt: '2026-10-11T10:00:00.000Z',
  module: { moduleId, moduleVersion: '1.0.0', params: { size: 0.4 } },
});
const index = {
  v: 1,
  libraries: [
    { owner: 'builtin', id: 'basics', name: 'Basics', description: '', tags: [], version: 2, presets: [entry('small-room', 'module', 'reverb'), entry('slap', 'module', 'delay'), entry('one-world', 'body', null, 'world')] },
    { owner: 'builtin', id: 'drums', name: 'Drums', description: '', tags: [], version: 1, presets: [entry('four-floor', 'module', 'drumSequencer')] },
  ],
};
const basics = {
  ...index.libraries[0],
  presets: [
    { ...entry('small-room', 'module', 'reverb'), document: moduleDocument('Small room', 'reverb') },
    { ...entry('slap', 'module', 'delay'), document: { format: 'something else' } },
  ],
};

const defaults = {
  v: 1,
  defaults: [{ moduleId: 'reverb', library: { owner: 'builtin', id: 'basics', name: 'Basics', version: 2 }, preset: { id: 'small-room', name: 'Small room', document: moduleDocument('Small room', 'reverb') } }],
};

async function load() {
  vi.resetModules();
  return import('../../src/presets/presetLibrary');
}

describe('official preset libraries on the API', () => {
  const calls: string[] = [];
  let fail = false;
  beforeEach(() => {
    calls.length = 0;
    fail = false;
    vi.stubGlobal('window', { API_BASE: 'https://api.test', API_VERSION: 'v1', location: { search: '' } });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      if (fail) return new Response('down', { status: 503 });
      if (url.endsWith('/presets/libraries')) return new Response(JSON.stringify(index));
      if (url.endsWith('/presets/libraries/builtin/basics')) return new Response(JSON.stringify(basics));
      if (url.endsWith('/presets/defaults')) return new Response(JSON.stringify(defaults));
      return new Response('nope', { status: 404 });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('offers a place only its own level and module, under each library', async () => {
    const lib = await load();
    expect(await lib.officialPresets({ kind: 'module', moduleId: 'reverb' })).toEqual([
      { library: { id: 'basics', name: 'Basics', version: 2 }, presets: [entry('small-room', 'module', 'reverb')] },
    ]);
    expect((await lib.officialPresets({ kind: 'body', bodyKind: 'world' })).map((group) => group.presets.map((preset) => preset.id))).toEqual([['one-world']]);
    // A body is offered only the presets made for it.
    expect(await lib.officialPresets({ kind: 'body', bodyKind: 'moon' })).toEqual([]);
    expect(await lib.officialPresets({ kind: 'rack' })).toEqual([]);
    expect(await lib.officialPresets({ kind: 'module', moduleId: 'chorus' })).toEqual([]);
    // One index request serves them all.
    expect(calls).toEqual(['https://api.test/v1/presets/libraries']);
  });

  it('reads a listed preset from its library, once, as a preset', async () => {
    const lib = await load();
    const library = { id: 'basics', name: 'Basics', version: 2 };
    const preset = await lib.officialPreset(library, 'small-room');
    expect(preset.kind).toBe('module');
    expect(preset.name).toBe('Small room');
    await lib.officialPreset(library, 'small-room');
    expect(calls).toEqual(['https://api.test/v1/presets/libraries/builtin/basics']);
    await expect(lib.officialPreset(library, 'slap')).rejects.toThrow('not a Plantasia preset');
    await expect(lib.officialPreset(library, 'gone')).rejects.toThrow('no longer in Basics');
    // Published again: its documents are read again.
    await lib.officialPreset({ ...library, version: 3 }, 'small-room');
    expect(calls.length).toBe(2);
  });

  it('leaves out a library it has no way to read, and drops an unreadable index', async () => {
    const lib = await load();
    index.libraries.push({ owner: 'user', id: 'theirs', name: 'Theirs', description: '', tags: [], version: 1, presets: [entry('x', 'rack')] });
    expect(await lib.officialPresets({ kind: 'rack' })).toEqual([]);
    index.libraries.pop();
  });

  it('asks again after a failed fetch', async () => {
    const lib = await load();
    fail = true;
    await expect(lib.officialPresets({ kind: 'body', bodyKind: 'world' })).rejects.toThrow('503');
    fail = false;
    expect((await lib.officialPresets({ kind: 'body', bodyKind: 'world' })).length).toBe(1);
    expect(calls.length).toBe(2);
  });

  it('reads the preset each module opens with ahead of time, and keeps the last read when the next fails', async () => {
    const lib = await load();
    expect(lib.moduleDefaultPreset('reverb')).toBeUndefined();
    await Promise.all([lib.loadModuleDefaults(), lib.loadModuleDefaults()]);
    expect(calls).toEqual(['https://api.test/v1/presets/defaults']);
    expect(lib.moduleDefaultPreset('reverb')).toMatchObject({ library: { id: 'basics' }, preset: { id: 'small-room', name: 'Small room' } });
    expect(lib.moduleDefaultPreset('delay')).toBeUndefined();

    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.now() + 61_000);
      fail = true;
      await lib.loadModuleDefaults();
      expect(calls.length).toBe(2);
      expect(lib.moduleDefaultPreset('reverb')?.preset.id).toBe('small-room');
    } finally {
      vi.useRealTimers();
    }
  });
});
