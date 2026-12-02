// @vitest-environment jsdom
// (loaders.js registers a window 'message' listener at import time, and
//  Constants.js touches `navigator` at import time — both require a
//  browser-like global, so this file runs in jsdom.)
//
// Tests-first: characterization tests that LOCK CURRENT behavior of
// src/api/dataManager/loaders.ts — the raw fetch + Constants-cache pipeline that
// a future refactor will lift the global Constants cache out of. No production
// behavior is changed by these tests; they pass against the code AS IT IS NOW.
//
// The HTTP layer (fetchJsonFromApi), the notifications singleton, and getT are
// mocked. The REAL Constants singleton is used so cache HIT/MISS round-trips are
// genuine (clearAllCaches() between tests keeps it isolated).
import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';

// --- mock the HTTP layer + notifications + i18n ----------------------------
vi.mock('../../../src/api/httpClient', () => ({
    fetchJsonFromApi: vi.fn(),
}));
vi.mock('../../../src/core/AppNotifications', () => ({
    default: { showToast: vi.fn() },
}));
vi.mock('../../../src/i18n/index', () => ({
    getT: vi.fn(() => (key: string) => key),
}));

import { fetchJsonFromApi } from '../../../src/api/httpClient';
import notifications from '../../../src/core/AppNotifications';
import { Constants } from '../../../src/config/Constants';
import {
    fetchTrackRelease,
    fetchOrbiterRelease,
    fetchEntangledWorldRelease,
    fetchReleaseFromApi,
    resolveStorageAssetURL,
    resetStorageBaseCache,
    resetPrunedVersionMemo,
} from '../../../src/api/dataManager/loaders';

// Build a minimal fake Response that fetchReleaseFromApi understands.
function fakeResponse({ ok = true, status = 200, json }: { ok?: boolean; status?: number; json?: unknown } = {}) {
    return {
        ok,
        status,
        json: vi.fn(async () => (typeof json === 'function' ? (json as () => unknown)() : json)),
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    Constants.clearAllCaches();
    resetPrunedVersionMemo();
    (Constants as unknown as { TRACK_ID: unknown }).TRACK_ID = null;
    resetStorageBaseCache();
    // Reset window globals the storage-base resolver consults.
    delete (window as unknown as Record<string, unknown>).STORAGE_BASE;
    delete (window as unknown as Record<string, unknown>).VITE_PUBLIC_HERBARIUM_BASE;
    delete (window as unknown as Record<string, unknown>).PUBLIC_HERBARIUM_BASE;
    delete (window as unknown as Record<string, unknown>).__PUBLIC_HERBARIUM_BASE__;
    delete (window as unknown as Record<string, unknown>).ASSET_BASE;
    delete (window as unknown as Record<string, unknown>).ASSETS_BASE;
    delete (window as unknown as Record<string, unknown>).STORAGE_BASE_URL;
    delete (window as unknown as Record<string, unknown>).PUBLIC_STORAGE_BASE;
});

// ===========================================================================
// fetchTrackRelease — cache HIT vs cache MISS
// ===========================================================================
describe('fetchTrackRelease', () => {
    it('cache HIT: returns the cached release without any HTTP call', async () => {
        const cached = { success: true, trackId: 't1', cached: true };
        Constants.setTrackRelease('t1', cached);

        const result = await fetchTrackRelease('t1');

        expect(result).toBe(cached);
        expect(fetchJsonFromApi).not.toHaveBeenCalled();
    });

    it('cache MISS: fetches, writes to Constants, and returns the STORED value', async () => {
        const payload = { success: true, trackId: 't1', fresh: true };
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(fakeResponse({ json: payload }));

        const result = await fetchTrackRelease('t1');

        expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
        // setTrackRelease returns the stored release; the loader returns that.
        expect(result).toBe(payload);
        // And the value is now in the cache (a subsequent get is a HIT).
        expect(Constants.getTrackRelease('t1')).toBe(payload);
    });

    it('cache MISS path hits the /tracks/<id>/release endpoint with the track label', async () => {
        const payload = { success: true };
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(fakeResponse({ json: payload }));

        await fetchTrackRelease('abc');

        const [path] = (fetchJsonFromApi as unknown as Mock).mock.calls[0];
        expect(path).toContain('/tracks/abc/release');
    });

    it('throws when trackId is missing', async () => {
        await expect(fetchTrackRelease(undefined as never)).rejects.toThrow(
            'trackId is required to fetch track release data.'
        );
        expect(fetchJsonFromApi).not.toHaveBeenCalled();
    });

    it('cached-but-unhydrated + hydrate requested: re-fetches instead of returning the cache', async () => {
        // A cached release WITHOUT hydration.orbiterRelease/worldRelease does not satisfy
        // a hydrate request, so the loader bypasses the cache and fetches.
        Constants.setTrackRelease('t1', { success: true, noHydration: true });
        const hydrated = {
            success: true,
            hydration: { orbiterRelease: {}, worldRelease: {} },
        };
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(fakeResponse({ json: hydrated }));

        const result = await fetchTrackRelease('t1', { hydrate: 'full' });

        expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
        expect(result).toBe(hydrated);
    });

    it('cached-AND-hydrated + hydrate requested: HIT, no HTTP', async () => {
        const cached = {
            success: true,
            hydration: { orbiterRelease: {}, worldRelease: {} },
        };
        Constants.setTrackRelease('t1', cached);

        const result = await fetchTrackRelease('t1', { hydrate: 'full' });

        expect(result).toBe(cached);
        expect(fetchJsonFromApi).not.toHaveBeenCalled();
    });

    // A stored session names the version it was built against, but versions get pruned and
    // deleted. The pin is a preference, not a requirement — losing it must not fail the load.
    it('pinned version that no longer exists: falls back to the latest release', async () => {
        const live = { success: true, trackId: 't1', release: { version: 5 } };
        (fetchJsonFromApi as unknown as Mock)
            .mockResolvedValueOnce(fakeResponse({ ok: false, status: 404, json: {} }))
            .mockResolvedValueOnce(fakeResponse({ json: live }));

        const result = await fetchTrackRelease('t1', { version: 3 });

        expect(result).toBe(live);
        expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
        expect((fetchJsonFromApi as unknown as Mock).mock.calls[0][0]).toContain('version=3');
        expect((fetchJsonFromApi as unknown as Mock).mock.calls[1][0]).not.toContain('version=');
    });

    it('pinned version fallback caches under live, never under the pruned version', async () => {
        const live = { success: true, trackId: 't1', release: { version: 5 } };
        (fetchJsonFromApi as unknown as Mock)
            .mockResolvedValueOnce(fakeResponse({ ok: false, status: 404, json: {} }))
            .mockResolvedValueOnce(fakeResponse({ json: live }));

        await fetchTrackRelease('t1', { version: 3 });

        // Caching the live payload under "3" would hand a later reader the wrong version.
        expect(Constants.getTrackRelease('t1', { version: 3 })).toBeFalsy();
        expect(Constants.getTrackRelease('t1')).toBe(live);
    });

    it('unversioned not-found is NOT retried — the track itself is gone', async () => {
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(fakeResponse({ ok: false, status: 404, json: {} }));

        await expect(fetchTrackRelease('t1')).rejects.toThrow('track-not-found');
        expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
    });

    it('version 0 is a real pin, not a blank — a 404 on it still falls back', async () => {
        const live = { success: true, trackId: 't1' };
        (fetchJsonFromApi as unknown as Mock)
            .mockResolvedValueOnce(fakeResponse({ ok: false, status: 404, json: {} }))
            .mockResolvedValueOnce(fakeResponse({ json: live }));

        const result = await fetchTrackRelease('t1', { version: 0 });

        expect(result).toBe(live);
        expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
    });

    it('a pin already proven gone is not requested again on the next load', async () => {
        const live = { success: true, trackId: 't1' };
        (fetchJsonFromApi as unknown as Mock)
            .mockResolvedValueOnce(fakeResponse({ ok: false, status: 404, json: {} }))
            .mockResolvedValueOnce(fakeResponse({ json: live }));
        await fetchTrackRelease('t1', { version: 3 });
        expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);

        // Second load, cold cache, same dead pin: go straight to live — no repeat 404.
        Constants.clearAllCaches();
        (fetchJsonFromApi as unknown as Mock).mockClear();
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(fakeResponse({ json: live }));

        const again = await fetchTrackRelease('t1', { version: 3 });

        expect(again).toBe(live);
        expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
        expect((fetchJsonFromApi as unknown as Mock).mock.calls[0][0]).not.toContain('version=');
    });

    it('a non-404 failure on a versioned request is not retried', async () => {
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(
            fakeResponse({ ok: false, status: 500, json: { message: 'boom' } })
        );

        await expect(fetchTrackRelease('t1', { version: 3 })).rejects.toThrow('boom');
        expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
    });
});

// ===========================================================================
// fetchOrbiterRelease — cache HIT/MISS + fallback semantics
// ===========================================================================
describe('fetchOrbiterRelease', () => {
    it('threads the caller abort signal into the release request', async () => {
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(fakeResponse({ json: { success: true, release: { version: 1 } } }));
        const controller = new AbortController();

        await fetchOrbiterRelease('o-signal', { signal: controller.signal });

        expect(fetchJsonFromApi).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ signal: controller.signal }),
        );
    });

    it('cache HIT: returns the cached release without any HTTP call', async () => {
        const cached = { success: true, orbiterId: 'o1' };
        Constants.setOrbiterRelease('o1', cached);

        const result = await fetchOrbiterRelease('o1');

        expect(result).toBe(cached);
        expect(fetchJsonFromApi).not.toHaveBeenCalled();
    });

    it('cache MISS: fetches, writes, and returns the STORED value', async () => {
        const payload = { success: true, orbiterId: 'o1' };
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(fakeResponse({ json: payload }));

        const result = await fetchOrbiterRelease('o1');

        expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
        expect(result).toBe(payload);
        expect(Constants.getOrbiterRelease('o1')).toBe(payload);
    });

    it('throws when orbiterId is missing', async () => {
        await expect(fetchOrbiterRelease(undefined as never)).rejects.toThrow(
            'orbiterId is required to fetch orbiter release data.'
        );
    });

    it('on failure with useFallback (default): returns the error-object instead of throwing', async () => {
        // A 500 with no body → fetchReleaseFromApi throws; the loader catches it.
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(
            fakeResponse({ ok: false, status: 500, json: null })
        );

        const result = await fetchOrbiterRelease('o1', { version: 'v9' });

        expect(result).toMatchObject({
            orbiterId: 'o1',
            version: 'v9',
            isNotFound: false,
        });
        expect(result!.error).toBeInstanceOf(Error);
        // Nothing got cached on the failure path.
        expect(Constants.getOrbiterRelease('o1', { version: 'v9' })).toBeNull();
    });

    it('on failure with useFallback:false: rethrows the underlying error', async () => {
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(
            fakeResponse({ ok: false, status: 500, json: null })
        );

        await expect(
            fetchOrbiterRelease('o1', { useFallback: false })
        ).rejects.toThrow();
    });

    it('error-object marks isNotFound:true when the underlying error is orbiter-not-found (404)', async () => {
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(
            fakeResponse({ ok: false, status: 404, json: null })
        );

        const result = await fetchOrbiterRelease('o1');

        expect(result!.isNotFound).toBe(true);
    });
});

// ===========================================================================
// fetchEntangledWorldRelease — cache HIT/MISS
// ===========================================================================
describe('fetchEntangledWorldRelease', () => {
    it('threads the caller abort signal into the release request', async () => {
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(fakeResponse({ json: { success: true, release: { version: 1 } } }));
        const controller = new AbortController();

        await fetchEntangledWorldRelease('w-signal', { signal: controller.signal });

        expect(fetchJsonFromApi).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ signal: controller.signal }),
        );
    });

    it('cache HIT: returns the cached release without any HTTP call', async () => {
        const cached = { success: true, worldId: 'w1' };
        Constants.setWorldRelease('w1', cached);

        const result = await fetchEntangledWorldRelease('w1');

        expect(result).toBe(cached);
        expect(fetchJsonFromApi).not.toHaveBeenCalled();
    });

    it('cache MISS: fetches, writes, and returns the STORED value', async () => {
        const payload = { success: true, worldId: 'w1' };
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(fakeResponse({ json: payload }));

        const result = await fetchEntangledWorldRelease('w1');

        expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
        expect(result).toBe(payload);
        expect(Constants.getWorldRelease('w1')).toBe(payload);
    });

    it('throws when worldId is missing', async () => {
        await expect(fetchEntangledWorldRelease(undefined as never)).rejects.toThrow(
            'entangled world id is required to fetch world release data.'
        );
    });
});

// ===========================================================================
// fetchReleaseFromApi — a framed page never signs in through its host
// ===========================================================================
describe('fetchReleaseFromApi — framed', () => {
    it('ignores auth messages from the framing page, and never asks it for a token', async () => {
        const postMessage = vi.fn();
        const originalParent = window.parent;
        Object.defineProperty(window, 'parent', { value: { postMessage }, configurable: true });
        try {
            for (const data of [
                { type: 'authToken', token: 'host-token' },
                { type: 'provide-auth', customToken: 'host-token' },
                { type: 'HOST_OUTPUT', version: '1.0', payload: { command: 'auth-token', data: { token: 'host-token' } } },
            ]) {
                window.dispatchEvent(new MessageEvent('message', { data, source: window.parent as unknown as MessageEventSource }));
            }
            (fetchJsonFromApi as unknown as Mock).mockResolvedValue(
                fakeResponse({ ok: false, status: 403, json: { message: 'forbidden' } })
            );

            await expect(fetchReleaseFromApi('/tracks/x/release', 'track')).rejects.toThrow('forbidden');

            expect((fetchJsonFromApi as unknown as Mock).mock.calls[0][1]).not.toHaveProperty('authToken');
            expect(postMessage).not.toHaveBeenCalled();
        } finally {
            Object.defineProperty(window, 'parent', { value: originalParent, configurable: true });
        }
    });

    it('non-403 failure (500) shows an error toast and throws', async () => {
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(
            fakeResponse({ ok: false, status: 500, json: { message: 'boom' } })
        );

        await expect(
            fetchReleaseFromApi('/tracks/x/release', 'track')
        ).rejects.toThrow('boom');
        expect(notifications.showToast).toHaveBeenCalledWith('boom', 'error');
    });

    it('404 throws an <entity>-not-found error WITHOUT a toast', async () => {
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(
            fakeResponse({ ok: false, status: 404, json: null })
        );

        await expect(
            fetchReleaseFromApi('/orbiters/x/release', 'orbiter')
        ).rejects.toThrow('orbiter-not-found');
        expect(notifications.showToast).not.toHaveBeenCalled();
    });

    it('ok response with success:false shows a toast and throws the payload message', async () => {
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(
            fakeResponse({ ok: true, status: 200, json: { success: false, message: 'nope' } })
        );

        await expect(
            fetchReleaseFromApi('/tracks/x/release', 'track')
        ).rejects.toThrow('nope');
        expect(notifications.showToast).toHaveBeenCalledWith('nope', 'error');
    });
});

// ===========================================================================
// resolveStorageAssetURL — http passthrough + base join
// ===========================================================================
describe('resolveStorageAssetURL', () => {
    it('passes through an absolute http(s) URL untouched', () => {
        expect(resolveStorageAssetURL('https://cdn.example.com/a.png')).toBe(
            'https://cdn.example.com/a.png'
        );
        expect(resolveStorageAssetURL('http://cdn.example.com/a.png')).toBe(
            'http://cdn.example.com/a.png'
        );
    });

    it('joins a relative key onto the resolved base, stripping leading slashes + trailing base slash', () => {
        (window as unknown as Record<string, unknown>).STORAGE_BASE = 'https://storage.example.com/';
        resetStorageBaseCache();

        expect(resolveStorageAssetURL('/icons/leaf.png')).toBe(
            'https://storage.example.com/icons/leaf.png'
        );
        expect(resolveStorageAssetURL('icons/leaf.png')).toBe(
            'https://storage.example.com/icons/leaf.png'
        );
    });

    it('returns null for a falsy or non-string key', () => {
        expect(resolveStorageAssetURL('')).toBeNull();
        expect(resolveStorageAssetURL(null)).toBeNull();
        expect(resolveStorageAssetURL(42)).toBeNull();
    });

    it('returns null for a relative key when no storage base is resolvable', () => {
        // No window.* base set and no env → base resolves to '' → null.
        resetStorageBaseCache();
        expect(resolveStorageAssetURL('icons/leaf.png')).toBeNull();
    });
});

describe('concurrent release loads share one request', () => {
    // A boot has two independent callers for the same release — the warm pass that fills the cache
    // ahead of a stage, and the voice's own load — and they overlap. Before coalescing, a measured
    // collection restore fetched one track release twice (1965ms, then 3683ms for the duplicate that
    // queued behind it). In a room that duplication is per deck, which is how the wait grew with the
    // number of decks.
    const hydrated = {
        success: true,
        trackId: 't-1',
        release: { assets: { hasCompressed: true } },
        hydration: { orbiterRelease: {}, worldRelease: {} },
    };

    it('issues ONE track fetch for callers that overlap, and both get the payload', async () => {
        let resolveFetch;
        (fetchJsonFromApi as unknown as Mock).mockReturnValueOnce(
            new Promise((resolve) => {
                resolveFetch = () => resolve(fakeResponse({ json: hydrated }));
            }),
        );

        // Started together, deliberately: the second must find the first still airborne. The cache is
        // written when the request LANDS, so nothing but the in-flight table can tell it it is a duplicate.
        const first = fetchTrackRelease('t-1', { hydrate: 2 });
        const second = fetchTrackRelease('t-1', { hydrate: 2 });
        resolveFetch!();
        const [a, b] = await Promise.all([first, second]);

        expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
        expect(a).toEqual(hydrated);
        // The SAME object, not merely an equal one: both callers land on the one cache write.
        expect(b).toBe(a);
    });

    it('does not pool a request that carries an AbortSignal', async () => {
        // One caller aborting must never cancel a load another caller asked for, so a request with a
        // signal keeps its own — the coalescing is a speed-up, never a change of ownership.
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(fakeResponse({ json: hydrated }));
        await Promise.all([
            fetchTrackRelease('t-2', { hydrate: 2, signal: new AbortController().signal }),
            fetchTrackRelease('t-2', { hydrate: 2, signal: new AbortController().signal }),
        ]);
        expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
    });

    it('releases the slot when a shared request fails, so the next caller retries', async () => {
        // A failure is not a verdict to remember. Both callers see it, and the load is retried by
        // whoever asks next rather than being cached as a permanent no.
        (fetchJsonFromApi as unknown as Mock).mockRejectedValueOnce(new Error('network down'));
        await Promise.all([
            fetchTrackRelease('t-3', { hydrate: 2 }).catch(() => null),
            fetchTrackRelease('t-3', { hydrate: 2 }).catch(() => null),
        ]);
        expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);

        (fetchJsonFromApi as unknown as Mock).mockResolvedValueOnce(fakeResponse({ json: { ...hydrated, trackId: 't-3' } }));
        await fetchTrackRelease('t-3', { hydrate: 2 });
        expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
    });

    it('shares an overlapping world release load too', async () => {
        let resolveFetch;
        (fetchJsonFromApi as unknown as Mock).mockReturnValueOnce(
            new Promise((resolve) => {
                resolveFetch = () => resolve(fakeResponse({ json: { success: true, release: { version: 3 } } }));
            }),
        );
        const both = Promise.all([
            fetchEntangledWorldRelease('w-1'),
            fetchEntangledWorldRelease('w-1'),
        ]);
        resolveFetch!();
        const [a, b] = await both;

        expect(fetchJsonFromApi).toHaveBeenCalledTimes(1);
        expect(b).toBe(a);
    });

    it('keeps a pinned version and the live release as separate loads', async () => {
        // Two different things are being asked for — "version 2" and "whatever is current" — and a
        // room pins its builds while an ordinary session does not. Pooling them would hand one
        // caller the other's build.
        (fetchJsonFromApi as unknown as Mock).mockResolvedValue(fakeResponse({ json: { success: true, release: { version: 2 } } }));
        await Promise.all([
            fetchEntangledWorldRelease('w-2', { version: 2 }),
            fetchEntangledWorldRelease('w-2'),
        ]);
        expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
    });
});

describe('a shared release request does not wait forever', () => {
    const hydrated = {
        success: true,
        release: { assets: { hasCompressed: true } },
        hydration: { orbiterRelease: {}, worldRelease: {} },
    };

    it('abandons a shared request that never answers, so the release is not wedged for good', async () => {
        // Unshared, a request the network never answered stranded only its own caller. Shared, it
        // would strand every later load of that release for the rest of the page, because they
        // all join the entry and the entry is only removed when the request settles.
        vi.useFakeTimers();
        try {
            (fetchJsonFromApi as unknown as Mock).mockImplementationOnce((_path, { signal }) => new Promise((_resolve, reject) => {
                signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
            }));
            const stalled = fetchTrackRelease('stall-1', { hydrate: 2 }).catch((error) => error);

            await vi.advanceTimersByTimeAsync(120_000);
            expect((await stalled)?.name).toBe('AbortError');

            // The slot is free again: the next load goes out rather than joining a dead one.
            (fetchJsonFromApi as unknown as Mock).mockResolvedValueOnce(fakeResponse({ json: hydrated }));
            await fetchTrackRelease('stall-1', { hydrate: 2 });
            expect(fetchJsonFromApi).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });
});
