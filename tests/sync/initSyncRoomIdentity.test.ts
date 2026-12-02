// @vitest-environment jsdom
/**
 * The room adapter's register identity wiring: the getter-backed identity object composes the
 * user's explicit persisted name choice, the resolved account identity, and the generated guest
 * fallback — in that order — and hands the adapter the bounded resolution promise (`whenReady`)
 * so the first register waits for the account instead of racing it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';

vi.mock('../../src/sync/adapters/WebSocketSyncAdapter', () => ({
  WebSocketSyncAdapter: vi.fn(function (this: Record<string, unknown>, url: string, room: string, identity: unknown) {
    this.url = url;
    this.room = room;
    this.identity = identity;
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
vi.mock('../../src/room/authIdentity', () => ({
  getAuthRoomIdentity: vi.fn(() => null),
  resolveAuthRoomIdentity: vi.fn(() => Promise.resolve({ displayName: null, userId: null })),
  onAuthRoomIdentityUpgrade: vi.fn(() => () => {}),
}));

/** The getter-backed identity the room adapter is built with. */
type FakeIdentity = { displayName: string | null; userId: string | null; whenReady?: Promise<unknown> };

const audioEngine = { transport: { getBpm: () => 120, Tone: null } } as unknown as AudioEngineAdapter;

async function load(search: string) {
  vi.resetModules();
  window.history.replaceState({}, '', `/${search}`);
  const { WebSocketSyncAdapter } = await import('../../src/sync/adapters/WebSocketSyncAdapter');
  const authIdentity = await import('../../src/room/authIdentity');
  const { syncCoordinator } = await import('../../src/sync/SyncCoordinator');
  vi.spyOn(syncCoordinator, 'init').mockImplementation(() => {});
  const { initSync } = await import('../../src/sync/init');
  return { initSync, WebSocketSyncAdapter, authIdentity };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('buildRoomAdapter — register identity composition', () => {
  it('resolved account: displayName/userId read the auth identity, and whenReady is the resolution promise', async () => {
    const { initSync, WebSocketSyncAdapter, authIdentity } = await load('?room=orb');
    vi.mocked(authIdentity.getAuthRoomIdentity).mockReturnValue({ displayName: 'Bruna', userId: 'user-1' });
    initSync(audioEngine, {}, null);

    const identity = (vi.mocked(WebSocketSyncAdapter).mock.instances[0] as unknown as { identity: FakeIdentity }).identity;
    expect(identity.displayName).toBe('Bruna');
    expect(identity.userId).toBe('user-1');
    expect(typeof identity.whenReady?.then).toBe('function');
    expect(authIdentity.resolveAuthRoomIdentity).toHaveBeenCalledTimes(1);
  });

  it('guest fallback: with no account resolved, the generated handle rides and userId stays null', async () => {
    const { initSync, WebSocketSyncAdapter, authIdentity } = await load('?room=orb');
    vi.mocked(authIdentity.getAuthRoomIdentity).mockReturnValue({ displayName: null, userId: null });
    initSync(audioEngine, {}, null);

    const identity = (vi.mocked(WebSocketSyncAdapter).mock.instances[0] as unknown as { identity: FakeIdentity }).identity;
    expect(identity.displayName).toMatch(/^xPlorer-/);
    expect(identity.userId).toBeNull();
  });

  it('identity reads happen at SEND time: the auth landing between build and read is picked up', async () => {
    const { initSync, WebSocketSyncAdapter, authIdentity } = await load('?room=orb');
    vi.mocked(authIdentity.getAuthRoomIdentity).mockReturnValue(null); // still resolving at build time
    initSync(audioEngine, {}, null);

    const identity = (vi.mocked(WebSocketSyncAdapter).mock.instances[0] as unknown as { identity: FakeIdentity }).identity;
    expect(identity.displayName).toMatch(/^xPlorer-/);
    vi.mocked(authIdentity.getAuthRoomIdentity).mockReturnValue({ displayName: 'Bruna', userId: 'user-1' });
    expect(identity.displayName).toBe('Bruna');
    expect(identity.userId).toBe('user-1');
  });
});
