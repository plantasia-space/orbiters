// The library the old model left behind: one file held as two entries, with two copies of the
// bytes. Finding those is arithmetic; merging them deletes one of somebody's entries, so the rules
// about which one survives, what it takes with it, and when a merge REFUSES are the whole test.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { LocalEntry } from '../../src/local/localLibraryStore';
import { installFakeOpfs, uninstallFakeOpfs } from './fakeOpfs';
import { adoptionPatch, foldRailOrder, groupLocalDuplicates, localDuplicateKey } from '../../src/local/localDuplicates';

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

const row = (over: Record<string, unknown> = {}): LocalEntry => ({
  id: 'local:a',
  name: 'take.wav',
  size: 300,
  lastModified: 1700000000000,
  mimeType: 'audio/wav',
  durationSec: null,
  peaks: null,
  loudness: null,
  analysis: 'pending',
  scopes: [],
  copied: false,
  handle: null,
  path: null,
  folder: null,
  orbiterId: null,
  orbiterVersion: null,
  entangledWorldId: null,
  entangledWorldVersion: null,
  addedAt: 10,
  ...over,
}) as LocalEntry;

describe('what counts as the same file, when the answer deletes one of them', () => {
  it('needs a name, a size and a real last-modified time', () => {
    expect(localDuplicateKey(row())).toBe(['take.wav', 300, 1700000000000].join('\u0000'));
    expect(localDuplicateKey(row({ lastModified: null }))).toBeNull();
    expect(localDuplicateKey(row({ lastModified: 0 }))).toBeNull();
    expect(localDuplicateKey(row({ size: 0 }))).toBeNull();
    expect(localDuplicateKey(row({ name: '' }))).toBeNull();
  });

  // The import path is deliberately more forgiving than this — there the worst a false match costs
  // is a collection added, and one click undoes it. Here it costs somebody their audio.
  it('leaves two rows alone when neither remembers when the file was written', () => {
    const rows = [row({ id: 'local:a', lastModified: null }), row({ id: 'local:b', lastModified: null })];
    expect(groupLocalDuplicates(rows)).toEqual([]);
  });

  it('does not group two files that differ in any of the three', () => {
    expect(groupLocalDuplicates([row({ id: 'local:a' }), row({ id: 'local:b', size: 301 })])).toEqual([]);
    expect(groupLocalDuplicates([row({ id: 'local:a' }), row({ id: 'local:b', lastModified: 2 })])).toEqual([]);
    expect(groupLocalDuplicates([row({ id: 'local:a' }), row({ id: 'local:b', name: 'other.wav' })])).toEqual([]);
  });
});

describe('which row survives', () => {
  it('keeps the one holding this browser’s copy, so no bytes have to move', () => {
    const [group] = groupLocalDuplicates([
      row({ id: 'local:a', addedAt: 1, copied: false }),
      row({ id: 'local:b', addedAt: 9, copied: true }),
    ]);
    expect(group.keep.id).toBe('local:b');
    expect(group.duplicates.map((entry) => entry.id)).toEqual(['local:a']);
  });

  it('prefers a file it can still reach when neither was copied', () => {
    const [group] = groupLocalDuplicates(
      [row({ id: 'local:a', addedAt: 1 }), row({ id: 'local:b', addedAt: 9 })],
      { isReachable: (entry) => entry.id === 'local:b' },
    );
    expect(group.keep.id).toBe('local:b');
  });

  it('falls back to the oldest — the row the person made first', () => {
    const [group] = groupLocalDuplicates([row({ id: 'local:b', addedAt: 9 }), row({ id: 'local:a', addedAt: 1 })]);
    expect(group.keep.id).toBe('local:a');
  });

  // Asked twice, the same answer: a person is shown one survivor and agrees to that one.
  it('does not depend on the order the rows arrive in', () => {
    const rows = [row({ id: 'local:b', addedAt: 5 }), row({ id: 'local:a', addedAt: 5 })];
    expect(groupLocalDuplicates(rows)[0].keep.id).toBe('local:a');
    expect(groupLocalDuplicates([...rows].reverse())[0].keep.id).toBe('local:a');
  });
});

describe('what a group says about itself', () => {
  it('unions the collections and counts only the copies that really exist', () => {
    const [group] = groupLocalDuplicates([
      row({ id: 'local:a', scopes: ['col-1'], copied: true }),
      row({ id: 'local:b', scopes: ['col-2'], copied: true, addedAt: 20 }),
      row({ id: 'local:c', scopes: ['col-3'], copied: false, addedAt: 30 }),
    ]);
    expect(group.keep.id).toBe('local:a');
    expect(group.scopes).toEqual(['col-1', 'col-2', 'col-3']);
    // One duplicate has a copy, one never got one: 300 back, not 600.
    expect(group.reclaimBytes).toBe(300);
  });

  it('names the choices a merge would lose, and stays quiet when there are none', () => {
    const conflicted = groupLocalDuplicates([
      row({ id: 'local:a', orbiterId: 'orb-1', entangledWorldId: 'w-1' }),
      row({ id: 'local:b', orbiterId: 'orb-2', entangledWorldId: 'w-1', addedAt: 20 }),
    ]);
    expect(conflicted[0].conflicts).toEqual(['orbiter']);

    const agreed = groupLocalDuplicates([
      row({ id: 'local:a' }),
      row({ id: 'local:b', orbiterId: 'orb-2', addedAt: 20 }),
    ]);
    expect(agreed[0].conflicts).toEqual([]);
  });

  it('says when the survivor takes its waveform from a duplicate', () => {
    const [group] = groupLocalDuplicates([
      row({ id: 'local:a', copied: true }),
      row({ id: 'local:b', peaks: { v: 2 }, loudness: { integratedLufs: -14 }, addedAt: 20 }),
    ]);
    expect(group.keep.id).toBe('local:a');
    expect(group.adoptsAnalysis).toBe(true);
  });

  it('lists nothing when every file is held once', () => {
    expect(groupLocalDuplicates([row({ id: 'local:a' }), row({ id: 'local:b', name: 'two.wav' })])).toEqual([]);
  });
});

describe('what the survivor adopts', () => {
  it('takes a whole analysis, a location and an unmade choice', () => {
    const keep = row({ id: 'local:a', copied: true });
    const patch = adoptionPatch(keep, [
      row({
        id: 'local:b',
        peaks: { v: 2 },
        loudness: { integratedLufs: -14 },
        durationSec: 61,
        tempoBpm: 124.5,
        analysis: 'ready',
        path: '/music/take.wav',
        folder: '/music',
        orbiterId: 'orb-2',
        orbiterVersion: '1.2.0',
      }),
    ]);
    expect(patch).toEqual({
      peaks: { v: 2 },
      loudness: { integratedLufs: -14 },
      durationSec: 61,
      tempoBpm: 124.5,
      analysis: 'ready',
      path: '/music/take.wav',
      folder: '/music',
      orbiterId: 'orb-2',
      orbiterVersion: '1.2.0',
    });
  });

  it('leaves what the survivor already has, including a choice it made itself', () => {
    const keep = row({
      id: 'local:a',
      peaks: { v: 1 },
      loudness: { integratedLufs: -9 },
      analysis: 'ready',
      path: '/keep/take.wav',
      orbiterId: 'orb-1',
    });
    expect(adoptionPatch(keep, [row({ id: 'local:b', peaks: { v: 2 }, loudness: {}, path: '/other', orbiterId: 'orb-2' })])).toEqual({});
  });

  // Half of one reading and half of another is a waveform that belongs to neither file.
  it('never mixes one row’s peaks with another’s loudness', () => {
    const patch = adoptionPatch(row({ id: 'local:a' }), [
      row({ id: 'local:b', peaks: { v: 2 }, loudness: null }),
      row({ id: 'local:c', peaks: { v: 3 }, loudness: { integratedLufs: -14 }, durationSec: 61, analysis: 'ready' }),
    ]);
    expect(patch.peaks).toEqual({ v: 3 });
    expect(patch.loudness).toEqual({ integratedLufs: -14 });
  });
});

describe('a rail keeps its arrangement', () => {
  it('puts the survivor where the group first stood', () => {
    expect(foldRailOrder(['local:x', 'local:b', 'local:y', 'local:a'], 'local:a', ['local:b'])).toEqual([
      'local:x',
      'local:a',
      'local:y',
    ]);
  });

  it('keeps the survivor’s own place when it comes first', () => {
    expect(foldRailOrder(['local:a', 'local:x', 'local:b'], 'local:a', ['local:b'])).toEqual(['local:a', 'local:x']);
  });

  it('hands back the very same array when this rail never held the group', () => {
    const ids = ['local:x', 'local:y'];
    expect(foldRailOrder(ids, 'local:a', ['local:b'])).toBe(ids);
  });
});

// ── Through the library, with a store and a private file system ──────────────────────────────────

let lib: typeof import('../../src/local/localLibrary');
let vault: typeof import('../../src/local/localByteVault');
let access: typeof import('../../src/local/localFileAccess');
let store: typeof import('../../src/local/localLibraryStore');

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

/** A library as the old model left it: one file, two rows, two copies of the bytes. */
async function seedTwoCopiesOfOneFile(overrides = [{}, {}]) {
  const ids = ['local:11111111-1111-4111-8111-111111111111', 'local:22222222-2222-4222-8222-222222222222'];
  const rows = ids.map((id, index) =>
    row({ id, copied: true, scopes: [`col-${index + 1}`], addedAt: 10 + index, ...overrides[index] }),
  );
  for (const entry of rows) {
    await store.writeLocalEntry(entry);
    if (entry.copied) await vault.writeVaultCopy(entry.id, new Blob([new Uint8Array(entry.size).fill(7)]));
  }
  await lib.bootLocalLibrary();
  return rows;
}

describe('merging the duplicates an old library is holding', () => {
  it('finds them, and the boot sweep leaves both alone — each has an entry', async () => {
    await seedTwoCopiesOfOneFile();
    expect(await vault.vaultUsageBytes()).toBe(600);

    const groups = lib.findLocalDuplicates();
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe('take.wav');
    expect(groups[0].scopes).toEqual(['col-1', 'col-2']);
    expect(groups[0].reclaimBytes).toBe(300);
  });

  it('makes it one file in both collections, and gives the disk the second copy back', async () => {
    const [first] = await seedTwoCopiesOfOneFile();
    const result = await lib.mergeLocalDuplicates(lib.findLocalDuplicates());

    expect(result).toEqual({ merged: 1, removed: 1, freedBytes: 300, skipped: 0 });
    expect(lib.listAllLocalEntries()).toHaveLength(1);
    expect(lib.listAllLocalEntries()[0].id).toBe(first.id);
    expect(lib.scopesOf(lib.listAllLocalEntries()[0])).toEqual(['col-1', 'col-2']);
    expect(lib.listLocalLibrary('col-1')).toHaveLength(1);
    expect(lib.listLocalLibrary('col-2')).toHaveLength(1);
    expect(await vault.listVaultIds()).toEqual([first.id]);
    expect(await vault.vaultUsageBytes()).toBe(300);
    expect(lib.findLocalDuplicates()).toEqual([]);
  });

  it('survives a reload as one row', async () => {
    await seedTwoCopiesOfOneFile();
    await lib.mergeLocalDuplicates(lib.findLocalDuplicates());

    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    expect(lib.listAllLocalEntries()).toHaveLength(1);
    expect(lib.scopesOf(lib.listAllLocalEntries()[0])).toEqual(['col-1', 'col-2']);
  });

  it('takes the analysis and the choice the survivor did not have', async () => {
    const [first] = await seedTwoCopiesOfOneFile([
      {},
      { peaks: { v: 2 }, loudness: { integratedLufs: -14, playbackGainDb: 0 }, durationSec: 61, analysis: 'ready', orbiterId: 'orb-2' },
    ]);
    await lib.mergeLocalDuplicates(lib.findLocalDuplicates());

    const merged = lib.readLocalEntryById(first.id)!;
    expect(merged.peaks).toEqual({ v: 2 });
    expect(merged.durationSec).toBe(61);
    expect(merged.orbiterId).toBe('orb-2');
  });

  it('moves the survivor into the place the duplicate held on its own rail', async () => {
    const [first, second] = await seedTwoCopiesOfOneFile();
    await store.writeLocalRailArrangement('col-2', { ids: ['local:other', second.id], stages: { 1: second.id } });
    await lib.mergeLocalDuplicates(lib.findLocalDuplicates());

    expect(await store.readLocalRailArrangement('col-2')).toEqual({
      ids: ['local:other', first.id],
      // The stage the merged row was left on now names the survivor, not a row that has just gone.
      stages: { 1: first.id },
      swaps: {},
      panel: {},
    });
  });

  // The dialog was open while another tab imported, removed or renamed something. Nothing partial:
  // the group is left exactly as it was, for a list that has been read again.
  it('refuses a group whose rows moved while it was on screen', async () => {
    const [, second] = await seedTwoCopiesOfOneFile();
    const groups = lib.findLocalDuplicates();
    await store.patchLocalEntry(second.id, { size: 999 });

    expect(await lib.mergeLocalDuplicates(groups)).toEqual({ merged: 0, removed: 0, freedBytes: 0, skipped: 1 });
    expect(lib.listAllLocalEntries()).toHaveLength(2);
    expect(await vault.listVaultIds()).toHaveLength(2);
  });

  it('refuses a group whose duplicate is already gone', async () => {
    const [, second] = await seedTwoCopiesOfOneFile();
    const groups = lib.findLocalDuplicates();
    await store.deleteLocalEntry(second.id);

    expect((await lib.mergeLocalDuplicates(groups)).skipped).toBe(1);
  });

  // The cover is a file named after the entry that owns it, so it is the one thing the survivor
  // cannot simply be handed in a patch.
  it('moves the cover across when only the duplicate had one', async () => {
    const [first, second] = await seedTwoCopiesOfOneFile([{}, { coverStored: true }]);
    await vault.writeVaultCover(second.id, new Blob([new Uint8Array(120).fill(3)]));

    await lib.mergeLocalDuplicates(lib.findLocalDuplicates());

    expect(lib.readLocalEntryById(first.id)!.coverStored).toBe(true);
    expect((await vault.readVaultCover(first.id))!.size).toBe(120);
    expect(await vault.readVaultCover(second.id))!.toBeNull();
  });

  it('does nothing, loudly enough to see, when there is nothing to merge', async () => {
    expect(await lib.mergeLocalDuplicates([])).toEqual({ merged: 0, removed: 0, freedBytes: 0, skipped: 0 });
  });

  it('counts nothing freed for a duplicate this browser never copied', async () => {
    await seedTwoCopiesOfOneFile([{}, { copied: false }]);
    const result = await lib.mergeLocalDuplicates(lib.findLocalDuplicates());
    expect(result).toEqual({ merged: 1, removed: 1, freedBytes: 0, skipped: 0 });
  });
});

// The cover is kept for every entry, whether or not this browser took the audio — the desktop
// shell copies no audio at all. Gating its removal on `copied` left it behind, and the header
// re-measures the vault after every removal and would report bytes for a file just deleted.
describe('removing an entry that has a cover but no copy of the audio', () => {
  it('takes the cover with it, and the measured total goes to nothing', async () => {
    const id = 'local:33333333-3333-4333-8333-333333333333';
    await store.writeLocalEntry(row({ id, copied: false, coverStored: true, scopes: ['col-1'] }));
    await vault.writeVaultCover(id, new Blob([new Uint8Array(500).fill(4)]));
    await lib.bootLocalLibrary();
    expect(await vault.vaultUsageBytes()).toBe(500);

    const result = await lib.removeLocalEntry(id);
    expect(result.removed).toBe(true);
    // Nothing was left behind, so nothing about the deletion was overstated.
    expect(result.copyDeleted).toBe(true);
    expect(await vault.readVaultCover(id))!.toBeNull();
    expect(await vault.vaultUsageBytes()).toBe(0);
  });
});

describe('a tempo the survivor does not have', () => {
  it('is taken from a duplicate whose reading predates nothing else', () => {
    // The survivor was analysed before tempo detection existed: complete by the old definition, so
    // it adopts no analysis at all — and the row holding the only tempo is the one being deleted.
    const keep = row({ id: 'local:a', peaks: { v: 2 }, loudness: {}, copied: true });
    delete keep.tempoBpm;
    const patch = adoptionPatch(keep, [row({ id: 'local:b', peaks: { v: 9 }, loudness: {}, tempoBpm: 124.5 })]);
    expect(patch.tempoBpm).toBe(124.5);
    // Only the tempo — the survivor's own peaks and gain are one reading and stay whole.
    expect(patch.peaks).toBeUndefined();
    expect(patch.loudness).toBeUndefined();
  });

  it('is not taken when the survivor already answered "no steady pulse"', () => {
    const keep = row({ id: 'local:a', peaks: { v: 2 }, loudness: {}, tempoBpm: null, copied: true });
    const patch = adoptionPatch(keep, [row({ id: 'local:b', peaks: { v: 9 }, loudness: {}, tempoBpm: 124.5 })]);
    expect(patch.tempoBpm).toBeUndefined();
  });
});
