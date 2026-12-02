/**
 * @file sync/adapters/WebSocketSyncAdapterTransport.ts
 * @description A `ConnectTransport` (the seam ConnectRelay talks to) backed by an
 * EXISTING WebSocketSyncAdapter, so the shared clock rides the SAME Connect socket the app
 * already holds (one client = one Connect peer) instead of opening a second connection the way
 * WsConnectTransport does (that one opens its own dedicated socket and has no caller in the app).
 *
 * It bridges the three-method ConnectTransport contract onto the adapter's additive tee:
 *   send(message)  → adapter.sendRaw(message)     (buffers until the session join completes)
 *   onMessage(cb)  → adapter.onRawMessage(cb)      (every inbound parsed message; returns unsub)
 *   now()          → Date.now()                    (wall clock; ConnectRelay measures the offset)
 *
 * ConnectRelay owns the only RTT/offset loop on this socket (its ping/pong over the tee); the adapter
 * no longer runs one of its own (the pulse migration removed the conductor-timeline latency correction).
 */
import type { WebSocketSyncAdapter, SyncWireMessage } from './WebSocketSyncAdapter';

export class WebSocketSyncAdapterTransport {
  #adapter: WebSocketSyncAdapter;

  /** @param {WebSocketSyncAdapter} adapter */
  constructor(adapter: WebSocketSyncAdapter) {
    this.#adapter = adapter;
  }

  /** @param {unknown} message */
  send(message: object) {
    this.#adapter.sendRaw(message);
  }

  /**
   * @returns unsubscribe
   */
  onMessage(handler: (message: SyncWireMessage) => void): () => void {
    return this.#adapter.onRawMessage(handler);
  }

  /** @returns {number} local wall-clock time in ms */
  now(): number {
    return Date.now();
  }
}
