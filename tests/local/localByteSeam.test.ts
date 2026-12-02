// A local entry reaches the engine through the byte seam and nothing else: no URL, no cache key,
// no write to the audio bucket, and a sink that is always buffered.
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test' }));
vi.mock('../../src/room/roomGrant', () => ({ getRoomGrantHeaders: () => ({}), getRoomGrantId: () => null }));

import { registerLocalByteSource, resetLocalByteSourcesForTests, hasLocalByteSource } from '../../src/local/localByteSources';
import { resolvePlaybackAudioSource, fetchPrebufferAudioSource } from '../../src/audio/playback/audioAssetSource';
import { resolvePlaybackStrategy } from '../../src/audio/playback/strategyResolver';

const ID = 'local:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

beforeEach(() => {
  resetLocalByteSourcesForTests();
});

describe('the local byte seam', () => {
  it('resolves a registered local id to a byte supplier with no URL and no cache identity', () => {
    registerLocalByteSource(ID, async () => new Blob([new Uint8Array([1, 2, 3])]));
    const source = resolvePlaybackAudioSource({ trackId: ID, hasAudioMP3: true });
    expect(source.url).toBeNull();
    expect(source.stableUrl).toBeNull();
    expect(source.logicalCacheRequestUrl).toBeNull();
    expect(source.identityKey).toBe(ID);
    expect(typeof source.bytes).toBe('function');
  });

  it('leaves an unregistered local id to the ordinary path (nothing to play)', () => {
    const source = resolvePlaybackAudioSource({ trackId: ID });
    expect(source.bytes).toBeUndefined();
    expect(hasLocalByteSource(ID)).toBe(false);
  });

  it('reads the supplied bytes without touching Cache Storage', async () => {
    const caches = { open: vi.fn() };
    globalThis.caches = caches as unknown as CacheStorage;
    registerLocalByteSource(ID, async () => new Blob([new Uint8Array([9, 8, 7, 6])]));
    const source = resolvePlaybackAudioSource({ trackId: ID, hasAudioMP3: true });
    const result = await fetchPrebufferAudioSource(source);
    expect(new Uint8Array(result.arrayBuffer)).toEqual(new Uint8Array([9, 8, 7, 6]));
    expect((result as { fromSuppliedBytes?: boolean }).fromSuppliedBytes).toBe(true);
    expect(caches.open).not.toHaveBeenCalled();
  });

  it('is forced onto a buffered sink, and the diagnostic says why', () => {
    // The resolver is JavaScript, and its inferred parameter type is narrower than what it reads.
    const trackData = { trackId: ID, durationSec: 30 } as unknown as null;
    const resolution = resolvePlaybackStrategy({ trackData, localBytes: true });
    expect(resolution.sink).not.toBe('stream');
    expect(resolution.reason).toBe('local-bytes-forced-buffered');
    expect(resolution.localBytes).toBe(true);
  });
});
