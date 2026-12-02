/**
 * @file tests/offline/offlineIdentityGuard.test.ts
 * @description That a boot never destroys a library, and never shows one to the wrong person.
 *
 * Downloads used to be per browser and emptied on any change of identity — which made an OFFLINE
 * boot, where nobody can be asked who is here, indistinguishable from a stranger arriving. Read
 * that way, the first boot with no connection deleted exactly what had been downloaded for it.
 *
 * Downloads are per person now and nothing is deleted at all: the owner is written on the manifest,
 * and a change of identity changes what is visible. So the reconcile has two jobs left, and these
 * hold both. It must move the "whose library is this" row only on real evidence — silence is not
 * somebody else arriving — and it must never, on any evidence, take a download away from the person
 * who made it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

type CacheStoreModule = typeof import('../../src/audio/playback/audioCacheStore');

/** The Map-backed stand-in for one Cache Storage bucket, as the tests look inside it. */
type FakeBucket = { entries: Map<string, unknown> };
import { IDBFactory } from 'fake-indexeddb';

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

let store: typeof import('../../src/offline/offlineLibraryStore');

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  installCacheShim();
  vi.resetModules();
  store = await import('../../src/offline/offlineLibraryStore');
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { caches?: unknown }).caches;
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
});

const manifest = (id: string) => ({ collectionId: id, kind: 'collection', name: id, entries: [], pinnedKeys: [] });

async function seedOwnedBy(uid: string | null) {
  await store.reconcileOfflineLibraryOwner(uid);
  await store.writeDownloadedCollection(manifest('c1'));
  expect(await store.listDownloadedCollections()).toHaveLength(1);
}

describe('a downloaded library and a change of identity', () => {
  it('shows nothing of it to a DIFFERENT person the server names', async () => {
    await seedOwnedBy('alice');
    expect(await store.reconcileOfflineLibraryOwner('bob', { identityEstablished: true })).toBe(true);
    expect(await store.listDownloadedCollections()).toHaveLength(0);
    // Hidden, not destroyed: it is still exactly where Alice left it.
    expect(await store.reconcileOfflineLibraryOwner('alice', { identityEstablished: true })).toBe(true);
    expect(await store.listDownloadedCollections()).toHaveLength(1);
  });

  it('shows nothing of it once the server says NOBODY is here — a signed-out shared machine', async () => {
    await seedOwnedBy('alice');
    expect(await store.reconcileOfflineLibraryOwner(null, { identityEstablished: true })).toBe(true);
    expect(await store.listDownloadedCollections()).toHaveLength(0);

    await store.reconcileOfflineLibraryOwner('alice', { identityEstablished: true });
    expect(await store.listDownloadedCollections()).toHaveLength(1);
  });

  it('SURVIVES a boot where nobody could be asked — the offline case', async () => {
    await seedOwnedBy('alice');
    const changed = await store.reconcileOfflineLibraryOwner(null, { identityEstablished: false });
    expect(changed).toBe(false);
    // The library is not merely undeleted: it is still the one on screen, which is the whole point
    // of a download surviving to a boot with no connection.
    expect(await store.listDownloadedCollections()).toHaveLength(1);
  });

  it('leaves the owner row alone when it could not be asked, so a later real boot still applies', async () => {
    await seedOwnedBy('alice');
    // Several offline boots in a row must not quietly re-own the library as anonymous.
    await store.reconcileOfflineLibraryOwner(null, { identityEstablished: false });
    await store.reconcileOfflineLibraryOwner(null, { identityEstablished: false });
    expect(await store.listDownloadedCollections()).toHaveLength(1);

    // Then somebody else really does sign in. The rule still applies — to what is SHOWN.
    expect(await store.reconcileOfflineLibraryOwner('bob', { identityEstablished: true })).toBe(true);
    expect(await store.listDownloadedCollections()).toHaveLength(0);
  });

  it('changes nothing for the same person re-verified as themselves', async () => {
    await seedOwnedBy('alice');
    expect(await store.reconcileOfflineLibraryOwner('alice', { identityEstablished: true })).toBe(false);
    expect(await store.listDownloadedCollections()).toHaveLength(1);
  });
});

describe('the gate two reconciles arm at once', () => {
  it('stays shut until as many reconciles have finished as were armed', async () => {
    // An embed swapping host tokens arms a second reconcile before the first has finished. With one
    // shared resolver the FIRST to finish opened the SECOND's gate, and a read in that window was
    // answered against an owner row the second reconcile had not written yet — one person's
    // collection names shown to another.
    await seedOwnedBy('alice');

    store.expectOwnerReconcile();
    store.expectOwnerReconcile();

    // One reconcile finishes. The newest gate is still somebody else's to open.
    await store.reconcileOfflineLibraryOwner('bob', { identityEstablished: true });

    let settled = false;
    const read = store.listDownloadedCollections().then((rows) => {
      settled = true;
      return rows;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(settled).toBe(false);

    // The second finishes, and only now may the read proceed.
    await store.reconcileOfflineLibraryOwner('alice', { identityEstablished: true });
    expect(await read).toHaveLength(1);
  });
});

describe('what the auth layer means by a null viewer', () => {
  it('calls an identity established only when it was actually answered', async () => {
    const auth = await import('../../src/auth/sessionAuth');
    // A uid is an answer.
    expect(auth.isIdentityEstablished({ uid: 'alice' })).toBe(true);
    // No uid and no latched "signed out" is silence, not an answer — which is what an offline
    // boot produces, and what must never be read as "somebody else is here".
    expect(auth.isIdentityEstablished(null)).toBe(false);
    expect(auth.isIdentityEstablished({})).toBe(false);
  });
});

describe('the second door — an embedded host swapping tokens', () => {
  it('treats a host token that did not work as silence, not as a new person', async () => {
    const auth = await import('../../src/auth/sessionAuth');
    // The embed path resolves a viewer the same way and must reach the same conclusion: a null
    // user after a failed/expired host token, or a Firebase CDN that would not load, is NOT
    // evidence that somebody else is here.
    expect(auth.isIdentityEstablished(null)).toBe(false);
    expect(auth.isIdentityEstablished({ uid: 'bob' })).toBe(true);
  });
});

describe('the audio bucket obeys the same rule', () => {
  async function pinned(cacheStore: CacheStoreModule, key: string) {
    const bucket = await globalThis.caches.open(cacheStore.AUDIO_CACHE_NAME);
    await bucket.put(key, { ok: true, status: 200, headers: new Headers({ 'content-length': '1024' }) } as Response);
    await cacheStore.noteAudioCachePlay(key, 1024);
    await cacheStore.pinCacheEntries([key]);
  }

  const keysIn = async (cacheStore: CacheStoreModule) => {
    const bucket = await globalThis.caches.open(cacheStore.AUDIO_CACHE_NAME);
    return [...(bucket as unknown as FakeBucket).entries.keys()];
  };

  it('keeps the bytes when nobody could be asked who is here', async () => {
    const cacheStore = await import('../../src/audio/playback/audioCacheStore');
    await cacheStore.reconcileAudioCacheOwner('alice');
    // An offline boot: the uid reads null because there was no server to ask.
    const changed = await cacheStore.reconcileAudioCacheOwner(null, { identityEstablished: false });
    expect(changed).toBe(false);
  });

  it('keeps DOWNLOADED bytes even when the server says somebody else is here', async () => {
    const cacheStore = await import('../../src/audio/playback/audioCacheStore');
    await cacheStore.reconcileAudioCacheOwner('alice');
    await pinned(cacheStore, '/audio?key=alices-download');

    expect(await cacheStore.reconcileAudioCacheOwner('bob', { identityEstablished: true })).toBe(true);
    // Bob cannot see it — that is the library store's filter — but it is still on the disk, so
    // Alice's collection still plays the next time she is here.
    expect(await keysIn(cacheStore)).toEqual(['/audio?key=alices-download']);
  });
});
