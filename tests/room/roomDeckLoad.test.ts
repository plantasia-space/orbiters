// @vitest-environment jsdom
/**
 * Synced DECK loads through the room client + deck bridge, against a fake relay: the load COMMAND round
 * trip (publish → apply), and the TWO-PHASE arming barrier — a loaded deck is not playable until every
 * slot-holding player acks the loadId (spectators load best-effort), with a failure and a timeout path
 * that release the barrier instead of blocking forever.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { RoomClient } from '../../src/room/roomClient';
import { RoomStore } from '../../src/room/roomStore';
import { ParameterManager } from '../../src/core/ParameterManager';
import {
  publishDeckLoad, publishDeckClear, notifyDeckLoaded, markDeckLoadFailed,
  setDeckLoadApplier, setDeckClearApplier, setDeckContentsProvider, setDeckPendingProvider, resetDeckBridge,
} from '../../src/room/roomDeckBridge';
import type { SyncWireMessage } from '../../src/sync/adapters/WebSocketSyncAdapter';

/** A parsed outbound frame: the relay's own loose wire shape, read field by field. */
type Frame = SyncWireMessage;
type RoomClientOptions = ConstructorParameters<typeof RoomClient>[0];

const MY_ID = 'client-me';
const PEER_ID = 'client-peer';

function makeFakeAdapter() {
  const sent: Frame[] = [];
  let tee: ((msg: SyncWireMessage) => void) | null = null;
  return {
    sent,
    connect: vi.fn(() => true),
    sendRaw: (m: Frame) => sent.push(m),
    onRawMessage: (cb: (msg: SyncWireMessage) => void) => { tee = cb; return () => { tee = null; }; },
    deliver: (msg: SyncWireMessage) => tee?.(msg),
    ofType: (type: string) => sent.filter((m) => m.type === type),
  };
}

/** A registered voice as the fake registry holds it: the fields a test reads, plus whatever it sets. */
type FakeVoice = { id: string; audioEngine?: unknown; [key: string]: unknown };

function makeFakeRegistry() {
  const voices = new Map<string, FakeVoice>();
  const voicesListeners = new Set<() => void>();
  const engineListeners = new Set<(ctx: FakeVoice) => void>();
  return {
    all: () => [...voices.values()],
    get: (id: string) => voices.get(id) ?? null,
    onVoicesChange: (cb: () => void) => { voicesListeners.add(cb); return () => voicesListeners.delete(cb); },
    onAudioEngineAssigned: (cb: (ctx: FakeVoice) => void) => { engineListeners.add(cb); return () => engineListeners.delete(cb); },
    addVoice(ctx: FakeVoice) { voices.set(ctx.id, ctx); voicesListeners.forEach((cb) => cb()); },
    assignEngine(id: string, engine: unknown) {
      const ctx = voices.get(id)!;
      ctx.audioEngine = engine;
      engineListeners.forEach((cb) => cb(ctx));
    },
  };
}

function makeVoiceCtx(id: string) {
  const pm = new ParameterManager();
  ['x', 'y', 'z'].forEach((axis) => pm.addParameter(axis, 0.5, -180, 180, true, 'linear', (v) => v, (v) => v));
  return { id, parameterManager: pm, deck: { setSyncEnabled: vi.fn() }, themeRoot: null };
}

/** The slice of the room's transport bridge these tests ask. */
type TransportBridge = { canControl: () => boolean };

function makeEngine() {
  let bridge: TransportBridge | null = null;
  return {
    get bridge() { return bridge; },
    setRoomTransportBridge: vi.fn((b: TransportBridge | null) => { bridge = b; }),
    play: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    playback: { isPlaying: () => false },
  };
}

/** A room started with two decks: MY_ID holds wire slot 0, PEER holds slot 1. */
function boot() {
  const adapter = makeFakeAdapter();
  const registry = makeFakeRegistry();
  const store = new RoomStore();
  registry.addVoice(makeVoiceCtx('voice-a'));
  registry.addVoice(makeVoiceCtx('voice-b'));
  const client = new RoomClient({
    adapter: adapter as unknown as RoomClientOptions['adapter'], roomId: 'r1', voiceOrder: ['voice-a', 'voice-b'], voiceCount: 2,
    clientId: MY_ID, displayName: 'Me', registry: registry as unknown as RoomClientOptions['registry'], store,
  });
  adapter.deliver({ type: 'sync:registered' });
  adapter.deliver({
    type: 'room:joined', roomId: 'r1', sessionEpoch: 111, phase: 'gathering', role: 'creator',
    peers: [{ clientId: PEER_ID, displayName: 'Peer', role: 'player' }], grants: {}, playerStates: {}, chatBacklog: [],
  });
  adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} }, 1: { [PEER_ID]: {} } } });
  return { adapter, registry, store, client };
}

let applier: Mock;
let clearApplier: Mock;
beforeEach(() => {
  vi.clearAllMocks();
  applier = vi.fn();
  clearApplier = vi.fn();
  setDeckLoadApplier(applier);
  setDeckClearApplier(clearApplier);
  setDeckContentsProvider(() => []);
  setDeckPendingProvider(() => false);
});
afterEach(() => { resetDeckBridge(); });

describe('deck load — command round trip', () => {
  it('publishes a load command with a minted loadId and arms the deck', () => {
    const { adapter, store, client } = boot();
    const loadId = publishDeckLoad(0, { trackId: 't-a', version: null });
    const loads = adapter.ofType('player:param').filter((m) => String(m.address).endsWith('/load'));
    expect(loads).toHaveLength(1);
    expect(loads[0].address).toBe('/voice/0/load');
    expect(loads[0].args[0]).toMatchObject({ trackId: 't-a', loadId });
    // The deck is arming (not playable) until the barrier clears.
    expect(store.state.armingDecks).toContain('0');
    expect(client.deckReady(0)).toBe(false);
    client.dispose();
  });

  it('applies a remote load command through the bridge and arms that deck', () => {
    const { adapter, store, client } = boot();
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/load',
      args: [{ trackId: 't-b', version: null, loadId: 'L-1' }], from: { clientId: PEER_ID }, seq: 1,
    });
    expect(applier).toHaveBeenCalledWith(1, { trackId: 't-b', version: null }, 'L-1');
    expect(store.state.armingDecks).toContain('1');
    client.dispose();
  });
});

describe('deck load — card swaps (orbiter / world entry refs)', () => {
  it('an ORBITER swap command mints a loadId and arms the barrier (engine rebuild ⇒ two-phase)', () => {
    const { adapter, store, client } = boot();
    const loadId = publishDeckLoad(0, { orbiterId: 'o-a', version: null });
    expect(loadId).toBeTruthy();
    const loads = adapter.ofType('player:param').filter((m) => String(m.address).endsWith('/load'));
    expect(loads).toHaveLength(1);
    expect(loads[0].address).toBe('/voice/0/load');
    expect(loads[0].args[0]).toMatchObject({ orbiterId: 'o-a', loadId });
    expect(store.state.armingDecks).toContain('0');
    expect(client.deckReady(0)).toBe(false);
    client.dispose();
  });

  it('a WORLD swap command ships single-shot — no loadId, no barrier (visuals only)', () => {
    const { adapter, store, client } = boot();
    const loadId = publishDeckLoad(0, { entangledWorldId: 'w-a', version: null });
    expect(loadId).toBeNull();
    const loads = adapter.ofType('player:param').filter((m) => String(m.address).endsWith('/load'));
    expect(loads).toHaveLength(1);
    expect(loads[0].args[0]).toEqual({ entangledWorldId: 'w-a', version: null });
    expect(loads[0].args[0].loadId).toBeUndefined();
    expect(store.state.armingDecks).not.toContain('0');
    expect(client.deckReady(0)).toBe(true); // the deck keeps playing through a world swap
    client.dispose();
  });

  it('applies a remote ORBITER swap through the bridge and arms that deck', () => {
    const { adapter, store, client } = boot();
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/load',
      args: [{ orbiterId: 'o-b', version: null, loadId: 'L-2' }], from: { clientId: PEER_ID }, seq: 1,
    });
    expect(applier).toHaveBeenCalledWith(1, { orbiterId: 'o-b', version: null }, 'L-2');
    expect(store.state.armingDecks).toContain('1');
    expect(client.deckReady(1)).toBe(false);
    client.dispose();
  });

  it('applies a remote WORLD swap through the bridge without arming', () => {
    const { adapter, store, client } = boot();
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/load',
      args: [{ entangledWorldId: 'w-b', version: null }], from: { clientId: PEER_ID }, seq: 1,
    });
    expect(applier).toHaveBeenCalledWith(1, { entangledWorldId: 'w-b', version: null }, null);
    expect(store.state.armingDecks).not.toContain('1');
    expect(client.deckReady(1)).toBe(true);
    client.dispose();
  });

  it('a deck snapshot carrying swapped orbiter/world reaches the applier whole (late join)', () => {
    const wholeDeck = { trackId: 't-a', version: null, orbiterId: 'o-a', orbiterVersion: null };
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const store = new RoomStore();
    const client = new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'], roomId: 'r1', voiceOrder: [], voiceCount: 2,
      clientId: MY_ID, displayName: 'Me', registry: registry as unknown as RoomClientOptions['registry'], store,
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({
      type: 'room:joined', roomId: 'r1', sessionEpoch: 1, phase: 'playing', role: 'spectator',
      peers: [], grants: { 0: { [PEER_ID]: {} } }, chatBacklog: [],
      playerStates: { 0: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'main', dims: {} }, deck: wholeDeck } },
    });
    expect(applier).toHaveBeenCalledWith(0, wholeDeck, undefined);
    client.dispose();
  });
});

describe('deck load — two-phase barrier', () => {
  it('holds the deck arming until BOTH slot-holders ack, then releases', () => {
    const { adapter, store, client } = boot();
    const loadId = publishDeckLoad(0, { trackId: 't-a' });
    expect(client.deckReady(0)).toBe(false);

    // Our own local load finishes → we ack (publishes load-ready). Still arming: the peer hasn't acked.
    notifyDeckLoaded(0, loadId!);
    expect(adapter.ofType('player:load-ready')).toHaveLength(1);
    expect(adapter.ofType('player:load-ready')[0]).toMatchObject({ voiceId: '0', loadId, clientId: MY_ID });
    expect(client.deckReady(0)).toBe(false);
    expect(store.state.armingDecks).toContain('0');

    // The peer acks → all slot-holders in, barrier releases, deck becomes playable.
    adapter.deliver({ type: 'player:load-ready', roomId: 'r1', voiceId: '0', loadId, from: { clientId: PEER_ID } });
    expect(client.deckReady(0)).toBe(true);
    expect(store.state.armingDecks).not.toContain('0');
    client.dispose();
  });

  it('gates transport (playability) while a deck is arming, allowing it once released', () => {
    const { adapter, registry, client } = boot();
    const engineA = makeEngine();
    registry.assignEngine('voice-a', engineA);
    // Owned + not arming yet → controllable.
    expect(engineA.bridge!.canControl()).toBe(true);

    const loadId = publishDeckLoad(0, { trackId: 't-a' });
    expect(engineA.bridge!.canControl()).toBe(false); // arming → not playable
    notifyDeckLoaded(0, loadId!);
    adapter.deliver({ type: 'player:load-ready', roomId: 'r1', voiceId: '0', loadId, from: { clientId: PEER_ID } });
    expect(engineA.bridge!.canControl()).toBe(true); // barrier cleared → playable
    client.dispose();
  });

  it('a load-failed from any side releases the barrier (with a warning, not a block)', () => {
    const { adapter, store, client } = boot();
    const loadId = publishDeckLoad(0, { trackId: 't-a' });
    expect(client.deckReady(0)).toBe(false);
    adapter.deliver({ type: 'player:load-failed', roomId: 'r1', voiceId: '0', loadId, from: { clientId: PEER_ID } });
    expect(client.deckReady(0)).toBe(true);
    expect(store.state.armingDecks).not.toContain('0');
    client.dispose();
  });

  it('a load-failed naming a superseded load leaves the current barrier armed', () => {
    const { adapter, store, client } = boot();
    const stale = publishDeckLoad(0, { trackId: 't-a' });
    // The deck is re-dealt while the first load is still settling — a new barrier, a new id.
    const current = publishDeckLoad(0, { trackId: 't-b' });
    expect(current).not.toBe(stale);
    expect(client.deckReady(0)).toBe(false);

    // The abandoned load now reports its failure. It must not release the card that replaced it.
    adapter.deliver({ type: 'player:load-failed', roomId: 'r1', voiceId: '0', loadId: stale, from: { clientId: PEER_ID } });
    expect(client.deckReady(0)).toBe(false);
    expect(store.state.armingDecks).toContain('0');

    // The load that actually owns the deck still releases it.
    adapter.deliver({ type: 'player:load-failed', roomId: 'r1', voiceId: '0', loadId: current, from: { clientId: PEER_ID } });
    expect(client.deckReady(0)).toBe(true);
    client.dispose();
  });

  it('a local failed load surfaces load-failed to the room and releases locally', () => {
    const { adapter, client } = boot();
    const loadId = publishDeckLoad(0, { trackId: 't-a' });
    markDeckLoadFailed(0, loadId!);
    expect(adapter.ofType('player:load-failed')).toHaveLength(1);
    expect(adapter.ofType('player:load-failed')[0]).toMatchObject({ voiceId: '0', loadId });
    expect(client.deckReady(0)).toBe(true);
    client.dispose();
  });

  it('a handover seating a NEW holder mid-load cannot stall the barrier', () => {
    const { adapter, client } = boot();
    const loadId = publishDeckLoad(0, { trackId: 't-a' });

    // The relay redistributes slot 1 to a client that never received this load command — it can
    // never ack this loadId, so the barrier must still be satisfied by the holders it was armed on.
    adapter.deliver({ type: 'room:handover', grants: { 0: { [MY_ID]: {} }, 1: { ['client-third']: {} } } });

    notifyDeckLoaded(0, loadId!);
    adapter.deliver({ type: 'player:load-ready', roomId: 'r1', voiceId: '0', loadId, from: { clientId: PEER_ID } });
    expect(client.deckReady(0)).toBe(true);
    client.dispose();
  });

  it('a holder LEAVING mid-load stops the barrier waiting on their ack', () => {
    const { adapter, store, client } = boot();
    const loadId = publishDeckLoad(0, { trackId: 't-a' });
    notifyDeckLoaded(0, loadId!); // only our own ack is in
    expect(client.deckReady(0)).toBe(false);

    adapter.deliver({ type: 'room:peer-left', peer: { clientId: PEER_ID } });
    expect(client.deckReady(0)).toBe(true); // nobody left to wait on — released, not hung to timeout
    expect(store.state.armingDecks).not.toContain('0');
    client.dispose();
  });

  it('the 30s timeout releases a stuck barrier with a warning', () => {
    vi.useFakeTimers();
    try {
      const { client } = boot();
      publishDeckLoad(0, { trackId: 't-a' });
      expect(client.deckReady(0)).toBe(false);
      vi.advanceTimersByTime(30000);
      expect(client.deckReady(0)).toBe(true); // released rather than blocked forever
      client.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('deck clear — synced eject', () => {
  it('publishes a clear as `/voice/<id>/load [null]` and releases any in-flight barrier', () => {
    const { adapter, store, client } = boot();
    publishDeckLoad(0, { trackId: 't-a' }); // arming…
    expect(client.deckReady(0)).toBe(false);

    publishDeckClear(0);
    const loads = adapter.ofType('player:param').filter((m) => String(m.address).endsWith('/load'));
    expect(loads).toHaveLength(2);
    expect(loads[1]).toMatchObject({ address: '/voice/0/load', args: [null] });
    // The load the barrier was arming no longer has anything to become playable.
    expect(client.deckReady(0)).toBe(true);
    expect(store.state.armingDecks).not.toContain('0');
    client.dispose();
  });

  it('applies a remote clear through the bridge and releases that deck barrier', () => {
    const { adapter, store, client } = boot();
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/load',
      args: [{ trackId: 't-b', loadId: 'L-1' }], from: { clientId: PEER_ID }, seq: 1,
    });
    expect(store.state.armingDecks).toContain('1');

    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/load',
      args: [null], from: { clientId: PEER_ID }, seq: 2,
    });
    expect(clearApplier).toHaveBeenCalledWith(1);
    expect(store.state.armingDecks).not.toContain('1');
    expect(client.deckReady(1)).toBe(true);
    client.dispose();
  });

  it('a snapshot with NO deck empties ours (resync after a missed clear converges)', () => {
    const { adapter, client } = boot();
    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1',
      state: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'main', dims: {} } },
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(clearApplier).toHaveBeenCalledWith(1);
    client.dispose();
  });

  it('does NOT publish an empty state for an owned deck whose card is still materializing', () => {
    // A REJOIN. This client owns deck 0 and the room says a card is on it, but the load kicked off
    // by the join snapshot has not booted its voice yet — so the wire slot maps to nothing and the
    // deck contents read empty. Publishing that reads to every peer as "the owner ejected this
    // card" (a snapshot with no deck field empties theirs), and the deck the OTHER player is
    // watching cuts out. It comes back when this client finishes loading and republishes, which is
    // the "one player reloading resets the other player's decks" report.
    const { adapter, client } = boot();
    setDeckContentsProvider(() => []);      // nothing settled on any deck yet
    setDeckPendingProvider((i) => i === 0); // ...but deck 0 is materializing right now
    client.setVoiceOrder([null, 'voice-b']);
    adapter.sent.length = 0;
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    expect(adapter.ofType('player:state')).toHaveLength(0);
    client.dispose();
  });

  it('a deck still ADOPTING the room\u2019s state does not publish its own over it', () => {
    // A rejoining player's deck is rebuilt STOPPED, and the snapshot saying the room is playing
    // cannot be applied until the deck's engine lands. Publishing in that gap tells every peer this
    // deck is stopped — and they stop the one they are watching. It never recovers: the start that
    // finally lands here is a remote apply, which never echoes back out.
    const { adapter, registry, client } = boot();
    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '0',
      state: {
        playback: { isPlaying: true },
        parameters: { activeDimensionId: 'main', dims: {} },
        deck: { trackId: 'ta' },
      },
      from: { clientId: PEER_ID }, seq: 1,
    });
    adapter.sent.length = 0;

    // Our deck 0 has no engine yet, so that snapshot is staged, not applied.
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    expect(adapter.ofType('player:state').filter((m) => m.voiceId === '0')).toHaveLength(0);

    // The engine lands: the snapshot applies, and this deck speaks for itself again.
    registry.assignEngine('voice-a', makeEngine());
    adapter.sent.length = 0;
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    expect(adapter.ofType('player:state').filter((m) => m.voiceId === '0')).toHaveLength(1);

    client.dispose();
  });

  it('publishes an explicitly EMPTY state for an owned CLEARED deck (relay snapshot converges)', () => {
    const { adapter, client } = boot();
    // Deck 0 (ours) cleared: its wire slot maps to no runtime voice anymore.
    client.setVoiceOrder([null, 'voice-b']);
    adapter.sent.length = 0;
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    const states = adapter.ofType('player:state');
    expect(states).toHaveLength(1);
    expect(states[0].voiceId).toBe('0');
    expect(states[0].state.deck).toBeUndefined(); // no deck field = the deck is empty
    client.dispose();
  });
});
