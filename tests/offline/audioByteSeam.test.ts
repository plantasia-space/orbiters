// The engine's audio input used to be "a URL it fetches". These cover the seam that makes it "bytes
// from wherever the caller got them" — the shape a local audio library will need, designed in
// now because it costs nothing here and is expensive to retrofit.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));
vi.mock('../../src/room/roomGrant', () => ({
  getRoomGrantHeaders: () => ({}),
  getRoomGrantId: () => null,
}));

let source: typeof import('../../src/audio/playback/audioAssetSource');

beforeEach(async () => {
  vi.resetModules();
  globalThis.fetch = vi.fn(async () => {
    throw new Error('the network must not be touched when bytes were supplied');
  }) as unknown as typeof fetch;
  source = await import('../../src/audio/playback/audioAssetSource');
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { fetch?: unknown }).fetch;
});

const bytesOf = (length: number) => new Uint8Array(length).fill(7);

describe('a supplied byte source', () => {
  it('takes a Blob and never reaches for the network', async () => {
    const result = await source.fetchPrebufferAudioSource({ bytes: new Blob([bytesOf(64)]) });

    expect(result.arrayBuffer.byteLength).toBe(64);
    expect((result as { fromSuppliedBytes?: boolean }).fromSuppliedBytes).toBe(true);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('takes a Response', async () => {
    const result = await source.fetchPrebufferAudioSource({
      bytes: new Response(bytesOf(32)),
    });

    expect(result.arrayBuffer.byteLength).toBe(32);
  });

  it('takes a supplier, so the bytes are only produced if they are wanted', async () => {
    const supplier = vi.fn(async () => new Blob([bytesOf(16)]));

    const result = await source.fetchPrebufferAudioSource({ bytes: supplier });

    expect(supplier).toHaveBeenCalledTimes(1);
    expect(result.arrayBuffer.byteLength).toBe(16);
  });

  it('wins over a URL on the same source, because it is already resolved', async () => {
    // Where the bytes came from is the caller's business. Having answered, nothing below should
    // ask the question again — not the cache, and certainly not the network.
    const result = await source.fetchPrebufferAudioSource({
      url: 'https://api.test/v1/tracks/t1/audio?v=1&variant=compressed',
      logicalCacheRequestUrl: 'https://app.test/__orbiters/audio-cache__?key=track:t1:version:1',
      bytes: new Blob([bytesOf(8)]),
    });

    expect(result.arrayBuffer.byteLength).toBe(8);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('reports honestly when the supplier produces nothing', async () => {
    await expect(
      source.fetchPrebufferAudioSource({ bytes: async () => null }),
    ).rejects.toThrow(/produced nothing/);
  });

  it('still refuses a source with neither bytes nor a URL', async () => {
    await expect(source.fetchPrebufferAudioSource({})).rejects.toThrow(/No audio source URL/);
  });
});
