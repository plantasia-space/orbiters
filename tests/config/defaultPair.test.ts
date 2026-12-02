// The pair anything falls back to. The shape matters more than it looks: a file on this machine builds
// its entire synthetic release from `orbiterRelease` and `worldRelease` INLINE, so a pair carrying two
// ids and null releases produced a local entry with no hydration — and the assembler then fetched the
// entry's own `local:…` id as a track, which is a 400 and a file that will not play. Online too.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  // The client config: `answered` false is offline (the platform's choice is unknown).
  config: { answered: false, defaults: { trackId: null, orbiterId: null as string | null, worldId: null as string | null, collectionId: null } },
  resolveUserDefaultPair: vi.fn(),
  hasResolvedUserDefaultPair: vi.fn(),
  fetchOrbiterRelease: vi.fn(),
  fetchEntangledWorldRelease: vi.fn(),
}));

vi.mock('../../src/api/clientConfig', () => ({
  hasClientConfig: () => mocks.config.answered,
  getPlatformDefaults: () => mocks.config.defaults,
}));
vi.mock('../../src/config/userDefaultPair', () => ({
  resolveUserDefaultPair: (...args: unknown[]) => mocks.resolveUserDefaultPair(...args),
  hasResolvedUserDefaultPair: (...args: unknown[]) => mocks.hasResolvedUserDefaultPair(...args),
}));
vi.mock('../../src/api/dataManager/loaders', () => ({
  fetchOrbiterRelease: (...args: unknown[]) => mocks.fetchOrbiterRelease(...args),
  fetchEntangledWorldRelease: (...args: unknown[]) => mocks.fetchEntangledWorldRelease(...args),
}));
vi.mock('../../src/defaults/orbiterFallback', () => ({
  DEFAULT_ORBITER_FALLBACK: { orbiterId: 'orbiter-fallback', release: { version: 'fallback' } },
}));
vi.mock('../../src/defaults/entangledWorldFallback', () => ({
  DEFAULT_ENTANGLED_WORLD_FALLBACK: { worldId: 'fallback-world', release: { version: 'fallback' } },
}));

/** The platform's defaults as an admin set them, and the releases they answer with. */
function platformDefaults() {
  mocks.config.answered = true;
  mocks.config.defaults = { trackId: null, orbiterId: 'platform-o', worldId: 'platform-w', collectionId: null };
  mocks.fetchOrbiterRelease.mockImplementation(async (id: string) => ({ release: { version: id === 'platform-o' ? 4 : 8 } }));
  mocks.fetchEntangledWorldRelease.mockImplementation(async (id: string) => ({ release: { version: id === 'platform-w' ? 5 : 9 } }));
}

const { primeDefaultPair, resolveDefaultPair, resetDefaultPair } = await import(
  '../../src/config/defaultPair'
);

describe('priming a stored pair', () => {
  beforeEach(() => {
    resetDefaultPair();
    mocks.config.answered = false;
    mocks.config.defaults = { trackId: null, orbiterId: null, worldId: null, collectionId: null };
    mocks.resolveUserDefaultPair.mockReset().mockResolvedValue({ orbiterId: null, worldId: null });
    mocks.hasResolvedUserDefaultPair.mockReset().mockReturnValue(false);
    mocks.fetchOrbiterRelease.mockReset().mockResolvedValue({ release: { version: 8 } });
    mocks.fetchEntangledWorldRelease.mockReset().mockResolvedValue({ release: { version: 9 } });
  });

  it('refuses a pair with no releases, because ids alone break a local file', () => {
    expect(primeDefaultPair({ orbiterId: 'o', worldId: 'w' })).toBe(false);
  });

  it('refuses a pair with only one release', () => {
    expect(primeDefaultPair({ orbiterId: 'o', worldId: 'w' }, { orbiterRelease: { version: 1 } })).toBe(false);
  });

  it('refuses a pair missing an id', () => {
    const releases = { orbiterRelease: { version: 1 }, worldRelease: { version: 2 } };
    expect(primeDefaultPair({ orbiterId: 'o', worldId: null }, releases)).toBe(false);
    expect(primeDefaultPair({ orbiterId: '  ', worldId: 'w' }, releases)).toBe(false);
  });

  it('takes a complete pair and hands it back with its releases inline', async () => {
    const taken = primeDefaultPair(
      { orbiterId: 'o', orbiterVersion: 4, worldId: 'w', worldVersion: 7 },
      { orbiterRelease: { version: 4 }, worldRelease: { version: 7 } },
    );

    expect(taken).toBe(true);
    await expect(resolveDefaultPair()).resolves.toMatchObject({
      orbiterId: 'o',
      orbiterVersion: 4,
      orbiterRelease: { version: 4 },
      worldId: 'w',
      worldVersion: 7,
      worldRelease: { version: 7 },
      resolvedAt: 0,
    });
  });

  it('uses a live account answer instead of the stored offline copy', async () => {
    primeDefaultPair(
      { orbiterId: 'stored-o', worldId: 'stored-w', resolvedAt: 10 },
      { orbiterRelease: { version: 1 }, worldRelease: { version: 1 } },
    );
    mocks.resolveUserDefaultPair.mockResolvedValue({ orbiterId: 'live-o', worldId: 'live-w' });
    mocks.hasResolvedUserDefaultPair.mockReturnValue(true);

    await expect(resolveDefaultPair()).resolves.toMatchObject({
      orbiterId: 'live-o',
      orbiterVersion: 8,
      orbiterRelease: { version: 8 },
      worldId: 'live-w',
      worldVersion: 9,
      worldRelease: { version: 9 },
    });
  });

  it('uses the live platform pair when settings cannot answer', async () => {
    primeDefaultPair(
      { orbiterId: 'stored-o', worldId: 'stored-w', resolvedAt: 10 },
      { orbiterRelease: { version: 1 }, worldRelease: { version: 1 } },
    );
    platformDefaults();

    await expect(resolveDefaultPair()).resolves.toMatchObject({
      orbiterId: 'platform-o',
      orbiterRelease: { version: 4 },
      worldId: 'platform-w',
      worldRelease: { version: 5 },
    });
  });

  it('resolves each half independently: user orbiter and platform world', async () => {
    mocks.resolveUserDefaultPair.mockResolvedValue({ orbiterId: 'live-o', worldId: null });
    mocks.hasResolvedUserDefaultPair.mockReturnValue(true);
    platformDefaults();

    await expect(resolveDefaultPair()).resolves.toMatchObject({
      orbiterId: 'live-o',
      orbiterVersion: 8,
      orbiterRelease: { version: 8 },
      worldId: 'platform-w',
      worldVersion: 5,
      worldRelease: { version: 5 },
    });
  });

  it('keeps a good platform World when the platform Orbiter is refused', async () => {
    platformDefaults();
    mocks.fetchOrbiterRelease.mockRejectedValue(Object.assign(new Error('orbiter-not-found'), { unavailable: { reason: 'deleted' } }));

    await expect(resolveDefaultPair()).resolves.toMatchObject({
      orbiterId: 'orbiter-fallback',
      worldId: 'platform-w',
      worldRelease: { version: 5 },
    });
  });

  it('treats a platform half that cannot be reached as no answer (the stored copy stands in)', async () => {
    primeDefaultPair(
      { orbiterId: 'stored-o', worldId: 'stored-w', resolvedAt: 10 },
      { orbiterRelease: { version: 1 }, worldRelease: { version: 1 } },
    );
    platformDefaults();
    mocks.fetchEntangledWorldRelease.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(resolveDefaultPair()).resolves.toMatchObject({ orbiterId: 'stored-o', worldId: 'stored-w' });
  });

  // Nothing primed means the usual chain, which with no live answer ends at the in-app constants.
  it('leaves the usual resolution alone when nothing was primed', async () => {
    const pair = await resolveDefaultPair();
    expect(pair.orbiterId).toBe('orbiter-fallback');
    expect(pair.orbiterRelease).toEqual({ version: 'fallback' });
  });
});
