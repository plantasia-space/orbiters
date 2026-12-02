/**
 * Retired models: a deprecated model leaves the menu but still plays where named; a deleted one (its
 * file answers 404) gives way to a replacement (the same model in another library, else the kind's
 * default), with a notice; the menu's sections come from the index's categories.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';

vi.mock('../../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));
vi.mock('../../../src/offline/downloadedFile', () => ({ readDownloadedFile: async () => undefined }));

import {
  fetchModelFile, knownCategories, loadModelLibraries, modelGone, pickableModels, type ModelEntry,
} from '../../../src/audio/models/modelLibrary';
import { modelOf, replacedNotice, resolveModel } from '../../../src/audio/modules/midi-effects/latentGenerator/v1/loop';
import { menuSections } from '../../../src/ui/react/regions/LatentModelMenu';

const model = (library: string, id: string, kind: ModelEntry['kind'], extra: Partial<ModelEntry> = {}): ModelEntry => ({
  id, ref: `model:builtin/${library}/${id}`, name: id, tags: [], kind, style: '', version: '1.0.0', latentDims: 3, steps: 32, stepsPerBar: 16,
  bars: 2, inputs: {}, outputs: {}, decoding: {}, sources: [], file: { hash: `${library}-${id}`, bytes: 1 }, credits: null, ...extra,
});
const LIBRARIES = {
  'ps-rhythm': [model('ps-rhythm', 'drummers-nebula', 'drums'), model('ps-rhythm', 'old-groove', 'drums', { deprecated: true })],
  'ps-harmony-melody': [model('ps-harmony-melody', 'fugue-star', 'melody', { category: 'tunes' })],
  'ps-ensembles': [model('ps-ensembles', 'four-moons', 'drums', { category: 'tunes' }), model('ps-ensembles', 'blue-ring', 'voices')],
} as Record<string, ModelEntry[]>;

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (path === '/v1/models/libraries') {
      return json({ v: 1, libraries: Object.keys(LIBRARIES).map((id) => ({ owner: 'builtin', id, name: id, version: 1 })), categories: [{ id: 'tunes', name: 'Tunes', order: 0 }] });
    }
    const lib = /^\/v1\/models\/libraries\/builtin\/(.+)$/.exec(path)?.[1];
    if (lib) return json({ v: 1, owner: 'builtin', id: lib, name: lib, version: 1, models: LIBRARIES[lib] });
    if (path === '/v1/models/files/proxy-404') return new Response('<html>Not Found</html>', { status: 404 });
    if (path.startsWith('/v1/models/files/')) return json({ message: 'no such model file' }, 404);
    return json({}, 500);
  }));
  await loadModelLibraries();
});

const drums = (model: string) => ({ kind: 'drums', model });

describe('retired models', () => {
  it('a deprecated model is not offered, but still plays where named', () => {
    expect(pickableModels().map((m) => m.id)).not.toContain('old-groove');
    expect(resolveModel(drums('model:builtin/ps-rhythm/old-groove'))).toMatchObject({ entry: { id: 'old-groove' }, replaced: null });
  });

  it('a deleted model plays the same id in another library, else the kind\'s default, with a notice', () => {
    expect(resolveModel(drums('model:builtin/ps-rhythm/four-moons')).entry?.ref).toBe('model:builtin/ps-ensembles/four-moons');
    const elsewhere = resolveModel(drums('model:builtin/gone-library/no-such'));
    expect(elsewhere).toEqual({ entry: expect.objectContaining({ ref: 'model:builtin/ps-rhythm/drummers-nebula' }), replaced: 'model:builtin/gone-library/no-such' });
    expect(replacedNotice(drums('model:builtin/gone-library/no-such'))).toBe('gone-library/no-such was removed: drummers-nebula plays in its place');
    // A kind change or an empty slot is no replacement.
    expect(replacedNotice({ kind: 'melody', model: 'model:builtin/ps-rhythm/drummers-nebula' })).toBeNull();
    expect(modelOf({ kind: 'melody', model: '' })?.id).toBe('fugue-star');
  });

  it('a file the API no longer has is gone: the slot moves on to a replacement', async () => {
    await expect(fetchModelFile('ps-rhythm-drummers-nebula')).rejects.toThrow(/deleted/);
    expect(modelGone('ps-rhythm-drummers-nebula')).toBe(true);
    expect(pickableModels().map((m) => m.id)).not.toContain('drummers-nebula');
    await expect(fetchModelFile('proxy-404')).rejects.toThrow('404');
    expect(modelGone('proxy-404')).toBe(false);
    const { entry, replaced } = resolveModel(drums('model:builtin/ps-rhythm/drummers-nebula'));
    expect(entry?.ref).toBe('model:builtin/ps-ensembles/four-moons');
    expect(replaced).toBe('model:builtin/ps-rhythm/drummers-nebula');
  });

  it('the same model in another library replaces it even when it is of another kind', () => {
    const r = resolveModel({ kind: 'melody', model: 'model:builtin/gone-library/blue-ring' });
    expect(r.entry?.ref).toBe('model:builtin/ps-ensembles/blue-ring');
    expect(r.replaced).toBe('model:builtin/gone-library/blue-ring');
  });

  it('a kind change is no replacement, even when the old model\'s file is gone', () => {
    // drummers-nebula's file is gone (the test above); the slot now makes melody.
    expect(replacedNotice({ kind: 'melody', model: 'model:builtin/ps-rhythm/drummers-nebula' })).toBeNull();
    // A pinned version not loaded, whose model is now of another kind.
    expect(replacedNotice({ kind: 'melody', model: 'model:builtin/ps-ensembles/four-moons@3' })).toBeNull();
  });

  it('the menu: categories first, in order, then each kind\'s word for the rest', () => {
    const sections = menuSections(pickableModels(), knownCategories());
    expect(sections.map((s) => [s.label, s.models.map((m) => m.id)])).toEqual([
      ['Tunes', ['fugue-star', 'four-moons']],
      ['Voices', ['blue-ring']],
    ]);
  });
});
