// The sky, as part of a download: one small real-sky file per world (its host star's night sky)
// and Earth's, the sky a world without a planet shows. Nothing of the old painted skybox.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredManifest } from '../../src/offline/offlineLibraryStore';

const resolveDefaultPair = vi.fn();
let fallbackPlanet: string | null = 'pl-9';

vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));
vi.mock('../../src/api/dataManager/loaders', () => ({
  fetchTrackRelease: vi.fn(async () => null),
  fetchOrbiterRelease: vi.fn(async (id) => ({ release: { version: 4, metadata: { orbiterId: id } } })),
  fetchEntangledWorldRelease: vi.fn(async (id) => ({
    release: {
      version: 7,
      metadata: {
        worldId: id,
        worldTexture: { url: 'https://herbarium.test/w9/surface.ktx2' },
        step_one: { astronomical_body: fallbackPlanet ? { exoplanetId: fallbackPlanet } : {} },
      },
    },
  })),
}));
vi.mock('../../src/config/defaultPair.ts', () => ({
  resolveDefaultPair: (...args: unknown[]) => resolveDefaultPair(...args),
}));
vi.mock('entangled-worlds-orbiters-shared/config', () => ({
  resolvePublicUrl: (key: string) => `https://herbarium.test${key.startsWith('/') ? '' : '/'}${key}`,
}));
const { buildCollectionManifest, manifestAssets } = await import(
  '../../src/offline/collectionManifest'
);

/** A collection with no downloadable tracks: the fallback world and Earth's sky are all it holds. */
const emptyCollection = { collectionId: 'c1', name: 'A collection', roster: [] };

function skyAssetsOf(manifest: StoredManifest) {
  return manifestAssets(manifest).filter((a) => a.kind === 'sky');
}

beforeEach(() => {
  fallbackPlanet = 'pl-9';
  resolveDefaultPair.mockReset().mockResolvedValue({
    orbiterId: 'orb-9', orbiterVersion: null, orbiterRelease: null,
    worldId: 'world-9', worldVersion: null, worldRelease: null,
  });
});

// Every account has a default orbiter and world, and they are the whole answer for a file imported
// from this machine. A download that does not keep them leaves a local file drawing a plain sphere
// offline, because the chain that finds them ends at in-app constants that are then REQUESTED by id.
describe('the fallback pair a download keeps', () => {
  it('records a retryable dependency when the default pair cannot be resolved', async () => {
    resolveDefaultPair.mockRejectedValueOnce(new Error('settings unavailable'));

    const manifest = await buildCollectionManifest(emptyCollection);

    expect(manifest.defaultPair).toBeNull();
    expect(manifest.defaultPairUnresolved).toBe(true);
  });

  it('records the pair and the versions its releases were stored at', async () => {
    const manifest = await buildCollectionManifest(emptyCollection);

    expect(manifest.defaultPair).toEqual({
      orbiterId: 'orb-9', orbiterVersion: 4, worldId: 'world-9', worldVersion: 7,
      resolvedAt: expect.any(Number),
    });
  });

  it('stores both releases, so nothing has to be fetched with no connection', async () => {
    const manifest = await buildCollectionManifest(emptyCollection);

    expect(manifest.releaseKeys).toContain('orbiter:orb-9:version:4');
    expect(manifest.releaseKeys).toContain('world:world-9:version:7');
    expect(manifest.releaseRecords.map((r) => r.key)).toContain('world:world-9:version:7');
  });

  it('stores the fallback world\u2019s own textures', async () => {
    const manifest = await buildCollectionManifest(emptyCollection);
    const textures = manifestAssets(manifest).filter((a) => a.kind === 'texture');

    expect(textures.map((a) => a.url)).toContain('https://herbarium.test/w9/surface.ktx2');
    // Required for download completeness. Runtime still degrades visually if storage is reclaimed
    // or the compressed file cannot be decoded later, but READY must mean these bytes landed.
    expect(textures.every((a) => a.optional !== true)).toBe(true);
  });
});

describe('the sky a download keeps', () => {
  it('stores Earth\u2019s sky, the one a world without a planet shows', async () => {
    const sky = skyAssetsOf(await buildCollectionManifest(emptyCollection));

    expect(sky.map((a) => a.url)).toContain('https://api.test/v1/sky/earth');
  });

  it('stores a world\u2019s own sky: its host star\u2019s, by its planet', async () => {
    const sky = skyAssetsOf(await buildCollectionManifest(emptyCollection));
    const own = sky.find((a) => a.url === 'https://api.test/v1/sky/worlds/pl-9');

    expect(own?.identity).toBe('sky:https://api.test/v1/sky/worlds/pl-9');
  });

  it('stores only Earth\u2019s for a world with no planet', async () => {
    fallbackPlanet = null;
    const sky = skyAssetsOf(await buildCollectionManifest(emptyCollection));

    expect(sky.map((a) => a.url)).toEqual(['https://api.test/v1/sky/earth']);
  });

  // A host whose file is not made yet must not turn every download holding its world partial.
  it('marks every sky file optional', async () => {
    const sky = skyAssetsOf(await buildCollectionManifest(emptyCollection));

    expect(sky).toHaveLength(2);
    expect(sky.every((a) => a.optional === true)).toBe(true);
  });

  it('stores nothing of the painted skybox or the catalogue that named it', async () => {
    const kinds = manifestAssets(await buildCollectionManifest(emptyCollection)).map((a) => a.kind);

    expect(kinds).not.toContain('skybox');
    expect(kinds).not.toContain('catalogue');
  });

  it('keeps one copy of a sky two collections both want', async () => {
    const first = await buildCollectionManifest(emptyCollection);
    const second = await buildCollectionManifest({ ...emptyCollection, collectionId: 'c2' });

    const keys = new Set([...skyAssetsOf(first), ...skyAssetsOf(second)].map((a) => a.key));
    expect(keys.size).toBe(2);
  });
});
