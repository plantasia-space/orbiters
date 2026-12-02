// @vitest-environment jsdom
/**
 * The collection layout's two halves, pinned so they cannot drift apart again.
 *
 * They already had: the write sent `order`/`entryOrder` to a stub that dropped them, and the read
 * discarded those same two fields before anyone could look at them. Every field written is read here
 * and every field read is written, which is the property that was missing.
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

import { saveCollectionLayout, normalizeCollectionPayload } from '../../src/api/collectionDataService';

beforeEach(() => {
  calls.length = 0;
  nextResponse = { ok: true, status: 200, json: async () => ({ success: true }) };
});

describe('saveCollectionLayout — the write', () => {
  it('PUTs the arrangement to the collection layout endpoint', async () => {
    const layout = { order: ['item-b', null, 'item-a'], entryOrder: ['item-a', 'item-b'] };
    await expect(saveCollectionLayout('col-1', layout)).resolves.toBe(true);

    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe('/collections/col-1/layout');
    expect(calls[0].options.method).toBe('PUT');
    // The whole arrangement, plus the revision that orders it against a save still in flight. The
    // first write of a session is always the whole thing — see `arrangementRevisions.ts` — and a
    // whole arrangement is a PUT; only a delta is a PATCH.
    expect(calls[0].options.body.layout).toEqual({ ...layout, rev: expect.any(Number) });
    expect(calls[0].options.authToken).toBe('session-token');
  });

  it('sends the stage holes as they are — a hole is a stage left empty, not a missing card', () => {
    return saveCollectionLayout('col-1', { order: [null, 'item-a'] }).then(() => {
      expect(calls[0].options.body.layout.order).toEqual([null, 'item-a']);
    });
  });

  it('carries no room-grant header: a read grant over someone else’s pool is not licence to rearrange it', async () => {
    await saveCollectionLayout('col-1', { order: [] });
    expect(calls[0].options.headers).toBeUndefined();
  });

  it('on the LEAVING path uses keepalive and issues the request without awaiting a bearer', async () => {
    // A request still waiting on `resolveViewerAuth` when the document unloads is dropped, and
    // keepalive cannot rescue a request that was never issued. The session cookie authenticates it.
    await saveCollectionLayout('col-1', { order: ['item-a'] }, { immediate: true });
    expect(calls[0].options.keepalive).toBe(true);
    expect(calls[0].options.authToken).toBeNull();
  });

  it('on the ordinary path sends the bearer and does not ask for keepalive', async () => {
    await saveCollectionLayout('col-1', { order: ['item-a'] });
    expect(calls[0].options.keepalive).toBe(false);
    expect(calls[0].options.authToken).toBe('session-token');
  });

  it('refuses without a collection id rather than writing to a guessed path', async () => {
    await expect(saveCollectionLayout('', { order: [] })).rejects.toThrow(/collectionId is required/);
    expect(calls).toHaveLength(0);
  });

  it('throws with the status on a refusal, so the caller can tell a denial from a network blip', async () => {
    nextResponse = { ok: false, status: 403, json: async () => ({ code: 'FORBIDDEN' }) };
    await expect(saveCollectionLayout('col-1', { order: [] })).rejects.toMatchObject({ status: 403 });
  });
});

describe('the read side keeps what the write side sends', () => {
  const read = (layout: object) => normalizeCollectionPayload({ collection: { id: 'col-1', layout } }).layout!;

  it('carries order and entryOrder through instead of dropping them', () => {
    expect(read({ order: ['item-a', null, 'item-b'], entryOrder: ['item-b', 'item-a'] })).toMatchObject({
      order: ['item-a', null, 'item-b'],
      entryOrder: ['item-b', 'item-a'],
    });
  });

  it('keeps the split ratios and focus it always kept', () => {
    expect(read({ subtype: 3, splitY: 0.5, splitXPrimary: 0.4, splitXSecondary: 0.6, focusedIndex: 2 })).toMatchObject({
      subtype: 3,
      splitY: 0.5,
      splitXPrimary: 0.4,
      splitXSecondary: 0.6,
      focusedIndex: 2,
    });
  });

  it('normalizes an unusable stage entry to a hole rather than to a card that cannot exist', () => {
    expect(read({ order: ['item-a', '', 42, null] }).order).toEqual(['item-a', null, null, null]);
  });

  it('drops unusable rail entries outright — the rail is a list, not a set of positions', () => {
    expect(read({ entryOrder: ['item-a', '', null, 'item-b'] }).entryOrder).toEqual(['item-a', 'item-b']);
  });

  it('reads a collection with no saved arrangement as no layout', () => {
    expect(normalizeCollectionPayload({ collection: { id: 'col-1' } }).layout).toBeNull();
  });
});
