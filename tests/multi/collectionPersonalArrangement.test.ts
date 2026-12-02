// @vitest-environment jsdom
/**
 * A person's own arrangement of a collection: who writes which record, and which one comes back.
 *
 * The bug in the model this fixes: a person who could not EDIT a collection had their local file
 * positions remembered and their cloud card positions forgotten. Same studio, same gesture, two
 * memories. The rule now is that you write your arrangement wherever you have the right to — an
 * editor's IS the collection's, everyone else's is their own — and a reader takes their own if they
 * have one and the collection's if they do not.
 *
 * These pin the four things that rule can get wrong: writing to the wrong record, merging two
 * records instead of replacing one, leaving a personal override shadowing a collection its author
 * can now edit, and letting a room write anything at all.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const arrangement = vi.hoisted((): Loose => ({
  stored: null, saved: [], forgotten: [], mirrorCleared: [], readFails: false,
}));

vi.mock('../../src/api/collectionArrangementService', () => ({
  readCollectionArrangement: vi.fn(async () => {
    if (arrangement.readFails) throw new Error('offline');
    return arrangement.stored;
  }),
  saveCollectionArrangement: vi.fn(async (collectionId, layout) => {
    arrangement.saved.push({ collectionId, layout });
    return true;
  }),
  forgetCollectionArrangement: vi.fn(async (collectionId) => {
    arrangement.forgotten.push(collectionId);
    return true;
  }),
  forgetLocalCollectionArrangement: vi.fn(async (collectionId) => {
    arrangement.mirrorCleared.push(collectionId);
    return true;
  }),
}));

vi.mock('../../src/local/localRailController', () => ({
  createLocalRailController: vi.fn(() => ({
    start: vi.fn(async () => {}),
    dispose: vi.fn(),
    persistArrangement: vi.fn(),
    beforeLoadStage: () => true,
    stageChanged: vi.fn(),
    studioProps: () => ({ enabled: true, total: 0 }),
    isLocal: (entry: Loose) => String(entry?.voiceId ?? '').startsWith('local:'),
  })),
}));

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
    addVoice: vi.fn(async (entry, _index, publish) => {
      publish?.(entry.voiceId);
      return entry.voiceId;
    }),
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
  removeCollectionItem: vi.fn(async () => true),
}));
vi.mock('../../src/core/AppNotifications', () => ({ default: { showToast: vi.fn() } }));
// The room boot mounts the waiting room (React + the design library); these suites are about the decks.
vi.mock('../../src/room/mountWaitingRoom', () => ({ mountWaitingRoom: vi.fn() }));
vi.mock('../../src/sync/init', () => ({ ensureRoomClientArmed: vi.fn() }));
vi.mock('../../src/room/roomClient', () => ({
  updateRoomVoiceOrder: vi.fn(),
  roomOwnsDeck: vi.fn(() => true),
  getRoomClient: vi.fn(() => null),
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

const flush = () => new Promise((r) => setTimeout(r, 0));

const ROSTER = [
  { voiceId: 'item-a', itemId: 'item-a', trackId: 'ta', entityType: 'track', title: 'Alpha' },
  { voiceId: 'item-b', itemId: 'item-b', trackId: 'tb', entityType: 'track', title: 'Beta' },
];

async function startApp({
  canEdit = false,
  layout = null,
  search = '/?collection=col-1',
  sequential = false,
  persistQueueOrder,
}: { canEdit?: boolean; layout?: Loose; search?: string; sequential?: boolean; persistQueueOrder?: Loose } = {}) {
  vi.resetModules();
  window.history.replaceState({}, '', search);
  const { createCollectionApp } = await import('../../src/multi/createCollectionApp');
  const { clearRoomRoster } = await import('../../src/room/roomRoster');
  clearRoomRoster();
  const app = createCollectionApp({
    collectionData: {
      collectionId: 'col-1',
      roster: ROSTER.map((entry) => ({ ...entry })),
      permissions: { canView: true, canEdit },
      layout,
      sequential,
      ...(persistQueueOrder ? { persistQueueOrder } : {}),
    },
    makeVoiceSession: vi.fn(),
  });
  await app.start();
  await flush();
  return app;
}

/** Which source card each stage booted with, in the order the realm was told to add them. */
async function bootedStages() {
  const { createMultiOrbiterApp } = await import('../../src/multi/createMultiOrbiterApp');
  return (createMultiOrbiterApp as Loose).mock.results[0].value.addVoice.mock.calls.map(([entry, index]: Loose) => [
    index,
    entry.sourceVoiceId ?? entry.voiceId,
  ]);
}

/** Drop a card on a stage the way the studio does, and let the persist debounce be flushed. */
async function dragToStage(index: number, entry: Loose) {
  const { mountMultiStageStudio } = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
  (mountMultiStageStudio as Loose).mock.calls[0][0].onLoadStage(index, entry);
  await flush();
}

beforeEach(() => {
  vi.clearAllMocks();
  arrangement.stored = null;
  arrangement.saved = [];
  arrangement.forgotten = [];
  arrangement.mirrorCleared = [];
  arrangement.readFails = false;
});
afterEach(() => vi.restoreAllMocks());

describe('who writes which record', () => {
  it('a viewer who cannot edit keeps their own arrangement, and leaves the collection alone', async () => {
    // The reason this record exists. Before it, this person's cloud placements were the only part
    // of their arrangement nobody remembered.
    const app = await startApp({ canEdit: false });
    await dragToStage(0, ROSTER[0]);
    app.dispose();
    await flush();

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    expect(saveCollectionLayout).not.toHaveBeenCalled();
    expect(arrangement.saved.length).toBeGreaterThan(0);
    expect(arrangement.saved.at(-1)!.collectionId).toBe('col-1');
    expect(arrangement.saved.at(-1)!.layout.order[0]).toBe('item-a');
  });

  it("an editor's arrangement IS the collection's, and no personal copy is made", async () => {
    const app = await startApp({ canEdit: true });
    await dragToStage(0, ROSTER[0]);
    app.dispose();
    await flush();

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    expect(saveCollectionLayout).toHaveBeenCalled();
    expect((saveCollectionLayout as Loose).mock.calls.at(-1)[1].order[0]).toBe('item-a');
    // No second record of the same fact — that duplication is what would need a staleness guard.
    expect(arrangement.saved).toEqual([]);
  });

  it('a room writes neither record, however the person got in', async () => {
    // A room's stages are DEALT — by whoever is playing, including people with no rights here at
    // all. Saving that table as anybody's arrangement would be saving a table nobody set.
    const app = await startApp({ canEdit: true, search: '/?collection=col-1&room=rm-1&decks=2' });
    await dragToStage(0, ROSTER[0]);
    app.dispose();
    await flush();

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    expect(saveCollectionLayout).not.toHaveBeenCalled();
    expect(arrangement.saved).toEqual([]);
  });
});

describe('which arrangement comes back', () => {
  it("the collection's applies to someone who has never arranged it themselves", async () => {
    const app = await startApp({ canEdit: false, layout: { order: ['item-a', null], subtype: 2 } });
    expect(await bootedStages()).toContainEqual([0, 'item-a']);
    app.dispose();
  });

  it('a personal arrangement REPLACES the collection\'s rather than merging with it', async () => {
    // The collection puts Alpha on stage 0; this person moved it to stage 1 and left stage 0 empty.
    // Merging the two would bring Alpha back on BOTH — the single most confusing thing this could
    // do, and the reason the substitution is wholesale.
    arrangement.stored = { order: [null, 'item-a'], subtype: 2 };
    const app = await startApp({ canEdit: false, layout: { order: ['item-a', null], subtype: 2 } });

    const booted = await bootedStages();
    expect(booted).toContainEqual([1, 'item-a']);
    expect(booted.some(([index]: Loose) => index === 0), 'stage 0 must stay as this person left it: empty').toBe(false);
    app.dispose();
  });

  it('an empty stage in a personal arrangement stays empty, even where the collection fills it', async () => {
    arrangement.stored = { order: [null, null], subtype: 2 };
    const app = await startApp({ canEdit: false, layout: { order: ['item-a', 'item-b'], subtype: 2 } });

    expect(await bootedStages()).toEqual([]);
    app.dispose();
  });

  it("a read that cannot get through falls back to the collection's arrangement", async () => {
    // No network, no account, or an app deployed ahead of the endpoint: all of them land here, and
    // all of them have to degrade to what this app did before personal arrangements existed —
    // never to an empty studio.
    arrangement.readFails = true;
    const app = await startApp({ canEdit: false, layout: { order: ['item-a', null], subtype: 2 } });

    expect(await bootedStages()).toContainEqual([0, 'item-a']);
    app.dispose();
  });

  it('a personal arrangement is read before the stages are built, never applied after', async () => {
    // Applied late it would be a visible re-shuffle, and the reconcile would tear down voices it
    // had just booted from the collection's layout. The proof is that nothing was ever booted onto
    // the stage the collection names and the person emptied.
    arrangement.stored = { order: [null, 'item-b'], subtype: 2 };
    const app = await startApp({ canEdit: false, layout: { order: ['item-a', null], subtype: 2 } });

    const booted = await bootedStages();
    expect(booted).toEqual([[1, 'item-b']]);
    app.dispose();
  });

  it('a stage that was left playing a swapped orbiter comes back playing it', async () => {
    // A stage is a TRIAD. Restored from its card alone it comes back with the track and the
    // author's default pairing, and the orbiter somebody chose is silently gone.
    arrangement.stored = {
      subtype: 2,
      order: ['item-a', null],
      swaps: [{ index: 0, orbiterId: 'orb-chosen', entangledWorldId: 'world-chosen' }],
    };
    await startApp({ canEdit: false, layout: { order: ['item-a', null], subtype: 2 } });

    const { createMultiOrbiterApp } = await import('../../src/multi/createMultiOrbiterApp');
    const [entry] = (createMultiOrbiterApp as Loose).mock.results[0].value.addVoice.mock.calls[0];
    expect(entry.orbiterId).toBe('orb-chosen');
    expect(entry.entangledWorldId).toBe('world-chosen');
    // The card itself is untouched — the rail goes on showing the collection's card, not one
    // stage's version of it.
    expect(entry.sourceVoiceId).toBe('item-a');
  });

  it('only the swapped dimension is replaced', async () => {
    arrangement.stored = { subtype: 1, order: ['item-a'], swaps: [{ index: 0, orbiterId: 'orb-chosen' }] };
    await startApp({ canEdit: false, layout: { order: ['item-a'], subtype: 1 } });

    const { createMultiOrbiterApp } = await import('../../src/multi/createMultiOrbiterApp');
    const [entry] = (createMultiOrbiterApp as Loose).mock.results[0].value.addVoice.mock.calls[0];
    expect(entry.orbiterId).toBe('orb-chosen');
    // A stage that swapped an orbiter keeps whatever world its card plays with.
    expect(entry.entangledWorldId).toBeUndefined();
  });

  it('a remembered pairing survives a later change elsewhere on the rail', async () => {
    // The trap: the restore overlays the pairing onto the placement, so the stage BOOTS right
    // either way — but if the live swap record is not seeded from what was stored, the next persist
    // rebuilds it from an empty map and quietly erases every pairing the moment anything moves.
    arrangement.stored = {
      subtype: 2,
      order: ['item-a', null],
      swaps: [{ index: 0, orbiterId: 'orb-chosen' }],
    };
    const app = await startApp({ canEdit: false, layout: { order: ['item-a', null], subtype: 2 } });

    await dragToStage(1, ROSTER[1]);
    app.dispose();
    await flush();

    expect(arrangement.saved.at(-1)!.layout.swaps).toEqual([{ index: 0, orbiterId: 'orb-chosen' }]);
  });

  it("the collection's OWN swaps reach the studio for a viewer who has no arrangement", async () => {
    // The backend serializes `layout.swaps`; if the collection payload's own normalizer drops them,
    // a collection-owned pairing never restores for anybody — editor or viewer.
    await startApp({
      canEdit: false,
      layout: {
        order: ['item-a', null],
        subtype: 2,
        swaps: [{ index: 0, orbiterId: 'orb-collection' }],
      },
    });

    const { createMultiOrbiterApp } = await import('../../src/multi/createMultiOrbiterApp');
    const [entry] = (createMultiOrbiterApp as Loose).mock.results[0].value.addVoice.mock.calls[0];
    expect(entry.orbiterId).toBe('orb-collection');
  });

  it("an editor's personal record is retired by the collection save itself, not a second request", async () => {
    // Two requests can half-happen: a delete that lands when the collection write failed leaves this
    // person with neither their own arrangement nor the one they just made, and on the way out of
    // the studio the second request is the one that gets dropped. So the client issues ONE write.
    arrangement.stored = { subtype: 2, order: ['item-b', null] };
    const app = await startApp({ canEdit: true });
    await dragToStage(0, ROSTER[0]);
    app.dispose();
    await flush();

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    expect(saveCollectionLayout).toHaveBeenCalled();
    expect(arrangement.forgotten, 'the client must not delete it separately').toEqual([]);
    // And no personal copy is written either — an editor has exactly one record.
    expect(arrangement.saved).toEqual([]);
    // But this browser's COPY of the retired arrangement does have to go: it is what a boot with no
    // network reads, and one still holding it would put it back over the layout just saved.
    expect(arrangement.mirrorCleared).toEqual(['col-1']);
  });

  it('a personal-arrangement read that never answers does not hold the boot open', async () => {
    // The one request the studio waits on. A dead connection that neither resolves nor rejects
    // would otherwise keep the studio from ever opening — worse than what this feature fixes.
    const { readCollectionArrangement } = await import('../../src/api/collectionArrangementService');
    (readCollectionArrangement as Loose).mockImplementationOnce(
      (_id: string, { signal }: { signal?: Loose } = {}) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );

    vi.useFakeTimers();
    try {
      vi.resetModules();
      window.history.replaceState({}, '', '/?collection=col-1');
      const { createCollectionApp } = await import('../../src/multi/createCollectionApp');
      const { clearRoomRoster } = await import('../../src/room/roomRoster');
      clearRoomRoster();
      const app = createCollectionApp({
        collectionData: {
          collectionId: 'col-1',
          roster: ROSTER.map((entry) => ({ ...entry })),
          permissions: { canView: true, canEdit: false },
          layout: { order: ['item-a', null], subtype: 2 },
        },
        makeVoiceSession: vi.fn(),
      });
      const started = app.start();
      await vi.advanceTimersByTimeAsync(5000);
      await started;

      const { mountMultiStageStudio } = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
      expect(mountMultiStageStudio, 'the studio opened anyway').toHaveBeenCalled();
      app.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a personal arrangement carries its own stage count', async () => {
    // The count is part of how the person left the studio: someone who opened a third stage should
    // find three, even where the collection itself declares two.
    arrangement.stored = { order: [null, null, 'item-b'], subtype: 3 };
    const app = await startApp({ canEdit: false, layout: { order: ['item-a'], subtype: 1 } });

    expect(await bootedStages()).toContainEqual([2, 'item-b']);
    app.dispose();
  });
});

describe('how the studio was sized', () => {
  // The geometry — the three split ratios and the focused stage — is part of an arrangement like
  // everything else, so it follows the same rule: an editor's is the collection's, everyone else's
  // is their own, and a room writes neither.

  const GEOMETRY = {
    splitY: 0.3,
    splitXPrimary: 0.7,
    splitXSecondary: 0.4,
    focusedIndex: 1,
    // The card drawer travels with the splits: same report, same record. The local-files panel does
    // NOT — it shows files only one machine has, so it is remembered with them and never reaches
    // either of these records (see `localRailController`).
    drawerOpen: false,
    drawerHeight: 400,
  };

  /** Size the stages the way the studio reports it — a divider released, or a stage deliberately focused. */
  async function resize(geometry = GEOMETRY) {
    const { mountMultiStageStudio } = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
    (mountMultiStageStudio as Loose).mock.calls[0][0].onGeometryChange(geometry);
    await flush();
  }

  it('a viewer who cannot edit keeps their own, and the collection is not resized under its owner', async () => {
    const app = await startApp({ canEdit: false, layout: { order: ['item-a', null], subtype: 2 } });
    await resize();
    app.dispose();
    await flush();

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    expect(saveCollectionLayout).not.toHaveBeenCalled();
    expect(arrangement.saved.at(-1)!.layout).toMatchObject(GEOMETRY);
  });

  it("an editor's IS the collection's", async () => {
    const app = await startApp({ canEdit: true, layout: { order: ['item-a', null], subtype: 2 } });
    await resize();
    app.dispose();
    await flush();

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    expect((saveCollectionLayout as Loose).mock.calls.at(-1)[1]).toMatchObject(GEOMETRY);
    expect(arrangement.saved).toEqual([]);
  });

  it('rides the same debounce as the cards, so sizing and arranging are ONE write', async () => {
    // Not a second write path: the geometry is set, then a card is dropped, and what goes out is one
    // record describing both. Two paths would race — and the later one would win with a layout that
    // did not know about the other's change.
    const app = await startApp({ canEdit: true });
    await resize();
    await dragToStage(0, ROSTER[0]);
    app.dispose();
    await flush();

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    const written = (saveCollectionLayout as Loose).mock.calls.at(-1)[1];
    expect(written).toMatchObject(GEOMETRY);
    expect(written.order[0]).toBe('item-a');
  });

  it('survives a later card drop that never touched a divider', async () => {
    // The trap the carried-through fields exist for: a write REPLACES the stored layout, so a drop
    // that rebuilt the record without the geometry would silently reset the stages to the defaults.
    const app = await startApp({ canEdit: true });
    await resize();
    await dragToStage(1, ROSTER[1]);
    app.dispose();
    await flush();

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    expect((saveCollectionLayout as Loose).mock.calls.at(-1)[1]).toMatchObject(GEOMETRY);
  });

  it('comes back as the studio opens, from whichever record this session is showing', async () => {
    // The reading half. A viewer with their own arrangement opens at THEIR sizes, not the ones the
    // collection stores.
    arrangement.stored = { order: [null, 'item-b'], subtype: 2, ...GEOMETRY };
    await startApp({
      canEdit: false,
      layout: { order: ['item-a', null], subtype: 2, splitY: 0.9, splitXPrimary: 0.9, splitXSecondary: 0.9, focusedIndex: 0 },
    });

    const { mountMultiStageStudio } = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
    expect((mountMultiStageStudio as Loose).mock.calls[0][0].savedLayout).toMatchObject(GEOMETRY);
  });

  it('sizing a QUEUE writes nothing — a queue stores its order, and that has not changed', async () => {
    // The queue's persist moment is its ORDER, and a divider is not the order. Reaching the shared
    // persist path regardless would put the same list of tracks back to the server on every drag.
    const persistQueueOrder = vi.fn();
    const app = await startApp({ canEdit: true, sequential: true, persistQueueOrder });
    await resize();
    app.dispose();
    await flush();

    expect(persistQueueOrder).not.toHaveBeenCalled();
  });


  it('carries the panels back out of whichever record this session is showing', async () => {
    arrangement.stored = { order: [null, 'item-b'], subtype: 2, ...GEOMETRY };
    await startApp({ canEdit: false, layout: { order: ['item-a', null], subtype: 2 } });

    const { mountMultiStageStudio } = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
    expect((mountMultiStageStudio as Loose).mock.calls[0][0].savedLayout).toMatchObject({
      drawerOpen: false,
      drawerHeight: 400,
    });
  });

  it('a drawer left CLOSED survives the round trip as a deliberate answer', async () => {
    // `false` is the one value a carried-through boolean can lose: dropped anywhere along the way it
    // reads as "never said", and the drawer — which shows by default — comes back every reload.
    const app = await startApp({ canEdit: true });
    await resize({ ...GEOMETRY, drawerOpen: false });
    app.dispose();
    await flush();

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    expect((saveCollectionLayout as Loose).mock.calls.at(-1)[1].drawerOpen).toBe(false);
  });

  it('a room remembers nothing about its own table', async () => {
    // A room's stages are DEALT and its deck count comes from the grant. Saving how somebody sized
    // that table would be saving a table nobody set — the same reason a room writes no arrangement.
    const app = await startApp({ canEdit: true, search: '/?collection=col-1&room=rm-1&decks=2' });
    await resize();
    app.dispose();
    await flush();

    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    expect(saveCollectionLayout).not.toHaveBeenCalled();
    expect(arrangement.saved).toEqual([]);
  });
});
