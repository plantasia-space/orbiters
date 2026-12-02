// A database that exists at the current version but cannot be READ is broken, not empty: the
// upgrade that would fix it never runs again, so every transaction fails for good. Two shapes reach
// that state — no object stores at all (an open abandoned mid-upgrade), and the current version
// number over the PREVIOUS key (a version bump seen without the migration behind it). Both must
// repair themselves, and the library's real version upgrade must carry its rows across.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

/** The library exactly as the previous version wrote it: one row per collection, keyed by its id. */
function createVersionOneLibrary(rows: Record<string, unknown>[] = []) {
  return new Promise<void>((resolve, reject) => {
    const request = globalThis.indexedDB.open('orbiters-offline-library', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('collections', { keyPath: 'collectionId' });
      db.createObjectStore('releases', { keyPath: 'key' });
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['collections', 'meta'], 'readwrite');
      for (const row of rows) tx.objectStore('collections').put(row);
      tx.objectStore('meta').put({ key: 'owner', uid: 'uid-1' });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    request.onerror = () => reject(request.error);
  });
}

/** The half-upgraded shape: the current version number, the previous key. Unreadable and unfixable. */
function createHalfUpgradedLibrary() {
  return new Promise<void>((resolve, reject) => {
    const request = globalThis.indexedDB.open('orbiters-offline-library', 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('collections', { keyPath: 'collectionId' });
      db.createObjectStore('releases', { keyPath: 'key' });
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['collections', 'releases', 'meta'], 'readwrite');
      tx.objectStore('collections').put({
        collectionId: 'stranded',
        name: 'Stranded',
        entries: [],
        // The record that must survive: bytes this collection is holding a pin on.
        pinnedKeys: ['/audio?key=held'],
      });
      tx.objectStore('releases').put({ key: 'track:t1:version:1', payload: { release: {} } });
      tx.objectStore('meta').put({ key: 'owner', uid: 'uid-1' });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    request.onerror = () => reject(request.error);
  });
}

function collectionsKeyPath() {
  return new Promise((resolve) => {
    const request = globalThis.indexedDB.open('orbiters-offline-library');
    request.onsuccess = () => {
      const db = request.result;
      const keyPath = db.transaction('collections', 'readonly').objectStore('collections').keyPath;
      db.close();
      resolve(keyPath);
    };
  });
}

/** Create the database at its real version with none of its stores — the damaged shape. */
function createEmptyDatabase(name: string, version: number) {
  return new Promise<void>((resolve, reject) => {
    const request = globalThis.indexedDB.open(name, version);
    request.onupgradeneeded = () => {
      // Deliberately create nothing.
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

function storeNames(name: string) {
  return new Promise((resolve) => {
    const request = globalThis.indexedDB.open(name);
    request.onsuccess = () => {
      const names = [...request.result.objectStoreNames];
      request.result.close();
      resolve(names);
    };
  });
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
});

afterEach(() => {
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
  vi.restoreAllMocks();
});

describe('the offline library database', () => {
  it('rebuilds itself when it opens with no stores', async () => {
    await createEmptyDatabase('orbiters-offline-library', 1);
    expect(await storeNames('orbiters-offline-library')).toEqual([]);

    const store = await import('../../src/offline/offlineLibraryStore');
    // Any read goes through the open, which is where the repair happens.
    await expect(store.listDownloadedCollections()).resolves.toEqual([]);

    expect(await storeNames('orbiters-offline-library')).toEqual(
      expect.arrayContaining(['collections', 'meta', 'releases']),
    );
  });

  it('carries a previous-version library across to the owner-keyed one', async () => {
    // The upgrade that had to be right: rows written when a manifest was keyed by collection alone
    // are re-keyed, not dropped. Until a reconcile says whose they are they belong to nobody, which
    // is what keeps them visible to the person who opens the library next.
    await createVersionOneLibrary([
      { collectionId: 'c1', name: 'Kept', entries: [], downloadedAt: 1 },
      { collectionId: 'c2', name: 'Also kept', entries: [], downloadedAt: 2 },
    ]);

    const store = await import('../../src/offline/offlineLibraryStore');
    const rows = await store.listDownloadedCollections();

    expect(rows.map((c) => c.collectionId).sort()).toEqual(['c1', 'c2']);
    expect(await collectionsKeyPath()).toBe('recordId');
    // And they are reachable one at a time, which is what a download control asks for.
    expect(await store.readDownloadedCollection('c1')).toMatchObject({ name: 'Kept' });
  });

  it('rebuilds a database left at the current version with the previous key', async () => {
    // Every lookup in such a database misses while `getAll` still returns rows — a download stores
    // its bytes and then vanishes. It cannot be migrated (its version is already current), so the
    // only way out is to rebuild it.
    await createHalfUpgradedLibrary();

    const store = await import('../../src/offline/offlineLibraryStore');
    await store.writeDownloadedCollection({ collectionId: 'c1', name: 'A', entries: [] });

    expect(await collectionsKeyPath()).toBe('recordId');
    expect(await store.readDownloadedCollection('c1')).toMatchObject({ name: 'A' });
    expect((await store.listDownloadedCollections()).map((c) => c.collectionId).sort())
      .toEqual(['c1', 'stranded']);
  });

  it('carries the stranded rows across rather than dropping their pins on the floor', async () => {
    // The rebuild must not throw the manifests away. A manifest is the only record of which bytes
    // it pinned, so discarding one leaves those pins raised with nothing left that could release
    // them — bytes that can never be evicted and never be freed.
    await createHalfUpgradedLibrary();

    const store = await import('../../src/offline/offlineLibraryStore');
    const kept = (await store.readDownloadedCollection('stranded'))!;

    expect(kept).toMatchObject({ name: 'Stranded' });
    expect(kept.pinnedKeys).toEqual(['/audio?key=held']);
    // The owner row came across too, so the next reconcile still knows whose library this was.
    expect(await store.readStoredRelease('track:t1:version:1')).not.toBeNull();
  });

  it('works normally afterwards', async () => {
    await createEmptyDatabase('orbiters-offline-library', 1);
    const store = await import('../../src/offline/offlineLibraryStore');

    await store.writeDownloadedCollection({ collectionId: 'c1', name: 'A', entries: [] });

    expect((await store.listDownloadedCollections()).map((c) => c.collectionId)).toEqual(['c1']);
  });
});

describe('the audio cache ledger', () => {
  it('rebuilds itself when it opens with no store', async () => {
    globalThis.caches = {
      async open() {
        const entries = new Map<string, unknown>();
        return {
          entries,
          async match(k: string) { return entries.get(k); },
          async put(k: string, v: unknown) { entries.set(k, v); },
          async delete(k: string) { return entries.delete(k); },
          async keys() { return [...entries.keys()].map((url) => ({ url })); },
        };
      },
      async delete() { return true; },
    } as unknown as CacheStorage;
    await createEmptyDatabase('orbiters-audio-cache', 1);
    expect(await storeNames('orbiters-audio-cache')).toEqual([]);

    const store = await import('../../src/audio/playback/audioCacheStore');
    await store.noteAudioCachePlay('/audio?key=a', 1024);

    expect(await storeNames('orbiters-audio-cache')).toContain('entries');
    delete (globalThis as { caches?: unknown }).caches;
  });
});
