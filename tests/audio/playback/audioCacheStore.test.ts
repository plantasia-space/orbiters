// The audio bucket used to grow without limit and outlive the session that filled it. These
// cover the two things that fixes: a cap that evicts least-recently-played first, and an owner
// that makes a change of identity drop what that identity's listening cached.
//
// What it does NOT drop is a PINNED entry. Those bytes are a collection somebody downloaded, and a
// download belongs to whoever made it until they remove it — a browser two people share holds both
// their libraries at once rather than one wiping the other's on the way in.
//
// Neither Cache Storage nor IndexedDB exists under vitest, so both are supplied here — a real
// IndexedDB from fake-indexeddb, and a Map-backed stand-in for the bucket, which only ever needs
// to open, match, put and delete.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const MB = 1024 * 1024;

/**
 * Enough of Cache Storage to be honest about the parts this module leans on: `keys()` hands back
 * request-shaped objects (the store matches ledger rows against `.url`), and a cached response
 * still carries the `content-length` it was fetched with (adoption sizes entries from it).
 */
function installCacheShim() {
  const buckets = new Map<Loose, Loose>();
  const asKey = (key: Loose) => (typeof key === 'string' ? key : String(key?.url));

  function createBucket() {
    const entries = new Map<Loose, Loose>();
    return {
      entries,
      async match(key: string) {
        return entries.get(asKey(key));
      },
      async put(key: string, response: Loose) {
        entries.set(asKey(key), response);
      },
      async delete(key: string) {
        return entries.delete(asKey(key));
      },
      async keys() {
        return [...entries.keys()].map((url) => ({ url }));
      },
    };
  }

  (globalThis as Loose).caches = {
    async open(name: string) {
      if (!buckets.has(name)) buckets.set(name, createBucket());
      return buckets.get(name);
    },
    async delete(name: string) {
      return buckets.delete(name);
    },
    async has(name: string) {
      return buckets.has(name);
    },
  };

  return buckets;
}

/**
 * A clock that never moves, on purpose. Real plays land inside the same millisecond all the time,
 * and the store has to keep them in play order anyway — freezing `Date.now()` is the only way to
 * prove that rather than lean on the wall clock to separate them.
 */
function installFrozenClock() {
  vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
}

let buckets: Loose;
let store: Loose;

function cachedResponse(bytes: Loose) {
  return { ok: true, status: 200, headers: new Headers({ 'content-length': String(bytes) }) } as Loose;
}

async function bucketKeys() {
  const bucket: Loose = await globalThis.caches.open(store.AUDIO_CACHE_NAME);
  return [...bucket.entries.keys()].sort();
}

async function seed(key: string, bytes: Loose) {
  const bucket = await globalThis.caches.open(store.AUDIO_CACHE_NAME);
  await bucket.put(key, cachedResponse(bytes));
  return store.noteAudioCachePlay(key, bytes, { maxBytes: 100 * MB });
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  buckets = installCacheShim();
  installFrozenClock();
  vi.resetModules();
  store = await import('../../../src/audio/playback/audioCacheStore');
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as Loose).caches;
  delete (globalThis as Loose).indexedDB;
});

describe('the play cache cap', () => {
  it('keeps everything while the total is under the cap', async () => {
    await seed('/audio?key=a', 30 * MB);
    await seed('/audio?key=b', 30 * MB);

    expect(await bucketKeys()).toEqual(['/audio?key=a', '/audio?key=b']);
  });

  it('drops the least recently played first when the cap is passed', async () => {
    await seed('/audio?key=a', 40 * MB);
    await seed('/audio?key=b', 40 * MB);
    const evicted = await seed('/audio?key=c', 40 * MB);

    expect(evicted).toEqual(['/audio?key=a']);
    expect(await bucketKeys()).toEqual(['/audio?key=b', '/audio?key=c']);
  });

  it('drops as many as it takes, still oldest first', async () => {
    await seed('/audio?key=a', 40 * MB);
    await seed('/audio?key=b', 40 * MB);
    const evicted = await seed('/audio?key=big', 90 * MB);

    expect(evicted).toEqual(['/audio?key=a', '/audio?key=b']);
    expect(await bucketKeys()).toEqual(['/audio?key=big']);
  });

  it('counts a replay as a play, so the track someone returns to survives', async () => {
    await seed('/audio?key=a', 40 * MB);
    await seed('/audio?key=b', 40 * MB);
    // `a` is heard again — it is now the newer of the two, and `b` is the one to go.
    await seed('/audio?key=a', 40 * MB);
    const evicted = await seed('/audio?key=c', 40 * MB);

    expect(evicted).toEqual(['/audio?key=b']);
    expect(await bucketKeys()).toEqual(['/audio?key=a', '/audio?key=c']);
  });

  it('keeps play order even when every play lands in the same millisecond', async () => {
    // The clock is frozen for the whole file, so these three share a wall-clock reading. If the
    // store leaned on it, index order would fall back to primary key — alphabetically `c` before
    // `x` before `y` — and eviction would take a newer entry than it should.
    await seed('/audio?key=y', 40 * MB);
    await seed('/audio?key=x', 40 * MB);
    const evicted = await seed('/audio?key=c', 40 * MB);

    expect(evicted).toEqual(['/audio?key=y']);
  });

  it('re-recording a key does not double-count its bytes', async () => {
    await seed('/audio?key=a', 60 * MB);
    const evicted = await seed('/audio?key=a', 60 * MB);

    expect(evicted).toEqual([]);
    expect(await bucketKeys()).toEqual(['/audio?key=a']);
  });
});

describe('pinned entries', () => {
  // A pin written STRAIGHT into the ledger, deliberately: these cases are about the cap's rule, and
  // seeding the row directly proves the rule holds whatever set it. The pin API itself is exercised
  // in its own block below.
  async function pin(key: string, bytes: Loose) {
    // Let the module create the ledger, so the schema written to is the real one. (A first
    // anonymous reconcile opens it and changes nothing.)
    await store.reconcileAudioCacheOwner(null);
    const db = globalThis.indexedDB.open('orbiters-audio-cache');
    const opened = await new Promise<IDBDatabase>((resolve) => {
      db.onsuccess = () => resolve(db.result);
    });
    await new Promise((resolve) => {
      const tx = opened.transaction('entries', 'readwrite');
      tx.objectStore('entries').put({ key, bytes, lastPlayedAt: 1, pins: 1 });
      tx.oncomplete = resolve;
    });
    const bucket = await globalThis.caches.open(store.AUDIO_CACHE_NAME);
    await bucket.put(key, cachedResponse(bytes));
  }

  it('are never evicted, however old', async () => {
    await seed('/audio?key=a', 40 * MB);
    await pin('/audio?key=pinned', 80 * MB);
    const evicted = await seed('/audio?key=b', 40 * MB);

    // The pinned 80 MB does not push the unpinned 80 MB over the 100 MB cap: the download
    // budget is a separate, larger one, and mixing them would let a download evict everything.
    expect(evicted).toEqual([]);
    expect(await bucketKeys()).toContain('/audio?key=pinned');
  });

  it('are passed over while unpinned neighbours are dropped', async () => {
    await pin('/audio?key=pinned', 10 * MB);
    await seed('/audio?key=a', 60 * MB);
    const evicted = await seed('/audio?key=b', 60 * MB);

    expect(evicted).toEqual(['/audio?key=a']);
    expect(await bucketKeys()).toEqual(['/audio?key=b', '/audio?key=pinned']);
  });
});

describe('taking and releasing a pin', () => {
  // What an offline download actually does: pin what is already cached rather than fetch it again,
  // and hand it back on removal — once per pin, so a second holder is not disarmed by the first
  // one leaving.
  async function pinsOn(key: string) {
    const db = globalThis.indexedDB.open('orbiters-audio-cache');
    const opened = await new Promise<IDBDatabase>((resolve) => {
      db.onsuccess = () => resolve(db.result);
    });
    return new Promise((resolve) => {
      const tx = opened.transaction('entries', 'readonly');
      const request = tx.objectStore('entries').get(key);
      request.onsuccess = () => resolve(Number(request.result?.pins) || 0);
    });
  }

  it('pins an entry that is already cached, instead of asking for it again', async () => {
    await seed('/audio?key=a', 10 * MB);

    const outcome = await store.pinCacheEntries(['/audio?key=a']);

    expect(outcome.pinned).toEqual(['/audio?key=a']);
    expect(outcome.missing).toEqual([]);
    expect(await pinsOn('/audio?key=a')).toBe(1);
  });

  it('refuses to pin bytes that are not there', async () => {
    // A row with no bytes behind it is reaped as stale on the next boot, and the pin would go with
    // it — so the answer has to be "no", not a pin nobody can rely on.
    const outcome = await store.pinCacheEntries(['/audio?key=absent']);

    expect(outcome.pinned).toEqual([]);
    expect(outcome.missing).toEqual(['/audio?key=absent']);
  });

  it('counts holders, so one collection leaving does not free another\'s bytes', async () => {
    await seed('/audio?key=shared', 10 * MB);
    await store.pinCacheEntries(['/audio?key=shared']);
    await store.pinCacheEntries(['/audio?key=shared']);

    const releasedByFirst = await store.unpinCacheEntries(['/audio?key=shared']);
    expect(releasedByFirst).toEqual([]);
    expect(await pinsOn('/audio?key=shared')).toBe(1);

    const releasedBySecond = await store.unpinCacheEntries(['/audio?key=shared']);
    expect(releasedBySecond).toEqual(['/audio?key=shared']);
    expect(await pinsOn('/audio?key=shared')).toBe(0);
  });

  it('leaves the bytes in place when the last pin goes', async () => {
    // Unpinning hands an entry back to the play cache; it does not delete it. Someone who removes a
    // download and presses play immediately should still hear it from cache.
    await seed('/audio?key=a', 10 * MB);
    await store.pinCacheEntries(['/audio?key=a']);
    await store.unpinCacheEntries(['/audio?key=a']);

    expect(await bucketKeys()).toEqual(['/audio?key=a']);
  });

  it('writes bytes already pinned, so the cap cannot take them in between', async () => {
    const stored = await store.writePinnedCacheEntry(
      '/audio?key=downloaded',
      cachedResponse(80 * MB),
      80 * MB,
      store.currentAudioCacheGeneration(),
    );

    expect(stored).toBe(true);
    expect(await pinsOn('/audio?key=downloaded')).toBe(1);
    // 80 MB pinned + 80 MB played is over the 100 MB cap, and the pinned bytes are not counted.
    await seed('/audio?key=a', 40 * MB);
    const evicted = await seed('/audio?key=b', 40 * MB);
    expect(evicted).toEqual([]);
    expect(await bucketKeys()).toContain('/audio?key=downloaded');
  });

  it('refuses a pinned write whose identity has gone', async () => {
    const generation = store.currentAudioCacheGeneration();
    await store.clearAudioCache();

    const stored = await store.writePinnedCacheEntry(
      '/audio?key=late',
      cachedResponse(10 * MB),
      10 * MB,
      generation,
    );

    expect(stored).toBe(false);
    expect(await bucketKeys()).toEqual([]);
  });

  it('reports which keys have bytes, asked of the bucket and not the ledger', async () => {
    await seed('/audio?key=a', 10 * MB);
    // The manifest can outlive the bytes; only the bucket can say so.
    const present = await store.readPresentCacheKeys(['/audio?key=a', '/audio?key=gone']);

    expect([...present]).toEqual(['/audio?key=a']);
  });

  it('totals only the pinned entries, so a removal changes the number', async () => {
    await seed('/audio?key=played', 10 * MB);
    await seed('/audio?key=kept', 20 * MB);
    await store.pinCacheEntries(['/audio?key=kept']);

    expect([...(await store.readPinnedCacheEntries())]).toEqual([['/audio?key=kept', 20 * MB]]);

    await store.unpinCacheEntries(['/audio?key=kept']);
    expect([...(await store.readPinnedCacheEntries())]).toEqual([]);
  });
});

describe('the bucket owner', () => {
  it('leaves a first anonymous visit alone', async () => {
    await seed('/audio?key=a', 10 * MB);
    const cleared = await store.reconcileAudioCacheOwner(null);

    expect(cleared).toBe(false);
    expect(await bucketKeys()).toEqual(['/audio?key=a']);
  });

  it('does not hand an anonymous visitor’s bucket to the next account', async () => {
    // The anonymous visit is claimed too, precisely so the account that follows is a change of
    // identity rather than an inheritance.
    await store.reconcileAudioCacheOwner(null);
    await seed('/audio?key=a', 10 * MB);

    const cleared = await store.reconcileAudioCacheOwner('uid-1');
    expect(cleared).toBe(true);
    expect(await bucketKeys()).toEqual([]);
  });

  it('claims a bucket an anonymous visitor filled after its first boot', async () => {
    await store.reconcileAudioCacheOwner(null);
    await seed('/audio?key=a', 10 * MB);
    await store.reconcileAudioCacheOwner(null);

    expect(await store.reconcileAudioCacheOwner('uid-1')).toBe(true);
    expect(await bucketKeys()).toEqual([]);
  });

  it('keeps the bucket when the same viewer returns', async () => {
    await store.reconcileAudioCacheOwner('uid-1');
    await seed('/audio?key=a', 10 * MB);

    const cleared = await store.reconcileAudioCacheOwner('uid-1');
    expect(cleared).toBe(false);
    expect(await bucketKeys()).toEqual(['/audio?key=a']);
  });

  it('empties the bucket when a different account arrives', async () => {
    await store.reconcileAudioCacheOwner('uid-1');
    await seed('/audio?key=a', 10 * MB);

    const cleared = await store.reconcileAudioCacheOwner('uid-2');
    expect(cleared).toBe(true);
    expect(await bucketKeys()).toEqual([]);
  });

  it('empties the bucket when the owner is gone and nobody is signed in', async () => {
    await store.reconcileAudioCacheOwner('uid-1');
    await seed('/audio?key=a', 10 * MB);

    const cleared = await store.reconcileAudioCacheOwner(null);
    expect(cleared).toBe(true);
    expect(await bucketKeys()).toEqual([]);
  });

  it('keeps what somebody DOWNLOADED when a different account arrives', async () => {
    await store.reconcileAudioCacheOwner('uid-1');
    await seed('/audio?key=downloaded', 10 * MB);
    await seed('/audio?key=played', 10 * MB);
    await store.pinCacheEntries(['/audio?key=downloaded']);

    expect(await store.reconcileAudioCacheOwner('uid-2')).toBe(true);
    // The residue of listening leaves with the identity that cached it. The download stays: it is
    // the first person's library, and it is theirs until they remove it themselves.
    expect(await bucketKeys()).toEqual(['/audio?key=downloaded']);
  });

  it('adopts the new viewer, so the next boot is quiet', async () => {
    await store.reconcileAudioCacheOwner('uid-1');
    await store.reconcileAudioCacheOwner('uid-2');
    await seed('/audio?key=a', 10 * MB);

    expect(await store.reconcileAudioCacheOwner('uid-2')).toBe(false);
    expect(await bucketKeys()).toEqual(['/audio?key=a']);
  });
});

describe('a bucket that predates the ledger', () => {
  // Every browser that has already played anything is carrying entries written before there
  // were any rows. Left untracked they are invisible to the cap, and the store would stay
  // unbounded underneath the fix.
  async function stash(key: string, bytes: Loose, { measurable = true }: { measurable?: boolean } = {}) {
    const bucket = await globalThis.caches.open('orbiters-audio-assets-v1');
    await bucket.put(
      key,
      measurable ? cachedResponse(bytes) : ({ ok: true, status: 200, headers: new Headers() } as Loose),
    );
  }

  it('adopts what is already cached, sized from the response', async () => {
    await stash('/audio?key=old', 20 * MB);
    await store.reconcileAudioCacheOwner('uid-1');

    expect(await bucketKeys()).toEqual(['/audio?key=old']);
    // Adopted, so the cap can now see it: one more play tips a 30 MB budget over.
    const evicted = await store.noteAudioCachePlay('/audio?key=new', 20 * MB, { maxBytes: 30 * MB });
    expect(evicted).toEqual(['/audio?key=old']);
  });

  it('evicts straight away when what was already cached is over the cap', async () => {
    await stash('/audio?key=old-a', 20 * MB);
    await stash('/audio?key=old-b', 20 * MB);
    await store.reconcileAudioCacheOwner('uid-1', { maxBytes: 25 * MB });

    expect(await bucketKeys()).toHaveLength(1);
  });

  it('drops an entry that will not state its size, since it cannot be budgeted', async () => {
    await stash('/audio?key=sizeless', 0, { measurable: false });
    await store.reconcileAudioCacheOwner('uid-1');

    expect(await bucketKeys()).toEqual([]);
  });

  it('drops a row whose bytes are gone, so it stops holding budget against nothing', async () => {
    await seed('/audio?key=a', 40 * MB);
    const bucket = await globalThis.caches.open('orbiters-audio-assets-v1');
    await bucket.delete('/audio?key=a');

    await store.reconcileAudioCacheOwner('uid-1');

    // The stale row is gone, so 70 MB of real audio still fits under a 100 MB cap.
    const evicted = await seed('/audio?key=b', 70 * MB);
    expect(evicted).toEqual([]);
  });
});

describe('clearing outright', () => {
  it('takes the bucket and the ledger with it', async () => {
    await store.reconcileAudioCacheOwner('uid-1');
    await seed('/audio?key=a', 10 * MB);
    await seed('/audio?key=b', 10 * MB);

    await store.clearAudioCache();

    expect(buckets.has(store.AUDIO_CACHE_NAME)).toBe(false);
    expect(await bucketKeys()).toEqual([]);
    // The owner row went too, so the next viewer is a first visit rather than a mismatch.
    expect(await store.reconcileAudioCacheOwner(null)).toBe(false);
  });
});

describe('without a ledger', () => {
  // Cache Storage can outlive IndexedDB — a private window, or storage the browser refuses. That
  // combination is the dangerous one: bytes that can still be read, with nothing able to say
  // whose they are or how many there are. The store must not fill one, and must not keep one.
  async function withoutIndexedDb() {
    delete (globalThis as Loose).indexedDB;
    vi.resetModules();
    return import('../../../src/audio/playback/audioCacheStore');
  }

  it('refuses to cache anything it could not account for', async () => {
    const bare = await withoutIndexedDb();

    const stored = await bare.writeAudioCacheEntry(
      '/audio?key=a',
      cachedResponse(10 * MB),
      10 * MB,
      bare.currentAudioCacheGeneration(),
    );

    expect(stored).toBe(false);
    expect(await bucketKeys()).toEqual([]);
  });

  it('leaves a bucket it cannot vouch for exactly as it found it', async () => {
    await seed('/audio?key=a', 10 * MB);
    const bare = await withoutIndexedDb();

    // No ledger means no pins, and with no pins there is no telling a downloaded collection from
    // the residue of listening. Emptying it would take somebody's library with it — and nothing
    // can be written through this store while it is in this state anyway, so the bucket can
    // neither grow nor be added to. It stays.
    await expect(bare.reconcileAudioCacheOwner('uid-1')).resolves.toBe(false);
    expect(await bucketKeys()).toEqual(['/audio?key=a']);
  });

  it('recovers when storage becomes available again', async () => {
    const bare = await withoutIndexedDb();
    await bare.noteAudioCachePlay('/audio?key=a', 10 * MB);

    // A refusal to open must not be remembered — memoizing it would disable the lifecycle for
    // the rest of the page and quietly restore the unbounded store.
    globalThis.indexedDB = new IDBFactory();
    const bucket = await globalThis.caches.open('orbiters-audio-assets-v1');
    await bucket.put('/audio?key=b', cachedResponse(10 * MB));
    await bare.noteAudioCachePlay('/audio?key=b', 10 * MB, { maxBytes: 100 * MB });

    const evicted = await bare.noteAudioCachePlay('/audio?key=b', 10 * MB, { maxBytes: 1 });
    expect(evicted).toEqual(['/audio?key=b']);
  });
});

describe('bytes that will not delete', () => {
  it('keep their ledger row rather than becoming untracked', async () => {
    await seed('/audio?key=a', 40 * MB);
    await seed('/audio?key=b', 40 * MB);

    const bucket = await globalThis.caches.open('orbiters-audio-assets-v1');
    const realDelete = bucket.delete.bind(bucket);
    bucket.delete = async () => {
      throw new Error('quota');
    };

    const evicted = await store.noteAudioCachePlay('/audio?key=b', 40 * MB, { maxBytes: 50 * MB });
    bucket.delete = realDelete;

    // Nothing was removed, so nothing may be forgotten: dropping the row would leave the bytes
    // cached and invisible to every later cap check.
    expect(evicted).toEqual([]);
    expect(await bucketKeys()).toEqual(['/audio?key=a', '/audio?key=b']);
    // Still counted — the next attempt evicts it once the bucket cooperates.
    expect(await store.noteAudioCachePlay('/audio?key=b', 40 * MB, { maxBytes: 50 * MB }))
      .toEqual(['/audio?key=a']);
  });
});

describe('a write racing a logout', () => {
  it('is refused when the bucket was emptied after the fetch began', async () => {
    await store.reconcileAudioCacheOwner('uid-1');
    // The identity that authorized this download.
    const generation = store.currentAudioCacheGeneration();

    // It logs out mid-download.
    await store.clearAudioCache();

    const stored = await store.writeAudioCacheEntry(
      '/audio?key=a',
      cachedResponse(10 * MB),
      10 * MB,
      generation,
    );

    expect(stored).toBe(false);
    expect(await bucketKeys()).toEqual([]);
  });

  it('still stores a write begun after the clear', async () => {
    await store.clearAudioCache();
    const stored = await store.writeAudioCacheEntry(
      '/audio?key=a',
      cachedResponse(10 * MB),
      10 * MB,
      store.currentAudioCacheGeneration(),
    );

    expect(stored).toBe(true);
    expect(await bucketKeys()).toEqual(['/audio?key=a']);
  });
});
