/**
 * The shared user-card cache.
 *
 * The point of this module is that a room looks each person up ONCE, however many surfaces want
 * to draw them. The waiting room wants a seat and the chat rail wants a profile link for every
 * message that person writes; without the shared cache that is one request per row.
 */
import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';
import {
  getUserCard,
  hasUserCard,
  loadUserCard,
  resetUserCards,
  setUserCard,
  subscribeUserCards,
} from '../../src/room/userCards';
import { resolveUserProfileUrl } from '../../src/room/chatModeration';
import type { fetchJsonFromApi } from '../../src/api/httpClient';
import type { resolveViewerAuth } from '../../src/auth/viewerAuth';

const CARD = { userId: 'u1', username: 'maar', displayName: 'Maar', bio: 'plays at night' };

/** A fetch seam that answers the card endpoint and counts how often it was asked. */
function stubFetch(body: unknown = { success: true, user: CARD }, ok = true, status = ok ? 200 : 404) {
  return vi.fn(async () => ({ ok, status, json: async () => body })) as unknown as Mock<typeof fetchJsonFromApi>;
}

/** The viewer's auth, resolved before every lookup so relationship flags are answered for them. */
const resolveAuth = (async () => ({ authToken: 'viewer-token' })) as unknown as typeof resolveViewerAuth;

beforeEach(() => {
  resetUserCards();
});

describe('user card cache', () => {
  it('fetches a person once, however many callers ask', async () => {
    const fetchApi = stubFetch();
    const [a, b, c] = await Promise.all([
      loadUserCard('u1', { fetchApi, resolveAuth }),
      loadUserCard('u1', { fetchApi, resolveAuth }),
      loadUserCard('u1', { fetchApi, resolveAuth }),
    ]);
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(a).toEqual(CARD);
    expect(b).toBe(a);
    expect(c).toBe(a);

    // And a later caller — a chat message arriving after the seat was drawn — is a cache hit.
    await loadUserCard('u1', { fetchApi, resolveAuth });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it('serves the same fetch to the seat list and the chat panel', async () => {
    const fetchApi = stubFetch();
    await loadUserCard('u1', { fetchApi, resolveAuth });
    const url = await resolveUserProfileUrl('u1', {
      fetchApi,
      rootBase: 'https://plantasia.space/',
    });
    // The chat panel's profile link came out of the card the waiting room already loaded.
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(url).toBe('https://plantasia.space/en/maar');
  });

  it('reads the card synchronously once it has landed', async () => {
    const fetchApi = stubFetch();
    expect(getUserCard('u1')).toBeNull();
    expect(hasUserCard('u1')).toBe(false);
    await loadUserCard('u1', { fetchApi, resolveAuth });
    expect(getUserCard('u1')).toEqual(CARD);
    expect(hasUserCard('u1')).toBe(true);
  });

  it('remembers that a lookup found nothing, rather than retrying it forever', async () => {
    const fetchApi = stubFetch(null, false);
    expect(await loadUserCard('u1', { fetchApi, resolveAuth })).toBeNull();
    expect(await loadUserCard('u1', { fetchApi, resolveAuth })).toBeNull();
    expect(fetchApi).toHaveBeenCalledTimes(1);
    // "Looked up and there is nothing" is not the same as "never asked" — the UI needs to tell
    // those apart to stop showing a spinner for a guest.
    expect(hasUserCard('u1')).toBe(true);
  });

  it('never asks for a guest, who has no id to ask about', async () => {
    const fetchApi = stubFetch();
    expect(await loadUserCard(null, { fetchApi, resolveAuth })).toBeNull();
    expect(await loadUserCard('', { fetchApi, resolveAuth })).toBeNull();
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it('survives a request that throws, and stays willing to try again', async () => {
    const fetchApi = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await loadUserCard('u1', { fetchApi, resolveAuth })).toBeNull();
    // Being briefly offline is not evidence that this person has no card. Remembering it would
    // leave a real participant faceless for the rest of the page.
    expect(hasUserCard('u1')).toBe(false);
    await loadUserCard('u1', { fetchApi, resolveAuth });
    expect(fetchApi).toHaveBeenCalledTimes(2);
  });

  it('retries a server error but not a genuine absence', async () => {
    const flaky = stubFetch(null, false, 503);
    await loadUserCard('u1', { fetchApi: flaky, resolveAuth });
    await loadUserCard('u1', { fetchApi: flaky, resolveAuth });
    expect(flaky).toHaveBeenCalledTimes(2);

    const missing = stubFetch(null, false, 404);
    await loadUserCard('u2', { fetchApi: missing, resolveAuth });
    await loadUserCard('u2', { fetchApi: missing, resolveAuth });
    expect(missing).toHaveBeenCalledTimes(1);
  });

  it('asks as the viewer — relationship flags are answered relative to whoever is asking', async () => {
    const fetchApi = stubFetch();
    await loadUserCard('u1', { fetchApi, resolveAuth });
    expect(fetchApi).toHaveBeenCalledWith(expect.stringContaining('/users/card?userId=u1'), {
      authToken: 'viewer-token',
    });
  });

  it('discards a reply that was in flight when the viewer changed', async () => {
    let release: (() => void) | undefined;
    const fetchApi = vi.fn(
      () => new Promise((resolve) => {
        release = () => resolve({ ok: true, status: 200, json: async () => ({ user: CARD }) });
      })
    ) as unknown as Mock<typeof fetchJsonFromApi>;
    const pending = loadUserCard('u1', { fetchApi, resolveAuth });
    // The viewer's auth resolves first, so let that settle before the request is actually open.
    await vi.waitFor(() => expect(fetchApi).toHaveBeenCalled());
    // Someone signed out (or in) while the lookup was in the air: its answer describes the
    // previous viewer's relationship and must not repopulate the cache.
    resetUserCards();
    release!();
    await pending;
    expect(hasUserCard('u1')).toBe(false);
  });

  it('tells subscribers when a card lands or changes', async () => {
    const fetchApi = stubFetch();
    const heard = vi.fn();
    const unsubscribe = subscribeUserCards(heard);

    await loadUserCard('u1', { fetchApi, resolveAuth });
    expect(heard).toHaveBeenCalledTimes(1);

    setUserCard('u1', { ...CARD, viewerIsFollowing: true });
    expect(heard).toHaveBeenCalledTimes(2);
    expect(getUserCard('u1')!.viewerIsFollowing).toBe(true);

    unsubscribe();
    setUserCard('u1', CARD);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('keeps notifying the other subscribers when one throws', async () => {
    const fetchApi = stubFetch();
    subscribeUserCards(() => {
      throw new Error('bad subscriber');
    });
    const heard = vi.fn();
    subscribeUserCards(heard);
    await loadUserCard('u1', { fetchApi, resolveAuth });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('accepts a bare user object as well as the wrapped response', async () => {
    const fetchApi = stubFetch(CARD);
    expect(await loadUserCard('u1', { fetchApi, resolveAuth })).toEqual(CARD);
  });
});
