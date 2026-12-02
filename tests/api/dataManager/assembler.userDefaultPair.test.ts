// @vitest-environment jsdom
// (src/config/Constants.ts touches `navigator`/`window` at import time — same reason the sibling
//  assembler.test.js asks for jsdom.)
//
// The assembler's second rung: the person's own default pair. It is reached in exactly two places
// and neither of them is "instead of the track" — the track's own orbiter and world always win
// while they can be played. What is pinned here is that their pair answers where a built-in stub
// used to, and that nothing changes at all for somebody who never chose one.
import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';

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
    hasResolvedUserDefaultPair: () => true,
}));

import {
    fetchTrackRelease,
    fetchOrbiterRelease,
    fetchEntangledWorldRelease,
} from '../../../src/api/dataManager/loaders';
import notifications from '../../../src/core/AppNotifications';
import { resolveUserDefaultPair } from '../../../src/config/userDefaultPair';
import { Constants } from '../../../src/config/Constants';
import { resetDefaultPairState } from '../../../src/config/defaultPairState';
import { DEFAULT_ORBITER_FALLBACK } from '../../../src/defaults/orbiterFallback';
import {
    assembleConfig,
    resetOrbiterFallbackNotification,
} from '../../../src/api/dataManager/assembler';

const NO_PAIR = { orbiterId: null, worldId: null };

function makeTrackPayload({ defaultOrbiterId = 'o1', defaultEntangledWorldId = 'w1' } = {}) {
    return {
        trackId: 't1',
        release: {
            version: 'tv1',
            metadata: {
                trackId: 't1',
                trackName: 'Test Track',
                defaultOrbiterId,
                defaultEntangledWorldId,
            },
            assets: {},
        },
    };
}

function makeOrbiterPayload({ orbiterId = 'o1', version = 'ov1' } = {}) {
    return {
        success: true,
        orbiterId,
        release: {
            version,
            metadata: {
                orbiterId,
                orbiterName: 'Test Orbiter',
                parameters: { speed: { axis: 'speed', value: 0.5, min: 0, max: 2 } },
                orbiterJSONURL: 'orbiter.json',
            },
        },
    };
}

function makeWorldPayload({ worldId = 'w1', version = 'wv1' } = {}) {
    return {
        success: true,
        worldId,
        release: {
            version,
            metadata: { worldId, artName: 'Test World' },
            assets: {},
        },
    };
}

beforeEach(() => {
    Constants.clearAllCaches();
    resetDefaultPairState();
    resetOrbiterFallbackNotification();
    vi.clearAllMocks();
    (resolveUserDefaultPair as unknown as Mock).mockResolvedValue(NO_PAIR);
});

describe('a track that names no orbiter', () => {
    it('plays with the orbiter the person chose', async () => {
        (resolveUserDefaultPair as unknown as Mock).mockResolvedValue({ orbiterId: 'mine', worldId: null });
        (fetchTrackRelease as unknown as Mock).mockResolvedValue(makeTrackPayload({ defaultOrbiterId: null as never }));
        (fetchOrbiterRelease as unknown as Mock).mockResolvedValue(makeOrbiterPayload({ orbiterId: 'mine', version: 'ov9' }));
        (fetchEntangledWorldRelease as unknown as Mock).mockResolvedValue(makeWorldPayload());

        const combined = await assembleConfig({ trackId: 't1' });

        expect(combined!.orbiter.orbiterId).toBe('mine');
        expect(fetchOrbiterRelease).toHaveBeenCalledWith('mine', expect.objectContaining({ version: null }));
    });

    it('still reaches the built-in orbiter when nobody chose one', async () => {
        (fetchTrackRelease as unknown as Mock).mockResolvedValue(makeTrackPayload({ defaultOrbiterId: null as never }));
        (fetchOrbiterRelease as unknown as Mock).mockResolvedValue(makeOrbiterPayload({ orbiterId: DEFAULT_ORBITER_FALLBACK.orbiterId }));
        (fetchEntangledWorldRelease as unknown as Mock).mockResolvedValue(makeWorldPayload());

        const combined = await assembleConfig({ trackId: 't1' });

        expect(combined!.orbiter.orbiterId).toBe(DEFAULT_ORBITER_FALLBACK.orbiterId);
    });
});

describe("a track whose orbiter has gone away", () => {
    it('plays with the orbiter the person chose instead of the stub, and still says so', async () => {
        (resolveUserDefaultPair as unknown as Mock).mockResolvedValue({ orbiterId: 'mine', worldId: null });
        (fetchTrackRelease as unknown as Mock).mockResolvedValue(makeTrackPayload());
        (fetchOrbiterRelease as unknown as Mock).mockImplementation(async (orbiterId) => {
            if (orbiterId === 'o1') return { error: new Error('orbiter-not-found'), orbiterId, isNotFound: true };
            return makeOrbiterPayload({ orbiterId: 'mine', version: 'ov9' });
        });
        (fetchEntangledWorldRelease as unknown as Mock).mockResolvedValue(makeWorldPayload());

        const combined = await assembleConfig({ trackId: 't1' });

        expect(combined!.orbiter.orbiterId).toBe('mine');
        // What the author paired the track with is not what is playing — that is worth a word.
        expect(notifications.showToast).toHaveBeenCalled();
    });

    it('falls to the stub when their orbiter cannot be played either', async () => {
        (resolveUserDefaultPair as unknown as Mock).mockResolvedValue({ orbiterId: 'mine', worldId: null });
        (fetchTrackRelease as unknown as Mock).mockResolvedValue(makeTrackPayload());
        (fetchOrbiterRelease as unknown as Mock).mockImplementation(async (orbiterId) => {
            if (orbiterId === 'o1') return { error: new Error('orbiter-not-found'), orbiterId, isNotFound: true };
            throw new Error('orbiter-not-found');
        });
        (fetchEntangledWorldRelease as unknown as Mock).mockResolvedValue(makeWorldPayload());

        const combined = await assembleConfig({ trackId: 't1' });

        expect(combined!.orbiter.orbiterId).toBe('o1');
    });
});

describe('a track that names no world', () => {
    it('plays in the world the person chose', async () => {
        (resolveUserDefaultPair as unknown as Mock).mockResolvedValue({ orbiterId: null, worldId: 'my-world' });
        (fetchTrackRelease as unknown as Mock).mockResolvedValue(makeTrackPayload({ defaultEntangledWorldId: null as never }));
        (fetchOrbiterRelease as unknown as Mock).mockResolvedValue(makeOrbiterPayload());
        (fetchEntangledWorldRelease as unknown as Mock).mockResolvedValue(makeWorldPayload({ worldId: 'my-world', version: 'wv9' }));

        const combined = await assembleConfig({ trackId: 't1' });

        expect(combined!.entangledWorld!.worldId).toBe('my-world');
        expect(fetchEntangledWorldRelease).toHaveBeenCalledWith('my-world', expect.objectContaining({ version: null }));
    });

    it('leaves the built-in default world alone when nobody chose one', async () => {
        (fetchTrackRelease as unknown as Mock).mockResolvedValue(makeTrackPayload({ defaultEntangledWorldId: null as never }));
        (fetchOrbiterRelease as unknown as Mock).mockResolvedValue(makeOrbiterPayload());

        const combined = await assembleConfig({ trackId: 't1' });

        expect(fetchEntangledWorldRelease).not.toHaveBeenCalled();
        expect(combined!.entangledWorld).toBeTruthy();
    });
});

describe('a track that carries a pair of its own', () => {
    it('is never touched by the preference — the author paired it', async () => {
        (resolveUserDefaultPair as unknown as Mock).mockResolvedValue({ orbiterId: 'mine', worldId: 'my-world' });
        (fetchTrackRelease as unknown as Mock).mockResolvedValue(makeTrackPayload());
        (fetchOrbiterRelease as unknown as Mock).mockResolvedValue(makeOrbiterPayload());
        (fetchEntangledWorldRelease as unknown as Mock).mockResolvedValue(makeWorldPayload());

        const combined = await assembleConfig({ trackId: 't1' });

        expect(combined!.orbiter.orbiterId).toBe('o1');
        expect(combined!.entangledWorld!.worldId).toBe('w1');
        // Not even asked for: a live pair never waits on a settings read.
        expect(resolveUserDefaultPair).not.toHaveBeenCalled();
    });
});

describe('a default pair that has gone away since it was chosen', () => {
    it('falls to the built-in orbiter, stamped with the built-in id and said quietly', async () => {
        (resolveUserDefaultPair as unknown as Mock).mockResolvedValue({ orbiterId: 'deleted-orbiter', worldId: null });
        (fetchTrackRelease as unknown as Mock).mockResolvedValue(makeTrackPayload({ defaultOrbiterId: null as never }));
        (fetchOrbiterRelease as unknown as Mock).mockImplementation(async (orbiterId) => {
            if (orbiterId === 'deleted-orbiter') throw new Error('orbiter-not-found');
            return makeOrbiterPayload({ orbiterId: DEFAULT_ORBITER_FALLBACK.orbiterId });
        });
        (fetchEntangledWorldRelease as unknown as Mock).mockResolvedValue(makeWorldPayload());

        const combined = await assembleConfig({ trackId: 't1' });

        // Not their dead id: a stub stamped with it would be cached under an orbiter they cannot
        // open, and read back as that orbiter for the rest of the session.
        expect(combined!.orbiter.orbiterId).toBe(DEFAULT_ORBITER_FALLBACK.orbiterId);
        // And no unavailable notice: this track never named an orbiter, so nothing of anyone's is
        // missing from it.
        expect(notifications.showToast).not.toHaveBeenCalled();
    });

    it('leaves a track with no world on the built-in world, silently', async () => {
        (resolveUserDefaultPair as unknown as Mock).mockResolvedValue({ orbiterId: null, worldId: 'deleted-world' });
        (fetchTrackRelease as unknown as Mock).mockResolvedValue(makeTrackPayload({ defaultEntangledWorldId: null as never }));
        (fetchOrbiterRelease as unknown as Mock).mockResolvedValue(makeOrbiterPayload());
        (fetchEntangledWorldRelease as unknown as Mock).mockRejectedValue(new Error('world-not-found'));

        const combined = await assembleConfig({ trackId: 't1' });

        expect(combined!.entangledWorld).toBeTruthy();
        expect(combined!.entangledWorld!.worldId).not.toBe('deleted-world');
        expect(notifications.showToast).not.toHaveBeenCalled();
    });
});
