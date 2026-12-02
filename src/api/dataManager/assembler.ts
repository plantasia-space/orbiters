/**
 * @file assembler.ts
 * @description Orchestrates fetching and combining track, orbiter, and world data into unified configurations.
 * @version 1.0.0
 * @author 𝐵𝓇𝓊𝓃𝒶 𝒢𝓊𝒶𝓇𝓃𝒾𝑒𝓇𝒾
 * @license MIT
 * @date 2025-01-11
 */

import { Constants } from '../../config/Constants';
import { getPlatformDefaults } from '../clientConfig';
import { createDefaultOrbiterFallback, DEFAULT_ORBITER_FALLBACK, type OrbiterFallbackOptions } from '../../defaults/orbiterFallback';
import { createDefaultEntangledWorldFallback, DEFAULT_ENTANGLED_WORLD_FALLBACK, type EntangledWorldFallbackOptions } from '../../defaults/entangledWorldFallback';
import notifications from '../../core/AppNotifications';
import { resolveUserDefaultPair } from '../../config/userDefaultPair';
import { restingRack } from '../../rack/slotPattern';
import { normalizeRack } from '../../rack/normalize';
import { withoutEmptyBodies } from '../../rack/bodies';
import { getT } from '../../i18n/index';
import {
    fetchTrackRelease,
    trackReleaseHasPlayableAudio,
    fetchOrbiterRelease,
    fetchEntangledWorldRelease,
    type ReleaseCache,
} from './loaders';
import {
    normalizeTrackRelease,
    normalizeOrbiterRelease,
    normalizeWorldRelease,
    nestEntangledWorldIntoTrack,
    pickHydratedEntity,
    pickHydratedRelease,
    type Loose,
    type NormalizedOrbiter,
    type NormalizedTrack,
    type NormalizedWorld,
} from './normalizers';
import { sessionShape } from '../../session/sessionShape';
import { getRoomGrantHeaders } from '../../room/roomGrant';
import { getRoomIdFromUrl, getWorldInteractionModeFromUrl } from '../../utils/urlParams';
import { rackPlaysNoTrack } from '../../audio/modules/loadPlan';

const DEFAULT_TRACK_HYDRATE_LEVEL = '2';

/** What a load asks for: a track, or an Orbiter on its own, each at an optional version. */
export interface ConfigRequest {
    trackId?: string | null;
    trackVersion?: string | number | null;
    orbiterId?: string | null;
    orbiterVersion?: string | number | null;
    entangledWorldId?: string | null;
    entangledWorldVersion?: string | number | null;
}

/** The three entities a load resolved, and the ids and versions it settled on. */
export interface AssembledConfig {
    /** The track, with its World nested in it as well (see `nestEntangledWorldIntoTrack`). */
    track: (NormalizedTrack & { entangledWorld?: NormalizedWorld | null }) | null;
    orbiter: NormalizedOrbiter & { rack?: unknown };
    entangledWorld: NormalizedWorld | null;
    request: Required<ConfigRequest>;
}

/** How a load tells the person an entity could not be had. */
export type ConfigNotifier = ReturnType<typeof createDefaultNotifier>;

/** What a load builds in place of an entity it could not fetch. */
export interface FallbackStrategy {
    createOrbiterFallback(options: OrbiterFallbackOptions): Loose;
    createWorldFallback(options: EntangledWorldFallbackOptions): Loose;
    createDefaultWorld(): NormalizedWorld | null;
}

/** A failed fetch, with what the backend said about the entity. */
type EntityFailure = Error & { unavailable?: Loose | null };

/** The id and version the default pair names for one half, and its release. */
type DefaultPairLike = Loose | null | undefined;


function normalizeComparable(value: unknown): string | null {
    if (value === null || value === undefined) {
        return null;
    }
    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed.length ? trimmed : null;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        return String(value);
    }
    return null;
}

function pickFirstNonEmpty(values: unknown[] = []): string | null {
    for (const value of values) {
        const normalized = normalizeComparable(value);
        if (normalized) {
            return normalized;
        }
    }
    return null;
}

function idsMatch(expected: unknown, candidate: unknown): boolean {
    const normalizedExpected = normalizeComparable(expected);
    const normalizedCandidate = normalizeComparable(candidate);
    if (!normalizedExpected || !normalizedCandidate) {
        return false;
    }
    return normalizedExpected === normalizedCandidate;
}

function notifyUnavailableEntity(preview: Loose | null | undefined, entityType: string): boolean {
    if (!preview?.unavailable) {
        return false;
    }
    const reason = normalizeComparable(preview?.reason) || 'invalid';
    // When fallbackEligible is explicitly false, BE is telling FE not to substitute
    // a fallback. Render the generic "unavailable" copy instead of "fallback in use".
    const reasonKey = preview?.fallbackEligible === false ? 'forbidden' : reason;
    const t = getT();
    const key = `entity.unavailable.${entityType}.${reasonKey}`;
    const fallbackKey = `entity.unavailable.${entityType}.invalid`;
    const message = t(key);
    const safeMessage = message && message !== key ? message : t(fallbackKey);
    notifications.showToast(safeMessage, 'warning');
    return true;
}

// ============================================================================
// Notification & Fallback Seams
// ============================================================================

// Default notifier: owns the module-singleton once-guards + the real toast/i18n
// side-effects, reproducing today's exact behavior. The assembler routes every
// toast through this object so the side-effect surface can be injected/observed
// without changing WHEN or WHETHER a toast fires.
function createDefaultNotifier() {
    let orbiterFallbackNotified = false;
    let orbiterUnavailableNotified = false;
    let worldUnavailableNotified = false;
    const tracksNotified = new Set<string>();

    return {
        // Fired once per world-preview unavailable (guarded by worldUnavailableNotified).
        notifyWorldPreviewUnavailable(preview: Loose | null) {
            if (worldUnavailableNotified) {
                return;
            }
            if (notifyUnavailableEntity(preview, 'entangled-world')) {
                worldUnavailableNotified = true;
            }
        },
        // Fired once per orbiter-preview unavailable (guarded by orbiterUnavailableNotified).
        notifyOrbiterPreviewUnavailable(preview: Loose | null) {
            if (orbiterUnavailableNotified) {
                return;
            }
            if (notifyUnavailableEntity(preview, 'orbiter')) {
                orbiterUnavailableNotified = true;
            }
        },
        // Orbiter fetch failed → either an unavailable toast (when BE supplied an
        // unavailable block) or the generic orbiter-fallback toast. Mirrors the
        // pre-refactor branch exactly, including the two distinct once-guards.
        notifyOrbiterFallback({ unavailableInfo = null, isNotFound = false }: { unavailableInfo?: Loose | null; isNotFound?: boolean } = {}) {
            if (unavailableInfo) {
                if (!orbiterUnavailableNotified) {
                    const fired = notifyUnavailableEntity(
                        { unavailable: true, ...unavailableInfo },
                        'orbiter'
                    );
                    if (fired) {
                        orbiterUnavailableNotified = true;
                    }
                }
            } else if (!orbiterFallbackNotified) {
                const t = getT();
                notifications.showToast(t('notifications.orbiterFallback'), isNotFound ? 'info' : 'warning');
                orbiterFallbackNotified = true;
            }
        },
        // Orbiter resolved cleanly (hydration match or successful fetch) → re-arm
        // the generic fallback guard, matching the pre-refactor `orbiterFallbackNotified = false`.
        clearOrbiterFallback() {
            orbiterFallbackNotified = false;
        },
        // World fetch threw with an unavailable block → fire once.
        notifyWorldUnavailable(unavailableInfo: Loose | null) {
            if (unavailableInfo && !worldUnavailableNotified) {
                const fired = notifyUnavailableEntity(
                    { unavailable: true, ...unavailableInfo },
                    'entangled-world'
                );
                if (fired) {
                    worldUnavailableNotified = true;
                }
            }
        },
        // The requested track could not be loaded → tell the person. Unlike the world and the
        // orbiter there is no fallback to soften this: without its audio the session does not
        // assemble at all.
        //
        // Deduped per track rather than once per module. The sibling guards above are plain
        // booleans, which in a shared realm means only the FIRST voice on the page ever
        // reports — every later card's missing entity is swallowed. Keying by id keeps the
        // repeat-suppression those guards wanted without hiding a different track's failure.
        notifyTrackUnavailable(unavailableInfo: Loose | null = null, trackId: string | null = null) {
            const key = trackId ? `id:${trackId}` : 'unknown';
            if (tracksNotified.has(key)) {
                return;
            }
            const fired = notifyUnavailableEntity(
                { unavailable: true, ...(unavailableInfo || {}) },
                'track'
            );
            if (fired) {
                tracksNotified.add(key);
            }
        },
        // Public reset for the orbiter-fallback guard only (matches the exported
        // resetOrbiterFallbackNotification — the other guards stayed module-level lets).
        reset() {
            orbiterFallbackNotified = false;
        },
    };
}

const defaultNotifier = createDefaultNotifier();

// Default fallback strategy: the real fallback factories. Injectable so a test
// can supply stubs without re-importing the defaults.
const defaultFallbackStrategy: FallbackStrategy = {
    createOrbiterFallback: createDefaultOrbiterFallback,
    createWorldFallback: createDefaultEntangledWorldFallback,
    // No-world-id path: normalize the local default world fallback (or null).
    createDefaultWorld() {
        return DEFAULT_ENTANGLED_WORLD_FALLBACK
            ? normalizeWorldRelease(DEFAULT_ENTANGLED_WORLD_FALLBACK)
            : null;
    },
};

function buildHydratedOrbiterPayload({ orbiterId, release }: { orbiterId: string | null; release: Loose | null }) {
    if (!orbiterId || !release || typeof release !== 'object') {
        return null;
    }
    const metadata: Loose = release.metadata || {};
    return {
        success: true,
        orbiterId,
        release: {
            ...release,
            metadata: {
                ...metadata,
                orbiterId: metadata.orbiterId || metadata.id || orbiterId,
                id: metadata.id || orbiterId,
            },
        },
        availableVersions: [],
        isLatest: true,
    };
}

/**
 * The pair a track falls back to when its own orbiter or world cannot be played: the person's, then
 * the platform's, and with no connection the copy a download stored. One order, owned by
 * `config/defaultPair.ts`. Imported on demand for the cycle `offline/collectionManifest.ts` notes
 * (the pair reaches account settings, which reach the offline library). Null when it cannot answer.
 */
async function resolveFallbackPair() {
    try {
        const { resolveDefaultPair } = await import('../../config/defaultPair');
        return await resolveDefaultPair();
    } catch (error) {
        console.warn('[DataManager] the default pair could not be resolved', error);
        return null;
    }
}

/** In a room, the platform's pair alone (`config/defaultPair.ts`); one that cannot be read throws. */
async function roomPlatformPair() {
    const { resolveRoomPlatformPair } = await import('../../config/defaultPair');
    return resolveRoomPlatformPair();
}

/**
 * One half of that pair, ready to play. Null when it is the built-in stub itself, when it is the
 * entity that just failed (a release kept from earlier must not bring back what was refused), or
 * when what it carries is an unavailable marker rather than a release.
 */
function fallbackPairHalf(pair: DefaultPairLike, kind: 'orbiter' | 'world', failedId: unknown, cache: ReleaseCache) {
    const isOrbiter = kind === 'orbiter';
    const id = isOrbiter ? pair?.orbiterId : pair?.worldId;
    const release = pickHydratedRelease(isOrbiter ? pair?.orbiterRelease : pair?.worldRelease);
    const stubId = isOrbiter ? DEFAULT_ORBITER_FALLBACK?.orbiterId : DEFAULT_ENTANGLED_WORLD_FALLBACK?.worldId;
    if (!id || !release || idsMatch(id, stubId) || idsMatch(id, failedId)) return null;
    const version = release.version ?? (isOrbiter ? pair!.orbiterVersion : pair!.worldVersion) ?? null;
    const payload = isOrbiter
        ? cache.setOrbiterRelease(id, buildHydratedOrbiterPayload({ orbiterId: id, release }), { version })
        : cache.setWorldRelease(id, buildHydratedWorldPayload({ worldId: id, release }), { version });
    return { id, version, payload };
}

function buildHydratedWorldPayload({ worldId, release }: { worldId: string | null; release: Loose | null }) {
    if (!worldId || !release || typeof release !== 'object') {
        return null;
    }
    const metadata: Loose = release.metadata || {};
    const permissions: Loose = metadata.permissions || {};
    return {
        success: true,
        worldId,
        release: {
            ...release,
            metadata: {
                ...metadata,
                permissions: {
                    ...permissions,
                    entityId: permissions.entityId || worldId,
                },
                worldId: metadata.worldId || metadata.id || worldId,
                id: metadata.id || worldId,
            },
        },
        availableVersions: [],
        isLatest: true,
    };
}

/**
 * Take the record the Studio saved (the rack record: the look, sound racks, each device's visual
 * part) onto the orbiter. `orbiter.rack` is null for a record this build cannot read (another schema
 * version): still a rack record, so nothing writes over it.
 */
export function applyOrbiterSessionHydration(orbiter: Loose | null | undefined, sessionPayload: Loose | null | undefined): void {
    if (!orbiter || !sessionPayload || typeof sessionPayload !== 'object') return;
    if (sessionPayload.bodies !== undefined) {
        // An empty Moon or Star is not there: play doesn't offer it.
        orbiter.rack = withoutEmptyBodies(restingRack(normalizeRack(sessionPayload)));
    }
}

// ============================================================================
// Orbiter Fallback Application
// ============================================================================

function applyOrbiterFallback(orbiter: Loose, _orbiterId: unknown, _version: unknown): void {
    console.warn('[DataManager] Orbiter release missing core parameters. Applying legacy fallback defaults.');
    const fallbackMeta = DEFAULT_ORBITER_FALLBACK.release.metadata;
    const fallbackParams = fallbackMeta.parameters;

    if (!orbiter.orbiterParams || Object.keys(orbiter.orbiterParams).length === 0) {
        orbiter.orbiterParams = { ...fallbackParams };
    }

    if (!orbiter.orbiterJSONURL) {
        orbiter.orbiterJSONURL = fallbackMeta.orbiterJSONURL;
    }
}

// ============================================================================
// Configuration Assembly
// ============================================================================

/**
 * The audio an Orbiter opened with none plays: the one its creator picked (its release's linked
 * track) when this listener may hear it, else the platform's default. An audio that cannot be read
 * (private, archived, gone, a failed request) is passed over without a word: nobody asked for it.
 * None for an Orbiter that plays no track (notes only) and one that cannot be read (its own path
 * says so).
 *
 * In a room the same chain runs, and every player must land on the same audio. The room pins the
 * creator's audio when it lets it in, and lets the default through always (mycelium's grant mint),
 * so a refusal (`track-not-found`) means the same thing for everyone. Anything else (a
 * network error) is not passed over there: one player quietly falling back would hear another
 * audio than the rest, so the load fails instead.
 * @returns the track release payload
 */
/** Inside a room: the room's grant decides what loads, the same for every player. */
function inRoom() {
    return Boolean(getRoomIdFromUrl()) || Object.keys(getRoomGrantHeaders()).length > 0;
}

async function orbiterAudio(request: ConfigRequest, { cache }: { cache: ReleaseCache }): Promise<Loose | null> {
    // Quiet: an Orbiter refused here is said once, by the Orbiter's own path below.
    const orbiter = await fetchOrbiterRelease(request.orbiterId as string, { version: request.orbiterVersion as number | null | undefined, quiet: true, cache });
    if (!orbiter || orbiter.error) return null;
    const metadata = orbiter.release?.metadata ?? {};
    const session = metadata.orbiterSession;
    if (session?.bodies !== undefined && rackPlaysNoTrack(restingRack(normalizeRack(session)))) return null;
    const creatorTrackId = metadata.entitiesPreview?.trackId;
    for (const trackId of [typeof creatorTrackId === 'string' ? creatorTrackId : null, getPlatformDefaults().trackId]) {
        if (!trackId) continue;
        try {
            let payload = await fetchTrackRelease(trackId, { hydrate: DEFAULT_TRACK_HYDRATE_LEVEL, quiet: true, cache });
            // A lean entry primed from a collection's cards carries no audio address: fetch past it.
            if (payload && !trackReleaseHasPlayableAudio(payload)) {
                payload = await fetchTrackRelease(trackId, { hydrate: DEFAULT_TRACK_HYDRATE_LEVEL, quiet: true, force: true, cache });
            }
            if (payload) return payload;
        } catch (error) {
            // Not this listener's to hear: the next one.
            if (inRoom() && String((error as Error | null)?.message || '') !== 'track-not-found') throw error;
        }
    }
    return null;
}

export async function assembleConfig(
    request: ConfigRequest,
    { cache = Constants, fallbacks = defaultFallbackStrategy, notify = defaultNotifier }: { cache?: ReleaseCache; fallbacks?: FallbackStrategy; notify?: ConfigNotifier } = {}
): Promise<AssembledConfig | null> {
    const shape = sessionShape(request);
    if (!shape) {
        throw new Error('A trackId or an orbiterId is required to assemble configuration data.');
    }
    // An Orbiter on its own (no audio named) plays its creator's audio or the default one
    // (orbiterAudio), and the listener picks another while it plays. The audio changes nothing else:
    // the Orbiter, its version and its World resolve as for an Orbiter on its own, never from the
    // track's own links. With no audio to play, it plays on its own.
    const orbiterAlone = shape === 'orbiter';
    // Resolved at most once per assemble: both halves can fail, and with no connection every rung
    // of that resolution is a request that fails too.
    let fallbackPair: Promise<DefaultPairLike> | null = null;
    const readFallbackPair = () => (fallbackPair ??= resolveFallbackPair());

    // Check if we can skip deep hydration if we already have the entities in cache
    let hydrateLevel: string | null = DEFAULT_TRACK_HYDRATE_LEVEL;
    if (request.orbiterId && request.entangledWorldId) {
        const hasOrbiter = Boolean(cache.getOrbiterRelease(request.orbiterId, { version: request.orbiterVersion }));
        const hasWorld = Boolean(cache.getWorldRelease(request.entangledWorldId, { version: request.entangledWorldVersion }));
        if (hasOrbiter && hasWorld) {
            hydrateLevel = null;
        }
    }

    // Fetch and normalize track.
    //
    // A track that cannot be loaded is reported, never substituted. Standing in another
    // track's audio would mean the person hears something they did not choose while the form
    // still shows their selection — a quieter, worse bug than showing nothing. So: say the
    // audio is unavailable and assemble nothing.
    let trackPayload: Loose | null = null;
    try {
        trackPayload = orbiterAlone ? await orbiterAudio(request, { cache }) : await fetchTrackRelease(request.trackId as string, {
            version: request.trackVersion as number | null | undefined,
            hydrate: hydrateLevel,
            cache,
        });
    } catch (error) {
        if (String((error as Error | null)?.message || '') !== 'track-not-found') {
            throw error;
        }
        // Optional-called: an injected notifier predating this method must not turn a handled
        // miss into a crash.
        notify.notifyTrackUnavailable?.((error as EntityFailure | null)?.unavailable || { reason: 'missing' }, request.trackId ?? null);
        // Rethrow rather than returning null. The caller turns a null into a generic
        // "no payload returned", which would discard both the `track-not-found` identity and
        // the `unavailable` block describing WHY (deleted vs private vs archived) — the detail
        // that makes this diagnosable in a console and actionable in the UI.
        throw error;
    }

    if (!trackPayload && !orbiterAlone) {
        console.warn('[DataManager] assembleConfig: no track payload for', request.trackId);
        return null;
    }

    const track = trackPayload ? normalizeTrackRelease(trackPayload) : null;
    // What the track links to (its Orbiter, its World): none for an Orbiter on its own.
    const linked = orbiterAlone ? null : track;

    // Resolve entity IDs
    let resolvedOrbiterId: string | null | undefined = request.orbiterId || linked?.defaultOrbiterId;
    let resolvedWorldId: string | null | undefined = request.entangledWorldId || linked?.defaultEntangledWorldId;
    let resolvedOrbiterVersion: string | number | null = request.orbiterVersion || linked?.defaultOrbiterVersion || null;
    let resolvedWorldVersion: string | number | null = request.entangledWorldVersion || linked?.defaultEntangledWorldVersion || null;

    const hydrationPayload: Loose | null = orbiterAlone ? null : trackPayload?.hydration || null;
    // What the hydration plays, by the id it goes by — a substitute by its own (`pickHydratedEntity`).
    const hydratedOrbiter = pickHydratedEntity(hydrationPayload, 'orbiter');
    const hydratedWorld = pickHydratedEntity(hydrationPayload, 'world');
    const hydratedOrbiterId = hydratedOrbiter?.id ?? null;
    const hydratedWorldId = hydratedWorld?.id ?? null;

    const hydratedOrbiterPayload = buildHydratedOrbiterPayload({
        orbiterId: hydratedOrbiterId || resolvedOrbiterId || linked?.defaultOrbiterId || null,
        release: hydratedOrbiter?.release ?? null,
    });
    const hydratedWorldPayload = buildHydratedWorldPayload({
        worldId: hydratedWorldId || resolvedWorldId || linked?.defaultEntangledWorldId || null,
        release: hydratedWorld?.release ?? null,
    });

    const hydratedOrbiterVersion = normalizeComparable(hydratedOrbiter?.version);
    const hydratedWorldVersion = normalizeComparable(hydratedWorld?.version);

    // Asked for the original, which the server has already answered with its substitute: the
    // substitute is the answer, at its own version. A version pinned for the original says nothing
    // about it. Online a request names the original; a download names the substitute itself.
    const orbiterAnsweredBySubstitute = Boolean(hydratedOrbiter?.substituted && hydratedOrbiterId)
        && [...hydratedOrbiter!.replaces, linked?.defaultOrbiterId].some((id) => idsMatch(resolvedOrbiterId, id));
    if (orbiterAnsweredBySubstitute) {
        resolvedOrbiterId = hydratedOrbiterId;
        resolvedOrbiterVersion = hydratedOrbiterVersion;
    }
    const worldAnsweredBySubstitute = Boolean(hydratedWorld?.substituted && hydratedWorldId)
        && [...hydratedWorld!.replaces, linked?.defaultEntangledWorldId].some((id) => idsMatch(resolvedWorldId, id));
    if (worldAnsweredBySubstitute) {
        resolvedWorldId = hydratedWorldId;
        resolvedWorldVersion = hydratedWorldVersion;
    }

    const worldPreview = hydrationPayload?.worldPreview?.[0] || null;
    const orbiterPreview = hydrationPayload?.orbiterPreview?.[0] || null;
    notify.notifyWorldPreviewUnavailable(worldPreview);
    notify.notifyOrbiterPreviewUnavailable(orbiterPreview);

    const hydratedWorldResolvedId = hydratedWorldPayload?.worldId || hydratedWorldId;
    if (resolvedWorldId && !resolvedWorldVersion && hydratedWorldVersion && idsMatch(resolvedWorldId, hydratedWorldResolvedId)) {
        resolvedWorldVersion = hydratedWorldVersion;
    }

    if (!resolvedWorldId) {
        const metadataWorld =
            linked?.metadata?.defaultEntangledWorld ||
            linked?.metadata?.entangledWorld ||
            linked?.metadata?.world ||
            null;
        if (metadataWorld && typeof metadataWorld === 'object') {
            resolvedWorldId =
                metadataWorld.id ||
                metadataWorld.worldId ||
                metadataWorld._id ||
                resolvedWorldId;
            resolvedWorldVersion =
                metadataWorld.version ??
                metadataWorld.worldVersion ??
                metadataWorld.entangledWorldVersion ??
                resolvedWorldVersion;
        }
        if (!resolvedWorldId && hydratedWorldResolvedId) {
            resolvedWorldId = hydratedWorldResolvedId;
            resolvedWorldVersion = resolvedWorldVersion || hydratedWorldVersion;
        }
    }

    if (!resolvedOrbiterId) {
        const hydratedOrbiterResolvedId = hydratedOrbiterPayload?.orbiterId || hydratedOrbiterId;
        if (hydratedOrbiterResolvedId) {
            resolvedOrbiterId = hydratedOrbiterResolvedId;
            resolvedOrbiterVersion = resolvedOrbiterVersion || hydratedOrbiterVersion;
        }
    }

    const hydratedOrbiterResolvedId = hydratedOrbiterPayload?.orbiterId || hydratedOrbiterId;
    if (resolvedOrbiterId && !resolvedOrbiterVersion && hydratedOrbiterVersion && idsMatch(resolvedOrbiterId, hydratedOrbiterResolvedId)) {
        resolvedOrbiterVersion = hydratedOrbiterVersion;
    }

    if (!resolvedOrbiterId) {
        // Nothing chose an orbiter, so the person's own default answers before the built-in one.
        // Asked for HERE and not at the top of the assemble: content that carries a live orbiter
        // must never wait on a settings fetch to start.
        //
        // VERIFIED before it is adopted, the way a swap verifies its target. A default that has
        // been deleted or made private since it was chosen must fall through to the built-in
        // orbiter — adopting it first and discovering it downstream would instead stamp the stub
        // with an id this person cannot open, cache it under that id, and announce that the
        // TRACK's orbiter is unavailable on a track that never named one. The fetch below reads
        // the cache this fills, so a live default costs one request, not two.
        const { orbiterId: preferredOrbiterId } = await resolveUserDefaultPair();
        let preferredOrbiterPayload: Loose | null = null;
        if (preferredOrbiterId) {
            try {
                preferredOrbiterPayload = await fetchOrbiterRelease(preferredOrbiterId, {
                    version: null,
                    useFallback: false,
                    cache,
                });
            } catch (preferenceError) {
                console.info('[DataManager] the chosen default orbiter is not available; using the built-in one', (preferenceError as Error | null)?.message || preferenceError);
                preferredOrbiterPayload = null;
            }
        }
        if (preferredOrbiterPayload) {
            resolvedOrbiterId = preferredOrbiterId;
            // Their pair means the orbiter as it stands, not a version pinned by another track.
            resolvedOrbiterVersion = preferredOrbiterPayload.release?.version ?? null;
        } else {
            console.warn('[DataManager] assembleConfig: no orbiterId resolved from track. Using local fallback.');
            resolvedOrbiterId = DEFAULT_ORBITER_FALLBACK?.orbiterId || 'orbiter-fallback';
            resolvedOrbiterVersion = DEFAULT_ORBITER_FALLBACK?.release?.version || 'fallback';
        }
    }

    // Fetch and normalize orbiter (with fallback handling)
    const requestedOrbiterVersion = pickFirstNonEmpty([request?.orbiterVersion]);
    const hydratedOrbiterMatches =
        resolvedOrbiterId &&
        hydratedOrbiterPayload &&
        idsMatch(resolvedOrbiterId, hydratedOrbiterPayload.orbiterId) &&
        (!requestedOrbiterVersion || orbiterAnsweredBySubstitute ||
            (hydratedOrbiterVersion && idsMatch(requestedOrbiterVersion, hydratedOrbiterVersion)));

    let orbiterPayload: Loose | null = null;
    if (hydratedOrbiterMatches) {
        const versionForCache = hydratedOrbiterVersion || resolvedOrbiterVersion || null;
        orbiterPayload = cache.setOrbiterRelease(resolvedOrbiterId as string, hydratedOrbiterPayload, {
            version: versionForCache,
        });
        resolvedOrbiterVersion = resolvedOrbiterVersion || versionForCache;
        notify.clearOrbiterFallback();
    } else {
        // The Studio edits the Orbiter's draft, which it reads itself: here a refusal says nothing
        // (an Orbiter the person cannot edit is the Studio's to say, by its own load).
        const editing = getWorldInteractionModeFromUrl() === 'edit';
        orbiterPayload = await fetchOrbiterRelease(resolvedOrbiterId as string, { version: resolvedOrbiterVersion as number | null, cache, quiet: editing });

        // Handle fetch errors or a null return
        if (orbiterPayload?.error || !orbiterPayload) {
            const error = orbiterPayload?.error || null;
            // A new Orbiter in the Studio has no release yet: nothing failed. Its stage starts on the
            // fallback under its own id, with no toast, and the Studio fills it with the draft.
            if (editing && !orbiterAlone && (error as Error | null)?.message === 'noReleaseAvailable') {
                const fallback = fallbacks.createOrbiterFallback({
                    orbiterId: resolvedOrbiterId as string,
                    version: (resolvedOrbiterVersion || 'fallback') as string,
                });
                orbiterPayload = cache.setOrbiterRelease(resolvedOrbiterId as string, fallback, { version: fallback.release.version });
            } else {
                const isNotFound = orbiterPayload?.isNotFound || false;
                const unavailableInfo = orbiterPayload?.unavailable || null;
                const logFn = isNotFound ? (()=>{}) : console.warn;
                if (error) {
                    logFn('[DataManager] Falling back to default orbiter payload:', error);
                }
                // The Orbiter itself was asked for: another one in its place would be a different thing
                // under its name. Say it is not available and assemble nothing.
                if (orbiterAlone) {
                    const unavailable: EntityFailure = new Error('orbiter-not-found');
                    unavailable.unavailable = unavailableInfo;
                    throw unavailable;
                }

                // The track's own orbiter did not answer — archived, made private, gone, or no
                // connection. That is precisely the case the default pair exists to cover, so it is
                // tried before the built-in stub.
                const substitute = fallbackPairHalf(await readFallbackPair(), 'orbiter', resolvedOrbiterId, cache);

                // Announced either way: what the author paired this track with is not what will play,
                // and that is worth saying even when something better than the stub answers.
                notify.notifyOrbiterFallback({ unavailableInfo, isNotFound });

                if (substitute) {
                    resolvedOrbiterId = substitute.id;
                    resolvedOrbiterVersion = substitute.version;
                    orbiterPayload = substitute.payload;
                } else {
                    const fallback = fallbacks.createOrbiterFallback({
                        orbiterId: resolvedOrbiterId as string,
                        version: (resolvedOrbiterVersion || 'fallback') as string,
                    });

                    orbiterPayload = cache.setOrbiterRelease(resolvedOrbiterId as string, fallback, {
                        version: fallback.release.version
                    });
                }
            }
        } else {
            notify.clearOrbiterFallback();
        }
    }
    
    if (!orbiterPayload) {
        console.warn('[DataManager] assembleConfig: no orbiter payload for', resolvedOrbiterId);
        return null;
    }
    
    
    const orbiter: AssembledConfig['orbiter'] = normalizeOrbiterRelease(orbiterPayload)!;

    const sessionPayload = orbiter.metadata?.orbiterSession ?? null;
    applyOrbiterSessionHydration(orbiter, sessionPayload);

    // An orbiter saved with a session is an authored one; one with no parameters takes the fallback's.
    const needsLegacyFallback =
        !sessionPayload && (!orbiter?.orbiterParams || Object.keys(orbiter.orbiterParams).length === 0);

    if (needsLegacyFallback) {
        applyOrbiterFallback(orbiter, resolvedOrbiterId, resolvedOrbiterVersion);
    }

    // Fetch and normalize entangled world (optional)
    let entangledWorld: NormalizedWorld | null = null;
    const requestedWorldVersion = pickFirstNonEmpty([request?.entangledWorldVersion]);
    const hydratedWorldMatches =
        resolvedWorldId &&
        hydratedWorldPayload &&
        idsMatch(resolvedWorldId, hydratedWorldPayload.worldId) &&
        (!requestedWorldVersion || worldAnsweredBySubstitute ||
            (hydratedWorldVersion && idsMatch(requestedWorldVersion, hydratedWorldVersion)));

    if (!resolvedWorldId && orbiterAlone) {
        // An Orbiter on its own opens in the World its creator previews it with, as on its page.
        // A preview World that cannot be loaded is passed over without a word (nobody asked for
        // it): the person's own default and then the built-in one answer, below.
        const preview: Loose = orbiter?.metadata?.entitiesPreview ?? {};
        const previewWorldId = preview.entangledWorldId ?? preview.entangledWorld?.worldId ?? null;
        if (typeof previewWorldId === 'string' && previewWorldId) {
            try {
                if (await fetchEntangledWorldRelease(previewWorldId, { version: null, quiet: true, cache })) {
                    resolvedWorldId = previewWorldId;
                    resolvedWorldVersion = null;
                }
            } catch (previewError) {
                // In a room every player must open the same World: a refusal is the same for all
                // (the room pins the preview World or leaves it out), a network error is not.
                const failure = previewError as Error | null;
                if (inRoom() && !/not-found/.test(String(failure?.message || ''))) throw previewError;
                console.info('[DataManager] the Orbiter\'s preview world is not available; using the default', failure?.message || previewError);
            }
        }
    }

    if (resolvedWorldId) {
        let worldPayload: Loose | null = null;
        if (hydratedWorldMatches) {
            const versionForCache = hydratedWorldVersion || resolvedWorldVersion || null;
            worldPayload = cache.setWorldRelease(resolvedWorldId, hydratedWorldPayload, {
                version: versionForCache,
            });
            resolvedWorldVersion = resolvedWorldVersion || versionForCache;
        } else {
            try {
                worldPayload = await fetchEntangledWorldRelease(resolvedWorldId, { version: resolvedWorldVersion as number | null, cache });
            } catch (error) {
                console.warn('[DataManager] Falling back to default entangled world payload:', error);
                const unavailableInfo = (error as EntityFailure | null)?.unavailable || null;

                // The track's world is gone, or there is no connection. The default pair answers
                // before the stub, exactly as for the orbiter above.
                const substitute = fallbackPairHalf(await readFallbackPair(), 'world', resolvedWorldId, cache);

                // Said either way: this is not the world the track was paired with.
                notify.notifyWorldUnavailable(unavailableInfo);

                if (substitute) {
                    resolvedWorldId = substitute.id;
                    resolvedWorldVersion = substitute.version;
                    worldPayload = substitute.payload;
                } else {
                    const fallback = fallbacks.createWorldFallback({
                        worldId: resolvedWorldId,
                        version: (resolvedWorldVersion || 'fallback') as string,
                    });
                    worldPayload = cache.setWorldRelease(resolvedWorldId, fallback, {
                        version: fallback.release.version,
                    });
                }
            }
        }

        if (!worldPayload) {
            console.warn('[DataManager] assembleConfig: no world payload for', resolvedWorldId);
            return null;
        }

        entangledWorld = normalizeWorldRelease(worldPayload);
    } else {
        // Nothing named a World: the default pair's (the person's own, then the platform's; with no
        // connection a download's copy). A person's own is theirs alone, so a room takes the
        // platform's, the same for every player, and fails the load when it cannot read it rather
        // than open another World for one player. The built-in stub only when nothing answers.
        const pair = inRoom() ? await roomPlatformPair() : await readFallbackPair();
        const substitute = fallbackPairHalf(pair, 'world', null, cache);
        if (substitute) {
            resolvedWorldId = substitute.id;
            resolvedWorldVersion = substitute.version;
            entangledWorld = normalizeWorldRelease(substitute.payload);
        } else {
            const fallback = fallbacks.createDefaultWorld();
            if (fallback) {
                entangledWorld = fallback;
            }
        }
    }

    // Combine all data
    const combined: AssembledConfig = {
        track,
        orbiter,
        entangledWorld,
        request: {
            trackId: track?.trackId ?? null,
            trackVersion: track?.version ?? null,
            orbiterId: orbiter?.orbiterId || resolvedOrbiterId,
            orbiterVersion: orbiter?.version || resolvedOrbiterVersion,
            entangledWorldId: entangledWorld?.worldId || resolvedWorldId,
            entangledWorldVersion: entangledWorld?.version || resolvedWorldVersion,
        },
    };

    // Nest the world into the track here so EVERY assembleConfig consumer
    // (facade, resolution, hydrated) gets `track.entangledWorld` — Main.ts no longer re-patches.
    return nestEntangledWorldIntoTrack(combined);
}

export function resetOrbiterFallbackNotification() {
    defaultNotifier.reset();
}
