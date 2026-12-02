// A downloaded collection belongs to the person who downloaded it, and stays until they remove it.
// Nothing empties on sign-out, nothing empties when somebody else signs in — two people sharing a
// browser each keep their own library and each see only their own.
//
// So the owner is on the MANIFEST, and the meta row only says whose library to show. Which makes
// the store's job here a filter rather than a broom, and these cover the difference: what a change
// of identity hides, what it must never delete, and how manifests stored before any of this
// existed are given the owner they have been standing for.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';


import { IDBFactory } from 'fake-indexeddb';

let store: typeof import('../../src/offline/offlineLibraryStore');

async function seedCollection(collectionId: string) {
  await store.writeDownloadedCollection({
    collectionId,
    name: collectionId,
    entries: [],
    releaseKeys: ['track:t1:version:1'],
    downloadedAt: Date.now(),
    state: 'ready',
  });
  await store.writeStoredReleases([{ key: 'track:t1:version:1', payload: { release: {} } }]);
}

/**
 * The store's own database, opened directly and CLOSED again — a connection left open blocks the
 * next version upgrade, which in a test reads as an unexplained hang.
 */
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

/** Every manifest in the database, whoever owns it — what a filtered read is measured against. */
async function everyStoredCollection() {
  return withRawDb(
    (db: IDBDatabase) =>
      new Promise((resolve) => {
        const request = db.transaction('collections', 'readonly').objectStore('collections').getAll();
        request.onsuccess = () => resolve(request.result || []);
      }),
  );
}

const names = (rows: unknown) => (rows as { collectionId: string }[]).map((row) => row.collectionId).sort();

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  store = await import('../../src/offline/offlineLibraryStore');
});

afterEach(() => {
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
});

describe('a write refused because somebody else is here', () => {
  it('says so, rather than answering the way an absent manifest answers', async () => {
    // The patch is the write that records a download's PINS. Refusing it silently, with the same
    // `null` that means "there was no manifest to merge into", let a run whose pin record had been
    // thrown away read as a run that had merely finished — and every pin it raised was then left
    // with nothing naming it, which is a pin nothing can ever release.
    await store.reconcileOfflineLibraryOwner('uid-1');
    await seedCollection('coll-1');

    await store.reconcileOfflineLibraryOwner('uid-2');
    await expect(
      store.patchDownloadedCollection('coll-1', { state: 'partial' }, { expectedOwnerKey: 'uid:uid-1' }),
    ).rejects.toBeInstanceOf(store.StaleIdentityError);

    // The other silence still reads as a plain absence: this IS the person named, and there is
    // simply no manifest of theirs by that name.
    expect(
      await store.patchDownloadedCollection('nothing-here', { state: 'partial' }, { expectedOwnerKey: 'uid:uid-2' }),
    ).toBeNull();
  });

  it('leaves the manifest it was refused for exactly as it was', async () => {
    await store.reconcileOfflineLibraryOwner('uid-1');
    await seedCollection('coll-1');
    await store.reconcileOfflineLibraryOwner('uid-2');
    await store
      .patchDownloadedCollection('coll-1', { state: 'partial' }, { expectedOwnerKey: 'uid:uid-1' })
      .catch(() => {});

    await store.reconcileOfflineLibraryOwner('uid-1');
    expect((await store.readDownloadedCollection('coll-1'))!.state).toBe('ready');
  });
});

describe('two people, one browser', () => {
  it('shows each of them only their own downloads', async () => {
    await store.reconcileOfflineLibraryOwner('uid-1');
    await seedCollection('coll-1');

    await store.reconcileOfflineLibraryOwner('uid-2');
    expect(await store.listDownloadedCollections()).toHaveLength(0);

    await seedCollection('coll-2');
    expect(names(await store.listDownloadedCollections())).toEqual(['coll-2']);

    // And back. The first library was never touched — it was out of sight, not gone.
    await store.reconcileOfflineLibraryOwner('uid-1');
    expect(names(await store.listDownloadedCollections())).toEqual(['coll-1']);
  });

  it('keeps both libraries in the store, so neither is destroyed by the other arriving', async () => {
    await store.reconcileOfflineLibraryOwner('uid-1');
    await seedCollection('coll-1');
    await store.reconcileOfflineLibraryOwner('uid-2');
    await seedCollection('coll-2');

    expect(names(await everyStoredCollection())).toEqual(['coll-1', 'coll-2']);
  });

  it('lets both hold the SAME collection, each with their own manifest', async () => {
    // v1 keyed a manifest by collection alone, so the second download of a shared collection
    // overwrote the first person's copy — pins, state and all.
    await store.reconcileOfflineLibraryOwner('uid-1');
    await seedCollection('shared');
    await store.reconcileOfflineLibraryOwner('uid-2');
    await seedCollection('shared');

    expect(await everyStoredCollection()).toHaveLength(2);
    expect(names(await store.listDownloadedCollections())).toEqual(['shared']);
  });

  it('removes only the remover\'s copy', async () => {
    await store.reconcileOfflineLibraryOwner('uid-1');
    await seedCollection('shared');
    await store.reconcileOfflineLibraryOwner('uid-2');
    await seedCollection('shared');

    await store.deleteDownloadedCollection('shared');
    expect(await store.listDownloadedCollections()).toHaveLength(0);

    await store.reconcileOfflineLibraryOwner('uid-1');
    expect(names(await store.listDownloadedCollections())).toEqual(['shared']);
  });

  it('does not hand an anonymous visitor\'s library to the next account', async () => {
    await store.reconcileOfflineLibraryOwner(null);
    await seedCollection('coll-1');

    await store.reconcileOfflineLibraryOwner('uid-1');
    expect(await store.listDownloadedCollections()).toHaveLength(0);
    // Hidden from them, and still there for the visitor who downloaded it.
    expect(names(await everyStoredCollection())).toEqual(['coll-1']);
  });

  it('keeps the library when the same viewer returns', async () => {
    await store.reconcileOfflineLibraryOwner('uid-1');
    await seedCollection('coll-1');

    expect(await store.reconcileOfflineLibraryOwner('uid-1')).toBe(false);
    expect(names(await store.listDownloadedCollections())).toEqual(['coll-1']);
  });

  it('hides but never empties when the owner signs out and nobody replaces them', async () => {
    await store.reconcileOfflineLibraryOwner('uid-1');
    await seedCollection('coll-1');

    expect(await store.reconcileOfflineLibraryOwner(null)).toBe(true);
    expect(await store.listDownloadedCollections()).toHaveLength(0);
    expect(names(await everyStoredCollection())).toEqual(['coll-1']);
    // The release its offline boot needs is still here too — it belongs to that manifest.
    expect(await store.readStoredRelease('track:t1:version:1')).not.toBeNull();
  });
});

describe('downloads made before there were owners', () => {
  /**
   * A manifest as it was written before downloads had owners: no owner field at all.
   *
   * Seeded through the store's own database rather than its API, because the API cannot write one
   * any more — which is the point. The row is keyed the way the version upgrade re-keys a v1 row.
   */
  async function seedUnowned(collectionId: string) {
    // Let the module build the schema first, so the row lands in the real store. An unestablished
    // identity writes no owner row, which is what leaves the seeded entry genuinely unattributed.
    await store.reconcileOfflineLibraryOwner(null, { identityEstablished: false });
    await withRawDb(
      (db: IDBDatabase) =>
        new Promise((resolve) => {
          const tx = db.transaction('collections', 'readwrite');
          tx.objectStore('collections').put({
            recordId: `unowned|${collectionId}`,
            collectionId,
            name: collectionId,
            entries: [],
            downloadedAt: Date.now(),
            state: 'ready',
          });
          tx.oncomplete = resolve;
        }),
    );
  }

  it('are shown to whoever opens the library while nothing says whose they are', async () => {
    await seedUnowned('legacy');
    expect(names(await store.listDownloadedCollections())).toEqual(['legacy']);
    expect(await store.readDownloadedCollection('legacy')).not.toBeNull();
  });

  it('stay everybody\'s when they were met with no owner row at all', async () => {
    // The owner row a reconcile WRITES is not evidence about what was here before it. Without that
    // distinction the first person to sign in silently acquires downloads that predate them, and
    // the second person stops seeing what nothing says is not theirs.
    await seedUnowned('legacy');
    await store.reconcileOfflineLibraryOwner('uid-1');
    expect(names(await store.listDownloadedCollections())).toEqual(['legacy']);

    await store.reconcileOfflineLibraryOwner('uid-2');
    expect(names(await store.listDownloadedCollections())).toEqual(['legacy']);
  });

  it('are stamped with the owner row on the next reconcile, and then behave like any download', async () => {
    // An owner row that was ALREADY standing when the entry was met is evidence: it names who this
    // browser's library belonged to when the entry was stored.
    await store.reconcileOfflineLibraryOwner('uid-1');
    await seedUnowned('legacy');
    await store.reconcileOfflineLibraryOwner('uid-2');

    expect(await store.listDownloadedCollections()).toHaveLength(0);
    await store.reconcileOfflineLibraryOwner('uid-1');
    expect(names(await store.listDownloadedCollections())).toEqual(['legacy']);
  });

  it('are adopted rather than duplicated when the person here downloads them again', async () => {
    await seedUnowned('legacy');
    await seedCollection('legacy');

    expect(await everyStoredCollection()).toHaveLength(1);
    expect(names(await store.listDownloadedCollections())).toEqual(['legacy']);
  });
});

describe('stored releases', () => {
  it('are kept so an offline boot has a session to build from', async () => {
    await store.writeStoredReleases([{ key: 'track:t1:version:1', payload: { release: { version: 1 } } }]);

    expect(await store.readStoredRelease('track:t1:version:1')).toEqual({ release: { version: 1 } });
  });

  it('are not thinned when a default-pair copy writes the same release key', async () => {
    const key = 'orbiter:o1:version:4';
    await store.writeStoredReleases([{
      key,
      payload: {
        success: true,
        release: { version: 4, metadata: { orbiterId: 'o1', name: 'Full release' } },
        hydration: { dependency: { id: 'kept' } },
      },
    }]);

    await store.writeStoredReleases([{
      key,
      payload: { release: { version: 4, metadata: { orbiterId: 'o1' } } },
    }]);

    expect(await store.readStoredRelease(key)).toEqual({
      success: true,
      release: { version: 4, metadata: { orbiterId: 'o1', name: 'Full release' } },
      hydration: { dependency: { id: 'kept' } },
    });
  });

  it('survive a removal while another collection still names them', async () => {
    // A release is shared exactly as bytes are; dropping one because ONE collection left would take
    // it from the collection that still wants it.
    await seedCollection('coll-a');
    await seedCollection('coll-b');

    await store.deleteDownloadedCollection('coll-a');
    await store.pruneStoredReleases();

    expect(await store.readStoredRelease('track:t1:version:1')).not.toBeNull();
  });

  it('survive a removal while the OTHER person\'s collection still names them', async () => {
    // Pruning against the current person's list alone would delete the payload the other person's
    // downloaded collection boots from — a release is shared across people exactly as bytes are.
    await store.reconcileOfflineLibraryOwner('uid-1');
    await seedCollection('coll-a');
    await store.reconcileOfflineLibraryOwner('uid-2');
    await seedCollection('coll-b');

    await store.deleteDownloadedCollection('coll-b');
    await store.pruneStoredReleases();

    expect(await store.readStoredRelease('track:t1:version:1')).not.toBeNull();
  });

  it('are pruned once no collection names them', async () => {
    await seedCollection('coll-a');

    await store.deleteDownloadedCollection('coll-a');
    await store.pruneStoredReleases();

    expect(await store.readStoredRelease('track:t1:version:1')).toBeNull();
  });
});
