/**
 * @file tests/offline/offlineColdBoot.test.ts
 * @description What `?collection=<id>` resolves to once a collection can be downloaded.
 *
 * The behaviour under test is a change of meaning, not a fallback: the address used to mean "fetch
 * the roster" and now means "read the stored manifest, and fetch only when none is stored". So the
 * assertions are mostly about what did NOT happen — the fetch that was not made, the write that was
 * refused, the version that was not silently swapped for a newer one.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { StoredManifest } from '../../src/offline/offlineLibraryStore';

/** A roster item as these tests read it back. */
/** What a boot hands the app, as these tests read it. */
type BootData = { roster: Deep[]; permissions?: unknown; roomJoinCode?: unknown; roomShape?: unknown };

/** A level of a booted collection to look into. */
type Deep = { [key: string]: Deep };


/** The Map-backed stand-in for one Cache Storage bucket, as the tests look inside it. */
type FakeBucket = { entries: Map<string, unknown> };
import { IDBFactory } from 'fake-indexeddb';

const MB = 1024 * 1024;
let releases: Map<string, unknown>;

vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));
vi.mock('../../src/room/roomGrant', () => ({ getRoomGrantHeaders: () => ({}), getRoomGrantId: () => null }));
vi.mock('../../src/api/dataManager/loaders', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchTrackRelease: async (trackId: string) => {
    const found = releases.get(trackId);
    if (!found) throw new Error('track-not-found');
    return found;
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

function release(trackId: string, version = 1) {
  return {
    trackId,
    release: { version, assets: { hasCompressed: true }, images: null, metadata: {} },
    hydration: { orbiterRelease: { version: 3, metadata: {} }, worldRelease: { version: 7, metadata: {} } },
  };
}

const collection = (trackIds: string[], collectionId: string) => ({
  collectionId,
  name: collectionId,
  roster: trackIds.map((trackId: string) => ({ voiceId: `v-${trackId}`, itemId: `i-${trackId}`, trackId })),
});

let library: typeof import('../../src/offline/offlineLibrary');
let boot: typeof import('../../src/offline/offlineCollectionBoot');
let mode: typeof import('../../src/offline/offlineMode');
let cacheBuckets: Map<string, unknown>;

/** Say whether this browser thinks it has a link. `undefined` reads as online, as the code does. */
function setOnline(value: boolean) {
  Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, value });
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  cacheBuckets = installCacheShim();
  releases = new Map();
  if (!globalThis.navigator) (globalThis as { navigator?: object }).navigator = {};
  setOnline(true);
  Object.defineProperty(globalThis.navigator, 'storage', {
    configurable: true,
    value: { persist: async () => true, persisted: async () => true, estimate: async () => ({}) },
  });
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    async blob() { return new Blob([new Uint8Array(MB)]); },
  })) as unknown as typeof fetch;
  vi.resetModules();
  library = await import('../../src/offline/offlineLibrary');
  boot = await import('../../src/offline/offlineCollectionBoot');
  mode = await import('../../src/offline/offlineMode');
});

afterEach(() => {
  vi.restoreAllMocks();
  mode.resetOfflineModeForTests();
  delete (globalThis as { caches?: unknown }).caches;
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
  delete (globalThis as { fetch?: unknown }).fetch;
});

async function downloadOne(trackIds: string[], id: string) {
  for (const trackId of trackIds) releases.set(trackId, release(trackId));
  return library.downloadCollection(collection(trackIds, id));
}

describe('what a collection address resolves to', () => {
  it('fetches when nothing is stored — the network is still the answer for a collection nobody kept', async () => {
    const fetchOnline = vi.fn(async (id) => ({ collectionId: id, roster: [] }));
    const { source } = await boot.resolveCollectionForBoot('never-downloaded', { fetchOnline });
    expect(source).toBe('network');
    expect(fetchOnline).toHaveBeenCalledWith('never-downloaded');
  });

  // The bug this replaces: a downloaded collection booted its manifest whenever one existed, so it
  // was frozen at the roster it was downloaded with. Tracks added to the collection afterwards
  // never appeared, and the only way anybody found to see them was to delete the download.
  it('shows the collection as it IS when there is a connection, download or not', async () => {
    await downloadOne(['t1', 't2'], 'c1');
    const fetchOnline = vi.fn(async () => ({
      collectionId: 'c1',
      roster: [{ trackId: 't1' }, { trackId: 't2' }, { trackId: 't3-added-later' }],
      permissions: { canView: true, canEdit: true },
    }));

    const { collectionData, source } = await boot.resolveCollectionForBoot('c1', { fetchOnline });

    expect(source).toBe('network');
    expect((collectionData as unknown as BootData).roster.map((entry) => entry.trackId)).toContain('t3-added-later');
  });

  it('reads the manifest and does NOT fetch when there is no connection', async () => {
    await downloadOne(['t1', 't2'], 'c1');
    setOnline(false);
    const fetchOnline = vi.fn();

    const { collectionData, source } = await boot.resolveCollectionForBoot('c1', { fetchOnline });

    expect(source).toBe('offline');
    expect(fetchOnline).not.toHaveBeenCalled();
    expect((collectionData as unknown as BootData).roster.map((entry) => entry.trackId)).toEqual(['t1', 't2']);
  });

  it('pins the version on every roster entry, so the primed release is the one the voice asks for', async () => {
    await downloadOne(['t1'], 'c1');
    setOnline(false);
    const { collectionData } = await boot.resolveCollectionForBoot('c1', { fetchOnline: vi.fn() });

    // An unpinned request resolves `version: null`, seeds the live key, and misses the payload it
    // was just handed — which is a network fetch in a session that has no network.
    expect((collectionData as unknown as BootData).roster[0].trackVersion).toBe(1);
    expect((collectionData as unknown as BootData).roster[0].orbiterVersion).toBe(3);
    expect((collectionData as unknown as BootData).roster[0].entangledWorldVersion).toBe(7);
  });

  it('hands each entry the stored release, so nothing has to be hydrated over a network', async () => {
    await downloadOne(['t1'], 'c1');
    setOnline(false);
    const { collectionData } = await boot.resolveCollectionForBoot('c1', { fetchOnline: vi.fn() });
    expect((collectionData as unknown as BootData).roster[0].hydrated).toBeTruthy();
    expect((collectionData as unknown as BootData).roster[0].hydrated.release.version).toBe(1);
  });

  it('turns the session read-only when there is no connection', async () => {
    await downloadOne(['t1'], 'c1');
    setOnline(false);
    expect(mode.isOfflineReadOnly()).toBe(false);
    await boot.resolveCollectionForBoot('c1', { fetchOnline: vi.fn() });
    expect(mode.isOfflineReadOnly()).toBe(true);
  });

  it('does NOT turn read-only just because the collection was downloaded', async () => {
    // The bug this replaces: anyone who had downloaded a collection could no longer sign in, edit
    // or save on that URL for as long as the download existed — an owner locked out of their own
    // collection for having kept it.
    await downloadOne(['t1'], 'c1');
    await boot.resolveCollectionForBoot('c1', {
      fetchOnline: async () => ({ collectionId: 'c1', roster: [], permissions: { canView: true, canEdit: true } }),
    });
    expect(mode.isOfflineReadOnly()).toBe(false);
  });

  it('keeps the owner able to edit, because the server was still asked', async () => {
    await downloadOne(['t1'], 'c1');
    const { collectionData } = await boot.resolveCollectionForBoot('c1', {
      fetchOnline: async () => ({ collectionId: 'c1', roster: [], permissions: { canView: true, canEdit: true } }),
    });
    expect((collectionData as unknown as BootData).permissions).toEqual({ canView: true, canEdit: true });
  });

  it('refuses edit when nobody could be asked', async () => {
    await downloadOne(['t1'], 'c1');
    setOnline(false);
    const { collectionData } = await boot.resolveCollectionForBoot('c1', { fetchOnline: vi.fn() });
    expect((collectionData as unknown as BootData).permissions).toEqual({ canView: true, canEdit: false });
  });

  it('goes read-only when there was a link and it did not answer', async () => {
    await downloadOne(['t1'], 'c1');
    const { source } = await boot.resolveCollectionForBoot('c1', {
      fetchOnline: async () => { throw new Error('unreachable'); },
    });
    expect(source).toBe('offline');
    expect(mode.isOfflineReadOnly()).toBe(true);
  });

  it('does NOT go read-only when it fell back to the network', async () => {
    await boot.resolveCollectionForBoot('nope', { fetchOnline: async (id) => ({ collectionId: id, roster: [] }) });
    expect(mode.isOfflineReadOnly()).toBe(false);
  });
});

describe('a manifest that outlived its bytes', () => {
  it('falls back to the network rather than booting a collection that cannot play', async () => {
    await downloadOne(['t1'], 'c1');
    // The browser reclaimed the origin's storage. Nothing tells the page it happened.
    for (const bucket of cacheBuckets.values()) (bucket as unknown as FakeBucket).entries.clear();

    const fetchOnline = vi.fn(async (id) => ({ collectionId: id, roster: [] }));
    const { source } = await boot.resolveCollectionForBoot('c1', { fetchOnline });

    expect(source).toBe('network');
    expect(fetchOnline).toHaveBeenCalled();
  });

  it('takes the WHOLE collection from the network when only some tracks lost their bytes', async () => {
    await downloadOne(['t1', 't2'], 'c1');
    for (const bucket of cacheBuckets.values()) {
      for (const key of [...(bucket as FakeBucket).entries.keys()]) {
        if (key.includes('track%3At1') || key.includes('track:t1')) (bucket as unknown as FakeBucket).entries.delete(key);
      }
    }
    // A holed download is not the best answer when the network still has the missing tracks.
    const fetchOnline = vi.fn(async (id) => ({ collectionId: id, roster: [] }));
    const { source } = await boot.resolveCollectionForBoot('c1', { fetchOnline });
    expect(source).toBe('network');
    expect(fetchOnline).toHaveBeenCalled();
  });

  it('plays the surviving tracks when there is no connection to fill the holes', async () => {
    setOnline(false);
    await downloadOne(['t1', 't2'], 'c1');
    const status = (await library.readCollectionOfflineStatus('c1'))!;
    expect(status.state).toBe('ready');

    // Drop exactly one track's audio, leaving the other's alone.
    for (const bucket of cacheBuckets.values()) {
      for (const key of [...(bucket as FakeBucket).entries.keys()]) {
        if (key.includes('track%3At1') || key.includes('track:t1')) (bucket as unknown as FakeBucket).entries.delete(key);
      }
    }

    const { collectionData, source } = await boot.resolveCollectionForBoot('c1', { fetchOnline: vi.fn() });
    expect(source).toBe('offline');
    expect((collectionData as unknown as BootData).roster.map((entry) => entry.trackId)).toEqual(['t2']);
  });

  it('says so on the status rather than calling itself ready', async () => {
    await downloadOne(['t1'], 'c1');
    expect((await library.readCollectionOfflineStatus('c1'))!.evicted).toBe(false);

    for (const bucket of cacheBuckets.values()) (bucket as unknown as FakeBucket).entries.clear();
    const after = (await library.readCollectionOfflineStatus('c1'))!;
    expect(after.evicted).toBe(true);
    expect(after.playable).toBe(false);
    expect(after.state).toBe('partial');
  });
});

describe('a newer release seen online', () => {
  it('is reported, never applied — bytes somebody asked to keep are not swapped underneath them', () => {
    const manifest = { collectionId: 'c1', entries: [{ trackId: 't1', trackVersion: 1 }] };
    expect(hasUpdate(manifest, 2)).toBe(true);
    expect(hasUpdate(manifest, 1)).toBe(false);
  });

  it('does not call a track that LEFT the collection an update', () => {
    const manifest = { collectionId: 'c1', entries: [{ trackId: 't1', trackVersion: 1 }] };
    expect(boot.hasUpdateAvailable(manifest, { roster: [] })).toBe(false);
  });

  function hasUpdate(manifest: StoredManifest, liveVersion: number) {
    return boot.hasUpdateAvailable(manifest, { roster: [{ trackId: 't1', trackVersion: liveVersion }] });
  }
});

describe("a collection's own artwork", () => {
  it('is DOWNLOADED, not merely linked — a picture that is only a URL is not downloaded', async () => {
    const { manifestAssets, buildCollectionManifest } = await import('../../src/offline/collectionManifest');
    releases.set('t1', release('t1'));
    const manifest = await buildCollectionManifest({
      collectionId: 'c1',
      name: 'c1',
      coverImage: 'https://bucket.test/collections/c1/cover.jpg',
      roster: [{ voiceId: 'v-t1', trackId: 't1' }],
    });

    // It has to be in the list the download actually fetches, or the card draws a broken image on
    // the one occasion the library page is opened.
    const covers = manifestAssets(manifest).filter((a) => a.kind === 'collection-cover');
    expect(covers).toHaveLength(1);
    expect(covers[0].url).toBe('https://bucket.test/collections/c1/cover.jpg');
    expect(manifest.coverKey).toBe(covers[0].identity);
  });

  it('adds nothing when a collection has no artwork', async () => {
    const { manifestAssets, buildCollectionManifest } = await import('../../src/offline/collectionManifest');
    releases.set('t1', release('t1'));
    const manifest = await buildCollectionManifest({
      collectionId: 'c1', name: 'c1', coverImage: null, roster: [{ voiceId: 'v-t1', trackId: 't1' }],
    });
    expect(manifestAssets(manifest).filter((a) => a.kind === 'collection-cover')).toHaveLength(0);
    expect(manifest.coverKey).toBeNull();
  });

  it('is read from the bucket, never re-requested from the network', async () => {
    const { resolveCoverSrc } = await import('../../src/offline/offlineCoverSource');
    const { toCacheRequestUrl } = await import('../../src/offline/offlineKeys');
    const identity = 'cover:collection:https://bucket.test/c.jpg';

    const bucket = await caches.open('orbiters-audio-assets-v1');
    await bucket.put(toCacheRequestUrl(identity)!, new Response(new Blob(['bytes'])));
    globalThis.URL.createObjectURL = () => 'blob:stored-cover';

    const { src, fromCache } = await resolveCoverSrc(identity, 'https://bucket.test/c.jpg');
    expect(fromCache).toBe(true);
    expect(src).toBe('blob:stored-cover');
  });

  it('falls back to the remote URL for a download made before covers were kept', async () => {
    const { resolveCoverSrc } = await import('../../src/offline/offlineCoverSource');
    const { src, fromCache } = await resolveCoverSrc(null, 'https://bucket.test/old.jpg');
    expect(fromCache).toBe(false);
    expect(src).toBe('https://bucket.test/old.jpg');
  });
});

describe("the cards an offline boot draws", () => {
  it('carries exact stored release keys into page bindings, including legacy key shapes', () => {
    const manifest = {
      collectionId: 'c1',
      entries: [{
        trackId: 't1',
        trackVersion: 3,
        entangledWorldId: 'w1',
        entangledWorldVersion: 7,
        assets: [{
          kind: 'texture',
          url: 'https://herbarium.test/world.ktx2',
          key: 'https://local.test/__orbiters/audio-cache__?key=texture%3Ahttps%3A%2F%2Fherbarium.test%2Fworld.ktx2',
        }],
      }],
    };
    const data = boot.buildOfflineCollectionData(manifest as unknown as StoredManifest, new Map());
    expect(data.offlineAssetBindings).toEqual([{
      url: 'https://herbarium.test/world.ktx2',
      key: 'https://local.test/__orbiters/audio-cache__?key=texture%3Ahttps%3A%2F%2Fherbarium.test%2Fworld.ktx2',
      stored: true,
    }]);
  });

  it('keeps a stored texture binding even when an older entry lacks the derived world version', () => {
    const manifest = {
      collectionId: 'c1',
      entries: [{
        trackId: 't1',
        assets: [{
          kind: 'texture',
          url: 'https://herbarium.test/default/clouds/18-water-drops.ktx2',
          key: 'https://local.test/__orbiters/audio-cache__?key=texture%3Aworld%3Aw1%3Aversion%3A1%3Aclouds',
        }],
      }],
    };
    const data = boot.buildOfflineCollectionData(manifest as unknown as StoredManifest, new Map());
    expect(data.offlineAssetBindings).toEqual([{
      url: 'https://herbarium.test/default/clouds/18-water-drops.ktx2',
      key: 'https://local.test/__orbiters/audio-cache__?key=texture%3Aworld%3Aw1%3Aversion%3A1%3Aclouds',
      stored: true,
    }]);
  });

  it('carries each entry ARTWORK, not just a title', async () => {
    await downloadOne(['t1'], 'c1');
    const { readDownloadedCollection } = await import('../../src/offline/offlineLibraryStore');
    const manifest = (await readDownloadedCollection('c1'))!;

    // A download stores every track's cover. Handing the roster `image: null` anyway was the
    // difference between a drawer of cards and a drawer of letters.
    const entry = manifest.entries![0];
    const covers = new Map([[entry.voiceId, 'blob:cover-for-t1']]);
    const data = boot.buildOfflineCollectionData(manifest, new Map(), covers);
    expect(data.roster[0].image).toBe('blob:cover-for-t1');
  });

  it('falls back to no image when that track never had a cover', async () => {
    await downloadOne(['t1'], 'c1');
    const { readDownloadedCollection } = await import('../../src/offline/offlineLibraryStore');
    const manifest = await readDownloadedCollection('c1');
    const data = boot.buildOfflineCollectionData(manifest!, new Map(), new Map());
    expect(data.roster[0].image).toBeNull();
  });

  it('keeps the subtitle and the official mark the download recorded', async () => {
    for (const trackId of ['t1']) releases.set(trackId, release(trackId));
    const { buildCollectionManifest } = await import('../../src/offline/collectionManifest');
    const manifest = await buildCollectionManifest({
      collectionId: 'c1', name: 'c1', coverImage: null,
      roster: [{ voiceId: 'v-t1', trackId: 't1', title: 'T', subtitle: 'Bruna Guarnieri', isOfficial: true }],
    });
    const data = boot.buildOfflineCollectionData(manifest!, new Map(), new Map());
    expect(data.roster[0].subtitle).toBe('Bruna Guarnieri');
    expect(data.roster[0].isOfficial).toBe(true);
  });
});

describe('a room link', () => {
  it('is NEVER booted from a manifest, even for a collection that is downloaded', async () => {
    await downloadOne(['t1'], 'c1');
    // `?collection=<id>&room=<id>` resolves to this same boot. A room's card pool, join code, deck
    // shape, score and draw are minted onto the GRANT and returned only by the live read — none of
    // them exist in a manifest, so taking the stored path dealt the downloaded roster into a room
    // everybody else was playing differently.
    const fetchOnline = vi.fn(async (id) => ({
      collectionId: id, roster: [], roomJoinCode: 'ABCD', roomShape: { decks: 4, players: 2 },
    }));

    const { collectionData, source } = await boot.resolveCollectionForBoot('c1', {
      fetchOnline,
      allowStored: false,
    });

    expect(source).toBe('network');
    expect(fetchOnline).toHaveBeenCalled();
    expect((collectionData as unknown as BootData).roomJoinCode).toBe('ABCD');
    expect((collectionData as unknown as BootData).roomShape).toEqual({ decks: 4, players: 2 });
  });

  it('does not turn a room session read-only', async () => {
    await downloadOne(['t1'], 'c1');
    await boot.resolveCollectionForBoot('c1', {
      fetchOnline: async (id) => ({ collectionId: id, roster: [] }),
      allowStored: false,
    });
    expect(mode.isOfflineReadOnly()).toBe(false);
  });
});
