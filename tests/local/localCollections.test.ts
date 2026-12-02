// One file, many collections: dropping the same audio into a second collection joins the entry it
// already has instead of minting a second one and a second copy of the bytes, leaving a collection
// is not the same act as leaving the device, and a file whose collection is gone is still reachable.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { FileRef } from '../../src/local/localFileAccess';
import { installFakeOpfs, uninstallFakeOpfs } from './fakeOpfs';

const analysis = vi.hoisted(() => ({
  queued: [] as string[],
  state: { jobs: {} as Record<string, unknown>, running: false, done: 0, total: 0, active: null, queued: [] },
}));
vi.mock('../../src/local/analysis/localAnalysisQueue', () => ({
  enqueueAnalysis: vi.fn((job: { id: string }) => analysis.queued.push(job.id)),
  cancelAllAnalysis: vi.fn(),
  cancelAnalysis: vi.fn(),
  readQueueState: () => analysis.state,
  readJobState: (id: string) => analysis.state.jobs[id] ?? null,
  subscribeToAnalysis: () => () => {},
}));
vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test', fetchJsonFromApi: vi.fn() }));
vi.mock('../../src/api/dataManager/loaders', () => ({ fetchTrackRelease: vi.fn(async () => null) }));

let lib: typeof import('../../src/local/localLibrary');
let vault: typeof import('../../src/local/localByteVault');
let access: typeof import('../../src/local/localFileAccess');
let store: typeof import('../../src/local/localLibraryStore');

/** The copies run in the background; the library says when they have all landed. */
const settle = () => lib.whenLocalCopiesSettled();

beforeEach(async () => {
  vi.resetModules();
  analysis.queued.length = 0;
  globalThis.indexedDB = new IDBFactory();
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
  globalThis.URL.revokeObjectURL = vi.fn();
  installFakeOpfs();
  access = await import('../../src/local/localFileAccess');
  vault = await import('../../src/local/localByteVault');
  lib = await import('../../src/local/localLibrary');
  store = await import('../../src/local/localLibraryStore');
  lib.resetLocalLibraryForTests();
  access.resetLocalFileAccessForTests();
  vault.resetLocalByteVaultForTests();
  store.resetLocalLibraryStoreForTests();
});

afterEach(() => uninstallFakeOpfs());

const ref = (name: string, size = 100): FileRef => ({
  kind: 'file',
  name,
  size,
  lastModified: 1,
  mimeType: null,
  file: new Blob([new Uint8Array(size).fill(7)]) as File,
});

describe('the same file in more than one collection', () => {
  it('joins the entry it already has instead of copying the bytes again', async () => {
    const first = await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    await settle();
    const second = await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-2' });
    await settle();

    expect(second.added).toEqual([]);
    expect(second.linked.map((entry) => entry.name)).toEqual(['take.wav']);
    expect(lib.listAllLocalEntries()).toHaveLength(1);
    expect(lib.listAllLocalEntries()[0].id).toBe(first.added[0].id);
    expect(lib.scopesOf(lib.listAllLocalEntries()[0])).toEqual(['col-1', 'col-2']);

    // The point of the whole model: one copy on the disk, not two.
    expect(await vault.listVaultIds()).toHaveLength(1);
    expect(await vault.vaultUsageBytes()).toBe(300);
  });

  it('shows that one file on both rails', async () => {
    await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-2' });
    expect(lib.listLocalLibrary('col-1').map((e) => e.name)).toEqual(['take.wav']);
    expect(lib.listLocalLibrary('col-2').map((e) => e.name)).toEqual(['take.wav']);
    expect(lib.readLocalLibrarySummary('col-1').total).toBe(1);
    expect(lib.readLocalLibrarySummary('col-2').total).toBe(1);
  });

  it('says nothing happened when the file is already in this very collection', async () => {
    await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    const again = await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    expect(again.added).toEqual([]);
    expect(again.linked).toEqual([]);
    expect(again.alreadyHere.map((entry) => entry.name)).toEqual(['take.wav']);
    expect(lib.listLocalLibrary('col-1')).toHaveLength(1);
  });

  it('keeps a different file apart even under the same name', async () => {
    await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    await lib.importLocalFiles([{ ...ref('take.wav', 500), lastModified: 2 }], { scope: 'col-1' });
    expect(lib.listAllLocalEntries()).toHaveLength(2);
  });
});

describe('leaving a collection is not leaving the device', () => {
  it('keeps the bytes when the file is still in another collection', async () => {
    const { added } = await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-2' });
    await settle();

    const result = await lib.removeLocalEntryFromScope(added[0].id, 'col-1');
    expect(result).toEqual({ removed: false, copyDeleted: false, remainingScopes: 1 });
    expect(lib.listLocalLibrary('col-1')).toEqual([]);
    expect(lib.listLocalLibrary('col-2')).toHaveLength(1);
    expect(await vault.listVaultIds()).toHaveLength(1);
  });

  it('takes the bytes when that was the last collection', async () => {
    const { added } = await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    await settle();

    const result = await lib.removeLocalEntryFromScope(added[0].id, 'col-1');
    expect(result.removed).toBe(true);
    expect(result.copyDeleted).toBe(true);
    expect(lib.listAllLocalEntries()).toEqual([]);
    expect(await vault.listVaultIds()).toEqual([]);
  });

  it('empties one collection without touching what another still plays', async () => {
    await lib.importLocalFiles([ref('shared.wav', 300), ref('only-here.wav', 200)], { scope: 'col-1' });
    await lib.importLocalFiles([ref('shared.wav', 300)], { scope: 'col-2' });
    await settle();

    const result = await lib.removeLocalScope('col-1');
    expect(result).toEqual({ removed: 1, left: 1, copiesKept: 0 });
    expect(lib.listLocalLibrary('col-1')).toEqual([]);
    expect(lib.listLocalLibrary('col-2').map((e) => e.name)).toEqual(['shared.wav']);
    expect(await vault.vaultUsageBytes()).toBe(300);
  });
});

describe('a file whose collection is gone', () => {
  // The entry is perfectly valid — it points at a collection that no longer exists — so the boot
  // sweep never touches it: that only collects copies with no ENTRY. Before this page there was no
  // surface at all that listed it, and the space it used could not be reclaimed.
  it('is still grouped under the collection it came from, by the name that was remembered', async () => {
    await lib.importLocalFiles([ref('orphan.wav', 300)], { scope: 'col-gone', scopeName: 'Last summer' });
    await settle();

    const bucket = lib.listLocalScopes().find((candidate) => candidate.key === 'col-gone');
    expect(bucket.name).toBe('Last summer');
    expect(bucket.entries.map((e: { name: string }) => e.name)).toEqual(['orphan.wav']);
  });

  it('can have its whole group removed, and the disk gets the space back', async () => {
    await lib.importLocalFiles([ref('orphan.wav', 300)], { scope: 'col-gone', scopeName: 'Last summer' });
    await settle();
    expect(await vault.vaultUsageBytes()).toBe(300);

    expect(await lib.removeLocalScope('col-gone')).toEqual({ removed: 1, left: 0, copiesKept: 0 });
    expect(lib.listAllLocalEntries()).toEqual([]);
    expect(await vault.vaultUsageBytes()).toBe(0);
  });

  it('lists a file that belongs to no collection at all in its own bucket', async () => {
    await lib.importLocalFiles([ref('loose.wav', 300)]);
    await settle();
    expect(lib.listLocalLibrary(null).map((e) => e.name)).toEqual(['loose.wav']);
    expect(lib.listLocalScopes().map((bucket) => bucket.key)).toEqual([null]);
  });
});

describe('the folder view', () => {
  it('groups every entry by collection and names the collections it has seen', async () => {
    await lib.importLocalFiles([ref('one.wav', 100)], { scope: 'col-1', scopeName: 'Field recordings' });
    await lib.importLocalFiles([ref('two.wav', 200)], { scope: 'col-2', scopeName: 'Drafts' });
    await lib.importLocalFiles([ref('one.wav', 100)], { scope: 'col-2' });
    await settle();

    const buckets = lib.listLocalScopes();
    const byKey = Object.fromEntries(buckets.map((bucket) => [bucket.key, bucket]));
    expect(byKey['col-1'].name).toBe('Field recordings');
    expect(byKey['col-1'].entries.map((e: { name: string }) => e.name)).toEqual(['one.wav']);
    expect(byKey['col-2'].name).toBe('Drafts');
    expect(byKey['col-2'].entries.map((e: { name: string }) => e.name).sort()).toEqual(['one.wav', 'two.wav']);
    // Sizes are per bucket, so the same file counts in both — it is in both.
    expect(byKey['col-2'].bytes).toBe(300);
    expect(lib.localScopeName('col-1')).toBe('Field recordings');
  });

  it("remembers a collection's name across a reload", async () => {
    await lib.importLocalFiles([ref('one.wav', 100)], { scope: 'col-1', scopeName: 'Field recordings' });
    await settle();

    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    expect(lib.localScopeName('col-1')).toBe('Field recordings');
  });
});

// An id is not a name. Files imported before the library remembered names leave only a collection
// id, so the page asks the platform once and writes the answer down; a collection that is GONE
// answers so, which is the case those files are stranded by.
describe('naming a collection the library only knows by id', () => {
  it('asks once, remembers the answer, and never asks again', async () => {
    await lib.importLocalFiles([ref('one.wav', 100)], { scope: 'col-1' });
    await settle();
    expect(lib.localScopeName('col-1')).toBeNull();

    const fetchCollection = vi.fn(async () => ({ name: 'Field recordings' }));
    await lib.resolveLocalScopeNames({ fetchCollection });
    expect(fetchCollection).toHaveBeenCalledTimes(1);
    expect(lib.localScopeName('col-1')).toBe('Field recordings');

    // Already named: nothing to ask.
    await lib.resolveLocalScopeNames({ fetchCollection });
    expect(fetchCollection).toHaveBeenCalledTimes(1);

    // And it survives the reload, from the store rather than the network.
    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    expect(lib.localScopeName('col-1')).toBe('Field recordings');
  });

  it('marks a collection the platform says is gone, and does not keep asking', async () => {
    await lib.importLocalFiles([ref('one.wav', 100)], { scope: 'col-gone' });
    await settle();

    const fetchCollection = vi.fn(async () => {
      const error: Error & { code?: string; status?: number } = new Error('nope');
      error.code = 'not-found';
      throw error;
    });
    await lib.resolveLocalScopeNames({ fetchCollection });
    expect(lib.localScopeNameFailure('col-gone')).toBe('gone');

    await lib.resolveLocalScopeNames({ fetchCollection });
    expect(fetchCollection).toHaveBeenCalledTimes(1);
  });

  // Four different answers, four different things to say. Collapsing a refusal into "cannot be
  // reached" tells somebody their audio is stranded when the collection is alive and simply is not
  // theirs — and tells them to check their connection when there is nothing wrong with it.
  it('tells a refusal apart from a deletion and from a broken connection', async () => {
    await lib.importLocalFiles([ref('one.wav', 100)], { scope: 'col-private' });
    await lib.importLocalFiles([ref('two.wav', 100)], { scope: 'col-anon' });
    await settle();

    await lib.resolveLocalScopeNames({
      fetchCollection: async (key) => {
        const error: Error & { code?: string; status?: number } = new Error('no');
        error.code = key === 'col-private' ? 'no-access' : 'sign-in-required';
        error.status = key === 'col-private' ? 403 : 401;
        throw error;
      },
    });

    expect(lib.localScopeNameFailure('col-private')).toBe('no-access');
    expect(lib.localScopeNameFailure('col-anon')).toBe('sign-in');
  });

  // Access is given and taken away. A refusal written to the store would outlive the fact it
  // recorded, and the collection would stay unnamed long after it was shared back.
  it('forgets a refusal at the end of the session, the way it forgets a broken connection', async () => {
    await lib.importLocalFiles([ref('one.wav', 100)], { scope: 'col-private' });
    await settle();
    await lib.resolveLocalScopeNames({
      fetchCollection: async () => {
        const error: Error & { code?: string; status?: number } = new Error('no');
        error.code = 'no-access';
        throw error;
      },
    });
    expect(lib.localScopeNameFailure('col-private')).toBe('no-access');

    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    await lib.resolveLocalScopeNames({ fetchCollection: async () => ({ name: 'Shared back' }) });
    expect(lib.localScopeName('col-private')).toBe('Shared back');
  });

  it('says a collection that answered without a name is exactly that', async () => {
    await lib.importLocalFiles([ref('one.wav', 100)], { scope: 'col-1' });
    await settle();
    await lib.resolveLocalScopeNames({ fetchCollection: async () => ({ name: '  ' }) });
    expect(lib.localScopeNameFailure('col-1')).toBe('unnamed');
  });

  it('treats no connection as a reason to try again next session, not a verdict', async () => {
    await lib.importLocalFiles([ref('one.wav', 100)], { scope: 'col-1' });
    await settle();

    await lib.resolveLocalScopeNames({
      fetchCollection: async () => {
        throw new Error('offline');
      },
    });
    expect(lib.localScopeNameFailure('col-1')).toBe('unreachable');
    expect(lib.localScopeName('col-1')).toBeNull();

    // A fresh session asks again — the failure was never written to the store.
    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    await lib.resolveLocalScopeNames({ fetchCollection: async () => ({ name: 'Field recordings' }) });
    expect(lib.localScopeName('col-1')).toBe('Field recordings');
  });

  it('never asks about a name it was given at import', async () => {
    await lib.importLocalFiles([ref('one.wav', 100)], { scope: 'col-1', scopeName: 'Drafts' });
    await settle();
    const fetchCollection = vi.fn();
    await lib.resolveLocalScopeNames({ fetchCollection });
    expect(fetchCollection).not.toHaveBeenCalled();
  });
});

// Taking a file this machine already holds into the collection you are playing: a membership, not
// a copy. It is what the studio's local-files panel offers, and the reason the model is a set.
describe('adding a file the library already holds to another collection', () => {
  it('adds the collection to the entry, and takes no second copy', async () => {
    const { added } = await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    await settle();
    expect(await vault.vaultUsageBytes()).toBe(300);

    await lib.addScopeToEntry(added[0].id, 'col-2');

    expect(lib.scopesOf(lib.readLocalEntryById(added[0].id)!)).toEqual(['col-1', 'col-2']);
    expect(lib.listLocalLibrary('col-2').map((e) => e.name)).toEqual(['take.wav']);
    expect(lib.listAllLocalEntries()).toHaveLength(1);
    expect(await vault.vaultUsageBytes()).toBe(300);
  });

  it('is a no-op for a collection the file is already in', async () => {
    const { added } = await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    await lib.addScopeToEntry(added[0].id, 'col-1');
    expect(lib.scopesOf(lib.readLocalEntryById(added[0].id)!)).toEqual(['col-1']);
  });

  it('survives a reload, because the membership is in the store and not in memory', async () => {
    const { added } = await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    await settle();
    await lib.addScopeToEntry(added[0].id, 'col-2');

    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    expect(lib.listLocalLibrary('col-2').map((e) => e.name)).toEqual(['take.wav']);
  });
});

// Dropping files from the local-files panel onto a stage. One stage holds one thing, so the first
// of a multi-file drag wins; and whatever lands joins the collection, or it would leave the rail
// the moment it was swapped out.
describe('staging a file dragged out of the local files panel', () => {
  it('puts the file in the collection it was dropped into', async () => {
    const { added } = await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    await settle();
    // The panel can hand over a file that belongs to another collection entirely.
    await lib.addScopeToEntry(added[0].id, 'col-2');
    expect(lib.listLocalLibrary('col-2').map((e) => e.name)).toEqual(['take.wav']);
    // Still one file, still one copy — dropping is a membership, never a move or a duplicate.
    expect(lib.listAllLocalEntries()).toHaveLength(1);
    expect(await vault.vaultUsageBytes()).toBe(300);
    expect(lib.listLocalLibrary('col-1').map((e) => e.name)).toEqual(['take.wav']);
  });
});

// Two ways the model can be quietly wrong across tabs. Both were found by review, and both are
// silent in the worst way: nothing throws, the wrong thing simply happens to somebody's files.
describe('deciding membership against the store, not a snapshot', () => {
  it('does not delete a file another document added a collection to', async () => {
    const { added } = await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    await settle();
    const id = added[0].id;

    // Another tab adds a collection. It reaches the STORE; this document's snapshot never hears.
    const store = await import('../../src/local/localLibraryStore');
    await store.patchLocalEntry(id, { scopes: ['col-1', 'col-2'] });
    expect(lib.scopesOf(lib.readLocalEntryById(id)!)).toEqual(['col-1']);

    // Leaving col-1 must NOT read as "that was its last collection".
    const result = await lib.removeLocalEntryFromScope(id, 'col-1');
    expect(result.removed).toBe(false);
    expect(result.remainingScopes).toBe(1);
    expect(await vault.vaultUsageBytes()).toBe(300);
    expect(lib.listLocalLibrary('col-2').map((e) => e.name)).toEqual(['take.wav']);
  });

  it('does not drop another document’s membership when adding one', async () => {
    const { added } = await lib.importLocalFiles([ref('take.wav', 300)], { scope: 'col-1' });
    await settle();
    const id = added[0].id;

    const store = await import('../../src/local/localLibraryStore');
    await store.patchLocalEntry(id, { scopes: ['col-1', 'col-2'] });

    await lib.addScopeToEntry(id, 'col-3');
    expect(lib.scopesOf(lib.readLocalEntryById(id)!)).toEqual(['col-1', 'col-2', 'col-3']);
  });
});

// A library that already exists was imported before anything read a tag. Without this its artists
// and covers would only ever appear for files added from now on.
// The inline session's key is OURS, minted for a file dropped outside any collection. Asking the
// platform to name it is a request that can only ever 404.
describe('naming the inline session', () => {
  it('never asks the platform about it', async () => {
    await lib.importLocalFiles([ref('one.wav', 100)], { scope: 'inline' });
    await lib.importLocalFiles([ref('two.wav', 100)], { scope: 'col-1' });
    await settle();

    const fetchCollection = vi.fn(async () => ({ name: 'Field recordings' }));
    await lib.resolveLocalScopeNames({ fetchCollection });

    expect(fetchCollection).toHaveBeenCalledTimes(1);
    expect(fetchCollection).toHaveBeenCalledWith('col-1');
    expect(lib.localScopeNameFailure('inline')).toBeNull();
  });
});

describe('filling in the tags of files imported before we read any', () => {
  /** An mp3 whose ID3 header says who made it, followed by enough bytes to look like audio. */
  function taggedMp3(size = 400) {
    const ascii = (text: string) => Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
    const frame = (id: string, text: string) => {
      const body = Uint8Array.from([3, ...ascii(text)]);
      return Uint8Array.from([...ascii(id), 0, 0, 0, body.length, 0, 0, ...body]);
    };
    const body = Uint8Array.from([...frame('TIT2', 'Hologram'), ...frame('TPE1', 'Bedouin')]);
    const head = Uint8Array.from([...ascii('ID3'), 3, 0, 0, 0, 0, 0, body.length, ...body]);
    const out = new Uint8Array(size);
    out.set(head.subarray(0, size));
    return out;
  }

  it('reads them on the next boot, and never asks the same file twice', async () => {
    const file = taggedMp3();
    await lib.importLocalFiles(
      [{ kind: 'file', name: 'hologram.mp3', size: file.length, lastModified: 1, mimeType: null, file: new Blob([file]) as File }],
      { scope: 'col-1' },
    );
    await settle();
    // Wipe what the import read, so the row looks like one from before tags were read at all.
    await store.patchLocalEntry(lib.listAllLocalEntries()[0].id, { tags: undefined, tagsVersion: undefined });

    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    // The backfill runs detached, so it lands a turn after boot rather than inside it.
    await vi.waitFor(() => expect(lib.listAllLocalEntries()[0].tags?.artist).toBe('Bedouin'));
    expect(lib.listAllLocalEntries()[0].tags!.title).toBe('Hologram');
  });

  // "This file says nothing" is exactly the answer a better reader overturns, so the answer
  // carries the reader that gave it and an older one is asked again.
  it('asks again when the answer came from a reader that has since improved', async () => {
    await lib.importLocalFiles([ref('silent.wav', 300)], { scope: 'col-1' });
    await settle();
    const id = lib.listAllLocalEntries()[0].id;
    await store.patchLocalEntry(id, { tags: { title: null, artist: null, album: null }, tagsVersion: 0 });

    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    const { TAG_READER_VERSION } = await import('../../src/local/tags/readAudioTags');
    await vi.waitFor(() => expect(lib.readLocalEntryById(id)!.tagsVersion).toBe(TAG_READER_VERSION));
  });

  // The desktop shell's bridge has no ranged read, so `readEntryBytes` there hands back the whole
  // file. Reading a library end to end at boot to look at each front is the opposite of what the
  // backfill promises, so those entries are left out of it.
  it('leaves alone a file this browser holds no copy of', async () => {
    await lib.importLocalFiles([ref('desktop.wav', 300)], { scope: 'col-1' });
    await settle();
    const id = lib.listAllLocalEntries()[0].id;
    await store.patchLocalEntry(id, { tags: undefined, tagsVersion: undefined, copied: false, path: '/music/desktop.wav' });

    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(lib.readLocalEntryById(id)?.tags).toBeUndefined();
  });

  it('marks a file that says nothing, so it is not opened again every boot', async () => {
    await lib.importLocalFiles([ref('silent.wav', 300)], { scope: 'col-1' });
    await settle();

    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    await vi.waitFor(() => expect(lib.listAllLocalEntries()[0].tags).toBeTruthy());
    expect(lib.listAllLocalEntries()[0].tags).toEqual({ title: null, artist: null, album: null });
  });
});
