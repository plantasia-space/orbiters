// @vitest-environment jsdom
/**
 * `persistQueueOrder` — the queue write-back, shared by the rail's drag-reorder and its removal.
 *
 * A reorder is a stream of intermediate orders, so it debounces and only the last one is written. A
 * REMOVAL is one discrete act the user has already been told is done, so it writes immediately and with
 * `keepalive` — the moment someone takes the last track out is the moment they are most likely to
 * close the tab, and a pending debounce would simply be lost.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** What the fakes recorded, read field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- recorded calls, read loosely
type Recorded = Record<string, any>;
const calls: Recorded[] = [];
vi.mock('../../src/api/httpClient', () => ({
  fetchJsonFromApi: vi.fn(async (path, options) => {
    calls.push({ path, options, body: options.body ? JSON.parse(options.body) : null });
    return { ok: true, status: 200, json: async () => ({}) };
  }),
  resolveApiBase: vi.fn(() => 'https://api.test/v1'),
}));
vi.mock('../../src/auth/viewerAuth', () => ({
  resolveViewerAuth: vi.fn(async () => ({ authToken: 'session-token' })),
}));

import { persistQueueOrder } from '../../src/api/queueDataService';

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  calls.length = 0;
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('persistQueueOrder — when it writes', () => {
  it('debounces a reorder', async () => {
    persistQueueOrder(['a', 'b']);
    persistQueueOrder(['b', 'a']);
    await settle();
    expect(calls).toHaveLength(0); // nothing yet — the drag is still settling

    vi.advanceTimersByTime(1600);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0].body.trackIds).toEqual(['b', 'a']); // only the LAST order is written
  });

  it('writes a removal at once, with keepalive so a closing tab cannot lose it', async () => {
    persistQueueOrder(['a'], { immediate: true });
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0].options.method).toBe('PUT');
    expect(calls[0].path).toBe('/me/users/queue');
    expect(calls[0].options.keepalive).toBe(true);
  });
});

describe('persistQueueOrder — the empty queue', () => {
  it('refuses an empty list by default (a boot race must never wipe the queue)', async () => {
    persistQueueOrder([]);
    vi.advanceTimersByTime(1600);
    await settle();
    expect(calls).toHaveLength(0);
  });

  it('writes an empty list when the caller says it means it, with a null currentTrackId', async () => {
    persistQueueOrder([], { allowEmpty: true, immediate: true });
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0].body.trackIds).toEqual([]);
    // Explicitly null, never undefined — JSON drops undefined, leaving the server holding a
    // currentTrackId the queue no longer has.
    expect(calls[0].body).toHaveProperty('currentTrackId', null);
  });
});

describe('persistQueueOrder — which track is current afterwards', () => {
  it('prefers the track that FOLLOWED a removed current, not the head of the list', async () => {
    // Removing the playing track: another device resuming should carry on where this one is going,
    // rather than being sent back to the start of the queue.
    persistQueueOrder(['head', 'follower'], { immediate: true, preferredCurrentTrackId: 'follower' });
    await settle();
    expect(calls[0].body.currentTrackId).toBe('follower');
  });

  it('falls back to the head when the preferred track is not in the new list', async () => {
    persistQueueOrder(['head', 'other'], { immediate: true, preferredCurrentTrackId: 'gone' });
    await settle();
    expect(calls[0].body.currentTrackId).toBe('head');
  });
});
