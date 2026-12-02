// @vitest-environment jsdom
/**
 * A COLLECTION boot carries no `?multi=1` and no inline `?roster=`, so the plain multi gate never armed
 * the room client — the symptom this covers. In the DECK model the collection app publishes the fixed
 * deck count via the room-roster seam (decks start EMPTY, so the stage→voice map is empty at first), and
 * a `?collection=…&room=…` boot must build the ONE room socket and arm the room client with `voiceCount`
 * = that deck count (NEVER the roster/pool length). `ensureRoomClientArmed` does the same before any
 * voice exists, so a room can gather with empty decks. A boot with no room stays inert.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';

vi.mock('../../src/sync/adapters/WebSocketSyncAdapter', () => ({
  WebSocketSyncAdapter: vi.fn(function (this: Record<string, unknown>, url: string, room: string) {
    this.url = url;
    this.room = room;
    this.connect = vi.fn();
    this.sendRaw = vi.fn();
    this.onRawMessage = vi.fn(() => () => {});
  }),
}));
vi.mock('../../src/sync/adapters/BroadcastChannelAdapter', () => ({
  BroadcastChannelAdapter: vi.fn(function () {}),
}));
vi.mock('../../src/sync/sharedClock', () => ({
  initSharedClockPulse: vi.fn(() => ({ getState: () => null, dispose: vi.fn() })),
}));
vi.mock('../../src/sync/pulseClock', () => ({
  createLocalPulseClock: vi.fn(() => ({ getState: () => null, dispose: vi.fn() })),
}));
vi.mock('entangled-worlds-orbiters-shared/clock/track-metadata', () => ({
  resolveTrackBpmFromTrackData: () => 120,
}));
vi.mock('../../src/room/roomClient', () => ({
  initRoomClient: vi.fn(),
  disposeRoomClient: vi.fn(),
}));

const audioEngine = { transport: { getBpm: () => 120, Tone: null } } as unknown as AudioEngineAdapter;

async function load(search: string) {
  vi.resetModules();
  window.history.replaceState({}, '', `/${search}`);
  const { WebSocketSyncAdapter } = await import('../../src/sync/adapters/WebSocketSyncAdapter');
  const { initRoomClient } = await import('../../src/room/roomClient');
  const { syncCoordinator } = await import('../../src/sync/SyncCoordinator');
  vi.spyOn(syncCoordinator, 'init').mockImplementation(() => {});
  const { setRoomRoster, setRoomVoiceOrder, clearRoomRoster } = await import('../../src/room/roomRoster');
  const { initSync, ensureRoomClientArmed } = await import('../../src/sync/init');
  clearRoomRoster();
  return { initSync, ensureRoomClientArmed, WebSocketSyncAdapter, initRoomClient, setRoomRoster, setRoomVoiceOrder };
}

// The room client is armed on the SETTLED room identity (a browser restart adopts the room's saved
// clientId asynchronously), so the arm lands a microtask after the boot call returns.
const flushIdentity = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('initSync — collection room boot (deck model)', () => {
  it('arms the room client with the DECK count as the mint shape, decks starting empty', async () => {
    const { initSync, WebSocketSyncAdapter, initRoomClient, setRoomRoster } =
      await load('?collection=col-1&room=rm-1&grant=g1&players=2&decks=2&create=1');
    // The collection app published the fixed deck count; decks are empty (no voice booted yet).
    setRoomRoster({ deckCount: 2, voiceOrder: [] });

    initSync(audioEngine, {}, null);

    // ONE room socket for the tab, opened on the minted room id.
    expect(WebSocketSyncAdapter).toHaveBeenCalledTimes(1);
    expect(vi.mocked(WebSocketSyncAdapter).mock.calls[0][1]).toBe('rm-1');

    await flushIdentity();
    expect(initRoomClient).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(initRoomClient).mock.calls[0][0];
    expect(arg.roomId).toBe('rm-1');
    // The mint shape's voice count is the DECK count, not the pool size — and never a hardcoded number.
    expect(arg.voiceCount).toBe(2);
    // Decks start empty: the wire map is empty at arm time (republished live as decks load).
    expect(arg.voiceOrder).toEqual([]);
    expect(arg.create).toMatchObject({ players: 2, grantId: 'g1' });
    expect(typeof arg.create!.rosterUrl).toBe('string');
    // The canonical share link drops the one-shot create flag.
    expect(arg.create!.rosterUrl).not.toContain('create=');
  });

  it('ensureRoomClientArmed arms the room BEFORE any voice exists (empty-deck gathering)', async () => {
    const { ensureRoomClientArmed, WebSocketSyncAdapter, initRoomClient, setRoomRoster } =
      await load('?collection=col-1&room=rm-1&grant=g1&players=2&decks=4');
    setRoomRoster({ deckCount: 4, voiceOrder: [] });

    ensureRoomClientArmed(); // no audio engine, no voice — just presence

    expect(WebSocketSyncAdapter).toHaveBeenCalledTimes(1);
    await flushIdentity();
    expect(initRoomClient).toHaveBeenCalledTimes(1);
    expect(vi.mocked(initRoomClient).mock.calls[0][0].voiceCount).toBe(4);
    // A joiner (no create flag) only joins — no mint spec.
    expect(vi.mocked(initRoomClient).mock.calls[0][0].create).toBeNull();
  });

  it('N sibling voices share ONE socket and arm the room client ONCE', async () => {
    const { initSync, ensureRoomClientArmed, WebSocketSyncAdapter, initRoomClient, setRoomRoster } =
      await load('?collection=col-1&room=rm-1&decks=2');
    setRoomRoster({ deckCount: 2, voiceOrder: [] });

    ensureRoomClientArmed(); // collection boot arms first (empty decks)
    initSync(audioEngine, {}, null); // voice 1 — reuses the socket, builds the pulse
    initSync(audioEngine, {}, null); // voice 2 — reuses

    expect(WebSocketSyncAdapter).toHaveBeenCalledTimes(1);
    await flushIdentity();
    expect(initRoomClient).toHaveBeenCalledTimes(1);
  });

  it('a collection boot with NO room stays inert (no socket, no room client)', async () => {
    const { initSync, WebSocketSyncAdapter, initRoomClient } = await load('?collection=col-1');
    // No room-roster is published for a plain collection boot.
    initSync(audioEngine, {}, null);
    await flushIdentity();
    expect(WebSocketSyncAdapter).not.toHaveBeenCalled();
    expect(initRoomClient).not.toHaveBeenCalled();
  });
});
