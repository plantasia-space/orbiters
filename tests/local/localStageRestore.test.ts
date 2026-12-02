/**
 * Local files coming back onto their stages after a reload — against the REAL library and the REAL
 * store, not mocks of them.
 *
 * The unit tests around the controller stub the library out, which is right for the gates but wrong
 * for this: what has to hold here is that the record the controller WRITES on one visit is the one
 * it READS on the next, through the real IndexedDB row. So these import real files, arrange them,
 * throw the session away, and boot a second controller over the same store — a reload, as close as
 * a test gets to one.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { FileRef } from '../../src/local/localFileAccess';
import type { PeaksDocument } from '../../src/local/analysis/peaks';
import { installFakeOpfs, uninstallFakeOpfs } from './fakeOpfs';

const analysis = vi.hoisted(() => ({
  state: { jobs: {} as Record<string, unknown>, running: false, done: 0, total: 0, active: null, queued: [] },
}));
vi.mock('../../src/local/analysis/localAnalysisQueue', () => ({
  enqueueAnalysis: vi.fn(),
  cancelAllAnalysis: vi.fn(),
  cancelAnalysis: vi.fn(),
  readQueueState: () => analysis.state,
  readJobState: (id: string) => analysis.state.jobs[id] ?? null,
  subscribeToAnalysis: () => () => {},
}));
vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test', fetchJsonFromApi: vi.fn() }));
vi.mock('../../src/api/dataManager/loaders', () => ({ fetchTrackRelease: vi.fn(async () => null) }));
vi.mock('../../src/core/AppNotifications.ts', () => ({ default: { showToast: vi.fn() } }));
vi.mock('../../src/i18n/index.ts', () => ({ getT: () => (key: string) => key }));
vi.mock('../../src/voice/VoiceRegistry', () => ({ voiceRegistry: { all: () => [], get: () => null } }));

let lib: typeof import('../../src/local/localLibrary');
let vault: typeof import('../../src/local/localByteVault');
let access: typeof import('../../src/local/localFileAccess');
let store: typeof import('../../src/local/localLibraryStore');
let rail: typeof import('../../src/local/localRailController');

beforeEach(async () => {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
  globalThis.URL.revokeObjectURL = vi.fn();
  installFakeOpfs();
  access = await import('../../src/local/localFileAccess');
  vault = await import('../../src/local/localByteVault');
  lib = await import('../../src/local/localLibrary');
  store = await import('../../src/local/localLibraryStore');
  rail = await import('../../src/local/localRailController');
  lib.resetLocalLibraryForTests();
  access.resetLocalFileAccessForTests();
  vault.resetLocalByteVaultForTests();
  store.resetLocalLibraryStoreForTests();
});

afterEach(() => uninstallFakeOpfs());

const ref = (name: string, size = 300): FileRef => ({
  kind: 'file',
  name,
  size,
  lastModified: 1,
  mimeType: null,
  file: new Blob([new Uint8Array(size).fill(7)]) as File,
});

/** An imported file, analysed far enough to be playable. */
async function importPlayable(name: string, scope: string | null) {
  const { added } = await lib.importLocalFiles([ref(name)], { scope });
  const entry = added[0];
  await lib.whenLocalCopiesSettled();
  await store.patchLocalEntry(entry.id, { peaks: { data: [1, 2] } as unknown as PeaksDocument, analysis: 'ready' });
  return entry.id;
}

/**
 * A reload: the tab's memory goes, the disk stays. `bootLocalLibrary` never refreshes a row it
 * already holds, so this is also what makes a session read the store rather than its own leftovers.
 */
function reload() {
  lib.resetLocalLibraryForTests();
  store.resetLocalLibraryStoreForTests();
}

/**
 * A session over the real library: `stages` is what the app's studio holds, and the controller is
 * wired to it exactly as `createCollectionApp` wires one.
 */
async function session(scope: string | null, { occupied = {} as Record<number, string | null> } = {}) {
  const stages: Record<number, string | null> = { ...occupied };
  const railIds: string[] = [];
  const loaded: [number, string][] = [];
  // `controller` is only ever CALLED after it is built, so the forward reference below is safe.
  const controller = rail.createLocalRailController({
    scopeKey: scope,
    applyEntries: (entries) => {
      railIds.length = 0;
      railIds.push(...entries.map((entry) => entry.voiceId));
    },
    // A card taking a stage IS the app's persist moment (`maybePersist`), so the stub does that too.
    loadStage: (index, entry, { persist = true } = {}) => {
      stages[index] = entry.voiceId;
      loaded.push([index, entry.voiceId]);
      if (persist) void controller.persistArrangement();
    },
    updateStudio: () => {},
    inRoom: () => false,
    readArrangement: () => ({ railIds, stageIds: [0, 1, 2, 3].map((i) => stages[i] ?? null) }),
    stageIsFree: (index) => index >= 0 && index < 4 && !stages[index],
  });
  await controller.start();
  return { controller, stages, railIds, loaded };
}

describe('a reload puts local files back on their stages', () => {
  it('brings both files back to the same stages, and the rail keeps its order', async () => {
    const a = await importPlayable('a.wav', 'col-1');
    const b = await importPlayable('b.wav', 'col-1');

    reload();
    const first = await session('col-1');
    expect(first.loaded).toEqual([]);
    // Arranged: b on stage 0, a on stage 2 — and the rail put b first.
    first.stages[0] = b;
    first.stages[2] = a;
    first.railIds.splice(0, first.railIds.length, b, a);
    await first.controller.persistArrangement();
    first.controller.dispose();

    reload();
    const second = await session('col-1');
    expect(second.loaded).toEqual([
      [0, b],
      [2, a],
    ]);
    expect(second.railIds).toEqual([b, a]);
  });

  it('leaves the stage a hosted track already holds alone', async () => {
    const a = await importPlayable('a.wav', 'col-1');
    reload();
    const first = await session('col-1');
    first.stages[0] = a;
    await first.controller.persistArrangement();
    first.controller.dispose();

    reload();
    const second = await session('col-1', { occupied: { 0: 'item-hosted' } });
    expect(second.loaded).toEqual([]);
    expect(second.stages[0]).toBe('item-hosted');
  });

  it('says nothing about another collection', async () => {
    const a = await importPlayable('a.wav', 'col-1');
    reload();
    const first = await session('col-1');
    first.stages[1] = a;
    await first.controller.persistArrangement();
    first.controller.dispose();

    await lib.addScopeToEntry(a, 'col-2');
    reload();
    const other = await session('col-2');
    expect(other.loaded).toEqual([]);
    expect(other.railIds).toEqual([a]);
  });

  it('forgets a placement whose file was taken off the machine', async () => {
    const a = await importPlayable('a.wav', 'col-1');
    reload();
    const first = await session('col-1');
    first.stages[0] = a;
    await first.controller.persistArrangement();
    first.controller.dispose();

    await lib.removeLocalEntryFromScope(a, 'col-1');
    reload();
    const second = await session('col-1');
    expect(second.loaded).toEqual([]);
    // The boot pruned it in memory but wrote nothing; the next real persist is what records it.
    await second.controller.persistArrangement();
    expect(await store.readLocalRailArrangement('col-1')).toEqual({ ids: [], stages: {}, swaps: {}, panel: {} });
  });

  it('holds a placement whose original has moved, so locating the file brings it back', async () => {
    const a = await importPlayable('a.wav', 'col-1');
    reload();
    const first = await session('col-1');
    first.stages[0] = a;
    await first.controller.persistArrangement();
    first.controller.dispose();

    // The copy is evicted and the handle is gone: the file reads as missing.
    await vault.deleteVaultCopy(a);
    await store.patchLocalEntry(a, { copied: false, handle: null, path: null });

    reload();
    const second = await session('col-1');
    expect(second.loaded).toEqual([]);
    // Still in the rail, and its stage is still remembered rather than written away.
    expect(second.railIds).toEqual([a]);
    await second.controller.persistArrangement();
    expect((await store.readLocalRailArrangement('col-1')).stages).toEqual({ 0: a });
  });

  it('restores one file and keeps the placement of another whose original has moved', async () => {
    const a = await importPlayable('a.wav', 'col-1');
    const b = await importPlayable('b.wav', 'col-1');
    reload();
    const first = await session('col-1');
    first.stages[0] = a;
    first.stages[2] = b;
    await first.controller.persistArrangement();
    first.controller.dispose();

    await vault.deleteVaultCopy(b);
    await store.patchLocalEntry(b, { copied: false, handle: null, path: null });

    reload();
    const second = await session('col-1');
    expect(second.loaded).toEqual([[0, a]]);
    // b stayed in the rail as missing — and stage 2 is still remembered for it.
    expect((await store.readLocalRailArrangement('col-1')).stages).toEqual({ 0: a, 2: b });
  });

  it('the stored record carries the order and the stages together', async () => {
    const a = await importPlayable('a.wav', 'col-1');
    const b = await importPlayable('b.wav', 'col-1');
    reload();
    const first = await session('col-1');
    first.stages[3] = b;
    await first.controller.persistArrangement();

    // The rail order as the session actually holds it, and the stage beside it — one record.
    expect(await store.readLocalRailArrangement('col-1')).toEqual({
      ids: [...first.railIds],
      stages: { 3: b },
      swaps: {},
      panel: {},
    });
    expect([...first.railIds].sort()).toEqual([a, b].sort());
  });
});
