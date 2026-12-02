// @vitest-environment jsdom
/**
 * The room client against a fake relay: join flow, slot-map ownership gating, publish/apply of
 * addressed player events (echo-suppressed), seq-gap resync, and the transport bridge seam.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RoomClient } from '../../src/room/roomClient';
import { RoomStore } from '../../src/room/roomStore';
import { ParameterManager } from '../../src/core/ParameterManager';
import {
  registerVoicePanelSurface,
  registerVoiceLoopSizeSurface,
  registerVoiceGainChannelSurface,
  notifyLocalGainChannel,
  voiceGainChannel,
  notifyLocalPanel,
  notifyLocalLoopSize,
  voiceLoopSize,
  resetPanelBridge,
} from '../../src/room/roomPanelBridge';
import { getCameraFocus, setCameraFocus } from '../../src/world/cameraFocus';
import { roomLeases } from '../../src/room/roomLeases';
import {
  isRoomActive,
  isSensorEnabled,
  pressSensor,
  resetSensorBridge,
  voiceSensorSnapshot,
} from '../../src/input/sensorSwitches';
import { roomScore } from '../../src/room/roomScore';
import { createInputRouter } from '../../src/input/source/InputRouter';
import type { SyncWireMessage } from '../../src/sync/adapters/WebSocketSyncAdapter';

/** A parsed outbound frame: the relay's own loose wire shape, read field by field. */
type Frame = SyncWireMessage;
type RoomClientOptions = ConstructorParameters<typeof RoomClient>[0];

const MY_ID = 'client-me';
const PEER_ID = 'client-peer';

/**
 * Declare a generator stream exactly as production does: mint its id through the input-router
 * seam with the declaration. The room client reads that registry — never a string pattern.
 */
function mintGenerator(pm: ParameterManager, id: string) {
  createInputRouter(pm).source(id, 1, { stream: 'generator' });
}

/** The same for a clock stream: an LFO's axis, which every peer computes itself. */
function mintClock(pm: ParameterManager, id: string) {
  createInputRouter(pm).source(id, 1, { stream: 'clock' });
}

/** Minimal relay double: capture sends, deliver inbound frames to the tee. */
function makeFakeAdapter() {
  const sent: Frame[] = [];
  let tee: ((msg: SyncWireMessage) => void) | null = null;
  return {
    sent,
    connect: vi.fn(() => true),
    sendRaw: (m: Frame) => sent.push(m),
    onRawMessage: (cb: (msg: SyncWireMessage) => void) => {
      tee = cb;
      return () => {
        tee = null;
      };
    },
    deliver: (msg: SyncWireMessage) => tee?.(msg),
    ofType: (type: string) => sent.filter((m) => m.type === type),
  };
}

/** A registered voice as the fake registry holds it: the fields a test reads, plus whatever it sets. */
/** A bridge the client hands a deck or engine; tests call its members directly. */
type Bridge = Record<string, (...args: unknown[]) => unknown>;
type FakeDeck = ReturnType<typeof makeVoiceCtx>['deck'];
type FakeEngine = ReturnType<typeof makeEngine>;
type FakeVoice = { id: string; parameterManager: ParameterManager; deck: FakeDeck; themeRoot?: unknown; audioEngine?: FakeEngine; [key: string]: unknown };

/** Minimal voice registry double (register order = roster order). */
function makeFakeRegistry() {
  const voices = new Map<string, FakeVoice>();
  const voicesListeners = new Set<() => void>();
  const engineListeners = new Set<(ctx: FakeVoice) => void>();
  const activeListeners = new Set<(id: string) => void>();
  return {
    // The FOCUSED voice. There is one sensor controller per client and it follows this, so it is
    // the deck this client's own device can reach.
    activeId: 'voice-a',
    onActiveChange(cb: (id: string) => void) {
      activeListeners.add(cb);
      return () => activeListeners.delete(cb);
    },
    setActive(id: string) {
      this.activeId = id;
      activeListeners.forEach((cb) => cb(id));
    },
    all: () => [...voices.values()],
    get: (id: string) => voices.get(id) ?? null,
    onVoicesChange: (cb: () => void) => {
      voicesListeners.add(cb);
      return () => voicesListeners.delete(cb);
    },
    onAudioEngineAssigned: (cb: (ctx: FakeVoice) => void) => {
      engineListeners.add(cb);
      return () => engineListeners.delete(cb);
    },
    addVoice(ctx: { id: string; [key: string]: unknown }) {
      voices.set(ctx.id, ctx as FakeVoice);
      voicesListeners.forEach((cb) => cb());
    },
    assignEngine(id: string, engine: object) {
      const ctx = voices.get(id)!;
      ctx.audioEngine = engine as FakeEngine;
      engineListeners.forEach((cb) => cb(ctx));
    },
  };
}

function makeVoiceCtx(id: string) {
  const pm = new ParameterManager();
  ['x', 'y', 'z'].forEach((axis) => {
    pm.addParameter(axis, 0.5, -180, 180, true, 'linear', (v) => v, (v) => v);
  });
  // BOTH user gain stages — single (non-axis) routed params, dB range like the real ones. The input
  // trim was the one the room never routed, so the write gate froze the rail's IN side.
  // The per-axis TOOL params, registered the way edit mode registers them: multidimensional,
  // per-dimension, exactly like the axes.
  ['x', 'y', 'z'].forEach((axis) => {
    pm.addParameter(`${axis}-lfo-depth`, 1, 0, 1, true, 'linear', (v) => v, (v) => v);
    pm.addParameter(`${axis}-lfo-hz`, 0.01, 0.001, 21, true, 'linear', (v) => v, (v) => v);
    pm.addParameter(`${axis}-lfo-offset`, 0, -180, 180, true, 'linear', (v) => v, (v) => v);
    pm.addParameter(`${axis}-lfo-on`, 0, 0, 1, true, 'linear', (v) => v, (v) => v);
    pm.addParameter(`${axis}-sensor-enable`, 0, 0, 1, true, 'linear', (v) => v, (v) => v);
  });
  pm.addParameter('premix-deck-i', 0.5, -60, 6, true, 'linear', (v) => v, (v) => v);
  pm.addParameter('input-gain-deck-i', 0.5, -60, 6, true, 'linear', (v) => v, (v) => v);
  // Deck double: sync enable + the routed WARP toggle (bridge captured like the engine's bridges).
  const deck = {
    warp: true,
    warpBridge: null as Bridge | null,
    syncEnabled: false,
    syncBridge: null as Bridge | null,
    setSyncEnabled: vi.fn((on: boolean) => { deck.syncEnabled = on === true; }),
    setRoomWarpBridge: vi.fn((b: Bridge | null) => { deck.warpBridge = b; }),
    setRoomSyncBridge: vi.fn((b: Bridge | null) => { deck.syncBridge = b; }),
    setWarp: vi.fn((on: boolean) => { deck.warp = on !== false; }),
    // The phase anchor lives on the deck (it outlives engine rebuilds), like warp and sync.
    seekAnchor: null as { beat: number; sourceMs: number } | null,
    setSeekAnchor: vi.fn((beat: number, sourceMs: number) => { deck.seekAnchor = { beat, sourceMs }; }),
    launchGridBars: 0, // 'none' — a room cannot honour it, so Start moves the deck off it
    setLaunchGridBars: vi.fn((bars: number) => { deck.launchGridBars = bars; return true; }),
    // The shared-projection inputs the deck owns: the native tempo is the divisor of the
    // beat -> playhead projection and the grid marker its origin, so both are routed room state.
    nativeTempo: 120,
    gridMarkerTimeSec: 0,
    gridBridge: null as Bridge | null,
    setRoomGridBridge: vi.fn((b: Bridge | null) => { deck.gridBridge = b; }),
    setNativeTempo: vi.fn((bpm: number) => { deck.nativeTempo = bpm; return true; }),
    getGridMarkerTimeSec: vi.fn(() => deck.gridMarkerTimeSec),
    setGridMarkerTimeSec: vi.fn((sec: number) => { deck.gridMarkerTimeSec = sec; return true; }),
    clearSeekAnchor: vi.fn(() => { deck.seekAnchor = null; }),
  };
  return { id, parameterManager: pm, deck, themeRoot: null };
}

type FakeAdapter = ReturnType<typeof makeFakeAdapter>;

function makeEngine() {
  let bridge: Bridge | null = null;
  let loopBridge: Bridge | null = null;
  return {
    get bridge() {
      return bridge;
    },
    get loopBridge() {
      return loopBridge;
    },
    setRoomTransportBridge: vi.fn((b: Bridge | null) => {
      bridge = b;
    }),
    setRoomLoopBridge: vi.fn((b: Bridge | null) => {
      loopBridge = b;
    }),
    play: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    seekToMilliseconds: vi.fn(async () => {}),
    realignToSharedPhase: vi.fn(async () => {}),
    setLoopRange: vi.fn(),
    setLoopEnabled: vi.fn(),
    clearLoop: vi.fn(),
    // A remote downbeat comes through the ENGINE, not the deck: only the engine's setter forces the
    // re-align a marker moved mid-play needs (the deck's own change stream re-aligns while stopped).
    setGridMarkerTimeSec: vi.fn(() => true),
    playback: { isPlaying: () => false } as { isPlaying: () => boolean; getLoopRange?: () => { start: number; end: number } | null; isLooping?: () => boolean },
    isPlaying() { return this.playback.isPlaying(); },
    // Mirrors the real adapter: the loop the voice LOGICALLY has, so a snapshot taken while an
    // out-of-loop seek has temporarily released it still reports the loop.
    getSharedLoopState() {
      const range = this.playback?.getLoopRange?.() ?? null;
      if (!Number.isFinite(range?.start) || !Number.isFinite(range?.end)) return null;
      return { startMs: range!.start, endMs: range!.end, enabled: Boolean(this.playback?.isLooping?.()) };
    },
  };
}

/**
 * Sensor controller double — stands in for the CLASS, since the room client builds one on demand
 * (the real one is created lazily, on first use of the Sensors panel).
 */
function makeSensorController() {
  const instance = { setAxisActive: vi.fn() };
  return {
    instance,
    getInstance: vi.fn(() => instance),
    getExistingInstance: vi.fn(() => instance),
  };
}

type BootOptions = {
  started?: boolean;
  now?: () => number;
  sensorController?: ReturnType<typeof makeSensorController>;
  create?: RoomClientOptions['create'];
  joined?: Record<string, unknown>;
};

function boot({ started = true, now, sensorController = makeSensorController(), create = null, joined = {} }: BootOptions = {}) {
  const adapter = makeFakeAdapter();
  const registry = makeFakeRegistry();
  const store = new RoomStore();
  registry.addVoice(makeVoiceCtx('voice-a'));
  registry.addVoice(makeVoiceCtx('voice-b'));
  const client = new RoomClient({
    adapter: adapter as unknown as RoomClientOptions['adapter'],
    roomId: 'r1',
    voiceOrder: ['voice-a', 'voice-b'],
    clientId: MY_ID,
    displayName: 'Me',
    registry: registry as unknown as RoomClientOptions['registry'],
    store,
    sensorController: sensorController as unknown as RoomClientOptions['sensorController'],
    create,
    now: now ?? (() => Date.now()),
  });
  adapter.deliver({ type: 'sync:registered' });
  adapter.deliver({
    type: 'room:joined',
    roomId: 'r1',
    sessionEpoch: 111,
    phase: 'gathering',
    role: 'creator',
    peers: [{ clientId: PEER_ID, displayName: 'Peer', role: 'player' }],
    grants: {},
    playerStates: {},
    chatBacklog: [],
    ...joined,
  });
  if (started) {
    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} }, 1: { [PEER_ID]: {} } } });
  }
  return { adapter, registry, store, client, sensorController };
}

beforeEach(() => {
  vi.clearAllMocks();
  // The lease seam is a realm singleton like the store; a hold left by one test would lock a
  // control in the next.
  roomLeases.reset();
  roomScore.reset();
});

describe('RoomClient — score runtime', () => {
  const score = {
    sections: [
      { id: 'peer', name: 'Peer', durationMs: 60_000, grants: { 0: { [PEER_ID]: {} } } },
      { id: 'me', name: 'Me', durationMs: 60_000, grants: { 0: { [MY_ID]: {} } } },
    ],
  };

  it('sends semantic nudges and derives the current section grant from relay time', () => {
    const { adapter, store, client } = boot({ started: false });
    adapter.deliver({
      type: 'room:started',
      rt: 1000,
      score,
      scoreTransport: { positionMs: 0, changedRt: 1000, running: true, free: false },
      allGrants: { 0: { [MY_ID]: {}, [PEER_ID]: {} } },
      grants: score.sections[0].grants,
    });
    expect(store.canEditVoice('voice-a', MY_ID)).toBe(false);
    expect(client.nudgeScore('next')).toBe(true);
    expect(adapter.ofType('room:score-nudge').at(-1)).toMatchObject({ roomId: 'r1', action: 'next' });

    adapter.deliver({
      type: 'room:score-transport',
      rt: 1100,
      action: 'next',
      scoreTransport: { positionMs: 60_000, changedRt: 1100, running: true, free: false },
      grants: score.sections[1].grants,
    });
    expect(roomScore.current()?.sectionIndex).toBe(1);
    expect(store.canEditVoice('voice-a', MY_ID)).toBe(true);
  });

  it('has the new score speaker persist a revoked holder’s grace commit', () => {
    vi.useFakeTimers();
    try {
      const { adapter } = boot({ started: false });
      adapter.deliver({
        type: 'room:started',
        rt: 1000,
        score,
        scoreTransport: { positionMs: 0, changedRt: 1000, running: true, free: false },
        allGrants: { 0: { [MY_ID]: {}, [PEER_ID]: {} } },
        grants: score.sections[0].grants,
      });
      adapter.deliver({
        type: 'player:param', roomId: 'r1', address: '/voice/0/param/x/main', args: [0.7],
        intent: 'live', from: { clientId: PEER_ID }, seq: 1, rt: 1010,
      });
      adapter.deliver({
        type: 'room:score-transport', rt: 1020, action: 'next',
        scoreTransport: { positionMs: 60_000, changedRt: 1020, running: true, free: false },
        grants: score.sections[1].grants,
      });
      const beforeCommit = adapter.ofType('player:state').length;
      adapter.deliver({
        type: 'player:param', roomId: 'r1', address: '/voice/0/param/x/main', args: [0.8],
        intent: 'commit', from: { clientId: PEER_ID }, seq: 2, rt: 1030,
      });
      vi.advanceTimersByTime(1100);
      expect(adapter.ofType('player:state').length).toBeGreaterThan(beforeCommit);
      expect(adapter.ofType('player:state').at(-1)).toMatchObject({ voiceId: '0' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('RoomClient — join flow', () => {
  it('joins on the register handshake (and re-joins on a fresh handshake)', () => {
    const { adapter } = boot({ started: false });
    expect(adapter.ofType('room:join')).toHaveLength(2); // eager buffered join + handshake join
    adapter.deliver({ type: 'sync:registered' }); // auto-reconnect → fresh handshake
    expect(adapter.ofType('room:join')).toHaveLength(3);
  });

  it('applies room:joined to the store and room:started assigns the grants', () => {
    const { adapter, store, registry } = boot({ started: false });
    expect(store.state).toMatchObject({
      roomId: 'r1',
      phase: 'gathering',
      role: 'creator',
      sessionEpoch: 111,
    });
    expect(store.canEditVoice('voice-a', MY_ID)).toBe(false); // the lobby is locked

    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} }, 1: { [PEER_ID]: {} } } });
    expect(store.state.phase).toBe('playing');
    expect(store.canEditVoice('voice-a', MY_ID)).toBe(true);
    expect(store.canEditVoice('voice-b', MY_ID)).toBe(false);
    // The room runs beat-locked: every local voice joins the shared pulse at start.
    // Applied as a remote write: every client force-enables its own copies, so publishing would
    // fan the same toggle N times for a decision no user made.
    expect(registry.get('voice-a')!.deck.setSyncEnabled).toHaveBeenCalledWith(true, { roomRemote: true });
    expect(registry.get('voice-b')!.deck.setSyncEnabled).toHaveBeenCalledWith(true, { roomRemote: true });
    // Launch grid 'none' cannot be honoured in a room (a shared start/seek needs a boundary every
    // client agrees on), so a deck carrying it is moved to the default — what the menu shows is what
    // the deck does. The pickers stop offering 'none' in a room for the same reason.
    expect(registry.get('voice-a')!.deck.launchGridBars).toBe(1);
  });

  it('takes a grant map naming two holders for one voice', () => {
    const { adapter, store } = boot({ started: false });
    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {}, [PEER_ID]: {} }, 1: {} } });
    expect(store.canEditVoice('voice-a', MY_ID)).toBe(true);
    expect(store.canEditVoice('voice-a', PEER_ID)).toBe(true);
    // A voice nobody was granted is held by nobody — not thrown open to everybody.
    expect(store.canEditVoice('voice-b', MY_ID)).toBe(false);
  });

  it('adopts the shape the relay states on join — it is the room, not the link', () => {
    const { adapter, store } = boot({ started: false });
    expect(store.state.shape).toBe(null); // nothing claimed until the relay speaks

    adapter.deliver({
      type: 'room:joined',
      roomId: 'r1',
      phase: 'gathering',
      role: 'creator',
      peers: [],
      grants: {},
      shape: { voices: 4, players: 2 },
    });
    expect(store.state.shape).toEqual({ voices: 4, players: 2 });
  });

  it('keeps the shape it has when the relay says nothing usable', () => {
    // Everyone in a room is told the same pair, so a message that omits it is a relay that did not
    // speak — not a relay saying "no shape". Being corrected to nothing would be worse than stale.
    const { adapter, store } = boot({ started: false });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', shape: { voices: 2, players: 2 } });
    expect(store.state.shape).toEqual({ voices: 2, players: 2 });

    adapter.deliver({ type: 'room:joined', roomId: 'r1' });
    expect(store.state.shape).toEqual({ voices: 2, players: 2 });

    adapter.deliver({ type: 'room:joined', roomId: 'r1', shape: { voices: 99, players: 0 } });
    expect(store.state.shape).toEqual({ voices: 2, players: 2 }); // out-of-range is not a shape
  });

  it('room:peer-role-changed upserts the peer (rename after a late account resolution reaches everyone)', () => {
    const { adapter, store } = boot({ started: false });
    // The relay renamed the peer (e.g. their guest handle upgraded to the account name).
    adapter.deliver({
      type: 'room:peer-role-changed',
      peer: { clientId: PEER_ID, displayName: 'Maar World Records', role: 'player' },
    });
    expect(store.state.peers).toEqual([
      { clientId: PEER_ID, displayName: 'Maar World Records', role: 'player' },
    ]);
    // About US: adopt the role like room:joined does (pre-Start promotion).
    adapter.deliver({
      type: 'room:peer-role-changed',
      peer: { clientId: MY_ID, displayName: 'Me B', role: 'player' },
    });
    expect(store.state.role).toBe('player');
    expect(store.state.peers).toHaveLength(1); // never listed as our own peer
  });

  it('startRoom sends room:start only for the creator during gathering', () => {
    const { adapter, client } = boot({ started: false });
    expect(client.startRoom()).toBe(true);
    expect(adapter.ofType('room:start')).toHaveLength(1);
    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} }, 1: { [PEER_ID]: {} } } });
    expect(client.startRoom()).toBe(false); // already playing
    expect(adapter.ofType('room:start')).toHaveLength(1);
  });
});

describe('RoomClient — create-on-boot flow', () => {
  function bootCreate(create: RoomClientOptions['create']) {
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const store = new RoomStore();
    registry.addVoice(makeVoiceCtx('voice-a'));
    registry.addVoice(makeVoiceCtx('voice-b'));
    const client = new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'],
      roomId: 'r1',
      voiceOrder: ['voice-a', 'voice-b'],
      clientId: MY_ID,
      displayName: 'Me',
      registry: registry as unknown as RoomClientOptions['registry'],
      store,
      create,
    });
    return { adapter, registry, store, client };
  }

  // Minting arms a real seat-or-fail watchdog; fake timers keep it inert unless a test advances it,
  // and clearing on teardown prevents a dangling timer from firing into a later test.
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('mints the room (room:create) BEFORE joining, with the roster-size + players shape', () => {
    const { adapter } = bootCreate({ players: 2, grantId: 'grant-xyz', rosterUrl: 'https://app/?room=r1' });
    const types = adapter.sent.map((m) => m.type);
    expect(types.indexOf('room:create')).toBe(0);
    expect(types.indexOf('room:create')).toBeLessThan(types.indexOf('room:join'));
    expect(adapter.ofType('room:create')).toHaveLength(1);
    expect(adapter.ofType('room:create')[0]).toMatchObject({
      type: 'room:create',
      roomId: 'r1',
      shape: { voices: 2, players: 2 }, // voices from the roster length, players from the URL
      visibility: 'private',
      grantId: 'grant-xyz',
      rosterUrl: 'https://app/?room=r1',
    });
  });

  it('a joiner (no create spec) only joins — never mints', () => {
    const { adapter } = bootCreate(null);
    expect(adapter.ofType('room:create')).toHaveLength(0);
    expect(adapter.ofType('room:join').length).toBeGreaterThan(0);
  });

  it('mints once even across the register handshake (a fresh handshake re-joins, never re-mints)', () => {
    const { adapter } = bootCreate({ players: 2, grantId: 'g', rosterUrl: 'u' });
    adapter.deliver({ type: 'sync:registered' }); // handshake → re-join
    expect(adapter.ofType('room:create')).toHaveLength(1);
    expect(adapter.ofType('room:join')).toHaveLength(2); // constructor + handshake
  });

  it('creator refresh: an already-exists error after create is non-fatal — the join still seats', () => {
    const { adapter, store } = bootCreate({ players: 2, grantId: 'g', rosterUrl: 'u' });
    // Room already exists (a refresh re-mints) → the relay refuses the duplicate (no msgId).
    adapter.deliver({ type: 'room:error', code: 'room-exists', detail: 'already exists' });
    // The buffered join is unaffected: the handshake + room:joined seat this client as before.
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', sessionEpoch: 222, phase: 'gathering', role: 'creator', peers: [], grants: {} });
    expect(store.state).toMatchObject({ roomId: 'r1', role: 'creator', sessionEpoch: 222 });
  });

  it('seeds the session epoch early from the room:created ack (before room:joined)', () => {
    const { adapter, store } = bootCreate({ players: 2, grantId: 'g', rosterUrl: 'u' });
    adapter.deliver({ type: 'room:created', roomId: 'r1', sessionEpoch: 999 });
    expect(store.state.sessionEpoch).toBe(999);
  });

  it('keeps the early room:created epoch when room:joined omits it (no clobber to null)', () => {
    const { adapter, store } = bootCreate({ players: 2, grantId: 'g', rosterUrl: 'u' });
    adapter.deliver({ type: 'room:created', roomId: 'r1', sessionEpoch: 456 });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'creator', peers: [], grants: {} });
    expect(store.state.sessionEpoch).toBe(456);
  });

  it('already-exists (one refusal) then a seating join: no teardown, no error', () => {
    const { adapter, store } = bootCreate({ players: 2, grantId: 'g', rosterUrl: 'u' });
    adapter.deliver({ type: 'room:error', code: 'room-exists' }); // create refused (refresh) — ambiguous
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', sessionEpoch: 5, phase: 'gathering', role: 'creator', peers: [], grants: {} });
    expect(store.isActive).toBe(true);
    expect(store.state.error).toBe(null);
    expect(store.state.role).toBe('creator');
  });

  it('create AND join both refused (two refusals): tears down to a failure state', () => {
    const { adapter, store, registry } = bootCreate({ players: 2, grantId: 'g', rosterUrl: 'u' });
    adapter.deliver({ type: 'room:error', code: 'room-exists' }); // 1st: ambiguous, await the join
    adapter.deliver({ type: 'room:error', code: 'not-joinable' }); // 2nd: the join too → fail
    expect(store.isActive).toBe(false);
    expect(store.state.error).toBe('create-failed');
    // The realm is left usable solo — the write gate is released.
    const pm = registry.get('voice-a')!.parameterManager;
    pm.setNormalizedValue('x', 0.9, { id: 'knob' }, 1);
    expect(pm.getNormalizedValue('x')).toBe(0.9);
  });

  it('the seat-or-fail watchdog fails the mint when room:joined never arrives', () => {
    const { adapter, store } = bootCreate({ players: 2, grantId: 'g', rosterUrl: 'u' });
    adapter.deliver({ type: 'room:error', code: 'room-exists' }); // create refused, join still pending
    vi.advanceTimersByTime(8000);
    expect(store.isActive).toBe(false);
    expect(store.state.error).toBe('create-failed');
  });

  it('a successful join disarms the watchdog — no late failure', () => {
    const { adapter, store } = bootCreate({ players: 2, grantId: 'g', rosterUrl: 'u' });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', sessionEpoch: 7, phase: 'gathering', role: 'creator', peers: [], grants: {} });
    vi.advanceTimersByTime(30000);
    expect(store.isActive).toBe(true);
    expect(store.state.error).toBe(null);
  });
});

describe('RoomClient — local edits publish (ownership-gated)', () => {
  it('publishes an owned voice edit as an addressed, stamped player:param', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-a')!.parameterManager;
    pm.setNormalizedValue('x', 0.75, { id: 'knob' }, 1, { updateIntent: 'commit' });
    const events = adapter.ofType('player:param');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      roomId: 'r1',
      address: '/voice/0/param/x/main',
      args: [0.75],
    });
    // A per-sender monotonic seq — its absolute value depends on how many messages the boot
    // handshake already sent (Start publishes the owner's opening snapshot) — plus session-relative st.
    expect(Number.isInteger(events[0].seq) && events[0].seq > 0).toBe(true);
    expect(events[0].st).toBe(events[0].t - 111);
  });

  it('drops interactive writes on a non-owned voice (and publishes nothing)', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager;
    const before = pm.getNormalizedValue('x');
    pm.setNormalizedValue('x', 0.9, { id: 'knob' }, 1);
    expect(pm.getNormalizedValue('x')).toBe(before); // the write gate dropped it
    expect(adapter.ofType('player:param')).toHaveLength(0);
  });

  it('lets system writes (no source controller) through without publishing them off-phase', () => {
    const { registry, store } = boot({ started: false });
    const pm = registry.get('voice-b')!.parameterManager;
    pm.setNormalizedValue('x', 0.25, null, 1);
    expect(pm.getNormalizedValue('x')).toBe(0.25); // boot/system writes always apply
    expect(store.state.phase).toBe('gathering');
  });

  it('thins live-intent publishes but always sends commits', () => {
    let t = 0;
    const { adapter, registry } = boot({ now: () => t });
    const pm = registry.get('voice-a')!.parameterManager;
    // Distinct values 60ms apart in PM's Date.now window would hit its simultaneous guard;
    // use priority 1 with the same controller so every write lands.
    const knob = { id: 'knob' };
    pm.setNormalizedValue('x', 0.1, knob, 1, { updateIntent: 'live' });
    t += 10;
    pm.setNormalizedValue('x', 0.2, knob, 1, { updateIntent: 'live' }); // <33ms → thinned
    t += 40;
    pm.setNormalizedValue('x', 0.3, knob, 1, { updateIntent: 'live' }); // window passed → sent
    pm.setNormalizedValue('x', 0.4, knob, 1, { updateIntent: 'commit' }); // commit → always sent
    const values = adapter.ofType('player:param').map((m) => m.args[0]);
    expect(values).toEqual([0.1, 0.3, 0.4]);
  });

  it('thins a generator stream (string-source writes) and marks it on the wire', () => {
    // A tilt sensor and an automation lane write through the input router — a string source,
    // nobody's hand. Unthinned, one running stream floods the relay at frame rate on every
    // axis it drives, and the relay's per-member ceiling answers by silently dropping messages —
    // the sweep stutters for every peer, and the sender's other acts drown with it.
    let t = 0;
    const { adapter, registry } = boot({ now: () => t });
    const pm = registry.get('voice-a')!.parameterManager;
    mintGenerator(pm, 'sensors:x');
    pm.setNormalizedValue('x', 0.1, 'sensors:x', 1);
    t += 10;
    pm.setNormalizedValue('x', 0.2, 'sensors:x', 1); // <33ms → thinned
    t += 40;
    pm.setNormalizedValue('x', 0.3, 'sensors:x', 1); // window passed → sent
    const events = adapter.ofType('player:param');
    expect(events.map((m) => m.args[0])).toEqual([0.1, 0.3]);
    // Marked on the envelope so no receiver's ledger reads the stream as a gesture, and kept off
    // the lease path entirely: a generator write is `commit`-intent (it takes no hold) but must
    // never CLOSE the hold its own sender's hand has open on the same control.
    expect(events.every((m) => m.generator === true && m.intent === 'commit')).toBe(true);
  });

  it('a generator sample does not delay the first sample of a human gesture', () => {
    let t = 0;
    const { adapter, registry } = boot({ now: () => t });
    const pm = registry.get('voice-a')!.parameterManager;
    mintGenerator(pm, 'sensors:x');
    pm.setNormalizedValue('x', 0.1, 'sensors:x', 1); // generator sample lands
    t += 10;
    // A hand grabs the same control 10ms later — inside the generator's thinning window, but on
    // its own clock, so the gesture's opening `live` (the one that claims the lease) goes out now.
    // (Priority 0 so the manager's simultaneous-write arbitration yields to the hand, exactly as a
    // real pointer outranks a generator.)
    pm.setNormalizedValue('x', 0.6, { id: 'knob' }, 0, { updateIntent: 'live' });
    const events = adapter.ofType('player:param');
    expect(events.map((m) => m.args[0])).toEqual([0.1, 0.6]);
    expect(events[1].intent).toBe('live');
    expect(events[1].generator).toBeUndefined();
  });

  it("a knob's commit write-back is not a generator stream — never thinned, never marked", () => {
    // The Cosmic LFO stack writes an LFO's Hz to the routed `x-lfo-hz` param under a string tag
    // (`LfoPanel:1x`). That tag is a commit of a user's setting — NOT the bank's self-superseding
    // axis stream — and it is never declared a generator at the seam. Read as one (as a shared id prefix once did), the second of two commits inside the
    // thinning window would be silently dropped: a knob move that never reaches the peers.
    let t = 0;
    const { adapter, registry } = boot({ now: () => t });
    const pm = registry.get('voice-a')!.parameterManager;
    pm.setNormalizedValue('x-lfo-hz', 0.2, 'LfoPanel:1x', 1, { updateIntent: 'commit' });
    t += 10; // inside the 33ms window — a generator stream would lose this sample
    pm.setNormalizedValue('x-lfo-hz', 0.4, 'LfoPanel:1x', 1, { updateIntent: 'commit' });
    const events = adapter.ofType('player:param');
    expect(events.map((m) => m.args[0])).toEqual([0.2, 0.4]); // both commits published
    expect(events.every((m) => m.intent === 'commit')).toBe(true);
    expect(events.every((m) => m.generator === undefined)).toBe(true); // a hand edit on the wire
  });
});

describe('RoomClient — remote events apply (echo-suppressed)', () => {
  it('applies a stamped remote param to the addressed voice without republishing', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager;
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/1/param/x/main',
      args: [0.8],
      from: { clientId: PEER_ID },
      seq: 1,
    });
    expect(pm.getNormalizedValue('x')).toBe(0.8);
    expect(adapter.ofType('player:param')).toHaveLength(0); // no echo back out
  });

  it('ignores its own echoed events', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-a')!.parameterManager;
    const before = pm.getNormalizedValue('x');
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/0/param/x/main',
      args: [0.99],
      from: { clientId: MY_ID },
      seq: 7,
    });
    expect(pm.getNormalizedValue('x')).toBe(before);
  });

  it('applies bundles atomically in order', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager;
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      bundle: true,
      messages: [
        { address: '/voice/1/param/x/main', args: [0.1] },
        { address: '/voice/1/param/y/main', args: [0.2] },
      ],
      from: { clientId: PEER_ID },
      seq: 1,
    });
    expect(pm.getNormalizedValue('x')).toBe(0.1);
    expect(pm.getNormalizedValue('y')).toBe(0.2);
  });

  it('requests a state refresh on a seq gap and drops stale duplicates', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager;
    const evt = (seq: number, value: number) => ({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/1/param/x/main',
      args: [value],
      from: { clientId: PEER_ID },
      seq,
    });
    adapter.deliver(evt(1, 0.1));
    adapter.deliver(evt(4, 0.4)); // gap: 2,3 missed → resync request, value still applied
    const requests = adapter.ofType('player:state-request');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ roomId: 'r1', clientId: PEER_ID });
    expect(pm.getNormalizedValue('x')).toBe(0.4);
    adapter.deliver(evt(3, 0.3)); // late/stale → dropped
    expect(pm.getNormalizedValue('x')).toBe(0.4);
  });

  it('answers a state request aimed at this client with owned-voice snapshots only', () => {
    const { adapter, registry } = boot();
    const current = registry.get('voice-a')!.parameterManager.getNormalizedValue('x');
    adapter.sent.length = 0; // drop the opening snapshot Start publishes — assert on the ANSWER
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    const states = adapter.ofType('player:state');
    expect(states).toHaveLength(1); // voice-a only — never a voice this client does not own
    expect(states[0].voiceId).toBe('0');
    expect(states[0].state.parameters.dims.main.x).toBe(current);
    expect(states[0].state.playback).toEqual({ isPlaying: false });
  });

  it('when two clients hold both voices, each publishes only the voice it speaks for', () => {
    // The everyday shape now: everyone drives everything. The relay keeps ONE stored snapshot per
    // voice and the clients' pictures genuinely differ (projection inputs resolve per user), so if
    // both published both, the stored copy — and every late joiner — would take whichever landed
    // last. 'client-me' sorts before 'client-peer', so voice 0 falls to us and voice 1 to them.
    const { adapter } = boot({ started: false });
    adapter.deliver({
      type: 'room:started',
      grants: { 0: { [MY_ID]: {}, [PEER_ID]: {} }, 1: { [MY_ID]: {}, [PEER_ID]: {} } },
    });
    const published = adapter.ofType('player:state').map((m) => m.voiceId);
    expect(published).toEqual(['0']);
  });

  it('an edit to a voice this client does NOT speak for still refreshes the stored snapshot', () => {
    // The speaker rule covers the OPENING picture only. Narrowing the edit-driven refresh the same
    // way would leave a voice edited by a non-speaker with a stored snapshot nobody ever updates —
    // and the next person to join would materialize the position it was in before the edit.
    vi.useFakeTimers();
    const { adapter, registry } = boot({ started: false });
    adapter.deliver({
      type: 'room:started',
      grants: { 0: { [MY_ID]: {}, [PEER_ID]: {} }, 1: { [MY_ID]: {}, [PEER_ID]: {} } },
    });
    // voice-b is wire 1, which the PEER speaks for — but this client holds and may drive it.
    adapter.sent.length = 0;
    registry.get('voice-b')!.parameterManager.setNormalizedValue('x', 0.42, {}, 1);
    vi.advanceTimersByTime(2000); // past the snapshot-refresh debounce
    const refreshed = adapter.ofType('player:state').map((m) => m.voiceId);
    expect(refreshed).toContain('1');
    vi.useRealTimers();
  });

  it('holds a repair that lands mid-gesture, and applies it once the hand comes off', () => {
    // Applying it immediately would drag the control backwards under the finger; dropping it would
    // lose the very value we asked for, and we would then publish our stale view over it.
    vi.useFakeTimers();
    const { adapter, registry } = boot({ started: false });
    adapter.deliver({
      type: 'room:started',
      grants: { 0: { [MY_ID]: {}, [PEER_ID]: {} }, 1: { [MY_ID]: {}, [PEER_ID]: {} } },
    });
    const pmA = registry.get('voice-a')!.parameterManager;
    pmA.setNormalizedValue('x', 0.25, {}, 1); // this hand is on voice 0 (wire '0')

    adapter.deliver({
      type: 'player:states',
      roomId: 'r1',
      playerStates: {
        0: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'main', dims: { main: { x: 0.9 } } } },
      },
    });
    expect(pmA.getNormalizedValue('x')).toBe(0.25); // not yanked out from under the gesture

    vi.advanceTimersByTime(5000); // the gesture settles, the refresh fires
    expect(pmA.getNormalizedValue('x')).toBe(0.9); // ...and the repair lands
    vi.useRealTimers();
  });

  it('a gap-resync repairs every voice, speaker or not', () => {
    const { adapter, registry } = boot({ started: false });
    adapter.deliver({
      type: 'room:started',
      grants: { 0: { [MY_ID]: {}, [PEER_ID]: {} }, 1: { [MY_ID]: {}, [PEER_ID]: {} } },
    });
    adapter.deliver({
      type: 'player:states',
      roomId: 'r1',
      playerStates: {
        0: { parameters: { activeDimensionId: 'main', dims: { main: { x: 0.11 } } }, playback: { isPlaying: false } },
        1: { parameters: { activeDimensionId: 'main', dims: { main: { x: 0.99 } } }, playback: { isPlaying: false } },
      },
    });
    expect(registry.get('voice-b')!.parameterManager.getNormalizedValue('x')).toBe(0.99);
    expect(registry.get('voice-a')!.parameterManager.getNormalizedValue('x')).toBe(0.11);
  });

  it('applies a remote player:state snapshot to the addressed voice', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager;
    adapter.deliver({
      type: 'player:state',
      roomId: 'r1',
      voiceId: '1',
      state: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'main', dims: { main: { x: 0.3, y: 0.6 } } } },
      from: { clientId: PEER_ID },
      seq: 1,
    });
    expect(pm.getNormalizedValue('x')).toBe(0.3);
    expect(pm.getNormalizedValue('y')).toBe(0.6);
  });
});

describe('RoomClient — per-deck mixer fader (premix, routed)', () => {
  it('publishes an owned-voice fader move on its own single-param path', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-a')!.parameterManager;
    pm.setNormalizedValue('premix-deck-i', 0.7, { id: 'fader' }, 1, { updateIntent: 'commit' });
    const events = adapter.ofType('player:param');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      roomId: 'r1',
      address: '/voice/0/param/premix-deck-i/main',
      args: [0.7],
    });
  });

  it('a generator stream on a gain stage is thinned and marked, like any routed param', () => {
    // Latent guard: nothing generates into a gain stage today, but the routed-param table promises
    // one rule for every entry — a generator here must not publish unthinned, unmarked commits
    // that a receiver's fold would read as a hand letting go of the fader.
    let t = 0;
    const { adapter, registry } = boot({ now: () => t });
    const pm = registry.get('voice-a')!.parameterManager;
    mintGenerator(pm, 'GainSweep');
    pm.setNormalizedValue('premix-deck-i', 0.2, 'GainSweep', 1);
    t += 10;
    pm.setNormalizedValue('premix-deck-i', 0.4, 'GainSweep', 1); // <33ms → thinned
    t += 40;
    pm.setNormalizedValue('premix-deck-i', 0.6, 'GainSweep', 1); // window passed → sent
    const sent = adapter
      .ofType('player:param')
      .filter((m) => m.address === '/voice/0/param/premix-deck-i/main');
    expect(sent.map((m) => m.args[0])).toEqual([0.2, 0.6]);
    expect(sent.every((m) => m.generator === true && m.intent === 'commit')).toBe(true);
  });

  it('lets the slot holder MOVE the fader (regression: it was frozen by the write gate)', () => {
    const { registry } = boot();
    const pm = registry.get('voice-a')!.parameterManager; // voice-a is owned by MY_ID
    pm.setNormalizedValue('premix-deck-i', 0.9, { id: 'fader' }, 1, { updateIntent: 'commit' });
    expect(pm.getNormalizedValue('premix-deck-i')).toBe(0.9); // the write landed — the fader moves
  });

  it('drops a non-owner fader move and publishes nothing', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager; // voice-b is PEER_ID's
    const before = pm.getNormalizedValue('premix-deck-i');
    pm.setNormalizedValue('premix-deck-i', 0.2, { id: 'fader' }, 1);
    expect(pm.getNormalizedValue('premix-deck-i')).toBe(before); // gate dropped it
    expect(adapter.ofType('player:param')).toHaveLength(0);
  });

  it('does not touch the axis dimension dedup when publishing premix', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-a')!.parameterManager;
    const knob = { id: 'knob' };
    // A premix move between two axis moves must not swallow the axis publishes.
    pm.setNormalizedValue('x', 0.1, knob, 1, { updateIntent: 'commit' });
    pm.setNormalizedValue('premix-deck-i', 0.6, { id: 'fader' }, 1, { updateIntent: 'commit' });
    pm.setNormalizedValue('x', 0.2, knob, 1, { updateIntent: 'commit' });
    const addrs = adapter.ofType('player:param').map((m) => m.address);
    expect(addrs).toEqual([
      '/voice/0/param/x/main',
      '/voice/0/param/premix-deck-i/main',
      '/voice/0/param/x/main',
    ]);
  });

  it('applies a remote fader move to the addressed voice without echoing', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager;
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/1/param/premix-deck-i/main',
      args: [0.35],
      from: { clientId: PEER_ID },
      seq: 1,
    });
    expect(pm.getNormalizedValue('premix-deck-i')).toBe(0.35);
    expect(adapter.ofType('player:param')).toHaveLength(0);
  });

  it('carries the mix in the player:state snapshot (late joiners get the fader too)', () => {
    const { adapter, registry } = boot();
    registry.get('voice-a')!.parameterManager.setNormalizedValue('premix-deck-i', 0.42, null, 1);
    adapter.sent.length = 0; // drop the opening snapshot Start publishes — assert on the ANSWER
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    const state = adapter.ofType('player:state')[0];
    expect(state.state.parameters.premix).toBe(0.42);
  });

  it('describes no level for a deck that has not registered its gain stages yet', () => {
    // A deck registers its managers the instant it is dealt and hydrates its parameters from track
    // data one await later, so a snapshot can be built inside that window. It must say NOTHING
    // about a stage that does not exist yet: the room speaks in normalized values, and a level
    // described before the dB axis exists reads as the bottom of the fader on every peer — a
    // freshly loaded deck arriving muted at -inf on both stages, for everyone but the player who
    // loaded it.
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const pm = new ParameterManager(); // dealt: managers registered, track data still in flight
    ['x', 'y', 'z'].forEach((axis) => {
      pm.addMultidimensionalParameter(axis, ['main'], 0, -180, 180);
    });
    registry.addVoice({ id: 'booting-voice', parameterManager: pm, themeRoot: null });
    new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'], roomId: 'r1', voiceOrder: ['booting-voice'],
      clientId: MY_ID, displayName: 'Me', registry: registry as unknown as RoomClientOptions['registry'], store: new RoomStore(),
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({
      type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'creator',
      peers: [], grants: {}, playerStates: {}, chatBacklog: [],
    });
    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} } } });
    adapter.sent.length = 0; // drop the opening snapshot — assert on the ANSWER
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });

    const { parameters } = adapter.ofType('player:state')[0].state;
    expect('premix' in parameters).toBe(false);
    expect('inputGain' in parameters).toBe(false);
    // And the subscription the room took out on them is not lost: hydration hands it the real
    // level, so the room hears about this deck's mix the moment there is one to hear about.
    adapter.sent.length = 0;
    pm.addParameter('premix-deck-i', -3, -60, 6, true, 'linear', (v) => v, (v) => v);
    expect(pm.getParameter('premix-deck-i')!.subscribers.length).toBeGreaterThan(0);
    // …but REGISTERING it is not somebody moving the fader. This deck is held by this client, so a
    // registration read as an edit would broadcast its local boot level to the whole room — and it
    // is about to adopt the room's own level anyway, leaving every peer on a number nobody set.
    expect(adapter.ofType('player:param')).toEqual([]);

    // A real level does travel: the card's saved trim, once hydration writes it.
    pm.setRawValue('premix-deck-i', -12);
    expect(adapter.ofType('player:param').at(-1)!.address).toBe('/voice/0/param/premix-deck-i/main');
  });

  it('lands a snapshot level on a booting deck as soon as its gain stage registers', () => {
    // The mirror of the test above. A snapshot that arrives while the deck has registered its
    // managers but not yet hydrated has nothing to apply its levels to, so they are dropped and the
    // state stays staged. Hydration is the moment they can land — and it must be enough on its own:
    // a deck whose engine never assigns (a silent or failed load) would otherwise keep its own
    // level while the room believed it had adopted the holder's.
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const pm = new ParameterManager();
    ['x', 'y', 'z'].forEach((axis) => {
      pm.addMultidimensionalParameter(axis, ['main'], 0, -180, 180);
    });
    const deck = {
      warp: true, syncEnabled: false, setWarp: vi.fn(), setSyncEnabled: vi.fn(),
      setRoomWarpBridge: vi.fn(), setRoomSyncBridge: vi.fn(), setRoomGridBridge: vi.fn(),
      getGridMarkerTimeSec: () => 0, nativeTempo: 120, launchGridBars: 1,
      setNativeTempo: vi.fn(() => true), setGridMarkerTimeSec: vi.fn(() => true),
      setLaunchGridBars: vi.fn(() => true),
    };
    registry.addVoice({ id: 'booting-voice', parameterManager: pm, deck, themeRoot: null });
    new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'], roomId: 'r1', voiceOrder: ['booting-voice'],
      clientId: 'client-late', displayName: 'Late', registry: registry as unknown as RoomClientOptions['registry'], store: new RoomStore(),
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({
      type: 'room:joined', roomId: 'r1', phase: 'playing', role: 'spectator',
      peers: [], grants: { 0: { [PEER_ID]: {} } },
      playerStates: {
        0: {
          playback: { isPlaying: false },
          parameters: { activeDimensionId: 'main', dims: { main: {} }, premix: 0.3, inputGain: 0.3 },
        },
      },
      chatBacklog: [],
    });
    // Nothing to apply it to yet — and nothing invented to apply it to either.
    expect(pm.getNormalizedValue('premix-deck-i')).toBe(null);

    // Hydration, with no engine ever assigned.
    pm.addParameter('premix-deck-i', 0, -60, 6, true, 'linear', (v) => v, (v) => v);
    pm.addParameter('input-gain-deck-i', 0, -60, 6, true, 'linear', (v) => v, (v) => v);

    expect(pm.getNormalizedValue('premix-deck-i')).toBeCloseTo(0.3, 6);
    expect(pm.getNormalizedValue('input-gain-deck-i')).toBeCloseTo(0.3, 6);
  });

  it('applies premix from a remote player:state snapshot', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager;
    adapter.deliver({
      type: 'player:state',
      roomId: 'r1',
      voiceId: '1',
      state: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'main', dims: { main: {} }, premix: 0.15 } },
      from: { clientId: PEER_ID },
      seq: 1,
    });
    expect(pm.getNormalizedValue('premix-deck-i')).toBe(0.15);
  });
});

describe('RoomClient — dimension switches (multidimensional voices)', () => {
  function makeMultidimCtx(id: string) {
    const pm = new ParameterManager();
    ['x', 'y', 'z'].forEach((axis) => {
      pm.addMultidimensionalParameter(axis, ['EW::I', 'EW::II'], 0, -180, 180);
    });
    return { id, parameterManager: pm, deck: { setSyncEnabled: vi.fn() }, themeRoot: null };
  }

  it('protects a BUNDLED edit from a mid-gesture repair, like a plain one', () => {
    // A bundle carries its addresses in `messages` and has no top-level `address`. Reading only the
    // top-level one left every bundled edit — a dimension switch and its axis values — unprotected,
    // so a repair landing during that debounce would roll the switch back and republish the rollback.
    vi.useFakeTimers();
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const store = new RoomStore();
    registry.addVoice(makeMultidimCtx('voice-a'));
    new RoomClient({ adapter: adapter as unknown as RoomClientOptions['adapter'], roomId: 'r1', voiceOrder: ['voice-a'], clientId: MY_ID, displayName: 'Me', registry: registry as unknown as RoomClientOptions['registry'], store });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'creator', peers: [], grants: {} });
    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} } } });

    const pm = registry.get('voice-a')!.parameterManager;
    pm.setActiveDimension('EW::II');
    expect(adapter.ofType('player:param').some((m) => m.bundle === true)).toBe(true);

    adapter.deliver({
      type: 'player:states',
      roomId: 'r1',
      playerStates: {
        0: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'EW::I', dims: { 'EW::I': { x: 0.75 } } } },
      },
    });
    // The snapshot would switch back to EW::I and put x at 0.75, and `getNormalizedValue` reads
    // whichever dimension is active — so the value is the tell.
    expect(pm.getNormalizedValue('x')).not.toBe(0.75); // held, not rolled back under the gesture
    vi.advanceTimersByTime(5000);
    expect(pm.getNormalizedValue('x')).toBe(0.75); // ...and the repair lands once it settles
    vi.useRealTimers();
  });

  it('publishes ONE bundle per local dimension switch (dimension + its axis values)', () => {
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const store = new RoomStore();
    registry.addVoice(makeMultidimCtx('voice-a'));
    new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'],
      roomId: 'r1',
      voiceOrder: ['voice-a'],
      clientId: MY_ID,
      displayName: 'Me',
      registry: registry as unknown as RoomClientOptions['registry'],
      store,
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'creator', peers: [], grants: {} });
    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} } } });

    registry.get('voice-a')!.parameterManager.setActiveDimension('EW::II');
    const bundles = adapter.ofType('player:param').filter((m) => m.bundle === true);
    expect(bundles).toHaveLength(1); // three axis subscribers hear the switch — one bundle goes out
    expect(bundles[0].messages[0]).toMatchObject({ address: '/voice/0/dimension', args: ['EW::II'] });
    const addresses = bundles[0].messages.map((m: Frame) => m.address);
    expect(addresses).toContain('/voice/0/param/x/EW::II');
    expect(addresses).toContain('/voice/0/param/y/EW::II');
    expect(addresses).toContain('/voice/0/param/z/EW::II');
  });

  it('applies a remote dimension bundle to the addressed voice', () => {
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const store = new RoomStore();
    registry.addVoice(makeMultidimCtx('voice-a'));
    new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'],
      roomId: 'r1',
      voiceOrder: ['voice-a'],
      clientId: MY_ID,
      displayName: 'Me',
      registry: registry as unknown as RoomClientOptions['registry'],
      store,
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'player', peers: [], grants: {} });
    adapter.deliver({ type: 'room:started', grants: { 0: { [PEER_ID]: {} } } });

    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      bundle: true,
      messages: [
        { address: '/voice/0/dimension', args: ['EW::II'] },
        { address: '/voice/0/param/x/EW::II', args: [0.25] },
      ],
      from: { clientId: PEER_ID },
      seq: 1,
    });
    const pm = registry.get('voice-a')!.parameterManager;
    expect((pm.getParameter('x') as { activeDimensionId?: string }).activeDimensionId).toBe('EW::II');
    expect(pm.getNormalizedValue('x', 'EW::II')).toBe(0.25);
  });

  it('publishes a local switch BACK to a dimension a remote apply moved us off', () => {
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const store = new RoomStore();
    registry.addVoice(makeMultidimCtx('voice-a'));
    new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'], roomId: 'r1', voiceOrder: ['voice-a'], clientId: MY_ID, displayName: 'Me', registry: registry as unknown as RoomClientOptions['registry'], store,
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'creator', peers: [], grants: {} });
    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} } } });

    const pm = registry.get('voice-a')!.parameterManager;
    pm.setActiveDimension('EW::II');
    const bundles = () => adapter.ofType('player:param').filter((m) => m.bundle === true);
    expect(bundles()).toHaveLength(1);

    // A reconnect's room:joined snapshot moves this deck (our OWN) back to EW::I under the remote
    // latch, so nothing publishes — but the room now holds EW::I for us.
    adapter.deliver({
      type: 'room:joined', roomId: 'r1', phase: 'playing', role: 'creator', peers: [], grants: { 0: { [MY_ID]: {} } },
      playerStates: { 0: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'EW::I', dims: {} } } },
    });
    expect((pm.getParameter('x') as { activeDimensionId?: string }).activeDimensionId).toBe('EW::I');
    expect(bundles()).toHaveLength(1); // the apply itself is echo-suppressed

    // Switching BACK to EW::II must reach the room — deduping it here would leave every peer
    // rendering EW::I while this player plays EW::II, with no recovery.
    pm.setActiveDimension('EW::II');
    expect(bundles()).toHaveLength(2);
    expect(bundles()[1].messages[0]).toMatchObject({ address: '/voice/0/dimension', args: ['EW::II'] });
  });
});

describe('RoomClient — transport bridge seam', () => {
  it('wires the engine bridge with ownership + publish, and applies remote transport events', async () => {
    const { adapter, registry } = boot();
    const engineA = makeEngine();
    const engineB = makeEngine();
    registry.assignEngine('voice-a', engineA);
    registry.assignEngine('voice-b', engineB);

    // Ownership gate reflects the slot map.
    expect(engineA.bridge!.canControl()).toBe(true);
    expect(engineB.bridge!.canControl()).toBe(false);

    // Local publish path (driven by the adapter when a play/stop is pressed).
    engineA.bridge!.publishStart(16);
    engineA.bridge!.publishStop(17);
    const transports = adapter.sent.filter((m) => String(m.address ?? '').includes('/transport/'));
    expect(transports[0]).toMatchObject({ address: '/voice/0/transport/start', args: [16] });
    expect(transports[1]).toMatchObject({ address: '/voice/0/transport/stop', args: [17] });

    // Remote apply path: a peer's start/stop reaches the addressed engine, sender-stamped.
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/1/transport/start',
      args: [24],
      from: { clientId: PEER_ID },
      seq: 1,
    });
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/1/transport/stop',
      args: [28],
      from: { clientId: PEER_ID },
      seq: 2,
    });
    // Remote transport applies are serialized per voice (relay order preserved) — let the chain run.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(engineB.play).toHaveBeenCalledWith({ roomRemote: true, atSharedBeat: 24 });
    expect(engineB.stop).toHaveBeenCalledWith({ roomRemote: true, atSharedBeat: 28 });
    // Order matters: the start ran before the stop.
    expect(engineB.play.mock.invocationCallOrder[0]).toBeLessThan(engineB.stop.mock.invocationCallOrder[0]);
  });

  it('serializes a remote start behind a still-running remote stop (latest event wins)', async () => {
    const { adapter, registry } = boot();
    const order: string[] = [];
    let releaseStop: (() => void) | undefined;
    const engineB = {
      setRoomTransportBridge: vi.fn(),
      stop: vi.fn(() => new Promise<void>((resolve) => {
        order.push('stop:begin');
        releaseStop = () => {
          order.push('stop:end');
          resolve();
        };
      })),
      play: vi.fn(async () => {
        order.push('play');
      }),
      playback: { isPlaying: () => true },
      isPlaying() { return this.playback.isPlaying(); },
    };
    registry.assignEngine('voice-b', engineB);
    const evt = (kind: string, seq: number) => ({
      type: 'player:param',
      roomId: 'r1',
      address: `/voice/1/transport/${kind}`,
      args: [null],
      from: { clientId: PEER_ID },
      seq,
    });
    adapter.deliver(evt('stop', 1));
    adapter.deliver(evt('start', 2)); // arrives while the stop is still awaiting
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(['stop:begin']); // the start is queued, not racing
    releaseStop!();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(['stop:begin', 'stop:end', 'play']);
  });
});

describe('RoomClient — seek routing (the shared phase anchor)', () => {
  it('publishes the ANCHOR a holder seek establishes, and applies a peer\'s on the same queue', async () => {
    const { adapter, registry } = boot();
    const engineA = makeEngine();
    const engineB = makeEngine();
    registry.assignEngine('voice-a', engineA);
    registry.assignEngine('voice-b', engineB);

    // A seek is owner-gated exactly like transport — it rides the same bridge.
    expect(typeof engineA.bridge!.publishSeek).toBe('function');
    expect(engineB.bridge!.canControl()).toBe(false);

    // Local publish path: the wire carries [anchorBeat, rawSourceMs] — the anchor IS the command.
    engineA.bridge!.publishSeek(32, 12_500);
    const seeks = adapter.sent.filter((m) => String(m.address ?? '').includes('/seek'));
    expect(seeks[0]).toMatchObject({ address: '/voice/0/seek', args: [32, 12_500] });

    // Remote apply path: the addressed engine gets the anchor + its beat, never a bare position.
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/seek', args: [48, 3000],
      from: { clientId: PEER_ID }, seq: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(engineB.seekToMilliseconds).toHaveBeenCalledWith(3000, { roomRemote: true, atSharedBeat: 48 });
    // A remote apply never echoes a fresh seek back out onto the wire.
    expect(adapter.sent.filter((m) => String(m.address ?? '').includes('/seek'))).toHaveLength(1);
  });

  it('serializes a remote seek behind a still-running remote start (relay order is applied order)', async () => {
    const { adapter, registry } = boot();
    const order: string[] = [];
    let releaseStart: (() => void) | undefined;
    const engineB = {
      setRoomTransportBridge: vi.fn(),
      play: vi.fn(() => new Promise<void>((resolve) => {
        order.push('play:begin');
        releaseStart = () => { order.push('play:end'); resolve(); };
      })),
      seekToMilliseconds: vi.fn(async () => { order.push('seek'); }),
      playback: { isPlaying: () => false },
      isPlaying() { return this.playback.isPlaying(); },
    };
    registry.assignEngine('voice-b', engineB);
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/transport/start', args: [16],
      from: { clientId: PEER_ID }, seq: 1,
    });
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/seek', args: [24, 9000],
      from: { clientId: PEER_ID }, seq: 2,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(['play:begin']); // the seek is queued, not racing the start
    releaseStart!();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(['play:begin', 'play:end', 'seek']);
  });

  it('treats a null BEAT as "now" but drops a seek with no position', async () => {
    const { adapter, registry } = boot();
    const engineB = makeEngine();
    registry.assignEngine('voice-b', engineB);
    // Null beat = the sender had no shared pulse to wait on (SYNC off). The seek still applies.
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/seek', args: [null, 3000],
      from: { clientId: PEER_ID }, seq: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(engineB.seekToMilliseconds).toHaveBeenCalledWith(3000, { roomRemote: true, atSharedBeat: null });

    // A missing POSITION is not a seek at all — `Number(null)` is 0, which would jump to the start.
    engineB.seekToMilliseconds.mockClear();
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/seek', args: [24, null],
      from: { clientId: PEER_ID }, seq: 2,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(engineB.seekToMilliseconds).not.toHaveBeenCalled();
  });

  it('carries the anchor in the snapshot and applies it BEFORE the playback restore', async () => {
    const { adapter, registry } = boot();
    const engineA = makeEngine();
    registry.assignEngine('voice-a', engineA);
    registry.get('voice-a')!.deck.seekAnchor = { beat: 64, sourceMs: 7000 };

    adapter.sent.length = 0; // drop the opening snapshot Start publishes
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    expect(adapter.ofType('player:state')[0].state.seekAnchor).toEqual({ beat: 64, sourceMs: 7000 });

    // Apply side (late join): the anchor lands on the deck, and it lands BEFORE the start is queued
    // — a start that came first would align through the grid marker instead of the room's phase.
    const engineB = makeEngine();
    registry.assignEngine('voice-b', engineB);
    const deckB = registry.get('voice-b')!.deck;
    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1',
      state: {
        playback: { isPlaying: true },
        parameters: { activeDimensionId: 'main', dims: {} },
        seekAnchor: { beat: 12, sourceMs: 4500 },
      },
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(deckB.setSeekAnchor).toHaveBeenCalledWith(12, 4500);
    await new Promise((resolve) => setTimeout(resolve, 0)); // the start is queued, let it run
    expect(deckB.setSeekAnchor.mock.invocationCallOrder[0])
      .toBeLessThan(engineB.play.mock.invocationCallOrder[0]);
  });

  it('converges a late joiner that is ALREADY playing (start/stop have nothing to do there)', async () => {
    const { adapter, registry } = boot();
    const engineB = makeEngine();
    engineB.playback = { isPlaying: () => true };
    registry.assignEngine('voice-b', engineB);

    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1',
      state: {
        playback: { isPlaying: true },
        parameters: { activeDimensionId: 'main', dims: {} },
        seekAnchor: { beat: 12, sourceMs: 4500 },
      },
      from: { clientId: PEER_ID }, seq: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(engineB.play).not.toHaveBeenCalled();
    expect(engineB.stop).not.toHaveBeenCalled();
    // Applying room state, not correcting drift — a debug kill switch must not strand this client.
    expect(engineB.realignToSharedPhase).toHaveBeenCalledWith({ correction: false });
  });

  it('a snapshot with no anchor CLEARS a stale one', () => {
    // An omitted key cannot tell a receiver to drop an anchor it still holds from an earlier
    // session, so the field is always present and null means "ride the grid marker".
    const { adapter, registry } = boot();
    const engineB = makeEngine();
    registry.assignEngine('voice-b', engineB);
    const deckB = registry.get('voice-b')!.deck;
    deckB.seekAnchor = { beat: 99, sourceMs: 1000 }; // left over from a previous room

    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1',
      state: {
        playback: { isPlaying: false },
        parameters: { activeDimensionId: 'main', dims: {} },
        seekAnchor: null,
      },
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(deckB.clearSeekAnchor).toHaveBeenCalled();
  });

  it('hands the user\'s own launch grid back when the room lets the voice go', () => {
    const { registry, client } = boot();
    const deckA = registry.get('voice-a')!.deck;
    expect(deckA.launchGridBars).toBe(1); // room overrode 'none' at Start
    client.dispose();
    expect(deckA.launchGridBars).toBe(0); // the override was the room's, not the user's
  });

  it('republishes owned state on handover — the relay still holds the LEAVER\'s snapshot', () => {
    const { adapter, registry } = boot();
    registry.assignEngine('voice-a', makeEngine());
    const before = adapter.ofType('player:state').length;
    // The relay redistributed a leaver's voices; deck 1 is now ours.
    adapter.deliver({ type: 'room:handover', grants: { 0: { [MY_ID]: {} }, 1: { [MY_ID]: {} } } });
    expect(adapter.ofType('player:state').length).toBeGreaterThan(before);
  });
});

describe('RoomClient — loop bridge seam', () => {
  it('wires the loop bridge with ownership + publish, and applies remote loop events', () => {
    const { adapter, registry } = boot();
    const engineA = makeEngine();
    const engineB = makeEngine();
    registry.assignEngine('voice-a', engineA);
    registry.assignEngine('voice-b', engineB);

    // Ownership gate reflects the slot map (voice-a is MY_ID's, voice-b is the peer's).
    expect(engineA.loopBridge!.canControl()).toBe(true);
    expect(engineB.loopBridge!.canControl()).toBe(false);

    // Local publish path (driven by the adapter when the owner edits the loop).
    engineA.loopBridge!.publishRange(1000, 2000, true);
    engineA.loopBridge!.publishEnable(false);
    engineA.loopBridge!.publishClear();
    const loops = adapter.sent.filter((m) => String(m.address ?? '').includes('/loop/'));
    expect(loops[0]).toMatchObject({ address: '/voice/0/loop/range', args: [1000, 2000, 1] });
    expect(loops[1]).toMatchObject({ address: '/voice/0/loop/enable', args: [0] });
    expect(loops[2]).toMatchObject({ address: '/voice/0/loop/range', args: [null] });

    // Remote apply path: a peer's loop reaches the addressed engine, without republishing.
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/loop/range', args: [500, 1500, 1],
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(engineB.setLoopRange).toHaveBeenCalledWith(500, 1500, { active: true, roomRemote: true });

    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/loop/enable', args: [0],
      from: { clientId: PEER_ID }, seq: 2,
    });
    expect(engineB.setLoopEnabled).toHaveBeenCalledWith(false, { roomRemote: true });

    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/loop/range', args: [null],
      from: { clientId: PEER_ID }, seq: 3,
    });
    expect(engineB.clearLoop).toHaveBeenCalledWith({ roomRemote: true });

    // A remote loop apply never echoes a fresh loop event back out onto the wire.
    expect(adapter.sent.filter((m) => String(m.address ?? '').includes('/loop/'))).toHaveLength(3);
  });
});

describe('RoomClient — sync bridge seam', () => {
  it('wires the deck sync bridge with ownership + publish, and applies remote sync events', () => {
    const { adapter, registry, client } = boot();
    const deckA = registry.get('voice-a')!.deck;
    const deckB = registry.get('voice-b')!.deck;

    // Ownership gate reflects the slot map, exactly as warp does.
    expect(deckA.syncBridge!.canControl()).toBe(true);
    expect(deckB.syncBridge!.canControl()).toBe(false);

    // Local publish path (driven by the deck when the owner steps off / back onto the pulse).
    deckA.syncBridge!.publish(false);
    deckA.syncBridge!.publish(true);
    const syncs = adapter.sent.filter((m) => String(m.address ?? '').endsWith('/sync'));
    expect(syncs[0]).toMatchObject({ address: '/voice/0/sync', args: [0] });
    expect(syncs[1]).toMatchObject({ address: '/voice/0/sync', args: [1] });

    // Remote apply path: a peer stepping their voice off the pulse reaches the addressed deck as a
    // remote apply — so every client renders that voice the same way — and never echoes back.
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/sync', args: [0],
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(deckB.setSyncEnabled).toHaveBeenCalledWith(false, { roomRemote: true });
    expect(adapter.sent.filter((m) => String(m.address ?? '').endsWith('/sync'))).toHaveLength(2);
    client.dispose();
  });
});

describe('RoomClient — warp bridge seam', () => {
  it('wires the deck warp bridge with ownership + publish, and applies remote warp events', () => {
    const { adapter, registry, client } = boot();
    const deckA = registry.get('voice-a')!.deck;
    const deckB = registry.get('voice-b')!.deck;

    // Ownership gate reflects the slot map (voice-a is MY_ID's, voice-b is the peer's).
    expect(deckA.warpBridge!.canControl()).toBe(true);
    expect(deckB.warpBridge!.canControl()).toBe(false);

    // Local publish path (driven by the deck when the owner toggles warp).
    deckA.warpBridge!.publish(false);
    deckA.warpBridge!.publish(true);
    const warps = adapter.sent.filter((m) => String(m.address ?? '').endsWith('/warp'));
    expect(warps[0]).toMatchObject({ address: '/voice/0/warp', args: [0] });
    expect(warps[1]).toMatchObject({ address: '/voice/0/warp', args: [1] });

    // Remote apply path: a peer's toggle reaches the addressed deck as a remote apply, no republish.
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/warp', args: [0],
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(deckB.setWarp).toHaveBeenCalledWith(false, { roomRemote: true });
    expect(adapter.sent.filter((m) => String(m.address ?? '').endsWith('/warp'))).toHaveLength(2);

    client.dispose();
    expect(deckA.setRoomWarpBridge).toHaveBeenLastCalledWith(null); // teardown clears the gate
  });

  it('carries warp in the player:state snapshot and applies it from a remote snapshot', () => {
    const { adapter, registry, client } = boot();
    // Snapshot publish side: our own deck's warp state rides the state answer.
    registry.get('voice-a')!.deck.warp = false;
    adapter.sent.length = 0; // drop the opening snapshot Start publishes — assert on the ANSWER
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    const state = adapter.ofType('player:state')[0];
    expect(state.state.warp).toBe(false);

    // Snapshot apply side (late join): a peer's snapshot materializes warp on the addressed deck.
    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1',
      state: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'main', dims: { main: {} } }, warp: false },
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(registry.get('voice-b')!.deck.setWarp).toHaveBeenCalledWith(false, { roomRemote: true });
    client.dispose();
  });
});

describe('RoomClient — the LFO bank', () => {
  it('routes the on/off as a parameter: published from my deck, refused on the peer\'s', () => {
    const { adapter, registry, client } = boot();
    const pmA = registry.get('voice-a')!.parameterManager;
    const pmB = registry.get('voice-b')!.parameterManager;
    adapter.sent.length = 0;

    pmA.setNormalizedValue('x-lfo-on', 1, { id: 'hexagon' }, 1, { updateIntent: 'commit' });
    expect(adapter.sent.map((m) => [m.address, m.args?.[0]])).toContainEqual(['/voice/0/param/x-lfo-on/main', 1]);

    // The write gate refuses a press on a deck this client does not hold.
    pmB.setNormalizedValue('x-lfo-on', 1, { id: 'hexagon' }, 1, { updateIntent: 'commit' });
    expect(pmB.getRawValue('x-lfo-on')).toBe(0);
    client.dispose();
  });

  it('routes an axis\'s LFO Offset, and carries it in the snapshot (an axis has no LFO input)', () => {
    const { adapter, registry, client } = boot();
    const pmA = registry.get('voice-a')!.parameterManager;
    pmA.setRawValue('y-lfo-offset', 90, { id: 'knob' }, 1, { updateIntent: 'commit' });
    expect(adapter.ofType('player:param').at(-1)!.address).toBe('/voice/0/param/y-lfo-offset/main');
    adapter.sent.length = 0;
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    expect(adapter.ofType('player:state')[0].state.parameters.dims.main['y-lfo-offset']).toBeCloseTo(0.75, 6);
    // No Cosmic LFO state of its own any more: the bank is parameters.
    expect(adapter.ofType('player:state')[0].state.cosmic).toBeUndefined();
    client.dispose();
  });

  it('ignores an older peer\'s Cosmic LFO address', () => {
    const { adapter, registry, client } = boot();
    const pmB = registry.get('voice-b')!.parameterManager;
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/cosmic/x/enable', args: [1],
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(pmB.getRawValue('x-lfo-on')).toBe(0);
    client.dispose();
  });

  it('never sends the bank\'s axis values: every peer computes them', () => {
    const { adapter, registry, client } = boot();
    const pm = registry.get('voice-a')!.parameterManager;
    adapter.sent.length = 0;

    // Exactly how the bank writes an axis: through the input router, a clock stream.
    mintClock(pm, 'LfoBank:x');
    pm.setRawValue('x', 42, 'LfoBank:x', 1, { updateIntent: 'commit' });

    expect(pm.getRawValue('x')).toBeCloseTo(42, 6);
    expect(adapter.ofType('player:param')).toHaveLength(0);
    client.dispose();
  });

  it('lets every peer\'s bank write a deck it does not hold, or one nobody holds', () => {
    const { adapter, registry, client } = boot();
    // Deck 1 is the peer's: our hand is refused there, our LFO is not.
    const pm = registry.get('voice-b')!.parameterManager;
    mintClock(pm, 'LfoBank:x');
    pm.setRawValue('x', 42, 'LfoBank:x', 1, { updateIntent: 'commit' });
    expect(pm.getRawValue('x')).toBeCloseTo(42, 6);

    // Nobody holds it: every peer still runs the same LFO on it.
    adapter.deliver({ type: 'room:handover', roomId: 'r1', grants: { 0: { [MY_ID]: {} } } });
    pm.setRawValue('x', -42, 'LfoBank:x', 1, { updateIntent: 'commit' });
    expect(pm.getRawValue('x')).toBeCloseTo(-42, 6);
    client.dispose();
  });
});

describe('RoomClient — device-sensor toggle seam', () => {
  const sensorOf = (adapter: FakeAdapter) => adapter.sent.filter((m) => String(m.address ?? '').includes('sensor'));
  const later = () => new Promise((resolve) => { setTimeout(resolve, 60); });

  beforeEach(() => resetSensorBridge());

  it('publishes a press as the deck\'s parameter, and gates a deck this client may not drive', () => {
    const { adapter, registry, client } = boot();
    adapter.sent.length = 0;

    // The seam addresses a deck explicitly. It is NOT read off whichever voice happens to be
    // focused: one sensor controller follows the focus, but every deck has its own switch.
    expect(pressSensor('voice-a', 'x', true)).toBe(true);
    expect(sensorOf(adapter).map((m) => [m.address, m.args])).toEqual([
      ['/voice/0/param/x-sensor-enable/main', [1]],
    ]);

    // The peer's deck: refused at the write gate, like any routed control.
    expect(pressSensor('voice-b', 'x', true)).toBe(false);
    expect(registry.get('voice-b')!.parameterManager.getRawValue('x-sensor-enable')).toBe(0);
    expect(sensorOf(adapter)).toHaveLength(1);
    client.dispose();
  });

  it('applies a peer\'s press to the addressed deck, whichever deck this client is looking at', () => {
    const { adapter, registry, client } = boot();
    registry.activeId = 'voice-a'; // deliberately NOT the deck the press names
    const before = sensorOf(adapter).length;

    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/param/x-sensor-enable/main', args: [1],
      from: { clientId: PEER_ID }, seq: 1,
    });

    // The first build gated this on the focused voice, so in a real room it synced nothing.
    expect(isSensorEnabled('voice-b', 'x')).toBe(true);
    expect(voiceSensorSnapshot('voice-b')).toEqual({ x: { by: PEER_ID } }); // their face on it
    expect(sensorOf(adapter)).toHaveLength(before); // and never echoed back
    client.dispose();
  });

  it('reads an OLDER peer\'s sensor address, and never writes it', () => {
    const { adapter, client } = boot();

    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/sensor/x/enable', args: [1],
      from: { clientId: PEER_ID }, seq: 1,
    });

    expect(isSensorEnabled('voice-b', 'x')).toBe(true);
    expect(voiceSensorSnapshot('voice-b')).toEqual({ x: { by: PEER_ID } });
    expect(adapter.sent.filter((m) => String(m.address ?? '').includes('/sensor/'))).toEqual([]);
    client.dispose();
  });

  it('lands a press for a deck whose voice is still booting, from the snapshot staged for it', () => {
    const { adapter, registry, client } = boot();
    // Mapped, but not registered — a deck mid-load, which is exactly when a peer's press arrives.
    client.setVoiceOrder(['voice-a', 'voice-b', 'voice-c']);

    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/2/param/x-sensor-enable/main', args: [1],
      from: { clientId: PEER_ID }, seq: 1,
    });
    // The press itself has no switch to land on yet. The presser's routed edit also refreshes its
    // stored snapshot, and a snapshot for a deck that has not attached is staged for it.
    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '2',
      state: {
        playback: { isPlaying: false },
        parameters: { activeDimensionId: 'main', dims: { main: { 'x-sensor-enable': 1 } } },
        sensors: { x: { by: PEER_ID } },
      },
      from: { clientId: PEER_ID }, seq: 2,
    });

    registry.addVoice(makeVoiceCtx('voice-c'));

    expect(isSensorEnabled('voice-c', 'x')).toBe(true);
    expect(voiceSensorSnapshot('voice-c')).toEqual({ x: { by: PEER_ID } });
    client.dispose();
  });

  it('re-syncs this client\'s device when the focus moves', async () => {
    const { adapter, registry, client, sensorController } = boot();
    pressSensor('voice-a', 'x', true); // driving deck A with this device
    await later(); // a peer's write in the same instant as a press loses to it

    // A co-holder switches it off while this client is looking elsewhere — from there it cannot
    // reach the controller, whose own stored state still says on.
    registry.setActive('voice-b');
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/0/param/x-sensor-enable/main', args: [0],
      from: { clientId: PEER_ID }, seq: 1,
    });
    sensorController.instance.setAxisActive.mockClear();

    registry.setActive('voice-a');

    // Coming back, the controller restores the axis from its own store and starts the phone — under
    // a toggle that reads off for everybody, this client included. The room's switch decides.
    expect(sensorController.instance.setAxisActive).toHaveBeenCalledWith('x', false);
    client.dispose();
  });

  it('survives a crafted axis', () => {
    const { adapter, client } = boot();

    expect(() => adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/sensor/__proto__/enable', args: [1],
      from: { clientId: PEER_ID }, seq: 1,
    })).not.toThrow();
    expect(() => adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/param/__proto__-sensor-enable/main', args: [1],
      from: { clientId: PEER_ID }, seq: 2,
    })).not.toThrow();
    expect(voiceSensorSnapshot('voice-b')).toBeNull();
    client.dispose();
  });

  it('carries every held deck\'s switches in the snapshot, not just the focused one', () => {
    const { adapter, registry, client } = boot();
    registry.activeId = 'voice-a';
    pressSensor('voice-a', 'y', true);
    adapter.sent.length = 0; // drop the opening snapshot Start publishes — assert on the ANSWER
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });

    const forVoiceA = adapter.ofType('player:state').find((m) => m.voiceId === '0');
    // The on/off rides the parameters like every routed switch; the sensors say whose phone it is.
    expect(forVoiceA!.state.parameters.dims.main['y-sensor-enable']).toBe(1);
    expect(forVoiceA!.state.sensors).toEqual({ y: { by: MY_ID } });
    client.dispose();
  });

  it('materializes a deck\'s switches from a peer snapshot', () => {
    const { adapter, client } = boot();

    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1',
      state: {
        playback: { isPlaying: false },
        parameters: { activeDimensionId: 'main', dims: { main: { 'x-sensor-enable': 1, 'y-sensor-enable': 0 } } },
        sensors: { x: { by: PEER_ID } },
      },
      from: { clientId: PEER_ID }, seq: 1,
    });

    expect(isSensorEnabled('voice-b', 'x')).toBe(true);
    expect(isSensorEnabled('voice-b', 'y')).toBe(false);
    expect(voiceSensorSnapshot('voice-b')).toEqual({ x: { by: PEER_ID } });
    client.dispose();
  });

  it('never takes them from an OLDER peer\'s snapshot, which cannot see a newer build\'s press', () => {
    const { adapter, client } = boot();

    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1',
      state: {
        playback: { isPlaying: false },
        parameters: { activeDimensionId: 'main', dims: { main: {} } },
        sensors: { x: { on: true, by: PEER_ID }, y: { on: false, by: null } },
      },
      from: { clientId: PEER_ID }, seq: 1,
    });

    expect(isSensorEnabled('voice-b', 'x')).toBe(false);
    client.dispose();
  });

  it('keeps the switches when the room ends — the deck is still playing, and now it is this client\'s', () => {
    const { registry, client } = boot();
    pressSensor('voice-a', 'x', true);

    client.dispose();

    expect(isRoomActive()).toBe(false);
    expect(registry.get('voice-a')!.parameterManager.getRawValue('x-sensor-enable')).toBe(1);
  });
});

describe('RoomClient — per-deck panel mirror', () => {
  beforeEach(() => resetPanelBridge());

  it('publishes an owned-voice panel switch, applies a remote one, and gates a non-owned publish', () => {
    const { adapter, client } = boot(); // MY_ID owns voice-a (wire 0); PEER_ID owns voice-b (wire 1)
    const activateB = vi.fn();
    registerVoicePanelSurface('voice-a', { activate: vi.fn(), panelId: 'jamming' });
    registerVoicePanelSurface('voice-b', { activate: activateB, panelId: 'jamming' });

    // A local switch on the owned deck publishes the mirror.
    notifyLocalPanel('voice-a', 'playback');
    const panels = adapter.sent.filter((m) => String(m.address ?? '') === '/voice/0/panel');
    expect(panels).toHaveLength(1);
    expect(panels[0]).toMatchObject({ address: '/voice/0/panel', args: ['playback'] });

    // A local switch on a deck this client does NOT own publishes nothing (owner-gated).
    notifyLocalPanel('voice-b', 'sensors');
    expect(adapter.sent.filter((m) => String(m.address ?? '') === '/voice/1/panel')).toHaveLength(0);

    // A remote panel switch is mirrored on that deck for this client (applied, not gated).
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/panel', args: ['cosmic-lfo'],
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(activateB).toHaveBeenCalledWith('cosmic-lfo');

    client.dispose();
  });
});

describe('RoomClient — per-deck camera-focus mirror', () => {
  // The camera-focus store is module-global; park every deck back on the default between tests.
  afterEach(() => {
    setCameraFocus('voice-a', 'world');
    setCameraFocus('voice-b', 'world');
  });

  it('publishes an owned-voice focus flip, gates a non-owned one, and applies a remote mirror', () => {
    const { adapter, client } = boot(); // MY_ID owns voice-a (wire 0); PEER_ID owns voice-b (wire 1)

    // A local flip on the owned deck publishes the mirror.
    setCameraFocus('voice-a', 'moon');
    const cams = adapter.sent.filter((m) => String(m.address ?? '').endsWith('/camera'));
    expect(cams).toHaveLength(1);
    expect(cams[0]).toMatchObject({ address: '/voice/0/camera', args: ['moon'] });

    // A flip on a deck this client does NOT hold publishes nothing (owner-gated).
    setCameraFocus('voice-b', 'moon');
    expect(adapter.sent.filter((m) => String(m.address ?? '') === '/voice/1/camera')).toHaveLength(0);
    setCameraFocus('voice-b', 'world');

    // A remote mirror applies to the addressed deck — and never echoes back onto the wire.
    adapter.deliver({
      type: 'player:param', roomId: 'r1', address: '/voice/1/camera', args: ['moon'],
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(getCameraFocus('voice-b')).toBe('moon');
    expect(adapter.sent.filter((m) => String(m.address ?? '').endsWith('/camera'))).toHaveLength(1);

    client.dispose();
  });

  it('does not publish while gathering (the lobby is locked), and stops after dispose', () => {
    const { adapter, client } = boot({ started: false });
    setCameraFocus('voice-a', 'moon');
    expect(adapter.sent.filter((m) => String(m.address ?? '').endsWith('/camera'))).toHaveLength(0);

    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} }, 1: { [PEER_ID]: {} } } });
    client.dispose();
    setCameraFocus('voice-a', 'world');
    expect(adapter.sent.filter((m) => String(m.address ?? '').endsWith('/camera'))).toHaveLength(0);
  });

  it('carries camera focus in the player:state snapshot and applies it from a remote snapshot', () => {
    const { adapter, client } = boot();

    // Snapshot publish side: our own deck's focus rides the state answer.
    setCameraFocus('voice-a', 'moon');
    adapter.sent.length = 0; // drop the opening snapshot Start publishes — assert on the ANSWER
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    const state = adapter.ofType('player:state')[0];
    expect(state.state.camera).toBe('moon');

    // Snapshot apply side (late join): a peer's snapshot materializes the focus on the addressed deck.
    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1',
      state: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'main', dims: { main: {} } }, camera: 'moon' },
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(getCameraFocus('voice-b')).toBe('moon');
    client.dispose();
  });
});

describe('RoomClient — dimension gate + teardown', () => {
  it('gates interactive dimension switches by ownership through the mode controller seam', () => {
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const store = new RoomStore();
    const gates: Record<string, () => boolean> = {};
    const ctxOf = (id: string) => ({
      ...makeVoiceCtx(id),
      worldMode: { setDimensionGate: (fn: () => boolean) => { gates[id] = fn; } },
    });
    registry.addVoice(ctxOf('voice-a'));
    registry.addVoice(ctxOf('voice-b'));
    new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'],
      roomId: 'r1',
      voiceOrder: ['voice-a', 'voice-b'],
      clientId: MY_ID,
      displayName: 'Me',
      registry: registry as unknown as RoomClientOptions['registry'],
      store,
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'player', peers: [], grants: {} });
    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} }, 1: { [PEER_ID]: {} } } });
    expect(gates['voice-a']()).toBe(true); // own voice: switch away
    expect(gates['voice-b']()).toBe(false); // not this player's voice
  });

  it('a terminal connection loss releases the room (store reset, gates cleared)', () => {
    const { adapter, store, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager;
    adapter.deliver({ type: 'sync:connection-lost' });
    expect(store.isActive).toBe(false);
    pm.setNormalizedValue('x', 0.9, { id: 'knob' }, 1);
    expect(pm.getNormalizedValue('x')).toBe(0.9); // the write gate is gone — realm usable solo
  });

  it('detach unsubscribes exactly the param set attach subscribed — no leftover watchers', () => {
    // Both routed publish paths are subscribed from ONE table, and unsubscribed from the same one.
    // A partial unsubscribe list once left six live subscriptions per voice on a ParameterManager
    // that outlives the room — this pins the set closed from the outside.
    const registry = makeFakeRegistry();
    const ctx = makeVoiceCtx('voice-a');
    const pm = ctx.parameterManager;
    const subscribed: string[] = [];
    const unsubscribed: string[] = [];
    const realSubscribe = pm.subscribe.bind(pm);
    const realUnsubscribe = pm.unsubscribe.bind(pm);
    pm.subscribe = (controller, name) => { subscribed.push(name); return realSubscribe(controller, name); };
    pm.unsubscribe = (controller, name) => { unsubscribed.push(name); return realUnsubscribe(controller, name); };
    registry.addVoice(ctx);
    const adapter = makeFakeAdapter();
    new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'],
      roomId: 'r1',
      voiceOrder: ['voice-a'],
      clientId: MY_ID,
      displayName: 'Me',
      registry: registry as unknown as RoomClientOptions['registry'],
      store: new RoomStore(),
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'player', peers: [], grants: {} });
    // Both publish paths are watched: a dimensional axis and a single-param gain stage.
    expect(subscribed).toContain('x');
    expect(subscribed).toContain('input-gain-deck-i');
    adapter.deliver({ type: 'sync:connection-lost' });
    expect(new Set(unsubscribed)).toEqual(new Set(subscribed));
  });
});

describe('RoomClient — loop in the player:state snapshot', () => {
  it('carries the engine loop in the snapshot ({ startMs, endMs, enabled } | null)', () => {
    const { adapter, registry, client } = boot();
    const engine = makeEngine();
    engine.playback = {
      isPlaying: () => false,
      getLoopRange: () => ({ start: 4000, end: 8000 }),
      isLooping: () => true,
    };
    registry.assignEngine('voice-a', engine);
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    const state = adapter.ofType('player:state').at(-1);
    expect(state!.state.loop).toEqual({ startMs: 4000, endMs: 8000, enabled: true });
    client.dispose();
  });

  it('snapshots `loop: null` when no loop is set (and OMITS the key before the engine exists)', () => {
    const { adapter, registry, client } = boot();
    // No engine yet: the snapshot must not carry a loop verdict it cannot read.
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    expect('loop' in adapter.ofType('player:state').at(-1)!.state).toBe(false);
    // Engine with no loop: explicit null (receivers converge to "no loop").
    registry.assignEngine('voice-a', makeEngine());
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    expect(adapter.ofType('player:state').at(-1)!.state.loop).toBeNull();
    client.dispose();
  });

  it('applies a snapshot loop to the addressed engine (and null clears)', () => {
    const { adapter, registry, client } = boot();
    const engine = makeEngine();
    registry.assignEngine('voice-b', engine);
    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1',
      state: {
        playback: { isPlaying: false },
        parameters: { activeDimensionId: 'main', dims: { main: {} } },
        loop: { startMs: 1500, endMs: 3500, enabled: true },
      },
      from: { clientId: PEER_ID }, seq: 1,
    });
    expect(engine.setLoopRange).toHaveBeenCalledWith(1500, 3500, { active: true, roomRemote: true });

    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1',
      state: {
        playback: { isPlaying: false },
        parameters: { activeDimensionId: 'main', dims: { main: {} } },
        loop: null,
      },
      from: { clientId: PEER_ID }, seq: 2,
    });
    expect(engine.clearLoop).toHaveBeenCalledWith({ roomRemote: true });
    client.dispose();
  });
});

describe('RoomClient — panel mirrors in the player:state snapshot', () => {
  beforeEach(() => resetPanelBridge());

  it('carries the current panel + info-panel in the snapshot', () => {
    const { adapter, client } = boot();
    registerVoicePanelSurface('voice-a', { activate: vi.fn(), setInfoMode: vi.fn(), panelId: 'waveform', infoMode: 'about' });
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    const state = adapter.ofType('player:state').at(-1);
    expect(state!.state.panel).toBe('waveform');
    expect(state!.state.infoPanel).toBe('about');
    client.dispose();
  });

  it('applies snapshot panel state — holding it for a tile whose surface has not mounted yet', () => {
    const { adapter, client } = boot();
    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1',
      state: {
        playback: { isPlaying: false },
        parameters: { activeDimensionId: 'main', dims: { main: {} } },
        panel: 'waveform', infoPanel: 'about',
      },
      from: { clientId: PEER_ID }, seq: 1,
    });
    // The tile mounts AFTER the snapshot applied — the held mirror lands on registration.
    const activate = vi.fn();
    const setInfoMode = vi.fn();
    registerVoicePanelSurface('voice-b', { activate, setInfoMode, panelId: 'jamming', infoMode: null });
    expect(activate).toHaveBeenCalledWith('waveform');
    expect(setInfoMode).toHaveBeenCalledWith('about');
    client.dispose();
  });
});

describe('RoomClient — stored-snapshot freshness (own-state republish)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function bootMultidim() {
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const store = new RoomStore();
    const pm = new ParameterManager();
    ['x', 'y', 'z'].forEach((axis) => {
      pm.addMultidimensionalParameter(axis, ['EW::I', 'EW::II'], 0, -180, 180);
    });
    registry.addVoice({ id: 'voice-a', parameterManager: pm, deck: { setSyncEnabled: vi.fn() }, themeRoot: null });
    const client = new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'], roomId: 'r1', voiceOrder: ['voice-a'], clientId: MY_ID, displayName: 'Me', registry: registry as unknown as RoomClientOptions['registry'], store,
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'creator', peers: [], grants: {} });
    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} } } });
    return { adapter, registry, store, client, pm };
  }

  it('a dimension switch republishes own states with the NEW active dimension (rejoin restores it)', () => {
    const { adapter, pm, client } = bootMultidim();
    adapter.sent.length = 0; // the opening snapshot Start publishes is not a refresh
    pm.setActiveDimension('EW::II');
    expect(adapter.ofType('player:state')).toHaveLength(0); // debounced, not per-event
    vi.advanceTimersByTime(1100);
    const states = adapter.ofType('player:state');
    expect(states).toHaveLength(1);
    expect(states.at(-1)!.state.parameters.activeDimensionId).toBe('EW::II');
    client.dispose();
  });

  it('a burst of param commits refreshes the stored snapshot ONCE, with the final values', () => {
    const { adapter, registry, client } = boot();
    adapter.sent.length = 0; // the opening snapshot Start publishes is not a refresh
    const pm = registry.get('voice-a')!.parameterManager;
    pm.setNormalizedValue('x', 0.2, { id: 'knob' }, 1, { updateIntent: 'commit' });
    vi.advanceTimersByTime(400); // inside the debounce window — the refresh must trail the burst
    pm.setNormalizedValue('x', 0.8, { id: 'knob' }, 1, { updateIntent: 'commit' });
    vi.advanceTimersByTime(1100);
    const states = adapter.ofType('player:state');
    expect(states).toHaveLength(1);
    expect(states.at(-1)!.state.parameters.dims.main.x).toBe(0.8);
    client.dispose();
  });

  it('a transport publish re-snapshots past the quantized boundary (isPlaying lands stored)', () => {
    const { adapter, registry, client } = boot();
    let playing = false;
    const engine = makeEngine();
    engine.playback = { isPlaying: () => playing };
    registry.assignEngine('voice-a', engine);
    engine.bridge!.publishStart(NaN); // no readable shared beat → the fallback window applies
    vi.advanceTimersByTime(1100); // the debounced refresh fires BEFORE the quantized start lands
    expect(adapter.ofType('player:state').at(-1)!.state.playback.isPlaying).toBe(false);
    playing = true; // the quantized start fired on the shared beat
    vi.advanceTimersByTime(3000); // …and the post-boundary refresh stores the playing truth
    expect(adapter.ofType('player:state').at(-1)!.state.playback.isPlaying).toBe(true);
    client.dispose();
  });

  it('a running generator cannot starve the snapshot refresh', () => {
    // The refresh is a TRAILING debounce for hand edits — but a generator never rests, so its
    // stream may only arm an idle timer, never push a pending one back. Re-armed per sample, the
    // refresh would simply never fire while an oscillator ran: the relay's stored snapshot stale
    // for every late joiner, and the deferred repairs the refresh drains held off the deck.
    let t = 0;
    const { adapter, registry, client } = boot({ now: () => t });
    adapter.sent.length = 0; // the opening snapshot Start publishes is not a refresh
    const pm = registry.get('voice-a')!.parameterManager;
    mintGenerator(pm, 'sensors:x');
    for (let i = 1; i <= 5; i += 1) {
      pm.setNormalizedValue('x', i / 10, 'sensors:x', 1);
      t += 400;
      vi.advanceTimersByTime(400); // each sample lands inside the 1s debounce window
    }
    expect(adapter.ofType('player:state').length).toBeGreaterThan(0);
    client.dispose();
  });

  it('a gap-repair snapshot lands on a deck whose generator is running', () => {
    // "Edited recently" exists to keep a resync from dragging a control backwards under a FINGER.
    // A generator is not a finger — its next sample overwrites whatever the repair applies — so
    // its stream must not hold the very repair this client asked for off its own deck.
    const { adapter, registry, client } = boot();
    const pm = registry.get('voice-a')!.parameterManager;
    mintGenerator(pm, 'sensors:x');
    pm.setNormalizedValue('x', 0.5, 'sensors:x', 1); // generator write — not a hand edit
    adapter.deliver({
      type: 'player:states',
      roomId: 'r1',
      playerStates: {
        0: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'main', dims: { main: { x: 0.25 } } } },
      },
    });
    expect(pm.getNormalizedValue('x')).toBe(0.25); // applied, not deferred
    client.dispose();
  });

  it('a gap-repair is DEFERRED on a deck the camera is dragging (a delta, not a generator)', () => {
    // The camera also writes through the input router (a string `sourceController`), but a drag is
    // deltas, not a self-healing absolute sample: a repair landing mid-drag would roll the axis back
    // under the finger and every following delta would accumulate from the stale value. So a camera
    // write must mark the deck hand-edited like any other gesture, and the inverse of the generator
    // case above holds — the repair is held, not applied.
    const { adapter, registry, client } = boot();
    const pm = registry.get('voice-a')!.parameterManager;
    pm.setNormalizedValue('x', 0.5, 'CameraController', 1); // camera write — a hand, not a generator
    const lastParam = adapter.ofType('player:param').at(-1);
    expect(lastParam!.generator).toBeUndefined(); // never marked generator on the wire
    adapter.deliver({
      type: 'player:states',
      roomId: 'r1',
      playerStates: {
        0: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'main', dims: { main: { x: 0.25 } } } },
      },
    });
    expect(pm.getNormalizedValue('x')).toBe(0.5); // deferred, not rolled back under the drag
    client.dispose();
  });

  it('never republishes after dispose (timers cleared)', () => {
    const { adapter, registry, client } = boot();
    adapter.sent.length = 0; // the opening snapshot Start publishes is not a refresh
    registry.get('voice-a')!.parameterManager.setNormalizedValue('x', 0.3, { id: 'knob' }, 1, { updateIntent: 'commit' });
    client.dispose();
    vi.advanceTimersByTime(5000);
    expect(adapter.ofType('player:state')).toHaveLength(0);
  });
});

describe('RoomClient — gap-resync answer (player:states)', () => {
  it('applies the stored snapshots for EVERY deck, including ones this client drives', () => {
    // A deck this client drives used to be skipped, on the grounds that our live state was newer.
    // That only held while a deck had one driver. We ask for these because we MISSED something, and
    // what we missed may be exactly another driver's edit to a deck we drive too — so declining to
    // repair it is declining to repair the very thing that went wrong.
    const { adapter, registry, client } = boot();
    const pmA = registry.get('voice-a')!.parameterManager;
    const pmB = registry.get('voice-b')!.parameterManager;
    adapter.deliver({
      type: 'player:states',
      roomId: 'r1',
      playerStates: {
        0: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'main', dims: { main: { x: 0.11 } } } },
        1: { playback: { isPlaying: false }, parameters: { activeDimensionId: 'main', dims: { main: { x: 0.77 } } } },
      },
    });
    expect(pmA.getNormalizedValue('x')).toBe(0.11);
    expect(pmB.getNormalizedValue('x')).toBe(0.77);
    client.dispose();
  });
});

describe('RoomClient — shared-projection inputs (audiofile BPM, downbeat, launch grid)', () => {
  /** The address one routed grid write went out on, or undefined when nothing was published. */
  const publishedAddresses = (adapter: FakeAdapter) => adapter.ofType('player:param').map((m) => m.address);

  it('installs the grid bridge on every attached voice', () => {
    const { registry } = boot();
    expect(registry.get('voice-a')!.deck.gridBridge).toBeTruthy();
    expect(registry.get('voice-a')!.deck.gridBridge!.canControl()).toBe(true); // slot 0 is ours
    expect(registry.get('voice-b')!.deck.gridBridge!.canControl()).toBe(false); // the peer holds slot 1
  });

  it('Start publishes the opening snapshot, so nobody runs from note one on their own numbers', () => {
    // The projection inputs resolve per USER (a personal track-settings override), so two players can
    // boot the SAME track on different values. Without this the room would begin with each client
    // dividing the shared beat by its own tempo — the constant offset this routing exists to remove —
    // and nothing would correct it until somebody happened to edit one.
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    registry.addVoice(makeVoiceCtx('voice-a'));
    const deck = registry.get('voice-a')!.deck;
    deck.nativeTempo = 96;
    deck.gridMarkerTimeSec = 1.25;
    const client = new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'], roomId: 'r1', voiceOrder: ['voice-a'],
      clientId: MY_ID, displayName: 'Me', registry: registry as unknown as RoomClientOptions['registry'], store: new RoomStore(),
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'creator', peers: [], grants: {} });
    expect(adapter.ofType('player:state')).toHaveLength(0); // nothing is shared before Start

    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} } } });
    const state = adapter.ofType('player:state').at(-1)!.state;
    expect(state).toMatchObject({ nativeTempo: 96, downbeat: 1.25 });
    client.dispose();
  });

  it("a holder's edit publishes each value on its own address", () => {
    const { adapter, registry } = boot();
    const bridge = registry.get('voice-a')!.deck.gridBridge!;
    bridge.publishNativeTempo(96);
    bridge.publishDownbeat(1.25);
    bridge.publishLaunchGrid(2);
    expect(publishedAddresses(adapter)).toEqual(expect.arrayContaining([
      '/voice/0/native-tempo', '/voice/0/downbeat', '/voice/0/launch-grid',
    ]));
    const byAddress = (a: string) => adapter.ofType('player:param').find((m) => m.address === a)!;
    expect(byAddress('/voice/0/native-tempo').args).toEqual([96]);
    expect(byAddress('/voice/0/downbeat').args).toEqual([1.25]);
    expect(byAddress('/voice/0/launch-grid').args).toEqual([2]);
  });

  it('a remote edit applies to the addressed voice — the tempo through the deck, the downbeat through the engine', () => {
    const { adapter, registry } = boot();
    const engine = makeEngine();
    registry.assignEngine('voice-b', engine);
    const deck = registry.get('voice-b')!.deck;

    adapter.deliver({
      type: 'player:param', from: { clientId: PEER_ID }, seq: 1,
      address: '/voice/1/native-tempo', args: [96],
    });
    adapter.deliver({
      type: 'player:param', from: { clientId: PEER_ID }, seq: 2,
      address: '/voice/1/downbeat', args: [1.25],
    });
    adapter.deliver({
      type: 'player:param', from: { clientId: PEER_ID }, seq: 3,
      address: '/voice/1/launch-grid', args: [2],
    });

    expect(deck.setNativeTempo).toHaveBeenCalledWith(96, { roomRemote: true });
    // Through the ENGINE: its setter is the one that forces the re-align a mid-play marker move needs.
    expect(engine.setGridMarkerTimeSec).toHaveBeenCalledWith(1.25, { roomRemote: true });
    expect(deck.setGridMarkerTimeSec).not.toHaveBeenCalled();
    expect(deck.setLaunchGridBars).toHaveBeenCalledWith(2, { roomRemote: true });
  });

  it('a remote apply never echoes back onto the wire', () => {
    const { adapter, registry } = boot();
    registry.assignEngine('voice-a', makeEngine());
    const before = adapter.ofType('player:param').length;
    adapter.deliver({
      type: 'player:param', from: { clientId: PEER_ID }, seq: 1,
      address: '/voice/0/native-tempo', args: [96],
    });
    // `roomRemote` is what keeps the deck from re-publishing what it was just told.
    expect(adapter.ofType('player:param')).toHaveLength(before);
  });

  it('a room never adopts launch grid 0 — "none" has no boundary every client can name', () => {
    const { adapter, registry } = boot();
    const deck = registry.get('voice-b')!.deck;
    deck.setLaunchGridBars.mockClear();
    adapter.deliver({
      type: 'player:param', from: { clientId: PEER_ID }, seq: 1,
      address: '/voice/1/launch-grid', args: [0],
    });
    expect(deck.setLaunchGridBars).not.toHaveBeenCalled();
  });

  it('carries all three in the player:state snapshot', () => {
    const { adapter, registry } = boot();
    registry.assignEngine('voice-a', makeEngine());
    const deck = registry.get('voice-a')!.deck;
    deck.nativeTempo = 96;
    deck.gridMarkerTimeSec = 1.25;
    deck.launchGridBars = 2;
    adapter.sent.length = 0;
    adapter.deliver({ type: 'player:state-request', clientId: MY_ID });
    const state = adapter.ofType('player:state').at(-1)!.state;
    expect(state).toMatchObject({ nativeTempo: 96, downbeat: 1.25, launchGrid: 2 });
  });

  it('the audiofile-BPM readout is writable by the deck holder and dropped for everyone else', () => {
    const { registry } = boot();
    const a = registry.get('voice-a')!.parameterManager;
    const b = registry.get('voice-b')!.parameterManager;
    const source = { id: 'a-gesture' };
    // The value is routed now, so the holder's readout may move with it. Before routing, this write
    // was dropped while the edit still reached the deck — the number snapped back, the grid had moved.
    expect(a.writeAllowed('sync-track-bpm', source)).toBe(true);
    expect(b.writeAllowed('sync-track-bpm', source)).toBe(false);
  });
});

describe('RoomClient — loop subdivision mirror', () => {
  beforeEach(() => resetPanelBridge());
  afterEach(() => resetPanelBridge());

  it("a holder's pick publishes on loop/size; a non-holder's does not", () => {
    const { adapter } = boot();
    notifyLocalLoopSize('voice-a', 0.25);
    const sent = adapter.ofType('player:param').filter((m) => m.address === '/voice/0/loop/size');
    expect(sent).toHaveLength(1);
    expect(sent[0].args).toEqual([0.25]);

    notifyLocalLoopSize('voice-b', 8); // the peer holds that slot
    expect(adapter.ofType('player:param').some((m) => m.address === '/voice/1/loop/size')).toBe(false);
  });

  it('a remote pick reaches the panel — and is remembered when no panel is mounted', () => {
    const { adapter } = boot();
    adapter.deliver({
      type: 'player:param', from: { clientId: PEER_ID }, seq: 1,
      address: '/voice/1/loop/size', args: [0.5],
    });
    // Nothing was listening, yet the selection is the room's: a panel opened later shows it.
    expect(voiceLoopSize('voice-b')).toBe(0.5);
    const seen: unknown[] = [];
    registerVoiceLoopSizeSurface('voice-b', (beats) => seen.push(beats));
    adapter.deliver({
      type: 'player:param', from: { clientId: PEER_ID }, seq: 2,
      address: '/voice/1/loop/size', args: [null],
    });
    expect(seen).toEqual([null]); // a freeform edit clears the selection on every client
    expect(voiceLoopSize('voice-b')).toBe(null);
  });

  it('a remote pick does not echo back (the bridge records it before driving the UI)', () => {
    const { adapter } = boot();
    // A voice this client DOES hold, so a re-publish would actually pass the owner gate if it happened.
    registerVoiceLoopSizeSurface('voice-a', (beats) => notifyLocalLoopSize('voice-a', beats));
    const before = adapter.ofType('player:param').length;
    adapter.deliver({
      type: 'player:param', from: { clientId: PEER_ID }, seq: 1,
      address: '/voice/0/loop/size', args: [2],
    });
    expect(adapter.ofType('player:param')).toHaveLength(before);
  });
});


describe('RoomClient — the gain rail (both stages + the IN|OUT mirror)', () => {
  beforeEach(() => resetPanelBridge());
  afterEach(() => resetPanelBridge());

  it('routes BOTH gain stages, each on its own single-param path', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-a')!.parameterManager;
    pm.setNormalizedValue('input-gain-deck-i', 0.3, { id: 'rail' }, 1, { updateIntent: 'commit' });
    pm.setNormalizedValue('premix-deck-i', 0.7, { id: 'rail' }, 1, { updateIntent: 'commit' });
    const byAddress = (a: string) => adapter.ofType('player:param').find((m) => m.address === a)!;
    // The input trim used to be unrouted, so the write gate dropped it and the rail's IN side was
    // frozen in a room while its OUT side moved everyone.
    expect(byAddress('/voice/0/param/input-gain-deck-i/main')?.args?.[0]).toBeCloseTo(0.3, 6);
    expect(byAddress('/voice/0/param/premix-deck-i/main')?.args?.[0]).toBeCloseTo(0.7, 6);
  });

  it('the write gate lets the deck holder move either stage and freezes both for everyone else', () => {
    const { registry } = boot();
    const a = registry.get('voice-a')!.parameterManager;
    const b = registry.get('voice-b')!.parameterManager;
    const source = { id: 'rail' };
    for (const param of ['input-gain-deck-i', 'premix-deck-i']) {
      expect(a.writeAllowed(param, source)).toBe(true);
      expect(b.writeAllowed(param, source)).toBe(false);
    }
  });

  it('applies a remote value to either stage without echoing it back', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager;
    const before = adapter.ofType('player:param').length;
    adapter.deliver({
      type: 'player:param', from: { clientId: PEER_ID }, seq: 1,
      address: '/voice/1/param/input-gain-deck-i/main', args: [0.25],
    });
    expect(pm.getNormalizedValue('input-gain-deck-i')).toBeCloseTo(0.25, 6);
    expect(adapter.ofType('player:param')).toHaveLength(before);
  });

  it('carries both stages in the snapshot (premix keeps its historical field name)', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-a')!.parameterManager;
    pm.setNormalizedValue('input-gain-deck-i', 0.2, { id: 'rail' }, 1, { updateIntent: 'commit' });
    pm.setNormalizedValue('premix-deck-i', 0.9, { id: 'rail' }, 1, { updateIntent: 'commit' });
    adapter.sent.length = 0;
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    const params = adapter.ofType('player:state')[0].state.parameters;
    expect(params.inputGain).toBeCloseTo(0.2, 6);
    expect(params.premix).toBeCloseTo(0.9, 6);
  });

  it('restores both stages from a remote snapshot', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager;
    adapter.deliver({
      type: 'player:state', roomId: 'r1', voiceId: '1', from: { clientId: PEER_ID }, seq: 1,
      state: {
        playback: { isPlaying: false },
        parameters: { activeDimensionId: 'main', dims: {}, inputGain: 0.15, premix: 0.65 },
      },
    });
    expect(pm.getNormalizedValue('input-gain-deck-i')).toBeCloseTo(0.15, 6);
    expect(pm.getNormalizedValue('premix-deck-i')).toBeCloseTo(0.65, 6);
  });

  it("mirrors WHICH stage the rail is monitoring — holder publishes, everyone applies", () => {
    const { adapter } = boot();
    expect(notifyLocalGainChannel('voice-a', 'input')).toBe(true); // ours — the rail may flip
    const sent = adapter.ofType('player:param').filter((m) => m.address === '/voice/0/gain-channel');
    expect(sent).toHaveLength(1);
    expect(sent[0].args).toEqual(['input']);

    // The peer holds that slot: the flip is REFUSED back to the rail (which then does not flip) and
    // leaves the remembered shared view untouched — recorded, the peer's next real 'input' mirror
    // would dedup against a stage this client never actually showed.
    expect(notifyLocalGainChannel('voice-b', 'input')).toBe(false);
    expect(adapter.ofType('player:param').some((m) => m.address === '/voice/1/gain-channel')).toBe(false);
    expect(voiceGainChannel('voice-b')).toBe(null);

    const seen: unknown[] = [];
    registerVoiceGainChannelSurface('voice-b', (ch) => seen.push(ch));
    adapter.deliver({
      type: 'player:param', from: { clientId: PEER_ID }, seq: 1,
      address: '/voice/1/gain-channel', args: ['input'],
    });
    expect(seen).toEqual(['input']);
    expect(voiceGainChannel('voice-b')).toBe('input');
  });

  it('ignores a nonsense monitoring channel rather than blanking the rail', () => {
    const { adapter } = boot();
    adapter.deliver({
      type: 'player:param', from: { clientId: PEER_ID }, seq: 1,
      address: '/voice/1/gain-channel', args: [null],
    });
    expect(voiceGainChannel('voice-b')).toBe(null); // nothing recorded, no surface driven
  });

  it('a flip before Start rides the opening snapshot instead of being refused', () => {
    // The deck is still materializing (room not yet 'playing') — that is not a refusal. The rail
    // flips locally, the bridge remembers it, and the value reaches the room on the opening
    // player:state snapshot Start publishes, instead of the holder's legitimate press being
    // silently swallowed while nothing exists yet to publish to.
    const { adapter, store } = boot({ started: false });
    expect(store.state.phase).toBe('gathering');
    expect(notifyLocalGainChannel('voice-a', 'input')).toBe(true); // not refused
    expect(adapter.ofType('player:param').some((m) => m.address === '/voice/0/gain-channel')).toBe(false); // nothing on the wire yet
    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} }, 1: { [PEER_ID]: {} } } });
    const opening = adapter.ofType('player:state').find((m) => m.voiceId === '0');
    expect(opening?.state.gainChannel).toBe('input'); // the recorded flip rides the opening snapshot
  });
});

describe('RoomClient — full snapshot round-trip (owner state → fresh client)', () => {
  beforeEach(() => resetPanelBridge());
  afterEach(() => {
    setCameraFocus('owner-voice', 'world');
    setCameraFocus('late-voice', 'world');
  });

  it('a fresh client materializes EVERY routed control from the owner snapshot', async () => {
    // ── the OWNER side: a fully-shaped voice with live state on every routed control ──
    const ownerAdapter = makeFakeAdapter();
    const ownerRegistry = makeFakeRegistry();
    const ownerPm = new ParameterManager();
    ['x', 'y', 'z'].forEach((axis) => {
      ownerPm.addMultidimensionalParameter(axis, ['EW::I', 'EW::II'], 0, -180, 180);
    });
    // Both gain stages on the real dB axis, as a hydrated voice registers them.
    ownerPm.addParameter('premix-deck-i', 0, -60, 6, true, 'linear', (v) => v, (v) => v);
    ownerPm.addParameter('input-gain-deck-i', 0, -60, 6, true, 'linear', (v) => v, (v) => v);
    const ownerDeck = {
      warp: false, syncEnabled: false, setSyncEnabled: vi.fn(), setRoomWarpBridge: vi.fn(),
      setRoomSyncBridge: vi.fn(), setWarp: vi.fn(), setRoomGridBridge: vi.fn(),
      // The shared-projection inputs: an audiofile tempo and downbeat the late joiner must adopt, or
      // it computes a different playhead from the same beat.
      nativeTempo: 96, launchGridBars: 2, gridMarkerTimeSec: 1.25,
      getGridMarkerTimeSec: () => ownerDeck.gridMarkerTimeSec,
      setNativeTempo: vi.fn(() => true),
      setGridMarkerTimeSec: vi.fn(() => true),
      setLaunchGridBars: vi.fn(() => true),
    };
    ownerRegistry.addVoice({ id: 'owner-voice', parameterManager: ownerPm, deck: ownerDeck, themeRoot: null });
    const owner = new RoomClient({
      adapter: ownerAdapter as unknown as RoomClientOptions['adapter'], roomId: 'r1', voiceOrder: ['owner-voice'],
      clientId: MY_ID, displayName: 'Me', registry: ownerRegistry as unknown as RoomClientOptions['registry'], store: new RoomStore(),
    });
    ownerAdapter.deliver({ type: 'sync:registered' });
    ownerAdapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'creator', peers: [], grants: {} });
    ownerAdapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {} } } });
    const ownerEngine = makeEngine();
    ownerEngine.playback = {
      isPlaying: () => true,
      getLoopRange: () => ({ start: 2000, end: 6000 }),
      isLooping: () => true,
    };
    ownerRegistry.assignEngine('owner-voice', ownerEngine);
    // Live state on every routed control.
    ownerPm.setDimensionValue('x', 'EW::I', ownerPm.denormalize(0.25, -180, 180), null);
    ownerPm.setDimensionValue('x', 'EW::II', ownerPm.denormalize(0.75, -180, 180), null);
    ownerPm.setDimensionValue('y', 'EW::II', ownerPm.denormalize(0.6, -180, 180), null);
    ownerPm.setActiveDimension('EW::II');
    ownerPm.setNormalizedValue('premix-deck-i', 0.42, null, 1);
    setCameraFocus('owner-voice', 'moon');
    registerVoicePanelSurface('owner-voice', { activate: vi.fn(), setInfoMode: vi.fn(), panelId: 'waveform', infoMode: 'about' });
    notifyLocalLoopSize('owner-voice', 4); // the loop-size preset the owner tapped
    owner.publishOwnStates();
    const snapshot = ownerAdapter.ofType('player:state').at(-1);
    expect(snapshot!.voiceId).toBe('0');
    owner.dispose();
    resetPanelBridge();

    // ── the FRESH client (late joiner / returner after a restart): a blank copy of the deck ──
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const pm = new ParameterManager();
    ['x', 'y', 'z'].forEach((axis) => {
      pm.addMultidimensionalParameter(axis, ['EW::I', 'EW::II'], 0, -180, 180);
    });
    // Both gain stages on the real dB axis — a voice hydrates these from its track data before its
    // engine is built, so a snapshot restoring a level always finds them registered.
    pm.addParameter('premix-deck-i', 0, -60, 6, true, 'linear', (v) => v, (v) => v);
    pm.addParameter('input-gain-deck-i', 0, -60, 6, true, 'linear', (v) => v, (v) => v);
    const deck = {
      warp: true, syncEnabled: true, setSyncEnabled: vi.fn(), setRoomWarpBridge: vi.fn(),
      setRoomSyncBridge: vi.fn(), setWarp: vi.fn(), setRoomGridBridge: vi.fn(),
      nativeTempo: 120, launchGridBars: 1, gridMarkerTimeSec: 0,
      getGridMarkerTimeSec: () => deck.gridMarkerTimeSec,
      setNativeTempo: vi.fn(() => true),
      setGridMarkerTimeSec: vi.fn(() => true),
      setLaunchGridBars: vi.fn(() => true),
    };
    const lateLoopSizes: unknown[] = [];
    registerVoiceLoopSizeSurface('late-voice', (beats) => lateLoopSizes.push(beats));
    registry.addVoice({ id: 'late-voice', parameterManager: pm, deck, themeRoot: null });
    const engine = makeEngine();
    const client = new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'], roomId: 'r1', voiceOrder: ['late-voice'],
      clientId: 'client-late', displayName: 'Late', registry: registry as unknown as RoomClientOptions['registry'], store: new RoomStore(),
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({
      type: 'room:joined', roomId: 'r1', phase: 'playing', role: 'spectator',
      peers: [], grants: { 0: { [MY_ID]: {} } }, playerStates: { 0: snapshot!.state }, chatBacklog: [],
    });
    registry.assignEngine('late-voice', engine);
    await null; // the queued remote transport apply runs on a microtask
    await null;

    // The owner's voice was OFF the pulse; the late joiner must render it that way too.
    expect(deck.setSyncEnabled).toHaveBeenCalledWith(false, { roomRemote: true });

    // Every routed control matches the owner's snapshot.
    expect(pm.getNormalizedValue('x', 'EW::I')).toBeCloseTo(0.25, 6);
    expect(pm.getNormalizedValue('x', 'EW::II')).toBeCloseTo(0.75, 6);
    expect(pm.getNormalizedValue('y', 'EW::II')).toBeCloseTo(0.6, 6);
    expect((pm.getParameter('x') as { activeDimensionId?: string }).activeDimensionId).toBe('EW::II'); // the bug she can see
    expect(pm.getNormalizedValue('premix-deck-i')).toBeCloseTo(0.42, 6);
    expect(deck.setWarp).toHaveBeenCalledWith(false, { roomRemote: true });
    expect(getCameraFocus('late-voice')).toBe('moon');
    expect(engine.setLoopRange).toHaveBeenCalledWith(2000, 6000, { active: true, roomRemote: true });
    expect(engine.play).toHaveBeenCalled(); // isPlaying restored
    // The shared-projection inputs: without these the late joiner divides the same beat by its own
    // tempo and measures it from its own downbeat — a constant offset (or unbounded drift) from note one.
    expect(deck.setNativeTempo).toHaveBeenCalledWith(96, { roomRemote: true });
    expect(engine.setGridMarkerTimeSec).toHaveBeenCalledWith(1.25, { roomRemote: true });
    expect(deck.setLaunchGridBars).toHaveBeenCalledWith(2, { roomRemote: true });
    // …and the loop-size preset, so both panels also READ the same selection.
    expect(lateLoopSizes.at(-1)).toBe(4);
    expect(voiceLoopSize('late-voice')).toBe(4);
    const activate = vi.fn();
    const setInfoMode = vi.fn();
    registerVoicePanelSurface('late-voice', { activate, setInfoMode, panelId: 'jamming', infoMode: null });
    expect(activate).toHaveBeenCalledWith('waveform'); // held mirror lands when the tile mounts
    expect(setInfoMode).toHaveBeenCalledWith('about');
    client.dispose();
  });
});

describe('RoomClient — the per-axis tool knobs', () => {
  it("an LFO's depth or rate move publishes, instead of doing nothing", () => {
    // Registered like the axes, so they must be routed too: else the write gate's catch-all refuses
    // them, and in a room the knobs do nothing at all, for everybody, while the same knobs work solo.
    const { adapter, registry } = boot();
    const pm = registry.get('voice-a')!.parameterManager;
    pm.setNormalizedValue('x-lfo-hz', 0.62, { id: 'knob' }, 1, { updateIntent: 'commit' });
    expect(pm.getNormalizedValue('x-lfo-hz')).toBeCloseTo(0.62, 6);
    expect(adapter.ofType('player:param').at(-1)).toMatchObject({
      address: '/voice/0/param/x-lfo-hz/main',
      args: [0.62],
    });

    pm.setNormalizedValue('x-lfo-depth', 0.25, { id: 'knob' }, 1, { updateIntent: 'commit' });
    expect(adapter.ofType('player:param').at(-1)!.address).toBe('/voice/0/param/x-lfo-depth/main');
  });

  it('applies a peer’s tool-knob move', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-b')!.parameterManager;
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/1/param/x-lfo-hz/main',
      args: [0.8],
      intent: 'commit',
      from: { clientId: PEER_ID, streamId: 1 },
      seq: 1,
      rt: 1000,
    });
    expect(pm.getNormalizedValue('x-lfo-hz')).toBeCloseTo(0.8, 6);
  });

  it('carries the LFO knobs in the snapshot, so a late joiner hears the same LFO', () => {
    const { adapter, registry } = boot();
    const pm = registry.get('voice-a')!.parameterManager;
    pm.setNormalizedValue('x-lfo-hz', 0.33, { id: 'knob' }, 1, { updateIntent: 'commit' });
    adapter.deliver({ type: 'player:state-request', roomId: 'r1', clientId: MY_ID });
    const snap = adapter.ofType('player:state').at(-1);
    expect(snap!.state.parameters.dims.main['x-lfo-hz']).toBeCloseTo(0.33, 6);
  });

  it('a hand on a tool knob is leased like any other', () => {
    const { adapter, registry } = boot();
    adapter.deliver({ type: 'room:started', grants: { 0: { [MY_ID]: {}, [PEER_ID]: {} } } });
    const pm = registry.get('voice-a')!.parameterManager;
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/0/param/x-lfo-hz/main',
      args: [0.7],
      intent: 'live',
      from: { clientId: PEER_ID, streamId: 1 },
      seq: 1,
      rt: 1000,
    });
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(60);
      pm.setNormalizedValue('x-lfo-hz', 0.1, { id: 'knob' }, 1, { updateIntent: 'live' });
      expect(pm.getNormalizedValue('x-lfo-hz')).toBeCloseTo(0.7, 6);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('RoomClient — two hands on one control', () => {
  // ParameterManager refuses a lower-priority write within 50 ms of a higher-priority one, on the
  // real clock. Remote applies come in at top priority, so a local write in the same instant is
  // dropped by THAT rule and would look like a lease refusal. Stepping the clock past the window
  // isolates the thing under test.
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const pastContentionWindow = () => vi.advanceTimersByTime(60);

  /** Both players hold BOTH turntables — the default since ownership stopped naming one person. */
  function bootShared({ now }: { now?: () => number } = {}) {
    const rig = boot({ started: false, now });
    rig.adapter.deliver({
      type: 'room:started',
      grants: { 0: { [MY_ID]: {}, [PEER_ID]: {} }, 1: { [MY_ID]: {}, [PEER_ID]: {} } },
    });
    return rig;
  }

  /** A relayed parameter write from `clientId`, stamped as the relay stamps it. */
  const wire = (adapter: FakeAdapter, { clientId, value, intent, rt, seq, axis = 'x' }: { clientId: string; value: number; intent?: string; rt?: number; seq?: number; axis?: string }) =>
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: `/voice/0/param/${axis}/main`,
      args: [value],
      intent,
      from: { clientId },
      seq,
      rt,
    });

  it('a peer’s hand on an axis keeps every LFO off it: the hand comes over the wire', () => {
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    mintClock(pm, 'LfoBank:x');
    wire(adapter, { clientId: PEER_ID, value: 0.8, intent: 'live', rt: 1000, seq: 1 });
    pastContentionWindow();
    pm.setNormalizedValue('x', 0.2, 'LfoBank:x', 1);
    expect(pm.getNormalizedValue('x')).toBeCloseTo(0.8, 6);
  });

  it('our own hand on an axis keeps our own Cosmic LFO off it too, as on every peer', () => {
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    mintClock(pm, 'LfoBank:x');
    // Our live gesture, as the relay stamps it back to us: the lease is ours.
    wire(adapter, { clientId: MY_ID, value: 0.3, intent: 'live', rt: 1000, seq: 1 });
    pastContentionWindow();
    const held = pm.getNormalizedValue('x');
    pm.setNormalizedValue('x', 0.9, 'LfoBank:x', 11);
    expect(pm.getNormalizedValue('x')).toBe(held);
  });

  it('a peer’s live gesture takes the control, and our own writes stop landing', () => {
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    wire(adapter, { clientId: PEER_ID, value: 0.8, intent: 'live', rt: 1000, seq: 1 });
    expect(pm.getNormalizedValue('x')).toBeCloseTo(0.8, 6); // their motion is still shown

    // Ours is refused at the write gate — the value does not move and nothing is published.
    pastContentionWindow();
    const sentBefore = adapter.ofType('player:param').length;
    pm.setNormalizedValue('x', 0.2, { id: 'knob' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('x')).toBeCloseTo(0.8, 6);
    expect(adapter.ofType('player:param')).toHaveLength(sentBefore);
  });

  it('their commit hands the control straight back', () => {
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    wire(adapter, { clientId: PEER_ID, value: 0.8, intent: 'live', rt: 1000, seq: 1 });
    wire(adapter, { clientId: PEER_ID, value: 0.85, intent: 'commit', rt: 1100, seq: 2 });
    pastContentionWindow();
    pm.setNormalizedValue('x', 0.2, { id: 'knob' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('x')).toBeCloseTo(0.2, 6);
  });

  it('a hand that vanished mid-gesture frees the control by the window alone', () => {
    // No commit ever arrives — the tab closed. The window is read off the relay's clock, which
    // this tab only learns from stamped traffic, so an unrelated message is enough to move it on.
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    wire(adapter, { clientId: PEER_ID, value: 0.8, intent: 'live', rt: 1000, seq: 1 });
    adapter.deliver({ type: 'room:peer-role-changed', peer: { clientId: 'other', role: 'player' }, rt: 1700 });
    pastContentionWindow();
    pm.setNormalizedValue('x', 0.2, { id: 'knob' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('x')).toBeCloseTo(0.2, 6);
  });

  it('a peer who leaves lets go of everything immediately', () => {
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    wire(adapter, { clientId: PEER_ID, value: 0.8, intent: 'live', rt: 1000, seq: 1 });
    adapter.deliver({ type: 'room:peer-left', peer: { clientId: PEER_ID }, rt: 1010 });
    pastContentionWindow();
    pm.setNormalizedValue('x', 0.2, { id: 'knob' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('x')).toBeCloseTo(0.2, 6);
  });

  it('our own echo is what places our gesture in the order — a later grab is refused', () => {
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    // We move first. The relay hands our own write back; folding it is what makes the control ours.
    pm.setNormalizedValue('x', 0.3, { id: 'knob' }, 1, { updateIntent: 'live' });
    const ours = adapter.ofType('player:param').at(-1);
    expect(ours!.intent).toBe('live');
    adapter.deliver({ ...ours, from: { clientId: MY_ID }, rt: 1000 });

    // Their write arrives second and every client, us included, refuses it.
    wire(adapter, { clientId: PEER_ID, value: 0.9, intent: 'live', rt: 1005, seq: 1 });
    expect(pm.getNormalizedValue('x')).toBeCloseTo(0.3, 6);
  });

  it('arbitrates the dimension the write is AIMED at, not whichever is active', () => {
    // A keyboard ramp, a MIDI binding and a pointer drag all capture their dimension when they
    // start, and the room can switch the active one underneath. Judging by the active dimension
    // both refuses writes nobody is contesting and lets through the ones that are.
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    pm.addMultidimensionalParameter('x', ['D1', 'D2'], 0, -180, 180, { isBidirectional: true });
    pm.setActiveDimension('D2');
    // A peer takes dimension D1 while D2 is the one showing.
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/0/param/x/D1',
      args: [0.8],
      intent: 'live',
      from: { clientId: PEER_ID },
      seq: 1,
      rt: 1000,
    });
    pastContentionWindow();
    const heldValue = pm.getNormalizedValue('x', 'D1');
    pm.setDimensionValue('x', 'D1', 90, { id: 'ramp' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('x', 'D1')).toBeCloseTo(heldValue!, 6); // refused: D1 is held
    // …and D2, which nobody is contesting, still takes a write.
    pm.setDimensionValue('x', 'D2', 90, { id: 'ramp' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('x', 'D2')).toBeCloseTo(0.75, 6);
  });

  it('a generator driving an axis is not a hand on it', () => {
    // A Cosmic LFO, a phone's tilt and the camera all push values many times a second, and none of
    // them is somebody holding a knob. Reading their stream as a gesture would let whoever switched
    // on an LFO take an axis away from the room for as long as it ran. The input router writes with
    // its own id (a string); a control writes through the ParamController it subscribed with.
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    pm.setNormalizedValue('x', 0.4, 'cosmic-lfo-x', 1, { updateIntent: 'live' });
    const sent = adapter.ofType('player:param').at(-1);
    expect(sent!.args[0]).toBeCloseTo(0.4, 6); // it still publishes — the room hears the LFO
    expect(sent!.intent).toBe('commit'); // …but it claims nothing

    // A hand on the same axis does claim it.
    pastContentionWindow();
    pm.setNormalizedValue('x', 0.6, { id: 'knob' }, 1, { updateIntent: 'live' });
    expect(adapter.ofType('player:param').at(-1)!.intent).toBe('live');
  });

  it('a peer’s LFO never locks the knob out from under us', () => {
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    for (let i = 0; i < 5; i += 1) {
      adapter.deliver({
        type: 'player:param',
        roomId: 'r1',
        address: '/voice/0/param/x/main',
        args: [0.1 * i],
        intent: 'commit', // what a generator's stream looks like on the wire
        from: { clientId: PEER_ID, streamId: 1 },
        seq: i + 1,
        rt: 1000 + i * 33,
      });
    }
    expect(roomLeases.holderOf('voice-a', 'x', 'main')).toBeNull();
    pastContentionWindow();
    pm.setNormalizedValue('x', 0.9, { id: 'knob' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('x')).toBeCloseTo(0.9, 6);
  });

  it('holds are per control — the other axis stays free', () => {
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    wire(adapter, { clientId: PEER_ID, value: 0.8, intent: 'live', rt: 1000, seq: 1, axis: 'x' });
    pastContentionWindow();
    pm.setNormalizedValue('y', 0.2, { id: 'knob' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('y')).toBeCloseTo(0.2, 6);
  });

  it('a gain fader is arbitrated like a knob', () => {
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/0/param/premix-deck-i/main',
      args: [0.7],
      intent: 'live',
      from: { clientId: PEER_ID },
      seq: 1,
      rt: 1000,
    });
    pastContentionWindow();
    pm.setNormalizedValue('premix-deck-i', 0.1, { id: 'fader' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('premix-deck-i')).toBeCloseTo(0.7, 6);
  });

  it('a stored snapshot never drags a control a hand is on', () => {
    // The snapshot is up to a second old and republished by whichever holder speaks for the voice.
    // Applying it over a live gesture would undo the gesture and then republish the rollback.
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    wire(adapter, { clientId: PEER_ID, value: 0.8, intent: 'live', rt: 1000, seq: 1 });
    adapter.deliver({
      type: 'player:state',
      roomId: 'r1',
      voiceId: '0',
      state: { parameters: { dims: { main: { x: 0.05, y: 0.44 } } } },
      from: { clientId: PEER_ID },
      seq: 2,
      rt: 1010,
    });
    expect(pm.getNormalizedValue('x')).toBeCloseTo(0.8, 6); // the held control is left alone
    expect(pm.getNormalizedValue('y')).toBeCloseTo(0.44, 6); // the free one still converges
  });

  it('a dimension switch is not a gesture — bundles keep passing while a knob is held', () => {
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    wire(adapter, { clientId: PEER_ID, value: 0.8, intent: 'live', rt: 1000, seq: 1 });
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      bundle: true,
      messages: [{ address: '/voice/0/param/y/main', args: [0.33] }],
      from: { clientId: PEER_ID },
      seq: 2,
      rt: 1010,
    });
    expect(pm.getNormalizedValue('y')).toBeCloseTo(0.33, 6);
  });

  it('folds a write for a deck this tab has not loaded yet', () => {
    // Decks materialize at different moments on different machines. If the fold skipped a deck we
    // had not mapped, we would be folding a shorter stream than our peers from then on — two
    // clients with different answers about who is driving, and nothing to reconcile them.
    const { adapter, registry, client } = bootShared();
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/2/param/x/main',
      args: [0.7],
      intent: 'live',
      from: { clientId: PEER_ID },
      seq: 1,
      rt: 1000,
    });
    // The deck lands afterwards — and the hold taken while we were loading is already there.
    registry.addVoice(makeVoiceCtx('voice-c'));
    // A control mounted on that deck has been drawing itself as free the whole time, and the
    // ledger did not change when the deck landed — only what a control reads did. Without the
    // announcement it stays drawn as free over a knob the write gate refuses.
    const seen = vi.fn();
    const off = roomLeases.subscribe(seen);
    client.setVoiceOrder(['voice-a', 'voice-b', 'voice-c']);
    off();
    expect(roomLeases.holderOf('voice-c', 'x', 'main')).toBe(PEER_ID);
    expect(seen).toHaveBeenCalled();
  });

  it('a rejoin starts the fold over rather than trusting a stream it missed', () => {
    // An auto-reconnect re-joins without tearing the client down, so the ledger would otherwise
    // carry holds across a gap where anything could have happened.
    const { adapter } = bootShared();
    wire(adapter, { clientId: PEER_ID, value: 0.8, intent: 'live', rt: 1000, seq: 1 });
    expect(roomLeases.holderOf('voice-a', 'x', 'main')).toBe(PEER_ID);
    adapter.deliver({
      type: 'room:joined',
      roomId: 'r1',
      phase: 'playing',
      role: 'creator',
      peers: [],
      grants: { 0: { [MY_ID]: {}, [PEER_ID]: {} } },
      playerStates: {},
      chatBacklog: [],
    });
    expect(roomLeases.holderOf('voice-a', 'x', 'main')).toBeNull();
  });

  it('arriving into a session already in progress waits before granting anything', () => {
    // A page reload reclaims its seat and comes back with a brand-new client and an empty ledger,
    // straight into a room where hands are already on controls. It is a FIRST join for this object
    // and has still missed everything, so the honest test is the room's phase, not its history.
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const store = new RoomStore();
    registry.addVoice(makeVoiceCtx('voice-a'));
    const client = new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'], roomId: 'r1', voiceOrder: ['voice-a'], clientId: MY_ID, displayName: 'Me', registry: registry as unknown as RoomClientOptions['registry'], store,
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({
      type: 'room:joined',
      roomId: 'r1',
      rt: 5000,
      sessionEpoch: 111,
      phase: 'playing',
      role: 'player',
      peers: [{ clientId: PEER_ID, displayName: 'Peer', role: 'player' }],
      grants: { 0: { [MY_ID]: {}, [PEER_ID]: {} } },
      playerStates: {},
      chatBacklog: [],
    });
    const pm = registry.get('voice-a')!.parameterManager;
    pastContentionWindow();
    const before = pm.getNormalizedValue('x');
    pm.setNormalizedValue('x', 0.42, { id: 'knob' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('x')).toBe(before);
    client.dispose();
  });

  it('a rejoin refuses to grant anything until it has heard the stream again', () => {
    // The dangerous shape of a reconnect: our ledger is empty, everyone else still has the
    // incumbent, and if we let our user grab the knob both sides keep extending their own holder
    // and never converge. So we listen first.
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    adapter.deliver({
      type: 'room:joined',
      roomId: 'r1',
      phase: 'playing',
      role: 'creator',
      peers: [],
      grants: { 0: { [MY_ID]: {}, [PEER_ID]: {} } },
      playerStates: {},
      chatBacklog: [],
      rt: 2000,
    });
    pastContentionWindow();
    const before = pm.getNormalizedValue('x');
    pm.setNormalizedValue('x', 0.42, { id: 'knob' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('x')).toBe(before); // still catching up — nothing is granted

    // Once a full hold window of the stream has gone past, silence means what it says.
    adapter.deliver({ type: 'room:peer-role-changed', peer: { clientId: 'other', role: 'player' }, rt: 2700 });
    pastContentionWindow();
    pm.setNormalizedValue('x', 0.42, { id: 'knob' }, 1, { updateIntent: 'live' });
    expect(pm.getNormalizedValue('x')).toBeCloseTo(0.42, 6);
  });

  it('a peer who reconnects is heard again immediately, not after their old count', () => {
    // A seat outlives a socket and each new socket numbers from one again, so tracking a member as
    // one long series makes their whole restarted stream read as duplicates. Every write they make
    // would be discarded — on the peers that were connected through the rebind, and not on the ones
    // that were not, which is how two clients end up disagreeing about who is driving with nothing
    // to bring them back.
    const { adapter, registry } = bootShared();
    const pm = registry.get('voice-a')!.parameterManager;
    for (let seq = 1; seq <= 5; seq += 1) {
      adapter.deliver({
        type: 'player:param',
        roomId: 'r1',
        address: '/voice/0/param/y/main',
        args: [0.1 * seq],
        from: { clientId: PEER_ID, streamId: 1 },
        seq,
        rt: 1000 + seq,
      });
    }
    expect(pm.getNormalizedValue('y')).toBeCloseTo(0.5, 6);

    // They reload. Same seat, same clientId, a new connection numbering from one.
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/0/param/y/main',
      args: [0.9],
      from: { clientId: PEER_ID, streamId: 2 },
      seq: 1,
      rt: 2000,
    });
    expect(pm.getNormalizedValue('y')).toBeCloseTo(0.9, 6);
  });

  it('leaving the room releases every hold', () => {
    const { adapter, client } = bootShared();
    wire(adapter, { clientId: PEER_ID, value: 0.8, intent: 'live', rt: 1000, seq: 1 });
    expect(roomLeases.holderOf('voice-a', 'x', 'main')).toBe(PEER_ID);
    client.dispose();
    expect(roomLeases.holderOf('voice-a', 'x', 'main')).toBeNull();
  });
});

describe('RoomClient — non-held voice covers (the pointer lock over a deck)', () => {
  // The cover is the PRIMARY gate for a deck this client does not hold: a pointer-blocking div
  // over the whole tile (`ctx.themeRoot`), so chrome and canvas alike go inert without every
  // control needing its own room awareness. These tests pin the DOM contract that gate rests on.
  const coverIn = (tile: HTMLElement) => tile.querySelector<HTMLElement>('[data-room-locked]');

  function bootWithTiles(grants: Record<string, Record<string, object>>) {
    const adapter = makeFakeAdapter();
    const registry = makeFakeRegistry();
    const store = new RoomStore();
    const tileA = document.createElement('div');
    const tileB = document.createElement('div');
    registry.addVoice({ ...makeVoiceCtx('voice-a'), themeRoot: tileA });
    registry.addVoice({ ...makeVoiceCtx('voice-b'), themeRoot: tileB });
    const client = new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'],
      roomId: 'r1',
      voiceOrder: ['voice-a', 'voice-b'],
      clientId: MY_ID,
      displayName: 'Me',
      registry: registry as unknown as RoomClientOptions['registry'],
      store,
      sensorController: makeSensorController() as unknown as RoomClientOptions['sensorController'],
    });
    adapter.deliver({ type: 'sync:registered' });
    adapter.deliver({
      type: 'room:joined',
      roomId: 'r1',
      sessionEpoch: 111,
      phase: 'gathering',
      role: 'creator',
      peers: [{ clientId: PEER_ID, displayName: 'Peer', role: 'player' }],
      grants: {},
      playerStates: {},
      chatBacklog: [],
    });
    adapter.deliver({ type: 'room:started', grants });
    return { adapter, tileA, tileB, client };
  }

  it('covers a deck this client does not hold, and leaves its own deck open', () => {
    const { tileA, tileB } = bootWithTiles({ 0: { [MY_ID]: {} }, 1: { [PEER_ID]: {} } });

    // The peer's deck: one pointer-eating cover over the whole tile, invisible to a11y.
    const cover = coverIn(tileB);
    expect(cover).not.toBeNull();
    expect(cover!.getAttribute('data-room-locked')).toBe('true');
    expect(cover!.getAttribute('aria-hidden')).toBe('true');
    expect(cover!.style.pointerEvents).toBe('auto');
    expect(cover!.style.inset).toBe('0px');
    // Exactly one — refreshes must reuse the existing cover, not stack new ones.
    expect(tileB.querySelectorAll('[data-room-locked]').length).toBe(1);

    // The deck this client holds stays uncovered.
    expect(coverIn(tileA)).toBeNull();
  });

  it('covers every deck for a spectator (no grants at all)', () => {
    const { tileA, tileB } = bootWithTiles({ 0: { [PEER_ID]: {} }, 1: { [PEER_ID]: {} } });
    expect(coverIn(tileA)).not.toBeNull();
    expect(coverIn(tileB)).not.toBeNull();
  });

  it('moves the cover when a handover changes who holds a deck', () => {
    const { adapter, tileA, tileB } = bootWithTiles({ 0: { [MY_ID]: {} }, 1: { [PEER_ID]: {} } });
    const oldCover = coverIn(tileB);
    expect(oldCover).not.toBeNull();

    // The relay redistributes the decks: this client loses deck 0, gains deck 1. The store
    // notifies, and the covers follow the new grant map without any other event.
    adapter.deliver({ type: 'room:handover', grants: { 0: { [PEER_ID]: {} }, 1: { [MY_ID]: {} } } });

    expect(coverIn(tileB)).toBeNull();
    expect(oldCover!.isConnected).toBe(false); // removed from the DOM, not just orphaned in the map
    expect(coverIn(tileA)).not.toBeNull();
  });
});

describe('RoomClient — asking for a seat', () => {
  const search = () => window.location.search;

  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('says nothing about seats on an ordinary join', () => {
    expect(search()).toBe('');
    const { adapter } = boot({ started: false });
    for (const join of adapter.ofType('room:join')) {
      expect(join.requireSeat).toBeUndefined();
    }
  });

  // Someone matchmaking SENT here to play has to be told the seat went, so the
  // page that sent them can offer the next room instead of stranding them as a
  // silent listener. Only on ARRIVAL: a reconnect's rejoin asking for a seat
  // could be refused for a room this client was playing in a moment ago — the
  // relay releases the seat once a drop outlasts its grace window — and there
  // would be nothing left to walk back to.
  it('asks for a seat on arrival, and never again on a reconnect', () => {
    window.history.replaceState({}, '', '/?match=1');
    const { adapter } = boot({ started: false });

    const joins = adapter.ofType('room:join');
    expect(joins).toHaveLength(2); // eager buffered join + handshake join
    expect(joins[0].requireSeat).toBe(true);
    expect(joins[1].requireSeat).toBeUndefined();

    adapter.deliver({ type: 'sync:registered' }); // auto-reconnect → fresh handshake
    const rejoin = adapter.ofType('room:join').at(-1);
    expect(rejoin!.requireSeat).toBeUndefined();
  });
});

/**
 * The card draw travels over the RELAY, not over an endpoint. There is no `GET /rooms/:grantId`, so
 * a link-joiner cannot ask the backend which pool the hand is dealt from — they are told, in the
 * join snapshot, whatever the creator stated at mint. Same path as the score, same reason.
 */
describe('RoomClient — the card draw over the wire', () => {
  const draw = { enabled: true, composition: { track: 2, orbiter: 1, 'entangled-world': 2 } };

  it('states the draw and the pinned pool at mint, in one spelling', () => {
    const { adapter } = boot({
      started: false,
      create: {
        players: 2,
        grantId: 'g1',
        rosterUrl: null,
        score: null,
        draw,
        // Deliberately mixed: the collection calls a world `world`, the grant and the wire call it
        // `entangled-world`. The piles are keyed on one of those, so one is what goes out.
        pinned: [
          { id: 't1', kind: 'track' },
          { id: 'w1', kind: 'world' },
          { id: 't1', kind: 'track' },
          { id: '', kind: 'track' },
          { entityId: 'o1', entityType: 'orbiter' },
        ],
      },
    });
    const created = adapter.ofType('room:create').at(-1);
    expect(created!.draw).toEqual(draw);
    expect(created!.pinned).toEqual([
      { id: 't1', kind: 'track' },
      { id: 'w1', kind: 'entangled-world' },
      { id: 'o1', kind: 'orbiter' },
    ]);
  });

  it('adopts the room’s answer from the join snapshot — which is all a joiner ever gets', () => {
    const pinned = [{ id: 't1', kind: 'track' }, { id: 'w1', kind: 'entangled-world' }];
    const { store } = boot({ started: false, joined: { draw, pinned } });
    expect(store.state.draw).toEqual(draw);
    expect(store.state.pinned).toEqual(pinned);
  });

  it('leaves what it had when the relay is too old to say, so an older room deals the whole collection', () => {
    const { store, adapter } = boot({ started: false, joined: { draw, pinned: [{ id: 't1', kind: 'track' }] } });
    adapter.deliver({
      type: 'room:joined',
      roomId: 'r1',
      phase: 'playing',
      role: 'creator',
      peers: [],
      grants: {},
      playerStates: {},
      chatBacklog: [],
    });
    expect(store.state.draw).toEqual(draw);
    expect(store.state.pinned).toEqual([{ id: 't1', kind: 'track' }]);
  });

  it('sends the dice as an ordinary nudge — a roll, never a number', () => {
    const { adapter, client } = boot({ started: false });
    adapter.deliver({
      type: 'room:started',
      rt: 1000,
      score: { sections: [{ id: 'one', name: 'One', durationMs: 60_000, grants: {} }] },
      scoreTransport: { positionMs: 0, changedRt: 1000, running: true, free: true, drawIndex: 3, freeSectionIndex: 0 },
      allGrants: {},
      grants: {},
    });
    expect(client.nudgeScore('draw')).toBe(true);
    const rolled = adapter.ofType('room:score-nudge').at(-1);
    expect(rolled).toEqual({ type: 'room:score-nudge', roomId: 'r1', action: 'draw' });
    // Nothing about the index is client-side: it is read back out of the transport the relay folds.
    expect(roomScore.current()).toMatchObject({ drawIndex: 3, handSectionIndex: 0 });
  });
});
