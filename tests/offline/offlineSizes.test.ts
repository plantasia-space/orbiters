/**
 * @file tests/offline/offlineSizes.test.ts
 * @description Measuring what a download will cost before fetching any of it.
 *
 * The rule: sizes are READ, never calculated. A WAV's length cannot be derived from its duration —
 * the canonical encode keeps the source channel count and nothing in the payload says what it is —
 * so a refusal built on arithmetic turns away downloads that would have fit.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));
vi.mock('../../src/room/roomGrant', () => ({ getRoomGrantHeaders: () => ({ 'X-Grant': 'g' }), getRoomGrantId: () => null }));

let sizes: typeof import('../../src/offline/offlineSizes');

beforeEach(async () => {
  vi.resetModules();
  sizes = await import('../../src/offline/offlineSizes');
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  vi.restoreAllMocks();
});

function rangeResponse(total: number) {
  return {
    ok: false,
    status: 206,
    headers: new Headers({ 'Content-Range': `bytes 0-0/${total}` }),
    body: { cancel: async () => {} },
  };
}

const audioUrl = (id: string) => `https://api.test/v1/tracks/${id}/audio?v=1&variant=lossless`;

describe('measuring one object', () => {
  it('reads the total out of Content-Range, for one byte of body', async () => {
    globalThis.fetch = vi.fn(async () => rangeResponse(38_000_000)) as unknown as typeof fetch;
    expect(await sizes.probeAssetBytes(audioUrl('t1'))).toBe(38_000_000);
    const init = vi.mocked(globalThis.fetch).mock.calls[0][1] as RequestInit & { headers: Record<string, string> };
    expect(init.headers.Range).toBe('bytes=0-0');
    // The proxy authorizes per request exactly as playback does — a grant travels in a header, and
    // the session in the cookie. A probe that skipped either would measure a 401.
    expect(init.credentials).toBe('include');
    expect(init.headers['X-Grant']).toBe('g');
  });

  it('asks once per object and remembers the answer', async () => {
    globalThis.fetch = vi.fn(async () => rangeResponse(10)) as unknown as typeof fetch;
    await sizes.probeAssetBytes(audioUrl('t1'));
    await sizes.probeAssetBytes(audioUrl('t1'));
    // Bytes at a given version and variant are immutable — that is what the version in the key
    // means — so asking twice is asking the same question.
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to Content-Length when the range was ignored', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'Content-Length': '4096' }),
      body: { cancel: async () => {} },
    })) as unknown as typeof fetch;
    expect(await sizes.probeAssetBytes(audioUrl('t1'))).toBe(4096);
  });

  // Null is a real answer and callers have to carry it: a quote that invents a number for the one
  // track it could not measure is the same lie the arithmetic was.
  it('answers null rather than guessing when the length is unknown', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 206,
      headers: new Headers({ 'Content-Range': 'bytes 0-0/*' }),
      body: { cancel: async () => {} },
    })) as unknown as typeof fetch;
    expect(await sizes.probeAssetBytes(audioUrl('t1'))).toBeNull();
  });

  it('answers null when the request fails outright', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    expect(await sizes.probeAssetBytes(audioUrl('t1'))).toBeNull();
  });
});

describe('measuring a whole download', () => {
  it('totals what it could measure and counts what it could not', async () => {
    globalThis.fetch = vi.fn(async (url) =>
      String(url).includes('t3')
        ? { ok: false, status: 500, headers: new Headers(), body: null }
        : rangeResponse(1000),
    ) as unknown as typeof fetch;
    const result = await sizes.measureAssets([
      { url: audioUrl('t1') },
      { url: audioUrl('t2') },
      { url: audioUrl('t3') },
    ]);
    expect(result.bytes).toBe(2000);
    expect(result.measured).toBe(2);
    expect(result.unknown).toBe(1);
  });

});
