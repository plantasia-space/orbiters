/**
 * The two audio searches. The Studio's reads the viewer's own audios; play's reads the public ones
 * too, and has to answer a visitor who is not signed in. Both map the rows the same way, whether the
 * API answered a query (`search.tracks`) or an empty one (`suggested.tracks`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const answer = vi.hoisted(() => ({ body: {} as unknown }));
const fetchJsonFromApi = vi.hoisted(() => vi.fn(async (_path: string, _init?: { authToken?: string | null }) => Response.json(answer.body)));
const viewer = vi.hoisted(() => ({ authToken: null as string | null }));
vi.mock('../../../src/api/httpClient', () => ({ fetchJsonFromApi }));
vi.mock('../../../src/auth/viewerAuth', () => ({ resolveViewerAuth: async () => ({ authToken: viewer.authToken, userId: null }) }));

const { searchAudios, searchMyTracks } = await import('../../../src/ui/react/studio/session/orbiterApi');

const asked = () => new URL(fetchJsonFromApi.mock.calls[0][0], 'https://api.example');
const row = { trackId: 't1', title: 'Rain on Tin', trackImageSmall: 'https://cdn.example/t1.webp' };
const entity = { id: 't1', title: 'Rain on Tin', imageUrl: 'https://cdn.example/t1.webp' };

beforeEach(() => {
  fetchJsonFromApi.mockClear();
  viewer.authToken = null;
  answer.body = { search: { tracks: [row] } };
});

describe('the audio searches', () => {
  it("play's search asks for every audio the viewer may play, not only their own", async () => {
    expect(await searchAudios('rain')).toEqual([entity]);
    expect(asked().pathname).toBe('/tracks/search');
    expect(asked().searchParams.has('me')).toBe(false);
    expect(asked().searchParams.get('q')).toBe('rain');
    expect(asked().searchParams.get('limit')).toBe('20');
  });

  it("play's search reads the suggestions of an empty query, signed out", async () => {
    answer.body = { suggested: { tracks: [row, { title: 'no id' }] } };
    expect(await searchAudios('')).toEqual([entity]);
    expect(asked().searchParams.has('q')).toBe(false);
    expect(fetchJsonFromApi.mock.calls[0][1]?.authToken).toBeNull();
  });

  it("the Studio's search still asks for the viewer's own audios", async () => {
    viewer.authToken = 't';
    expect(await searchMyTracks('rain')).toEqual([entity]);
    expect(asked().searchParams.get('me')).toBe('true');
    expect(asked().searchParams.get('q')).toBe('rain');
    expect(fetchJsonFromApi.mock.calls[0][1]?.authToken).toBe('t');
  });
});
