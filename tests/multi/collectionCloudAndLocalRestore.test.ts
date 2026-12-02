// @vitest-environment jsdom
/**
 * The two halves of an arrangement, restored together.
 *
 * The other tests around this stub the local rail out, so they never run the real boot ordering:
 * the cloud half restores synchronously while the local library is still opening, and the local
 * half lands later and sets off the app's own persist. This one uses the REAL controller, the REAL
 * store and a real IndexedDB, because that ordering is the whole risk — a local file coming back
 * must not cost the collection the stages it just restored.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { installFakeOpfs, uninstallFakeOpfs } from '../local/fakeOpfs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const analysis = vi.hoisted((): Loose => ({ state: { jobs: {}, running: false, done: 0, total: 0, active: null, queued: [] } }));
vi.mock('../../src/local/analysis/localAnalysisQueue', () => ({
  enqueueAnalysis: vi.fn(), cancelAllAnalysis: vi.fn(), cancelAnalysis: vi.fn(),
  readQueueState: () => analysis.state,
  readJobState: (id: string) => analysis.state.jobs[id] ?? null, subscribeToAnalysis: () => () => {},
}));
vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test', fetchJsonFromApi: vi.fn() }));
vi.mock('../../src/ui/react/studio/multiStage/MultiStageStudio', () => ({
  mountMultiStageStudio: vi.fn(() => ({
    ready: Promise.resolve({ acquireCell: () => true, setActiveIndex: vi.fn(), focusIndex: vi.fn() }),
    update: vi.fn(), dispose: vi.fn(),
  })),
}));
vi.mock('../../src/multi/createMultiOrbiterApp', () => ({
  createMultiOrbiterApp: vi.fn(() => ({
    host: {}, voices: [], renderHost: {},
    start: vi.fn(async () => {}),
    addVoice: vi.fn(async (entry, _index, publish) => { publish?.(entry.voiceId); return entry.voiceId; }),
    removeVoice: vi.fn(),
    dispose: vi.fn(),
    voiceSettled: vi.fn(async () => ({ ok: true, audioReady: true })),
  })),
}));
vi.mock('../../src/multi/renderHost', () => ({ createViewportCompositor: vi.fn(() => ({})) }));
vi.mock('../../src/input/midi/MIDIController', () => ({ MIDIControllerInstance: null }));
vi.mock('../../src/input/KeyboardController', () => ({ KeyboardController: { initialize: vi.fn() } }));
vi.mock('../../src/api/dataManager/loaders', () => ({
  primeTrackReleaseCache: vi.fn(() => false), primeOrbiterReleaseCache: vi.fn(() => false),
  primeWorldReleaseCache: vi.fn(() => false),
  ensurePlayableTrackRelease: vi.fn(async (trackId) => ({ trackId })),
  fetchTrackRelease: vi.fn(async (trackId) => ({ trackId })),
  fetchOrbiterRelease: vi.fn(async () => ({})), fetchEntangledWorldRelease: vi.fn(async () => ({})),
}));
vi.mock('../../src/api/collectionDataService', () => ({
  saveCollectionLayout: vi.fn(async () => true),
  removeCollectionItem: vi.fn(async () => true),
}));
vi.mock('../../src/core/AppNotifications', () => ({ default: { showToast: vi.fn() } }));
vi.mock('../../src/i18n/index', () => ({ getT: () => (key: string) => key }));
vi.mock('../../src/sync/init', () => ({ ensureRoomClientArmed: vi.fn() }));
vi.mock('../../src/room/roomClient', () => ({
  updateRoomVoiceOrder: vi.fn(), roomOwnsDeck: vi.fn(() => true), getRoomClient: vi.fn(() => null),
}));
vi.mock('../../src/room/roomDeckBridge', () => ({
  publishDeckLoad: vi.fn(() => 'load-1'), publishDeckClear: vi.fn(), notifyDeckLoaded: vi.fn(),
  markDeckLoadFailed: vi.fn(), setDeckLoadApplier: vi.fn(), setDeckClearApplier: vi.fn(),
  setDeckContentsProvider: vi.fn(), setDeckPendingProvider: vi.fn(),
  setHandConsumedHandlers: vi.fn(), resetDeckBridge: vi.fn(),
}));

const flush = () => new Promise((r) => setTimeout(r, 0));
const COLLECTION = 'col-cloud-local';

const ROSTER = [
  { voiceId: 'item-a', itemId: 'item-a', trackId: 'ta', entityType: 'track', title: 'Alpha' },
  { voiceId: 'item-b', itemId: 'item-b', trackId: 'tb', entityType: 'track', title: 'Beta' },
];

let lib: Loose; let store: Loose; let vault: Loose; let access: Loose;

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  globalThis.indexedDB = new IDBFactory();
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
  globalThis.URL.revokeObjectURL = vi.fn();
  installFakeOpfs();
  access = await import('../../src/local/localFileAccess');
  vault = await import('../../src/local/localByteVault');
  lib = await import('../../src/local/localLibrary');
  store = await import('../../src/local/localLibraryStore');
  lib.resetLocalLibraryForTests(); access.resetLocalFileAccessForTests();
  vault.resetLocalByteVaultForTests(); store.resetLocalLibraryStoreForTests();
});
afterEach(() => uninstallFakeOpfs());

const ref = (name: string, size = 300) => ({
  kind: 'file', name, size, lastModified: 1, mimeType: null,
  file: new Blob([new Uint8Array(size).fill(7)]),
});

async function seedLocalFileOnStage(stageIndex: Loose) {
  const { added } = await lib.importLocalFiles([ref('mine.wav')], { scope: COLLECTION });
  const id = added[0].id;
  await lib.whenLocalCopiesSettled();
  await store.patchLocalEntry(id, { peaks: { data: [1, 2] }, analysis: 'ready' });
  await store.writeLocalRailArrangement(COLLECTION, { ids: [id], stages: { [stageIndex]: id } });
  // A reload: the tab's memory goes, the disk stays.
  lib.resetLocalLibraryForTests();
  store.resetLocalLibraryStoreForTests();
  return id;
}

async function startApp(layout: Loose) {
  window.history.replaceState({}, '', `/?collection=${COLLECTION}`);
  const { createCollectionApp } = await import('../../src/multi/createCollectionApp');
  const { clearRoomRoster } = await import('../../src/room/roomRoster');
  clearRoomRoster();
  const app = createCollectionApp({
    collectionData: {
      collectionId: COLLECTION,
      roster: ROSTER.map((e) => ({ ...e })),
      permissions: { canView: true, canEdit: true },
      layout,
    },
    makeVoiceSession: vi.fn(),
  });
  await app.start();
  await flush();
  await flush();
  return app;
}

describe('restoring is not editing', () => {
  // The bug this pins, and it destroyed real arrangements: putting a local file back on its stage
  // went through the ordinary stage load, which ends in the app's persist. So a RELOAD wrote the
  // collection's layout — and it wrote it from whatever the cloud half had managed to restore by
  // then. When that was nothing, the saved arrangement was replaced by a row of empty stages, and
  // no later reload could bring it back. Nobody edited anything; opening the collection erased it.
  it('never writes the collection layout just because a local file came back', async () => {
    await seedLocalFileOnStage(1);
    // A saved layout naming a card the collection no longer holds: the cloud half restores NOTHING,
    // which is exactly the case where a write-back is destructive.
    const app = await startApp({ order: ['item-gone', null], subtype: 2 });
    await new Promise((r) => setTimeout(r, 200));

    const { createMultiOrbiterApp } = await import('../../src/multi/createMultiOrbiterApp');
    const booted = (createMultiOrbiterApp as Loose).mock.results[0].value.addVoice.mock.calls
      .map(([entry, index]: Loose) => [index, entry.sourceVoiceId ?? entry.voiceId]);
    expect(booted.some(([i, id]: Loose) => i === 1 && String(id).startsWith('local:')), 'local half never restored').toBe(true);

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    expect(saveCollectionLayout).not.toHaveBeenCalled();
    app.dispose();
    await flush();
    expect(saveCollectionLayout).not.toHaveBeenCalled();
  });
});

describe('a cloud card and a local file both come back', () => {
  it('keeps the collection layout when the local half restores beside it', async () => {
    await seedLocalFileOnStage(1);
    const app = await startApp({ order: ['item-a', null], subtype: 2 });
    // Let the local library boot and its restore run.
    await new Promise((r) => setTimeout(r, 200));

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    app.dispose(); // flushes any pending layout write
    await flush();

    const { createMultiOrbiterApp } = await import('../../src/multi/createMultiOrbiterApp');
    const booted = (createMultiOrbiterApp as Loose).mock.results[0].value.addVoice.mock.calls
      .map(([entry, index]: Loose) => [index, entry.sourceVoiceId ?? entry.voiceId]);
    // The test is only worth anything if BOTH halves actually ran.
    expect(booted.some(([i, id]: Loose) => i === 0 && id === 'item-a'), 'cloud half never restored').toBe(true);
    expect(booted.some(([i, id]: Loose) => i === 1 && String(id).startsWith('local:')), 'local half never restored').toBe(true);

    const writes = (saveCollectionLayout as Loose).mock.calls.map(([, l]: Loose) => l.order);
    // Whatever was written, the collection must never have been told stage 0 is empty.
    for (const order of writes) expect(order[0]).toBe('item-a');
  });
});
