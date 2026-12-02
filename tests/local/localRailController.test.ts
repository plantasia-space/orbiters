// The controller's gate in front of the app's stage load: a room refuses a local card visibly, a
// card without its waveform waits (and loads itself when the coarse pass lands), a hosted card
// passes untouched. And the drawer card a local entry becomes.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const toasts = vi.hoisted(() => [] as { message: string; type: string }[]);
vi.mock('../../src/core/AppNotifications.ts', () => ({
  default: { showToast: vi.fn((message: string, type: string) => toasts.push({ message, type })) },
}));
vi.mock('../../src/i18n/index.ts', () => ({ getT: () => (key: string) => key }));
const voices = vi.hoisted(() => ({ list: [] as FakeVoice[] }));
vi.mock('../../src/voice/VoiceRegistry', () => ({
  voiceRegistry: { all: () => voices.list, get: (id: string) => voices.list.find((v) => v.id === id) ?? null },
}));

/** What the store hands back at `start()`, and what the app says its stages hold right now. */
const arrangement = vi.hoisted(() => ({
  stored: { ids: [], stages: {} } as { ids: string[]; stages: Record<string, string>; swaps?: Record<string, StageSwap>; panel?: Record<string, unknown> },
  railIds: [] as string[],
  stageIds: [] as (string | null)[],
  free: [] as boolean[],
  stageSwaps: new Map<number, StageSwap>(),
}));

const library = vi.hoisted(() => ({
  entries: new Map<string, LocalEntry>(),
  status: new Map<string, string>(),
  listeners: new Set<() => void>(),
  analysed: [] as string[],
  analysing: null as unknown,
  queue: { jobs: {} as Record<string, unknown>, running: false, done: 0, total: 0, active: null, queued: [] as string[] },
}));
vi.mock('../../src/local/localLibrary', () => ({
  LOCAL_STATUS: { READY: 'ready', ANALYSING: 'analysing', PERMISSION: 'permission', MISSING: 'missing', FAILED: 'failed', DEFERRED: 'deferred', COPYING: 'copying' },
  bootLocalLibrary: vi.fn(async () => {}),
  ensureLocalEntryAnalysed: vi.fn((id: string) => library.analysed.push(id)),
  importLocalFiles: vi.fn(),
  aiffNeedingCopy: vi.fn(async () => ({ ask: [], compressed: [] })),
  // Mirrors the real predicate: reachable, and with a waveform in hand (or deferred, which is
  // analysed on demand). A test whose mock is looser than the code is a test that lies.
  isLocalEntryStageable: (id: string) => {
    const status = library.status.get(id) ?? 'ready';
    if (['missing', 'permission', 'failed'].includes(status)) return false;
    return Boolean(library.entries.get(id)?.peaks) || status === 'deferred';
  },
  listLocalLibrary: () => [...library.entries.values()],
  localAnalysisPercent: () => null,
  localCoverUrl: () => null,
  localCopyPercent: () => null,
  localCopyFailureOf: () => null,
  localFilesAreCopied: () => false,
  whenLocalCopiesSettled: () => Promise.resolve(),
  localStatusOf: (id: string) => library.status.get(id) ?? 'ready',
  locateLocalEntry: vi.fn(),
  readLocalEntryById: (id: string) => library.entries.get(id) ?? null,
  readLocalLibrarySummary: () => ({ total: library.entries.size, missing: 0, needPermission: 0, analysing: library.analysing, platform: 'chrome' }),
  readLocalArrangement: vi.fn(async () => arrangement.stored),
  scopesOf: (entry: LocalEntry | null) => (Array.isArray(entry?.scopes) ? entry.scopes : []),
  localScopeName: () => null,
  addScopeToEntry: vi.fn(async () => null),
  removeLocalEntryFromScope: vi.fn(async () => ({ removed: true, copyDeleted: true, remainingScopes: 0 })),
  requestLocalAccess: vi.fn(async () => 0),
  resumePendingAnalysis: vi.fn(),
  setLocalLoudnessListener: vi.fn(),
  setLocalTempoListener: vi.fn(),
  searchFolderForMissing: vi.fn(),
  subscribeToLocalLibrary: (listener: () => void) => {
    library.listeners.add(listener);
    return () => library.listeners.delete(listener);
  },
  writeLocalArrangement: vi.fn(),
  writeLocalPanel: vi.fn(async () => {}),
}));
vi.mock('../../src/local/analysis/localAnalysisQueue', () => ({
  readQueueState: () => library.queue,
  readJobState: (id: string) => library.queue.jobs[id] ?? null,
}));
vi.mock('../../src/local/localFileAccess', () => ({ collectDroppedFiles: vi.fn(), pickLocalFiles: vi.fn() }));
// The library OPENED in these tests. Left to the real module it answers false (there is no
// IndexedDB here), and the controller then refuses to prune placements — correctly, but it would
// make every "forgets a placement" test pass for the wrong reason.
const store = vi.hoisted(() => ({ open: true }));
vi.mock('../../src/local/localLibraryStore', () => ({
  isLocalStoreOpen: () => store.open,
  readLocalFlag: vi.fn(async () => true),
  writeLocalFlag: vi.fn(async () => {}),
}));

import { createLocalRailController, toLocalDrawerEntry, type StageSwap } from '../../src/local/localRailController';
import type { LocalEntry } from '../../src/local/localLibraryStore';
import type { FileRef } from '../../src/local/localFileAccess';

/** A library row as these tests write one: only the fields a test is about. */
const fake = (row: Record<string, unknown>) => row as unknown as LocalEntry;

/** A voice as the controller reaches into one: its engine's track and its deck. */
interface FakeVoice {
  id: string;
  audioEngine?: { playbackTrackData?: { trackId: string; metadata?: Record<string, unknown> }; _applyNormalizationGain?: () => void; [field: string]: unknown };
  deck?: { setNativeTempo?: (bpm: number) => void };
}

const ID = 'local:cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OTHER = 'local:dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function build({ inRoom = false } = {}) {
  const applyEntries = vi.fn();
  const updateStudio = vi.fn();
  // The app's own flow: a card taking a stage IS a persist moment (`maybePersist`). Stubbing the
  // load without it would let the controller's bookkeeping pass a test the real app fails.
  // `controller` below is only ever CALLED after it is built, so the forward reference is safe.
  const loadStage = vi.fn((index: number, entry: { voiceId: string; [field: string]: unknown }, { persist = true, swap = null }: { persist?: boolean; swap?: StageSwap | null } = {}) => {
    arrangement.stageIds[index] = entry.voiceId;
    // `replaceStage` RECORDS the pairing it is handed, and the app's record is what the controller
    // reads back at the next persist. A stub that ignored `swap` would let a lost pairing pass.
    if (swap) arrangement.stageSwaps.set(index, { ...swap });
    else arrangement.stageSwaps.delete(index);
    // The app persists on a real load and NOT on a restore. A stub that always persists is testing
    // the behaviour this branch removed.
    if (persist) controller.persistArrangement();
  });
  const controller = createLocalRailController({
    scopeKey: 'col-1',
    applyEntries,
    loadStage,
    updateStudio,
    inRoom: () => inRoom,
    // The app always reports EVERY visible stage, empty ones as null — `stageSourceIds()` walks to
    // `targetSubtype`. A ragged array would hide a stage the controller should have had an opinion on.
    readArrangement: () => ({
      railIds: arrangement.railIds,
      stageIds: [0, 1, 2, 3].map((index) => arrangement.stageIds[index] ?? null),
      stageSwaps: arrangement.stageSwaps,
    }),
    stageIsFree: (index: number) => arrangement.free[index] !== false && !arrangement.stageIds[index],
  });
  return { controller, loadStage, applyEntries, updateStudio };
}

beforeEach(() => {
  toasts.length = 0;
  library.entries.clear();
  library.status.clear();
  library.listeners.clear();
  library.analysed.length = 0;
  library.analysing = null;
  library.queue = { jobs: {}, running: false, done: 0, total: 0, active: null, queued: [] };
  voices.list = [];
  vi.clearAllMocks();
  arrangement.stored = { ids: [], stages: {} };
  arrangement.railIds = [];
  arrangement.stageIds = [];
  arrangement.free = [];
  arrangement.stageSwaps = new Map();
  store.open = true;
});

/** The write the controller last made, as `{ ids, stages }`. */
async function lastWrite(): Promise<{ ids?: unknown; stages?: unknown; swaps?: unknown } | null> {
  const { writeLocalArrangement } = await import('../../src/local/localLibrary');
  return vi.mocked(writeLocalArrangement).mock.calls.at(-1)?.[1] ?? null;
}

describe('the local rail controller', () => {
  it('lets a hosted card through untouched', () => {
    const { controller } = build();
    expect(controller.beforeLoadStage(0, { voiceId: 'citem-1', trackId: 'track-1' })).toBe(true);
    expect(toasts).toEqual([]);
  });

  it('refuses a local card in a room, and says so', () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: {} }));
    const { controller, loadStage } = build({ inRoom: true });
    expect(controller.beforeLoadStage(1, { voiceId: ID, trackId: ID })).toBe(false);
    expect(toasts[0]).toEqual({ message: 'studio.local.roomDropRefused', type: 'warning' });
    expect(loadStage).not.toHaveBeenCalled();
  });

  it('holds a card without a waveform, starts its analysis, and loads it when the coarse pass lands', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: null, analysis: 'deferred' }));
    library.status.set(ID, 'deferred');
    const { controller, loadStage } = build();
    await controller.start();
    expect(controller.beforeLoadStage(2, { voiceId: ID, trackId: ID })).toBe(false);
    expect(library.analysed).toEqual([ID]);
    expect(loadStage).not.toHaveBeenCalled();

    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] }, analysis: 'coarse' }));
    library.status.set(ID, 'ready');
    library.listeners.forEach((listener) => listener());
    expect(loadStage).toHaveBeenCalledTimes(1);
    expect(loadStage.mock.calls[0][0]).toBe(2);
    expect(loadStage.mock.calls[0][1].voiceId).toBe(ID);
  });

  it('retires a waiting card when its stage is taken by another card or cleared', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: null, analysis: 'pending' }));
    library.status.set(ID, 'analysing');
    const { controller, loadStage } = build();
    await controller.start();
    expect(controller.beforeLoadStage(1, { voiceId: ID, trackId: ID })).toBe(false);
    controller.stageChanged(1, 'citem-9');
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] }, analysis: 'coarse' }));
    library.status.set(ID, 'ready');
    library.listeners.forEach((listener) => listener());
    expect(loadStage).not.toHaveBeenCalled();
  });

  it('drops a waiting card whose permission was declined instead of asking again', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] } }));
    library.status.set(ID, 'permission');
    const { controller, loadStage } = build();
    await controller.start();
    const { requestLocalAccess } = await import('../../src/local/localLibrary');
    expect(controller.beforeLoadStage(0, { voiceId: ID, trackId: ID })).toBe(false);
    expect(requestLocalAccess).toHaveBeenCalledTimes(1);
    // Still declined: every later library change leaves it alone.
    library.listeners.forEach((listener) => listener());
    library.listeners.forEach((listener) => listener());
    expect(requestLocalAccess).toHaveBeenCalledTimes(1);
    expect(loadStage).not.toHaveBeenCalled();
  });

  it('opens the missing list instead of loading a missing card', () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: {} }));
    library.status.set(ID, 'missing');
    const { controller, updateStudio } = build();
    expect(controller.beforeLoadStage(0, { voiceId: ID, trackId: ID })).toBe(false);
    const last = updateStudio.mock.calls.at(-1)![0];
    expect(last.localRail.missingOpen).toBe(true);
  });

  it('shapes a local entry as a track card that is never collection-removable', () => {
    library.entries.set(ID, fake({ id: ID, name: 'take.wav', folder: '~/Music', peaks: {}, path: null, durationSec: 3 }));
    const card = toLocalDrawerEntry(library.entries.get(ID)!);
    expect(card).toMatchObject({ voiceId: ID, trackId: ID, entityType: 'track', title: 'take.wav', subtitle: '~/Music', bootable: true, removable: false });
    expect(card.local.status).toBe('ready');
  });

  // A card is about the music, so the file's own title and artist win on it — while the FILE name
  // stays what the local files page lists and what the folder on disk shows.
  it('puts the tags on the card, and falls back to the file name and the folder', () => {
    library.entries.set(ID, fake({
      id: ID,
      name: '028. bedouin - hologram (original mix).mp3',
      folder: '~/Music',
      scopes: ['col-1'],
      tags: { title: 'Hologram', artist: 'Bedouin', album: 'Salt Water' },
    }));
    expect(toLocalDrawerEntry(library.entries.get(ID)!)).toMatchObject({
      title: 'Hologram',
      subtitle: 'Bedouin',
    });

    library.entries.set(ID, fake({ id: ID, name: 'take.wav', folder: '~/Music', scopes: ['col-1'] }));
    expect(toLocalDrawerEntry(library.entries.get(ID)!)).toMatchObject({
      title: 'take.wav',
      subtitle: '~/Music',
    });
  });

  it('remembers only local ids, from the rail and from the stages', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] }, scopes: ['col-1'] }));
    const { controller } = build();
    await controller.start();
    arrangement.railIds = ['citem-1', ID, 'citem-2'];
    arrangement.stageIds = ['citem-1', ID];
    controller.persistArrangement();
    expect(await lastWrite())!.toEqual({ ids: [ID], stages: { 1: ID }, swaps: {} });
  });

  it('writes nothing before the stored arrangement has been read', async () => {
    const { writeLocalArrangement } = await import('../../src/local/localLibrary');
    vi.mocked(writeLocalArrangement).mockClear();
    const { controller } = build();
    arrangement.railIds = [];
    controller.persistArrangement();
    expect(writeLocalArrangement).not.toHaveBeenCalled();
  });
});

describe('putting local files back on their stages', () => {
  it('writes nothing at all while restoring', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] }, scopes: ['col-1'] }));
    arrangement.railIds = [ID];
    arrangement.stored = { ids: [ID], stages: { 0: ID } };
    const { controller, loadStage } = build();
    await controller.start();
    expect(loadStage).toHaveBeenCalledTimes(1);
    expect(loadStage.mock.calls[0][2]).toEqual({ focus: false, persist: false, swap: null });
    expect(await lastWrite())!.toBeNull();
  });

  it('stages every remembered file that is reachable', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] }, scopes: ['col-1'] }));
    library.entries.set(OTHER, fake({ id: OTHER, name: 'b.wav', peaks: { data: [] }, scopes: ['col-1'] }));
    arrangement.stored = { ids: [ID, OTHER], stages: { 0: ID, 2: OTHER } };
    const { controller, loadStage } = build();
    await controller.start();
    expect(loadStage.mock.calls.map(([index, entry]) => [index, entry.voiceId])).toEqual([
      [0, ID],
      [2, OTHER],
    ]);
  });

  it('does not evict a hosted track that already holds the stage', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] }, scopes: ['col-1'] }));
    arrangement.stored = { ids: [ID], stages: { 0: ID } };
    arrangement.free = [false];
    const { controller, loadStage } = build();
    await controller.start();
    expect(loadStage).not.toHaveBeenCalled();
  });

  it('leaves a file whose original has moved in the rail, silently', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] }, scopes: ['col-1'] }));
    library.status.set(ID, 'missing');
    arrangement.stored = { ids: [ID], stages: { 0: ID } };
    const { controller, loadStage, updateStudio } = build();
    await controller.start();
    expect(loadStage).not.toHaveBeenCalled();
    // No locator, no permission sheet: nobody asked for anything on a reload.
    expect(toasts).toEqual([]);
    expect(updateStudio.mock.calls.at(-1)![0].localRail.missingOpen).toBe(false);
  });

  it('keeps a placement it could not restore, so locating the file brings it back', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] }, scopes: ['col-1'] }));
    library.status.set(ID, 'missing');
    arrangement.stored = { ids: [ID], stages: { 0: ID } };
    const { controller } = build();
    await controller.start();
    arrangement.railIds = [ID];
    arrangement.stageIds = [null, null];
    controller.persistArrangement();
    expect(await lastWrite())!.toEqual({ ids: [ID], stages: { 0: ID }, swaps: {} });
  });

  it('forgets a placement whose file is no longer in this collection', async () => {
    arrangement.stored = { ids: [ID], stages: { 0: ID } };
    const { controller, loadStage } = build();
    await controller.start();
    expect(loadStage).not.toHaveBeenCalled();
    // A boot writes NOTHING — a tab whose store did not open reports an empty library, and an
    // eager write there would erase the record. The prune shows up on the next real persist.
    expect(await lastWrite())!.toBeNull();

    await controller.persistArrangement();
    expect(await lastWrite())!.toEqual({ ids: [], stages: {}, swaps: {} });
  });

  it('waits for a file still being analysed rather than booting it empty', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: null, analysis: 'pending' }));
    library.status.set(ID, 'analysing');
    arrangement.stored = { ids: [ID], stages: { 1: ID } };
    const { controller, loadStage } = build();
    await controller.start();
    expect(loadStage).not.toHaveBeenCalled();
    expect(library.analysed).toEqual([]);

    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] }, analysis: 'coarse' }));
    library.status.set(ID, 'ready');
    library.listeners.forEach((listener) => listener());
    expect(loadStage.mock.calls[0][0]).toBe(1);
  });

  it("drops a stage's remembered pairing when a different file takes that stage", async () => {
    // The swap belonged to the file that was there. Kept, it would put the previous file's orbiter
    // on this one at the next restore — a pairing nobody chose, on a card that never had it.
    arrangement.stored = { ids: [ID], stages: { 0: ID }, swaps: { 0: { orbiterId: 'orb-x' } } };
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: {} }));
    library.entries.set(OTHER, fake({ id: OTHER, name: 'b.wav', peaks: {} }));
    const { controller, loadStage } = build();
    await controller.start();

    // Through the app's own path, which is what clears its record of the stage's pairing — the
    // second file is dropped on the stage, it is not teleported onto it.
    arrangement.railIds = [ID, OTHER];
    controller.stageChanged(0, OTHER);
    loadStage(0, { voiceId: OTHER, trackId: OTHER }, { persist: false });
    await controller.persistArrangement();

    const written = (await lastWrite())!;
    expect(written.stages).toEqual({ 0: OTHER });
    expect(written.swaps).toEqual({});
  });

  it("keeps a stage's remembered pairing while the same file stays on it", async () => {
    arrangement.stored = { ids: [ID], stages: { 0: ID }, swaps: { 0: { orbiterId: 'orb-x' } } };
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: {} }));
    const { controller } = build();
    await controller.start();

    arrangement.railIds = [ID];
    await controller.persistArrangement();
    expect((await lastWrite())!.swaps).toEqual({ 0: { orbiterId: 'orb-x' } });
  });

  it('does not write the rail away while the library is still opening', async () => {
    // The studio is interactive the moment it mounts, and the library boots behind it. A persist
    // landing in that window sees a rail with no local cards on it yet — and would write `ids: []`
    // straight over the order it had just read, in memory and on disk. `held` protects the stages;
    // nothing protected the order.
    arrangement.stored = { ids: [ID, OTHER], stages: {} };
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: {} }));
    library.entries.set(OTHER, fake({ id: OTHER, name: 'b.wav', peaks: {} }));
    const { bootLocalLibrary } = await import('../../src/local/localLibrary');
    let releaseBoot: () => void = () => {};
    vi.mocked(bootLocalLibrary).mockImplementationOnce(() => new Promise<void>((resolve) => { releaseBoot = resolve; }));

    const { controller } = build();
    const starting = controller.start();
    // Let the meta read land, so we are genuinely INSIDE the window this guards — past the stored
    // record, still waiting on the library. Persisting before that would prove nothing: the flag is
    // false at that point however it is written.
    for (let i = 0; i < 5; i++) await Promise.resolve();
    // Mid-boot: the app persists, because somebody dropped a card or changed the stage count.
    await controller.persistArrangement();
    expect(await lastWrite(), 'nothing may be written before the rail is loaded').toBe(null);

    releaseBoot();
    await starting;
    // The rail now holds the local cards (`publish()` put them there), so a persist describes them.
    arrangement.railIds = [ID, OTHER];
    await controller.persistArrangement();
    expect((await lastWrite())!.ids).toEqual([ID, OTHER]);
  });

  it('keeps every placement when the library could not open at all', async () => {
    // A blocked or repaired IndexedDB open makes the library report EMPTY rather than fail. Every
    // placement then reads as "the file is gone", and pruning it — even in memory — is what the
    // next persist serializes. One bad open would forget every stage for good.
    store.open = false;
    arrangement.stored = { ids: [ID], stages: { 0: ID }, swaps: { 0: { orbiterId: 'orb-x' } } };
    const { controller } = build();
    await controller.start();

    arrangement.railIds = [ID];
    await controller.persistArrangement();
    const written = (await lastWrite())!;
    expect(written.stages).toEqual({ 0: ID });
    expect(written.swaps).toEqual({ 0: { orbiterId: 'orb-x' } });
  });

  it('forgets a stage the person emptied', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] }, scopes: ['col-1'] }));
    arrangement.railIds = [ID];
    arrangement.stored = { ids: [ID], stages: { 0: ID } };
    const { controller } = build();
    await controller.start();
    expect(arrangement.stageIds[0]).toBe(ID);

    // The person ejects it. The app tells the controller the stage changed before it persists —
    // that is what releases the hold, and without it the file would be written straight back.
    arrangement.stageIds[0] = null;
    controller.stageChanged(0);
    await controller.persistArrangement();
    expect(await lastWrite())!.toEqual({ ids: [ID], stages: {}, swaps: {} });
  });

  // The bug this pins: each restored card sets off the app's persist, and that persist reads the
  // stages as they stand. A placement whose turn had not come yet looked exactly like an empty
  // stage, and was written away before it could be restored.
  it('keeps a second placement while the first one is being restored', async () => {
    library.entries.set(ID, fake({ id: ID, name: 'a.wav', peaks: { data: [] }, scopes: ['col-1'] }));
    library.entries.set(OTHER, fake({ id: OTHER, name: 'b.wav', peaks: { data: [] }, scopes: ['col-1'] }));
    library.status.set(OTHER, 'missing');
    arrangement.railIds = [ID, OTHER];
    arrangement.stored = { ids: [ID, OTHER], stages: { 0: ID, 2: OTHER } };
    const { controller, loadStage } = build();
    await controller.start();

    // One came back; the one whose file has moved kept its stage rather than being forgotten.
    expect(loadStage.mock.calls.map(([index]) => index)).toEqual([0]);
    // The restore itself wrote nothing. The next real persist carries BOTH placements.
    expect(await lastWrite())!.toBeNull();
    await controller.persistArrangement();
    expect(await lastWrite())!.toEqual({ ids: [ID, OTHER], stages: { 0: ID, 2: OTHER }, swaps: {} });
  });
});

describe('what a folder-sized import promises about the music', () => {
  it('asks nothing and pauses nothing, however many files are dropped', async () => {
    const pause = vi.fn();
    voices.list = [{ id: 'v1', audioEngine: { isPlaying: () => true, pause, play: vi.fn() } }];
    const FOLDER = Array.from({ length: 40 }, (_, i) => fake({ id: `local:g${i}`, name: `g${i}.wav`, peaks: null, analysis: 'pending' }));
    FOLDER.forEach((entry) => library.entries.set(entry.id, fake(entry)));
    const { importLocalFiles } = await import('../../src/local/localLibrary');
    vi.mocked(importLocalFiles).mockResolvedValue({ added: FOLDER, reattached: [], linked: [], alreadyHere: [], skipped: [] });
    const { collectDroppedFiles } = await import('../../src/local/localFileAccess');
    vi.mocked(collectDroppedFiles).mockResolvedValue([{ name: 'g0.wav' } as FileRef]);
    library.analysing = { done: 3, total: 40, activeId: 'local:g3' };

    const built = build();
    await built.controller.start();
    const props = () => built.updateStudio.mock.calls.at(-1)![0].localRail;
    await props().onDropFiles({}, null);

    // Nothing to answer: the props carry no dialog state at all, only the header's one line.
    expect(pause).not.toHaveBeenCalled();
    expect(Object.keys(props()).filter((key) => /batch|stop|skip/i.test(key))).toEqual([]);
    expect(props().analysing).toEqual({ done: 3, total: 40, activeId: 'local:g3' });
  });
});

describe('AIFF this browser cannot play', () => {
  it('asks once for the whole drop, and imports only after the answer', async () => {
    const { importLocalFiles, aiffNeedingCopy } = await import('../../src/local/localLibrary');
    vi.mocked(importLocalFiles).mockClear();
    vi.mocked(importLocalFiles).mockResolvedValue({ added: [], reattached: [], linked: [], alreadyHere: [], skipped: [] });
    const refs = [{ name: 'a.aif' }, { name: 'b.aiff' }, { name: 'c.wav' }] as FileRef[];
    const { collectDroppedFiles } = await import('../../src/local/localFileAccess');
    vi.mocked(collectDroppedFiles).mockResolvedValue(refs);
    vi.mocked(aiffNeedingCopy).mockResolvedValueOnce({ ask: refs.slice(0, 2), compressed: [] });

    const built = build();
    await built.controller.start();
    const props = () => built.updateStudio.mock.calls.at(-1)![0].localRail;
    const dropped = props().onDropFiles({}, null);
    await vi.waitFor(() => expect(props().aiffAsk).toEqual({ names: ['a.aif', 'b.aiff'] }));
    expect(importLocalFiles).not.toHaveBeenCalled();

    props().onAiffAnswer(true);
    await dropped;
    expect(props().aiffAsk).toBeNull();
    expect(importLocalFiles).toHaveBeenCalledOnce();
    expect(vi.mocked(importLocalFiles).mock.calls[0][1]!.aiff).toEqual({ ask: refs.slice(0, 2), compressed: [], answer: 'convert' });
  });

  it('asks nothing about a compressed AIFF-C alone, and hands it to the import to report', async () => {
    const { importLocalFiles, aiffNeedingCopy } = await import('../../src/local/localLibrary');
    vi.mocked(importLocalFiles).mockClear();
    vi.mocked(importLocalFiles).mockResolvedValue({ added: [], reattached: [], linked: [], alreadyHere: [], skipped: [] });
    const loop = { name: 'loop.aifc' } as FileRef;
    const { collectDroppedFiles } = await import('../../src/local/localFileAccess');
    vi.mocked(collectDroppedFiles).mockResolvedValue([loop]);
    vi.mocked(aiffNeedingCopy).mockResolvedValueOnce({ ask: [], compressed: [loop] });
    const built = build();
    await built.controller.start();
    await built.updateStudio.mock.calls.at(-1)![0].localRail.onDropFiles({}, null);
    expect(built.updateStudio.mock.calls.every(([props]) => !props.localRail?.aiffAsk)).toBe(true);
    expect(vi.mocked(importLocalFiles).mock.calls[0][1]!.aiff).toEqual({ ask: [], compressed: [loop], answer: null });
  });

  it('names the files left out in the skipped toast', async () => {
    const { importLocalFiles } = await import('../../src/local/localLibrary');
    vi.mocked(importLocalFiles).mockResolvedValue({
      added: [], reattached: [], linked: [], alreadyHere: [],
      skipped: [{ name: 'a.aif', reason: 'aiff-declined' }, { name: 'loop.aifc', reason: 'aiff-compressed' }],
    });
    const { collectDroppedFiles } = await import('../../src/local/localFileAccess');
    vi.mocked(collectDroppedFiles).mockResolvedValue([{ name: 'a.aif' } as FileRef]);
    const built = build();
    await built.controller.start();
    toasts.length = 0;
    await built.updateStudio.mock.calls.at(-1)![0].localRail.onDropFiles({}, null);
    expect(toasts.map((toast) => toast.message)).toContain('studio.local.skipped');
  });
});

describe('the local-files panel', () => {
  it('is written on its OWN, never with a copy of the rail', async () => {
    // Two tabs on one collection: the other tab moved a file onto a stage, this one only toggles the
    // panel. If the toggle wrote the whole record, it would put this tab's stale rail back over the
    // other tab's placement.
    const { writeLocalArrangement, writeLocalPanel } = await import('../../src/local/localLibrary');
    const { controller } = build();
    await controller.start();
    vi.mocked(writeLocalArrangement).mockClear();

    controller.notePanel({ open: true, width: 480 });

    expect(writeLocalPanel).toHaveBeenCalledWith('col-1', { open: true, width: 480 });
    expect(writeLocalArrangement).not.toHaveBeenCalled();
  });

  it('can be written before the library has finished reading, without touching the rail', async () => {
    // The panel is usable from the moment the studio is up, which is before `start()` has read the
    // stored record — when the rail in memory is still empty. Because the panel's write carries only
    // the panel, there is nothing here that could flatten the rail on disk.
    const { writeLocalArrangement, writeLocalPanel } = await import('../../src/local/localLibrary');
    const { controller } = build();

    controller.notePanel({ open: true });

    expect(writeLocalPanel).toHaveBeenCalledWith('col-1', { open: true });
    expect(writeLocalArrangement).not.toHaveBeenCalled();
  });

  it('reports the stored panel to the studio once it has been read, and a change made meanwhile wins', async () => {
    arrangement.stored = { ids: [], stages: {}, panel: { open: false, width: 400 } };
    const { controller } = build();
    // Before the record is read the studio must be told it is not known yet, not that it is closed.
    expect(controller.studioProps().panelKnown).toBe(false);

    controller.notePanel({ open: true });
    await controller.start();

    const props = controller.studioProps();
    expect(props.panelKnown).toBe(true);
    expect(props.panelOpen).toBe(true);
    expect(props.panelWidth).toBe(400);
  });
});
