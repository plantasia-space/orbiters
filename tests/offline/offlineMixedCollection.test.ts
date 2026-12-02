// A collection is not only tracks. An orbiter on a stage is an instrument you play — no audio file
// anywhere — and a world is a place to play it in. A download filtered the roster down to items with a
// `trackId`, so a mixed collection came back offline with its tracks and empty stages where everything
// else had been. These cover both halves: what a download stores, and what the boot does with it.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchTrackRelease = vi.fn();
const fetchOrbiterRelease = vi.fn();
const fetchEntangledWorldRelease = vi.fn();

vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));
// Partial: `normalizeTrackRelease` reaches back into this same module for `resolveStorageAssetURL`,
// and a wholesale mock takes that with it.
vi.mock('../../src/api/dataManager/loaders', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchTrackRelease: (...a: unknown[]) => fetchTrackRelease(...a),
  fetchOrbiterRelease: (...a: unknown[]) => fetchOrbiterRelease(...a),
  fetchEntangledWorldRelease: (...a: unknown[]) => fetchEntangledWorldRelease(...a),
}));
vi.mock('../../src/config/defaultPair.ts', () => ({
  resolveDefaultPair: async () => ({
    orbiterId: 'fallback-orb', orbiterVersion: null, orbiterRelease: { version: 2 },
    worldId: 'fallback-world', worldVersion: null, worldRelease: { version: 3 },
  }),
}));
vi.mock('entangled-worlds-orbiters-shared/config', () => ({
  resolvePublicUrl: (key: string) => `https://herbarium.test${key}`,
}));

const { buildCollectionManifest, manifestAssets } = await import(
  '../../src/offline/collectionManifest'
);

function orbiterItem() {
  return {
    voiceId: 'v-orb', itemId: 'i1', entityType: 'orbiter', orbiterId: 'orb-7', title: 'A synth',
    image: 'https://herbarium.test/o7/card.jpg',
  };
}
function worldItem() {
  return {
    voiceId: 'v-world', itemId: 'i2', entityType: 'world', entangledWorldId: 'world-7', title: 'A place',
    image: 'https://herbarium.test/w7/card.jpg',
  };
}

describe('what a download keeps for an item that is not a track', () => {
  beforeEach(() => {
    fetchOrbiterRelease.mockReset();
    fetchEntangledWorldRelease.mockReset();
    fetchOrbiterRelease.mockResolvedValue({ release: { version: 5, metadata: { orbiterId: 'orb-7' } } });
    fetchEntangledWorldRelease.mockResolvedValue({
      release: {
        version: 9,
        metadata: { worldId: 'world-7', worldTexture: { url: 'https://herbarium.test/w7/surface.ktx2' } },
      },
    });
  });

  it('keeps an orbiter that stands on its own', async () => {
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem()] });
    const [entry] = manifest.entries;

    expect(entry.entityType).toBe('orbiter');
    expect(entry.orbiterId).toBe('orb-7');
    expect(entry.orbiterVersion).toBe(5);
    expect(manifest.releaseKeys).toContain('orbiter:orb-7:version:5');
  });

  // Nothing to fetch, and an entry claiming audio it has no key for would be judged unplayable forever.
  it('gives an orbiter no audio rather than audio it cannot have', async () => {
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem()] });

    expect(manifest.entries[0].audio).toEqual([]);
    expect(manifest.entries[0].trackId).toBeNull();
  });

  // An instrument needs somewhere to be played; the account's fallback is stored for the download anyway.
  it('lends an orbiter the fallback world to stand in', async () => {
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem()] });

    expect(manifest.entries[0].entangledWorldId).toBe('fallback-world');
  });

  it('keeps a world, its release and the textures it points at', async () => {
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [worldItem()] });
    const [entry] = manifest.entries;

    expect(entry.entityType).toBe('world');
    expect(entry.entangledWorldVersion).toBe(9);
    expect(manifest.releaseKeys).toContain('world:world-7:version:9');
    expect(manifestAssets(manifest).map((a) => a.url)).toContain('https://herbarium.test/w7/surface.ktx2');
  });

  it('keeps standalone entity card images as versioned cover assets', async () => {
    const manifest = await buildCollectionManifest({
      collectionId: 'c1',
      roster: [orbiterItem(), worldItem()],
    });
    const [orbiter, world] = manifest.entries;

    expect(orbiter.cover).toBe('cover:orbiter:orb-7:version:5');
    expect(world.cover).toBe('cover:world:world-7:version:9');
    expect(manifestAssets(manifest).map((item) => item.url)).toEqual(
      expect.arrayContaining([
        'https://herbarium.test/o7/card.jpg',
        'https://herbarium.test/w7/card.jpg',
      ]),
    );
  });

  it('does not attach an orbiter id to a world row', async () => {
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [worldItem()] });

    expect(manifest.entries[0].orbiterId).toBeNull();
  });

  it('keeps tracks and entities side by side in one collection', async () => {
    // Shaped as the real hydration is — `normalizeTrackRelease` runs for real here.
    fetchTrackRelease.mockResolvedValue({
      trackId: 't1',
      release: {
        version: 3,
        assets: { hasCompressed: true, waveformURL: 'https://herbarium.test/t1/wave.json' },
        images: { 'square-cover': { mid: 'https://herbarium.test/t1/cover.jpg' } },
        metadata: {},
      },
      hydration: {
        orbiterId: 'orb-1',
        orbiterRelease: { version: 9, metadata: {} },
        worldId: 'world-1',
        worldRelease: { version: 4, metadata: {} },
      },
    });
    const manifest = await buildCollectionManifest({
      collectionId: 'c1',
      roster: [{ voiceId: 'v-t', trackId: 't1', entityType: 'track' }, orbiterItem(), worldItem()],
    });

    expect(manifest.entries).toHaveLength(3);
    expect(manifest.entries.map((e) => e.entityType)).toEqual(['track', 'orbiter', 'world']);
  });

  // An entity with no published release can never be downloaded, so it is PERMANENT. Filed as a
  // retryable failure instead, a collection holding one would read `partial` forever and every resume
  // would fail it again.
  it('permanently skips an item that has no published release', async () => {
    fetchOrbiterRelease.mockResolvedValue({ error: new Error('orbiter-not-found'), isNotFound: true });
    const manifest = await buildCollectionManifest({
      collectionId: 'c1',
      roster: [orbiterItem(), worldItem()],
    });

    expect(manifest.entries.map((e) => e.entityType)).toEqual(['world']);
    expect(manifest.skippedTrackIds).toContain('orb-7');
    expect(manifest.failedTrackIds).not.toContain('orb-7');
  });

  // A request that failed for any other reason is worth asking again.
  it('treats a request that merely failed as retryable', async () => {
    fetchOrbiterRelease.mockResolvedValue({ error: new Error('gateway timeout'), isNotFound: false });
    const manifest = await buildCollectionManifest({
      collectionId: 'c1',
      roster: [orbiterItem(), worldItem()],
    });

    expect(manifest.failedTrackIds).toContain('orb-7');
    expect(manifest.skippedTrackIds).not.toContain('orb-7');
  });

  it('treats an unanswered release lookup as retryable', async () => {
    fetchOrbiterRelease.mockResolvedValue(null);

    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem()] });

    expect(manifest.failedTrackIds).toContain('orb-7');
    expect(manifest.skippedTrackIds).not.toContain('orb-7');
  });

  it('permanently skips a world whose release is not found', async () => {
    fetchEntangledWorldRelease.mockRejectedValue(new Error('entangled world-not-found'));
    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [worldItem()] });

    expect(manifest.entries).toHaveLength(0);
    expect(manifest.skippedTrackIds).toContain('world-7');
    expect(manifest.failedTrackIds).toHaveLength(0);
  });

  it('permanently skips an item that exists but has no published release yet', async () => {
    const error = Object.assign(new Error('No release is available yet for the requested orbiter.'), {
      code: 'noReleaseYet',
    });
    fetchOrbiterRelease.mockResolvedValue({ error, isNotFound: false });

    const manifest = await buildCollectionManifest({ collectionId: 'c1', roster: [orbiterItem()] });

    expect(manifest.skippedTrackIds).toContain('orb-7');
    expect(manifest.failedTrackIds).not.toContain('orb-7');
  });
});

describe('a partially hydrated track', () => {
  it('fetches the pinned world release and includes the cloud texture it names', async () => {
    fetchTrackRelease.mockResolvedValue({
      trackId: 'track-with-shared-cloud',
      release: {
        version: 1,
        assets: { hasCompressed: true },
        metadata: { defaultEntangledWorldId: 'world-with-shared-cloud', defaultEntangledWorldVersion: 7 },
      },
      hydration: {
        orbiterId: 'orb-7',
        orbiterRelease: { version: 2, metadata: {} },
        worldId: 'world-with-shared-cloud',
        worldVersion: 7,
      },
    });
    fetchEntangledWorldRelease.mockResolvedValue({
      release: {
        version: 7,
        metadata: {
          preview: { clouds: { textureKey: '/default/clouds/water-drops.ktx2' } },
        },
      },
    });

    const manifest = await buildCollectionManifest({
      collectionId: 'collection-with-shared-cloud',
      roster: [{ voiceId: 'v1', trackId: 'track-with-shared-cloud' }],
    });

    expect(fetchEntangledWorldRelease).toHaveBeenCalledWith(
      'world-with-shared-cloud',
      { version: 7 },
    );
    const cloud = manifestAssets(manifest).find(
      (item) => item.url === 'https://herbarium.test/default/clouds/water-drops.ktx2',
    );
    expect(cloud).toMatchObject({ kind: 'texture' });
    expect(cloud.optional).not.toBe(true);
  });
});
