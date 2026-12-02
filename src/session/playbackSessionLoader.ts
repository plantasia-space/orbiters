import { normalizeTrackRelease, normalizeOrbiterRelease, normalizeWorldRelease } from '../api/dataManager/normalizers';
import { applyOrbiterSessionHydration } from '../api/dataManager/assembler';
import { fetchPlaybackSessionById } from '../api/playbackSessionClient';
import { sanitizeId, sessionDescriptorSignature } from './sessionDescriptor';
import { Constants } from '../config/Constants';
import { hydrateTrackDurationFromWaveform } from './trackDurationHydration';
import { sessionShape } from './sessionShape';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

function pickDescriptorField(preferred: Loose, fallback: Loose) {
    const primary = sanitizeId(preferred);
    if (primary) return primary;
    return sanitizeId(fallback) ?? null;
}

function buildResolutionFromSnapshot(snapshot: Loose = {}, mergeBase: Loose = null) {
    const trackRelease =
        snapshot.trackRelease ??
        snapshot.trackSession ??
        (snapshot.release && snapshot.trackId ? snapshot : null) ??
        mergeBase?.trackRelease ??
        mergeBase?.trackSession ??
        null;
    const orbiterRelease =
        snapshot.orbiterRelease ??
        snapshot.orbiterSession ??
        mergeBase?.orbiterRelease ??
        mergeBase?.orbiterSession ??
        null;
    const entangledWorldRelease =
        snapshot.entangledWorldRelease ??
        snapshot.entangledWorldSession ??
        mergeBase?.entangledWorldRelease ??
        mergeBase?.entangledWorldSession ??
        null;

    const track = trackRelease
        ? normalizeTrackRelease(trackRelease)
        : mergeBase?.track
          ? mergeBase.track
          : null;
    const orbiter = orbiterRelease
        ? normalizeOrbiterRelease(orbiterRelease)
        : mergeBase?.orbiter
          ? mergeBase.orbiter
          : null;
    // What the session names: an audio must come with its release; an Orbiter on its own has none.
    const shape = sessionShape({ trackId: track?.trackId ?? snapshot.trackId, orbiterId: orbiter?.orbiterId ?? snapshot.orbiterId });
    if (!shape || (shape === 'track' && !track?.trackId)) {
        throw new Error('Playback session is missing a valid track release.');
    }
    if (orbiter && !orbiter.orbiterId) {
        // guard against malformed merge base
        // In Edit Mode, we might have a partial orbiter without an ID yet.
        // If we are in a strict playback context (sessionId present), this is an error.
        // But if we are just hydrating a snapshot, we might want to allow it.
        // For now, we'll log a warning instead of throwing, to allow partial hydration.
        console.warn('[PlaybackSessionLoader] Orbiter release is missing an ID. Proceeding with partial data.');
    }
    if (orbiter && orbiter.metadata && !orbiter.metadata.orbiterSession && orbiterRelease) {
        const sessionPayload = orbiterRelease?.metadata?.orbiterSession ?? null;
        if (sessionPayload) {
            applyOrbiterSessionHydration(orbiter, sessionPayload);
        }
    } else if (orbiter) {
        const sessionPayload = orbiter.metadata?.orbiterSession ?? null;
        if (sessionPayload) {
            applyOrbiterSessionHydration(orbiter, sessionPayload);
        }
    }
    const entangledWorld = entangledWorldRelease
        ? normalizeWorldRelease(entangledWorldRelease)
        : mergeBase?.entangledWorld
          ? mergeBase.entangledWorld
          : null;

    const descriptor = {
        trackId: pickDescriptorField(track?.trackId, snapshot.trackId),
        trackVersion: pickDescriptorField(track?.version, trackRelease?.release?.version),
        orbiterId: pickDescriptorField(orbiter?.orbiterId, snapshot.orbiterId),
        orbiterVersion: pickDescriptorField(
            orbiter?.version,
            orbiterRelease?.release?.version ?? null,
        ),
        entangledWorldId: pickDescriptorField(
            entangledWorld?.worldId,
            snapshot.entangledWorldId ?? snapshot.worldId ?? null,
        ),
        entangledWorldVersion: pickDescriptorField(
            entangledWorld?.version,
            entangledWorldRelease?.release?.version ?? null,
        ),
    };

    const changed = Array.isArray(snapshot.changed) ? snapshot.changed.slice() : [];
    const raw = {
        ...(mergeBase || {}),
        ...snapshot,
    };

    return {
        descriptor,
        resolution: {
            ok: true,
            track,
            orbiter,
            entangledWorld,
            request: { ...descriptor },
            debug: {
                source: 'playback-session',
                strategy: 'playback-release',
            },
            raw,
        },
        warnings: Array.isArray(snapshot.warnings) ? snapshot.warnings.slice() : [],
        status: snapshot.status ?? null,
        changed,
        raw,
    };
}

function emit(eventTarget: Loose, name: string, detail: Loose) {
    if (!eventTarget || typeof eventTarget.dispatchEvent !== 'function') {
        return;
    }
    try {
        eventTarget.dispatchEvent(new CustomEvent(name, { detail }));
    } catch (error) {
        console.warn(`[PlaybackLoader] Failed to dispatch ${name}`, error);
    }
}

export function createPlaybackSessionLoader({
    dataManager,
    sessionManager,
    eventTarget = typeof window !== 'undefined' ? window : null,
}: { dataManager?: Loose; sessionManager?: Loose; eventTarget?: Loose } = {}) {
    if (!dataManager) {
        throw new Error('createPlaybackSessionLoader requires a dataManager instance.');
    }

    const captureSignature = (descriptor: Loose, sessionId: Loose = null) => {
        if (!descriptor) return;
        if (sessionManager?.captureSignature) {
            sessionManager.captureSignature(descriptor, sessionId);
            return;
        }
        const signature = sessionDescriptorSignature(descriptor, sessionId ?? null);
        sessionManager?.setLastSignature?.(signature);
    };

    const applyResolution = async ({
        descriptor,
        resolution,
        sessionId,
        source,
        warnings,
        status,
        changed,
        rawSnapshot,
    }: Loose) => {
        const combined = await dataManager.applyResolvedSession(resolution);
        // Identity lives per-voice on dataManager.activeConfigRequest (set inside
        // applyResolvedSession) — no Constants.TRACK_ID global write.
        if (typeof (Constants as Loose).setSessionId === 'function') {
            (Constants as Loose).setSessionId(sessionId ?? null);
        } else {
            (Constants as Loose).SESSION_ID = sessionId ?? null;
        }
        captureSignature(descriptor, sessionId ?? null);
        const resolutionWithRaw = {
            ...resolution,
            raw: rawSnapshot ?? resolution.raw ?? null,
        };
        emit(eventTarget, 'orbiters:session-ready', {
            descriptor,
            source,
            sessionId,
            cached: false,
            status,
            warnings,
            resolution: {
                ...resolutionWithRaw,
                combined,
            },
            changed: Array.isArray(changed) ? changed.slice() : [],
        });
        return combined;
    };

    const handleError = ({ descriptor, source, sessionId, error }: Loose) => {
        emit(eventTarget, 'orbiters:session-error', {
            descriptor: descriptor || null,
            source,
            sessionId,
            error,
            cached: false,
        });
    };

    async function loadFromSnapshot(
        snapshot: Loose,
        { source = 'playback-session', sessionId = null, changed = null, rawBase = null }: { source?: string; sessionId?: Loose; changed?: Loose; rawBase?: Loose } = {},
    ) {
        if (!snapshot) {
            handleError({ source, sessionId, error: new Error('Playback snapshot is empty.') });
            return { ok: false, error: new Error('Playback snapshot is empty.') };
        }

        emit(eventTarget, 'orbiters:session-loading', {
            descriptor: null,
            source,
            sessionId,
            cached: false,
        });

        try {
            const {
                descriptor,
                resolution,
                warnings,
                status,
                changed: snapshotChanged,
                raw,
            } = buildResolutionFromSnapshot(snapshot, rawBase);
            resolution.track = await hydrateTrackDurationFromWaveform(resolution.track);
            const combined = await applyResolution({
                descriptor,
                resolution,
                sessionId: sessionId ?? sanitizeId(snapshot.sessionId) ?? null,
                source,
                warnings,
                status,
                changed: changed ?? snapshotChanged,
                rawSnapshot: raw,
            });
            return { ok: true, descriptor, resolution, combined };
        } catch (error) {
            handleError({ source, sessionId, error });
            return { ok: false, error };
        }
    }

    async function loadBySessionId(
        sessionId: Loose,
        { source = 'playback-session:url', signal, changed = null, rawBase = null, hydratedBlobs = null }: { source?: string; signal?: Loose; changed?: Loose; rawBase?: Loose; hydratedBlobs?: Loose } = {},
    ) {
        const sanitizedSessionId = sanitizeId(sessionId);
        if (!sanitizedSessionId) {
            const error = new Error('sessionId is required to load playback session.');
            handleError({ source, sessionId: sanitizedSessionId, error });
            return { ok: false, error };
        }

        emit(eventTarget, 'orbiters:session-loading', {
            descriptor: null,
            source,
            sessionId: sanitizedSessionId,
            cached: false,
        });

        try {
            const fetchResult = await fetchPlaybackSessionById(sanitizedSessionId, { signal });
            if (!fetchResult?.ok || !fetchResult.session) {
                // A session that is not there (expired, or never was) says so, as a missing release does.
                const error =
                    fetchResult?.error ||
                    new Error(fetchResult?.status === 404 ? 'playback-session-not-found' : `Failed to load playback session ${sanitizedSessionId}`);
                handleError({ source, sessionId: sanitizedSessionId, error });
                return { ok: false, error };
            }

            const snapshot: Loose = fetchResult.session;
            const effectiveSnapshot = hydratedBlobs ? { ...snapshot, ...hydratedBlobs } : snapshot;

            const { descriptor, resolution, warnings, status, changed: snapshotChanged, raw } =
                buildResolutionFromSnapshot(effectiveSnapshot, rawBase);
            resolution.track = await hydrateTrackDurationFromWaveform(resolution.track);
            const combined = await applyResolution({
                descriptor,
                resolution,
                sessionId: sanitizedSessionId,
                source,
                warnings: warnings.length ? warnings : snapshot.warnings ?? [],
                status: snapshot.status ?? status ?? null,
                changed: changed ?? snapshotChanged,
                rawSnapshot: raw,
            });
            return { ok: true, descriptor, resolution, combined, snapshot };
        } catch (error) {
            handleError({ source, sessionId: sanitizedSessionId, error });
            return { ok: false, error };
        }
    }

    return {
        loadBySessionId,
        loadFromSnapshot,
    };
}
