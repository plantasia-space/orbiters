// What a download promises: bytes that survive, a removal that cannot silence the collection next
// door, a cap that actually refuses, and an interruption that finishes rather than restarts.
//
// Neither Cache Storage nor IndexedDB exists under vitest, so both are supplied — a real IndexedDB
// from fake-indexeddb, and a Map-backed bucket that only ever needs open/match/put/delete/keys.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

type LoaderOptions = { version?: number | null; signal?: AbortSignal | null };

/** The Map-backed stand-in for one Cache Storage bucket, as the tests look inside it. */
type FakeBucket = { entries: Map<string, unknown> };
import { IDBFactory } from 'fake-indexeddb';

const MB = 1024 * 1024;

function installCacheShim() {
  const buckets = new Map<string, unknown>();
  const asKey = (key: unknown) => (typeof key === 'string' ? key : String((key as { url?: string } | null)?.url));

  function createBucket() {
    const entries = new Map<string, unknown>();
    return {
      entries,
      async match(key: unknown) {
        return entries.get(asKey(key));
      },
      async put(key: unknown, response: unknown) {
        entries.set(asKey(key), response);
      },
      async delete(key: unknown) {
        return entries.delete(asKey(key));
      },
      async keys() {
        return [...entries.keys()].map((url) => ({ url }));
      },
    };
  }

  globalThis.caches = {
    async open(name: string) {
      if (!buckets.has(name)) buckets.set(name, createBucket());
      return buckets.get(name);
    },
    async delete(name: string) {
      return buckets.delete(name);
    },
  } as unknown as CacheStorage;
  return buckets;
}

/** The releases the fake backend answers with, keyed by track id. */
let releases: Map<string, unknown>;
/** Every URL the download actually fetched, in order — the "was it refetched" evidence. */
let fetched: string[];
/** URLs the fake network refuses, so a partial download can be produced deliberately. */
let failing: Set<string>;
let dependencyWorldResponses: Map<string, unknown>;

// Partial: only the release fetch is replaced. `normalizeTrackRelease` reaches back into this same
// module for `resolveStorageAssetURL`, and a wholesale mock would take that with it.
// Most tests here count the files a download stores; the one about the sky turns its file on.
const sky = vi.hoisted(() => ({ on: false }));
vi.mock('../../src/world/skyFile', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/world/skyFile')>();
  return { ...real, skyFileUrl: (planet: string | null) => (sky.on ? real.skyFileUrl(planet) : null) };
});
vi.mock('../../src/api/dataManager/loaders', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/api/dataManager/loaders')>();
  return {
    ...original,
    fetchTrackRelease: async (trackId: string) => {
    const release = releases.get(trackId);
    if (!release) throw new Error('track-not-found');
    return release;
    },
    fetchEntangledWorldRelease: async (worldId: string, options: LoaderOptions) => {
      if (!dependencyWorldResponses?.has(worldId)) {
        return original.fetchEntangledWorldRelease(worldId, options);
      }
      const response = dependencyWorldResponses.get(worldId);
      if (response instanceof Error) throw response;
      return response;
    },
  };
});

vi.mock('../../src/api/httpClient', () => ({
  resolveApiBase: () => 'https://api.test/v1',
}));

vi.mock('../../src/room/roomGrant', () => ({
  getRoomGrantHeaders: () => ({}), getRoomGrantId: () => null,
}));


let library: typeof import('../../src/offline/offlineLibrary');
let cacheStore: typeof import('../../src/audio/playback/audioCacheStore');

/** A hydrated track release, thin but shaped like the real one where this code reads it. */
function trackRelease({
  trackId,
  version = 3,
  waveform = true,
  cover = true,
  texture = null,
}: { trackId: string; version?: number; waveform?: boolean; cover?: boolean; texture?: string | null }) {
  return {
    trackId,
    release: {
      version,
      assets: {
        hasCompressed: true,
        hasLossless: false,
        ...(waveform ? { waveformURL: `https://herbarium.test/${trackId}/waveform.json` } : {}),
      },
      images: cover ? { 'square-cover': { mid: `https://herbarium.test/${trackId}/cover.jpg` } } : null,
      metadata: { trackName: trackId },
    },
    hydration: {
      orbiterId: `orb-${trackId}`,
      orbiterRelease: { version: 2, metadata: {} },
      worldId: `world-${trackId}`,
      worldRelease: {
        version: 5,
        metadata: texture ? { worldTexture: { url: texture } } : {},
      },
    },
  };
}

function collectionOf(trackIds: string[], collectionId = 'coll-1') {
  return {
    collectionId,
    name: 'A collection',
    roster: trackIds.map((trackId: string) => ({ voiceId: `v-${trackId}`, trackId, title: trackId })),
  };
}

async function bucketKeys() {
  const bucket = await globalThis.caches.open(cacheStore.AUDIO_CACHE_NAME);
  return [...(bucket as unknown as FakeBucket).entries.keys()].sort();
}

beforeEach(async () => {
  sky.on = false;
  globalThis.indexedDB = new IDBFactory();
  installCacheShim();
  releases = new Map();
  fetched = [];
  failing = new Set();
  dependencyWorldResponses = new Map();

  // Node 21+ ships a getter-only `globalThis.navigator`; assigning it throws. Only define it when absent.
  if (!globalThis.navigator) {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  }
  Object.defineProperty(globalThis.navigator, 'storage', {
    configurable: true,
    value: {
      persist: async () => true,
      persisted: async () => true,
      estimate: async () => ({ usage: 0, quota: 100 * MB }),
    },
  });

  globalThis.fetch = vi.fn(async (url) => {
    fetched.push(url);
    if (failing.has(url)) {
      return { ok: false, status: 404, statusText: 'Not Found', headers: new Headers() };
    }
    // A Blob whose size is what the test asked for, so the byte budget is exercised for real.
    const size = url.includes('/audio') ? 30 * MB : 1 * MB;
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/octet-stream' }),
      async blob() {
        return new Blob([new Uint8Array(size)]);
      },
    };
  }) as unknown as typeof fetch;

  vi.resetModules();
  cacheStore = await import('../../src/audio/playback/audioCacheStore');
  library = await import('../../src/offline/offlineLibrary');
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { caches?: unknown }).caches;
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('downloading a collection', () => {
  it('reports a collection made only of orbiters and worlds as playable without audio', async () => {
    const store = await import('../../src/offline/offlineLibraryStore');
    await store.writeDownloadedCollection({
      collectionId: 'entities',
      state: store.DOWNLOAD_STATE.READY,
      entries: [
        { voiceId: 'vo', entityType: 'orbiter', orbiterId: 'o1', audio: [], assets: [] },
        { voiceId: 'vw', entityType: 'world', entangledWorldId: 'w1', audio: [], assets: [] },
      ],
      assets: [],
      pinnedKeys: [],
    });

    expect((await library.readCollectionOfflineStatus('entities'))!.playable).toBe(true);
  });

  it('does not report ready while a retryable roster entry failed to resolve', async () => {
    releases.set('t1', trackRelease({ trackId: 't1' }));

    const manifest = (await library.downloadCollection(collectionOf(['t1', 'temporarily-unavailable'])))!;

    expect(manifest.failedTrackIds).toEqual(['temporarily-unavailable']);
    expect(manifest.state).toBe('partial');
    expect((await library.readCollectionOfflineStatus('coll-1'))!.state).toBe('partial');
  });

  it('does not report ready when a required release row is absent', async () => {
    const store = await import('../../src/offline/offlineLibraryStore');
    await store.writeDownloadedCollection({
      collectionId: 'missing-release',
      state: store.DOWNLOAD_STATE.READY,
      entries: [],
      assets: [],
      releaseKeys: ['track:missing:version:1'],
      pinnedKeys: [],
    });

    const status = (await library.readCollectionOfflineStatus('missing-release'))!;
    expect(status.missingReleaseCount).toBe(1);
    expect(status.state).toBe('partial');
  });

  it('does not report ready while the default pair remains unresolved', async () => {
    const store = await import('../../src/offline/offlineLibraryStore');
    await store.writeDownloadedCollection({
      collectionId: 'missing-default-pair',
      state: store.DOWNLOAD_STATE.READY,
      defaultPairUnresolved: true,
      entries: [],
      assets: [],
      releaseKeys: [],
      pinnedKeys: [],
    });

    expect((await library.readCollectionOfflineStatus('missing-default-pair'))!.state).toBe('partial');
  });

  it('keeps optional artwork loss from downgrading a complete download', async () => {
    releases.set('t1', trackRelease({ trackId: 't1' }));
    failing.add('https://herbarium.test/t1/cover.jpg');
    failing.add('https://herbarium.test/t1/waveform.json');

    const manifest = (await library.downloadCollection(collectionOf(['t1'])))!;

    expect(manifest.state).toBe('ready');
    const status = (await library.readCollectionOfflineStatus('coll-1'))!;
    expect(status.missingCount).toBe(2);
    expect(status.missingRequiredCount).toBe(0);
    expect(status.state).toBe('ready');
  });

  it('stores the audio, the waveform, the cover and the world texture', async () => {
    releases.set('t1', trackRelease({ trackId: 't1', texture: 'https://herbarium.test/w/planet.ktx2' }));

    const manifest = (await library.downloadCollection(collectionOf(['t1'])))!;

    expect(manifest.state).toBe('ready');
    const keys = await bucketKeys();
    expect(keys.some((key) => key.includes('key=track%3At1'))).toBe(true);
    expect(keys.some((key) => key.includes('key=waveform%3A'))).toBe(true);
    expect(keys.some((key) => key.includes('key=cover%3A'))).toBe(true);
    expect(keys.some((key) => key.includes('key=texture%3A'))).toBe(true);
  });

  it('gives a download made without a cover its picture later, without re-downloading', async () => {
    releases.set('t1', trackRelease({ trackId: 't1' }));
    const before = (await library.downloadCollection(collectionOf(['t1'])))!;
    expect(before.coverKey).toBeNull();
    const fetchesBefore = fetched.length;

    const after = await library.refreshCollectionCover('coll-1', {
      fetchCollection: async () => ({ coverImage: 'https://herbarium.test/coll-1/cover.jpg' }),
    });

    expect(after!.coverKey).toBeTruthy();
    expect(after!.coverImage).toBe('https://herbarium.test/coll-1/cover.jpg');
    const keys = await bucketKeys();
    expect(keys.some((key) => key.includes(encodeURIComponent(after!.coverKey!)))).toBe(true);
    // One file fetched: the cover. The audio was not touched.
    expect(fetched.slice(fetchesBefore)).toEqual(['https://herbarium.test/coll-1/cover.jpg']);
    expect((await library.readCollectionOfflineStatus('coll-1'))!.state).toBe('ready');

    // A second call is a no-op for a download that already has its cover.
    const fetchesAfter = fetched.length;
    await library.refreshCollectionCover('coll-1', { fetchCollection: async () => { throw new Error('should not fetch'); } });
    expect(fetched.length).toBe(fetchesAfter);
  });

  it('pins the release version the download was resolved at, not "latest"', async () => {
    // An unpinned request resolves version null and would seed the wrong cache key on an offline
    // boot — the pin is what makes the boot ask for the release that is actually here.
    releases.set('t1', trackRelease({ trackId: 't1', version: 7 }));

    await library.downloadCollection(collectionOf(['t1']));

    const keys = await bucketKeys();
    expect(keys.some((key) => key.includes('version%3A7'))).toBe(true);
  });

  it('takes the streaming variant, never the lossless original', async () => {
    // The original stays behind the publisher's own switch; a cache of bytes we already stream is a
    // different act from handing over the master.
    releases.set('t1', trackRelease({ trackId: 't1' }));

    await library.downloadCollection(collectionOf(['t1']));

    const audioUrl = fetched.find((url) => url.includes('/audio'));
    expect(audioUrl).toContain('variant=compressed');
    expect(fetched.some((url) => url.includes('variant=lossless'))).toBe(false);
  });

  it('pins a track already in the play cache instead of fetching it again', async () => {
    releases.set('t1', trackRelease({ trackId: 't1', waveform: false, cover: false }));
    await library.downloadCollection(collectionOf(['t1']));
    const firstPass = fetched.length;

    // A second collection holding the same track: everything is present, so nothing is refetched.
    await library.downloadCollection(collectionOf(['t1'], 'coll-2'));

    expect(fetched.length).toBe(firstPass);
  });

  it('skips a track with no downloadable audio rather than failing the collection', async () => {
    releases.set('t1', trackRelease({ trackId: 't1' }));
    const draft = trackRelease({ trackId: 't2', version: 0 });
    releases.set('t2', draft);

    const manifest = (await library.downloadCollection(collectionOf(['t1', 't2'])))!;

    expect(manifest.state).toBe('ready');
    expect(manifest.entries).toHaveLength(1);
    expect(manifest.skippedTrackIds).toEqual(['t2']);
  });

  it('reports a track that could not be hydrated, and downloads the rest', async () => {
    releases.set('t1', trackRelease({ trackId: 't1' }));
    // 't2' has no release at all — the fake backend throws, as mycelium would for an archived one.

    const manifest = (await library.downloadCollection(collectionOf(['t1', 't2'])))!;

    expect(manifest.entries).toHaveLength(1);
    // A request that FAILED is retryable and is kept apart from the permanently un-downloadable.
    // Filed together, one timed-out hydration would exclude that track from the roster check for
    // good, leaving the collection calling itself complete with no route to ever fetch it.
    expect(manifest.failedTrackIds).toEqual(['t2']);
    expect(manifest.skippedTrackIds).toEqual([]);
  });
});

describe('removing a download', () => {
  it('frees a collection\'s own bytes to the play cache', async () => {
    releases.set('t1', trackRelease({ trackId: 't1', waveform: false, cover: false }));
    await library.downloadCollection(collectionOf(['t1']));
    expect((await cacheStore.readPinnedCacheEntries()).size).toBe(1);

    await library.removeDownloadedCollection('coll-1');

    expect((await cacheStore.readPinnedCacheEntries()).size).toBe(0);
    // Unpinned, not deleted: pressing play right after a removal still hits the cache.
    expect((await bucketKeys()).length).toBe(1);
  });

  it('leaves a shared track pinned for the collection that still holds it', async () => {
    releases.set('shared', trackRelease({ trackId: 'shared', waveform: false, cover: false }));
    releases.set('only-b', trackRelease({ trackId: 'only-b', waveform: false, cover: false }));
    await library.downloadCollection(collectionOf(['shared'], 'coll-a'));
    await library.downloadCollection(collectionOf(['shared', 'only-b'], 'coll-b'));

    await library.removeDownloadedCollection('coll-a');

    const pinned = [...(await cacheStore.readPinnedCacheEntries()).keys()];
    expect(pinned.some((key) => key.includes('key=track%3Ashared'))).toBe(true);
    expect(pinned.some((key) => key.includes('key=track%3Aonly-b'))).toBe(true);
  });

  it('forgets the collection so it is offered for download again', async () => {
    releases.set('t1', trackRelease({ trackId: 't1' }));
    await library.downloadCollection(collectionOf(['t1']));

    await library.removeDownloadedCollection('coll-1');

    expect(await library.readCollectionOfflineStatus('coll-1')).toBeNull();
  });
});

describe('the limits', () => {
  it('refuses an eleventh collection', async () => {
    releases.set('t1', trackRelease({ trackId: 't1', waveform: false, cover: false }));
    for (let index = 0; index < 10; index += 1) {
      await library.downloadCollection(collectionOf(['t1'], `coll-${index}`));
    }

    await expect(library.downloadCollection(collectionOf(['t1'], 'coll-11'))).rejects.toMatchObject({
      name: 'OfflineCapError',
      reason: 'collection-limit',
    });
  });

  // The byte cap gets its own file, where the constant can be shrunk to something a test can
  // actually cross — see `offlineByteCap.test.js`.
});

// The sky is decoration: a host whose sky file is not made yet must not turn every download that
// holds its world partial, or every resume would fail the same file again, forever.
describe('a sky that is not all there', () => {
  it('still reports the collection ready', async () => {
    sky.on = true;
    releases.set('t1', trackRelease({ trackId: 't1' }));
    failing.add('https://api.test/v1/sky/earth');

    const manifest = (await library.downloadCollection(collectionOf(['t1'])))!;

    expect(manifest.state).toBe('ready');
  });

  it('reports partial when a required world texture is missing', async () => {
    const textureUrl = 'https://herbarium.test/default/clouds/water-drops.ktx2';
    releases.set('t1', trackRelease({ trackId: 't1', texture: textureUrl }));
    failing.add(textureUrl);

    const manifest = (await library.downloadCollection(collectionOf(['t1'])))!;

    expect(manifest.state).toBe('partial');
  });
});

describe('an interrupted download', () => {
  it('repairs a missing release row without re-downloading pinned audio', async () => {
    releases.set('t1', trackRelease({ trackId: 't1', waveform: false, cover: false }));
    const downloaded = (await library.downloadCollection(collectionOf(['t1'])))!;
    const releaseKey = downloaded.releaseKeys!.find((key) => key!.startsWith('track:t1:')) as string;
    const audioFetches = fetched.filter((url) => url.includes('/audio')).length;

    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('orbiters-offline-library');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('releases', 'readwrite');
      tx.objectStore('releases').delete(releaseKey);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();

    const resumed = (await library.resumeCollectionDownload('coll-1'))!;

    const store = await import('../../src/offline/offlineLibraryStore');
    expect(await store.readStoredRelease(releaseKey)).toBeTruthy();
    expect(resumed.state).toBe('ready');
    expect(fetched.filter((url) => url.includes('/audio'))).toHaveLength(audioFetches);
  });

  it('retains audio while a world lookup fails, then repairs its textures on resume', async () => {
    const payload = trackRelease({ trackId: 't1', waveform: false, cover: false });
    const hydration: Record<string, unknown> = payload.hydration;
    hydration.worldId = 'world-retry';
    hydration.worldVersion = 5;
    delete hydration.worldRelease;
    releases.set('t1', payload);
    dependencyWorldResponses.set('world-retry', new Error('network unavailable'));

    const first = (await library.downloadCollection(collectionOf(['t1'])))!;
    expect(first.entries).toHaveLength(1);
    expect(first.entries![0].unresolvedDependencies).toEqual([
      { kind: 'world', id: 'world-retry', version: 5 },
    ]);
    expect(first.state).toBe('partial');
    const boot = await import('../../src/offline/offlineCollectionBoot');
    expect(await boot.assessManifestPlayability(first)).toMatchObject({
      playable: true,
      entries: [expect.objectContaining({ trackId: 't1' })],
    });
    const audioFetches = fetched.filter((url) => url.includes('/audio')).length;

    const textureUrl = 'https://herbarium.test/default/clouds/water-drops.ktx2';
    dependencyWorldResponses.set('world-retry', {
      release: {
        version: 5,
        metadata: { preview: { clouds: { textureKey: textureUrl } } },
      },
    });
    const resumed = (await library.resumeCollectionDownload('coll-1'))!;

    expect(resumed.state).toBe('ready');
    expect(resumed.entries![0].unresolvedDependencies).toEqual([]);
    expect(resumed.entries![0].textures).toContain(textureUrl);
    expect(fetched).toContain(textureUrl);
    expect(fetched.filter((url) => url.includes('/audio'))).toHaveLength(audioFetches);
    const binding = boot.buildOfflineCollectionData(resumed, new Map())
      .offlineAssetBindings.find((item) => item.url === textureUrl);
    expect(binding).toMatchObject({ stored: true });
    expect(binding!.key).toContain('texture%3Aworld%3Aworld-retry%3Aversion%3A5');
  });

  it('finishes what is missing rather than starting over', async () => {
    const textureUrl = 'https://herbarium.test/default/clouds/water-drops.ktx2';
    releases.set('t1', trackRelease({ trackId: 't1', texture: textureUrl }));
    failing.add(textureUrl);

    const first = (await library.downloadCollection(collectionOf(['t1'])))!;
    expect(first.state).toBe('partial');

    const fetchedBefore = fetched.length;
    failing.delete(textureUrl);
    const resumed = (await library.resumeCollectionDownload('coll-1'))!;

    expect(resumed.state).toBe('ready');
    // Exactly one more request: the file that was missing. Everything else was found present.
    expect(fetched.length - fetchedBefore).toBe(1);
    expect(fetched[fetched.length - 1]).toBe(textureUrl);
  });

  it('does not pin what it already holds, so a removal can still free it', async () => {
    // A resume that pinned everything it found present raised the refcount a second time on the
    // files the first pass stored — and the removal, which releases one pin per key, could then
    // never bring them back to zero. The bytes would be unreachable AND unfreeable.
    const textureUrl = 'https://herbarium.test/default/clouds/water-drops.ktx2';
    releases.set('t1', trackRelease({ trackId: 't1', cover: false, texture: textureUrl }));
    failing.add(textureUrl);

    await library.downloadCollection(collectionOf(['t1']));
    failing.delete(textureUrl);
    await library.resumeCollectionDownload('coll-1');
    expect((await library.readCollectionOfflineStatus('coll-1'))!.state).toBe('ready');

    await library.removeDownloadedCollection('coll-1');

    expect([...(await cacheStore.readPinnedCacheEntries()).keys()]).toEqual([]);
    expect((await library.readStorageStatus()).usedBytes).toBe(0);
  });

  it('re-takes a pin whose entry was reclaimed along with its bytes', async () => {
    // The other half of the same rule: a key this collection holds, whose ledger row went with its
    // bytes, has lost its pin — so the refetch has to take one back rather than assume it still has
    // one on the strength of the record.
    releases.set('t1', trackRelease({ trackId: 't1', waveform: false, cover: false }));
    await library.downloadCollection(collectionOf(['t1']));

    const bucket = await globalThis.caches.open(cacheStore.AUDIO_CACHE_NAME);
    (bucket as unknown as FakeBucket).entries.clear();
    await library.resumeCollectionDownload('coll-1');

    expect((await cacheStore.readPinnedCacheEntries()).size).toBe(1);
    await library.removeDownloadedCollection('coll-1');
    expect((await cacheStore.readPinnedCacheEntries()).size).toBe(0);
  });

  it('reads readiness from the bucket, so reclaimed bytes stop calling themselves ready', async () => {
    releases.set('t1', trackRelease({ trackId: 't1', waveform: false, cover: false }));
    await library.downloadCollection(collectionOf(['t1']));
    expect((await library.readCollectionOfflineStatus('coll-1'))!.state).toBe('ready');

    // The browser reclaims the origin's storage and tells nobody.
    const bucket = await globalThis.caches.open(cacheStore.AUDIO_CACHE_NAME);
    (bucket as unknown as FakeBucket).entries.clear();

    const status = (await library.readCollectionOfflineStatus('coll-1'))!;
    expect(status.state).toBe('partial');
    expect(status.missingCount).toBeGreaterThan(0);
  });
});

describe('the offline snapshot the playback strategy reads', () => {
  it('knows a downloaded track, and forgets it when the download is removed', async () => {
    const { isTrackDownloadedSync } = await import('../../src/offline/offlineAvailability');
    releases.set('t1', trackRelease({ trackId: 't1', version: 4, waveform: false, cover: false }));

    await library.downloadCollection(collectionOf(['t1']));
    expect(isTrackDownloadedSync({ trackId: 't1', version: 4 })).toBe(true);
    // A different release of the same track is a different set of bytes, and is not downloaded.
    expect(isTrackDownloadedSync({ trackId: 't1', version: 5 })).toBe(false);

    await library.removeDownloadedCollection('coll-1');
    expect(isTrackDownloadedSync({ trackId: 't1', version: 4 })).toBe(false);
  });
});
