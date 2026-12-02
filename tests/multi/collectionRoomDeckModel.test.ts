// @vitest-environment jsdom
/**
 * A `?collection=…&room=…` boot in the DECK model. The collection is the shared card POOL; the room is
 * built from a FIXED number of decks (`?decks=`, default 2), chosen at creation — never from the pool
 * size. So a room boot:
 *   - keeps every deck EMPTY (no auto-load — each player deals their own card),
 *   - publishes the fixed deck count via the room seam + arms the room client,
 *   - loads a card only when a player deals it onto a deck they OWN, and that load is synced,
 *   - blocks loading a deck you don't own.
 * A plain collection boot with NO room loads nothing and arms nothing.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const calls: Loose[] = [];
// How the realm reports one voice's boot outcome. A deck is only acked to the room when its voice
// came up WITH audio, so a case can drive the ready/failed fork from here.
const realm = vi.hoisted((): Loose => ({ settled: { ok: true, audioReady: true } }));
const loadSeq = vi.hoisted((): Loose => ({ n: 0 }));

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
    addVoice: vi.fn(async (entry) => {
      // The whole triad the stage boots with — a deck that comes up on a swapped orbiter or world
      // must do it in ONE boot, so what it booted WITH is the thing to assert.
      calls.push({
        op: 'add',
        trackId: entry.trackId,
        orbiterId: entry.orbiterId ?? null,
        orbiterVersion: entry.orbiterVersion ?? null,
        entangledWorldId: entry.entangledWorldId ?? null,
        entangledWorldVersion: entry.entangledWorldVersion ?? null,
      });
      return entry.voiceId;
    }),
    removeVoice: vi.fn(),
    dispose: vi.fn(),
    voiceSettled: vi.fn(async () => realm.settled),
  })),
}));
vi.mock('../../src/multi/renderHost', () => ({ createViewportCompositor: vi.fn(() => ({})) }));
vi.mock('../../src/input/midi/MIDIController', () => ({ MIDIControllerInstance: null }));
vi.mock('../../src/input/KeyboardController', () => ({ KeyboardController: { initialize: vi.fn() } }));
vi.mock('../../src/api/dataManager/loaders', () => ({
  primeTrackReleaseCache: vi.fn(() => false),
  primeOrbiterReleaseCache: vi.fn(() => false),
  primeWorldReleaseCache: vi.fn(() => false),
  ensurePlayableTrackRelease: vi.fn(async (trackId) => { calls.push({ op: 'warm', trackId }); return { trackId }; }),
  fetchTrackRelease: vi.fn(async (trackId) => ({ trackId })),
  fetchOrbiterRelease: vi.fn(async () => ({})),
  fetchEntangledWorldRelease: vi.fn(async () => ({})),
}));
// The room client + sync boot are heavy; here we only assert the collection app CALLS the seams.
// The room boot mounts the waiting room before the loader comes down; this suite is about the decks,
// and loading the real dialog (React + the design library) is what made it time out under load.
vi.mock('../../src/room/mountWaitingRoom', () => ({ mountWaitingRoom: vi.fn() }));
vi.mock('../../src/sync/init', () => ({ ensureRoomClientArmed: vi.fn() }));
vi.mock('../../src/room/roomClient', () => ({
  updateRoomVoiceOrder: vi.fn(),
  roomOwnsDeck: vi.fn(() => true),
  // A LIVE client is what puts the app in room mode (the app reads this, not the URL, so a torn-down
  // room falls back to the solo path instead of routing deals into a dead client).
  getRoomClient: vi.fn(() => ({ publishOwnStates: vi.fn() })),
}));
vi.mock('../../src/room/roomDeckBridge', () => ({
  // Mirrors the wire contract: engine-rebuilding deals (track / orbiter) mint a barrier loadId,
  // a world swap ships single-shot (null).
  // Each load mints its OWN id on the wire, which is what lets a superseded load recognise that a
  // newer deal now owns the deck. A constant here would hide exactly that bug.
  publishDeckLoad: vi.fn((_i, ref) => (ref?.entangledWorldId ? null : `load-${++loadSeq.n}`)),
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
  const { getRoomRoster, clearRoomRoster } = await import('../../src/room/roomRoster');
  const { ensureRoomClientArmed } = await import('../../src/sync/init');
  const { roomOwnsDeck } = await import('../../src/room/roomClient');
  const bridge: Loose = await import('../../src/room/roomDeckBridge');
  const { voiceRegistry } = await import('../../src/voice/VoiceRegistry');
  const { LOAD_PROGRESS_EVENT } = await import('../../src/boot/loadProgress');
  clearRoomRoster();
  return { createCollectionApp, getRoomRoster, ensureRoomClientArmed, roomOwnsDeck, bridge, voiceRegistry, LOAD_PROGRESS_EVENT };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const collectionData = (roster: Loose) => ({ collectionId: 'c', roster, permissions: { canView: true, canEdit: false } });
const mountProps = async () => {
  const m = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
  return (m.mountMultiStageStudio as Loose).mock.calls[0][0];
};

beforeEach(() => {
  vi.clearAllMocks();
  realm.settled = { ok: true, audioReady: true };
  loadSeq.n = 0;
});
afterEach(() => { vi.restoreAllMocks(); });

describe('collection room boot — deck model', () => {
  it('keeps every deck EMPTY on a room boot (no auto-load) and arms the room with the deck count', async () => {
    const { createCollectionApp, getRoomRoster, ensureRoomClientArmed } = await load('?collection=c&room=rm-1&decks=2');
    const app = createCollectionApp({
      collectionData: collectionData([
        { voiceId: 'a', trackId: 'ta' },
        { voiceId: 'b', trackId: 'tb' },
        { voiceId: 'c', trackId: 'tc' },
      ]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();

    // No voice was auto-loaded onto a deck — decks start empty in the deck model.
    expect(calls.some((c) => c.op === 'add')).toBe(false);
    // The room is armed with the FIXED deck count (2), not the pool size (3); decks empty.
    expect(getRoomRoster()).toMatchObject({ deckCount: 2, voiceOrder: [] });
    expect(ensureRoomClientArmed).toHaveBeenCalledTimes(1);

    app.dispose();
  });

  it('loading a deck you OWN warms a playable release, boots the deck, and publishes the load', async () => {
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true });
    await flush();
    await flush();

    expect(calls.some((c) => c.op === 'warm' && c.trackId === 'ta')).toBe(true);
    expect(calls.some((c) => c.op === 'add' && c.trackId === 'ta')).toBe(true);
    expect(bridge.publishDeckLoad).toHaveBeenCalledWith(0, { trackId: 'ta', version: null });

    app.dispose();
  });

  it('an Orbiter card DEALT onto an empty deck you own boots it alone and publishes a deal, not a swap', async () => {
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'o', orbiterId: 'oa', entityType: 'orbiter' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    onLoadStage(0, { voiceId: 'o', orbiterId: 'oa', entityType: 'orbiter' });
    await flush();
    await flush();

    expect(bridge.publishDeckLoad).toHaveBeenCalledWith(0, { dealtOrbiterId: 'oa', version: null });
    expect(calls.some((c) => c.op === 'add' && c.orbiterId === 'oa' && !c.trackId)).toBe(true);
    // A late joiner materializes the same deal.
    const contents = (bridge.setDeckContentsProvider as Loose).mock.calls[0][0]();
    expect(contents[0]).toEqual({ dealtOrbiterId: 'oa', version: null });

    app.dispose();
  });

  it('a REMOTE Orbiter deal boots the deck on every client without re-publishing', async () => {
    const { createCollectionApp, bridge } = await load('?collection=c&room=rm-1&decks=2');
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'o', orbiterId: 'oa', entityType: 'orbiter' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const applier = (bridge.setDeckLoadApplier as Loose).mock.calls[0][0];

    applier(1, { dealtOrbiterId: 'oa', version: null }, 'L-3');
    await flush();
    await flush();

    expect(calls.some((c) => c.op === 'add' && c.orbiterId === 'oa' && !c.trackId)).toBe(true);
    expect(bridge.publishDeckLoad).not.toHaveBeenCalled();
    app.dispose();
  });

  it('acks the deck to the room once its voice is up with audio', async () => {
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true });
    await flush();
    await flush();
    await flush();

    expect(bridge.notifyDeckLoaded).toHaveBeenCalledWith(0, 'load-1');
    expect(bridge.markDeckLoadFailed).not.toHaveBeenCalled();

    app.dispose();
  });

  it('reports the deck FAILED when the voice came up without audio', async () => {
    // The stage rebuilt fine, but the track never made it into memory. Acking here would leave
    // every other participant playing against a deck that makes no sound on this device.
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    realm.settled = { ok: true, audioReady: false };
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true });
    await flush();
    await flush();
    await flush();

    expect(bridge.markDeckLoadFailed).toHaveBeenCalledWith(0, 'load-1');
    expect(bridge.notifyDeckLoaded).not.toHaveBeenCalled();

    app.dispose();
  });

  it('reports the deck FAILED when the voice never settled at all', async () => {
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    realm.settled = { ok: false, timedOut: true };
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true });
    await flush();
    await flush();
    await flush();

    expect(bridge.markDeckLoadFailed).toHaveBeenCalledWith(0, 'load-1');
    expect(bridge.notifyDeckLoaded).not.toHaveBeenCalled();

    app.dispose();
  });

  it('a superseded load stays quiet — only the current deal reports on a deck', async () => {
    // Waiting on a voice can outlast the deal. The room releases a deck's barrier by index without
    // checking which load a verdict belongs to, so a late answer from the FIRST card must not
    // release (or fail) the second card's barrier.
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    realm.settled = { ok: true, audioReady: false }; // the stale load would have reported FAILED
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    // Two deals onto the SAME deck, back to back, before the first can settle.
    onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true });
    onLoadStage(0, { voiceId: 'b', trackId: 'tb', bootable: true });
    await flush();
    await flush();
    await flush();

    // Whatever was reported, it was reported once — the stale load did not also speak for deck 0.
    const verdicts = [
      ...bridge.notifyDeckLoaded.mock.calls,
      ...bridge.markDeckLoadFailed.mock.calls,
    ].filter(([deck]) => deck === 0);
    expect(verdicts).toHaveLength(1);

    app.dispose();
  });

  it('loading a deck you DO NOT own is blocked (no boot, no publish)', async () => {
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(false);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    onLoadStage(1, { voiceId: 'b', trackId: 'tb', bootable: true });
    await flush();
    await flush();

    expect(calls.some((c) => c.op === 'add')).toBe(false);
    expect(bridge.publishDeckLoad).not.toHaveBeenCalled();

    app.dispose();
  });

  it('fixes the STAGE layout to the deck count, not the pool size (decks=2 over a 5-card pool)', async () => {
    const { createCollectionApp, getRoomRoster } = await load('?collection=c&room=rm-1&decks=2');
    const app = createCollectionApp({
      collectionData: collectionData([
        { voiceId: 'a', trackId: 'ta' },
        { voiceId: 'b', trackId: 'tb' },
        { voiceId: 'c', trackId: 'tc' },
        { voiceId: 'd', trackId: 'td' },
        { voiceId: 'e', trackId: 'te' },
      ]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();

    // The studio is told to render exactly the deck count (2) — NOT the 5-card pool size (which the
    // pre-fix code clamped to 4 stages). This is what makes the room show 2 decks, not 4.
    const props = await mountProps();
    expect(props.roomActive).toBe(true);
    expect(props.roomDeckCount).toBe(2);
    // And the room arms with the same fixed deck count (voice map still empty — decks start unloaded).
    expect(getRoomRoster()).toMatchObject({ deckCount: 2, voiceOrder: [] });

    app.dispose();
  });

  it('a collection boot with NO room loads nothing and arms nothing', async () => {
    const { createCollectionApp, getRoomRoster, ensureRoomClientArmed } = await load('?collection=c');
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();

    expect(getRoomRoster()).toBeNull();
    expect(ensureRoomClientArmed).not.toHaveBeenCalled();
    expect(calls.some((c) => c.op === 'add')).toBe(false);

    app.dispose();
  });
});

/**
 * Card SWAPS + deck CLEAR in a room — synced, owner-gated structural events. An orbiter/world card
 * dealt onto an occupied deck swaps only its own dimension (orbiter = two-phase barrier, world =
 * single-shot); the eject control empties the deck for everyone. Remote applies run the same paths
 * without re-publishing, and deck snapshots carry the swaps (cleared decks read empty).
 */
describe('collection room deck — card swaps + clear', () => {
  const POOL = [
    { voiceId: 'a', trackId: 'ta' },
    { voiceId: 'o', orbiterId: 'oa' },
    { voiceId: 'w', entangledWorldId: 'wa' },
  ];

  /** Boot a room, deal the track onto deck 0, and materialize its voice with a resolved session. */
  async function bootWithDealtDeck({ stackOn = false }: { stackOn?: boolean } = {}) {
    const env = await load('?collection=c&room=rm-1&decks=2');
    (env.roomOwnsDeck as Loose).mockReturnValue(true);
    const app = env.createCollectionApp({
      collectionData: collectionData(POOL.map((e) => ({ ...e }))),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const props = await mountProps();
    props.onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true });
    await flush();
    await flush();
    // These are the SWAP tests: this player's stack button is off, so a card swaps only itself.
    // (Stack on, an Orbiter brings its whole stack instead — see the stack test below.)
    if (stackOn === false) props.loadDefaults.onToggle();
    // The dealt deck's runtime voice ('a::1', first minted placement) with its resolved session —
    // what the in-place swap path builds the kept dimensions from.
    const eventBus = new EventTarget();
    const dataManager = { activeConfigRequest: { trackId: 'ta', orbiterId: 'o-orig', entangledWorldId: 'w-orig' } };
    env.voiceRegistry.register('a::1', <Loose>{ id: 'a::1', parameterManager: {}, dataManager, eventBus });
    const realm = ((await import('../../src/multi/createMultiOrbiterApp')).createMultiOrbiterApp as Loose).mock.results[0].value;
    // The track deal above already acked its own barrier — start each test's ack ledger clean.
    (env.bridge.notifyDeckLoaded as Loose).mockClear();
    return { ...env, app, props, eventBus, dataManager, realm };
  }

  it('stack on: an ORBITER card on an owned occupied deck deals its whole stack, not a swap', async () => {
    const env = await bootWithDealtDeck({ stackOn: true });
    env.props.onLoadStage(0, { voiceId: 'o', orbiterId: 'oa', entityType: 'orbiter' });
    await flush();
    await flush();
    expect(env.bridge.publishDeckLoad).toHaveBeenCalledWith(0, { dealtOrbiterId: 'oa', version: null });
    env.app.dispose();
  });

  it('an ORBITER card on an owned occupied deck publishes a barrier swap and dispatches it in place', async () => {
    const env = await bootWithDealtDeck();
    const dispatched: Loose[] = [];
    env.eventBus.addEventListener('orbiters:session-load', (e: Loose) => dispatched.push(e.detail));

    env.props.onLoadStage(0, { voiceId: 'o', orbiterId: 'oa' });
    await flush();
    await flush();

    expect(env.bridge.publishDeckLoad).toHaveBeenCalledWith(0, { orbiterId: 'oa', version: null });
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0].session).toMatchObject({ trackId: 'ta', orbiterId: 'oa', entangledWorldId: 'w-orig' });

    // Phase 2 — once THIS swap's load cycle realizes, the client acks the barrier loadId, and the
    // deck snapshot carries the swap for late joiners.
    env.dataManager.activeConfigRequest = { trackId: 'ta', orbiterId: 'oa', entangledWorldId: 'w-orig' };
    env.eventBus.dispatchEvent(new CustomEvent(env.LOAD_PROGRESS_EVENT, { detail: { done: true } }));
    // 'load-2': the deal in bootWithDealtDeck minted the first id, this swap mints its own.
    expect(env.bridge.notifyDeckLoaded).toHaveBeenCalledWith(0, 'load-2');
    const contents = (env.bridge.setDeckContentsProvider as Loose).mock.calls[0][0]();
    expect(contents[0]).toEqual({ trackId: 'ta', version: null, orbiterId: 'oa', orbiterVersion: null });

    env.app.dispose();
  });

  it('reports the deck FAILED when a swap realizes WITHOUT audio, but still snapshots the swap', async () => {
    const env = await bootWithDealtDeck();
    env.props.onLoadStage(0, { voiceId: 'o', orbiterId: 'oa' });
    await flush();
    await flush();

    // The session is in place, but this device could not bring the replacement engine up with
    // sound. Telling the room "ready" here is what leaves everyone playing against a silent deck.
    env.dataManager.activeConfigRequest = { trackId: 'ta', orbiterId: 'oa', entangledWorldId: 'w-orig' };
    env.eventBus.dispatchEvent(
      new CustomEvent(env.LOAD_PROGRESS_EVENT, { detail: { done: true, audioReady: false } }),
    );

    expect(env.bridge.notifyDeckLoaded).not.toHaveBeenCalled();
    expect(env.bridge.markDeckLoadFailed).toHaveBeenCalledWith(0, 'load-2');
    // The swap DID apply to this client's session — the snapshot still describes the deck, so a
    // late joiner sees the card that is actually on it rather than the one it replaced.
    const contents = (env.bridge.setDeckContentsProvider as Loose).mock.calls[0][0]();
    expect(contents[0]).toEqual({ trackId: 'ta', version: null, orbiterId: 'oa', orbiterVersion: null });

    env.app.dispose();
  });

  it('a WORLD card publishes a single-shot swap (no barrier ack) and snapshots the swapped world', async () => {
    const env = await bootWithDealtDeck();
    const dispatched: Loose[] = [];
    env.eventBus.addEventListener('orbiters:session-load', (e: Loose) => dispatched.push(e.detail));

    env.props.onLoadStage(0, { voiceId: 'w', entangledWorldId: 'wa' });
    await flush();
    await flush();

    expect(env.bridge.publishDeckLoad).toHaveBeenCalledWith(0, { entangledWorldId: 'wa', version: null });
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0].session).toMatchObject({ trackId: 'ta', orbiterId: 'o-orig', entangledWorldId: 'wa' });

    env.dataManager.activeConfigRequest = { trackId: 'ta', orbiterId: 'o-orig', entangledWorldId: 'wa' };
    env.eventBus.dispatchEvent(new CustomEvent(env.LOAD_PROGRESS_EVENT, { detail: { done: true } }));
    expect(env.bridge.notifyDeckLoaded).not.toHaveBeenCalled(); // no loadId — nothing to ack
    const contents = (env.bridge.setDeckContentsProvider as Loose).mock.calls[0][0]();
    expect(contents[0]).toEqual({ trackId: 'ta', version: null, entangledWorldId: 'wa', entangledWorldVersion: null });

    env.app.dispose();
  });

  it('swapping a deck you DO NOT own is blocked (no publish, no dispatch)', async () => {
    const env = await bootWithDealtDeck();
    const dispatched: Loose[] = [];
    env.eventBus.addEventListener('orbiters:session-load', (e: Loose) => dispatched.push(e.detail));
    (env.roomOwnsDeck as Loose).mockReturnValue(false);

    env.props.onLoadStage(0, { voiceId: 'o', orbiterId: 'oa' });
    await flush();
    await flush();

    expect(env.bridge.publishDeckLoad).toHaveBeenCalledTimes(1); // only the earlier track deal
    expect(dispatched).toHaveLength(0);
    env.app.dispose();
  });

  it('applies a REMOTE orbiter swap through the same path without re-publishing, and acks its loadId', async () => {
    const env = await bootWithDealtDeck();
    const dispatched: Loose[] = [];
    env.eventBus.addEventListener('orbiters:session-load', (e: Loose) => dispatched.push(e.detail));
    const applier = (env.bridge.setDeckLoadApplier as Loose).mock.calls[0][0];

    applier(0, { orbiterId: 'oa', version: null }, 'L-9');
    await flush();
    await flush();

    expect(dispatched).toHaveLength(1); // the swap ran locally…
    expect(env.bridge.publishDeckLoad).toHaveBeenCalledTimes(1); // …and did not echo back out

    env.dataManager.activeConfigRequest = { trackId: 'ta', orbiterId: 'oa', entangledWorldId: 'w-orig' };
    env.eventBus.dispatchEvent(new CustomEvent(env.LOAD_PROGRESS_EVENT, { detail: { done: true } }));
    expect(env.bridge.notifyDeckLoaded).toHaveBeenCalledWith(0, 'L-9');
    env.app.dispose();
  });

  it('clearing an OWNED deck publishes the clear and empties the deck; a non-owned clear is blocked', async () => {
    const env = await bootWithDealtDeck();

    (env.roomOwnsDeck as Loose).mockReturnValue(false);
    env.voiceRegistry.closeStage('a::1'); // the Orbiter's own ⋯ → Close Orbiter
    await flush();
    expect(env.bridge.publishDeckClear).not.toHaveBeenCalled();
    expect(env.realm.removeVoice).not.toHaveBeenCalled();

    (env.roomOwnsDeck as Loose).mockReturnValue(true);
    env.voiceRegistry.closeStage('a::1'); // the Orbiter's own ⋯ → Close Orbiter
    await flush();
    await flush();
    expect(env.bridge.publishDeckClear).toHaveBeenCalledWith(0);
    expect(env.realm.removeVoice).toHaveBeenCalledWith('a::1');
    // The snapshot now reads empty — a late joiner sees the cleared deck as boot-empty.
    expect((env.bridge.setDeckContentsProvider as Loose).mock.calls[0][0]()[0]).toBeNull();
    env.app.dispose();
  });

  it('applies a REMOTE clear (empties the deck) without re-publishing', async () => {
    const env = await bootWithDealtDeck();
    const clearApplier = (env.bridge.setDeckClearApplier as Loose).mock.calls[0][0];

    clearApplier(0);
    await flush();
    await flush();

    expect(env.bridge.publishDeckClear).not.toHaveBeenCalled();
    expect(env.realm.removeVoice).toHaveBeenCalledWith('a::1');
    env.app.dispose();
  });
});

/**
 * The HAND. A scored room does not put the whole collection on the rail: each section deals a few
 * cards, the same few for everyone. The hand itself never crosses the wire — it is a pure function
 * of the room id, the section ids, the section pointer and the dice — but two of its inputs do, and
 * these tests are about what the room says versus what this client could have guessed.
 */
describe('collection room boot — the dealt hand', () => {
  const sixTracks = [
    { voiceId: 'a', trackId: 'ta' },
    { voiceId: 'b', trackId: 'tb' },
    { voiceId: 'c', trackId: 'tc' },
    { voiceId: 'd', trackId: 'td' },
    { voiceId: 'e', trackId: 'te' },
    { voiceId: 'f', trackId: 'tf' },
  ];
  const score = {
    sections: [
      { id: 'one', name: 'One', durationMs: 1000, grants: {} },
      { id: 'two', name: 'Two', durationMs: 1000, grants: {} },
    ],
  };

  /** Boot a scored room and hand back the seams a case drives it through. */
  async function bootRoom(search: Loose) {
    const { createCollectionApp, roomOwnsDeck, bridge } = await load(search);
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const { roomScore } = await import('../../src/room/roomScore');
    const { roomStore } = await import('../../src/room/roomStore');
    const studioModule = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
    roomScore.reset();
    const app = createCollectionApp({ collectionData: collectionData(sixTracks), makeVoiceSession: vi.fn() });
    await app.start();
    // The room says outright that it deals. An absent draw means OFF — "nobody told us" must never
    // mean "deal a hand", or a client whose draw never arrived would deal from its own reading of
    // the collection and quietly disagree with its partner. So a test about the hand has to state it.
    roomStore.update({ draw: { enabled: true, composition: { track: 2, orbiter: 2, 'entangled-world': 2 } } });
    await flush();
    // The hand as the rail last heard it — the studio is the only place it is published.
    const hand = () => {
      const updates = (studioModule.mountMultiStageStudio as Loose).mock.results[0].value.update.mock.calls;
      for (let i = updates.length - 1; i >= 0; i -= 1) {
        if ('handSourceIds' in updates[i][0]) return updates[i][0].handSourceIds;
      }
      return undefined;
    };
    // The cards of that hand already PLAYED — published to the rail beside the hand itself.
    const played = () => {
      const updates = (studioModule.mountMultiStageStudio as Loose).mock.results[0].value.update.mock.calls;
      for (let i = updates.length - 1; i >= 0; i -= 1) {
        if ('handConsumedIds' in updates[i][0]) return updates[i][0].handConsumedIds;
      }
      return undefined;
    };
    // A transport exactly as the relay folds it, with the score attached so a late reader is whole.
    const transport = (extra: Loose) =>
      roomScore.applyWire({
        score,
        scoreTransport: { positionMs: 0, changedRt: 0, running: false, free: false, drawIndex: 0, freeSectionIndex: null, ...extra },
      });
    /** Drop a hand card onto a deck, exactly as the rail's drag does. */
    const play = async (voiceId: string, index = 0) => {
      const props = (studioModule.mountMultiStageStudio as Loose).mock.calls[0][0];
      const entry = props.entries.find((e: Loose) => e.voiceId === voiceId);
      props.onLoadStage(index, entry);
      await flush();
      await flush();
      await flush();
    };
    return { app, roomScore, roomStore, bridge, hand, played, transport, play };
  }

  it('deals from the pool the ROOM states, not from this client’s own reading of the collection', async () => {
    const { app, roomStore, hand, transport } = await bootRoom('?collection=c&room=rm-hand-pool&decks=2');
    // The relay's replay of what the creator stated at mint: a POOL OF TWO. The collection this
    // client read has six. A hand dealt from the wrong one is a hand the other player does not have.
    roomStore.update({ pinned: [{ id: 'ta', kind: 'track' }, { id: 'tb', kind: 'track' }] });
    transport({});
    expect(hand()).toHaveLength(2);
    expect([...hand()].sort()).toEqual(['a', 'b']);
    app.dispose();
  });

  it('freezes the hand at the section the free toggle happened in, and only the dice moves it', async () => {
    const { app, hand, transport } = await bootRoom('?collection=c&room=rm-hand-freeze&decks=2');
    transport({});
    const inSectionOne = hand();
    expect(inSectionOne).toHaveLength(2);

    // Crossing into section two re-deals — that is the whole point of a scored room.
    transport({ positionMs: 1200 });
    const inSectionTwo = hand();
    expect(inSectionTwo).not.toEqual(inSectionOne);

    // Now free is pressed back in section one. Free does NOT stop the clock, so the section pointer
    // goes on advancing; the hand must not follow it, or the boundary would re-deal out from under
    // whoever has just rolled.
    transport({ positionMs: 0, free: true, freeSectionIndex: 0 });
    expect(hand()).toEqual(inSectionOne);
    transport({ positionMs: 1200, free: true, freeSectionIndex: 0 });
    expect(hand()).toEqual(inSectionOne);

    // The dice is the one thing that moves it while free is on.
    transport({ positionMs: 1200, free: true, freeSectionIndex: 0, drawIndex: 1 });
    const rolled = hand();
    expect(rolled).not.toEqual(inSectionOne);
    expect(rolled).toHaveLength(2);

    // ...and leaving free hands the deal back to the score, wherever it has reached by then.
    transport({ positionMs: 1200, free: false, freeSectionIndex: null, drawIndex: 1 });
    expect(hand()).not.toEqual(rolled);
    app.dispose();
  });

  it('a room whose draw is switched off puts the whole collection back on the rail', async () => {
    const { app, roomStore, hand, transport } = await bootRoom('?collection=c&room=rm-hand-off&decks=2');
    roomStore.update({ draw: { enabled: false, composition: null } });
    transport({});
    expect(hand()).toBe(null);
    app.dispose();
  });

  /**
   * A played card leaves the hand. What is on the rail is what you have LEFT to play, so a card
   * already dealt onto a deck must not go on sitting there looking available — and must not be
   * dealable a second time from that same hand.
   */
  it('a card that is played leaves the hand, and cannot be played again from it', async () => {
    const { app, bridge, hand, played, transport, play } = await bootRoom('?collection=c&room=rm-hand-play&decks=2');
    transport({});
    const dealt = hand();
    expect(dealt).toHaveLength(2);
    expect(played()).toEqual([]);

    await play(dealt[0]);
    expect(played()).toEqual([dealt[0]]);
    // The OTHER card of the hand is untouched — one card was played, not the hand.
    expect(hand()).toEqual(dealt);

    // A second drop of the same card reaches nobody: the local deal gate refuses it.
    const publishesAfterPlay = (bridge.publishDeckLoad as Loose).mock.calls.length;
    await play(dealt[0], 1);
    expect((bridge.publishDeckLoad as Loose).mock.calls.length).toBe(publishesAfterPlay);
    expect(played()).toEqual([dealt[0]]);
    app.dispose();
  });

  it('a new deal refills the hand — last section’s played cards do not follow it', async () => {
    const { app, hand, played, transport, play } = await bootRoom('?collection=c&room=rm-hand-refill&decks=2');
    transport({});
    await play(hand()[0]);
    expect(played()).toHaveLength(1);

    // Crossing into the next section deals a fresh hand, and a fresh hand is whole.
    transport({ positionMs: 1200 });
    expect(played()).toEqual([]);
    // ...as does a dice roll, which re-deals the same section.
    await play(hand()[0]);
    expect(played()).toHaveLength(1);
    transport({ positionMs: 1200, drawIndex: 1 });
    expect(played()).toEqual([]);
    app.dispose();
  });

  it('a REMOTE deal spends the card here too — that is what keeps the two hands the same', async () => {
    const { app, bridge, hand, played, transport } = await bootRoom('?collection=c&room=rm-hand-remote&decks=2');
    transport({});
    const dealt = hand();
    const { played: playCommand } = (bridge.setHandConsumedHandlers as Loose).mock.calls[0][0];
    const applier = (bridge.setDeckLoadApplier as Loose).mock.calls[0][0];
    const card = (await mountProps()).entries.find((e: Loose) => e.voiceId === dealt[0]);

    // How the room client drives a stamped load COMMAND: the card is played, then the deck loads.
    playCommand({ trackId: card.trackId });
    applier(1, { trackId: card.trackId }, 'remote-load-1');
    await flush();
    await flush();
    await flush();

    expect(played()).toEqual([dealt[0]]);
    // Nothing echoed back out — a remote command is applied, never republished.
    expect(bridge.publishDeckLoad).not.toHaveBeenCalled();
    app.dispose();
  });

  /**
   * A deck SNAPSHOT is not a play. It says what a deck is holding, and a deck legitimately goes on
   * holding a card dealt two sections ago — a card the current hand may have re-offered. Spending it
   * would strike that card off the hand of everyone who received the snapshot, and of nobody else:
   * the deck's own owner never ingests its own state, so it would keep playing a card its partner
   * could no longer see.
   */
  it('a deck snapshot does not spend a card, even when the hand is offering that card now', async () => {
    const { app, bridge, hand, played, transport } = await bootRoom('?collection=c&room=rm-hand-resync&decks=2');
    transport({});
    const dealt = hand();
    const card = (await mountProps()).entries.find((e: Loose) => e.voiceId === dealt[0]);
    const applier = (bridge.setDeckLoadApplier as Loose).mock.calls[0][0];

    applier(1, { trackId: card.trackId }); // no loadId — a snapshot, not a command
    await flush();
    await flush();
    await flush();

    expect(played()).toEqual([]);
    app.dispose();
  });

  it('a local drop the room never hears does not eat the card', async () => {
    const { app, bridge, roomStore, hand, played, transport, play } = await bootRoom('?collection=c&room=rm-hand-refused&decks=2');
    // A pool the hand consumes whole, so every section re-offers the same two cards — which is what
    // puts a card back on the rail while the deck it was played onto is still holding it.
    roomStore.update({ pinned: [{ id: 'ta', kind: 'track' }, { id: 'tb', kind: 'track' }] });
    transport({});
    expect(hand()).toHaveLength(2);
    await play('a');
    expect(played()).toEqual(['a']);

    transport({ positionMs: 1200 });
    expect(hand()).toContain('a');
    expect(played()).toEqual([]);

    // Dropping it back on the deck that already holds it publishes nothing — the deck agrees
    // already — so it must not leave this player's rail either, or they alone would lose a card.
    const publishes = (bridge.publishDeckLoad as Loose).mock.calls.length;
    await play('a');
    expect((bridge.publishDeckLoad as Loose).mock.calls.length).toBe(publishes);
    expect(played()).toEqual([]);
    app.dispose();
  });

  /**
   * The load commands reach everyone who is listening. A client that was NOT — a late joiner, or one
   * repairing a gap — learns the played cards from the deck snapshots instead, which carry the whole
   * set tagged with the deal it belongs to.
   */
  it('folds a peer snapshot’s played cards in for the live deal, and ignores a stale one', async () => {
    const { app, bridge, hand, played, transport } = await bootRoom('?collection=c&room=rm-hand-snapshot&decks=2');
    transport({});
    const dealt = hand();
    const { read, apply } = (bridge.setHandConsumedHandlers as Loose).mock.calls[0][0];
    // The tag is everything that makes this hand this hand — the section, the dice, the composition
    // and the pool — so a snapshot taken before any of them moved cannot pass for the hand after.
    const deal = read().deal;
    expect(read()).toEqual({ deal, consumed: [] });

    // The snapshot names cards by ENTITY, the one identity that means the same thing on two
    // machines — a rail voiceId is the collection ITEM id, de-duplicated against each user's order.
    const entries = (await mountProps()).entries;
    const keysOf = (voiceIds: string[]) =>
      voiceIds.map((v: Loose) => `track:${entries.find((e: Loose) => e.voiceId === v).trackId}`);
    // A peer says the whole of THIS deal has been played — including a card of the pool that this
    // hand never dealt, which must not strike anything off the rail.
    apply({ deal, consumed: [...keysOf(dealt), 'track:tf', 'track:ta'] });
    await flush();
    expect([...played()].sort()).toEqual([...dealt].sort());
    expect(read()).toEqual({ deal, consumed: keysOf(dealt) });

    // A snapshot for a hand the room has since dealt past says nothing about the one on the rail.
    transport({ positionMs: 1200 });
    expect(played()).toEqual([]);
    apply({ deal, consumed: keysOf(dealt) });
    await flush();
    expect(played()).toEqual([]);
    app.dispose();
  });

  it('holds a snapshot that arrives before this client has a hand, and applies it to that deal', async () => {
    const { app, bridge, hand, played, roomScore, transport } = await bootRoom('?collection=c&room=rm-hand-early&decks=2');
    const { read, apply } = (bridge.setHandConsumedHandlers as Loose).mock.calls[0][0];
    // Nothing dealt yet: there is no hand to answer for, so nothing is published about one either.
    expect(read()).toBeNull();

    // Deal once to learn what this room's first hand is and what tags it, then rewind to before it.
    transport({});
    const dealt = hand();
    const deal = read().deal;
    const entries = (await mountProps()).entries;
    const keys = dealt.map((v: Loose) => `track:${entries.find((e: Loose) => e.voiceId === v).trackId}`);
    roomScore.reset();
    await flush();
    expect(hand()).toBe(null);

    // The room's state can reach a joiner in either order. A played set that lands a beat before the
    // deal must not be lost — it is the only account of the hand a late joiner gets.
    apply({ deal, consumed: keys });
    transport({});
    expect([...played()].sort()).toEqual([...dealt].sort());
    app.dispose();
  });
});

/**
 * Peer `player:state` snapshots carry each deck's contents so a late joiner can materialize them.
 * They arrive with NO loadId, they arrive repeatedly, and they arrive for decks that are already
 * loaded — so the resync path must be able to tell "this deck already agrees with you" from
 * "this deck needs to become that card".
 *
 * Without that, every snapshot cost a `hydrate:2` release warm — and `ensurePlayableTrackRelease`
 * force-refetches past the cache when the release carries no audio, so an already-settled deck went
 * back to the network on every snapshot it received, for as long as the room kept publishing state,
 * on every client at once. The deck never changed; the app just never stopped re-fetching it.
 */
describe('a deck snapshot that carries a swapped orbiter or world', () => {
  // A rejoining client materializes its decks from snapshots, and a snapshot names the dealt track
  // PLUS whatever orbiter/world the deck was changed to. Laying those on AFTER the track had booted
  // meant every such deck built twice — once on the track's own pairing, then a rebuild onto the
  // real one. Visible as a deck loading twice with the wrong world first, and the reason playback
  // could be lost on a rejoin: the snapshot's play is applied to the first engine, and the rebuild
  // throws that engine away.
  const POOL = [
    { voiceId: 'a', trackId: 'ta' },
    { voiceId: 'o', orbiterId: 'oa' },
    { voiceId: 'w', entangledWorldId: 'wa' },
  ];

  const bootRoom = async () => {
    const env = await load('?collection=c&room=rm-1&decks=2');
    (env.roomOwnsDeck as Loose).mockReturnValue(true);
    const app = env.createCollectionApp({
      collectionData: collectionData(POOL.map((e) => ({ ...e }))),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    return { ...env, app };
  };

  it('boots the deck ONCE, already holding the swapped orbiter and world', async () => {
    const env = await bootRoom();
    const applier = (env.bridge.setDeckLoadApplier as Loose).mock.calls[0][0];

    applier(0, {
      trackId: 'ta', version: null,
      orbiterId: 'oa', orbiterVersion: 'ov-3',
      entangledWorldId: 'wa', entangledWorldVersion: 'wv-7',
    });
    await flush();
    await flush();
    await flush();

    const adds = calls.filter((c) => c.op === 'add');
    expect(adds).toHaveLength(1);
    expect(adds[0]).toMatchObject({
      trackId: 'ta', orbiterId: 'oa', entangledWorldId: 'wa',
    });

    env.app.dispose();
  });

  it('boots on the VERSION the room named, not the latest release', async () => {
    // Every client in a room has to run the same build of an entity, so a snapshot's pinned
    // versions have to reach the boot. Seeding the stage on "latest" instead would put two players
    // on different audio with nothing to say so.
    const env = await bootRoom();
    const applier = (env.bridge.setDeckLoadApplier as Loose).mock.calls[0][0];

    applier(0, {
      trackId: 'ta', version: null,
      orbiterId: 'oa', orbiterVersion: 'ov-3',
      entangledWorldId: 'wa', entangledWorldVersion: 'wv-7',
    });
    await flush();
    await flush();
    await flush();

    expect(calls.find((c) => c.op === 'add')).toMatchObject({
      orbiterVersion: 'ov-3', entangledWorldVersion: 'wv-7',
    });

    env.app.dispose();
  });

  it('keeps publishing the swap it booted with, so the next joiner gets the same deck', async () => {
    const env = await bootRoom();
    const applier = (env.bridge.setDeckLoadApplier as Loose).mock.calls[0][0];

    applier(0, { trackId: 'ta', version: null, orbiterId: 'oa', orbiterVersion: 'ov-3' });
    await flush();
    await flush();
    await flush();

    const contents = (env.bridge.setDeckContentsProvider as Loose).mock.calls[0][0]();
    expect(contents[0]).toEqual({
      trackId: 'ta', version: null, orbiterId: 'oa', orbiterVersion: 'ov-3',
    });

    env.app.dispose();
  });
});

describe('which decks a snapshot must stay silent about', () => {
  const pendingProvider = (bridge: Loose) => bridge.setDeckPendingProvider.mock.calls[0][0];

  it('a deck whose card is still on its way is left out of the snapshot', async () => {
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const applier = (bridge.setDeckLoadApplier as Loose).mock.calls[0][0];

    applier(0, { trackId: 'ta' }); // the release warm has not returned yet
    expect(pendingProvider(bridge)(0)).toBe(true);
    expect(pendingProvider(bridge)(1)).toBe(false); // never dealt — that deck really IS empty

    app.dispose();
  });

  it('a deck whose voice FAILED to build stops counting as loading', async () => {
    // Otherwise it is never spoken about again: the relay keeps serving the last snapshot for that
    // deck, a late joiner materializes a card this client is not holding, and the explicit empty
    // that used to converge everyone is gone with nothing in its place. "Still loading" has to end,
    // whichever way the boot went.
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const realm = ((await import('../../src/multi/createMultiOrbiterApp')).createMultiOrbiterApp as Loose).mock.results[0].value;
    realm.addVoice.mockImplementationOnce(async () => null); // the voice does not come up
    const applier = (bridge.setDeckLoadApplier as Loose).mock.calls[0][0];

    applier(0, { trackId: 'ta' });
    await flush();
    await flush();
    await flush();

    expect(pendingProvider(bridge)(0)).toBe(false);

    app.dispose();
  });

  it('a CLEARED deck is not loading — it publishes its empty, which is what converges the room', async () => {
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true });
    await flush();
    await flush();
    await flush();
    (bridge.setDeckClearApplier as Loose).mock.calls[0][0](0);
    await flush();
    await flush();

    expect(pendingProvider(bridge)(0)).toBe(false);

    app.dispose();
  });
});

describe('deck resync from a peer state snapshot', () => {
  const resync = async (bridge: Loose, index: number, ref: Loose) => {
    const applier = bridge.setDeckLoadApplier.mock.calls[0][0];
    applier(index, ref); // no loadId — this is a snapshot, not a load command
    await flush();
    await flush();
  };

  it('does nothing when the deck already holds that card', async () => {
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true });
    await flush();
    await flush();
    await flush();
    const warmsAfterDeal = calls.filter((c) => c.op === 'warm').length;
    const addsAfterDeal = calls.filter((c) => c.op === 'add').length;

    // Three snapshots for the deck as it already is — the shape that used to loop.
    await resync(bridge, 0, { trackId: 'ta' });
    await resync(bridge, 0, { trackId: 'ta' });
    await resync(bridge, 0, { trackId: 'ta' });

    // No repeat release warm: this is what put the app back on the network on every snapshot.
    expect(calls.filter((c) => c.op === 'warm').length).toBe(warmsAfterDeal);
    // ...and no repeat boot: re-minting the stage's voice is what failed the in-flight deal.
    expect(calls.filter((c) => c.op === 'add').length).toBe(addsAfterDeal);

    app.dispose();
  });

  it('still materializes a deck that does NOT already hold the card', async () => {
    // The control case, and the reason the path exists at all: a late joiner's empty deck must
    // still be filled in from the snapshot.
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();

    await resync(bridge, 0, { trackId: 'ta' });

    expect(calls.some((c) => c.op === 'warm' && c.trackId === 'ta')).toBe(true);
    expect(calls.some((c) => c.op === 'add' && c.trackId === 'ta')).toBe(true);

    app.dispose();
  });

  it('converges a deck to a DIFFERENT card after an earlier deal settled', async () => {
    // The claim on a deck must mean "a load is in flight right now", not "a load happened here
    // once". Held past the settle, this deck would refuse every later snapshot — so a client that
    // missed a deal (dropped relay message, a blink of a disconnect) could never be converged again
    // and would keep playing the previous card until the deck was cleared.
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true });
    await flush();
    await flush();
    await flush();
    expect(bridge.notifyDeckLoaded).toHaveBeenCalledWith(0, 'load-1'); // settled

    // The owner has since dealt 'tb'; this client only learns of it through the snapshot.
    await resync(bridge, 0, { trackId: 'tb' });

    expect(calls.some((c) => c.op === 'add' && c.trackId === 'tb')).toBe(true);

    app.dispose();
  });

  it('two snapshots for the SAME empty deck run ONE load, not one each', async () => {
    // The rejoin loop. A resync carries no loadId, so it took no claim on the deck while its
    // release warm awaited — and `stageOverrides` is only written once that await returns. Every
    // further snapshot arriving in that window therefore saw an empty deck with no load in flight
    // and started a whole load of its own: a fresh `ensurePlayableTrackRelease` (which force-
    // refetches past the cache) and a fresh boot. A rejoining client republishes on every deck it
    // materializes, so the snapshots keep coming — that is the "it finishes and starts over again"
    // loop, on both clients at once.
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const applier = (bridge.setDeckLoadApplier as Loose).mock.calls[0][0];

    // Both land before the first one's release warm has resolved.
    applier(0, { trackId: 'ta' });
    applier(0, { trackId: 'ta' });
    await flush();
    await flush();
    await flush();

    expect(calls.filter((c) => c.op === 'warm' && c.trackId === 'ta')).toHaveLength(1);
    expect(calls.filter((c) => c.op === 'add' && c.trackId === 'ta')).toHaveLength(1);

    app.dispose();
  });

  it('a resync whose release warm FAILS lets the deck go (a later snapshot can still fill it)', async () => {
    // The claim a resync takes has no barrier to release it, so the failure path has to. Held past
    // a failed load it would read as "that card is already on its way" for the rest of the session,
    // and this deck could never be materialized by any snapshot again.
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const loaders = await import('../../src/api/dataManager/loaders');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    (loaders.ensurePlayableTrackRelease as Loose).mockRejectedValueOnce(new Error('offline'));

    await resync(bridge, 0, { trackId: 'ta' }); // fails to resolve
    expect(calls.some((c) => c.op === 'add' && c.trackId === 'ta')).toBe(false);

    await resync(bridge, 0, { trackId: 'ta' }); // the next snapshot must still be able to fill it
    expect(calls.some((c) => c.op === 'add' && c.trackId === 'ta')).toBe(true);

    warn.mockRestore();
    app.dispose();
  });

  it('a snapshot naming a DIFFERENT card supersedes a resync still in flight', async () => {
    // The claim must not turn a resync into an authority it isn't. A resync is a snapshot, and a
    // newer snapshot is the better answer — only a keyed load COMMAND owns the deck outright.
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const applier = (bridge.setDeckLoadApplier as Loose).mock.calls[0][0];

    applier(0, { trackId: 'ta' });
    applier(0, { trackId: 'tb' }); // lands while 'ta' is still warming
    await flush();
    await flush();
    await flush();

    expect(calls.some((c) => c.op === 'add' && c.trackId === 'tb')).toBe(true);

    app.dispose();
  });

  it('does not supersede a load command that is still in flight', async () => {
    // A guard rail rather than a regression: `replaceStage` already refuses to re-place the same
    // card, so this held before the early-out existed too. It is asserted because the early-out is
    // what now decides this case, and it must keep deciding it the same way.
    const { createCollectionApp, roomOwnsDeck, bridge } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true }); // deal starts, not yet settled
    await resync(bridge, 0, { trackId: 'ta' });                      // snapshot lands mid-deal
    await flush();
    await flush();
    await flush();

    // The original deal still owns the deck and still acks it.
    expect(bridge.notifyDeckLoaded).toHaveBeenCalledWith(0, 'load-1');
    expect(bridge.markDeckLoadFailed).not.toHaveBeenCalled();

    app.dispose();
  });
});

describe('a played card narrates its deck loading', () => {
  // A card is spent the moment the deal is accepted — it has to be, or two players hold different
  // hands — and that is seconds before the deck it was played onto can make a sound. So the card
  // reports itself LOADING for exactly that gap: the rail keeps drawing it, with its loader, and
  // only lets it go when the voice is actually up. Without this the card simply vanished and
  // nothing on screen said a deck was on its way.
  const studioHandle = async () => {
    const m = await import('../../src/ui/react/studio/multiStage/MultiStageStudio');
    return (m.mountMultiStageStudio as Loose).mock.results[0].value;
  };
  /** The most recent set of loading cards the app pushed to the rail. */
  const loadingNow = async () => {
    const { update } = await studioHandle();
    for (let i = update.mock.calls.length - 1; i >= 0; i -= 1) {
      const props = update.mock.calls[i][0];
      if (props && 'loadingSourceIds' in props) return props.loadingSourceIds;
    }
    return [];
  };
  const deferred = () => {
    let resolve: Loose;
    const promise = new Promise((r) => { resolve = r; });
    return { promise, resolve };
  };

  it('marks the card loading while the release is still in flight, and clears it once the voice is up', async () => {
    const { createCollectionApp, roomOwnsDeck } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const loaders = await import('../../src/api/dataManager/loaders');
    const realmModule = await import('../../src/multi/createMultiOrbiterApp');

    const warm = deferred();
    (loaders.ensurePlayableTrackRelease as Loose).mockImplementationOnce(() => warm.promise);
    const settled = deferred();

    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    (realmModule.createMultiOrbiterApp as Loose).mock.results[0].value.voiceSettled
      .mockImplementation(() => settled.promise);
    const { onLoadStage } = await mountProps();

    onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true });
    await flush();
    // The release has NOT resolved — this is the window the card used to disappear into.
    expect(await loadingNow()).toContain('a');

    warm.resolve({ trackId: 'ta' });
    await flush();
    await flush();
    // Placed, booting, still not audible: the card is still explaining itself.
    expect(await loadingNow()).toContain('a');

    settled.resolve({ ok: true, audioReady: true });
    await flush();
    await flush();
    expect(await loadingNow()).not.toContain('a');

    app.dispose();
  });

  it('lets the card go when the release fails, rather than leaving it loading for ever', async () => {
    const { createCollectionApp, roomOwnsDeck } = await load('?collection=c&room=rm-1&decks=2');
    (roomOwnsDeck as Loose).mockReturnValue(true);
    const loaders = await import('../../src/api/dataManager/loaders');
    (loaders.ensurePlayableTrackRelease as Loose).mockImplementationOnce(async () => {
      throw new Error('no playable release');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const app = createCollectionApp({
      collectionData: collectionData([{ voiceId: 'a', trackId: 'ta' }, { voiceId: 'b', trackId: 'tb' }]),
      makeVoiceSession: vi.fn(),
    });
    await app.start();
    await flush();
    const { onLoadStage } = await mountProps();

    onLoadStage(0, { voiceId: 'a', trackId: 'ta', bootable: true });
    await flush();
    await flush();

    expect(await loadingNow()).not.toContain('a');

    app.dispose();
  });
});
