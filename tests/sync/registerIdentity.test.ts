/**
 * The register/identity seam of the room socket: `sync:register` carries the room identity read
 * at SEND time, and — when the identity exposes a `whenReady` promise (the bounded logged-in
 * account resolution) — the FIRST register waits for it instead of racing it. Presence-only
 * adapters (no identity) keep the synchronous register byte-identical.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { WebSocketSyncAdapter } from '../../src/sync/adapters/WebSocketSyncAdapter';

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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- parsed frames, read field by field
  sent: any[];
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

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('WebSocketSyncAdapter — register identity', () => {
  beforeEach(() => {
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    FakeWebSocket.last = null;
  });
  afterEach(() => {
    delete (globalThis as { WebSocket?: unknown }).WebSocket;
  });

  it('no identity: registers synchronously on open (presence-only path unchanged)', () => {
    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1');
    adapter.connect();
    const ws = FakeWebSocket.last;
    ws!.open();
    expect(ws!.sent).toHaveLength(1);
    expect(ws!.sent[0].type).toBe('sync:register');
    expect(ws!.sent[0]).not.toHaveProperty('clientId');
  });

  it('identity without whenReady: registers synchronously with clientId/displayName/userId', () => {
    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1', {
      clientId: 'c-1',
      displayName: 'Bruna',
      userId: 'user-1',
    });
    adapter.connect();
    const ws = FakeWebSocket.last;
    ws!.open();
    expect(ws!.sent[0]).toMatchObject({
      type: 'sync:register', clientId: 'c-1', displayName: 'Bruna', userId: 'user-1',
    });
  });

  it('whenReady pending: the register waits, then carries the values resolved in the meantime', async () => {
    let release;
    const whenReady = new Promise((resolve) => { release = resolve; });
    // Getter-backed identity, mutated while the register waits — exactly the auth resolution flow.
    const state: { displayName: string | null; userId: string | null } = { displayName: null, userId: null };
    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1', {
      clientId: 'c-1',
      get displayName() { return state.displayName; },
      get userId() { return state.userId; },
      whenReady,
    });
    adapter.connect();
    const ws = FakeWebSocket.last;
    ws!.open();
    expect(ws!.sent).toHaveLength(0); // no register while the identity is settling

    state.displayName = 'Bruna';
    state.userId = 'user-1';
    release!();
    await flush();
    expect(ws!.sent).toHaveLength(1);
    expect(ws!.sent[0]).toMatchObject({
      type: 'sync:register', clientId: 'c-1', displayName: 'Bruna', userId: 'user-1',
    });
  });

  it('whenReady rejection still registers (guest fallback, never a dead socket)', async () => {
    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1', {
      clientId: 'c-1',
      displayName: 'xPlorer-c1',
      userId: null,
      whenReady: Promise.reject(new Error('auth exploded')),
    });
    adapter.connect();
    const ws = FakeWebSocket.last;
    ws!.open();
    await flush();
    expect(ws!.sent[0]).toMatchObject({ type: 'sync:register', displayName: 'xPlorer-c1', userId: null });
  });

  it('a socket torn down while waiting never registers on the stale socket', async () => {
    let release;
    const whenReady = new Promise((resolve) => { release = resolve; });
    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1', { clientId: 'c-1', whenReady });
    adapter.connect();
    const ws = FakeWebSocket.last;
    ws!.open();
    adapter.disconnect(); // socket detached before the identity settled
    release!();
    await flush();
    expect(ws!.sent.filter((m) => m.type === 'sync:register')).toHaveLength(0);
  });

  it('reconnect with an already-settled whenReady registers on the fresh socket', async () => {
    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1', {
      clientId: 'c-1',
      displayName: 'Bruna',
      userId: 'user-1',
      whenReady: Promise.resolve(),
    });
    adapter.connect();
    const first = FakeWebSocket.last;
    first!.open();
    await flush();
    expect(first!.sent).toHaveLength(1);

    adapter.disconnect();
    adapter.connect();
    const second = FakeWebSocket.last;
    expect(second).not.toBe(first);
    second!.open();
    await flush();
    expect(second!.sent[0]).toMatchObject({
      type: 'sync:register', clientId: 'c-1', displayName: 'Bruna', userId: 'user-1',
    });
  });
});
