// @vitest-environment jsdom
/**
 * `removeCollectionItem` — the authed write behind the card rail's "Remove from collection".
 *
 * It reuses root's existing endpoint rather than inventing a flow: `PATCH /collections/{id}/items` with
 * `{ action: 'remove', itemId }`. These lock the parts that would silently remove the WRONG thing (or
 * nothing) if they drifted: the method + path + payload, the item-id guard, and the deliberate ABSENCE
 * of the room-grant header — a grant is a read grant over someone else's pool, not a licence to edit it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

/** What the fakes recorded, read field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- recorded calls, read loosely
type Recorded = Record<string, any>;
const calls: Recorded[] = [];
let nextResponse: { ok: boolean; status: number; json: () => Promise<unknown> } = { ok: true, status: 200, json: async () => ({ success: true }) };

vi.mock('../../src/api/httpClient', () => ({
  fetchJsonFromApi: vi.fn(async (path, options) => {
    calls.push({ path, options });
    return nextResponse;
  }),
  resolveApiBase: vi.fn(() => 'https://api.test/v1'),
}));

vi.mock('../../src/auth/viewerAuth', () => ({
  resolveViewerAuth: vi.fn(async () => ({ authToken: 'session-token' })),
}));

import { removeCollectionItem, normalizeCollectionPayload } from '../../src/api/collectionDataService';
import { resetRoomGrantCache } from '../../src/room/roomGrant';

function setSearch(url: string) {
  window.history.replaceState({}, '', url);
  resetRoomGrantCache();
}

beforeEach(() => {
  calls.length = 0;
  nextResponse = { ok: true, status: 200, json: async () => ({ success: true }) };
  setSearch('/');
});

describe('removeCollectionItem — the request', () => {
  it('PATCHes the collection items endpoint with the remove action and the ITEM id', async () => {
    await expect(removeCollectionItem('col-1', 'item-9')).resolves.toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe('/collections/col-1/items');
    expect(calls[0].options.method).toBe('PATCH');
    expect(calls[0].options.body).toEqual({ action: 'remove', itemId: 'item-9' });
    expect(calls[0].options.authToken).toBe('session-token');
  });

  it('sends NO room-grant header, even booted with a grant — a read grant is not an edit grant', async () => {
    setSearch('/?room=r1&grant=g-abc');
    await removeCollectionItem('col-1', 'item-9');
    const headers = calls[0].options.headers || {};
    expect(headers['x-room-grant']).toBeUndefined();
  });

  it('requires both ids — a missing item id never becomes a guessed request', async () => {
    await expect(removeCollectionItem('', 'item-9')).rejects.toThrow(/collectionId/);
    await expect(removeCollectionItem('col-1', '')).rejects.toThrow(/itemId/);
    await expect(removeCollectionItem('col-1', null as never)).rejects.toThrow(/itemId/);
    expect(calls).toHaveLength(0);
  });
});

describe('removeCollectionItem — failure', () => {
  it("surfaces mycelium's own code so the caller can tell 'not allowed' from 'already gone'", async () => {
    nextResponse = { ok: false, status: 403, json: async () => ({ code: 'FORBIDDEN' }) };
    await expect(removeCollectionItem('col-1', 'item-9')).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
  });

  it('falls back to a generic code when the body carries none', async () => {
    nextResponse = { ok: false, status: 500, json: async () => ({}) };
    await expect(removeCollectionItem('col-1', 'item-9')).rejects.toMatchObject({
      status: 500,
      code: 'remove-failed',
    });
  });

  it('never INFERS "the item was already gone" from a bare 404', async () => {
    // The caller treats ITEM_NOT_FOUND as success (the item is not in the collection, which is what was
    // asked). A bare 404 is just as likely an undeployed route or a deleted collection, so synthesizing
    // the code from the status would report removals that never happened.
    nextResponse = { ok: false, status: 404, json: async () => ({}) };
    await expect(removeCollectionItem('col-1', 'item-9')).rejects.toMatchObject({
      status: 404,
      code: 'remove-failed',
    });
  });

  it('passes ITEM_NOT_FOUND through when the BODY says so', async () => {
    nextResponse = { ok: false, status: 404, json: async () => ({ code: 'ITEM_NOT_FOUND' }) };
    await expect(removeCollectionItem('col-1', 'item-9')).rejects.toMatchObject({
      status: 404,
      code: 'ITEM_NOT_FOUND',
    });
  });
});

describe('roster entries carry the item id the removal writes with', () => {
  it('exposes itemId alongside voiceId', () => {
    const data = normalizeCollectionPayload({
      collection: {
        _id: 'col-1',
        items: [
          {
            id: 'citem-1',
            entityType: 'track',
            entityId: 'track-abc',
            entity: { miniCard: { entityType: 'track', title: 'Song', artists: [] } },
          },
        ],
      },
    });
    expect(data.roster[0]).toMatchObject({ voiceId: 'citem-1', itemId: 'citem-1', trackId: 'track-abc' });
  });

  it("prefers _id over id, matching root's own precedence", () => {
    // A payload can carry both: `_id` is the Mongo ITEM id, while `id` may be the entity id. Reading
    // `id` first would send the wrong id to the remove endpoint.
    const data = normalizeCollectionPayload({
      collection: {
        _id: 'col-1',
        items: [
          {
            _id: 'real-item-id',
            id: 'entity-id-lookalike',
            entityType: 'track',
            entityId: 'track-abc',
            entity: { miniCard: { entityType: 'track', title: 'Song', artists: [] } },
          },
        ],
      },
    });
    expect(data.roster[0].itemId).toBe('real-item-id');
  });

  it('leaves itemId NULL when the entry has no collection item behind it (URL descriptor)', () => {
    // Here `voiceId` falls back to the ENTITY id. Removing by that fallback would ask mycelium to
    // delete an item that does not exist, so the two fields must not be conflated.
    const data = normalizeCollectionPayload({
      collection: { _id: 'col-1', items: [{ entityType: 'track', entityId: 'track-abc', miniCard: { title: 'Song' } }] },
    });
    expect(data.roster[0].voiceId).toBe('track-abc');
    expect(data.roster[0].itemId).toBeNull();
  });
});
