// Two people, one browser, one bucket of bytes.
//
// Each of them has their own library and their own allowance; the bytes underneath are shared and
// refcounted, so a track they both hold is stored once and pinned twice. What this file walks is
// the sequence that has to hold end to end: download as one person, sign out, sign in as the other
// and see nothing of the first; download something that overlaps and store no second copy of it;
// remove it and leave the first person's collection playing; sign back in and find it intact.
//
// The caps are shrunk so the arithmetic is small enough to read. What is being tested is that they
// are counted PER PERSON — a refusal caused by a library you cannot see is not one anybody could
// act on.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/** The Map-backed stand-in for one Cache Storage bucket, as the tests look inside it. */
type FakeBucket = { entries: Map<string, unknown> };
import { IDBFactory } from 'fake-indexeddb';

const MB = 1024 * 1024;
const AUDIO_BYTES = 30 * MB;

// These count the bytes a download stores; the sky files it adds are covered in
// `collectionManifestSky.test.ts`, so here a download has none.
vi.mock('../../src/world/skyFile', () => ({ skyFileUrl: () => null, skyPlanetOf: () => null, skyLookOf: () => null }));
vi.mock('../../src/offline/offlineConfig', async (importOriginal) => ({
  ...(await importOriginal()),
  OFFLINE_MAX_BYTES: 100 * 1024 * 1024,
  OFFLINE_MAX_COLLECTIONS: 2,
}));

vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));
vi.mock('../../src/room/roomGrant', () => ({ getRoomGrantHeaders: () => ({}), getRoomGrantId: () => null }));

let releases: Map<string, unknown>;
vi.mock('../../src/api/dataManager/loaders', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchTrackRelease: async (trackId: string) => {
    const release = releases.get(trackId);
    if (!release) throw new Error('track-not-found');
    return release;
  },
}));

function installCacheShim() {
  const buckets = new Map<string, unknown>();
  const asKey = (key: unknown) => (typeof key === 'string' ? key : String((key as { url?: string } | null)?.url));
  globalThis.caches = {
    async open(name: string) {
      if (!buckets.has(name)) {
        const entries = new Map<string, unknown>();
        buckets.set(name, {
          entries,
          async match(key: unknown) { return entries.get(asKey(key)); },
          async put(key: unknown, response: unknown) { entries.set(asKey(key), response); },
          async delete(key: unknown) { return entries.delete(asKey(key)); },
          async keys() { return [...entries.keys()].map((url) => ({ url })); },
        });
      }
      return buckets.get(name);
    },
    async delete(name: string) { return buckets.delete(name); },
  } as unknown as CacheStorage;
}

/** Audio only — no waveform, no cover — so one track is one asset and one number. */
function audioOnlyRelease(trackId: string) {
  return {
    trackId,
    release: { version: 1, assets: { hasCompressed: true }, images: null, metadata: {} },
    hydration: { orbiterRelease: { version: 1, metadata: {} }, worldRelease: { version: 1, metadata: {} } },
  };
}

const collection = (trackIds: string[], collectionId: string) => ({
  collectionId,
  name: collectionId,
  roster: trackIds.map((trackId: string) => ({ voiceId: `v-${trackId}`, trackId })),
});

let library: typeof import('../../src/offline/offlineLibrary');
let store: typeof import('../../src/offline/offlineLibraryStore');
let cacheStore: typeof import('../../src/audio/playback/audioCacheStore');

/** What the app does on a boot, or when a host swaps tokens: tell both stores who is here. */
async function signIn(uid: string | null) {
  library.invalidateOfflineRuns();
  await cacheStore.reconcileAudioCacheOwner(uid, { identityEstablished: true });
  await store.reconcileOfflineLibraryOwner(uid, { identityEstablished: true });
  await library.refreshOfflineSnapshot();
}

async function bucketKeys() {
  const bucket = await globalThis.caches.open('orbiters-audio-assets-v1');
  return [...(bucket as unknown as FakeBucket).entries.keys()].sort();
}

const names = async () => (await library.readOfflineLibrary()).collections.map((c) => c.collectionId).sort();

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  installCacheShim();
  releases = new Map();
  for (const trackId of ['t1', 't2', 't3', 't4']) releases.set(trackId, audioOnlyRelease(trackId));
  if (!globalThis.navigator) (globalThis as { navigator?: object }).navigator = {};
  Object.defineProperty(globalThis.navigator, 'storage', {
    configurable: true,
    value: {
      persist: async () => true,
      persisted: async () => true,
      // The browser's own accounting of the whole origin: everybody's downloads at once.
      estimate: async () => ({ usage: 999 * MB, quota: 4096 * MB }),
    },
  });
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    async blob() { return new Blob([new Uint8Array(AUDIO_BYTES)]); },
  })) as unknown as typeof fetch;
  vi.resetModules();
  cacheStore = await import('../../src/audio/playback/audioCacheStore');
  store = await import('../../src/offline/offlineLibraryStore');
  library = await import('../../src/offline/offlineLibrary');
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { caches?: unknown }).caches;
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('two libraries in one browser', () => {
  it('walks the whole sequence: download, hand over, share, remove, come back', async () => {
    await signIn('alice');
    await library.downloadCollection(collection(['t1', 't2'], 'alices'));
    expect(await names()).toEqual(['alices']);

    // Alice signs out and Bob signs in. Nothing of hers is shown to him.
    await signIn(null);
    expect(await names()).toEqual([]);
    await signIn('bob');
    expect(await names()).toEqual([]);

    // Bob downloads a collection that shares a track with hers. One copy of it is stored.
    await library.downloadCollection(collection(['t2', 't3'], 'bobs'));
    expect(await names()).toEqual(['bobs']);
    expect(await bucketKeys()).toHaveLength(3);

    // Bob removes his. The track they shared is still here, because Alice is still holding it —
    // one pin released of the two it had.
    await library.removeDownloadedCollection('bobs');
    expect(await names()).toEqual([]);
    const pinned = await cacheStore.readPinnedCacheEntries();
    expect([...pinned.keys()]).toHaveLength(2);

    // And Alice comes back to exactly what she downloaded.
    await signIn('alice');
    expect(await names()).toEqual(['alices']);
    const status = (await library.readCollectionOfflineStatus('alices'))!;
    expect(status.state).toBe('ready');
    expect(status.missingAudioCount).toBe(0);
  });

  it('counts the collection limit per person, not per browser', async () => {
    await signIn('alice');
    await library.downloadCollection(collection(['t1'], 'a-1'));
    await library.downloadCollection(collection(['t2'], 'a-2'));

    // Two is her limit.
    await expect(library.downloadCollection(collection(['t3'], 'a-3'))).rejects.toMatchObject({
      name: 'OfflineCapError',
      reason: 'collection-limit',
    });

    // Bob's first is his first, whatever the browser is already holding for her.
    await signIn('bob');
    await expect(library.downloadCollection(collection(['t3'], 'b-1'))).resolves.toBeTruthy();
    expect(await names()).toEqual(['b-1']);
  });

  it('counts the byte allowance per person, and says what the browser holds separately', async () => {
    await signIn('alice');
    await library.downloadCollection(collection(['t1'], 'a-1'));
    await library.downloadCollection(collection(['t2'], 'a-2'));
    expect((await library.readStorageStatus()).usedBytes).toBe(2 * AUDIO_BYTES);

    await signIn('bob');
    // Her 60 MB is not spent out of his allowance.
    expect((await library.readStorageStatus()).usedBytes).toBe(0);
    await library.downloadCollection(collection(['t3'], 'b-1'));

    const storage = await library.readStorageStatus();
    expect(storage.usedBytes).toBe(AUDIO_BYTES);
    // The disk is shared even though the allowance is not, so both figures are reported.
    expect(storage.originUsage).toBe(999 * MB);
    expect(storage.maxBytes).toBe(100 * MB);
  });

  it('never releases a pin the remover did not take', async () => {
    // The shape that bites: a manifest naming assets it never got as far as pinning — a run that
    // wrote its manifest and then died. Releasing the keys it WOULD have taken decrements a
    // refcount somebody else raised, and takes the track out of their download. So the fallback
    // skips whatever a manifest that is still here claims.
    await signIn('alice');
    await library.downloadCollection(collection(['t1'], 'a-1'));
    const key = [...(await cacheStore.readPinnedCacheEntries()).keys()][0];
    const alices = await store.readDownloadedCollection('a-1');

    await signIn('bob');
    // Bob's collection names the same track and holds no pin on it.
    await store.writeDownloadedCollection({
      ...alices,
      collectionId: 'b-1',
      pinnedKeys: [],
      ownerUid: undefined,
      recordId: undefined,
    });

    await library.removeDownloadedCollection('b-1');

    // Alice's pin is untouched, so her collection still plays.
    expect((await cacheStore.readPinnedCacheEntries()).has(key)).toBe(true);
    await signIn('alice');
    expect((await library.readCollectionOfflineStatus('a-1'))!.state).toBe('ready');
  });

  it('charges a person only for pins they actually hold', async () => {
    // A manifest NAMES what it wants; wanting is not holding. Counting the assets a manifest names
    // charged one person for bytes the other had pinned, and refused their downloads over an
    // allowance they had not spent.
    await signIn('alice');
    await library.downloadCollection(collection(['t1'], 'a-1'));
    const alicesManifest = await store.readDownloadedCollection('a-1');

    await signIn('bob');
    // Bob's tab wrote a manifest for the same collection and closed before pinning anything.
    await store.writeDownloadedCollection({
      ...alicesManifest,
      collectionId: 'b-1',
      pinnedKeys: [],
      ownerUid: undefined,
      recordId: undefined,
    });

    expect((await library.readStorageStatus()).usedBytes).toBe(0);
    // And he can still download, rather than being refused over Alice's bytes.
    await expect(library.downloadCollection(collection(['t2'], 'b-2'))).resolves.toBeTruthy();
  });

  it('hands back the pins of a run its owner walked out on', async () => {
    // A run abandoned because the identity changed must write nothing into the arriving person's
    // library — but the pins it already took are real, and no manifest records them. They used to
    // vanish with the bucket a change of identity emptied; now that downloads survive, an
    // unrecorded pin is bytes nothing can ever release.
    await signIn('alice');
    const started = library.downloadCollection(collection(['t1', 't2', 't3'], 'a-1'));
    // Let the run get as far as pinning something.
    while ((await cacheStore.readPinnedCacheEntries()).size === 0) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    library.invalidateOfflineRuns();
    await started.catch(() => {});

    const stillPinned = [...(await cacheStore.readPinnedCacheEntries()).keys()];
    const recorded = new Set();
    for (const manifest of await store.listDownloadedCollections()) {
      for (const key of manifest.pinnedKeys || []) recorded.add(key);
    }
    expect(stillPinned.filter((key) => !recorded.has(key))).toEqual([]);
  });

  it('counts a shared track for both of the people holding it', async () => {
    // Neither of them can drop below their own figure by what the other does, so each is told the
    // truth about what removing their own collection would free.
    await signIn('alice');
    await library.downloadCollection(collection(['t1'], 'a-1'));

    await signIn('bob');
    await library.downloadCollection(collection(['t1'], 'b-1'));

    expect(await bucketKeys()).toHaveLength(1);
    expect((await library.readStorageStatus()).usedBytes).toBe(AUDIO_BYTES);
    await signIn('alice');
    expect((await library.readStorageStatus()).usedBytes).toBe(AUDIO_BYTES);
  });
});
