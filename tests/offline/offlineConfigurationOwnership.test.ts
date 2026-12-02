/**
 * A downloaded release used to carry one person's settings under a key with no person in it.
 *
 * Mycelium personalises a release as it builds it — the viewer's own track sync is resolved into
 * `metadata.effectiveSettings` — and the download stored that payload verbatim under
 * `track:<id>:version:<n>`. Two people on one browser downloading the same track version therefore
 * wrote each other's tempo, warp, loop and downbeat into one row, and whoever booted next played at
 * the other person's settings. Not a wrong default: one account's choices shown to another.
 *
 * These cover the split that ends it — the shared row keeps what is shared, the personal layer is
 * filed under its owner — and what becomes of the rows stored before it: cleared out, given to
 * nobody, and never served to anyone even when the clearing out could not run.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/** A row or payload read back for inspection: every field is another level to look into. */
type Deep = { [key: string]: Deep };
type ReleasePayload = import('../../src/offline/offlineLibraryStore').ReleasePayload;
import { IDBFactory } from 'fake-indexeddb';

let store: typeof import('../../src/offline/offlineLibraryStore');

/** A hydrated release payload, personalised the way the server personalises one. */
function releaseFor(trackBpm: number | null, loopStartSec: number | null) {
  return {
    release: {
      version: 1,
      metadata: {
        title: 'shared for everybody',
        audioAnalysis: { analysis: { tempo_bpm: 128 } },
        effectiveSettings: {
          sync: {
            trackBpm,
            trackBpmSource: 'user',
            loopEnabled: true,
            loopStartSec,
            loopEndSec: loopStartSec! + 8,
            loopRangeSource: 'user',
          },
        },
      },
    },
  };
}

/**
 * The same, resolved from THREE places at once — which is what one really looks like: a tempo this
 * person typed, a meter and a loop the track's owner set, a downbeat the analysis found, and one
 * field from before the `*Source` markers existed at all.
 */
function mixedRelease() {
  return {
    release: {
      version: 1,
      metadata: {
        title: 'shared for everybody',
        effectiveSettings: {
          sync: {
            trackBpm: 137,
            trackBpmSource: 'user',
            meter: '3/4',
            meterSource: 'owner',
            primaryGridMarkerTimeSec: 0.25,
            primaryGridMarkerTimeSecSource: 'analysis',
            warpEnabled: true,
            loopEnabled: true,
            loopEnabledSource: 'owner',
            loopStartSec: 4,
            loopEndSec: 12,
            loopRangeSource: 'user',
          },
        },
      },
    },
  };
}

/** A release nobody has ever configured: every value is the owner's or the analysis's. */
function unconfiguredRelease() {
  return {
    release: {
      version: 1,
      metadata: {
        effectiveSettings: {
          sync: { trackBpm: 128, trackBpmSource: 'analysis', meter: '4/4', meterSource: 'owner' },
        },
      },
    },
  };
}

const RELEASE_KEY = 'track:t1:version:1';

async function download(collectionId: string, payload: ReleasePayload) {
  await store.writeDownloadedCollection({
    collectionId,
    name: collectionId,
    entries: [],
    releaseKeys: [RELEASE_KEY],
    downloadedAt: Date.now(),
    state: 'ready',
  });
  await store.writeStoredReleases([{ key: RELEASE_KEY, payload }]);
}

const bpmOf = (payload: unknown) => (payload as Deep | null)?.release?.metadata?.effectiveSettings?.sync?.trackBpm ?? null;
const loopStartOf = (payload: unknown) => (payload as Deep | null)?.release?.metadata?.effectiveSettings?.sync?.loopStartSec ?? null;

/** Open the store's own database directly, and close it again — a held connection blocks upgrades. */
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
 * Create the database without settling an owner — what a browser that has just upgraded to this
 * version looks like before its first reconcile, which is when the repair gets its one chance.
 */
async function openWithoutReconciling() {
  await store.readStoredRelease('nothing-is-stored-under-this');
}

function readAll(db: IDBDatabase, name: string): Promise<Deep[]> {
  return new Promise((resolve) => {
    const request = db.transaction(name, 'readonly').objectStore(name).getAll();
    request.onsuccess = () => resolve(request.result || []);
  });
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  store = await import('../../src/offline/offlineLibraryStore');
});

afterEach(() => {
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
});

describe('two people downloading the same track version', () => {
  it('each keep their own settings, and neither gets the other\'s', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    await download('coll-A', releaseFor(137, 10));

    await store.reconcileOfflineLibraryOwner('uid-B');
    await download('coll-B', releaseFor(90, 44));

    // B sees B's.
    expect(bpmOf(await store.readStoredRelease(RELEASE_KEY))).toBe(90);
    expect(loopStartOf(await store.readStoredRelease(RELEASE_KEY))).toBe(44);

    // A comes back to A's — the second download did not overwrite the first person's answer.
    await store.reconcileOfflineLibraryOwner('uid-A');
    expect(bpmOf(await store.readStoredRelease(RELEASE_KEY))).toBe(137);
    expect(loopStartOf(await store.readStoredRelease(RELEASE_KEY))).toBe(10);
  });

  it('share ONE release row, which holds nothing personal', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    await download('coll-A', releaseFor(137, 10));
    await store.reconcileOfflineLibraryOwner('uid-B');
    await download('coll-B', releaseFor(90, 44));

    const rows = await withRawDb((db: IDBDatabase) => readAll(db, 'releases'));
    expect(rows).toHaveLength(1);
    // What is shared is still there; what is not, is not.
    expect(rows[0].payload.release.metadata.title).toBe('shared for everybody');
    expect(rows[0].payload.release.metadata.effectiveSettings).toBeUndefined();
  });

  it('leaves a person with no stored settings the release as it stands, not somebody else\'s', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    await download('coll-A', releaseFor(137, 10));

    // Somebody who never downloaded this — a signed-out visitor on the same browser.
    await store.reconcileOfflineLibraryOwner(null);
    const payload = (await store.readStoredRelease(RELEASE_KEY)) as unknown as Deep;
    expect(payload).not.toBeNull();
    expect(payload.release!.metadata!.effectiveSettings).toBeUndefined();
  });
});

describe('the name the personal layer is filed under', () => {
  it('is the platform\'s own word, and the value on disk does not move with it', async () => {
    // `effectiveSettings` is what the backend writes and what the shared clock resolvers read, so
    // it is the word the identifiers use too. The STRING is a different matter: it is a key in
    // people's browsers already, and renaming it would orphan every row filed under the old one.
    expect(store.RELEASE_EFFECTIVE_SETTINGS_KIND).toBe('effective-settings');

    await store.reconcileOfflineLibraryOwner('uid-A');
    await download('coll-A', releaseFor(137, 10));
    const [row] = await withRawDb((db: IDBDatabase) => readAll(db, 'configurations'));
    expect(row.kind).toBe(store.RELEASE_EFFECTIVE_SETTINGS_KIND);
    expect(row.resourceKey).toBe(RELEASE_KEY);
  });
});

describe('the personal layer follows the release it belongs to', () => {
  it('is forgotten when the release it belongs to is pruned', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    await download('coll-A', releaseFor(137, 10));

    await store.deleteDownloadedCollection('coll-A');
    await store.pruneStoredReleases();

    expect(await store.readStoredRelease(RELEASE_KEY)).toBeNull();
    const rows = await withRawDb((db: IDBDatabase) => readAll(db, 'configurations'));
    expect(rows).toHaveLength(0);
  });

  it('survives while another collection still names the release', async () => {
    await store.reconcileOfflineLibraryOwner('uid-A');
    await download('coll-A', releaseFor(137, 10));
    await download('coll-B', releaseFor(137, 10));

    await store.deleteDownloadedCollection('coll-A');
    await store.pruneStoredReleases();

    expect(bpmOf(await store.readStoredRelease(RELEASE_KEY))).toBe(137);
  });
});

describe('release rows stored before the split', () => {
  /** Put a personalised payload straight into `releases`, as the old code did. */
  async function seedLegacyRelease(payload: unknown = releaseFor(137, 10)) {
    await withRawDb(
      (db: IDBDatabase) =>
        new Promise<void>((resolve) => {
          const tx = db.transaction('releases', 'readwrite');
          tx.objectStore('releases').put({ key: RELEASE_KEY, payload, storedAt: 1 });
          tx.oncomplete = () => resolve();
        }),
    );
  }

  const storedSync = async () =>
    (await withRawDb((db: IDBDatabase) => readAll(db, 'releases')))[0]
      .payload.release.metadata.effectiveSettings?.sync ?? null;

  async function seedManifest(collectionId: string, ownerUid: string | null) {
    await withRawDb(
      (db: IDBDatabase) =>
        new Promise<void>((resolve) => {
          const tx = db.transaction('collections', 'readwrite');
          tx.objectStore('collections').put({
            recordId: `uid:${ownerUid}|${collectionId}`,
            collectionId,
            ownerUid,
            entries: [],
            releaseKeys: [RELEASE_KEY],
            downloadedAt: 1,
            state: 'ready',
          });
          tx.oncomplete = () => resolve();
        }),
    );
  }

  /**
   * Run `work` while every write to `releases` fails — a quota refusal, or any other reason the
   * one-shot clean-out's transaction aborts partway.
   *
   * The prototype is shared by every object store, so the name is checked: the reconcile has other
   * writes to make and they must still land.
   */
  async function whileReleaseWritesFail(work: () => Promise<unknown>) {
    const proto = await withRawDb((db: IDBDatabase) =>
      Object.getPrototypeOf(db.transaction('releases', 'readonly').objectStore('releases')));
    const original = proto.put;
    proto.put = function put(this: IDBObjectStore, ...args: unknown[]) {
      if (this.name === 'releases') throw new Error('QuotaExceededError');
      return original.apply(this, args);
    };
    try {
      return await work();
    } finally {
      proto.put = original;
    }
  }

  /** Run `work` while the note of which repairs have run cannot be read. */
  async function whileRepairMarkerUnreadable(work: () => Promise<unknown>) {
    const proto = await withRawDb((db: IDBDatabase) =>
      Object.getPrototypeOf(db.transaction('meta', 'readonly').objectStore('meta')));
    const original = proto.get;
    proto.get = function get(this: IDBObjectStore, ...args: unknown[]) {
      if (this.name === 'meta' && args[0] === 'repairs') throw new Error('read failed');
      return original.apply(this, args);
    };
    try {
      return await work();
    } finally {
      proto.get = original;
    }
  }

  it('are dropped rather than guessed at, even when one owner is left holding them', async () => {
    // A read opens (and so creates) the database without reconciling — the state a browser that
    // upgraded to this version is in before its first reconcile has run.
    await openWithoutReconciling();
    await seedLegacyRelease();
    await seedManifest('coll-A', 'uid-A');

    // One manifest names this release, so it LOOKS like A's. It is not evidence. Both people may
    // have downloaded this track version, B's settings won the shared row because B downloaded
    // last, and B has since removed their collection — leaving exactly this picture and A about to
    // be handed B's tempo. Nothing in the database can tell the two apart, so nobody is guessed at.
    await store.reconcileOfflineLibraryOwner('uid-A');

    const payload = (await store.readStoredRelease(RELEASE_KEY)) as unknown as Deep;
    expect(payload).not.toBeNull();
    // The shared parts survive; the personal layer does not, for anybody.
    expect(payload.release!.metadata!.title).toBe('shared for everybody');
    expect(payload.release!.metadata!.effectiveSettings).toBeUndefined();
    expect(await withRawDb((db: IDBDatabase) => readAll(db, 'configurations'))).toHaveLength(0);
  });

  it('keep what the track owner set and what the analysis found, and lose only what one person chose', async () => {
    // Dropping the whole block was the first answer and it was too blunt. A resolved block is three
    // things at once, and only one of them is personal: the owner's canonical settings and the
    // detected ones are the same answer for everybody who plays the release, so taking them away
    // protects nobody and costs an offline boot its meter and its downbeat.
    await openWithoutReconciling();
    await seedLegacyRelease(mixedRelease());
    await seedManifest('coll-A', 'uid-A');

    await store.reconcileOfflineLibraryOwner('uid-A');

    expect(await storedSync()).toEqual({
      meter: '3/4',
      meterSource: 'owner',
      primaryGridMarkerTimeSec: 0.25,
      primaryGridMarkerTimeSecSource: 'analysis',
      loopEnabled: true,
      loopEnabledSource: 'owner',
    });

    // And it is what a person with no mirrored layer of their own is served.
    const payload = (await store.readStoredRelease(RELEASE_KEY)) as unknown as Deep;
    expect(payload.release!.metadata!.title).toBe('shared for everybody');
    expect(payload.release!.metadata!.effectiveSettings.sync.meter).toBe('3/4');
    expect(payload.release!.metadata!.effectiveSettings.sync.trackBpm).toBeUndefined();
  });

  it('lose a field with no marker on it, which cannot be proven to be anybody\'s', async () => {
    // A payload minted before the `*Source` markers existed says nothing about where its values
    // came from. Unattributable is read as personal — the cheap mistake — because the expensive one
    // is one person's warp setting served to the next person on this browser.
    await openWithoutReconciling();
    await seedLegacyRelease(mixedRelease());
    await store.reconcileOfflineLibraryOwner('uid-A');

    expect(await storedSync()).not.toHaveProperty('warpEnabled');
    const payload = (await store.readStoredRelease(RELEASE_KEY)) as unknown as Deep;
    expect(payload.release!.metadata!.effectiveSettings.sync).not.toHaveProperty('warpEnabled');
  });

  it('are kept whole when nobody ever configured the track', async () => {
    // The common case, and the one the blunt answer hurt most: nothing in the block is anybody's
    // choice, so there is nothing to take out and no row to rewrite.
    await openWithoutReconciling();
    await seedLegacyRelease(unconfiguredRelease());
    await store.reconcileOfflineLibraryOwner('uid-A');

    const kept = { trackBpm: 128, trackBpmSource: 'analysis', meter: '4/4', meterSource: 'owner' };
    expect(await storedSync()).toEqual(kept);
    expect(((await store.readStoredRelease(RELEASE_KEY)) as unknown as Deep).release.metadata.effectiveSettings.sync)
      .toEqual(kept);
  });

  it('serve this owner\'s own mirrored layer whole, over what the shared row still holds', async () => {
    // Two answers about the same release, and the one filed under the reader wins outright: it was
    // resolved FOR them, owner values and all. Merging the two would put a stranger's remainder
    // beside this person's choices for no gain.
    await store.reconcileOfflineLibraryOwner('uid-A');
    await download('coll-A', mixedRelease());

    const sync = ((await store.readStoredRelease(RELEASE_KEY)) as unknown as Deep).release.metadata.effectiveSettings.sync;
    expect(sync.trackBpm).toBe(137);
    expect(sync.meter).toBe('3/4');
  });

  it('are dropped when two owners claim them', async () => {
    // The plain collision, and the answer is the same one: one online boot re-mirrors the right
    // settings for whoever is actually here.
    await openWithoutReconciling();
    await seedLegacyRelease();
    await seedManifest('coll-A', 'uid-A');
    await seedManifest('coll-B', 'uid-B');

    await store.reconcileOfflineLibraryOwner('uid-A');

    const payload = (await store.readStoredRelease(RELEASE_KEY)) as unknown as Deep;
    expect(payload.release!.metadata!.effectiveSettings).toBeUndefined();
    expect(await withRawDb((db: IDBDatabase) => readAll(db, 'configurations'))).toHaveLength(0);
  });

  it('are never served, even when the one-shot clean-out could not run', async () => {
    // The clean-out's transaction aborts — a quota refusal is the obvious way. The old row is left
    // exactly as it was, still carrying somebody's settings, and the gate opens regardless. Reading
    // it as shared data is how the next person boots at the last person's tempo, warp and loop.
    await openWithoutReconciling();
    await seedLegacyRelease();
    await seedManifest('coll-A', 'uid-A');

    await whileReleaseWritesFail(() => store.reconcileOfflineLibraryOwner('uid-B'));

    // The row really was left unrepaired.
    const rows = await withRawDb((db: IDBDatabase) => readAll(db, 'releases'));
    expect(rows[0].payload.release.metadata.effectiveSettings).toBeDefined();

    // And it is still not served to anybody: the read strips the shared row every time.
    const payload = (await store.readStoredRelease(RELEASE_KEY)) as unknown as Deep;
    expect(payload).not.toBeNull();
    expect(payload.release!.metadata!.title).toBe('shared for everybody');
    expect(payload.release!.metadata!.effectiveSettings).toBeUndefined();
  });

  it('are cleared out when the note of past repairs cannot be read, rather than skipped', async () => {
    // A read that fails says nothing about whether the clean-out has run. Treating it as "already
    // done" skips the walk for the whole reconcile and leaves one person's settings sitting in a
    // row every account here can read; treating it as "not done" costs a walk that finds nothing.
    await openWithoutReconciling();
    await seedLegacyRelease();

    await whileRepairMarkerUnreadable(() => store.reconcileOfflineLibraryOwner('uid-A'));

    const rows = await withRawDb((db: IDBDatabase) => readAll(db, 'releases'));
    expect(rows[0].payload.release.metadata.effectiveSettings).toBeUndefined();
  });

  it('are cleared out once, and the walk does not run on every later boot', async () => {
    await openWithoutReconciling();
    await seedLegacyRelease();
    await seedManifest('coll-A', 'uid-A');
    await store.reconcileOfflineLibraryOwner('uid-A');
    expect(
      (await withRawDb((db: IDBDatabase) => readAll(db, 'releases')))[0].payload.release.metadata.effectiveSettings,
    ).toBeUndefined();

    // A row put here AFTER the clean-out has run is left where it is. It is a one-shot pass over
    // rows that predate the split, not a permanent sweep on every boot — everything written from
    // here on is split as it is stored, and the read strips whatever is left regardless.
    await seedLegacyRelease();
    await store.reconcileOfflineLibraryOwner('uid-A');
    const rows = await withRawDb((db: IDBDatabase) => readAll(db, 'releases'));
    expect(rows[0].payload.release.metadata.effectiveSettings).toBeDefined();
    expect(bpmOf(await store.readStoredRelease(RELEASE_KEY))).toBeNull();
  });
});
