import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WebSocketSyncAdapter } from '../../src/sync/adapters/WebSocketSyncAdapter';

/** A parsed outbound frame, read field by field. */
type Frame = { type?: string; [key: string]: unknown };

/** Minimal global WebSocket stub the test drives manually (open, close, inspect). */
class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];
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
    FakeWebSocket.instances.push(this);
  }

  static get last() {
    return FakeWebSocket.instances[FakeWebSocket.instances.length - 1] ?? null;
  }

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED;
  }

  // ── test helpers ──
  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  die() {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  }
}

/** Open the newest socket, hold it up for `ms`, then kill it — one flap of the connection. */
function flap(ms: number) {
  const ws = FakeWebSocket.last;
  ws.open();
  if (ms > 0) vi.advanceTimersByTime(ms);
  ws.die();
}

/**
 * Flap the connection until the adapter stops replacing the socket, and report how many retries it
 * allowed. Derived rather than hardcoded so the budget can be retuned without editing the tests.
 */
function retriesUntilExhausted(limit = 50) {
  let retries = 0;
  for (let i = 0; i < limit; i += 1) {
    const before = FakeWebSocket.instances.length;
    flap(50);
    vi.advanceTimersByTime(120_000); // let any scheduled retry fire, whatever the backoff
    if (FakeWebSocket.instances.length === before) break;
    retries += 1;
  }
  return retries;
}

describe('WebSocketSyncAdapter reconnect budget', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    FakeWebSocket.instances = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as { WebSocket?: unknown }).WebSocket;
  });

  it('stops retrying a socket that keeps dying the moment it opens', () => {
    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1');
    const lost = [];
    adapter.onRawMessage((m) => {
      if (m.type === 'sync:connection-lost') lost.push(m);
    });

    adapter.connect();
    // Each open lives well under the stability window, so none of them refunds the budget.
    const retries = retriesUntilExhausted();

    // It stops rather than retrying forever — that is the whole defect — and says so exactly once.
    expect(retries).toBeGreaterThan(0);
    expect(retries).toBeLessThan(50);
    expect(FakeWebSocket.instances.length).toBe(retries + 1); // the initial socket plus its retries
    expect(lost.length).toBe(1);
  });

  it('refunds the budget for a connection that stayed up, so a real recovery can retry again', () => {
    const budget = (() => {
      const probe = new WebSocketSyncAdapter('wss://x/ws', 'room1');
      probe.connect();
      return retriesUntilExhausted();
    })();
    FakeWebSocket.instances = [];

    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1');
    adapter.connect();
    // Burn all but one of the attempts on quick flaps.
    for (let i = 0; i < budget - 1; i += 1) {
      flap(50);
      vi.advanceTimersByTime(120_000);
    }

    // A connection that holds for a real stretch counts as recovered and refunds the budget. Its
    // own close then spends the first attempt of the fresh budget.
    flap(30_000);
    vi.advanceTimersByTime(120_000);

    // So the full budget minus that one is available again — proof the refund restored a budget
    // rather than removing the limit.
    expect(retriesUntilExhausted()).toBe(budget - 1);
  });

  it('backs the retry delay off instead of holding a fixed 3s', () => {
    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1');
    adapter.connect();

    const delays = [];
    for (let i = 0; i < 4; i += 1) {
      const before = FakeWebSocket.instances.length;
      flap(50);
      // Walk forward in small steps to find when the next socket actually appears.
      let waited = 0;
      while (FakeWebSocket.instances.length === before && waited < 120_000) {
        vi.advanceTimersByTime(100);
        waited += 100;
      }
      delays.push(waited);
    }

    // 3s → 6s → 12s → 24s, each plus up to 1s of jitter.
    expect(delays[0]).toBeGreaterThanOrEqual(3_000);
    expect(delays[0]).toBeLessThan(4_100);
    expect(delays[1]).toBeGreaterThanOrEqual(6_000);
    expect(delays[2]).toBeGreaterThanOrEqual(12_000);
    expect(delays[3]).toBeGreaterThanOrEqual(24_000);
    for (let i = 1; i < delays.length; i += 1) expect(delays[i]).toBeGreaterThan(delays[i - 1]);
  });

  it('an explicit connect() after giving up starts from a full budget again', () => {
    const adapter = new WebSocketSyncAdapter('wss://x/ws', 'room1');
    adapter.connect();
    const budget = retriesUntilExhausted();
    const exhausted = FakeWebSocket.instances.length;

    adapter.connect(); // the user toggling sync back on
    expect(FakeWebSocket.instances.length).toBe(exhausted + 1);
    expect(retriesUntilExhausted()).toBe(budget);
  });
});
