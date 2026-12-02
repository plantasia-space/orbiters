/**
 * The auth-transport seam: the one resolver every API caller shares. Transport only — it answers
 * "what bearer can this request carry", never "what may the viewer do".
 */
import { describe, it, expect } from 'vitest';
import { resolveViewerAuth, viewerCacheKey } from '../../src/auth/viewerAuth';

describe('resolveViewerAuth', () => {
  it('uses the Firebase session user, and is logged-out on failure', async () => {
    const user = { uid: 'user-me', getIdToken: async () => 'fb-token' };
    expect(await resolveViewerAuth({ ensureFirebaseUser: async () => user })).toEqual({ authToken: 'fb-token', userId: 'user-me' });
    expect(await resolveViewerAuth({ ensureFirebaseUser: async () => null })).toEqual({ authToken: null, userId: null });
    expect(
      await resolveViewerAuth({
        ensureFirebaseUser: async () => {
          throw new Error('auth unavailable');
        },
      }),
    ).toEqual({ authToken: null, userId: null });
  });
});

describe('viewerCacheKey', () => {
  it('names the viewer by uid, never by credential', () => {
    expect(viewerCacheKey({ authToken: 'fb-token', userId: 'user-me' })).toBe('uid:user-me');
    expect(viewerCacheKey({ authToken: 'fb-token', userId: null })).toBe('anon');
    expect(viewerCacheKey(null)).toBe('anon');
  });
});
