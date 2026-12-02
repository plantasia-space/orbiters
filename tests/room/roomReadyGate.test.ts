// @vitest-environment jsdom
/**
 * The ready gate, the deliberate leave, and what the Playground does to chat.
 *
 * The gate is the relay's rule, not this client's: everything here is about the client REFLECTING
 * what the relay said rather than deciding anything itself. That is the whole reason readiness is
 * never set optimistically — two players who each believed their own button would eventually
 * disagree about whether the room was about to start, and nothing would bring them back.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RoomClient } from '../../src/room/roomClient';
import { RoomStore } from '../../src/room/roomStore';
import { roomLeases } from '../../src/room/roomLeases';
import { roomScore } from '../../src/room/roomScore';
import {
  isChatPanelOpen,
  resetChatPanel,
  setChatPanelOpen,
} from '../../src/room/chat/chatPanelState';
import { buildSeats, buildListeners } from '../../src/room/mountWaitingRoom';
import type { SyncWireMessage } from '../../src/sync/adapters/WebSocketSyncAdapter';

/** A parsed outbound frame, read field by field. */
type Frame = { type?: string; [key: string]: unknown };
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

/**
 * A client seated in a gathering room. No voice registry: nothing here touches a deck, and the
 * store + wire are the whole subject.
 */
function boot(joinedExtra = {}) {
  const adapter = makeFakeAdapter();
  const store = new RoomStore();
  const client = new RoomClient({
    adapter: adapter as unknown as RoomClientOptions['adapter'],
    roomId: 'r1',
    voiceOrder: [],
    clientId: MY_ID,
    displayName: 'Me',
    registry: {
      activeId: null,
      onActiveChange: () => () => {},
      all: () => [],
      get: () => null,
      onVoicesChange: () => () => {},
      onAudioEngineAssigned: () => () => {},
    } as unknown as RoomClientOptions['registry'],
    store,
  });
  adapter.deliver({ type: 'sync:registered' });
  adapter.deliver({
    type: 'room:joined',
    roomId: 'r1',
    sessionEpoch: 111,
    phase: 'gathering',
    role: 'creator',
    readyGate: true,
    minPlayers: 2,
    ready: false,
    peers: [{ clientId: PEER_ID, displayName: 'Peer', role: 'player', ready: false }],
    grants: {},
    playerStates: {},
    chatBacklog: [],
    ...joinedExtra,
  });
  return { adapter, store, client };
}

beforeEach(() => {
  vi.clearAllMocks();
  roomLeases.reset();
  roomScore.reset();
  resetChatPanel();
});

describe('ready gate', () => {
  it('adopts the relay\'s account of how the room begins', () => {
    const { store } = boot();
    expect(store.state).toMatchObject({ readyGate: true, minPlayers: 2, ready: false });
  });

  it('behaves exactly as before against a relay that says nothing about a gate', () => {
    const { store } = boot({ readyGate: undefined, minPlayers: undefined, ready: undefined });
    // Defaults, not absences: an old relay still presses Start, and a floor of one is no floor.
    expect(store.state).toMatchObject({ readyGate: false, minPlayers: 1, ready: false });
  });

  it('sends the answer but does not believe itself until the relay echoes it', () => {
    const { adapter, store, client } = boot();
    expect(client.setReady(true)).toBe(true);
    expect(adapter.ofType('room:ready')).toEqual([{ type: 'room:ready', roomId: 'r1', ready: true }]);
    // Still false: the button follows the room's record, so a dropped message cannot leave this
    // client showing a promise the room never heard.
    expect(store.state.ready).toBe(false);

    adapter.deliver({ type: 'room:peer-ready', peer: { clientId: MY_ID, role: 'creator', ready: true } });
    expect(store.state.ready).toBe(true);
  });

  it('records a peer\'s readiness on the peer list', () => {
    const { adapter, store } = boot();
    adapter.deliver({
      type: 'room:peer-ready',
      peer: { clientId: PEER_ID, displayName: 'Peer', role: 'player', ready: true },
    });
    expect(store.state.peers.find((p) => p.clientId === PEER_ID)?.ready).toBe(true);
  });

  it('refuses to answer once the room is playing — there is nothing left to be ready for', () => {
    const { adapter, client } = boot();
    adapter.deliver({ type: 'room:started', grants: {} });
    expect(client.setReady(true)).toBe(false);
    expect(adapter.ofType('room:ready')).toHaveLength(0);
  });

  it('refuses to answer from a seat we do not hold', () => {
    const { adapter, client } = boot({ role: 'spectator' });
    expect(client.setReady(true)).toBe(false);
    expect(adapter.ofType('room:ready')).toHaveLength(0);
  });

  it('drops our own readiness when the room starts', () => {
    const { adapter, store } = boot();
    adapter.deliver({ type: 'room:peer-ready', peer: { clientId: MY_ID, role: 'creator', ready: true } });
    expect(store.state.ready).toBe(true);
    adapter.deliver({ type: 'room:started', grants: {} });
    expect(store.state.ready).toBe(false);
  });

  it('drops EVERYONE\'s readiness when the room starts', () => {
    const { adapter, store } = boot();
    adapter.deliver({
      type: 'room:peer-ready',
      peer: { clientId: PEER_ID, displayName: 'Peer', role: 'player', ready: true },
    });
    expect(store.state.peers.find((p) => p.clientId === PEER_ID)!.ready).toBe(true);

    // The relay clears its members' flags at start and announces it by omission — room:started
    // carries grants, not peer summaries — so the peer list has to be brought along or it keeps
    // insisting the room is full of people waiting to begin a session that already began.
    adapter.deliver({ type: 'room:started', grants: {} });
    expect(store.state.peers.every((p) => p.ready === false)).toBe(true);
  });

  it('adopts a readiness we did not choose in this tab, on a reclaimed seat', () => {
    // A seat resumed mid-gathering carries the room's answer, and the button has to show that
    // rather than a fresh no.
    const { store } = boot({ ready: true });
    expect(store.state.ready).toBe(true);
  });
});

describe('leaving deliberately', () => {
  it('announces the departure so the seat frees at once', () => {
    const { adapter, client } = boot();
    expect(client.leaveRoom()).toBe(true);
    expect(adapter.ofType('room:leave')).toEqual([{ type: 'room:leave', roomId: 'r1' }]);
  });

  it('still leaves when the room is already playing', () => {
    const { adapter, client } = boot();
    adapter.deliver({ type: 'room:started', grants: {} });
    expect(client.leaveRoom()).toBe(true);
    expect(adapter.ofType('room:leave')).toHaveLength(1);
  });
});

describe('chat across the transition', () => {
  /** A room:started carrying a score, so the transport bar — and its chat bubble — will mount. */
  const startedWithScore = () => ({
    type: 'room:started',
    grants: {},
    score: { sections: [{ id: 's1', name: 'One', durationMs: 60_000, grants: {} }] },
    scoreTransport: { positionMs: 0, changedRt: 1000, running: true, free: false },
  });

  it('is open in the waiting room and collapsed by the Playground', () => {
    const { adapter } = boot();
    // Arriving in a room means the waiting room, whose whole point is the people in it.
    expect(isChatPanelOpen()).toBe(true);

    adapter.deliver(startedWithScore());
    expect(isChatPanelOpen()).toBe(false);
  });

  it('stays available — collapsed is not gone', () => {
    const { adapter } = boot();
    adapter.deliver(startedWithScore());
    setChatPanelOpen(true);
    expect(isChatPanelOpen()).toBe(true);
  });

  /**
   * The bubble that reopens chat lives in the score transport bar, and a room with no score never
   * mounts one. Collapsing chat there would not be collapsing it — the rail hides its own trigger,
   * so it would simply be gone for the rest of the session, and now that the flag is remembered,
   * for every later session on this device too.
   */
  it('stays open through the start of a room that has no score', () => {
    const { adapter } = boot();
    adapter.deliver({ type: 'room:started', grants: {} });
    expect(isChatPanelOpen()).toBe(true);
  });
});

describe('waiting room seats carry readiness', () => {
  it('takes our own from the caller and everyone else\'s from the peer list', () => {
    const seats = buildSeats(
      [{ clientId: 'b', displayName: 'Maar', role: 'player', ready: true }],
      'a',
      'Bruna',
      'creator',
      'you',
      null,
      false
    );
    expect(seats.map((s) => [s.name, s.isReady])).toEqual([
      ['Bruna', false],
      ['Maar', true],
    ]);
  });

  it('reads a peer with no ready field as not ready, never as unknown', () => {
    const seats = buildSeats(
      [{ clientId: 'b', displayName: 'Maar', role: 'player' }],
      'a',
      'Bruna',
      'creator',
      'you'
    );
    expect(seats.every((s) => s.isReady === false)).toBe(true);
  });
});

describe('the waiting room shows who is next in line', () => {
  it('lists people holding no seat, so a freed seat has somewhere to come from', () => {
    const peers = [
      { clientId: 'b', displayName: 'Maar', role: 'player' },
      { clientId: 'c', displayName: 'Cyn', role: 'spectator' },
    ];
    // The queue and the chairs are disjoint: nobody is in both, and the listener the relay would
    // promote next is now visible before the promotion rather than only after it.
    expect(buildSeats(peers, 'a', 'Bruna', 'creator', 'you').map((s) => s.name)).toEqual(['Bruna', 'Maar']);
    expect(buildListeners(peers, 'a', 'Bruna', 'creator', 'you').map((s) => s.name)).toEqual(['Cyn']);
  });

  it('puts you in the queue when you are the one listening', () => {
    const peers = [
      { clientId: 'a', displayName: 'Bruna', role: 'creator' },
      { clientId: 'b', displayName: 'Maar', role: 'player' },
    ];
    const listeners = buildListeners(peers, 'c', 'Cyn', 'spectator', 'you');
    expect(listeners).toHaveLength(1);
    expect(listeners[0]).toMatchObject({ name: 'Cyn', isYou: true, isHost: false });
    // ...and out of the chairs, which is what makes you a listener.
    expect(buildSeats(peers, 'c', 'Cyn', 'spectator', 'you').map((s) => s.name)).toEqual(['Bruna', 'Maar']);
  });

  it('is empty in the ordinary case, so no queue is drawn', () => {
    const peers = [{ clientId: 'b', displayName: 'Maar', role: 'player' }];
    expect(buildListeners(peers, 'a', 'Bruna', 'creator', 'you')).toEqual([]);
  });

  it('never marks a listener ready — readiness is a seat\'s question', () => {
    const peers = [{ clientId: 'c', displayName: 'Cyn', role: 'spectator', ready: true }];
    expect(buildListeners(peers, 'a', 'Bruna', 'creator', 'you')[0].isReady).toBe(false);
  });
});

describe('a duplicate tab is told why it holds no seat', () => {
  it('adopts the relay\'s reason on join', () => {
    const { store } = boot({ role: 'spectator', listenerReason: 'account-seated' });
    expect(store.state.listenerReason).toBe('account-seated');
  });

  it('is null for an ordinary listener — the seats are simply taken', () => {
    const { store } = boot({ role: 'spectator' });
    expect(store.state.listenerReason).toBe(null);
  });

  it('ignores a reason it does not recognise rather than rendering it', () => {
    const { store } = boot({ role: 'spectator', listenerReason: 'something-new' });
    expect(store.state.listenerReason).toBe(null);
  });
});
