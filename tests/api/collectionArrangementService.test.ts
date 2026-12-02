/**
 * What a read of a person's own arrangement ANSWERS, not just what it returns.
 *
 * The distinction the whole mirror rests on: "you have never arranged this collection" and "the
 * read did not get through" are opposite facts. The first is authoritative — fall back to the
 * collection's own arrangement, and clear anything kept on disk. The second means change nothing.
 * Collapsed together, one flaky boot looks exactly like somebody choosing to go back to the
 * collection's arrangement, and the copy kept for a boot with no network is destroyed by it.
 */
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

/** What the fakes recorded, read field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- recorded calls, read loosely
type Recorded = Record<string, any>;

import { fetchJsonFromApi } from '../../src/api/httpClient';
import {
  READ_OUTCOME,
  resetConfigurationMirror,
  beginConfigurationOperation,
  configurationEpoch,
  isConfigurationEpochCurrent,
} from '../../src/config/configurationMirror';

const pack = vi.hoisted(() => ({ reads: [] as Record<string, unknown>[], mirrored: [] as unknown[] }));

vi.mock('../../src/api/httpClient', () => ({ fetchJsonFromApi: vi.fn() }));
vi.mock('../../src/auth/viewerAuth', () => ({ resolveViewerAuth: vi.fn(async () => ({ authToken: 'tok' })) }));

// The pack itself is exercised by its own tests; here it stands in as a recorder, so what this
// service SAYS about each response is visible rather than buried in a mirror write.
vi.mock('../../src/config/configurationMirror', () => ({
  CONFIGURATION_KINDS: { ARRANGEMENT: 'collection-arrangement' },
  READ_OUTCOME: {
    NETWORK: 'network', ABSENT: 'absent', UNAVAILABLE: 'unavailable',
    UNAUTHORIZED: 'unauthorized', ABORTED: 'aborted', INVALID_RESPONSE: 'invalid-response',
  },
  beginConfigurationOperation: vi.fn(async () => ({ epoch: 1, ownerKey: 'owner' })),
  configurationEpoch: vi.fn(() => 1),
  isConfigurationEpochCurrent: vi.fn(() => true),
  mirrorAccepted: vi.fn(async (entry: unknown) => { pack.mirrored.push(entry); return true; }),
  readThrough: vi.fn(async ({ read }) => {
    const answer = await read();
    pack.reads.push(answer);
    return { value: answer.outcome === 'network' ? answer.value : null };
  }),
  resetConfigurationMirror: vi.fn(),
}));

const {
  readCollectionArrangement,
  saveCollectionArrangement,
  forgetCollectionArrangement,
} = await import('../../src/api/collectionArrangementService');

const response = (status: number, body: unknown, ok = status < 400) => ({
  ok,
  status,
  json: vi.fn().mockResolvedValue(body),
});

const lastOutcome = () => pack.reads.at(-1)?.outcome;

beforeEach(() => {
  vi.clearAllMocks();
  (configurationEpoch as unknown as Mock).mockImplementation(() => 1);
  (isConfigurationEpochCurrent as unknown as Mock).mockImplementation(() => true);
  (beginConfigurationOperation as unknown as Mock).mockImplementation(async () => ({ epoch: 1, ownerKey: 'owner' }));
  pack.reads = [];
  pack.mirrored = [];
  resetConfigurationMirror();
});

describe('what a read says it found', () => {
  it('a stored arrangement is a NETWORK answer carrying the layout', async () => {
    const layout = { subtype: 2, order: ['item-a', null] };
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue(response(200, { arrangement: { layout, updatedAt: 'stamp' } }));

    expect(await readCollectionArrangement('col-1')).toEqual(layout);
    expect(lastOutcome()).toBe(READ_OUTCOME.NETWORK);
    expect(fetchJsonFromApi).toHaveBeenCalledWith(
      '/me/users/configurations/collection-arrangement/col-1',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('never having arranged it is ABSENT — an answer, not a failure', async () => {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue(response(200, { arrangement: null }));

    expect(await readCollectionArrangement('col-1')).toBe(null);
    // Authoritative: it is what clears a row kept from before, so a deleted arrangement cannot
    // resurrect itself off disk on every later boot.
    expect(lastOutcome()).toBe(READ_OUTCOME.ABSENT);
  });

  it('a collection that is gone or no longer visible is ABSENT too', async () => {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue(response(404, {}, false));

    expect(await readCollectionArrangement('col-1')).toBe(null);
    expect(lastOutcome()).toBe(READ_OUTCOME.ABSENT);
  });

  it('no network is UNAVAILABLE, which must never clear what is kept on disk', async () => {
    (fetchJsonFromApi as unknown as Mock).mockRejectedValue(new Error('offline'));

    expect(await readCollectionArrangement('col-1')).toBe(null);
    expect(lastOutcome()).toBe(READ_OUTCOME.UNAVAILABLE);
  });

  it('a server error is UNAVAILABLE, not an empty arrangement', async () => {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue(response(500, {}, false));

    await readCollectionArrangement('col-1');
    expect(lastOutcome()).toBe(READ_OUTCOME.UNAVAILABLE);
  });

  it('an unconfirmed identity is UNAUTHORIZED — account state is not served to it', async () => {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue(response(401, {}, false));

    await readCollectionArrangement('col-1');
    expect(lastOutcome()).toBe(READ_OUTCOME.UNAUTHORIZED);
  });

  it('a body that will not parse never passes for an empty arrangement', async () => {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue({
      ok: true, status: 200, json: vi.fn().mockRejectedValue(new SyntaxError('nope')),
    });

    await readCollectionArrangement('col-1');
    expect(lastOutcome()).toBe(READ_OUTCOME.INVALID_RESPONSE);
  });

  it('a cancelled read is ABORTED, which is a fact about the caller and not about the data', async () => {
    const aborted = new Error('cancelled');
    aborted.name = 'AbortError';
    (fetchJsonFromApi as unknown as Mock).mockRejectedValue(aborted);

    await readCollectionArrangement('col-1');
    expect(lastOutcome()).toBe(READ_OUTCOME.ABORTED);
  });
});

describe('a different person arriving on the same page', () => {
  /** Make the page belong to `epoch` from now on, the way `resetConfigurationMirror` does. */
  function becomePerson(epoch: number) {
    (configurationEpoch as unknown as Mock).mockImplementation(() => epoch);
    (isConfigurationEpochCurrent as unknown as Mock).mockImplementation((e) => e === epoch);
    (beginConfigurationOperation as unknown as Mock).mockImplementation(async () => ({ epoch, ownerKey: `owner-${epoch}` }));
  }
  const stored = (layout: Recorded, rev: number) =>
    response(200, { success: true, applied: true, rev, arrangement: { layout: { ...layout, rev } } });

  it("never measures the next person's save against the previous person's arrangement", async () => {
    // A personal arrangement is a different document for each person. Someone who signs out and
    // someone who signs in on the same page must not have their first save sent as a delta against
    // what the first person confirmed — for them it is a base that does not exist.
    becomePerson(1);
    const layout = { subtype: 2, order: ['item-a', null], entryOrder: ['item-a', 'item-b'] };
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue(stored(layout, 1));
    await saveCollectionArrangement('col-switch', layout);

    becomePerson(2);
    (fetchJsonFromApi as unknown as Mock).mockClear();
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue(stored({ ...layout, splitY: 0.4 }, 1));
    await saveCollectionArrangement('col-switch', { ...layout, splitY: 0.4 });

    const [, options] = (fetchJsonFromApi as unknown as Mock).mock.calls.at(-1)!;
    expect(options.method).toBe('PUT');
    expect(options.body.layout).toMatchObject({ order: ['item-a', null], entryOrder: ['item-a', 'item-b'] });
  });

  it("never re-issues a write once somebody else has arrived — it would file one person's arrangement on another's account", async () => {
    becomePerson(1);
    const layout = { subtype: 2, order: ['item-a', null] };

    // The answer for person 1 lands after person 2 has arrived, and says "you were behind". A
    // correction sent now would carry person 1's arrangement under person 2's bearer.
    (fetchJsonFromApi as unknown as Mock).mockImplementationOnce(async () => {
      becomePerson(2);
      return response(200, { success: true, applied: false, rev: 50 });
    });

    expect(await saveCollectionArrangement('col-late', layout)).toBe(false);
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
    expect(pack.mirrored).toEqual([]);
  });

  it('keeps nothing from an answer that lands after the person has changed', async () => {
    becomePerson(1);
    const layout = { subtype: 2, order: ['item-a', null] };
    (fetchJsonFromApi as unknown as Mock).mockImplementationOnce(async () => {
      becomePerson(2);
      return stored(layout, 1);
    });

    expect(await saveCollectionArrangement('col-late-ok', layout)).toBe(false);
    expect(pack.mirrored).toEqual([]);
  });
});

describe('writing, and keeping the offline copy in step', () => {
  it('an accepted save is mirrored, because nothing GETs after a PUT', async () => {
    const layout = { subtype: 2, order: ['item-a', null] };
    // The server answers with the arrangement AS STORED, and that — not what this side believed it
    // sent — is what the mirror keeps. A boot with no network reads the mirror, so a value the
    // server never held would be worse there than none.
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue(
      response(200, { success: true, applied: true, rev: 1, arrangement: { layout: { ...layout, rev: 1 } } }),
    );

    expect(await saveCollectionArrangement('col-1', layout)).toBe(true);
    expect(fetchJsonFromApi).toHaveBeenCalledWith(
      '/me/users/configurations/collection-arrangement/col-1',
      expect.objectContaining({
        // The whole arrangement, plus the revision that orders it against a save still in flight.
        // A whole arrangement is a PUT; only a delta is a PATCH.
        method: 'PUT',
        body: { layout: { ...layout, rev: expect.any(Number) } },
      }),
    );
    expect(pack.mirrored.at(-1)).toMatchObject({ resourceKey: 'col-1', value: { ...layout, rev: 1 } });
  });

  it('a save the server refused is not mirrored', async () => {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue(response(403, {}, false));

    expect(await saveCollectionArrangement('col-1', { order: ['item-a'] })).toBe(false);
    expect(pack.mirrored).toEqual([]);
  });

  it('the leaving path issues the request with keepalive and awaits nothing first', async () => {
    // A request still sitting in a microtask when the document unloads is simply dropped, and
    // `keepalive` cannot save a request that was never issued — so the bearer and the mirror are
    // what get given up, not the write.
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue(response(200, { success: true }));

    expect(await saveCollectionArrangement('col-1', { order: ['item-a'] }, { immediate: true })).toBe(true);
    expect(fetchJsonFromApi).toHaveBeenCalledWith(
      '/me/users/configurations/collection-arrangement/col-1',
      expect.objectContaining({ method: 'PUT', keepalive: true, authToken: null }),
    );
    expect(pack.mirrored).toEqual([]);
  });

  it('forgetting an arrangement mirrors the absence, so a boot with no network cannot restore it', async () => {
    (fetchJsonFromApi as unknown as Mock).mockResolvedValue(response(200, { success: true }));

    expect(await forgetCollectionArrangement('col-1')).toBe(true);
    expect(fetchJsonFromApi).toHaveBeenCalledWith(
      '/me/users/configurations/collection-arrangement/col-1',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(pack.mirrored.at(-1)).toMatchObject({ resourceKey: 'col-1', value: null });
  });
});
