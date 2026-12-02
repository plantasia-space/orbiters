// @vitest-environment jsdom
/**
 * Playing requires an account, and a share link is a door into a room like any other. When the
 * backend refuses a room boot for want of one, the visitor is sent to sign in and brought BACK to
 * the room they were invited to — landing on a generic page loses the invitation, which is the
 * whole of what they were handed.
 *
 * These cover the two halves the orbiter owns: telling that refusal apart from an ordinary
 * no-access, and building a login link that can find its way home.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ROOT = 'https://plantasia.test';
const ROOM_URL = 'https://orbiters.test/?collection=col-1&room=rm-abc&grant=g-1';

describe('the sign-in refusal is told apart from an ordinary failure', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Answer the collection read with `status` + `body`, with an api base configured so the client
   *  takes the real path rather than its stub. */
  async function fetchWith(status: number, body: unknown) {
    vi.doMock('../../src/api/httpClient', () => ({
      resolveApiBase: () => 'https://api.test/v1',
      fetchJsonFromApi: async () => ({
        ok: false,
        status,
        json: async () => body,
      }),
    }));
    const { fetchCollectionData } = await import('../../src/api/collectionDataService');
    return fetchCollectionData('col-1').then(
      () => null,
      (error) => error,
    );
  }

  it('a room read refused for want of an account is its own code', async () => {
    const error = await fetchWith(401, { success: false, code: 'signInRequired' });
    expect(error).toMatchObject({ status: 401, code: 'sign-in-required' });
  });

  it('an ordinary 401 stays no-access — not every refusal is an invitation to sign in', async () => {
    const error = await fetchWith(401, { success: false, code: 'authRequired' });
    expect(error.code).toBe('no-access');
  });

  it('a missing collection is still not-found', async () => {
    const error = await fetchWith(404, { success: false });
    expect(error.code).toBe('not-found');
  });

  it('a body that is not JSON at all does not become a sign-in redirect', async () => {
    vi.doMock('../../src/api/httpClient', () => ({
      resolveApiBase: () => 'https://api.test/v1',
      fetchJsonFromApi: async () => ({
        ok: false,
        status: 500,
        json: async () => {
          throw new Error('not json');
        },
      }),
    }));
    const { fetchCollectionData } = await import('../../src/api/collectionDataService');
    await expect(fetchCollectionData('col-1')).rejects.toMatchObject({ code: 'no-access' });
  });
});

describe('the login link finds its way back to the room', () => {
  beforeEach(() => {
    vi.resetModules();
    // Partial: Constants is read by half the app at import time, so only ROOT_BASE is overridden.
    vi.doMock('../../src/config/Constants', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../../src/config/Constants')>();
      return { ...actual, Constants: { ...actual.Constants, ROOT_BASE: ROOT } };
    });
  });

  it('carries where to return to, on the root app\'s own redirect param', async () => {
    const { getLoginHref } = await import('../../src/ui/loginPrompt');
    const href = getLoginHref(null, { returnTo: ROOM_URL });
    const url = new URL(href);
    expect(url.origin + url.pathname).toBe(`${ROOT}/auth/login`);
    // Encoded, not concatenated: the room url carries its own query, and a raw `&` would hand the
    // login page the room's params as if they were its own.
    expect(url.searchParams.get('redirectTo')).toBe(ROOM_URL);
  });

  it('is exactly the plain login link when nobody asked to come back', async () => {
    const { getLoginHref } = await import('../../src/ui/loginPrompt');
    expect(getLoginHref()).toBe(`${ROOT}/auth/login`);
    expect(getLoginHref(null, { returnTo: '   ' })).toBe(`${ROOT}/auth/login`);
  });

  it('an explicit href still wins, so the existing nudges are untouched', async () => {
    const { getLoginHref } = await import('../../src/ui/loginPrompt');
    expect(getLoginHref('https://elsewhere.test/in', { returnTo: ROOM_URL })).toBe('https://elsewhere.test/in');
  });
});
