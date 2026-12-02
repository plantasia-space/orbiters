// The lifecycle rules two review passes found holes in: pins recorded as they are taken, one
// operation at a time, and a run that outlives its identity writing nothing.
//
// Each case here is a bug that was really in the code, phrased as the behaviour that replaced it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/** The Map-backed stand-in for one Cache Storage bucket, as the tests look inside it. */
type FakeBucket = { entries: Map<string, unknown> };
import { IDBFactory } from 'fake-indexeddb';

const MB = 1024 * 1024;

/** A pre-flight size measurement rather than a fetch for bytes: one range request per object. */
function isSizeProbe(init: RequestInit | undefined) {
  const headers = init?.headers as Record<string, string> | undefined;
  const range = headers?.Range ?? headers?.range;
  return typeof range === 'string' && range.startsWith('bytes=');
}

let releases: Map<string, unknown>;
let fetched: string[];
let failing: Set<string>;
let hangUntil: Promise<unknown> | null | undefined;

// These count the bytes a download stores; the sky files it adds are covered in
// `collectionManifestSky.test.ts`, so here a download has none.
vi.mock('../../src/world/skyFile', () => ({ skyFileUrl: () => null, skyPlanetOf: () => null, skyLookOf: () => null }));
vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));
vi.mock('../../src/room/roomGrant', () => ({ getRoomGrantHeaders: () => ({}), getRoomGrantId: () => null }));
vi.mock('../../src/api/dataManager/loaders', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchTrackRelease: async (trackId: string) => {
    if (hangUntil) await hangUntil;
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
  return buckets;
}

function release(trackId: string, { waveform = false, cover = false } = {}) {
  return {
    trackId,
    release: {
      version: 1,
      assets: { hasCompressed: true, ...(waveform ? { waveformURL: `https://h.test/${trackId}/w.json` } : {}) },
      images: cover ? { 'square-cover': { mid: `https://h.test/${trackId}/c.jpg` } } : null,
      metadata: {},
    },
    hydration: { orbiterRelease: { version: 1, metadata: {} }, worldRelease: { version: 1, metadata: {} } },
  };
}

const collection = (trackIds: string[], collectionId: string) => ({
  collectionId,
  name: collectionId,
  roster: trackIds.map((trackId: string) => ({ voiceId: `v-${trackId}`, trackId })),
});

let library: typeof import('../../src/offline/offlineLibrary');
let cacheStore: typeof import('../../src/audio/playback/audioCacheStore');
let store: typeof import('../../src/offline/offlineLibraryStore');

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  installCacheShim();
  releases = new Map();
  fetched = [];
  failing = new Set();
  hangUntil = null;
  if (!globalThis.navigator) (globalThis as { navigator?: object }).navigator = {};
  Object.defineProperty(globalThis.navigator, 'storage', {
    configurable: true,
    value: { persist: async () => true, persisted: async () => true, estimate: async () => ({}) },
  });
  globalThis.fetch = vi.fn(async (url) => {
    fetched.push(String(url));
    if (failing.has(String(url))) {
      return { ok: false, status: 404, statusText: 'Not Found', headers: new Headers() };
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      async blob() { return new Blob([new Uint8Array(10 * MB)]); },
    };
  }) as unknown as typeof fetch;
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

/** The library's own database, opened directly and closed again — a held connection blocks upgrades. */
async function withRawDb<T>(work: (db: IDBDatabase) => T | Promise<T>) {
  const open = globalThis.indexedDB.open('orbiters-offline-library');
  const db = await new Promise<IDBDatabase>((resolve) => {
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await work(db);
  } finally {
    db.close();
  }
}

/**
 * Run `work` the next time the audio LEDGER is touched in the given way, and only then.
 *
 * This is how a change of identity is landed INSIDE a run: the windows that matter are between one
 * of the run's own awaits and the next, and the ledger calls are the only thing in them that a test
 * can hold onto. The prototype is shared by every object store in the process, so the store's name
 * is checked — the library's own reads must not fire it.
 *
 * @returns {() => void} puts the prototype back
 */
function whenLedgerIs(proto: Record<string, unknown>, method: string, matches: (...args: unknown[]) => boolean, work: () => void) {
  const original = proto[method] as (...args: unknown[]) => unknown;
  let armed = true;
  proto[method] = function hooked(this: { name?: string }, ...args: unknown[]) {
    if (armed && this.name === 'entries' && matches(...args)) {
      armed = false;
      work();
    }
    return original.apply(this, args);
  };
  return () => {
    proto[method] = original;
  };
}

/** Somebody else arrives, the way a boot does it: the owner row moves and nothing aborts anything. */
function somebodyElseArrives(uid: string | null) {
  store.expectOwnerReconcile();
  return store.reconcileOfflineLibraryOwner(uid, { identityEstablished: true });
}

describe('pins are recorded as they are taken', () => {
  it('a cancelled run still records what it pinned, so a resume does not pin it twice', async () => {
    // Pins used to be written only when a run FINISHED. A cancel threw past that record, so the
    // next attempt saw the keys as unheld and pinned them a second time — and the removal, which
    // releases one pin per key, could then never bring them to zero.
    releases.set('t1', release('t1'));
    releases.set('t2', release('t2'));
    releases.set('t3', release('t3'));

    // Hold the SECOND asset fetch open, so the cancel lands with one asset pinned and the manifest
    // already written — the exact window the bug lived in.
    let openTheGate;
    const gate = new Promise((r) => { openTheGate = r; });
    let seen = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url, init) => {
      // The pre-flight measures each object with a one-byte range request before anything is
      // fetched for real. Those are not asset fetches and must not move this gate, or it closes
      // during the measuring phase and the window this test exists for never opens.
      if (isSizeProbe(init)) return realFetch(url, init);
      seen += 1;
      if (seen === 2) await gate;
      return realFetch(url, init);
    }) as unknown as typeof fetch;

    const run = library.downloadCollection(collection(['t1', 't2', 't3'], 'c1')).catch((e) => e);
    // Wait until the first asset is actually pinned.
    while ((await cacheStore.readPinnedCacheEntries()).size === 0) {
      await new Promise((r) => setTimeout(r, 5));
    }

    const cancelled = library.cancelCollectionDownload('c1');
    openTheGate!();
    await cancelled;
    await run;

    expect((await library.readCollectionOfflineStatus('c1'))!.state).toBe('partial');
    expect((await cacheStore.readPinnedCacheEntries()).size).toBeGreaterThan(0);

    globalThis.fetch = realFetch;
    await library.resumeCollectionDownload('c1');
    expect((await library.readCollectionOfflineStatus('c1'))!.state).toBe('ready');

    // The real assertion: ONE removal releases every pin, because exactly one was ever taken.
    await library.removeDownloadedCollection('c1');
    expect((await cacheStore.readPinnedCacheEntries()).size).toBe(0);
    expect((await library.readStorageStatus()).usedBytes).toBe(0);
  });
});

describe('one operation at a time', () => {
  it('two downloads started together cannot both take the last collection slot', async () => {
    releases.set('t1', release('t1'));
    for (let i = 0; i < 9; i += 1) {
      await library.downloadCollection(collection(['t1'], `filler-${i}`));
    }

    const results = await Promise.allSettled([
      library.downloadCollection(collection(['t1'], 'tenth')),
      library.downloadCollection(collection(['t1'], 'eleventh')),
    ]);

    const stored = await library.readOfflineLibrary();
    expect(stored.collections.length).toBe(10);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')!.reason.reason).toBe('collection-limit');
  });

  it('two removals of the same collection release its pins only once', async () => {
    releases.set('shared', release('shared'));
    await library.downloadCollection(collection(['shared'], 'keeps-it'));
    await library.downloadCollection(collection(['shared'], 'drops-it'));

    await Promise.all([
      library.removeDownloadedCollection('drops-it'),
      library.removeDownloadedCollection('drops-it'),
    ]);

    // The collection that still holds it must still hold it.
    const [key] = [...(await cacheStore.readPinnedCacheEntries()).keys()];
    expect(key).toContain('key=track%3Ashared');
  });
});

describe('what counts as downloaded', () => {
  it('refuses a collection where nothing is downloadable rather than calling it ready', async () => {
    // Every entry a draft: the manifest would be empty, trivially "complete", and would sit in the
    // list saying "Available offline · 0 audios" while occupying one of the ten slots.
    releases.set('draft', { trackId: 'draft', release: { version: 0, assets: { hasCompressed: true }, metadata: {} }, hydration: {} });

    await expect(library.downloadCollection(collection(['draft'], 'c1'))).rejects.toMatchObject({
      reason: 'nothing-downloadable',
    });
    expect(await library.readCollectionOfflineStatus('c1')).toBeNull();
  });

  it('does not call a collection ready when bytes were fetched but the store refused them', async () => {
    // The identity goes mid-download, so the cache generation moves and every remaining write is
    // refused. A run that folded "not stored" into a zero-byte success finished reporting itself
    // complete — and recorded pins on entries that had none.
    releases.set('t1', release('t1'));
    releases.set('t2', release('t2'));

    let openTheGate;
    const gate = new Promise((r) => { openTheGate = r; });
    let seen = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url, init) => {
      if (isSizeProbe(init)) return realFetch(url, init);
      seen += 1;
      if (seen === 2) await gate;
      return realFetch(url, init);
    }) as unknown as typeof fetch;

    const run = library.downloadCollection(collection(['t1', 't2'], 'c1')).catch((e) => e);
    while (seen < 2) await new Promise((r) => setTimeout(r, 5));

    // Bump the generation behind the running download's back.
    await cacheStore.clearAudioCache();
    openTheGate!();
    await run;

    const status = (await library.readCollectionOfflineStatus('c1'))!;
    expect(status.state).toBe('partial');
    globalThis.fetch = realFetch;
  });

  it('reports the collection size, not the bytes the last run happened to transfer', async () => {
    releases.set('t1', release('t1'));
    await library.downloadCollection(collection(['t1'], 'first'));
    const firstSize = (await library.readCollectionOfflineStatus('first'))!.bytes;
    expect(firstSize).toBe(10 * MB);

    // A second collection over the same track fetches NOTHING — everything is already present.
    const before = fetched.length;
    await library.downloadCollection(collection(['t1'], 'second'));
    expect(fetched.length).toBe(before);

    // It still occupies 10 MB, and must say so rather than "0 MB".
    expect((await library.readCollectionOfflineStatus('second'))!.bytes).toBe(10 * MB);
  });
});

describe('the availability snapshot', () => {
  it('drops a key whose bytes are gone, so playback is not forced to buffer a lost file', async () => {
    const { isTrackDownloadedSync } = await import('../../src/offline/offlineAvailability');
    releases.set('t1', release('t1'));
    await library.downloadCollection(collection(['t1'], 'c1'));
    expect(isTrackDownloadedSync({ trackId: 't1', version: 1 })).toBe(true);

    // The browser reclaims Cache Storage and leaves IndexedDB alone — the pin row survives.
    const bucket = await globalThis.caches.open(cacheStore.AUDIO_CACHE_NAME);
    (bucket as unknown as FakeBucket).entries.clear();
    await library.refreshOfflineSnapshot();

    expect(isTrackDownloadedSync({ trackId: 't1', version: 1 })).toBe(false);
  });
});

describe('a change of identity', () => {
  it('abandons a run in flight instead of letting it write into the next person\'s library', async () => {
    releases.set('t1', release('t1'));
    let releaseHang;
    hangUntil = new Promise((r) => { releaseHang = r; });

    const run = library.downloadCollection(collection(['t1'], 'c1'));
    await new Promise((r) => setTimeout(r, 0));

    // Somebody else signs in.
    library.invalidateOfflineRuns();
    releaseHang!();
    await run.catch(() => {});

    // Nothing of the abandoned run may be left claiming to be downloaded.
    const status = await library.readCollectionOfflineStatus('c1');
    expect(status === null || status.state === 'partial').toBe(true);
    expect((await cacheStore.readPinnedCacheEntries()).size).toBe(0);
  });

  it('files nothing under the person who arrived while the download was still resolving', async () => {
    // Not every path that changes who the library belongs to aborts the runs in flight: a boot that
    // resolves a viewer reconciles the owner row on its own, and the epoch never moves. So the
    // hydration requests are answered for A, the person here becomes B, and the two writes that
    // follow each look up the owner row again, wait for B's reconcile, and stamp B on A's download —
    // A's manifest, and the release payloads the server personalized for A. The owner is settled
    // once at the start of the run instead, and a write for anybody else is refused.
    await store.reconcileOfflineLibraryOwner('uid-A');

    const personalized = release('t1');
    personalized.release.metadata = { effectiveSettings: { sync: { trackBpm: 137 } } };
    releases.set('t1', personalized);

    let releaseHang;
    hangUntil = new Promise((r) => { releaseHang = r; });
    const run = library.downloadCollection(collection(['t1'], 'c1'));
    await new Promise((r) => setTimeout(r, 0));

    // Somebody else arrives. Nothing aborts the run — this is the reconcile a boot does.
    store.expectOwnerReconcile();
    await store.reconcileOfflineLibraryOwner('uid-B', { identityEstablished: true });
    releaseHang!();
    await run.catch(() => {});

    // B has no collection they never downloaded, and no release row carrying A's tempo.
    expect(await store.listDownloadedCollections()).toHaveLength(0);
    expect(await store.readStoredRelease('track:t1:version:1')).toBeNull();
    // The pins the abandoned run took are handed back rather than left with nothing to release them.
    expect((await cacheStore.readPinnedCacheEntries()).size).toBe(0);

    // And nothing was quietly written into A's library either — the run wrote nowhere.
    await store.reconcileOfflineLibraryOwner('uid-A', { identityEstablished: true });
    expect(await store.listDownloadedCollections()).toHaveLength(0);
  });

  it('refuses to start at all when it cannot even find out whose download it is', async () => {
    // The owner is captured once and every write carries it, but a capture that came back with
    // nothing left every one of those writes unguarded — and `null` has one cause only: a library
    // that would not open. The bucket opens perfectly well on its own, so the run went on to pin
    // bytes into it that no manifest could possibly record.
    releases.set('t1', release('t1'));
    const realOpen = globalThis.indexedDB.open.bind(globalThis.indexedDB);
    globalThis.indexedDB.open = (name, version) => {
      if (name === 'orbiters-offline-library') throw new Error('the library will not open');
      return realOpen(name, version);
    };

    const outcome = await library.downloadCollection(collection(['t1'], 'c1')).catch((error) => error);
    globalThis.indexedDB.open = realOpen;

    expect(outcome).toBeInstanceOf(Error);
    expect((await cacheStore.readPinnedCacheEntries()).size).toBe(0);
  });

  it('hands back the pins it took when the ABORT is the identity change', async () => {
    // Signing out bumps the epoch and aborts the controller in one gesture, so the fetch in flight
    // rejects with a plain `AbortError` while the person here is already somebody else. Read as an
    // ordinary interruption, the run took the "write down what you pinned and stop" path — and that
    // write was refused for naming the person who had just left. Every pin the run had raised was
    // left with nothing recording it: bytes that can never be evicted and never be freed.
    await store.reconcileOfflineLibraryOwner('uid-A');
    releases.set('t1', release('t1'));
    releases.set('t2', release('t2'));

    let openTheGate;
    const gate = new Promise((r) => { openTheGate = r; });
    let seen = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url, init) => {
      if (isSizeProbe(init)) return realFetch(url, init);
      seen += 1;
      if (seen < 2) return realFetch(url, init);
      await gate;
      // What a real fetch does when its signal is aborted while it is in flight.
      const aborted = new Error('The download was aborted.');
      aborted.name = 'AbortError';
      throw aborted;
    }) as unknown as typeof fetch;

    const run = library.downloadCollection(collection(['t1', 't2'], 'c1')).catch((error) => error);
    while (seen < 2) await new Promise((r) => setTimeout(r, 5));
    expect((await cacheStore.readPinnedCacheEntries()).size).toBe(1);

    library.invalidateOfflineRuns();
    await somebodyElseArrives('uid-B');
    openTheGate!();
    await run;
    globalThis.fetch = realFetch;

    expect((await cacheStore.readPinnedCacheEntries()).size).toBe(0);
  });

  it('abandons a run whose settle write is refused, instead of reporting it done', async () => {
    // The last owner check a run makes is before the settle, and the settle then measures and
    // writes. An identity that changes across those awaits makes the write vanish — and answered
    // with the same `null` an absent manifest gives, the run resolved as though it had settled,
    // its pins raised and named by nothing.
    await store.reconcileOfflineLibraryOwner('uid-A');
    releases.set('t1', release('t1'));

    // Armed once every byte is in: the next sweep of the ledger is the settle's own measurement.
    let fetched = false;
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url, init) => {
      const response = await realFetch(url, init);
      fetched = true;
      return response;
    }) as unknown as typeof fetch;
    const proto = await withRawDb((db: IDBDatabase) =>
      Object.getPrototypeOf(db.transaction('meta', 'readonly').objectStore('meta')));
    let arrived;
    const unhook = whenLedgerIs(proto, 'getAll', () => fetched, () => {
      arrived = somebodyElseArrives('uid-B');
    });

    const outcome = await library.downloadCollection(collection(['t1'], 'c1')).catch((error) => error);
    unhook();
    globalThis.fetch = realFetch;
    await arrived;

    expect(outcome).toBeInstanceOf(Error);
    expect(outcome.name).toBe('StaleIdentityError');
    // And the pins it took went back, because nothing was left to record them.
    expect((await cacheStore.readPinnedCacheEntries()).size).toBe(0);
  });

  it('never leaves a manifest naming a version whose pins it has already released', async () => {
    // A complete run releases the pins of the versions it has superseded. Doing that BEFORE the
    // manifest write meant an identity landing in between took the write away and left the release
    // standing: A's manifest naming bytes whose refcount had already been dropped, with nothing to
    // take them back. So the write goes first and nothing destructive happens until it has landed.
    await store.reconcileOfflineLibraryOwner('uid-A');
    releases.set('t1', release('t1'));
    await library.downloadCollection(collection(['t1'], 'c1'));
    const [supersededKey] = (await store.readDownloadedCollection('c1'))!.pinnedKeys!;

    // A newer release of the same track: a new version is a new key, so the old key goes stale.
    const newer = release('t1');
    newer.release.version = 2;
    releases.set('t1', newer);

    // Somebody else arrives at the exact moment the run reaches for the superseded pin.
    const proto = await withRawDb((db: IDBDatabase) =>
      Object.getPrototypeOf(db.transaction('meta', 'readonly').objectStore('meta')));
    let arrived;
    const unhook = whenLedgerIs(proto, 'get', (key) => key === supersededKey, () => {
      arrived = somebodyElseArrives('uid-B');
    });

    await library.downloadCollection(collection(['t1'], 'c1')).catch(() => {});
    unhook();
    await arrived;

    await store.reconcileOfflineLibraryOwner('uid-A', { identityEstablished: true });
    const manifest = (await store.readDownloadedCollection('c1'))!;
    const pinned = await cacheStore.readPinnedCacheEntries();
    for (const key of manifest.pinnedKeys!) expect(pinned.has(key)).toBe(true);
  });

  it('does not settle one person\'s run onto another person\'s manifest', async () => {
    // The last write a run makes is the one that records its PINS. Landing it on the manifest the
    // arriving person holds for the same collection hands them refcounts they never raised — and
    // their next removal releases them out from under the person who did, taking a downloaded
    // track away from a collection that still wants it.
    releases.set('t1', release('t1'));
    releases.set('t2', release('t2'));

    await store.reconcileOfflineLibraryOwner('uid-B');
    await library.downloadCollection(collection(['t1'], 'c1'));
    const before = (await store.readDownloadedCollection('c1'))!;

    // A starts their own download of a collection with the same id, and it stops on the first byte.
    await store.reconcileOfflineLibraryOwner('uid-A');
    let openTheGate;
    const gate = new Promise((r) => { openTheGate = r; });
    const realFetch = globalThis.fetch;
    let armed = true;
    globalThis.fetch = vi.fn(async (url) => {
      if (armed) {
        armed = false;
        await gate;
      }
      return realFetch(url);
    }) as unknown as typeof fetch;

    const run = library.downloadCollection(collection(['t2'], 'c1'));
    while (armed) await new Promise((r) => setTimeout(r, 5));

    // B is back — the reconcile a boot does, which aborts nothing.
    store.expectOwnerReconcile();
    await store.reconcileOfflineLibraryOwner('uid-B', { identityEstablished: true });
    openTheGate!();
    await run.catch(() => {});
    globalThis.fetch = realFetch;

    const after = (await store.readDownloadedCollection('c1'))!;
    expect(after.pinnedKeys).toEqual(before.pinnedKeys);
    expect(after.assetCount).toBe(before.assetCount);
  });
});
