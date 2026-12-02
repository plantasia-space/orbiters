/**
 * The Studio's people search is a picker for adding OTHER people to an Orbiter's roster, so it asks
 * the API to leave the viewer out: offered themselves, an editor could re-role their own access.
 */
import { describe, expect, it, vi } from 'vitest';

const fetchJsonFromApi = vi.fn(async (_path: string, _init?: unknown) => Response.json({ search: { users: [{ userId: 'u2', username: 'moss' }] } }));
vi.mock('../../../src/api/httpClient', () => ({ fetchJsonFromApi }));
vi.mock('../../../src/auth/viewerAuth', () => ({ resolveViewerAuth: async () => ({ authToken: 't' }) }));

const { searchPeople } = await import('../../../src/ui/react/studio/session/orbiterApi');

describe('the Studio people search', () => {
  it.each(['moss', ''])('asks the API to leave the viewer out (query %j)', async (query) => {
    fetchJsonFromApi.mockClear();
    await searchPeople(query);
    const url = new URL(fetchJsonFromApi.mock.calls[0][0], 'https://api.example');
    expect(url.pathname).toBe('/users/search-users');
    expect(url.searchParams.get('excludeSelf')).toBe('1');
    expect(url.searchParams.get('q')).toBe(query);
  });
});
