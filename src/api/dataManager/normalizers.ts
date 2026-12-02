/**
 * @file normalizers.ts
 * @description Normalizes raw API payloads into consistent internal data structures.
 * @version 1.0.0
 * @author 𝐵𝓇𝓊𝓃𝒶 𝒢𝓊𝒶𝓇𝓃𝒾𝑒𝓇𝒾
 * @license MIT
 * @date 2025-01-11
 */

import { AXIS_ROTATION_CONSTRAINTS } from '../../config/Constants';
import { resolveStorageAssetURL } from './loaders';
import { pinRelease } from '../../audio/samples/samplePins';
import { pinModels } from '../../audio/models/modelPins';
import { getWorldInteractionModeFromUrl } from '../../utils/urlParams';

/** A release payload from the API, before it is read: every field is checked before it is used. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted input; each field is checked before use
export type Loose = Record<string, any>;

/** An image at its three sizes, each falling back to the others. */
interface ImageVariantSet {
    original: string | null;
    mid: string | null;
    small: string | null;
}

/**
 * Nest the assembled entangled world INTO the track, while keeping it as a sibling.
 * The legacy `Main.ts` re-patched this only on the bootstrap path; doing it
 * here at the combined-build means `track.entangledWorld` is present on EVERY path
 * (cache-hit / hydrated / resolution / edit-fallback), so Main.ts no longer re-patches.
 * Pure + idempotent (`track.entangledWorld` === the sibling), so it can be applied at
 * each combined producer without double-nesting harm. Additive — readers that fall back
 * to the sibling are unaffected.
 * @param combined - `{ track, orbiter, entangledWorld, request }`
 * @returns the same shape with `track.entangledWorld` populated when both exist
 */
export function nestEntangledWorldIntoTrack<T extends Loose | null | undefined>(combined: T): T {
    if (!combined?.entangledWorld || !combined?.track) {
        return combined;
    }
    return {
        ...combined,
        track: { ...combined.track, entangledWorld: combined.entangledWorld },
    } as T;
}

function resolveAssetCandidateURL(candidate: unknown): string | null {
    if (!candidate || typeof candidate !== 'string') {
        return null;
    }
    return resolveStorageAssetURL(candidate);
}

function normalizeImageVariantSet(imageSet: Loose | null | undefined): ImageVariantSet | null {
    if (!imageSet || typeof imageSet !== 'object') {
        return null;
    }

    const original = resolveAssetCandidateURL(imageSet.original || imageSet.url || imageSet.src || null);
    const small = resolveAssetCandidateURL(imageSet.small || imageSet.thumbnailUrl || imageSet.thumbnailURL || null);
    const mid = resolveAssetCandidateURL(imageSet.mid || imageSet.medium || null);

    if (!original && !small && !mid) {
        return null;
    }

    return {
        original: original || mid || small || null,
        mid: mid || original || small || null,
        small: small || mid || original || null,
    };
}

function normalizeImageMap(images: unknown): Record<string, ImageVariantSet> | null {
    if (!images || typeof images !== 'object' || Array.isArray(images)) {
        return null;
    }

    const normalized = Object.entries(images).reduce<Record<string, ImageVariantSet>>((acc, [key, value]) => {
        const next = normalizeImageVariantSet(value);
        if (next) {
            acc[key] = next;
        }
        return acc;
    }, {});

    return Object.keys(normalized).length ? normalized : null;
}

function normalizeImageEntries(images: unknown): Loose[] | Record<string, ImageVariantSet> | null {
    if (Array.isArray(images)) {
        const normalized = images
            .map((image: unknown) => {
                if (typeof image === 'string') {
                    const src = resolveAssetCandidateURL(image);
                    return src ? { src, original: src, mid: src, small: src } : null;
                }
                if (!image || typeof image !== 'object') {
                    return null;
                }
                const variantSet = normalizeImageVariantSet(image as Loose);
                if (!variantSet) {
                    return null;
                }
                return {
                    ...(image as Loose),
                    src: variantSet.mid || variantSet.original || variantSet.small,
                    url: variantSet.mid || variantSet.original || variantSet.small,
                    imageUrl: variantSet.mid || variantSet.original || variantSet.small,
                    imageURL: variantSet.mid || variantSet.original || variantSet.small,
                    thumbnailUrl: variantSet.small,
                    thumbnailURL: variantSet.small,
                    original: variantSet.original,
                    mid: variantSet.mid,
                    small: variantSet.small,
                };
            })
            .filter((image) => image !== null);

        return normalized.length ? normalized : null;
    }

    return normalizeImageMap(images);
}

function resolveTrackArtworkFromAssets(assets: Loose = {}, metadata: Loose = {}) {
    const assetImages = normalizeImageMap(assets?.images);
    const squareCover =
        assetImages?.['square-cover'] ||
        assetImages?.squareCover ||
        assetImages?.cover ||
        null;

    const metadataImage = normalizeImageVariantSet({
        original:
            metadata.artworkURL ||
            metadata.artworkUrl ||
            metadata.coverArtURL ||
            metadata.coverArtUrl ||
            metadata.coverURL ||
            metadata.coverUrl ||
            metadata.posterURL ||
            metadata.posterUrl ||
            metadata.thumbnailURL ||
            metadata.thumbnailUrl ||
            null,
    });

    const artwork = squareCover || metadataImage || null;

    return {
        images: assetImages,
        artworkURL: artwork?.mid || artwork?.original || artwork?.small || null,
    };
}

// ============================================================================
// Track Release Normalization
// ============================================================================

export function normalizeTrackRelease(payload: Loose | null | undefined) {
    if (!payload) return null;

    const release: Loose = payload.release && typeof payload.release === 'object' ? payload.release : payload;
    const metadata: Loose = release?.metadata || payload?.metadata || {};
    const artists = Array.isArray(metadata.artists)
        ? metadata.artists
        : metadata.artist
            ? [metadata.artist]
            : [];

    const defaultOrbiter = metadata.defaultOrbiter || metadata.orbiter || {};
    const defaultWorld =
        metadata.defaultEntangledWorld ||
        metadata.entangledWorld ||
        metadata.world ||
        {};
    const topLevelOrbiter = payload.orbiterId || payload.orbiter || null;
    const topLevelWorld = payload.worldId || payload.world || null;

    const assets = release?.assets || payload?.assets || {};
    const compressedKey = assets.compressedKey ?? null;
    const losslessKey = assets.losslessKey ?? null;
    // BE-presigned URLs for the PRIVATE user-uploads audio. Prefer these for the
    // playback source: prepending the public herbarium base to the raw private key
    // produces an unsigned 403. Keys are retained for cache identity.
    const compressedSignedURL = assets.compressedURL ?? assets.compressedUrl ?? null;
    const losslessSignedURL = assets.losslessURL ?? assets.losslessUrl ?? null;
    // A listener's release payload carries neither the key nor a signed
    // URL — only whether each variant exists, because the bytes come from the
    // gated `/tracks/:id/audio` proxy. Presence has to be read from the flag or
    // the WAV would look absent and a PCM listener would be dropped to MP3. The
    // key/URL fallback keeps an editor payload (and any response predating the
    // flags) working unchanged.
    const hasCompressed = assets.hasCompressed ?? Boolean(compressedKey || compressedSignedURL);
    const hasLossless = assets.hasLossless ?? Boolean(losslessKey || losslessSignedURL);
    const waveformUrl = assets.waveformURL ?? assets.waveformUrl ?? assets.waveformKey ?? null;
    const waveformKey = assets.waveformKey ?? null;
    const packageKey = assets.packageKey ?? assets.packageURL ?? assets.packageUrl ?? null;
    const normalizedReleaseImages = normalizeImageEntries(release?.images || payload?.images || metadata?.images || null);
    const normalizedAssetArtwork = resolveTrackArtworkFromAssets(assets, metadata);
    const images: Loose | null = normalizedAssetArtwork.images || normalizedReleaseImages;
    const durationCandidatesSec = [
        metadata?.audioAnalysis?.duration_sec,
        metadata?.audioAnalysis?.durationSec,
        metadata?.audioNormalization?.durationSec,
        metadata?.audioNormalization?.duration_sec,
        metadata?.durationSec,
        metadata?.duration_sec,
        payload?.durationSec,
        payload?.duration_sec,
        release?.durationSec,
        release?.duration_sec,
        payload?.duration,
        metadata?.duration,
    ];
    let durationSec: number | null = null;
    for (const candidate of durationCandidatesSec) {
        const numeric = Number(candidate);
        if (Number.isFinite(numeric) && numeric > 0) {
            durationSec = numeric;
            break;
        }
    }
    if (!Number.isFinite(durationSec) || (durationSec as number) <= 0) {
        const durationMsCandidates = [
            payload?.durationMs,
            payload?.duration_ms,
            metadata?.durationMs,
            metadata?.duration_ms,
            release?.durationMs,
            release?.duration_ms,
        ];
        for (const candidate of durationMsCandidates) {
            const numeric = Number(candidate);
            if (Number.isFinite(numeric) && numeric > 0) {
                durationSec = numeric / 1000;
                break;
            }
        }
    }

    const track = {
        trackId: payload.trackId || release.trackId || metadata.trackId || metadata.id || null,
        version: release.version ?? payload.version ?? null,
        snapshotAt: release.snapshotAt || payload.snapshotAt || null,
        status: release.status || payload.status || null,
        metadata,
        trackName: metadata.trackName || metadata.title || metadata.name || null,
        artists,
        releaseDate: metadata.releaseDate || metadata.publishedAt || null,
        tags: metadata.tags || null,
        additionalTags: metadata.additionalTags || null,
        playsCount: metadata.playsCount ?? metadata.playCount ?? null,
        shares: metadata.shares ?? null,
        likes: metadata.likes ?? metadata.likesCount ?? null,
        defaultOrbiterId:
            metadata.defaultOrbiterId ||
            defaultOrbiter.id ||
            metadata.orbiterId ||
            (typeof topLevelOrbiter === 'string'
                ? topLevelOrbiter
                : topLevelOrbiter?._id || topLevelOrbiter?.id) ||
            null,
        defaultOrbiterVersion:
            metadata.defaultOrbiterVersion ||
            defaultOrbiter.version ||
            topLevelOrbiter?.version ||
            null,
        defaultEntangledWorldId:
            metadata.defaultEntangledWorldId ||
            defaultWorld.id ||
            metadata.entangledWorldId ||
            metadata.worldId ||
            metadata.entangledWorld?.id ||
            metadata.world?.id ||
            (typeof topLevelWorld === 'string'
                ? topLevelWorld
                : topLevelWorld?._id || topLevelWorld?.id) ||
            null,
        defaultEntangledWorldVersion:
            metadata.defaultEntangledWorldVersion ||
            defaultWorld.version ||
            metadata.entangledWorldVersion ||
            metadata.worldVersion ||
            metadata.entangledWorld?.version ||
            metadata.world?.version ||
            topLevelWorld?.version ||
            null,
        colorPalette: metadata.colorPalette || metadata.colors || null,
        owner: payload.owner || metadata.owner || null,
        availableVersions: payload.availableVersions || [],
        isLatest: Boolean(payload.isLatest),
        canEdit: Boolean(payload.canEdit),
        assets,
        images,
        buildNotes: release.buildNotes || null,
        errorMessage: release.errorMessage || null,
        durationSec,
        durationMs: Number.isFinite(durationSec) && (durationSec as number) > 0 ? (durationSec as number) * 1000 : null,
        audioFileMP3URL: resolveStorageAssetURL(compressedSignedURL ?? compressedKey),
        audioFileWAVURL: resolveStorageAssetURL(losslessSignedURL ?? losslessKey),
        waveformJSONURL: resolveStorageAssetURL(waveformUrl),
        waveformJSONKey: waveformKey,
        audioFileMP3Key: compressedKey,
        audioFileWAVKey: losslessKey,
        hasAudioMP3: hasCompressed,
        hasAudioWAV: hasLossless,
        packageManifestURL: resolveStorageAssetURL(packageKey),
        packageManifestKey: packageKey,
        artworkURL: normalizedAssetArtwork.artworkURL,
    };

    return track;
}

// ============================================================================
// Orbiter Release Normalization
// ============================================================================

/**
 * Does this normalized track have audio anyone can play?
 *
 * "There is a URL" is no longer the same question. A listener's
 * release payload names no key and carries no signed URL — the bytes arrive
 * through the gated `/tracks/:id/audio` proxy — so a track with perfectly
 * playable audio now arrives with both URL fields null. Ask the flags first and
 * fall back to the URLs, which is what an editor payload (and any response from
 * before this change) still provides.
 */
export function trackHasPlayableAudio(track: Loose | null | undefined): boolean {
    if (!track) return false;
    if (track.hasAudioMP3 || track.hasAudioWAV) return true;
    return Boolean(track.audioFileMP3URL || track.audioFileWAVURL);
}

export function normalizeOrbiterRelease(payload: Loose | null | undefined) {
    if (!payload) return null;

    const release: Loose = payload.release || {};
    // The Sampler instruments this release pinned play as they were released: its rack names them by
    // version. The Studio edits a draft that follows the libraries' latest versions: no pins there.
    // Its Samplers and Latent Generators play the instruments and models it was released with.
    const pinned = release.metadata?.orbiterSession && getWorldInteractionModeFromUrl() !== 'edit' && (release.metadata.samples || release.metadata.models);
    const metadata: Loose = pinned
        ? { ...release.metadata, orbiterSession: pinModels(pinRelease(release.metadata.orbiterSession, release.metadata.samples), release.metadata.models) }
        : release.metadata || {};
    const owner = payload.owner || metadata.owner || release.owner || null;
    const permissionsPayload =
        payload.permissionsPayload || metadata.permissionsPayload || release.permissionsPayload || null;

    const parameters = normalizeOrbiterParameters(metadata.parameters || metadata.orbiterParams || {});

    const orbiterJSONURL = metadata.orbiterJSONURL
        || release.assets?.orbiterFileURLs?.[0]
        || release.assets?.orbiterFileURL
        || release.assets?.orbiterFile;

    // An orbiter is a standalone entity: only a TRACK carries related entities (its world and its
    // orbiter). The linked ids an author stores on an orbiter release (`metadata.entitiesPreview`)
    // are the session they built and tested it against, so nothing is lifted out of them here: an
    // audio picked for the Orbiter must never resolve back to it. Only an Orbiter opened on its own
    // takes its creator's audio and World, and only where none was named (assembler.js).
    return {
        orbiterId: payload.orbiterId || metadata.orbiterId || metadata.id || null,
        version: release.version ?? null,
        snapshotAt: release.snapshotAt || null,
        status: release.status || null,
        metadata,
        orbiterName: metadata.orbiterName || metadata.name || null,
        developer: metadata.developer || payload.developer || null,
        availability: metadata.availability ?? metadata.isPublic ?? null,
        owner,
        permissionsPayload,
        orbiterParams: parameters,
        orbiterJSONURL,
        assets: release.assets || null,
        buildNotes: release.buildNotes || null,
        errorMessage: release.errorMessage || null,
    };
}

export function normalizeOrbiterParameters(parameters: unknown): Record<string, Loose> {
    let normalized: Record<string, Loose> = {};

    if (Array.isArray(parameters)) {
        parameters.forEach((param: Loose | null) => {
            if (!param) return;
            const keyCandidate = param.axis || param.key || param.id || param.name || param.slug;
            if (!keyCandidate) return;
            const key = typeof keyCandidate === 'string' ? keyCandidate.toLowerCase() : keyCandidate;
            normalized[key] = { ...param };
        });
    } else if (typeof parameters === 'object' && parameters !== null) {
        normalized = Object.entries(parameters).reduce<Record<string, Loose>>((acc, [key, value]) => {
            if (!value || typeof value !== 'object') return acc;
            acc[key] = { ...value };
            return acc;
        }, {});
    }

    const axisKeys = new Set(['x', 'y', 'z']);
    const axisConstraints = AXIS_ROTATION_CONSTRAINTS;
    const clampToAxisRange = (value: unknown): number => {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) {
            return axisConstraints.equilibrium ?? 0;
        }
        return Math.min(axisConstraints.max, Math.max(axisConstraints.min, numeric));
    };

    Object.entries(normalized).forEach(([key, param]) => {
        if (!param || typeof param !== 'object') return;

        const fallbackValue =
            typeof param.initValue === 'number'
                ? param.initValue
                : typeof param.value === 'number'
                    ? param.value
                    : typeof param.defaultValue === 'number'
                        ? param.defaultValue
                        : 0;

        if (typeof param.initValue !== 'number') {
            param.initValue = fallbackValue;
        }
        if (typeof param.value !== 'number') {
            param.value = fallbackValue;
        }
        if (typeof param.defaultValue !== 'number') {
            param.defaultValue = fallbackValue;
        }
        if (typeof param.min !== 'number') {
            param.min = typeof param.lower === 'number' ? param.lower : -1;
        }
        if (typeof param.max !== 'number') {
            param.max = typeof param.upper === 'number' ? param.upper : 1;
        }
        if (typeof param.step !== 'number') {
            param.step = 0.01;
        }

        if (!axisKeys.has(key)) return;

        param.min = axisConstraints.min;
        param.max = axisConstraints.max;
        param.minLimit = axisConstraints.min;
        param.maxLimit = axisConstraints.max;
        param.step = axisConstraints.step;
        param.initValue = clampToAxisRange(param.initValue);
        param.value = clampToAxisRange(param.value);
        param.defaultValue = clampToAxisRange(param.defaultValue);
    });

    axisKeys.forEach((axis) => {
        if (normalized[axis]) {
            return;
        }
        const fallbackValue = clampToAxisRange(axisConstraints.equilibrium ?? 0);
        normalized[axis] = {
            axis,
            label: axis.toUpperCase(),
            description: `Axis ${axis.toUpperCase()} rotation`,
            min: axisConstraints.min,
            max: axisConstraints.max,
            minLimit: axisConstraints.min,
            maxLimit: axisConstraints.max,
            step: axisConstraints.step,
            initValue: fallbackValue,
            value: fallbackValue,
            defaultValue: fallbackValue,
        };
    });

    return normalized;
}

export function normalizeWorldRelease(payload: Loose | null | undefined) {
    if (!payload) return null;

    const release: Loose = payload.release || {};
    const metadata: Loose = release.metadata || {};
    const astronomicalBody = metadata?.step_one?.astronomical_body || metadata?.step_one?.astronomicalBody || null;

    const owner = metadata.owner || payload.owner || payload.entangledWorldPreview?.owner || null;
    const worldArtist = metadata.worldArtist || payload.entangledWorldPreview?.worldArtist || null;
    const worldId = payload.worldId || metadata.worldId || metadata.id || null;
    const version = release.version ?? null;

    // Direct asset URL only. Orbiters renders worlds as the runtime textured sphere and never
    // loads the authored GLB, so this field exists for progress reporting + debugging.
    const modelURL = metadata.modelURL
        || release.assets?.glbURL
        || release.assets?.glbUrls?.[0]
        || release.assets?.glb
        || release.assets?.glbFileURL
        || null;

    return {
        worldId,
        version,
        snapshotAt: release.snapshotAt || null,
        status: release.status || null,
        metadata,
        sciName: metadata.sciName || metadata.scientificName || null,
        artName: metadata.artName || metadata.displayName || null,
        owner,
        worldArtist,
        orbitalPeriod: metadata.orbitalPeriod || metadata.orbitPeriod || null,
        moonAmount: metadata.moonAmount ?? metadata.moons ?? null,
        exoplanetData: metadata.exoplanetData || null,
        frequencySources: {
            minimumCosmicLfo: astronomicalBody?.minimumCosmicLfo ?? astronomicalBody?.minimum_cosmic_lfo ?? null,
            stellarLuminosityLsun: astronomicalBody?.stellarLuminosityLsun ?? astronomicalBody?.stellar_luminosity_lsun ?? null,
            frequencyCpd: astronomicalBody?.frequencyCpd ?? astronomicalBody?.frequency_cpd ?? null,
            mass: astronomicalBody?.mass ?? null
        },
        modelURL,
        images: release.images || metadata.images || null,
        assets: release.assets || null,
        buildNotes: release.buildNotes || null,
        errorMessage: release.errorMessage || null,
    };
}

/**
 * A hydrated release the backend replaced with an "this entity is unavailable" marker.
 *
 * It is shaped like a release and carries none of one, so every reader has to treat it as absent
 * rather than as an answer.
 */
export function isUnavailablePlaceholder(value: unknown): boolean {
    return Boolean(value && typeof value === 'object' && (value as Loose).unavailable === true);
}

/**
 * The first real hydrated release among the candidates, skipping unavailable markers.
 *
 * Callers pass the primary release first and its FALLBACK second: a track whose linked orbiter or
 * world is gone is hydrated against a default instead, and that substitute is a complete release —
 * the thing the session is actually built from. Anything deciding whether a payload is hydrated has
 * to ask this same question, or a track playing a fallback world reads as unhydrated to one reader
 * and fully hydrated to the next.
 */
export function pickHydratedRelease(...candidates: unknown[]): Loose | null {
    for (const candidate of candidates) {
        if (candidate && !isUnavailablePlaceholder(candidate)) {
            return candidate as Loose;
        }
    }
    return null;
}

function firstId(values: unknown[]): string | null {
    for (const value of values) {
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return null;
}

/**
 * The orbiter or world a track's hydration actually plays, and what it goes by.
 *
 * When the track's own entity is unavailable the server sends a SUBSTITUTE as `*FallbackRelease`,
 * while `hydration.*Id` still names the original. The substitute is what plays, so it goes by its
 * own id. A download records that id and an offline boot asks for it; the assembler answers a
 * request for either. Both read it here so they cannot drift apart.
 *
 * @param hydration a track release's `hydration`
 * A substitute's version is its own or none: the original's says nothing about it.
 *
 */
export function pickHydratedEntity(hydration: Loose | null | undefined, kind: 'orbiter' | 'world'): { release: Loose; id: string | null; version: unknown; substituted: boolean; replaces: string[]; } | null {
    const isOrbiter = kind === 'orbiter';
    const own = isOrbiter ? hydration?.orbiterRelease : hydration?.worldRelease;
    const substitute = isOrbiter ? hydration?.orbiterFallbackRelease : hydration?.worldFallbackRelease;
    const release = pickHydratedRelease(own, substitute);
    if (!release) return null;
    const substituted = release === substitute && release !== own;
    const metadata: Loose = release.metadata || {};
    const releaseIds = isOrbiter
        ? [metadata.orbiterId, metadata.id]
        : [metadata.permissions?.entityId, metadata.worldId, metadata.id];
    const ownIds = isOrbiter
        ? [hydration?.orbiterId, hydration?.orbiter?.orbiterId, hydration?.orbiter?._id]
        : [hydration?.worldId, hydration?.world?.worldId, hydration?.world?._id];
    const substituteId = isOrbiter ? hydration?.orbiterFallbackId : hydration?.worldFallbackId;
    return {
        release,
        id: firstId(substituted ? [substituteId, ...releaseIds] : [...ownIds, ...releaseIds, substituteId]),
        version: release.version ?? (substituted ? null : (isOrbiter ? hydration?.orbiterVersion : hydration?.worldVersion)) ?? null,
        substituted,
        // The ids of the original a substitute stands in for, so a request for it finds the substitute.
        replaces: substituted ? ownIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim())).map((id) => id.trim()) : [],
    };
}

/** A track release, as the app reads it. */
export type NormalizedTrack = NonNullable<ReturnType<typeof normalizeTrackRelease>>;
/** An Orbiter release, as the app reads it. */
export type NormalizedOrbiter = NonNullable<ReturnType<typeof normalizeOrbiterRelease>>;
/** A World release, as the app reads it. */
export type NormalizedWorld = NonNullable<ReturnType<typeof normalizeWorldRelease>>;
