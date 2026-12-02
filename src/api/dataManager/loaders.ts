/**
 * @file loaders.ts
 * @description Handles raw data fetching from API endpoints and HTTP operations.
 * @version 1.0.0
 * @author 𝐵𝓇𝓊𝓃𝒶 𝒢𝓊𝒶𝓇𝓃𝒾𝑒𝓇𝒾
 * @license MIT
 * @date 2025-01-11
 */

import notifications from '../../core/AppNotifications';
import { getT } from '../../i18n/index';
import { fetchJsonFromApi, type ApiRequestOptions } from '../httpClient';
import { getRoomGrantHeaders } from '../../room/roomGrant';
import { Constants } from '../../config/Constants';
// This closes a REAL import cycle: normalizers.js imports `resolveStorageAssetURL` from here. Both
// modules are fully linked at evaluation time, so it only holds because neither dereferences the
// other at top level — keep every call across this edge inside a function body (a module-scope call
// on either side would read a binding that is still in its TDZ, in bundler-dependent order).
import { normalizeTrackRelease, trackHasPlayableAudio, pickHydratedRelease, type Loose } from './normalizers';
import { bootTrace, bootTraceElapsed } from '../../boot/bootTrace';

/** The release cache a load reads and primes: the app's `Constants`, or a test's own. */
export type ReleaseCache = Pick<
    typeof Constants,
    'getTrackRelease' | 'setTrackRelease' | 'getOrbiterRelease' | 'setOrbiterRelease' | 'getWorldRelease' | 'setWorldRelease'
>;

/** The part of the release cache a track load uses. */
export type TrackReleaseCache = Pick<ReleaseCache, 'getTrackRelease' | 'setTrackRelease'>;

/** The globals a host page may name the storage base through, for builds without Vite's env. */
type StorageBaseGlobals = Partial<Record<
    | 'VITE_PUBLIC_HERBARIUM_BASE'
    | 'PUBLIC_HERBARIUM_BASE'
    | '__PUBLIC_HERBARIUM_BASE__'
    | 'STORAGE_BASE'
    | 'ASSET_BASE'
    | 'ASSETS_BASE'
    | 'STORAGE_BASE_URL'
    | 'PUBLIC_STORAGE_BASE',
    unknown
>>;

/** A failed release request, with what the backend said about it. */
type ReleaseFailure = Error & { unavailable?: unknown; code?: string };

let cachedStorageBase: string | null = null;

// ============================================================================
// Environment & Storage Resolution
// ============================================================================

function safeGetEnvValue(key: string): string | undefined {
    try {
        return import.meta?.env?.[key];
    } catch {
        return undefined;
    }
}

// Test-only hook: clear the module-level storage-base memo so a test can exercise
// resolveStorageBase()/resolveStorageAssetURL() against a fresh window each time.
// Behavior-neutral in production (the memo is simply recomputed on next access).
export function resetStorageBaseCache() {
    cachedStorageBase = null;
}

export function resolveStorageBase(): string {
    if (cachedStorageBase !== null) {
        return cachedStorageBase;
    }

    if (typeof window === 'undefined') {
        const envOnly =
            safeGetEnvValue('VITE_PUBLIC_HERBARIUM_BASE') ||
            safeGetEnvValue('VITE_STORAGE_BASE') ||
            safeGetEnvValue('VITE_ASSET_BASE') ||
            safeGetEnvValue('VITE_HERBARIUM_BASE');
        cachedStorageBase = envOnly ? envOnly.replace(/\/$/, '') : '';
        return cachedStorageBase;
    }

    const globals = window as unknown as StorageBaseGlobals;
    const candidates = [
        globals.VITE_PUBLIC_HERBARIUM_BASE,
        globals.PUBLIC_HERBARIUM_BASE,
        globals.__PUBLIC_HERBARIUM_BASE__,
        globals.STORAGE_BASE,
        globals.ASSET_BASE,
        globals.ASSETS_BASE,
        globals.STORAGE_BASE_URL,
        globals.PUBLIC_STORAGE_BASE,
        safeGetEnvValue('VITE_PUBLIC_HERBARIUM_BASE'),
        safeGetEnvValue('VITE_STORAGE_BASE'),
        safeGetEnvValue('VITE_ASSET_BASE'),
        safeGetEnvValue('VITE_HERBARIUM_BASE'),
    ];

    // Reject unsubstituted Vite tokens (e.g. "%VITE_HERBARIUM_BASE%") so a missing
    // build-time env var can never resolve into a broken storage URL.
    const match = candidates.find(
        (value): value is string => typeof value === 'string' && value.trim().length > 0 && !value.includes('%'),
    );
    cachedStorageBase = (match || '').replace(/\/$/, '');
    return cachedStorageBase;
}

export function resolveStorageAssetURL(key: unknown): string | null {
    if (!key || typeof key !== 'string') {
        return null;
    }
    // A blob: URL is an object this page minted (a local entry's waveform JSON) and is complete
    // as it is; prefixing the storage base would break it.
    if (/^(https?:\/\/|blob:)/i.test(key)) {
        return key;
    }
    const base = resolveStorageBase();
    if (!base) {
        return null;
    }
    const trimmed = key.replace(/^\/+/, '');
    return `${base}/${trimmed}`;
}

// ============================================================================
// API Fetching Helpers
// ============================================================================

function buildVersionQuery(version: string | number | null): string {
    return version ? `?version=${encodeURIComponent(String(version))}` : '';
}

function buildQueryString(params: Record<string, unknown> = {}): string {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
        if (value === null || value === undefined) {
            return;
        }
        const stringValue = typeof value === 'string' ? value.trim() : String(value);
        if (stringValue.length === 0) {
            return;
        }
        query.set(key, stringValue);
    });
    const serialized = query.toString();
    return serialized ? `?${serialized}` : '';
}

function buildTrackReleasePath(trackId: string, { version = null, hydrate = null }: { version?: string | number | null; hydrate?: string | null } = {}): string {
    const params = {
        version: version ?? null,
        hydrate: hydrate ?? null,
    };
    const query = buildQueryString(params);
    return `/tracks/${trackId}/release${query}`;
}

function normalizeHydrateValue(value: unknown): string | null {
    if (value === null || value === undefined) {
        return null;
    }
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            return null;
        }
        return String(value);
    }
    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed.length ? trimmed : null;
    }
    return null;
}

function hasHydratedReleases(payload: Loose | null | undefined): boolean {
    const hydration = payload?.hydration;
    if (!hydration || typeof hydration !== 'object') {
        return false;
    }
    // The FALLBACK release counts. A track whose linked orbiter or world is gone is hydrated
    // against a default instead, and the assembler builds the session from exactly that substitute
    // — so refusing it here made a seeded payload look thin, dropped the seed, and sent the voice
    // back to the network for a release it had already been handed. Offline that request cannot be
    // answered at all: the world and the engine never arrive and the stage boots with no audio.
    const orbiter = pickHydratedRelease(hydration.orbiterRelease, hydration.orbiterFallbackRelease);
    const world = pickHydratedRelease(hydration.worldRelease, hydration.worldFallbackRelease);
    return Boolean(orbiter && world);
}

async function readErrorBody(response: Response): Promise<Loose | null> {
    try {
        return await response.json();
    } catch {
        return null;
    }
}

function attachUnavailable(error: ReleaseFailure, body: Loose | null): ReleaseFailure {
    if (!body || typeof body !== 'object') {
        return error;
    }
    if (body.unavailable && typeof body.unavailable === 'object') {
        error.unavailable = body.unavailable;
    }
    if (typeof body.code === 'string') {
        error.code = body.code;
    }
    return error;
}

export async function fetchReleaseFromApi(
    path: string,
    entityLabel: string,
    { quiet = false, ...options }: ApiRequestOptions & { quiet?: boolean; cache?: RequestCache } = {},
): Promise<Loose | null> {
    // `quiet`: a load nobody asked for by name (an audio the app chose itself). A refusal throws as
    // usual, but says nothing: no toast.
    const fetchOptions: ApiRequestOptions & { cache?: RequestCache } = { ...options };

    // Room-mode boot: present the session grant on the gated entity/release load so every
    // participant loads the whole roster once, without their own per-entity permissions. This is the
    // one fetch-layer seam the track/orbiter/world release loads share; outside a room the header bag
    // is empty and the request is byte-identical.
    const grantHeaders = getRoomGrantHeaders();
    if (Object.keys(grantHeaders).length > 0) {
        fetchOptions.headers = { ...grantHeaders, ...(fetchOptions.headers ?? {}) };
    }

    if (entityLabel === 'Orbiter') {
        fetchOptions.cache = 'reload';
    }

    const startedAt = bootTraceElapsed();
    const response = await fetchJsonFromApi(path, fetchOptions);
    bootTrace('net', path, { tookMs: Math.round(bootTraceElapsed() - startedAt) });

    if (!response.ok) {
        const isNotFound = response.status === 404;
        const body = await readErrorBody(response);
        let message =
            (body && typeof body.message === 'string' && body.message) ||
            `${entityLabel} request failed (${response.status}).`;

        if (message === 'noReleaseYet') {
            message = `No release is available yet for the requested ${entityLabel.toLowerCase()}.`;
        }

        if (isNotFound) {
            throw attachUnavailable(
                new Error(`${entityLabel.toLowerCase()}-not-found`),
                body
            );
        }

        if (!quiet) notifications.showToast(message, 'error');
        throw attachUnavailable(new Error(message), body);
    }

    const payload = await response.json();
    if (!payload?.success) {
        const t = getT();
        const msg = payload?.message || t('notifications.apiError');
        if (!quiet) notifications.showToast(msg, 'error');
        throw new Error(msg);
    }

    return payload;
}

// ============================================================================
// Release Fetchers
// ============================================================================

/**
 * Which cache keys a primed payload may legitimately answer.
 *
 * The unversioned (`version: null`) key means "whatever is live". Seeding a payload there
 * unconditionally is how a PINNED release ends up served to a voice that asked for the live one —
 * the two are different bytes under the same key. A payload may claim the live key only when the
 * entity's own pointer agrees that it is live.
 *
 * @param payload a release response.
 */
function resolvePrimedReleaseKeys(payload: Loose): { version: number | null; isLive: boolean; } {
    const version = payload?.release?.version ?? null;
    if (version == null) return { version: null, isLive: true };

    // Claiming the live key needs POSITIVE evidence that this payload IS live. Treating a missing
    // pointer as proof of liveness let a pinned item — which carries no pointer of its own — be
    // written under the live key and answer every later unpinned request with the wrong bytes.
    const current = payload?.currentReleaseVersion ?? null;
    if (current != null) return { version, isLive: version === current };
    if (typeof payload?.isLatest === 'boolean') return { version, isLive: payload.isLatest };

    // No pointer, but the payload's own release list still says which version is newest.
    const versions = (Array.isArray(payload?.releases) ? payload.releases : [])
        .map((release: Loose | null) => release?.version)
        .filter((value: unknown): value is number => typeof value === 'number');
    if (versions.length > 0) return { version, isLive: version === Math.max(...versions) };

    // Nothing to check against: seed the exact version only. The voice re-fetches for a live
    // request, which costs a round trip — far cheaper than serving it a pinned release.
    return { version, isLive: false };
}

/**
 * Seed the global track-release cache with a payload we ALREADY have — the
 * `hydrationLevel=2` collection fetch returns, per item, the same hydrated release response the
 * per-voice `/tracks/{id}/release?hydrate=2` call would fetch again (the same backend builders).
 * Priming here turns each voice's release fetch into a warm cache hit, collapsing N slow
 * (multi-second) hydrated release calls into ZERO for a freshly loaded collection.
 *
 * Safe by construction: `fetchTrackRelease` only trusts a cached payload for a hydrated request
 * when `hasHydratedReleases(payload)` — a seed that turns out thin is simply ignored and the
 * voice falls back to the network.
 * @param payload the item's hydrated release response.
 * @returns true when seeded.
 */
export function primeTrackReleaseCache(trackId: unknown, payload: Loose | null | undefined): boolean {
    const id = typeof trackId === 'string' ? trackId : null;
    if (!id || !payload || typeof payload !== 'object') return false;
    // Seed only what fetchTrackRelease will actually honor for a hydrated request — otherwise the
    // seed is dead weight that reports success while every voice still re-fetches.
    if (!hasHydratedReleases(payload)) return false;
    const { version, isLive } = resolvePrimedReleaseKeys(payload);
    if (version != null) Constants.setTrackRelease(id, payload, { version });
    if (isLive) Constants.setTrackRelease(id, payload, { version: null });
    return true;
}

/** Same as `primeTrackReleaseCache`, for an orbiter-entity collection item. */
export function primeOrbiterReleaseCache(orbiterId: unknown, payload: Loose | null | undefined): boolean {
    const id = typeof orbiterId === 'string' ? orbiterId : null;
    if (!id || !payload || typeof payload !== 'object' || !payload.release) return false;
    const { version, isLive } = resolvePrimedReleaseKeys(payload);
    if (version != null) Constants.setOrbiterRelease(id, payload, { version });
    if (isLive) Constants.setOrbiterRelease(id, payload, { version: null });
    return true;
}

/** Same as `primeTrackReleaseCache`, for a world-entity collection item. */
export function primeWorldReleaseCache(worldId: unknown, payload: Loose | null | undefined): boolean {
    const id = typeof worldId === 'string' ? worldId : null;
    if (!id || !payload || typeof payload !== 'object' || !payload.release) return false;
    const { version, isLive } = resolvePrimedReleaseKeys(payload);
    if (version != null) Constants.setWorldRelease(id, payload, { version });
    if (isLive) Constants.setWorldRelease(id, payload, { version: null });
    return true;
}

/** Pinned requests already proven gone. Without this every later load repeats the dead
 *  request before the retry, doubling release traffic for the whole session. Keyed by the
 *  request path, so a different entity or version is unaffected. */
const prunedVersions = new Set<string>();

function prunedKey(entityLabel: string, path: string): string {
    return `${entityLabel}::${path}`;
}

/** Test seam: drop the memo of pinned versions proven missing. */
export function resetPrunedVersionMemo() {
    prunedVersions.clear();
}

/**
 * Fetches a release, tolerating a pinned version that no longer exists.
 *
 * A stored session names the version it was built against, but versions are not permanent:
 * retention prunes them and an author can delete one. The pin is a preference, not a
 * requirement — the latest release is always the default — so a version that 404s falls back
 * to live once rather than failing the whole load.
 *
 * Only a not-found on a *versioned* request is retried. An unversioned 404 means the entity
 * itself is gone, and every other error propagates untouched.
 *
 * @param buildPath Builds the request path for a version.
 * @param entityLabel Entity label used for error text, e.g. `'track'`.
 * @param version The requested version, or null for live.
 * @param [options] Passed to the request, so a caller that can be
 *   cancelled — an offline download resolving a manifest — is not left awaiting a stalled
 *   hydration it has already given up on.
 * @returns Payload and the version
 *   it actually came from — null when the pinned version was abandoned for live.
 */
async function fetchReleaseAllowingPrunedVersion(buildPath: (version: string | number | null) => string, entityLabel: string, version: string | number | null, { signal, quiet = false }: { signal?: AbortSignal; quiet?: boolean } = {}): Promise<{ payload: Loose | null; version: string | number | null; }> {
    // `== null` on purpose: only absent means "live". Version 0 is a value, not a blank.
    const isPinned = version != null && version !== '';
    if (isPinned && prunedVersions.has(prunedKey(entityLabel, buildPath(version)))) {
        return { payload: await fetchReleaseFromApi(buildPath(null), entityLabel, { signal, quiet }), version: null };
    }
    try {
        return { payload: await fetchReleaseFromApi(buildPath(version), entityLabel, { signal, quiet }), version };
    } catch (error) {
        const notFound = String((error as Error | null)?.message || '') === `${entityLabel.toLowerCase()}-not-found`;
        if (!isPinned || !notFound) {
            throw error;
        }
        prunedVersions.add(prunedKey(entityLabel, buildPath(version)));
        console.warn(
            `[DataManager] ${entityLabel} version ${version} no longer exists — loading the latest release instead.`
        );
        return { payload: await fetchReleaseFromApi(buildPath(null), entityLabel, { signal, quiet }), version: null };
    }
}

/**
 * Requests currently on the wire, keyed by exactly what they ask for. A release load has two
 * independent callers on every boot — the warm pass that fills the cache ahead of a stage, and the
 * voice's own load — and neither can see the other, because the only thing they share is the cache
 * and the cache is written at the END. So both issued the SAME request, at the same moment, and the
 * two then queued against each other — a collection restore was measured fetching one track release
 * twice, 1965ms for the first and 3683ms for the duplicate that was queued behind it. In a room that
 * pair is paid per DECK, which is why the wait grew with the number of decks.
 *
 * Coalescing here rather than at either caller because this is the one place that knows a request is
 * already airborne. The second caller awaits the first's promise and lands on the same cache write,
 * so a shared request is indistinguishable from a fast one.
 */
const inFlightReleases = new Map<string, Promise<Loose | null>>();

/** How long a SHARED release request may stay unanswered before it is abandoned — see
 *  `coalesceRelease`. Two minutes: comfortably past a voice's own 60s load deadline. */
const SHARED_RELEASE_TIMEOUT_MS = 120_000;

/**
 * Share one in-flight request between concurrent callers asking for exactly the same thing.
 *
 * Two callers are only allowed to share when nothing about them can diverge: an `AbortSignal` makes
 * them divergent (one caller aborting would cancel the other's load, which it never asked for), and
 * so does a non-default cache (tests hand in their own, and pooling across two caches would write a
 * payload into the wrong one). Those callers get their own request, exactly as before.
 *
 * The entry is removed when the request settles — success or failure — so a failed load is retried
 * by the next caller rather than being remembered as a permanent no.
 */
function coalesceRelease(
    requestKey: string,
    { signal = null, cache = Constants }: { signal?: AbortSignal | null; cache?: unknown } = {},
    run: (signal: AbortSignal | undefined) => Promise<Loose | null>,
): Promise<Loose | null> {
    if (signal || cache !== Constants) return run(signal ?? undefined);
    // The room grant is part of what is being asked: it decides which pool a release is read from.
    const key = `${requestKey}|${Object.values(getRoomGrantHeaders()).join(',')}`;
    const existing = inFlightReleases.get(key);
    if (existing) {
        bootTrace('net', `${requestKey} (shared)`);
        return existing;
    }
    // A shared request is given a lifetime of its own. Unshared, a request that the network never
    // answered stranded only the one caller that made it; shared, it would strand every later load
    // of that release for the rest of the page's life, because they all join the entry and the
    // entry is only removed when the request settles. Aborting is what lets it settle — and aborting
    // rather than merely forgetting the entry is deliberate: a forgotten request can still answer
    // late and write over a newer one in the cache, an aborted one cannot.
    //
    // Generous on purpose. The bound exists to end a request that will NEVER answer, not to
    // hurry a slow one: a voice that times out still heals itself if its load lands afterwards,
    // so this sits well past the voice's own deadline.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SHARED_RELEASE_TIMEOUT_MS);
    // What the map holds is the promise callers await, so it has to be the one carrying the cleanup —
    // `.finally` returns a new promise, and storing the inner one would leave the identity check below
    // comparing against something no caller ever saw.
    const promise = run(controller.signal).finally(() => {
        clearTimeout(timer);
        // Only ever clears OUR OWN entry: a later request for the same key may already have taken
        // the slot, and deleting that one would leave it uncoalesceable for the rest of its life.
        if (inFlightReleases.get(key) === promise) inFlightReleases.delete(key);
    });
    inFlightReleases.set(key, promise);
    return promise;
}

export async function fetchTrackRelease(
    trackId: string,
    { version = null, hydrate = null, hydration = null, hydrationLevel = null, force = false, quiet = false, cache = Constants, signal = null }: { version?: string | number | null; hydrate?: number | string | null; hydration?: number | string | null; hydrationLevel?: number | string | null; force?: boolean; quiet?: boolean; cache?: TrackReleaseCache; signal?: AbortSignal | null; } = {}
): Promise<Loose | null> {
    if (!trackId) {
        throw new Error('trackId is required to fetch track release data.');
    }

    const resolvedHydrate = normalizeHydrateValue(hydrate ?? hydration ?? hydrationLevel);
    const requiresHydration = Boolean(resolvedHydrate);
    const cached = cache.getTrackRelease(trackId, { version }) as Loose | null | undefined;
    // `force` bypasses the cache read (still writes): the cache keys on trackId+version but NOT on
    // hydration level, and `hasHydratedReleases` only checks the orbiter/world hydration — so a lean
    // entry can satisfy a hydrated request yet carry no audio. A caller that needs the FULL release
    // (see `ensurePlayableTrackRelease`) forces a real fetch past such an entry.
    if (!force && cached && (!requiresHydration || hasHydratedReleases(cached))) {
        return cached;
    }

    return coalesceRelease(
        `track:${trackId}:${version ?? ''}:${resolvedHydrate ?? ''}${force ? ':force' : ''}${quiet ? ':quiet' : ''}`,
        { signal, cache },
        async (requestSignal) => {
            const { payload, version: resolvedVersion } = await fetchReleaseAllowingPrunedVersion(
                (v) => buildTrackReleasePath(trackId, { version: v, hydrate: resolvedHydrate }),
                'track',
                version,
                { signal: requestSignal, quiet }
            );

            if (!payload) {
                return null;
            }

            // Cache under the version actually served, never the pruned one that was asked for.
            return cache.setTrackRelease(trackId, payload, { version: resolvedVersion });
        },
    );
}

/** True when a track release payload carries a playable audio source (the same fields the player reads
 *  after `normalizeTrackRelease` — mirrors `hasPlayableAudio` in the boot). */
export function trackReleaseHasPlayableAudio(payload: Loose | null | undefined): boolean {
    if (!payload) return false;
    return trackHasPlayableAudio(normalizeTrackRelease(payload));
}

/**
 * Resolve a track release that carries a PLAYABLE audio source, refetching past an audio-less cache
 * entry. The release cache keys on trackId+version but NOT hydration level, and `hasHydratedReleases`
 * only checks the orbiter/world hydration — so a lean entry primed from a collection's card payload can
 * satisfy a `hydrate:2` request yet have no audio URL, which is exactly what left auto-loaded room voices
 * with "no audio file URL". When the cached/first release lacks audio, force a real `hydrate:2` fetch and
 * RE-SEED the version-agnostic cache key the voice boot reads (an unpinned request resolves `version:null`)
 * so the boot resolves audio. Returns the playable release, or the best available when the network can do
 * no better (a genuinely audio-less track then fails honestly on its own tile).
 */
export async function ensurePlayableTrackRelease(trackId: string, { cache = Constants }: { cache?: TrackReleaseCache } = {}): Promise<Loose | null> {
    if (!trackId) return null;
    let release = await fetchTrackRelease(trackId, { hydrate: 2, cache });
    if (trackReleaseHasPlayableAudio(release)) return release;
    release = await fetchTrackRelease(trackId, { hydrate: 2, force: true, cache });
    if (trackReleaseHasPlayableAudio(release)) {
        // Replace the audio-less entry under the key the boot reads (unpinned → version null).
        cache.setTrackRelease(trackId, release, { version: null });
    }
    return release;
}

export async function fetchOrbiterRelease(
    orbiterId: string,
    { version = null, useFallback = true, quiet = false, cache = Constants, signal = null }: { version?: string | number | null; useFallback?: boolean; quiet?: boolean; cache?: ReleaseCache; signal?: AbortSignal | null; } = {},
): Promise<Loose | null> {
    if (!orbiterId) {
        throw new Error('orbiterId is required to fetch orbiter release data.');
    }

    const cached = cache.getOrbiterRelease(orbiterId, { version }) as Loose | null | undefined;
    if (cached) {
        return cached;
    }

    try {
        return await coalesceRelease(
            `orbiter:${orbiterId}:${version ?? ''}${quiet ? ':quiet' : ''}`,
            { signal, cache },
            async (requestSignal) => {
                const { payload, version: resolvedVersion } = await fetchReleaseAllowingPrunedVersion(
                    (v) => `/orbiters/${orbiterId}/release${buildVersionQuery(v)}`,
                    'orbiter',
                    version,
                    { signal: requestSignal, quiet }
                );

                if (!payload) {
                    return null;
                }

                return cache.setOrbiterRelease(orbiterId, payload, { version: resolvedVersion });
            },
        );
    } catch (error) {
        if (!useFallback) {
            throw error;
        }
        
        // Return error info for fallback handling in assembler
        const failure = error as ReleaseFailure | null;
        return {
            error: error,
            orbiterId,
            version,
            isNotFound: String(failure?.message || '').includes('orbiter-not-found'),
            unavailable: failure?.unavailable || null,
            code: failure?.code || null,
        };
    }
}

export async function fetchEntangledWorldRelease(
    worldId: string,
    { version = null, cache = Constants, signal = null, quiet = false }: { version?: string | number | null; cache?: ReleaseCache; signal?: AbortSignal | null; quiet?: boolean; } = {},
): Promise<Loose | null> {
    if (!worldId) {
        throw new Error('entangled world id is required to fetch world release data.');
    }

    const cached = cache.getWorldRelease(worldId, { version }) as Loose | null | undefined;
    if (cached) {
        return cached;
    }

    return coalesceRelease(
        `world:${worldId}:${version ?? ''}`,
        { signal, cache },
        async (requestSignal) => {
            const { payload, version: resolvedVersion } = await fetchReleaseAllowingPrunedVersion(
                (v) => `/entangled-worlds/${worldId}/release${buildVersionQuery(v)}`,
                'entangled world',
                version,
                { signal: requestSignal, quiet }
            );

            if (!payload) {
                return null;
            }

            return cache.setWorldRelease(worldId, payload, { version: resolvedVersion });
        },
    );
}
