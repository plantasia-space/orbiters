import {
    buildSessionDescriptor,
    isSessionDescriptorEmpty,
    sessionDescriptorSignature,
} from './sessionDescriptor';
import SessionResolutionService from './sessionResolutionService';
import { getWorldInteractionModeFromUrl } from '../utils/urlParams';
import SessionStateService from './sessionStateService';
import { sessionShape } from './sessionShape';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const SESSION_IGNORE_SOURCES = new Set([
    'session-loading',
    'session-resolution',
    'session-set',
    'session-error',
    'data-manager',
    'url-overrides'
]);

/** The Studio's own preview swaps (its audio and world picks): the one load the demo takes. */
export const STUDIO_PREVIEW_SOURCE = 'studio-preview';

/** An Orbiter with no track is a session in play; the Studio always edits against a track. */
const orbiterAloneIsSession = () => typeof window === 'undefined' || getWorldInteractionModeFromUrl() !== 'edit';

/** An audio picked while an Orbiter plays: an in-place swap on the live voice, like the Studio's. */
export const PLAY_AUDIO_SOURCE = 'play-audio';

/**
 * Creates a session manager responsible for reacting to iframe bridge updates.
 * @returns public API for interacting with the session bridge.
 */
function createSessionManager({ dataManager, updateOrbiterSession, eventBus = null }: { dataManager: import('../api/dataManager/index').DataManager; updateOrbiterSession: ((...args: Loose[]) => Loose); eventBus?: EventTarget | null }): Loose {
    // The session event target. Single-orbiter defaults to `window` (byte-identical);
    // a multi-orbiter voice passes its own EventTarget so session signals stay within the voice.
    const eventTarget = eventBus ?? (typeof window !== 'undefined' ? window : null);
    const state: { lastSignature: string | null; pendingPromise: Promise<Loose> | null } = {
        lastSignature: null,
        pendingPromise: null,
    };
    const resolutionService = new SessionResolutionService({
        onResolved: (resolution) => dataManager.applyResolvedSession(resolution),
    });
    const stateService = new SessionStateService({
        resolutionService,
        updateOrbiterSession,
        eventTarget,
    });

    async function processSessionRequest(sessionDetail: Loose, eventSource = 'host') {
        const descriptorArgs: Loose = { host: sessionDetail, orbiterAlone: orbiterAloneIsSession() };
        if (sessionDetail?.hydratedBlobs) {
            descriptorArgs.hydrated = sessionDetail.hydratedBlobs;
        }
        if (sessionDetail?.fallbackDescriptor) {
            descriptorArgs.fallback = sessionDetail.fallbackDescriptor;
        }

        const {
            trackId,
            orbiterId,
            entangledWorldId,
            source: descriptorSource,
            hydratedBlobs,
        } = buildSessionDescriptor(descriptorArgs);
        const requested = sessionDetail?.requested || {};
        const resolved = sessionDetail?.resolved || {};
        const requestSource = sessionDetail?.source || descriptorSource || eventSource;
        const descriptor = {
            trackId,
            orbiterId,
            entangledWorldId,
            trackVersion: requested.trackVersion ?? resolved.trackVersion ?? null,
            orbiterVersion: requested.orbiterVersion ?? resolved.orbiterVersion ?? null,
            entangledWorldVersion: requested.entangledWorldVersion ?? resolved.entangledWorldVersion ?? null,
        };

        if (isSessionDescriptorEmpty(descriptor)) {
            return;
        }

        if (!sessionShape(descriptor)) {
            return;
        }

        const normalizedDescriptor = stateService.normalizeDescriptor(descriptor);
        const signature = sessionDescriptorSignature(normalizedDescriptor);
        if (state.lastSignature === signature && stateService.hasSignature(signature)) {
            return;
        }

        if (state.pendingPromise) {
            try {
                await state.pendingPromise;
            } catch {
                // ignore previous failure
            }
        }

        const hasHydratedData = Boolean(
            hydratedBlobs?.trackSession ||
            hydratedBlobs?.orbiterSession ||
            hydratedBlobs?.entangledWorldSession
        );

        state.pendingPromise = stateService.loadSession({
            descriptor: normalizedDescriptor,
            hydratedBlobs: hasHydratedData ? hydratedBlobs : {},
            source: requestSource,
        });

        try {
            const resolution = await state.pendingPromise;
            if (resolution?.ok) {
                state.lastSignature = signature;
            } else {
                state.lastSignature = null;
            }
        } catch (error) {
            console.error('[Orbiters Session] Failed to load requested configuration:', error);
            state.lastSignature = null;
        } finally {
            state.pendingPromise = null;
        }
    }

    function handleBridgeSessionUpdate(event: Loose) {
        const detail = event.detail || {};
        const session = detail.session || {};
        const source = detail.source;
        if (!session || SESSION_IGNORE_SOURCES.has(source)) {
            return;
        }
        void processSessionRequest(session, source);
    }

    /**
     * Listen for session loads. `sources`: only loads from these (the demo takes the Studio's own
     * preview swaps and nothing a host or a link sends). `signal`: the listener comes off when it aborts.
     */
    function installSessionListeners({ sources, signal }: { sources?: readonly string[]; signal?: AbortSignal; } = {}) {
        if (!eventTarget) return;
        eventTarget.addEventListener('orbiters:session-load', (event: Loose) => {
            const detail = event.detail || {};
            const source = detail.payload?.source ?? 'host-load';
            if (detail.session && (!sources || sources.includes(source))) {
                void processSessionRequest(detail.session, source);
            }
        }, { signal });
    }

    function setInitialSignature(descriptor: Loose, sessionId: Loose = null) {
        if (!descriptor) return;
        const normalizedDescriptor = stateService.normalizeDescriptor(
            buildSessionDescriptor({ host: descriptor, orbiterAlone: orbiterAloneIsSession() }),
        );
        state.lastSignature = sessionDescriptorSignature(normalizedDescriptor, sessionId ?? null);
    }

    function resetSignature() {
        state.lastSignature = null;
        stateService.clearCache();
    }

    function captureSignature(descriptor: Loose, sessionId: Loose = null) {
        if (!descriptor) return;
        const normalizedDescriptor = stateService.normalizeDescriptor(descriptor);
        state.lastSignature = sessionDescriptorSignature(normalizedDescriptor, sessionId ?? null);
    }

    return {
        installSessionListeners,
        processSessionRequest,
        handleBridgeSessionUpdate,
        setInitialSignature,
        captureSignature,
        resetSignature,
        getLastSignature: () => state.lastSignature,
        getLastResolution: () => stateService.getLastResolution(),
    };
}

export { createSessionManager, sessionDescriptorSignature };
