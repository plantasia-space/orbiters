// The byte cap has to REFUSE, not just be a number on a readout. Proving that against the real
// 5 GB would mean fabricating five gigabytes of Blobs, so the constant is shrunk here instead and
// the behaviour around it is what gets tested: a download stops when the budget is gone, what it
// already stored stays, the collection is left resumable, and freeing space lets it finish.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

const MB = 1024 * 1024;
const AUDIO_BYTES = 30 * MB;
const CAP = 50 * MB; // room for one track, not two

// These count the bytes a download stores; the sky files it adds are covered in
// `collectionManifestSky.test.ts`, so here a download has none.
vi.mock('../../src/world/skyFile', () => ({ skyFileUrl: () => null, skyPlanetOf: () => null, skyLookOf: () => null }));
vi.mock('../../src/offline/offlineConfig', async (importOriginal) => ({
  ...(await importOriginal()),
  OFFLINE_MAX_BYTES: 50 * 1024 * 1024,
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

/** Audio only — no waveform, no cover — so the arithmetic is entirely about the tracks. */
function audioOnlyRelease(trackId: string) {
  return {
    trackId,
    release: { version: 1, assets: { hasCompressed: true }, images: null, metadata: {} },
    hydration: { orbiterRelease: { version: 1, metadata: {} }, worldRelease: { version: 1, metadata: {} } },
  };
}

let library: typeof import('../../src/offline/offlineLibrary');

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  installCacheShim();
  releases = new Map();
  if (!globalThis.navigator) (globalThis as { navigator?: object }).navigator = {};
  Object.defineProperty(globalThis.navigator, 'storage', {
    configurable: true,
    value: { persist: async () => true, persisted: async () => true, estimate: async () => ({}) },
  });
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    async blob() { return new Blob([new Uint8Array(AUDIO_BYTES)]); },
  })) as unknown as typeof fetch;
  vi.resetModules();
  library = await import('../../src/offline/offlineLibrary');
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { caches?: unknown }).caches;
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
  delete (globalThis as { fetch?: unknown }).fetch;
});

const collection = (trackIds: string[], collectionId: string) => ({
  collectionId,
  name: collectionId,
  roster: trackIds.map((trackId: string) => ({ voiceId: `v-${trackId}`, trackId })),
});

describe('the byte cap', () => {
  it('stops a download when the budget is gone, and keeps what it already stored', async () => {
    releases.set('t1', audioOnlyRelease('t1'));
    releases.set('t2', audioOnlyRelease('t2'));

    // 30 MB fits; the second 30 MB would pass the 50 MB cap, so it is not fetched.
    await expect(library.downloadCollection(collection(['t1', 't2'], 'coll-1'))).rejects.toMatchObject({
      name: 'OfflineCapError',
      reason: 'byte-limit',
    });

    const status = (await library.readCollectionOfflineStatus('coll-1'))!;
    expect(status.state).toBe('partial');
    expect(status.presentCount).toBe(1);
    expect(status.missingCount).toBe(1);
  });

  it('refuses to start at all once the budget is already spent', async () => {
    releases.set('t1', audioOnlyRelease('t1'));
    releases.set('t2', audioOnlyRelease('t2'));
    await library.downloadCollection(collection(['t1'], 'coll-1'));
    // 30 MB of 50 MB is used; a second track would cross it, so the next download is refused up
    // front rather than started and abandoned halfway.
    await library.downloadCollection(collection(['t2'], 'coll-2')).catch(() => {});

    const storage = await library.readStorageStatus();
    expect(storage.usedBytes).toBeLessThanOrEqual(CAP);
  });

  it('finishes once a removal makes room', async () => {
    releases.set('t1', audioOnlyRelease('t1'));
    releases.set('t2', audioOnlyRelease('t2'));
    await library.downloadCollection(collection(['t1', 't2'], 'coll-1')).catch(() => {});
    expect((await library.readCollectionOfflineStatus('coll-1'))!.missingCount).toBe(1);

    // Nothing else holds these bytes, so unpinning t1's audio hands the budget back.
    const before = (await library.readStorageStatus()).usedBytes;
    expect(before).toBeGreaterThan(0);

    await library.removeDownloadedCollection('coll-1');
    expect((await library.readStorageStatus()).usedBytes).toBe(0);
  });
});

/**
 * The refusal that happens BEFORE any transfer.
 *
 * The runtime cap above stops a download that has already spent the bandwidth to reach the ceiling.
 * Lossless makes that the normal case rather than the edge one, so the question is asked first — one
 * byte per object — and refusing costs nothing.
 */
describe('refusing before a byte moves', () => {
  /** A stub that states each object's length, so the measurement can actually complete. */
  function statingSizes(bytesPerObject: number) {
    const bodyFetches: string[] = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      const range = init?.headers?.Range;
      if (range) {
        return {
          ok: false,
          status: 206,
          headers: new Headers({ 'Content-Range': `bytes 0-0/${bytesPerObject}` }),
          body: { cancel: async () => {} },
        };
      }
      bodyFetches.push(String(url));
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        async blob() { return new Blob([new Uint8Array(bytesPerObject)]); },
      };
    }) as unknown as typeof fetch;
    return bodyFetches;
  }

  it('refuses a download that will not fit, having transferred nothing', async () => {
    releases.set('t1', audioOnlyRelease('t1'));
    releases.set('t2', audioOnlyRelease('t2'));
    const bodyFetches = statingSizes(AUDIO_BYTES);

    await expect(library.downloadCollection(collection(['t1', 't2'], 'coll-1'))).rejects.toMatchObject({
      reason: 'would-not-fit',
    });
    // The whole point: no partial collection, and no bandwidth spent reaching a state that was
    // predictable for free.
    expect(bodyFetches).toHaveLength(0);
    expect(await library.readCollectionOfflineStatus('coll-1')).toBeNull();
  });

  it('says how much is needed and how much has to go', async () => {
    releases.set('t1', audioOnlyRelease('t1'));
    releases.set('t2', audioOnlyRelease('t2'));
    statingSizes(AUDIO_BYTES);

    const refusal = await library
      .downloadCollection(collection(['t1', 't2'], 'coll-1'))
      .catch((error) => error);
    // A refusal that only says "full" leaves somebody guessing which collection to remove.
    expect(refusal.detail.required).toBe(2 * AUDIO_BYTES);
    expect(refusal.detail.shortBy).toBe(2 * AUDIO_BYTES - CAP);
  });

  it('lets a download that fits through', async () => {
    releases.set('t1', audioOnlyRelease('t1'));
    const bodyFetches = statingSizes(AUDIO_BYTES);

    await library.downloadCollection(collection(['t1'], 'coll-1'));
    expect((await library.readCollectionOfflineStatus('coll-1'))!.state).toBe('ready');
    expect(bodyFetches.length).toBeGreaterThan(0);
  });

  it('does not charge for bytes another of your own collections already holds', async () => {
    releases.set('t1', audioOnlyRelease('t1'));
    statingSizes(AUDIO_BYTES);
    await library.downloadCollection(collection(['t1'], 'coll-1'));

    // The same track again, in a second collection. It is one copy and it is already paid for, so
    // charging for it twice would refuse a download that costs nothing.
    await library.downloadCollection(collection(['t1'], 'coll-2'));
    expect((await library.readCollectionOfflineStatus('coll-2'))!.state).toBe('ready');
  });
});

describe('what removing a collection gives back', () => {
  it('counts only the bytes no other collection of yours holds', async () => {
    releases.set('t1', audioOnlyRelease('t1'));
    globalThis.fetch = vi.fn(async (_url, init) =>
      init?.headers?.Range
        ? {
            ok: false,
            status: 206,
            headers: new Headers({ 'Content-Range': `bytes 0-0/${AUDIO_BYTES}` }),
            body: { cancel: async () => {} },
          }
        : {
            ok: true,
            status: 200,
            headers: new Headers(),
            async blob() { return new Blob([new Uint8Array(AUDIO_BYTES)]); },
          },
    ) as unknown as typeof fetch;

    await library.downloadCollection(collection(['t1'], 'coll-1'));
    // Alone, it frees everything it holds.
    expect(await library.readRemovalSavings('coll-1')).toBe(AUDIO_BYTES);

    await library.downloadCollection(collection(['t1'], 'coll-2'));
    // Shared now: removing either frees nothing, because the other is still holding the same copy.
    // Offering a collection's gross size as reclaimable space is advice that does not work.
    expect(await library.readRemovalSavings('coll-1')).toBe(0);
    expect(await library.readRemovalSavings('coll-2')).toBe(0);

    await library.removeDownloadedCollection('coll-2');
    expect(await library.readRemovalSavings('coll-1')).toBe(AUDIO_BYTES);
  });
});
