// @vitest-environment jsdom
/**
 * Removing a card from a mixed collection, from the multi-orbiter view.
 *
 * The rail in this view is the main place a mixed collection's full list is visible, so it is where the
 * collection is managed. These lock the parts that decide whether that management is safe:
 *   - WHO is offered it: only a viewer who may edit, only a real collection (not the queue), and never
 *     inside a room, where the pool is the creator's and is dealt to everyone;
 *   - WHAT is written: the existing `remove` item mutation, keyed by the COLLECTION ITEM id;
 *   - WHEN the list changes: after the write succeeds, never before — and a failed write leaves the
 *     card where it is rather than lying about the collection's contents;
 *   - what does NOT change: a copy of that entry playing on a stage keeps playing, and keeps its
 *     title and artwork.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const calls: Loose[] = [];
const removeResult = vi.hoisted((): Loose => ({ fail: null }));

vi.mock('../../src/ui/react/studio/multiStage/MultiStageStudio', () => ({
  mountMultiStageStudio: vi.fn(() => ({
    ready: Promise.resolve({ acquireCell: () => true, setActiveIndex: vi.fn(), focusIndex: vi.fn() }),
    update: vi.fn(),
    dispose: vi.fn(),
  })),
}));
vi.mock('../../src/multi/createMultiOrbiterApp', () => ({
  createMultiOrbiterApp: vi.fn(() => ({
    host: {}, voices: [], renderHost: {},
    start: vi.fn(async () => {}),
    addVoice: vi.fn(async (entry) => { calls.push({ op: 'add', trackId: entry.trackId }); return entry.voiceId; }),
    removeVoice: vi.fn(),
    dispose: vi.fn(),
    voiceSettled: vi.fn(async () => ({ ok: true, audioReady: true })),
  })),
}));
vi.mock('../../src/multi/renderHost', () => ({ createViewportCompositor: vi.fn(() => ({})) }));
vi.mock('../../src/input/midi/MIDIController', () => ({ MIDIControllerInstance: null }));
vi.mock('../../src/input/KeyboardController', () => ({ KeyboardController: { initialize: vi.fn() } }));
vi.mock('../../src/api/dataManager/loaders', () => ({
  primeTrackReleaseCache: vi.fn(() => false),
  primeOrbiterReleaseCache: vi.fn(() => false),
  primeWorldReleaseCache: vi.fn(() => false),
  ensurePlayableTrackRelease: vi.fn(async (trackId) => ({ trackId })),
  fetchTrackRelease: vi.fn(async (trackId) => ({ trackId })),
  fetchOrbiterRelease: vi.fn(async () => ({})),
  fetchEntangledWorldRelease: vi.fn(async () => ({})),
}));
vi.mock('../../src/api/collectionDataService', () => ({
  saveCollectionLayout: vi.fn(async () => true),
  removeCollectionItem: vi.fn(async (collectionId, itemId) => {
    calls.push({ op: 'remove', collectionId, itemId });
    if (removeResult.fail) throw removeResult.fail;
    return true;
  }),
}));
vi.mock('../../src/core/AppNotifications', () => ({
  default: { showToast: vi.fn((message, type) => { calls.push({ op: 'toast', type, message }); }) },
}));
// The room boot mounts the waiting room (React + the design library); these suites are about the decks.
vi.mock('../../src/room/mountWaitingRoom', () => ({ mountWaitingRoom: vi.fn() }));
vi.mock('../../src/sync/init', () => ({ ensureRoomClientArmed: vi.fn() }));
vi.mock('../../src/room/roomClient', () => ({
  updateRoomVoiceOrder: vi.fn(),
  roomOwnsDeck: vi.fn(() => true),
  getRoomClient: vi.fn(() => ({ publishOwnStates: vi.fn(), leaveRoom: vi.fn() })),
}));
vi.mock('../../src/room/roomDeckBridge', () => ({
  publishDeckLoad: vi.fn(() => 'load-1'),
  publishDeckClear: vi.fn(),
  notifyDeckLoaded: vi.fn(),
  markDeckLoadFailed: vi.fn(),
  setDeckLoadApplier: vi.fn(),
  setDeckClearApplier: vi.fn(),
  setDeckContentsProvider: vi.fn(),
  setDeckPendingProvider: vi.fn(),
  setHandConsumedHandlers: vi.fn(),
  resetDeckBridge: vi.fn(),
}));

async function load(search: Loose) {
  vi.resetModules();
  calls.length = 0;
  window.history.replaceState({}, '', `/${search}`);
  const { createCollectionApp } = await import('../../src/multi/createCollectionApp');
  const { clearRoomRoster } = await import('../../src/room/roomRoster');
  clearRoomRoster();
  return { createCollectionApp };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

const ROSTER = [
  { voiceId: 'item-a', itemId: 'item-a', trackId: 'ta', entityType: 'track', title: 'Alpha' },
  { voiceId: 'item-b', itemId: 'item-b', trackId: 'tb', entityType: 'track', title: 'Beta' },
];

const collectionData = (overrides: Loose = {}) => ({
  collectionId: 'col-1',
  roster: ROSTER.map((entry) => ({ ...entry })),
  permissions: { canView: true, canEdit: true },
  ...overrides,
});

/** The props the studio was mounted with, and the latest props pushed into it. */
async function studioProps() {
  const m = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
  const mounted = (m.mountMultiStageStudio as Loose).mock.results[0].value;
  const updates = mounted.update.mock.calls.map(([next]: Loose) => next);
  return { mount: (m.mountMultiStageStudio as Loose).mock.calls[0][0], updates, mounted };
}

async function startApp(search: Loose, data: Loose) {
  const { createCollectionApp } = await load(search);
  const app = createCollectionApp({ collectionData: data, makeVoiceSession: vi.fn() });
  await app.start();
  await flush();
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  removeResult.fail = null;
});
afterEach(() => { vi.restoreAllMocks(); });

describe('who is offered the removal', () => {
  it('offers it to an editor of a real collection', async () => {
    const app = await startApp('?collection=col-1', collectionData());
    const { mount } = await studioProps();
    expect(typeof mount.onRemoveEntry).toBe('function');
    app.dispose();
  });

  it('withholds it from a viewer who cannot edit', async () => {
    const app = await startApp('?collection=col-1', collectionData({ permissions: { canView: true, canEdit: false } }));
    const { mount } = await studioProps();
    expect(mount.onRemoveEntry).toBeNull();
    app.dispose();
  });

  it('offers it in QUEUE mode too — your own queue is yours to manage', async () => {
    const app = await startApp(
      '?queue=me',
      collectionData({ sequential: true, collectionId: null, permissions: { canView: true, canEdit: false }, persistQueueOrder: vi.fn() }),
    );
    const { mount } = await studioProps();
    expect(typeof mount.onRemoveEntry).toBe('function');
    // …and says so in the queue's own words.
    expect(mount.removeEntryLabelKey).toBe('studio.menu.removeFromQueue');
    app.dispose();
  });

  it('withholds it for an ad-hoc ?tracks= list — it must never overwrite the stored queue', async () => {
    const app = await startApp(
      '?tracks=ta,tb',
      collectionData({ sequential: true, collectionId: null, permissions: { canView: true, canEdit: false } }),
    );
    const { mount } = await studioProps();
    expect(mount.onRemoveEntry).toBeNull();
    app.dispose();
  });

  it('withholds it in a room even in QUEUE mode — a room is to play in, not to administer', async () => {
    const app = await startApp(
      '?queue=me&room=rm-1&decks=2',
      collectionData({ sequential: true, collectionId: null, persistQueueOrder: vi.fn() }),
    );
    const { mount } = await studioProps();
    expect(mount.onRemoveEntry).toBeNull();
    app.dispose();
  });

  it("withholds it in a room — the pool is the creator's, dealt to everyone", async () => {
    const app = await startApp('?collection=col-1&room=rm-1&decks=2', collectionData());
    const { mount } = await studioProps();
    expect(mount.onRemoveEntry).toBeNull();
    app.dispose();
  });
});

describe('removing a card', () => {
  it('writes the remove mutation with the ITEM id and drops the card from the rail', async () => {
    const app = await startApp('?collection=col-1', collectionData());
    const { mount } = await studioProps();

    await mount.onRemoveEntry('item-a');
    await flush();

    expect(calls).toContainEqual({ op: 'remove', collectionId: 'col-1', itemId: 'item-a' });

    const { updates } = await studioProps();
    const lastEntries = [...updates].reverse().find((next) => next.entries)?.entries;
    expect(lastEntries.map((entry: Loose) => entry.voiceId)).toEqual(['item-b']);
    expect(calls.some((c) => c.op === 'toast' && c.type === 'success')).toBe(true);
    app.dispose();
  });

  it('KEEPS the card when the write fails — the rail never claims a removal that did not happen', async () => {
    const app = await startApp('?collection=col-1', collectionData());
    const { mount } = await studioProps();
    removeResult.fail = Object.assign(new Error('nope'), { status: 403, code: 'FORBIDDEN' });

    await mount.onRemoveEntry('item-a');
    await flush();

    const { updates } = await studioProps();
    const lastEntries = [...updates].reverse().find((next) => next.entries)?.entries;
    // No entries push at all, or one that still holds both cards — either way nothing was dropped.
    if (lastEntries) expect(lastEntries.map((entry: Loose) => entry.voiceId)).toEqual(['item-a', 'item-b']);
    expect(calls.some((c) => c.op === 'toast' && c.type === 'error')).toBe(true);
    app.dispose();
  });

  it("drops the card when the backend says it was ALREADY GONE — no ghost that every retry 404s on", async () => {
    // The same collection open twice (another tab, or root's collection view): the other one removed
    // this item first. "It is not in the collection" is what was asked for, so this is not a failure.
    const app = await startApp('?collection=col-1', collectionData());
    const { mount } = await studioProps();
    removeResult.fail = Object.assign(new Error('gone'), { status: 404, code: 'ITEM_NOT_FOUND' });

    await mount.onRemoveEntry('item-a');
    await flush();

    const { updates } = await studioProps();
    const lastEntries = [...updates].reverse().find((next) => next.entries)?.entries;
    expect(lastEntries.map((entry: Loose) => entry.voiceId)).toEqual(['item-b']);
    expect(calls.some((c) => c.op === 'toast' && c.type === 'error')).toBe(false);
    app.dispose();
  });

  it('KEEPS the card on a bare 404 — that is a broken request, not an item that was already gone', async () => {
    const app = await startApp('?collection=col-1', collectionData());
    const { mount } = await studioProps();
    removeResult.fail = Object.assign(new Error('nope'), { status: 404, code: 'remove-failed' });

    await mount.onRemoveEntry('item-a');
    await flush();

    const { updates } = await studioProps();
    const lastEntries = [...updates].reverse().find((next) => next.entries)?.entries;
    if (lastEntries) expect(lastEntries.map((entry: Loose) => entry.voiceId)).toEqual(['item-a', 'item-b']);
    expect(calls.some((c) => c.op === 'toast' && c.type === 'error')).toBe(true);
    app.dispose();
  });

  it('tells the studio the rail can no longer start a stage once the last playable card goes', async () => {
    const app = await startApp(
      '?collection=col-1',
      collectionData({
        roster: [
          { voiceId: 'item-a', itemId: 'item-a', trackId: 'ta', entityType: 'track', title: 'Alpha' },
          { voiceId: 'item-w', itemId: 'item-w', entangledWorldId: 'wa', entityType: 'world', title: 'A World' },
        ],
      }),
    );
    const { mount } = await studioProps();
    expect(mount.noPlayableEntries).toBe(false);

    await mount.onRemoveEntry('item-a'); // the only bootable card
    await flush();

    const { updates } = await studioProps();
    const last = [...updates].reverse().find((next) => next.noPlayableEntries !== undefined);
    expect(last.noPlayableEntries).toBe(true);
    app.dispose();
  });

  it('sends ONE request when the same card is removed twice in a row', async () => {
    const app = await startApp('?collection=col-1', collectionData());
    const { mount } = await studioProps();

    await Promise.all([mount.onRemoveEntry('item-a'), mount.onRemoveEntry('item-a')]);
    await flush();

    expect(calls.filter((c) => c.op === 'remove')).toHaveLength(1);
    app.dispose();
  });

  it('never writes for an entry with no collection item behind it', async () => {
    // The rail marks such a card un-removable, so the action is never offered on it; asking anyway
    // (a stale handler) is a no-op rather than a request built from a guessed id.
    const app = await startApp(
      '?collection=col-1',
      collectionData({ roster: [{ voiceId: 'track-only', itemId: null, trackId: 'ta', entityType: 'track', title: 'Alpha' }] }),
    );
    const { mount } = await studioProps();

    await mount.onRemoveEntry('track-only');
    await flush();

    expect(calls.some((c) => c.op === 'remove')).toBe(false);
    app.dispose();
  });

  it('leaves a stage playing that card intact — with its title, not a blank stage', async () => {
    const app = await startApp('?collection=col-1', collectionData());
    const { mount } = await studioProps();

    mount.onLoadStage(0, { voiceId: 'item-a', trackId: 'ta', entityType: 'track', title: 'Alpha', bootable: true });
    await flush();
    await flush();

    await mount.onRemoveEntry('item-a');
    await flush();

    const { updates } = await studioProps();
    const last = [...updates].reverse().find((next) => next.stageEntries);
    // The card left the rail…
    expect(last.entries.map((entry: Loose) => entry.voiceId)).toEqual(['item-b']);
    // …and the stage it was dealt onto still knows what it is playing.
    expect(last.stageEntries[0]).toMatchObject({ voiceId: 'item-a', title: 'Alpha' });
    app.dispose();
  });
});

describe('removing a track from the QUEUE', () => {
  const queueData = (persistQueueOrder: Loose) =>
    collectionData({
      sequential: true,
      collectionId: null,
      permissions: { canView: true, canEdit: false },
      roster: [
        { voiceId: 'queue-0-ta', trackId: 'ta', entityType: 'track', title: 'Alpha' },
        { voiceId: 'queue-1-tb', trackId: 'tb', entityType: 'track', title: 'Beta' },
      ],
      persistQueueOrder,
    });

  it('drops the card and writes the queue MINUS that track', async () => {
    const persistQueueOrder = vi.fn();
    const app = await startApp('?queue=me', queueData(persistQueueOrder));
    const { mount } = await studioProps();

    await mount.onRemoveEntry('queue-0-ta');
    await flush();

    expect(persistQueueOrder).toHaveBeenCalledWith(['tb'], {
      allowEmpty: true,
      immediate: true,
      preferredCurrentTrackId: 'tb',
    });
    const { updates } = await studioProps();
    const lastEntries = [...updates].reverse().find((next) => next.entries)?.entries;
    expect(lastEntries.map((entry: Loose) => entry.voiceId)).toEqual(['queue-1-tb']);
    expect(calls.some((c) => c.op === 'toast' && c.type === 'success')).toBe(true);
    app.dispose();
  });

  it('writes an EMPTY queue when the last track is taken out', async () => {
    // Emptying the queue is a real intention, so the write-back's empty-list guard (there to survive a
    // boot race) is opted out of explicitly — otherwise the removal would show on screen and never stick.
    const persistQueueOrder = vi.fn();
    const app = await startApp('?queue=me', queueData(persistQueueOrder));
    const { mount } = await studioProps();

    await mount.onRemoveEntry('queue-0-ta');
    await mount.onRemoveEntry('queue-1-tb');
    await flush();

    expect(persistQueueOrder).toHaveBeenLastCalledWith([], {
      allowEmpty: true,
      immediate: true,
      preferredCurrentTrackId: null,
    });
    app.dispose();
  });

  it('never calls the COLLECTION item write in queue mode', async () => {
    const app = await startApp('?queue=me', queueData(vi.fn()));
    const { mount } = await studioProps();

    await mount.onRemoveEntry('queue-0-ta');
    await flush();

    expect(calls.some((c) => c.op === 'remove')).toBe(false);
    app.dispose();
  });
});
