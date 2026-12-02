// @vitest-environment jsdom
/**
 * Seat reclaim hardening: the relay mints a random reclaimToken bound to the clientId (returned on
 * the `sync:registered` ack). The client must present it on every later register — clientIds are
 * peer-visible, so the token, not the id, proves the seat — and must ADOPT the ack's EFFECTIVE
 * identity: a failed reclaim silently re-mints a fresh clientId, and the tab carries on as that
 * new participant (no assumption that the old role survives a reconnect).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WebSocketSyncAdapter, type SyncWireMessage } from '../../src/sync/adapters/WebSocketSyncAdapter';
import { RoomClient } from '../../src/room/roomClient';
import { RoomStore } from '../../src/room/roomStore';
import { ParameterManager } from '../../src/core/ParameterManager';

type RoomClientOptions = ConstructorParameters<typeof RoomClient>[0];

/** A parsed outbound frame, read field by field. */
type Frame = { type?: string; [key: string]: unknown };

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static last: FakeWebSocket | null = null;
  onerror: ((event?: unknown) => void) | null;
  onclose: ((event?: unknown) => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onopen: ((event?: unknown) => void) | null;
  sent: Frame[];
  readyState: number;
  url: string;

  constructor(url: string) {
    this.url = url;
    this.readyState = FakeWebSocket.CONNECTING;
    this.sent = [];
    this.onopen = this.onmessage = this.onclose = this.onerror = null;
    FakeWebSocket.last = this;
  }

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED;
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }
}

beforeEach(() => {
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  FakeWebSocket.last = null;
});
afterEach(() => {
  delete (globalThis as { WebSocket?: unknown }).WebSocket;
});

describe('WebSocketSyncAdapter — reclaim token on register', () => {
  it('first register carries the identity WITHOUT a token (server mints it then)', () => {
    const identity = { clientId: 'c-1', displayName: 'Me', userId: null, reclaimToken: null };
    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1', identity);
    adapter.connect();
    FakeWebSocket.last!.open();
    const register = FakeWebSocket.last!.sent.find((m) => m.type === 'sync:register');
    expect(register).toMatchObject({ clientId: 'c-1', displayName: 'Me' });
    expect('reclaimToken' in register!).toBe(false);
  });

  it('re-register reads the identity at SEND time — an adopted token rides the reconnect', () => {
    // Getter-backed identity, exactly how the sync boot wires it: the adapter re-reads on every open.
    const live = { clientId: 'c-1', reclaimToken: null as string | null };
    const identity = {
      get clientId() { return live.clientId; },
      get displayName() { return 'Me'; },
      get userId() { return null; },
      get reclaimToken() { return live.reclaimToken; },
    };
    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1', identity);
    adapter.connect();
    FakeWebSocket.last!.open();

    // Ack lands → the app adopts the minted token (and possibly a new clientId)…
    live.clientId = 'c-effective';
    live.reclaimToken = 'tok-minted';

    // …then the socket drops and the adapter reconnects: the fresh register must present them.
    adapter.disconnect();
    adapter.connect();
    FakeWebSocket.last!.open();
    const register = FakeWebSocket.last!.sent.find((m) => m.type === 'sync:register');
    expect(register).toMatchObject({ clientId: 'c-effective', reclaimToken: 'tok-minted' });
  });
});

describe('RoomClient — ack identity adoption', () => {
  function makeFakeAdapter() {
    const sent: Frame[] = [];
    let tee: ((msg: SyncWireMessage) => void) | null = null;
    return {
      sent,
      connect: vi.fn(() => true),
      sendRaw: (m: Frame) => sent.push(m),
      onRawMessage: (cb: (msg: SyncWireMessage) => void) => {
        tee = cb;
        return () => { tee = null; };
      },
      deliver: (msg: SyncWireMessage) => tee?.(msg),
    };
  }

  function makeRegistry(ctx: ReturnType<typeof makeCtx>) {
    return {
      all: () => [ctx],
      get: (id: string | null | undefined) => (id === ctx.id ? ctx : null),
      onVoicesChange: () => () => {},
      onAudioEngineAssigned: () => () => {},
    };
  }

  function makeCtx() {
    const pm = new ParameterManager();
    ['x', 'y', 'z'].forEach((axis) => {
      pm.addParameter(axis, 0.5, -180, 180, true, 'linear', (v) => v, (v) => v);
    });
    return { id: 'voice-a', parameterManager: pm, deck: { setSyncEnabled: vi.fn() }, themeRoot: null };
  }

  function bootClient() {
    const adapter = makeFakeAdapter();
    const store = new RoomStore();
    const ctx = makeCtx();
    const persisted: Array<{ clientId?: string; reclaimToken?: string }> = [];
    const client = new RoomClient({
      adapter: adapter as unknown as RoomClientOptions['adapter'],
      roomId: 'r1',
      voiceOrder: ['voice-a'],
      clientId: 'c-claimed',
      displayName: 'Me',
      registry: makeRegistry(ctx) as unknown as RoomClientOptions['registry'],
      store,
      persistIdentity: (identity) => persisted.push(identity),
    });
    return { adapter, store, ctx, client, persisted };
  }

  it('persists the minted token from a confirming ack (clientId unchanged)', () => {
    const { adapter, client, persisted } = bootClient();
    adapter.deliver({ type: 'sync:registered', syncClientId: 's1', clientId: 'c-claimed', reclaimToken: 'tok-1' });
    expect(persisted).toEqual([{ clientId: 'c-claimed', reclaimToken: 'tok-1' }]);
    expect(client.clientId).toBe('c-claimed');
  });

  it('a failed reclaim re-mints the identity: the client adopts it and ownership follows the NEW id', () => {
    const { adapter, store, ctx, client, persisted } = bootClient();
    // The server could not prove the claim → the ack carries a fresh identity.
    adapter.deliver({ type: 'sync:registered', syncClientId: 's1', clientId: 'c-fresh', reclaimToken: 'tok-2' });
    expect(client.clientId).toBe('c-fresh');
    expect(persisted.at(-1)).toEqual({ clientId: 'c-fresh', reclaimToken: 'tok-2' });

    // The room's truth arrives keyed to identities as the SERVER sees them: the old claim holds
    // the seat (someone else — the live socket), the fresh id is a spectator. Nothing local may
    // assume the old role survived.
    adapter.deliver({
      type: 'room:joined',
      roomId: 'r1',
      phase: 'playing',
      role: 'spectator',
      peers: [],
      grants: { 0: { ['c-claimed']: {} } },
    });
    expect(store.state.role).toBe('spectator');
    expect(store.canEditVoice('voice-a', client.clientId)).toBe(false);

    // Interactive input is gated off (spectator) …
    const pm = ctx.parameterManager;
    const before = pm.getNormalizedValue('x');
    pm.setNormalizedValue('x', 0.9, { id: 'knob' }, 1);
    expect(pm.getNormalizedValue('x')).toBe(before);
    // … and events stamped with the OLD id are now a real peer's, not our echo: they apply.
    adapter.deliver({
      type: 'player:param',
      roomId: 'r1',
      address: '/voice/0/param/x/main',
      args: [0.8],
      from: { clientId: 'c-claimed' },
      seq: 1,
    });
    expect(pm.getNormalizedValue('x')).toBe(0.8);
  });

  it('a pre-disconnect role never survives a re-minted identity — Start is gated until room:joined', () => {
    const { adapter, store, client } = bootClient();
    // Established truth: this tab was the creator, room still gathering.
    adapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'creator', peers: [], grants: {} });
    expect(client.startRoom()).toBe(true);

    // Reconnect ack re-mints the identity (failed reclaim): the creator role belonged to the OLD
    // seat. In the gap before the next room:joined nothing may act on it.
    adapter.deliver({ type: 'sync:registered', syncClientId: 's1', clientId: 'c-fresh', reclaimToken: 'tok-3' });
    expect(store.state.role).toBeNull();
    expect(client.startRoom()).toBe(false);
  });

  it('chat attribution and the self-mute guard follow the ADOPTED identity', () => {
    const { adapter, client } = bootClient();
    adapter.deliver({ type: 'sync:registered', syncClientId: 's1', clientId: 'c-fresh', reclaimToken: 'tok-4' });

    client.chat!.send('hello');
    expect(client.chat!.getMessages()[0].from.clientId).toBe('c-fresh');

    client.chat!.muteClient('c-fresh'); // self under the NEW identity → protected
    expect(client.chat!.isMuted('c-fresh')).toBe(false);
    client.chat!.muteClient('c-claimed'); // the old id is a real peer now → mutable
    expect(client.chat!.isMuted('c-claimed')).toBe(true);
  });

  it('adopts a token defensively from room:joined when a relay returns it there', () => {
    const { adapter, persisted } = bootClient();
    adapter.deliver({ type: 'room:joined', roomId: 'r1', phase: 'gathering', role: 'creator', peers: [], grants: {}, reclaimToken: 'tok-late' });
    expect(persisted.at(-1)).toEqual({ clientId: undefined, reclaimToken: 'tok-late' });
  });
});
