// @vitest-environment jsdom
/**
 * The room-grant header rides the shared release-load seam (`fetchReleaseFromApi` — the
 * track/orbiter/world release loads) AND the collection load a room boots from. Present only when
 * the boot URL carries `?grant=`; absent (byte-identical request) otherwise.
 *
 * The collection load matters as much as the release loads: it is what produces the card pool, and
 * without the grant each participant would build that pool from their own permissions and end up in
 * a different room.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const calls: { path: string; options: { headers?: Record<string, string> } }[] = [];
vi.mock('../../src/api/httpClient', () => ({
  fetchJsonFromApi: vi.fn(async (path: string, options: { headers?: Record<string, string> }) => {
    calls.push({ path, options });
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, release: { version: 1 }, collection: { items: [] } }),
    };
  }),
  resolveApiBase: vi.fn(() => 'https://api.test/v1'),
}));

import { fetchReleaseFromApi } from '../../src/api/dataManager/loaders';
import { fetchCollectionData } from '../../src/api/collectionDataService';
import { resetRoomGrantCache } from '../../src/room/roomGrant';

function setSearch(url: string) {
  window.history.replaceState({}, '', url);
  resetRoomGrantCache();
}

beforeEach(() => {
  calls.length = 0;
  setSearch('/');
});

describe('fetchReleaseFromApi — room grant header', () => {
  it('attaches x-room-grant when the boot URL carries a grant', async () => {
    setSearch('/?room=r1&grant=g-abc');
    await fetchReleaseFromApi('/tracks/t1/release', 'track');
    expect(calls).toHaveLength(1);
    expect(calls[0].options.headers).toMatchObject({ 'x-room-grant': 'g-abc' });
  });

  it('attaches NO grant header without the param (request byte-identical)', async () => {
    setSearch('/?room=r1');
    await fetchReleaseFromApi('/orbiters/o1/release', 'orbiter');
    const headers = calls[0].options.headers;
    expect(headers === undefined || !('x-room-grant' in headers)).toBe(true);
  });

  it('covers the world release load on the same seam', async () => {
    setSearch('/?grant=world-grant');
    await fetchReleaseFromApi('/entangled-worlds/w1/release', 'entangled world');
    expect(calls[0].options.headers).toMatchObject({ 'x-room-grant': 'world-grant' });
  });
});

describe('fetchCollectionData — room grant header', () => {
  it('presents the grant, so the backend answers with the ROOM card pool', async () => {
    setSearch('/?room=r1&grant=g-abc');
    await fetchCollectionData('507f1f77bcf86cd799439011');
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toContain('/public?hydrationLevel=1');
    expect(calls[0].options.headers).toMatchObject({ 'x-room-grant': 'g-abc' });
  });

  it('sends no grant header outside a room', async () => {
    setSearch('/');
    await fetchCollectionData('507f1f77bcf86cd799439011');
    expect(calls[0].options.headers).toEqual({});
  });
});
