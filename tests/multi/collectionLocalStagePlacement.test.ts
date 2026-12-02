// @vitest-environment jsdom
/**
 * Where a local file sits, and who gets to remember it.
 *
 * A `local:` id names a file on ONE machine, so the collection's saved layout deliberately blanks
 * the stage it holds — that layout is a server-side object everyone who can see the collection
 * reads. The placement is kept on this machine instead, by the local rail controller. These pin the
 * seam between the two: what the app tells the controller its stages hold, which stages the
 * controller may put a remembered file back on, and the fact that the local half is written for a
 * VIEWER as well as an editor — someone with no rights over a collection can still put their own
 * files on its stages.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

/** The options `createCollectionApp` handed the controller, and the controller it got back. */
const rail = vi.hoisted((): Loose => ({ opts: null, persisted: 0, stageChanged: null }));
/** Opt-in hook: a test that needs a live voice behind a stage registers it as the realm adds it. */
const realm = vi.hoisted((): Loose => ({ onAddVoice: null }));

vi.mock('../../src/local/localRailController', () => ({
  createLocalRailController: vi.fn((opts) => {
    rail.opts = opts;
    return {
      start: vi.fn(async () => {}),
      dispose: vi.fn(),
      persistArrangement: vi.fn(() => {
        rail.persisted += 1;
      }),
      beforeLoadStage: () => true,
      stageChanged: rail.stageChanged,
      studioProps: () => ({ enabled: true, total: 0 }),
      isLocal: (entry: Loose) => String(entry?.voiceId ?? '').startsWith('local:'),
    };
  }),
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
    addVoice: vi.fn(async (entry, index, publish) => {
      publish?.(entry.voiceId);
      realm.onAddVoice?.(entry, index);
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

async function startApp({ canEdit = true, layout = null, roster = ROSTER }: { canEdit?: boolean; layout?: Loose; roster?: Loose } = {}) {
  vi.resetModules();
  window.history.replaceState({}, '', '/?collection=col-1');
  const { createCollectionApp } = await import('../../src/multi/createCollectionApp');
  const { clearRoomRoster } = await import('../../src/room/roomRoster');
  clearRoomRoster();
  const app = createCollectionApp({
    collectionData: {
      collectionId: 'col-1',
      roster: roster.map((entry: Loose) => ({ ...entry })),
      permissions: { canView: true, canEdit },
      layout,
    },
    makeVoiceSession: vi.fn(),
  });
  await app.start();
  await flush();
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  rail.opts = null;
  rail.persisted = 0;
  rail.stageChanged = vi.fn();
  realm.onAddVoice = null;
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('what the app tells the local rail about its stages', () => {
  it('offers an empty stage and refuses one a hosted card holds', async () => {
    const app = await startApp();
    expect(rail.opts!.stageIsFree(0)).toBe(true);

    (app as Loose).__test?.loadStage?.(0, ROSTER[0]);
    const { mountMultiStageStudio } = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
    (mountMultiStageStudio as Loose).mock.calls[0][0].onLoadStage(0, ROSTER[0]);
    await flush();

    expect(rail.opts!.stageIsFree(0)).toBe(false);
    expect(rail.opts!.stageIsFree(1)).toBe(true);
    app.dispose();
  });

  it('refuses a stage the studio does not show', async () => {
    const app = await startApp();
    expect(rail.opts!.stageIsFree(-1)).toBe(false);
    expect(rail.opts!.stageIsFree(99)).toBe(false);
    app.dispose();
  });

  it('reports the rail and the stages as they stand, local ids and all', async () => {
    const app = await startApp();
    const { mountMultiStageStudio } = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
    (mountMultiStageStudio as Loose).mock.calls[0][0].onLoadStage(0, ROSTER[1]);
    await flush();

    const { railIds, stageIds } = rail.opts!.readArrangement();
    expect(railIds).toEqual(['item-a', 'item-b']);
    expect(stageIds[0]).toBe('item-b');
    expect(stageIds[1]).toBeNull();
    app.dispose();
  });
});

describe('a downloaded standalone entity dropped onto a stage', () => {
  it('verifies the exact stored orbiter and world releases instead of asking for latest', async () => {
    const roster = [
      { voiceId: 'item-track', trackId: 'ta', trackVersion: 3, entityType: 'track' },
      { voiceId: 'item-orbiter', orbiterId: 'ob', orbiterVersion: 8, entityType: 'orbiter' },
      {
        voiceId: 'item-world',
        orbiterId: null,
        entangledWorldId: 'wb',
        entangledWorldVersion: 13,
        entityType: 'world',
      },
    ];
    const app = await startApp({ roster });
    const { voiceRegistry } = await import('../../src/voice/VoiceRegistry');
    const loaders = await import('../../src/api/dataManager/loaders');
    const { mountMultiStageStudio } = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
    const props = (mountMultiStageStudio as Loose).mock.calls[0][0];

    realm.onAddVoice = (entry: Loose) => {
      voiceRegistry.register(entry.voiceId, <Loose>{
        voiceId: entry.voiceId,
        eventBus: new EventTarget(),
        audioEngine: {},
        dataManager: {
          activeConfigRequest: {
            trackId: 'ta',
            trackVersion: 3,
            orbiterId: 'oa',
            orbiterVersion: 2,
            entangledWorldId: 'wa',
            entangledWorldVersion: 1,
          },
        },
      });
    };

    props.onLoadStage(0, roster[0]);
    await flush();
    await flush();

    // A swap is what is verified here: with the stack button on, an Orbiter would bring its whole
    // stack instead.
    props.loadDefaults.onToggle();
    props.onLoadStage(0, roster[1]);
    await flush();
    expect(loaders.fetchOrbiterRelease).toHaveBeenCalledWith('ob', {
      version: 8,
      useFallback: false,
    });

    props.onLoadStage(0, roster[2]);
    await flush();
    expect(loaders.fetchEntangledWorldRelease).toHaveBeenCalledWith('wb', { version: 13 });

    app.dispose();
    voiceRegistry.clear();
  });
});

describe('who gets their local arrangement remembered', () => {
  it('writes it for a viewer who may not edit, while the collection layout is left alone', async () => {
    const app = await startApp({ canEdit: false });
    const { mountMultiStageStudio } = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
    const before = rail.persisted;
    (mountMultiStageStudio as Loose).mock.calls[0][0].onLoadStage(0, ROSTER[0]);
    await flush();

    expect(rail.persisted).toBeGreaterThan(before);
    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    expect(saveCollectionLayout).not.toHaveBeenCalled();
    app.dispose();
  });

  it('writes it for an editor too, alongside the collection layout', async () => {
    const app = await startApp({ canEdit: true });
    const { mountMultiStageStudio } = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
    (mountMultiStageStudio as Loose).mock.calls[0][0].onLoadStage(0, ROSTER[0]);
    await flush();

    expect(rail.persisted).toBeGreaterThan(0);
    // And the COLLECTION's own layout still goes out on an ordinary drag — the `persist: false` the
    // restore uses must never leak into a real edit.
    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');
    app.dispose();
    await flush();
    const saved = (saveCollectionLayout as Loose).mock.calls.at(-1)?.[1];
    expect(saved, 'an ordinary drag did not write the collection layout').toBeDefined();
    expect(saved.order[0]).toBe('item-a');
  });
});

describe('the cloud arrangement survives the local one', () => {
  it('restores the collection layout, and keeps it when a local file lands beside it', async () => {
    const app = await startApp({ layout: { order: ['item-a', null], subtype: 2 } });
    const { saveCollectionLayout } = await import('../../src/api/collectionDataService');

    // The cloud half: stage 0 came back from the saved layout, stage 1 was left empty.
    expect(rail.opts!.stageIsFree(0)).toBe(false);
    expect(rail.opts!.stageIsFree(1)).toBe(true);

    // The local half: the controller puts its remembered file on the free stage, as it does at boot.
    rail.opts!.loadStage(1, { voiceId: 'local:x', trackId: 'local:x', bootable: true }, { focus: false });
    await flush();
    app.dispose(); // flushes the pending layout write
    await flush();

    const saved = (saveCollectionLayout as Loose).mock.calls.at(-1)?.[1];
    expect(saved, 'the collection layout was never written').toBeDefined();
    expect(saved.order).toEqual(['item-a', null]);
  });
});

describe('a stage the cruise moves on by itself', () => {
  it('retires a local card still waiting on that stage, so it cannot land later and take the focus', async () => {
    const app = await startApp();
    // After `startApp` — it resets the modules, so this is the registry the app itself uses. A staged
    // card mints its own instance id, so the voice can only be stood up as the realm adds it.
    const { voiceRegistry } = await import('../../src/voice/VoiceRegistry');
    let onPlayback: Loose = null;
    realm.onAddVoice = (entry: Loose) => {
      voiceRegistry.register(entry.voiceId, <Loose>{
        voiceId: entry.voiceId,
        audioEngine: {
          setLoopEnabled: vi.fn(),
          play: vi.fn(),
          // The natural-end listener the auto-advance arms.
          addPlaybackStateListener: (fn: Loose) => {
            onPlayback = fn;
            return () => {};
          },
        },
      });
    };

    const { mountMultiStageStudio } = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
    const props = (mountMultiStageStudio as Loose).mock.calls[0][0];
    props.onLoadStage(0, ROSTER[0]);
    await flush();
    expect(onPlayback, 'the auto-advance end-listener never armed').toBeTypeOf('function');

    props.cruise.onToggle(); // collection mode arrives disengaged
    rail.stageChanged!.mockClear();

    // The track on stage 0 ends by itself: the cruise puts the next card there.
    onPlayback({ state: 'stopped', source: 'player-stop' });
    await flush();

    const told = rail.stageChanged!.mock.calls.find(([index]: Loose) => index === 0);
    expect(told, 'the cruise took stage 0 without telling the local rail').toBeDefined();
    // Named with the card that landed, so a local file the cruise itself advanced TO keeps its wait.
    expect(told[1]).toBe('item-b');

    app.dispose();
    voiceRegistry.clear();
  });
});
