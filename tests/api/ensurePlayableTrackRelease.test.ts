// @vitest-environment jsdom
/**
 * `ensurePlayableTrackRelease` guarantees a voice boots from a release that carries a playable audio
 * source. The release cache keys on trackId+version but NOT hydration level, and `hasHydratedReleases`
 * only checks the orbiter/world hydration — so a lean, audio-LESS release (as primed from a collection's
 * card payload) satisfies a plain `hydrate:2` request via a cache HIT, which is what left auto-loaded
 * room voices with "no audio file URL". This asserts the force-refetch-and-re-seed behaviour.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// The one network seam every release fetch funnels through.
const fetchJsonFromApi = vi.fn();
vi.mock('../../src/api/httpClient', () => ({
  fetchJsonFromApi: (...args: unknown[]) => fetchJsonFromApi(...args),
  resolveApiBase: () => 'https://api.test/v1',
}));

const AUDIO_BEARING = {
  success: true,
  release: { version: 3, assets: { compressedURL: 'https://cdn.test/track.mp3' } },
  hydration: { orbiterRelease: {}, worldRelease: {} },
};
// Lean, hydrated-enough to pass the cache-hit guard, but with no audio asset.
const AUDIO_LESS = {
  success: true,
  release: { version: 3 },
  hydration: { orbiterRelease: {}, worldRelease: {} },
};

/** A minimal release cache mirroring Constants' trackId+version keying. */
function makeCache(seed: [string, string | number | null, unknown][] = []) {
  const map = new Map<string, unknown>();
  const key = (trackId: string, version: string | number | null | undefined) => `${trackId}|${version ?? 'null'}`;
  for (const [trackId, version, release] of seed) map.set(key(trackId, version), release);
  return {
    map,
    getTrackRelease: (trackId: string, { version = null }: { version?: string | number | null } = {}) => map.get(key(trackId, version)) ?? null,
    setTrackRelease: <T>(trackId: string, release: T, { version = null }: { version?: string | number | null } = {}) => {
      map.set(key(trackId, version), release);
      return release;
    },
  };
}

let ensurePlayableTrackRelease: typeof import('../../src/api/dataManager/loaders').ensurePlayableTrackRelease;
let normalizeTrackRelease: typeof import('../../src/api/dataManager/normalizers').normalizeTrackRelease;

beforeEach(async () => {
  vi.resetModules();
  fetchJsonFromApi.mockReset();
  fetchJsonFromApi.mockResolvedValue({ ok: true, json: async () => AUDIO_BEARING });
  ({ ensurePlayableTrackRelease } = await import('../../src/api/dataManager/loaders'));
  ({ normalizeTrackRelease } = await import('../../src/api/dataManager/normalizers'));
});
afterEach(() => { vi.restoreAllMocks(); });

const audioUrlOf = (release: Parameters<typeof normalizeTrackRelease>[0]) => normalizeTrackRelease(release)?.audioFileMP3URL ?? null;

describe('ensurePlayableTrackRelease', () => {
  it('force-refetches past an audio-less cache entry and re-seeds the boot key', async () => {
    // The cache is pre-populated with an audio-less hydrate:1-style release under the version-null key
    // the voice boot reads (as the collection card payload primes it).
    const cache = makeCache([['t1', null, AUDIO_LESS]]);

    const result = await ensurePlayableTrackRelease('t1', { cache });

    // A real network fetch happened (the plain hydrate:2 request would have cache-hit the audio-less
    // entry with no network — the regression) and the resolved release carries audio.
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
    expect(audioUrlOf(result)).toBe('https://cdn.test/track.mp3');
    // The version-null key the boot reads now holds the audio-bearing release, not the lean one.
    expect(audioUrlOf(cache.getTrackRelease('t1', { version: null }))).toBe('https://cdn.test/track.mp3');
  });

  it('does not refetch when the cached release already carries audio', async () => {
    const cache = makeCache([['t1', null, AUDIO_BEARING]]);
    const result = await ensurePlayableTrackRelease('t1', { cache });
    expect(fetchJsonFromApi).not.toHaveBeenCalled();
    expect(audioUrlOf(result)).toBe('https://cdn.test/track.mp3');
  });

  it('fetches once from an empty cache and returns the audio-bearing release', async () => {
    const cache = makeCache();
    const result = await ensurePlayableTrackRelease('t1', { cache });
    expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
    expect(audioUrlOf(result)).toBe('https://cdn.test/track.mp3');
  });
});
