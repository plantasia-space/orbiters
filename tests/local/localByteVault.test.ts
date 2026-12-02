// The copy this browser keeps, and the debts it owes: made on import, deleted with the entry,
// swept when orphaned, honest when it fails, and never swept against a library the store did not
// actually report. That last one is the dangerous case — it deletes everything if it is wrong.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { FileRef } from '../../src/local/localFileAccess';
import { installFakeOpfs, uninstallFakeOpfs, type FakeOpfsStore } from './fakeOpfs';

const analysis = vi.hoisted(() => ({
  queued: [] as string[],
  state: { jobs: {} as Record<string, unknown>, running: false, done: 0, total: 0, active: null, queued: [] },
}));
vi.mock('../../src/local/analysis/localAnalysisQueue', () => ({
  enqueueAnalysis: vi.fn((job: { id: string }) => analysis.queued.push(job.id)),
  cancelAnalysis: vi.fn(),
  readQueueState: () => analysis.state,
  readJobState: (id: string) => analysis.state.jobs[id] ?? null,
  subscribeToAnalysis: () => () => {},
}));
vi.mock('../../src/api/httpClient', () => ({
  resolveApiBase: () => 'https://api.test',
  fetchJsonFromApi: vi.fn(),
}));
vi.mock('../../src/api/dataManager/loaders', () => ({ fetchTrackRelease: vi.fn(async () => null) }));

let lib: typeof import('../../src/local/localLibrary');
let vault: typeof import('../../src/local/localByteVault');
let access: typeof import('../../src/local/localFileAccess');
let store: typeof import('../../src/local/localLibraryStore');
let opfs: FakeOpfsStore;

/** The copies run in the background; the library says when they have all landed. */
const settle = () => lib.whenLocalCopiesSettled();

beforeEach(async () => {
  vi.resetModules();
  analysis.queued.length = 0;
  globalThis.indexedDB = new IDBFactory();
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
  globalThis.URL.revokeObjectURL = vi.fn();
  opfs = installFakeOpfs();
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

describe('the platform answers that a browser keeps copies', () => {
  it('reports a browser that can hold one', () => {
    expect(access.localFilePlatform()).toBe('browser');
    expect(access.localFilesAreCopied()).toBe(true);
  });

  it('falls back to session-only where there is no private file system', async () => {
    uninstallFakeOpfs();
    vi.resetModules();
    const fresh = await import('../../src/local/localFileAccess');
    expect(fresh.localFilePlatform()).toBe('memory');
    expect(fresh.localFilesAreCopied()).toBe(false);
  });
});

describe('importing takes a copy', () => {
  it('copies the file and marks the entry as kept', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    await settle();
    expect(await vault.hasVaultCopy(added[0].id)).toBe(true);
    expect(lib.readLocalEntryById(added[0].id)!.copied).toBe(true);
  });

  it('the copy is the bytes that were dropped, not an empty file', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    await settle();
    const copy = (await vault.readVaultCopy(added[0].id))!;
    expect(copy.size).toBe(300);
    expect(new Uint8Array(await copy.arrayBuffer())[0]).toBe(7);
  });

  it('counts what it is using, so the rail can say it', async () => {
    await lib.importLocalFiles([ref('a.wav', 300), ref('b.wav', 200)]);
    await settle();
    expect(lib.readLocalLibrarySummary().copiedBytes).toBe(500);
    expect(lib.readLocalLibrarySummary().copies).toBe(true);
  });

  it('the card is playable before the copy lands — the drop is not held behind the disk', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    expect(lib.localStatusOf(added[0].id)).toBe('copying');
    // Analysis was queued straight away rather than waiting for the copy.
    expect(analysis.queued).toContain(added[0].id);
    await settle();
    expect(lib.localStatusOf(added[0].id)).not.toBe('copying');
  });

  it('a copy that lands becomes the source, and the held original is let go', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    await settle();
    // Emptying the private file system now must be felt: if the session file were still standing
    // in, an evicted copy would go unnoticed until a reload.
    opfs.files.clear();
    expect(await access.checkEntryPresence(lib.readLocalEntryById(added[0].id)!)).toBe('missing');
  });
});

describe('removing an entry takes its bytes with it', () => {
  it('deletes the copy', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    await settle();
    await lib.removeLocalEntry(added[0].id);
    expect(await vault.hasVaultCopy(added[0].id)).toBe(false);
    expect(opfs.files.size).toBe(0);
  });

  it('gives back what it was using', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300), ref('b.wav', 200)]);
    await settle();
    await lib.removeLocalEntry(added[0].id);
    expect(lib.readLocalLibrarySummary().copiedBytes).toBe(200);
  });

  it('leaves the other entries' + " copies alone", async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300), ref('b.wav', 200)]);
    await settle();
    await lib.removeLocalEntry(added[0].id);
    expect(await vault.hasVaultCopy(added[1].id)).toBe(true);
  });
});

describe('a copy that fails says so instead of pretending', () => {
  it('the file still plays this session and the card says it will not last', async () => {
    opfs.failWrites = true;
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    await settle();
    expect(lib.localStatusOf(added[0].id)).toBe('session-only');
    expect(lib.localCopyFailureOf(added[0].id)).toBe('write');
    // Still playable: the dropped file is still open.
    expect(await access.checkEntryPresence(lib.readLocalEntryById(added[0].id)!)).toBe('ready');
  });

  it('refuses when there is no room, rather than filling the last of the disk', async () => {
    uninstallFakeOpfs();
    vi.resetModules();
    installFakeOpfs({ quota: 1000, usage: 900 });
    const fresh = await import('../../src/local/localByteVault');
    await expect(fresh.writeVaultCopy('local:' + '0'.repeat(8) + '-0000-4000-8000-' + '0'.repeat(12), new Blob([new Uint8Array(500)]))).rejects.toMatchObject({ code: 'quota' });
  });

  it('a copy interrupted half way is taken back, never left as half a file', async () => {
    const id = `local:${'a'.repeat(8)}-aaaa-4aaa-8aaa-${'a'.repeat(12)}`;
    opfs.failMidWrite = 1; // fail on the second chunk
    const big = new Blob([new Uint8Array(9 * 1024 * 1024)]);
    await expect(vault.writeVaultCopy(id, big)).rejects.toMatchObject({ code: 'quota' });
    expect(await vault.hasVaultCopy(id)).toBe(false);
  });
});

describe('orphaned copies', () => {
  it('are swept on boot', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    await settle();
    // A copy with no entry: a tab closed mid-import, or a store repaired by deletion.
    const orphan = `local:${'b'.repeat(8)}-bbbb-4bbb-8bbb-${'b'.repeat(12)}`;
    await vault.writeVaultCopy(orphan, new Blob([new Uint8Array(50)]));
    expect(opfs.files.size).toBe(2);

    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    expect(await vault.hasVaultCopy(orphan)).toBe(false);
    expect(await vault.hasVaultCopy(added[0].id)).toBe(true);
  });

  it('are NOT swept when the store never answered — an empty library is not proof of nothing', async () => {
    await lib.importLocalFiles([ref('a.wav', 300)]);
    await settle();
    expect(opfs.files.size).toBe(1);

    // A store that cannot open reports an empty library. Sweeping on that would delete the user's
    // whole collection of copies on one bad boot.
    lib.resetLocalLibraryForTests();
    store.resetLocalLibraryStoreForTests();
    globalThis.indexedDB = undefined as unknown as IDBFactory;
    await lib.bootLocalLibrary();

    expect(opfs.files.size).toBe(1);
  });
});

describe('what the review found', () => {
  it('removing an entry cancels a copy that has not run yet, and leaves no bytes', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    // Removed before the copy chain gets its turn — the job must not write the file back.
    await lib.removeLocalEntry(added[0].id);
    await settle();
    expect(await vault.hasVaultCopy(added[0].id)).toBe(false);
    expect(opfs.files.size).toBe(0);
    expect(lib.readLocalEntryById(added[0].id)!).toBe(null);
  });

  it('does not claim a copy was deleted when the browser would not delete it', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    await settle();
    opfs.failDeletes = true;
    const result = await lib.removeLocalEntry(added[0].id);
    expect(result).toEqual({ removed: true, copyDeleted: false });
    // The entry is still forgotten — the person asked for that — but the bytes are admitted to.
    expect(lib.readLocalEntryById(added[0].id)!).toBe(null);
    expect(opfs.files.size).toBe(1);
  });

  it('a failed re-copy leaves the copy that was already good', async () => {
    const id = `local:${'c'.repeat(8)}-cccc-4ccc-8ccc-${'c'.repeat(12)}`;
    await vault.writeVaultCopy(id, new Blob([new Uint8Array(120).fill(3)]));
    expect((await vault.readVaultCopy(id))!.size).toBe(120);

    opfs.failMidWrite = 1;
    await expect(vault.writeVaultCopy(id, new Blob([new Uint8Array(9 * 1024 * 1024)])))
      .rejects.toMatchObject({ code: 'quota' });
    // The replacement failed; the old file must still be there rather than deleted as cleanup.
    const kept = await vault.readVaultCopy(id);
    expect(kept?.size).toBe(120);
  });

  it('refuses to keep an empty file instead of marking it kept and losing it', async () => {
    const id = `local:${'d'.repeat(8)}-dddd-4ddd-8ddd-${'d'.repeat(12)}`;
    await expect(vault.writeVaultCopy(id, new Blob([]))).rejects.toMatchObject({ code: 'write' });
    expect(await vault.hasVaultCopy(id)).toBe(false);
  });

  it('the sweep reads the store, so an entry another tab wrote keeps its copy', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    await settle();
    // A second tab's work: a row in the store and a copy on disk, neither in this tab's memory.
    const otherTab = `local:${'e'.repeat(8)}-eeee-4eee-8eee-${'e'.repeat(12)}`;
    await store.writeLocalEntry({ id: otherTab, name: 'theirs.wav', size: 50, scope: null, copied: true });
    await vault.writeVaultCopy(otherTab, new Blob([new Uint8Array(50)]));

    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();

    expect(await vault.hasVaultCopy(otherTab)).toBe(true);
    expect(await vault.hasVaultCopy(added[0].id)).toBe(true);
  });

  it('reports the bytes it measures, not the bytes it meant to write', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300), ref('b.wav', 200)]);
    await settle();
    opfs.failDeletes = true;
    await lib.removeLocalEntry(added[0].id);
    // The delete failed, so the disk still holds both — and the rail says so.
    expect(lib.readLocalLibrarySummary().copiedBytes).toBe(500);
  });
});

describe('an evicted copy', () => {
  it('reads as missing — the same state as a file moved on disk', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    await settle();
    opfs.files.clear(); // Safari clearing unpersisted storage.
    await lib.refreshPresence();
    expect(lib.localStatusOf(added[0].id)).toBe('missing');
  });

  it('says so plainly when its bytes are asked for', async () => {
    const { added } = await lib.importLocalFiles([ref('a.wav', 300)]);
    await settle();
    opfs.files.clear();
    await expect(access.readEntryBytes(lib.readLocalEntryById(added[0].id)!)).rejects.toMatchObject({
      code: 'missing',
    });
  });
});

// The cover a file carried lives in the SAME directory as the audio, under the same id. That is
// the whole point: one lock, one sweep, one measurement, one delete — not a second store with a
// second lifecycle to keep honest.
describe('the cover an entry keeps', () => {
  const ID = 'local:dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const cover = () => new Blob([new Uint8Array(400).fill(9)], { type: 'image/webp' });

  it('is written, read back, and counted with the audio', async () => {
    await vault.writeVaultCopy(ID, new Blob([new Uint8Array(1000).fill(1)]));
    expect(await vault.vaultUsageBytes()).toBe(1000);

    expect(await vault.writeVaultCover(ID, cover())).toBe(true);
    expect((await vault.readVaultCover(ID))!.size).toBe(400);
    // The page says what this machine is holding, and it is holding both.
    expect(await vault.vaultUsageBytes()).toBe(1400);
  });

  it('goes when the entry goes', async () => {
    await vault.writeVaultCopy(ID, new Blob([new Uint8Array(1000).fill(1)]));
    await vault.writeVaultCover(ID, cover());

    expect(await vault.deleteVaultCopy(ID)).toBe(true);
    expect(await vault.readVaultCover(ID))!.toBeNull();
    expect(await vault.vaultUsageBytes()).toBe(0);
  });

  it('is swept when its entry is gone, even with no audio beside it', async () => {
    await vault.writeVaultCover(ID, cover());
    // A cover with no audio still names an entry, so the sweep can still see it is orphaned.
    expect(await vault.listVaultIds()).toEqual([ID]);

    const swept = await vault.sweepVaultOrphans([]);
    expect(swept.deleted).toBe(1);
    expect(swept.bytes).toBe(400);
    expect(await vault.vaultUsageBytes()).toBe(0);
  });

  it('leaves an entry the library still has', async () => {
    await vault.writeVaultCopy(ID, new Blob([new Uint8Array(1000).fill(1)]));
    await vault.writeVaultCover(ID, cover());
    expect((await vault.sweepVaultOrphans([ID])).deleted).toBe(0);
    expect((await vault.readVaultCover(ID))!.size).toBe(400);
  });

  it('never throws when it cannot be kept', async () => {
    expect(await vault.writeVaultCover(ID, new Blob([]))).toBe(false);
    expect(await vault.writeVaultCover('not-an-id', cover())).toBe(false);
    expect(await vault.readVaultCover(ID))!.toBeNull();
  });
});
