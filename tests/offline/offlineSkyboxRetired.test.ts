/**
 * The scene draws the real sky now, from one small file, so downloads stored before that still hold
 * the painted skybox's faces and the texture catalogue that named it. These cover the one-time clean
 * out: the manifests forget them, each download's pins on them are released, and it runs once.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

const unpinCacheEntries = vi.fn(async (keys: string[]) => keys);
vi.mock('../../src/audio/playback/audioCacheStore', () => ({ unpinCacheEntries: (keys: string[]) => unpinCacheEntries(keys) }));

let store: typeof import('../../src/offline/offlineLibraryStore');

type Row = { assets?: { kind: string; key: string }[]; pinnedKeys?: string[]; skyboxId?: string };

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

function readCollections(): Promise<Row[]> {
  return withRawDb(
    (db) =>
      new Promise((resolve) => {
        const request = db.transaction('collections', 'readonly').objectStore('collections').getAll();
        request.onsuccess = () => resolve(request.result || []);
      }),
  );
}

/** A download from before the switch: its cover, the catalogue, two faces and an audio file. */
async function seedOldDownload(collectionId: string) {
  await store.readStoredRelease('nothing-is-stored-under-this');
  await withRawDb(
    (db) =>
      new Promise<void>((resolve) => {
        const tx = db.transaction('collections', 'readwrite');
        tx.objectStore('collections').put({
          recordId: `uid:uid-A|${collectionId}`,
          collectionId,
          ownerUid: 'uid-A',
          entries: [],
          downloadedAt: 1,
          state: 'ready',
          skyboxId: '001',
          assets: [
            { kind: 'collection-cover', key: 'k-cover' },
            { kind: 'catalogue', key: 'k-catalogue' },
            { kind: 'skybox', key: 'k-right' },
            { kind: 'skybox', key: 'k-left' },
          ],
          pinnedKeys: ['k-audio', 'k-cover', 'k-catalogue', 'k-right', 'k-left'],
        });
        tx.oncomplete = () => resolve();
      }),
  );
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  unpinCacheEntries.mockClear();
  vi.resetModules();
  store = await import('../../src/offline/offlineLibraryStore');
});

afterEach(() => {
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
});

describe('downloads that still hold the painted skybox', () => {
  it('forget its faces and the catalogue, and keep everything else', async () => {
    await seedOldDownload('c1');
    await store.reconcileOfflineLibraryOwner('uid-A');

    const [row] = await readCollections();
    expect(row.assets!.map((a) => a.kind)).toEqual(['collection-cover']);
    expect(row.pinnedKeys).toEqual(['k-audio', 'k-cover']);
    expect(row.skyboxId).toBeUndefined();
  });

  it('release each download’s own pins on them', async () => {
    await seedOldDownload('c1');
    await seedOldDownload('c2');
    await store.reconcileOfflineLibraryOwner('uid-A');

    expect(unpinCacheEntries).toHaveBeenCalledTimes(2);
    expect(unpinCacheEntries).toHaveBeenCalledWith(['k-catalogue', 'k-right', 'k-left']);
  });

  it('release on the next start what a failed release left held', async () => {
    await seedOldDownload('c1');
    unpinCacheEntries.mockRejectedValueOnce(new Error('ledger unavailable'));
    await store.reconcileOfflineLibraryOwner('uid-A');
    unpinCacheEntries.mockClear();

    await store.reconcileOfflineLibraryOwner('uid-A');

    expect(unpinCacheEntries).toHaveBeenCalledWith(['k-catalogue', 'k-right', 'k-left']);
  });

  it('are cleaned out once, not on every boot', async () => {
    await seedOldDownload('c1');
    await store.reconcileOfflineLibraryOwner('uid-A');
    unpinCacheEntries.mockClear();

    await seedOldDownload('c1');
    await store.reconcileOfflineLibraryOwner('uid-A');

    expect(unpinCacheEntries).not.toHaveBeenCalled();
    expect((await readCollections())[0].skyboxId).toBe('001');
  });
});
