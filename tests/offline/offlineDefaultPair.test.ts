// Every account has a default orbiter and world. They are what any fallback resolves to, and they are
// the WHOLE answer for a file imported from this machine — a local file has no author and no track
// document, so nobody ever paired it. None of it was downloaded: offline the settings read failed, the
// platform session could not be hydrated, and the chain ended at the in-app constants, whose ids were
// then requested from the API and failed. A plain sphere where a world should be.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredManifest } from '../../src/offline/offlineLibraryStore';



const primeDefaultPair = vi.fn(() => true);
const primeOrbiterReleaseCache = vi.fn(() => true);
const primeWorldReleaseCache = vi.fn(() => true);
const listDownloadedCollections = vi.fn(async (): Promise<unknown[]> => []);
const readStoredRelease = vi.fn(async (_key: string): Promise<unknown> => null);

vi.mock('../../src/config/defaultPair.ts', () => ({
  primeDefaultPair: (...args: unknown[]) => primeDefaultPair(...(args as Parameters<typeof primeDefaultPair>)),
}));
vi.mock('../../src/api/dataManager/loaders', () => ({
  primeOrbiterReleaseCache: (...args: unknown[]) => primeOrbiterReleaseCache(...(args as Parameters<typeof primeOrbiterReleaseCache>)),
  primeWorldReleaseCache: (...args: unknown[]) => primeWorldReleaseCache(...(args as Parameters<typeof primeWorldReleaseCache>)),
}));
vi.mock('../../src/offline/offlineLibraryStore', () => ({
  RELEASE_KIND: { TRACK: 'track', ORBITER: 'orbiter', WORLD: 'world' },
  releaseRecordKey: ({ kind, id, version }: { kind: string; id: string; version?: string | number | null }) => `${kind}:${id}:version:${version ?? 'live'}`,
  listDownloadedCollections: (...args: unknown[]) => listDownloadedCollections(...(args as Parameters<typeof listDownloadedCollections>)),
  readStoredRelease: (...args: unknown[]) => readStoredRelease(...(args as Parameters<typeof readStoredRelease>)),
}));

const { primeStoredDefaultPair } = await import('../../src/offline/offlineDefaultPair');

const PAIR = { orbiterId: 'orb-9', orbiterVersion: 4, worldId: 'world-9', worldVersion: 7 };

function storedWith(defaultPair: StoredManifest["defaultPair"], extra = {}) {
  return { collectionId: 'c1', defaultPair, updatedAt: 1000, ...extra };
}

describe('restoring the fallback pair', () => {
  beforeEach(() => {
    for (const fn of [
      primeDefaultPair,
      primeOrbiterReleaseCache,
      primeWorldReleaseCache,
      listDownloadedCollections,
      readStoredRelease,
    ]) {
      fn.mockClear();
    }
    primeDefaultPair.mockReturnValue(true);
    listDownloadedCollections.mockResolvedValue([storedWith(PAIR)]);
    readStoredRelease.mockImplementation(async (key: string) => ({ release: { version: 1, key } }));
  });

  // The releases travel WITH the pair, not only into the release cache. Everything that reads a pair
  // reads them inline — a file on this machine builds its entire synthetic release from them — so ids
  // alone produced a local entry with no hydration, and the assembler then fetched the entry's own
  // `local:…` id as a track: a 400, and a file that would not play. Online as well as offline.
  it('installs the pair WITH both releases', async () => {
    await expect(primeStoredDefaultPair()).resolves.toEqual({ orbiterId: 'orb-9', worldId: 'world-9' });
    expect(primeDefaultPair).toHaveBeenCalledWith(
      PAIR,
      { orbiterRelease: expect.anything(), worldRelease: expect.anything() },
    );
  });

  // The assembler checks this cache BEFORE it reaches for the network, so priming it is what stops the
  // request that cannot succeed — by id AND the pinned version, which is how it will ask.
  it('primes both releases into the cache the loaders check first', async () => {
    await primeStoredDefaultPair();

    expect(readStoredRelease).toHaveBeenCalledWith('orbiter:orb-9:version:4');
    expect(readStoredRelease).toHaveBeenCalledWith('world:world-9:version:7');
    expect(primeOrbiterReleaseCache).toHaveBeenCalledWith('orb-9', expect.objectContaining({ release: expect.anything() }));
    expect(primeWorldReleaseCache).toHaveBeenCalledWith('world-9', expect.objectContaining({ release: expect.anything() }));
  });

  it('does nothing when no download recorded a pair', async () => {
    listDownloadedCollections.mockResolvedValue([storedWith(null)]);
    await expect(primeStoredDefaultPair()).resolves.toBeNull();
    expect(primeDefaultPair).not.toHaveBeenCalled();
  });

  // Half an answer leaves the other half walking a chain it cannot complete.
  it('refuses a pair missing one half', async () => {
    listDownloadedCollections.mockResolvedValue([storedWith({ orbiterId: 'orb-9', worldId: null })]);
    await expect(primeStoredDefaultPair()).resolves.toBeNull();
  });

  // Patches update a manifest's `updatedAt` without resolving its pair again. Pair time is the only
  // timestamp that can say which default the person chose later.
  it('takes the pair resolved most recently, regardless of manifest patches', async () => {
    listDownloadedCollections.mockResolvedValue([
      storedWith({ orbiterId: 'old', worldId: 'old-world', resolvedAt: 10 }, { updatedAt: 999 }),
      storedWith({ orbiterId: 'new', worldId: 'new-world', resolvedAt: 99 }, { updatedAt: 20 }),
    ]);
    await expect(primeStoredDefaultPair()).resolves.toEqual({ orbiterId: 'new', worldId: 'new-world' });
  });

  it('uses immutable download time for manifests written before pair timestamps existed', async () => {
    listDownloadedCollections.mockResolvedValue([
      storedWith({ orbiterId: 'old', worldId: 'old-world' }, { downloadedAt: 10, updatedAt: 999 }),
      storedWith({ orbiterId: 'new', worldId: 'new-world' }, { downloadedAt: 99, updatedAt: 20 }),
    ]);

    await expect(primeStoredDefaultPair()).resolves.toEqual({ orbiterId: 'new', worldId: 'new-world' });
  });

  // A half-installed pair IS the regression above, so nothing is installed at all: the chain is left
  // exactly as it was before any of this existed.
  it('installs nothing when the releases are not stored', async () => {
    readStoredRelease.mockResolvedValue(null);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(primeStoredDefaultPair()).resolves.toBeNull();

    expect(primeDefaultPair).not.toHaveBeenCalled();
    expect(primeOrbiterReleaseCache).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('leaving the usual resolution alone'), expect.anything());
    warn.mockRestore();
  });

  it('installs nothing when only one release is stored', async () => {
    readStoredRelease.mockImplementation(async (key: string) => (key.startsWith('world:') ? null : { release: { version: 1 } }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(primeStoredDefaultPair()).resolves.toBeNull();
    expect(primeDefaultPair).not.toHaveBeenCalled();
  });

  it('never throws, so a boot is never taken down by it', async () => {
    listDownloadedCollections.mockRejectedValue(new Error('the store would not open'));
    await expect(primeStoredDefaultPair()).resolves.toBeNull();
  });
});
