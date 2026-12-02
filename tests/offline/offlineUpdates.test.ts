/**
 * @file tests/offline/offlineUpdates.test.ts
 * @description Downloading again from the library page — checking for a newer release, and taking
 * one.
 *
 * The rule these hold is the store's oldest one: a newer release is REPORTED, never applied. A
 * check that quietly re-downloaded would swap bytes somebody asked to keep for bytes they did not,
 * which is the single thing this whole feature is built to avoid.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

function installCacheShim() {
  const buckets = new Map<string, unknown>();
  const asKey = (k: unknown) => (typeof k === 'string' ? k : String((k as { url?: string } | null)?.url));
  globalThis.caches = {
    async open(name: string) {
      if (!buckets.has(name)) {
        const entries = new Map<string, unknown>();
        buckets.set(name, {
          entries,
          async match(k: string) { return entries.get(asKey(k)); },
          async put(k: string, v: unknown) { entries.set(asKey(k), v); },
          async delete(k: string) { return entries.delete(asKey(k)); },
          async keys() { return [...entries.keys()].map((url) => ({ url })); },
        });
      }
      return buckets.get(name);
    },
    async delete(name: string) { return buckets.delete(name); },
  } as unknown as CacheStorage;
}

let updates: typeof import('../../src/offline/offlineUpdates');
let store: typeof import('../../src/offline/offlineLibraryStore');

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  installCacheShim();
  if (!globalThis.navigator) (globalThis as { navigator?: object }).navigator = {};
  Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, value: true });
  vi.resetModules();
  store = await import('../../src/offline/offlineLibraryStore');
  updates = await import('../../src/offline/offlineUpdates');
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { caches?: unknown }).caches;
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
});

async function seed(id: string, trackVersion: number, extra = {}) {
  await store.writeDownloadedCollection({
    collectionId: id, kind: 'collection', name: id, pinnedKeys: [],
    entries: [{ voiceId: 'v1', trackId: 't1', trackVersion, audio: [], assets: [] }],
    ...extra,
  });
}

/**
 * The live version of a track, which is the only place this answer actually exists.
 *
 * Two earlier versions of these tests fabricated a version onto the COLLECTION payload — first as a
 * flat `trackVersion`, then as a `hydrated.release`. Neither is returned by the real endpoint
 * (`?hydrationLevel=1` is cards only), so the check passed here and reported "no update" for every
 * real collection. A fixture kinder than production is worse than no fixture at all.
 */
const liveAt = (version: number) => async () => version;

describe('checking for a newer release', () => {
  it('marks a collection whose track has moved on', async () => {
    await seed('c1', 1);
    expect(await updates.checkForCollectionUpdates({ fetchTrackVersion: liveAt(2) })).toBe(1);
    expect((await store.readDownloadedCollection('c1'))!.updateAvailable).toBe(true);
  });

  it('does NOT download anything — it only writes a flag', async () => {
    await seed('c1', 1);
    const fetched: unknown[] = [];
    globalThis.fetch = vi.fn(async (u) => { fetched.push(String(u)); return { ok: true }; }) as unknown as typeof fetch;
    await updates.checkForCollectionUpdates({ fetchTrackVersion: liveAt(2) });
    expect(fetched).toHaveLength(0);
    // The pinned version is untouched: the stored copy is still exactly what was asked for.
    expect((await store.readDownloadedCollection('c1'))!.entries![0].trackVersion).toBe(1);
    delete (globalThis as { fetch?: unknown }).fetch;
  });

  it('CLEARS the mark when the collection is no longer behind', async () => {
    await seed('c1', 2, { updateAvailable: true });
    expect(await updates.checkForCollectionUpdates({ fetchTrackVersion: liveAt(2) })).toBe(0);
    // A flag that only ever goes on is a flag nobody trusts.
    expect((await store.readDownloadedCollection('c1'))!.updateAvailable).toBe(false);
  });

  it('checks every collection even when one of them fails', async () => {
    await seed('c1', 1);
    await seed('c2', 1);
    let calls = 0;
    const flaky = async () => {
      calls += 1;
      return 5;
    };
    expect(await updates.checkForCollectionUpdates({ fetchTrackVersion: flaky })).toBe(2);
    // Both collections hold track t1, and it is asked about ONCE.
    expect(calls).toBe(1);
  });

  it('says nothing about a track it could not ask about', async () => {
    await seed('c1', 1, { updateAvailable: false });
    const boom = async () => { throw new Error('unreachable'); };
    expect(await updates.checkForCollectionUpdates({ fetchTrackVersion: boom })).toBe(0);
    const after = (await store.readDownloadedCollection('c1'))!;
    expect(after.updateAvailable).toBe(false);
    expect(after.entries![0].trackVersion).toBe(1);
  });

  it('does not even try with no connection', async () => {
    Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, value: false });
    await seed('c1', 1);
    const fetchTrackVersion = vi.fn();
    expect(await updates.checkForCollectionUpdates({ fetchTrackVersion })).toBe(0);
    expect(fetchTrackVersion).not.toHaveBeenCalled();
  });
});

describe('whether the online-only actions are offered', () => {
  it('follows the browser, and assumes yes when it cannot say', () => {
    Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, value: false });
    expect(updates.canReachNetwork()).toBe(false);
    Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, value: true });
    expect(updates.canReachNetwork()).toBe(true);
  });
});

describe('an update that goes wrong', () => {
  it('puts the working copy back rather than leaving a broken one', async () => {
    vi.resetModules();
    const lib = await import('../../src/offline/offlineLibrary');
    const st = await import('../../src/offline/offlineLibraryStore');
    const up = await import('../../src/offline/offlineUpdates');

    await st.writeDownloadedCollection({
      collectionId: 'c1', kind: 'collection', name: 'good', state: st.DOWNLOAD_STATE.READY,
      entries: [{ voiceId: 'v1', trackId: 't1', trackVersion: 1, audio: [], assets: [] }],
      pinnedKeys: [], bytes: 100,
    });

    // The replacement download cannot complete.
    vi.spyOn(lib, 'downloadCollection').mockResolvedValue({
      collectionId: 'c1', state: st.DOWNLOAD_STATE.PARTIAL, entries: [],
    });

    const result = await up.updateDownloadedCollection('c1', {
      fetchCollection: async () => ({ name: 'new', roster: [{ trackId: 't1' }] }),
    }).catch(() => null);

    const after = (await st.readDownloadedCollection('c1'))!;
    // The old, playable manifest is still what is stored — and it still says an update is waiting.
    expect(after.name).toBe('good');
    expect(after.state).toBe(st.DOWNLOAD_STATE.READY);
    expect(after.updateAvailable).toBe(true);
    expect(result?.name ?? after.name).toBe('good');
  });

  it('passes the whole mixed roster back to the download path', async () => {
    vi.resetModules();
    const lib = await import('../../src/offline/offlineLibrary');
    const st = await import('../../src/offline/offlineLibraryStore');
    const up = await import('../../src/offline/offlineUpdates');
    await st.writeDownloadedCollection({
      collectionId: 'c1', state: st.DOWNLOAD_STATE.READY, entries: [], pinnedKeys: [],
    });
    let received;
    vi.spyOn(lib, 'downloadCollection').mockImplementation(async (collection) => {
      received = collection.roster;
      return { collectionId: 'c1', state: st.DOWNLOAD_STATE.READY };
    });
    const roster = [
      { entityType: 'track', trackId: 't1' },
      { entityType: 'orbiter', orbiterId: 'o1' },
      { entityType: 'world', entangledWorldId: 'w1' },
    ];

    await up.updateDownloadedCollection('c1', { fetchCollection: async () => ({ roster }) });

    expect(received).toEqual(roster);
  });
});

/**
 * The gap that sent people the long way round: a collection that GAINED tracks said nothing.
 *
 * The version check above only ever asks about tracks the manifest already names, so a track added
 * to a collection after it was downloaded is a track nothing asks about — the download went on
 * reporting itself up to date, and the only way to get the new audio was to remove it and download
 * it again. This asks the roster instead, which is also the cheaper question: one request per
 * COLLECTION against the cards-only hydration, not one per distinct track.
 */
describe('checking whether the roster moved', () => {
  const rosterOf = (...trackIds: string[]) => async () => ({ roster: trackIds.map((trackId) => ({ trackId })) });

  it('marks a collection that gained a track', async () => {
    await seed('c1', 1);
    expect(await updates.checkForRosterChanges({ fetchCollection: rosterOf('t1', 't2') })).toBe(1);
    const stored = (await store.readDownloadedCollection('c1'))!;
    expect(stored.addedTrackCount).toBe(1);
  });

  it('marks a collection that lost a track', async () => {
    await seed('c1', 1);
    expect(await updates.checkForRosterChanges({ fetchCollection: rosterOf() })).toBe(1);
    // Its bytes are still held for an entry the roster no longer has; updating is what releases them.
    expect((await store.readDownloadedCollection('c1'))!.removedTrackCount).toBe(1);
  });

  it('notices added and removed orbiters and worlds', async () => {
    await seed('c1', 1, {
      entries: [
        { voiceId: 'vo', entityType: 'orbiter', orbiterId: 'o-old', audio: [], assets: [] },
        { voiceId: 'vw', entityType: 'world', entangledWorldId: 'w1', audio: [], assets: [] },
      ],
    });
    const fetchCollection = async () => ({ roster: [
      { entityType: 'orbiter', orbiterId: 'o-new' },
      { entityType: 'world', entangledWorldId: 'w1' },
    ] });

    expect(await updates.checkForRosterChanges({ fetchCollection })).toBe(1);
    const stored = (await store.readDownloadedCollection('c1'))!;
    expect(stored.addedTrackCount).toBe(1);
    expect(stored.removedTrackCount).toBe(1);
  });

  it('says nothing when the roster is the one that was downloaded', async () => {
    await seed('c1', 1);
    expect(await updates.checkForRosterChanges({ fetchCollection: rosterOf('t1') })).toBe(0);
  });

  // A track the download SKIPPED was there and could not be stored — a draft, or a card that is not
  // a recording. Counting it would leave the collection permanently claiming an update that
  // updating cannot resolve.
  it('does not count a track the download skipped as newly added', async () => {
    await seed('c1', 1, { skippedTrackIds: ['t2'] });
    expect(await updates.checkForRosterChanges({ fetchCollection: rosterOf('t1', 't2') })).toBe(0);
    expect((await store.readDownloadedCollection('c1'))!.addedTrackCount).toBe(0);
  });

  it('CLEARS the count when the change has been taken', async () => {
    await seed('c1', 1, { addedTrackCount: 3 });
    expect(await updates.checkForRosterChanges({ fetchCollection: rosterOf('t1') })).toBe(0);
    expect((await store.readDownloadedCollection('c1'))!.addedTrackCount).toBe(0);
  });

  it('fetches nothing — it only writes counts', async () => {
    await seed('c1', 1);
    const fetched: unknown[] = [];
    globalThis.fetch = vi.fn(async (u) => { fetched.push(String(u)); return { ok: true }; }) as unknown as typeof fetch;
    await updates.checkForRosterChanges({ fetchCollection: rosterOf('t1', 't2') });
    expect(fetched).toHaveLength(0);
    delete (globalThis as { fetch?: unknown }).fetch;
  });

  it('leaves the others alone when one collection cannot be reached', async () => {
    await seed('c1', 1);
    await seed('c2', 1);
    const fetchCollection = async (id: string) => {
      if (id === 'c1') throw new Error('archived');
      return { roster: [{ trackId: 't1' }, { trackId: 't9' }] };
    };
    expect(await updates.checkForRosterChanges({ fetchCollection })).toBe(1);
    expect((await store.readDownloadedCollection('c1'))!.addedTrackCount ?? 0).toBe(0);
    expect((await store.readDownloadedCollection('c2'))!.addedTrackCount).toBe(1);
  });
});
