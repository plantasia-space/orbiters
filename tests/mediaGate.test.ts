// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/auth/viewerAuth', () => ({ getCurrentAuthToken: vi.fn(async () => 'fresh-id-token') }));

import { __setClientConfigForTests } from '../src/api/clientConfig';
import {
  buildGatedTrackAudioUrl,
  fetchGated,
  fetchMedia,
  isGatedMediaUrl,
  isGatedTrackAudioUrl,
} from '../src/api/mediaGate';
import { resetRoomGrantCache } from '../src/room/roomGrant';

const BASE = 'https://dev-herbarium.plantasia.space';
const TRACK = 'a'.repeat(24);

describe('media gate addresses', () => {
  beforeEach(() => {
    resetRoomGrantCache();
    window.history.replaceState({}, '', '/');
  });
  afterEach(() => __setClientConfigForTests({ mediaBase: null }));

  it('gate off (no media base): no gate address, nothing counts as gated', () => {
    __setClientConfigForTests({ mediaBase: null });
    expect(buildGatedTrackAudioUrl({ trackId: TRACK, version: 2, variant: 'compressed' })).toBeNull();
    expect(isGatedMediaUrl(`${BASE}/private/tracks/${TRACK}/audio?v=2&variant=compressed`)).toBe(false);
  });

  it('gate on: one permanent address per release and variant', () => {
    __setClientConfigForTests({ mediaBase: BASE });
    const url = buildGatedTrackAudioUrl({ trackId: TRACK, version: '2', variant: 'compressed' });
    expect(url).toBe(`${BASE}/private/tracks/${TRACK}/audio?v=2&variant=compressed`);
    expect(isGatedTrackAudioUrl(url)).toBe(true);
  });

  it('drafts have no release address', () => {
    __setClientConfigForTests({ mediaBase: BASE });
    expect(buildGatedTrackAudioUrl({ trackId: TRACK, version: 0, variant: 'compressed' })).toBeNull();
  });

  it('in a room the grant rides in the address (an <audio> element cannot send a header)', () => {
    __setClientConfigForTests({ mediaBase: BASE });
    window.history.replaceState({}, '', '/?grant=g-123');
    expect(buildGatedTrackAudioUrl({ trackId: TRACK, version: 1, variant: 'lossless' }))
      .toBe(`${BASE}/private/tracks/${TRACK}/audio?v=1&variant=lossless&grant=g-123`);
  });

  it('only an https origin is accepted as the media base', () => {
    __setClientConfigForTests({ mediaBase: 'http://evil.example' });
    expect(buildGatedTrackAudioUrl({ trackId: TRACK, version: 1, variant: 'compressed' })).toBeNull();
  });
});

describe('fetchGated, where the address answers with a link', () => {
  const API_MEDIA = 'https://dev-api.plantasia.space/v1/media';
  const url = `${API_MEDIA}/private/tracks/${TRACK}/audio?v=1&variant=compressed`;
  const link = 'https://bucket.fra1.digitaloceanspaces.com/t.mp3?X-Amz-Signature=s';
  const later = () => new Date(Date.now() + 86_400_000).toISOString();
  beforeEach(() => __setClientConfigForTests({ mediaBase: API_MEDIA }));
  afterEach(() => {
    vi.unstubAllGlobals();
    __setClientConfigForTests({ mediaBase: null });
  });

  it('a media base with a path is accepted', () => {
    expect(isGatedMediaUrl(url)).toBe(true);
  });

  it('asks the link with the login on every read, and reads it without', async () => {
    const fetchMock = vi.fn(async (input: string) => (String(input).includes('as=json')
      ? Response.json({ url: link, expiresAt: later() })
      : new Response('bytes', { status: 206 })));
    vi.stubGlobal('fetch', fetchMock);
    const res = await fetchGated(url, { headers: { Range: 'bytes=0-0' } });
    expect(res.status).toBe(206);
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0][0]).toContain('as=json');
    expect(calls[0][1].credentials).toBe('include');
    expect(calls[1][0]).toBe(link);
    expect(calls[1][1].credentials).toBe('omit');
    expect(new Headers(calls[1][1].headers).get('Range')).toBe('bytes=0-0');
    await fetchGated(url);
    expect(calls.filter(([u]) => u.includes('as=json'))).toHaveLength(2);
  });

  it('an API that still sends the file itself: its answer is the file', async () => {
    const fetchMock = vi.fn(async () => new Response('bytes', { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await (await fetchGated(url)).text()).toBe('bytes');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a refusal is the address\'s own answer, after one retry with a fresh login', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ code: 'forbidden' }), { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    expect((await fetchGated(`${url}&x=1`)).status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('the API\'s own stable route always answers with a link', async () => {
    __setClientConfigForTests({ mediaBase: null });
    const stable = `https://dev-api.plantasia.space/v1/tracks/${TRACK}/audio?v=1&variant=compressed`;
    const fetchMock = vi.fn(async (input: string) => (String(input).includes('as=json')
      ? Response.json({ url: link, expiresAt: later() })
      : new Response('bytes', { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);
    expect((await fetchGated(stable)).status).toBe(200);
    expect((fetchMock.mock.calls as unknown as [string][])[1][0]).toBe(link);
  });
});

describe('fetchMedia', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    __setClientConfigForTests({ mediaBase: null });
  });

  it('a gate address (e.g. a draft waveform) is fetched with the login', async () => {
    __setClientConfigForTests({ mediaBase: BASE });
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchMedia(`${BASE}/private/tracks/${TRACK}/draft/waveform`);
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].credentials).toBe('include');
  });

  it('any other url stays a plain fetch (no cookie to a public CDN or a signed link)', async () => {
    __setClientConfigForTests({ mediaBase: BASE });
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchMedia('https://cdn.example/waveform.json');
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].credentials).toBeUndefined();
  });
});
