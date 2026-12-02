// A released Orbiter plays from more than its release record: its notes chains play compiled files
// the server stored at release, and its Samplers play the samples the release pinned. A download that
// kept only the record left those Orbiters silent with no connection. These cover what a download now
// keeps for every Orbiter it stores. (That the Sampler reads them back is in the sample library's tests.)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HEAD_RUNTIME_VERSION } from '../../src/audio/modules/engines/faust/headRuntime';

const fetchTrackRelease = vi.fn();
const fetchOrbiterRelease = vi.fn();
const fetchEntangledWorldRelease = vi.fn();

const api = vi.hoisted(() => ({ base: 'https://api.test/v1' as string | null }));
vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => api.base }));
const herbarium = vi.hoisted(() => ({ base: '' }));
vi.mock('../../src/utils/cdnAssets', () => ({ getHerbariumBase: () => herbarium.base }));
vi.mock('../../src/api/dataManager/loaders', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchTrackRelease: (...a: unknown[]) => fetchTrackRelease(...a),
  fetchOrbiterRelease: (...a: unknown[]) => fetchOrbiterRelease(...a),
  fetchEntangledWorldRelease: (...a: unknown[]) => fetchEntangledWorldRelease(...a),
}));
vi.mock('../../src/config/defaultPair', () => ({
  resolveDefaultPair: async () => ({
    orbiterId: 'fallback-orb', orbiterVersion: null, orbiterRelease: { version: 2, metadata: {} },
    worldId: 'fallback-world', worldVersion: null, worldRelease: { version: 3 },
  }),
}));
vi.mock('entangled-worlds-orbiters-shared/config', () => ({
  resolvePublicUrl: (key: string) => `https://herbarium.test${key}`,
}));

const {
  buildCollectionManifest,
  manifestAssets,
  manifestContentsBehind,
  MANIFEST_CONTENTS,
  orbiterReleasePlaysFromFiles,
  storedOrbiterReleases,
} = await import('../../src/offline/collectionManifest');

const zone = (sample: string) => ({ sample, lokey: 0, hikey: 127, root: 60, lovel: 0, hivel: 127, frames: 1000 });

/** A release as the server writes it: two heads sharing an instrument, and one pinned instrument. */
function releasedOrbiter(runtime = HEAD_RUNTIME_VERSION) {
  return {
    version: 5,
    metadata: {
      orbiterId: 'orb-7',
      programs: {
        runtime,
        sources: 'abc123',
        heads: {
          I: { notes: 'arp-1', instrument: 'fm-1' },
          II: { notes: null, instrument: 'fm-1' },
        },
      },
      samples: {
        'builtin:vcsl/marimba': {
          library: 'vcsl',
          version: 3,
          instrument: { id: 'marimba', channels: 1, zones: [zone('h1'), zone('h2'), zone('h1')] },
        },
      },
    },
  };
}

const orbiterItem = { voiceId: 'v-orb', itemId: 'i1', entityType: 'orbiter', orbiterId: 'orb-7', title: 'A synth' };

describe('what a download keeps for a released Orbiter', () => {
  beforeEach(() => {
    fetchOrbiterRelease.mockReset();
    fetchOrbiterRelease.mockResolvedValue({ release: releasedOrbiter() });
  });

  it('keeps every compiled file its heads play, each once, at the address play mode asks', async () => {
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem] });
    const programs = manifestAssets(manifest).filter((item: { kind: string }) => item.kind === 'program');

    expect(programs.map((item: { identity: string }) => item.identity).sort()).toEqual(['program:abc123:arp-1', 'program:abc123:fm-1']);
    expect(programs.map((item: { url: string }) => item.url)).toContain('https://api.test/v1/orbiter-programs/abc123/fm-1');
    // Required: an Orbiter without them is silent, so the download is not complete without them.
    expect(programs.every((item: { optional?: boolean }) => !item.optional)).toBe(true);
  });

  // A program is a public file that never changes: read from herbarium, where it is stored, not
  // through the API. The API's route stays the address only where no herbarium base is set.
  it('reads compiled files from herbarium when a herbarium base is set', async () => {
    herbarium.base = 'https://herbarium.test';
    try {
      const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem] });
      const urls = manifestAssets(manifest)
        .filter((item: { kind: string }) => item.kind === 'program')
        .map((item: { url: string }) => item.url)
        .sort();
      expect(urls).toEqual([
        'https://herbarium.test/orbiter-programs/abc123/arp-1.json',
        'https://herbarium.test/orbiter-programs/abc123/fm-1.json',
      ]);
    } finally {
      herbarium.base = '';
    }
  });

  it('keeps every sample its pinned instruments play, each once, through the signed address', async () => {
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem] });
    const samples = manifestAssets(manifest).filter((item: { kind: string }) => item.kind === 'sample');

    expect(samples.map((item: { identity: string }) => item.identity).sort()).toEqual(['sample:h1', 'sample:h2']);
    expect(samples[0].url).toMatch(/^https:\/\/api\.test\/v1\/samples\/files\/h[12]$/);
    expect(samples.every((item: { signed?: boolean; optional?: boolean }) => item.signed && !item.optional)).toBe(true);
  });

  // Built for another runtime, the page would not play them: storing them would only cost room.
  it('keeps no compiled files this app cannot play', async () => {
    fetchOrbiterRelease.mockResolvedValue({ release: releasedOrbiter(HEAD_RUNTIME_VERSION + 1) });
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem] });

    expect(manifestAssets(manifest).some((item: { kind: string }) => item.kind === 'program')).toBe(false);
  });

  it("keeps a track's Orbiter files too", async () => {
    fetchTrackRelease.mockResolvedValue({
      trackId: 't1',
      release: { version: 3, assets: { hasCompressed: true }, metadata: {} },
      hydration: {
        orbiterId: 'orb-7',
        orbiterRelease: releasedOrbiter(),
        worldId: 'world-1',
        worldRelease: { version: 4, metadata: {} },
      },
    });
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [{ voiceId: 'v1', trackId: 't1' }] });
    const kinds = manifest.entries[0].assets.map((item: { kind: string }) => item.kind);

    expect(kinds).toEqual(expect.arrayContaining(['program', 'sample']));
  });

  it('marks what it holds, so a download from before reads as behind', async () => {
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem] });

    expect(manifest.contents).toBe(MANIFEST_CONTENTS);
    expect(manifestContentsBehind(manifest)).toBe(false);
    expect(manifestContentsBehind({ ...manifest, contents: undefined })).toBe(true);
  });

  // The size check before a download charges these by an estimate from the release.
  it('gives each file an estimate of its size', async () => {
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem] });
    const sample = manifestAssets(manifest).find((item: { identity: string }) => item.identity === 'sample:h1');

    expect(sample.estimatedBytes).toBe(1000 * 1 * 2 + 8 * 1024);
    expect(sample.hash).toBe('h1');
  });

  // An address with no API behind it would fetch the app's own page and store it as a program.
  it('keeps nothing it has no address for', async () => {
    api.base = null;
    try {
      const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem] });
      const kinds = manifestAssets(manifest).map((item: { kind: string }) => item.kind);
      expect(kinds).not.toContain('program');
      expect(kinds).not.toContain('sample');
    } finally {
      api.base = 'https://api.test/v1';
    }
  });

  it('tells which stored releases play from files, for a download made before it kept them', () => {
    const release = releasedOrbiter();
    expect(storedOrbiterReleases({ release })).toEqual([release]);
    expect(storedOrbiterReleases({ trackId: 't1', release: {}, hydration: { orbiterRelease: release } })).toEqual([release]);
    expect(orbiterReleasePlaysFromFiles(release)).toBe(true);
    expect(orbiterReleasePlaysFromFiles({ version: 1, metadata: { orbiterSession: { bodies: [] } } })).toBe(false);
    // An instrument the release never pinned plays from the network: it counts.
    expect(orbiterReleasePlaysFromFiles({ version: 1, metadata: { orbiterSession: { slot: 'builtin:vcsl/piano' } } })).toBe(true);
  });
});

describe('an instrument the release never pinned', () => {
  const library = {
    v: 1, owner: 'builtin', id: 'vcsl', name: 'VCSL', version: 4,
    instruments: [{ id: 'piano', name: 'Piano', channels: 2, zones: [zone('p1'), zone('p2')] }],
  };
  const unpinned = {
    version: 6,
    metadata: { orbiterId: 'orb-7', orbiterSession: { bodies: [{ slots: [{ assets: { instrument: 'builtin:vcsl/piano' } }] }] } },
  };

  beforeEach(() => {
    fetchOrbiterRelease.mockReset();
    fetchOrbiterRelease.mockResolvedValue({ release: unpinned });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  // Offline there is no live library: the download pins what is live now, as the release would have.
  it('is pinned into the stored release, and its samples kept', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      asked.push(url);
      return new Response(JSON.stringify(library));
    }));
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem] });
    const stored = manifest.releaseRecords.find((record) => record.key === 'orbiter:orb-7:version:6');

    expect(asked).toEqual(['https://api.test/v1/samples/libraries/builtin/vcsl']);
    expect(stored?.payload.release?.metadata?.samples?.['builtin:vcsl/piano']).toMatchObject({ library: 'vcsl', version: 4 });
    expect(manifestAssets(manifest).filter((item: { kind: string }) => item.kind === 'sample').map((item: { identity: string }) => item.identity).sort())
      .toEqual(['sample:p1', 'sample:p2']);
  });

  // A library that will not read costs that instrument, not the item: everything else is kept, and
  // the item is marked unresolved so the download does not read as ready and Resume tries again.
  it('keeps the item, unresolved, when its library cannot be read', async () => {
    fetchOrbiterRelease.mockResolvedValue({
      release: { ...unpinned, metadata: { ...unpinned.metadata, orbiterSession: { slot: 'builtin:down/piano' } } },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem] });

    expect(manifest.entries).toHaveLength(1);
    expect(manifest.entries[0].unresolvedDependencies).toEqual([{ kind: 'instrument', id: 'builtin:down/piano' }]);
    expect(manifest.releaseKeys).toContain('orbiter:orb-7:version:6');
  });

  // A track is its audio first: an instrument of its Orbiter that cannot be pinned never costs it.
  it("keeps a track's audio when its Orbiter's library cannot be read", async () => {
    fetchTrackRelease.mockResolvedValue({
      trackId: 't2',
      release: { version: 3, assets: { hasCompressed: true }, metadata: {} },
      hydration: {
        orbiterId: 'orb-8',
        orbiterRelease: { version: 2, metadata: { orbiterSession: { slot: 'builtin:gone/harp' } } },
        // Never played by the track: its instruments are not the download's business.
        orbiterFallbackRelease: { version: 1, metadata: { orbiterSession: { slot: 'builtin:gone/organ' } } },
        worldId: 'world-1',
        worldRelease: { version: 4, metadata: {} },
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [{ voiceId: 'v2', trackId: 't2' }] });

    expect(manifest.entries).toHaveLength(1);
    expect(manifest.entries[0].audio).toHaveLength(1);
    expect(manifest.entries[0].unresolvedDependencies).toEqual([{ kind: 'instrument', id: 'builtin:gone/harp' }]);
  });
});
