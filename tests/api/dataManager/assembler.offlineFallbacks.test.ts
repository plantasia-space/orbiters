// @vitest-environment jsdom
// (src/config/Constants.ts touches `navigator`/`window` at import time.)
//
// A downloaded collection played with no connection. Two things decide what a stage looks like:
// a track whose own world or orbiter is unavailable carries the server's substitute inline, and the
// download recorded the substitute's own id — so asking for it must find the inline copy, not the
// network. And when something really cannot be loaded, the default pair answers before the built-in
// stub (a plain sphere): the platform's online, the copy a download stored when nothing can be asked.
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../src/api/dataManager/loaders', () => ({
    fetchTrackRelease: vi.fn(),
    fetchOrbiterRelease: vi.fn(),
    fetchEntangledWorldRelease: vi.fn(),
    resolveStorageAssetURL: (value: unknown) => (typeof value === 'string' ? value : null),
}));

vi.mock('../../../src/core/AppNotifications', () => ({
    default: { showToast: vi.fn() },
}));

vi.mock('../../../src/i18n/index', () => ({
    getT: () => (key: string) => key,
}));

vi.mock('../../../src/config/userDefaultPair', () => ({
    resolveUserDefaultPair: vi.fn(),
    hasResolvedUserDefaultPair: vi.fn(),
}));

import {
    fetchTrackRelease,
    fetchOrbiterRelease,
    fetchEntangledWorldRelease,
} from '../../../src/api/dataManager/loaders';
import { resolveUserDefaultPair, hasResolvedUserDefaultPair } from '../../../src/config/userDefaultPair';
import {
    storeLiveDefaultPair,
    storeOfflineDefaultPair,
    resetDefaultPairState,
} from '../../../src/config/defaultPairState';
import { Constants } from '../../../src/config/Constants';
import { __setClientConfigForTests } from '../../../src/api/clientConfig';
import { assembleConfig, type AssembledConfig, resetOrbiterFallbackNotification } from '../../../src/api/dataManager/assembler';

/** A load these tests expect to succeed, with its World. */
type Assembled = AssembledConfig & { entangledWorld: NonNullable<AssembledConfig['entangledWorld']> };
const assembled = async (...args: Parameters<typeof assembleConfig>) => (await assembleConfig(...args)) as Assembled;

const offline = new Error('Failed to fetch');

function orbiterRelease(orbiterId: string, version: number) {
    return {
        version,
        metadata: {
            orbiterId,
            orbiterName: orbiterId,
            parameters: { speed: { axis: 'speed', value: 0.5, min: 0, max: 2 } },
            orbiterJSONURL: 'orbiter.json',
        },
    };
}

function worldRelease(worldId: string, version: number) {
    return { version, metadata: { worldId, id: worldId, artName: worldId }, assets: {} };
}

/** A track whose own orbiter `orig-o` and world `orig-w` are unavailable: the server sent substitutes. */
function trackWithSubstitutes() {
    return {
        trackId: 't1',
        release: {
            version: 3,
            metadata: { trackId: 't1', trackName: 'Track', defaultOrbiterId: 'orig-o', defaultEntangledWorldId: 'orig-w' },
            assets: {},
        },
        hydration: {
            orbiterId: 'orig-o',
            orbiterRelease: null,
            orbiterFallbackId: 'sub-o',
            orbiterFallbackRelease: orbiterRelease('sub-o', 2),
            worldId: 'orig-w',
            worldVersion: 7,
            worldRelease: null,
            worldFallbackId: 'sub-w',
            worldFallbackRelease: worldRelease('sub-w', 1),
        },
    };
}

/** A track whose orbiter and world are linked by id only, so both are fetched. */
function trackLinkedById() {
    return {
        trackId: 't2',
        release: {
            version: 1,
            metadata: { trackId: 't2', trackName: 'Track', defaultOrbiterId: 'o2', defaultEntangledWorldId: 'w2' },
            assets: {},
        },
    };
}

function pair(prefix: string) {
    return {
        orbiterId: `${prefix}-orbiter`,
        orbiterVersion: 6,
        orbiterRelease: orbiterRelease(`${prefix}-orbiter`, 6),
        worldId: `${prefix}-world`,
        worldVersion: 4,
        worldRelease: worldRelease(`${prefix}-world`, 4),
        resolvedAt: 1,
    };
}

beforeEach(() => {
    Constants.clearAllCaches();
    resetDefaultPairState();
    resetOrbiterFallbackNotification();
    vi.clearAllMocks();
    // No client config: offline, so the platform's choice is unknown.
    __setClientConfigForTests({ answered: false });
    vi.mocked(resolveUserDefaultPair).mockResolvedValue({ orbiterId: null, worldId: null });
    vi.mocked(hasResolvedUserDefaultPair).mockReturnValue(false);
});

describe('a track that carries substitutes', () => {
    beforeEach(() => {
        vi.mocked(fetchTrackRelease).mockResolvedValue(trackWithSubstitutes());
    });

    it('plays them when a download asks for them by their own ids', async () => {
        const combined = await assembled({
            trackId: 't1',
            trackVersion: 3,
            orbiterId: 'sub-o',
            orbiterVersion: 2,
            entangledWorldId: 'sub-w',
            entangledWorldVersion: 1,
        });

        expect(fetchEntangledWorldRelease).not.toHaveBeenCalled();
        expect(fetchOrbiterRelease).not.toHaveBeenCalled();
        expect(combined.entangledWorld.worldId).toBe('sub-w');
        expect(combined.orbiter.orbiterId).toBe('sub-o');
    });

    it('plays them online, where the request names the originals', async () => {
        const combined = await assembled({ trackId: 't1' });

        expect(fetchEntangledWorldRelease).not.toHaveBeenCalled();
        expect(fetchOrbiterRelease).not.toHaveBeenCalled();
        expect(combined.request.entangledWorldId).toBe('sub-w');
        expect(combined.request.entangledWorldVersion).toBe(1);
        expect(combined.request.orbiterId).toBe('sub-o');
    });

    it('plays them when the request pins the originals at their own versions', async () => {
        const combined = await assembled({
            trackId: 't1',
            orbiterId: 'orig-o',
            orbiterVersion: 5,
            entangledWorldId: 'orig-w',
            entangledWorldVersion: 7,
        });

        expect(fetchEntangledWorldRelease).not.toHaveBeenCalled();
        expect(fetchOrbiterRelease).not.toHaveBeenCalled();
        expect(combined.entangledWorld.worldId).toBe('sub-w');
        expect(combined.orbiter.orbiterId).toBe('sub-o');
    });
});

describe('a world and orbiter that cannot be loaded', () => {
    beforeEach(() => {
        vi.mocked(fetchTrackRelease).mockImplementation(async () => trackLinkedById());
        vi.mocked(fetchOrbiterRelease).mockImplementation(async (orbiterId: string) => ({ error: offline, orbiterId }));
        vi.mocked(fetchEntangledWorldRelease).mockRejectedValue(offline);
    });

    it('take the pair a download stored when nothing can be asked', async () => {
        storeOfflineDefaultPair(pair('stored'));

        const combined = await assembled({ trackId: 't2' });

        expect(combined.entangledWorld.worldId).toBe('stored-world');
        expect(combined.orbiter.orbiterId).toBe('stored-orbiter');
    });

    it('take the pair this session already resolved when the connection drops later', async () => {
        storeOfflineDefaultPair(pair('stored'));
        storeLiveDefaultPair(pair('live'));
        vi.mocked(hasResolvedUserDefaultPair).mockReturnValue(true);

        const combined = await assembled({ trackId: 't2' });

        expect(combined.entangledWorld.worldId).toBe('live-world');
        expect(combined.orbiter.orbiterId).toBe('live-orbiter');
    });

    it("take the platform's pair online, never the stored copy", async () => {
        storeOfflineDefaultPair(pair('stored'));
        const platform = pair('platform');
        __setClientConfigForTests({ defaults: { orbiterId: platform.orbiterId, worldId: platform.worldId } });
        vi.mocked(fetchOrbiterRelease).mockImplementation(async (orbiterId: string) => (
            orbiterId === platform.orbiterId ? { release: platform.orbiterRelease } : { error: offline, orbiterId }
        ));
        vi.mocked(fetchEntangledWorldRelease).mockImplementation(async (worldId: string) => {
            if (worldId === platform.worldId) return { release: platform.worldRelease };
            throw offline;
        });

        const combined = await assembled({ trackId: 't2' });

        expect(combined.entangledWorld.worldId).toBe('platform-world');
        expect(combined.orbiter.orbiterId).toBe('platform-orbiter');
    });

    it('fall to the stub, stamped with their own ids, when there is no pair at all', async () => {
        const combined = await assembled({ trackId: 't2' });

        expect(combined.entangledWorld.worldId).toBe('w2');
        expect(combined.orbiter.orbiterId).toBe('o2');
    });
});

describe('the edges of a substitute and a pair', () => {
    it('finds a substitute with no version of its own, which a download records unpinned', async () => {
        const payload = trackWithSubstitutes();
        delete (payload.hydration.worldFallbackRelease as { version?: number }).version;
        vi.mocked(fetchTrackRelease).mockResolvedValue(payload);

        const combined = await assembled({
            trackId: 't1',
            orbiterId: 'sub-o',
            orbiterVersion: 2,
            entangledWorldId: 'sub-w',
            entangledWorldVersion: null,
        });

        expect(fetchEntangledWorldRelease).not.toHaveBeenCalled();
        expect(combined.entangledWorld.worldId).toBe('sub-w');
        // Not the original's version 7: that number says nothing about the substitute.
        expect(combined.request.entangledWorldVersion).not.toBe(7);
    });

    it('answers for an original the hydration names only through the track', async () => {
        const payload = trackWithSubstitutes();
        delete (payload.hydration as { orbiterId?: string }).orbiterId;
        delete (payload.hydration as { worldId?: string }).worldId;
        vi.mocked(fetchTrackRelease).mockResolvedValue(payload);

        const combined = await assembled({ trackId: 't1' });

        expect(fetchEntangledWorldRelease).not.toHaveBeenCalled();
        expect(fetchOrbiterRelease).not.toHaveBeenCalled();
        expect(combined.entangledWorld.worldId).toBe('sub-w');
        expect(combined.orbiter.orbiterId).toBe('sub-o');
    });

    it('resolves the pair once for both halves', async () => {
        storeOfflineDefaultPair(pair('stored'));
        vi.mocked(fetchTrackRelease).mockImplementation(async () => trackLinkedById());
        vi.mocked(fetchOrbiterRelease).mockImplementation(async (orbiterId: string) => ({ error: offline, orbiterId }));
        vi.mocked(fetchEntangledWorldRelease).mockRejectedValue(offline);

        await assembleConfig({ trackId: 't2' });

        expect(resolveUserDefaultPair).toHaveBeenCalledTimes(1);
    });

    it('never brings back the entity that just failed, or an unavailable marker', async () => {
        storeOfflineDefaultPair({
            ...pair('stored'),
            orbiterId: 'o2',
            orbiterRelease: orbiterRelease('o2', 6),
            worldRelease: { unavailable: true },
        });
        vi.mocked(fetchTrackRelease).mockImplementation(async () => trackLinkedById());
        vi.mocked(fetchOrbiterRelease).mockImplementation(async (orbiterId: string) => ({ error: offline, orbiterId }));
        vi.mocked(fetchEntangledWorldRelease).mockRejectedValue(offline);

        const combined = await assembled({ trackId: 't2' });

        // Both fall to the stub, stamped with the track's own ids.
        expect(combined.orbiter.orbiterId).toBe('o2');
        // Not the stored copy of the orbiter that just failed (that one is version 6).
        expect(combined.request.orbiterVersion).not.toBe(6);
        expect(combined.entangledWorld.worldId).toBe('w2');
        expect(combined.entangledWorld.artName).not.toBe('stored-world');
    });
});
