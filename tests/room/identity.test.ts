// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getRoomClientId,
  getRoomReclaimToken,
  adoptRoomIdentity,
  ensureRoomIdentity,
  resolveDisplayName,
} from '../../src/room/identity';
import { stateBag, tabBag } from '../../src/config/deviceStorage';

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe('room identity', () => {
  it('mints one stable per-tab client id and keeps it in the tab bag (sessionStorage)', () => {
    const id = getRoomClientId();
    expect(typeof id).toBe('string');
    expect(id.length).toBeGreaterThan(8);
    expect(getRoomClientId()).toBe(id); // stable across reads
    expect(tabBag.getItem('orbitersRoomClientId')).toBe(id);
    expect(JSON.parse(window.sessionStorage.getItem('orbiters.tab') ?? '{}').orbitersRoomClientId).toBe(id);
  });

  it('has no reclaim token before the first register ack', () => {
    expect(getRoomReclaimToken()).toBeNull();
  });

  it('adoptRoomIdentity persists the server-minted token next to the clientId (same tab reclaim)', () => {
    const original = getRoomClientId();
    adoptRoomIdentity({ clientId: original, reclaimToken: 'tok-1' });
    expect(getRoomReclaimToken()).toBe('tok-1');
    expect(tabBag.getItem('orbitersRoomReclaimToken')).toBe('tok-1');
    expect(getRoomClientId()).toBe(original); // unchanged when the ack confirms the claim
  });

  it('adoptRoomIdentity switches to the EFFECTIVE clientId when a reclaim failed', () => {
    getRoomClientId(); // mint the original
    adoptRoomIdentity({ clientId: 'c-fresh-from-server', reclaimToken: 'tok-2' });
    expect(getRoomClientId()).toBe('c-fresh-from-server'); // the tab carries on as the new participant
    expect(getRoomReclaimToken()).toBe('tok-2');
  });

  it('adoptRoomIdentity ignores empty fields (partial acks cannot wipe identity)', () => {
    const original = getRoomClientId();
    adoptRoomIdentity({ clientId: original, reclaimToken: 'tok-3' });
    adoptRoomIdentity({});
    adoptRoomIdentity({ clientId: '', reclaimToken: '' });
    expect(getRoomClientId()).toBe(original);
    expect(getRoomReclaimToken()).toBe('tok-3');
  });

  it('storage loss after adoption falls back to the ADOPTED pair, not a fresh mint', () => {
    // id and token must move together: a fresh minted id next to the old token would fail every
    // reclaim, so the memory fallback mirrors each adoption even while storage works.
    adoptRoomIdentity({ clientId: 'c-adopted', reclaimToken: 'tok-4' });
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    try {
      expect(getRoomClientId()).toBe('c-adopted');
      expect(getRoomReclaimToken()).toBe('tok-4');
    } finally {
      spy.mockRestore();
    }
  });

  it('always resolves a sendable display name (relay seats nameless registers as spectators)', () => {
    const fallback = resolveDisplayName('abcd-1234');
    expect(fallback).toBe('xPlorer-abcd');
  });
});

describe('room identity — browser-restart survival (per-room localStorage copy)', () => {
  const ROOM = 'room-restart';
  const MAP_KEY = 'orbitersRoomIdentities';

  const readMap = () => JSON.parse(stateBag.getItem(MAP_KEY) ?? '{}');

  it('adoptRoomIdentity with a roomId mirrors the effective pair into localStorage', () => {
    adoptRoomIdentity({ clientId: 'c-restart', reclaimToken: 'tok-r' }, ROOM);
    const entry = readMap()[ROOM];
    expect(entry.clientId).toBe('c-restart');
    expect(entry.reclaimToken).toBe('tok-r');
    expect(typeof entry.savedAt).toBe('number');
  });

  it('writes no restart copy while the pair is incomplete (nothing reclaimable without the token)', () => {
    adoptRoomIdentity({ clientId: 'c-token-less' }, ROOM);
    expect(readMap()[ROOM]).toBeUndefined();
  });

  it('restart simulation: empty sessionStorage + primed localStorage adopts the saved identity', async () => {
    adoptRoomIdentity({ clientId: 'c-restart', reclaimToken: 'tok-r' }, ROOM);
    window.sessionStorage.clear(); // the browser restarted — per-tab identity is gone
    const id = await ensureRoomIdentity(ROOM);
    expect(id).toBe('c-restart');
    expect(tabBag.getItem('orbitersRoomClientId')).toBe('c-restart');
    expect(tabBag.getItem('orbitersRoomReclaimToken')).toBe('tok-r');
  });

  it('sessionStorage stays the primary store — a live per-tab identity is never overridden', async () => {
    adoptRoomIdentity({ clientId: 'c-saved', reclaimToken: 'tok-s' }, ROOM);
    tabBag.setItem('orbitersRoomClientId', 'c-tab');
    const id = await ensureRoomIdentity(ROOM);
    expect(id).toBe('c-tab');
    expect(tabBag.getItem('orbitersRoomClientId')).toBe('c-tab');
  });

  it('a second live tab (identity Web Lock held elsewhere) falls back to a fresh identity', async () => {
    adoptRoomIdentity({ clientId: 'c-held', reclaimToken: 'tok-h' }, ROOM);
    window.sessionStorage.clear();
    // Another tab of this browser holds the identity's lock: ifAvailable yields no lock.
    Object.defineProperty(window.navigator, 'locks', {
      configurable: true,
      value: { request: vi.fn(async (_name, _opts, cb) => { await cb(null); }) },
    });
    try {
      const id = await ensureRoomIdentity(ROOM);
      expect(id).not.toBe('c-held'); // the live member is never contested
      expect(tabBag.getItem('orbitersRoomClientId')).toBe(id);
      expect(tabBag.getItem('orbitersRoomReclaimToken')).toBeNull(); // no adopted token
    } finally {
      delete (window.navigator as { locks?: unknown }).locks;
    }
  });

  it('an available identity Web Lock is taken and the saved identity adopted', async () => {
    adoptRoomIdentity({ clientId: 'c-free', reclaimToken: 'tok-f' }, ROOM);
    window.sessionStorage.clear();
    Object.defineProperty(window.navigator, 'locks', {
      configurable: true,
      value: { request: vi.fn((name, _opts, cb) => { cb({ name }); return Promise.resolve(); }) },
    });
    try {
      const id = await ensureRoomIdentity(ROOM);
      expect(id).toBe('c-free');
      expect(window.navigator.locks.request).toHaveBeenCalledWith(
        'orbitersRoomIdentity:c-free',
        { ifAvailable: true },
        expect.any(Function),
      );
    } finally {
      delete (window.navigator as { locks?: unknown }).locks;
    }
  });

  it('expires stale entries (older than the server identity sweep) instead of adopting them', async () => {
    const stale = { clientId: 'c-old', reclaimToken: 'tok-old', savedAt: Date.now() - 25 * 60 * 60 * 1000 };
    stateBag.setItem(MAP_KEY, JSON.stringify({ [ROOM]: stale }));
    window.sessionStorage.clear();
    const id = await ensureRoomIdentity(ROOM);
    expect(id).not.toBe('c-old'); // a swept binding cannot reclaim anything — fresh identity
    expect(readMap()[ROOM]).toBeUndefined(); // pruned
  });

  it('a later adoption for the same room refreshes the restart copy (savedAt moves forward)', () => {
    adoptRoomIdentity({ clientId: 'c-1', reclaimToken: 'tok-1' }, ROOM);
    const first = readMap()[ROOM];
    adoptRoomIdentity({ clientId: 'c-2', reclaimToken: 'tok-2' }, ROOM);
    const second = readMap()[ROOM];
    expect(second.clientId).toBe('c-2');
    expect(second.savedAt).toBeGreaterThanOrEqual(first.savedAt);
  });
});
