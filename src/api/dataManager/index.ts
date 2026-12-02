/**
 * @file index.ts
 * @description Main DataManager facade that wires all modules together with a cohesive API.
 * @version 2.0.0
 * @author 𝐵𝓇𝓊𝓃𝒶 𝒢𝓊𝒶𝓇𝓃𝒾𝑒𝓇𝒾
 * @license MIT
 * @date 2025-01-11
 */

import { isLocalEntryId } from '../../local/localAudioIds';
import { Constants } from '../../config/Constants';
import { getPlatformDefaults } from '../clientConfig';
import { createLoadProgress } from '../../boot/loadProgress';
import { buildEditModeFallback } from '../../defaults/editModeFallback';
import { getWorldInteractionModeFromUrl } from '../../utils/urlParams';
import { readTrackUserSettings } from '../trackUserSettingsService';
import { attachPersonalTrackSync } from '../../sync/personalTrackSync';
import { beginConfigurationOperation } from '../../config/configurationMirror';
import { assembleConfig, resetOrbiterFallbackNotification, type ConfigRequest } from './assembler';
import { 
    fetchTrackRelease, 
    fetchOrbiterRelease, 
    fetchEntangledWorldRelease
} from './loaders';
import { 
    normalizeTrackRelease, 
    normalizeOrbiterRelease, 
    normalizeWorldRelease,
    type Loose,
} from './normalizers';
import { loadFromHydratedSession } from './hydration';
import { safeResolveSession, safeUpdateSession } from './sessionBridge';
import {
    clearOfflineAssetBindingScope,
    createOfflineAssetBindingScope,
    replaceOfflineAssetBindingScope,
    resolvedReleaseAssetBindings,
} from '../../offline/offlineAssetBindings';
import { sessionShape } from '../../session/sessionShape';

// ============================================================================
// Configuration Request Resolution
// ============================================================================

/** Version pins carried on a config request, excluding the track's (which has an alias). */
const ENTITY_VERSION_KEYS = ['orbiterVersion', 'entangledWorldVersion'];

/** A request as the data manager holds it: the ids and pins, and the `version` alias of the track pin. */
export type DataRequest = ConfigRequest & { version?: string | number | null; [key: string]: unknown };

/** A loaded configuration (track, Orbiter, World and what was attached), read field by field. */
type Combined = Loose;

/** Where the data manager announces a loaded configuration. */
type EventBus = Pick<EventTarget, 'dispatchEvent'>;


const isEmptyPin = (value: unknown) => value == null || value === '';

/**
 * Settle every version pin on a config request.
 *
 * Two rules, both of which were being broken:
 *
 * 1. A key the caller never MENTIONED keeps whatever the active request had. Deleting those too
 *    meant an override naming only `orbiterId` silently unpinned the track and dropped the voice
 *    back to the live release. Naming a key with null/'' is still a deliberate unpin.
 * 2. `version` is a legacy alias of `trackVersion` that the config cache key reads. They are
 *    settled as ONE value, so they cannot disagree — an alias left pointing at an old pin keyed
 *    the cache to a version nobody had asked for and served those bytes straight back.
 *
 * @param params.currentRequest the active request being overridden
 * @param params.sanitizedOverrides overrides with `undefined` values already removed
 * @param params.nextRequest the merged request, mutated in place
 * @returns nextRequest
 */
/**
 * Settle `trackVersion` and its legacy `version` alias on a request that is NOT the result of an
 * override merge — a request resolved straight from the URL or a voice descriptor.
 *
 * Same single rule as `resolveRequestVersionPins`, so a request built on either path keys the
 * config cache identically. Folding the alias by hand at each call site is how the two drifted.
 *
 * @param request mutated in place
 * @returns request
 */
export function settleRequestVersionAlias<T extends DataRequest | null | undefined>(request: T): T {
    if (!request) return request;
    // Key PRESENCE is deliberately left alone. A request resolved from the URL or a descriptor
    // carries an explicit `trackVersion: null` to mean "live", and downstream (assembleConfig,
    // buildConfigKey) is built around that shape — dropping the key would change it. Only the
    // two spellings are reconciled, in whichever direction carries the pin.
    if (!isEmptyPin(request.trackVersion)) {
        request.version = request.trackVersion;
    } else if (!isEmptyPin(request.version)) {
        request.trackVersion = request.version;
    }
    return request;
}

export function resolveRequestVersionPins({ currentRequest, sanitizedOverrides, nextRequest }: {
    currentRequest: DataRequest | null | undefined;
    sanitizedOverrides: Record<string, unknown>;
    nextRequest: DataRequest;
}): DataRequest {
    ENTITY_VERSION_KEYS.forEach((key) => {
        if (key in sanitizedOverrides) {
            if (isEmptyPin(sanitizedOverrides[key])) delete nextRequest[key];
            return;
        }
        if (isEmptyPin(nextRequest[key])) delete nextRequest[key];
    });

    // `trackVersion` wins over `version` when an override names both.
    const namesTrackVersion =
        'trackVersion' in sanitizedOverrides || 'version' in sanitizedOverrides;
    const requested = namesTrackVersion
        ? ('trackVersion' in sanitizedOverrides
            ? sanitizedOverrides.trackVersion
            : sanitizedOverrides.version) as string | number | null
        : (currentRequest?.trackVersion ?? currentRequest?.version ?? null);

    if (isEmptyPin(requested)) {
        delete nextRequest.trackVersion;
        delete nextRequest.version;
    } else {
        nextRequest.trackVersion = requested;
        nextRequest.version = requested;
    }

    return nextRequest;
}

function resolveConfigRequest(fallbackTrackId: string | null, descriptor: { trackVersion?: string | number | null } | null = null): DataRequest {
    const params = new URLSearchParams(window.location.search);
    const trackId = params.get('trackId') || fallbackTrackId;
    const orbiterId = params.get('orbiterId');
    const entangledWorldId = params.get('entangledWorldId');
    // A voice's own version pin wins over the URL. In the shared realm the URL belongs to the
    // PAGE — every voice reads the same one — so a per-card version can only travel on the
    // voice's descriptor.
    //
    // A descriptor that NAMES trackVersion is authoritative, explicit null included: that is a
    // card saying "live release", and falling through to a page-level ?trackVersion= would pin
    // it to a version it deliberately unpinned. Only a descriptor that stays silent (and the
    // standalone app, which has no descriptor) defers to the URL.
    const trackVersion =
        descriptor != null && Object.hasOwn(descriptor, 'trackVersion')
            ? descriptor.trackVersion
            : params.get('trackVersion');
    const orbiterVersion = params.get('orbiterVersion');
    const entangledWorldVersion = params.get('entangledWorldVersion');

    return {
        trackId,
        orbiterId: orbiterId || null,
        entangledWorldId: entangledWorldId || null,
        trackVersion: trackVersion || null,
        orbiterVersion: orbiterVersion || null,
        entangledWorldVersion: entangledWorldVersion || null,
    };
}

function getInitialEditModeFlag() {
    try {
        // The one read of edit mode (it also knows edit is unreachable in a multi-stage boot) —
        // this used to parse `mode`/`editMode` itself, which let a collection voice construct with
        // edit on while its mode controller booted play.
        return getWorldInteractionModeFromUrl() === 'edit';
    } catch {
        return false;
    }
}

// ============================================================================
// DataManager Class
// ============================================================================

/**
 * Class representing a data manager for handling track data and UI placeholders.
 * @class
 * @memberof CoreModule 
 */
export class DataManager {
    editModeEnabled: boolean;
    activeConfigRequest: DataRequest | null;
    currentConfigKey: string | null;
    _offlineAssetBindingScope: string;
    _eventBus: EventBus | null;
    _sharedRealmCache: boolean;
    _loadProgress: ReturnType<typeof createLoadProgress>;
    _sessionDescriptor: { trackVersion?: string | number | null } | null;
    /**
     * Creates an instance of DataManager.
     */
    constructor({ eventBus, loadProgress, sharedRealmCache = false, sessionDescriptor = null }: {
        eventBus?: EventBus | null;
        loadProgress?: ReturnType<typeof createLoadProgress>;
        sharedRealmCache?: boolean;
        sessionDescriptor?: { trackVersion?: string | number | null } | null;
    } = {}) {
        // This voice's own descriptor, carrying any release pin (e.g. `trackVersion`). Realm
        // voices all share one page URL, so a per-voice pin has no URL param to ride on.
        this._sessionDescriptor = sessionDescriptor;
        // This voice's load-progress reporter. Defaults to a global-mirroring reporter so
        // a bare `new DataManager()` keeps the legacy single-orbiter overlay behavior; multi voices
        // inject a per-voice reporter so N data loads can't thrash the one global counter.
        this._loadProgress = loadProgress ?? createLoadProgress();
        // In the shared multi-orbiter realm the release caches are a REALM resource — one
        // voice pruning "everything but my track" would evict its siblings' releases (including the
        // ones the collection fetch just primed) and force N re-downloads. Single-orbiter keeps the
        // legacy retain-only-active pruning.
        this._sharedRealmCache = Boolean(sharedRealmCache);
        // The per-voice event bus the `dataManager:configUpdated` signal is dispatched
        // on (the React info + kit-waveform surfaces subscribe to the SAME bus). Defaults to `window` so
        // single-orbiter is byte-identical; a multi tile injects its own EventTarget so a new track
        // loading in one tile doesn't re-read another tile's surfaces.
        this._eventBus = eventBus ?? (typeof window !== 'undefined' ? window : null);
        this._offlineAssetBindingScope = createOfflineAssetBindingScope();
        this.currentConfigKey = null;
        this.activeConfigRequest = null;
        this.editModeEnabled = getInitialEditModeFlag();
        // No longer published on `window` — the boot registers this instance as the active
        // voice's `dataManager`, and readers (the embed-token auth refetch) resolve it via the registry.
    }

    _publishOfflineAssetBindings(combined: Combined) {
        return replaceOfflineAssetBindingScope(
            this._offlineAssetBindingScope,
            resolvedReleaseAssetBindings(combined),
        );
    }

    dispose() {
        clearOfflineAssetBindingScope(this._offlineAssetBindingScope);
    }

    _pruneMemoryCaches(request: DataRequest | null = {}) {
        try {
            if (!this._sharedRealmCache) {
                const trackIds = new Set<string>();
                const orbiterIds = new Set<string>();
                const worldIds = new Set<string>();

                if (request?.trackId) trackIds.add(request.trackId);
                if (request?.orbiterId) orbiterIds.add(request.orbiterId);
                if (request?.entangledWorldId) worldIds.add(request.entangledWorldId);

                Constants.clearStaleReleaseCaches?.({ trackIds, orbiterIds, worldIds });
            }
            Constants.trimConfigSnapshots?.(24);
        } catch (error) {
            console.warn('[DataManager] Failed to prune memory caches', error);
        }
    }

    async _attachTrackUserSettings(combined: Combined | null, fallbackTrackId: string | null = null): Promise<Combined | null> {
        if (!combined || typeof combined !== 'object') {
            return combined;
        }

        const trackId = combined?.track?.trackId || fallbackTrackId || null;
        // A file on this machine has no settings row on the platform, and asking would send its id.
        // Its settings never involve the server at all, so there is no wholesale write to guard.
        if (!trackId || isLocalEntryId(trackId)) {
            return {
                ...combined,
                trackUserSettings: combined?.trackUserSettings ?? null,
            };
        }

        // The read says what it FOUND, not just what it got. `attachPersonalTrackSync` decides what
        // that means: a layer read from the server is folded over the resolved one (a downloaded
        // collection's resolved answer is frozen at download time and would otherwise outrank it),
        // and any other outcome marks the payload as one no wholesale write may be derived from.
        // Begun BEFORE the read, never after: the operation settles WHO it is for at the moment the
        // request goes out, and an identity asked for afterwards is the one that arrived DURING it
        // — which is precisely the account this answer must not be filed under when the fold is
        // mirrored below. Not awaited, because it waits on the offline store's owner gate and the
        // mirror it feeds only matters to the NEXT boot; the promise is handed on instead, and it
        // resolves to null rather than rejecting so a store that will not open costs nothing here.
        const identity = beginConfigurationOperation().catch(() => null);
        const read = await readTrackUserSettings(trackId, { promptOnAuthError: false });
        return attachPersonalTrackSync(combined, read, trackId, identity);
    }

    /**
     * Ensures a resolved combined payload carries private per-user track settings.
     *
     * This is used by session/bootstrap flows that already have resolved track,
     * orbiter, and world data but still need the private settings layer before
     * initializing sync, playback, and waveform UI.
     *
     */
    async attachTrackUserSettings(combined: Combined | null, fallbackTrackId: string | null = null): Promise<Combined | null> {
        return this._attachTrackUserSettings(combined, fallbackTrackId);
    }

    // ========================================================================
    // Public API - Configuration Loading
    // ========================================================================

    /**
     * Fetches track data and updates the placeholder configuration.
     * @async
     * @public
     * @param trackId - The ID of the track to fetch data for.
     */
    async fetchAndUpdateConfig(trackId: string): Promise<void> {
        try {
            const request = resolveConfigRequest(trackId, this._sessionDescriptor);
            settleRequestVersionAlias(request);
            this.activeConfigRequest = request;
            const configKey = Constants.buildConfigKey(request);
            this.currentConfigKey = configKey;

            let combinedData: Combined | null = Constants.getCurrentConfig(configKey);
            if (!combinedData) {
                combinedData = await assembleConfig(request);
                if (!combinedData) {
                    return;
                }
            }
            combinedData = (await this._attachTrackUserSettings(combinedData, request.trackId ?? null))!;
            Constants.setCurrentConfig(configKey, combinedData);

            this.activeConfigRequest = {
                trackId: combinedData.track?.trackId || request.trackId,
                trackVersion: combinedData.track?.version || request.trackVersion || null,
                orbiterId: combinedData.orbiter?.orbiterId || request.orbiterId || null,
                orbiterVersion: combinedData.orbiter?.version || request.orbiterVersion || null,
                entangledWorldId: combinedData.entangledWorld?.worldId || request.entangledWorldId || null,
                entangledWorldVersion: combinedData.entangledWorld?.version || request.entangledWorldVersion || null,
                version: combinedData.track?.version || request.version || null,
            };
            this._pruneMemoryCaches(this.activeConfigRequest);
            await this._publishOfflineAssetBindings(combinedData);

            // Update loading state
            this._loadProgress.setStep("trackLoaded", true);
            this._loadProgress.setStep("orbiterLoaded", !!combinedData?.orbiter);
            this._loadProgress.setStep("modelLoaded", !!combinedData?.entangledWorld);
            
            this._eventBus?.dispatchEvent(new CustomEvent('dataManager:configUpdated', {
                detail: {
                    combined: combinedData,
                    request: this.activeConfigRequest,
                },
            }));
        } catch (error) {
            throw error;
        }
    }

    /**
     * Fetches track data from the server or retrieves it from the cache.
     * @async
     * @public
     * @param trackId - The ID of the track to fetch data for.
     * @param overrides - Optional overrides for the request
     * @returns The track data.
     */
    async fetchTrackData(trackId: string, overrides: Record<string, unknown> = {}): Promise<Combined | null> {
        const baseRequest = resolveConfigRequest(trackId, this._sessionDescriptor);
        const request: DataRequest = {
            ...baseRequest,
            ...Object.fromEntries(Object.entries(overrides).filter(([_, value]) => value !== undefined)),
            trackId,
        };
        settleRequestVersionAlias(request);

        const configKey = Constants.buildConfigKey(request);
        const cached = Constants.getCurrentConfig(configKey);
        if (cached) {
            return cached;
        }

        const combined = await assembleConfig(request);
        if (combined) {
            const hydratedCombined = (await this._attachTrackUserSettings(combined, trackId))!;
            Constants.setCurrentConfig(configKey, hydratedCombined);
            return hydratedCombined;
        }
        return combined;
    }

    /**
     * Loads configuration from a descriptor object.
     * @async
     * @public
     * @param descriptor - Configuration descriptor
     * @returns Combined configuration data
     */
    async loadConfiguration(descriptor: ConfigRequest = {}): Promise<Combined | null> {
        const sanitized = {
            trackId: descriptor.trackId ?? null,
            orbiterId: descriptor.orbiterId ?? null,
            entangledWorldId: descriptor.entangledWorldId ?? null,
            trackVersion: descriptor.trackVersion ?? null,
            orbiterVersion: descriptor.orbiterVersion ?? null,
            entangledWorldVersion: descriptor.entangledWorldVersion ?? null,
        };

        return this.applyConfigOverrides(
            Object.fromEntries(
                Object.entries({
                    trackId: sanitized.trackId,
                    trackVersion: sanitized.trackVersion,
                    orbiterId: sanitized.orbiterId,
                    orbiterVersion: sanitized.orbiterVersion,
                    entangledWorldId: sanitized.entangledWorldId,
                    entangledWorldVersion: sanitized.entangledWorldVersion,
                }).filter(([, value]) => value != null)
            )
        );
    }

    /**
     * Loads configuration from pre-hydrated session data.
     * @async
     * @public
     * @param options - Hydration options
     * @returns Combined configuration data
     */
    async loadFromHydratedSession(options: Parameters<typeof loadFromHydratedSession>[0] = {}): Promise<Combined | null> {
        return loadFromHydratedSession(options);
    }

    /**
     * Applies a resolved session snapshot (from entity resolver) without refetching.
     * @returns Combined configuration that was applied after the worker
     *   acknowledged its exact asset bindings.
     */
    async applyResolvedSession(resolution: import('../../session/entityResolver').SessionResolutionResult): Promise<Combined | null> {
        if (!resolution || !resolution.ok) {
            return null;
        }

        const { track, orbiter, entangledWorld, request = {} } = resolution as unknown as {
            track?: Loose | null;
            orbiter?: Loose | null;
            entangledWorld?: Loose | null;
            request?: Loose;
        };
        // An Orbiter on its own resolves with no track; a track without its id is broken.
        const shape = sessionShape({ trackId: track?.trackId, orbiterId: orbiter?.orbiterId });
        if (!shape || (shape === 'orbiter' && track != null)) {
            throw new Error('Resolved session is missing track data.');
        }

        const effectiveRequest = {
            trackId: track?.trackId ?? null,
            trackVersion: track?.version ?? request.trackVersion ?? null,
            orbiterId: orbiter?.orbiterId ?? request.orbiterId ?? null,
            orbiterVersion: orbiter?.version ?? request.orbiterVersion ?? null,
            entangledWorldId: entangledWorld?.worldId ?? request.entangledWorldId ?? null,
            entangledWorldVersion: entangledWorld?.version ?? request.entangledWorldVersion ?? null,
            version: track?.version ?? request.version ?? null,
        };

        const combined = {
            track: track ?? null,
            orbiter,
            entangledWorld,
            trackUserSettings:
                (resolution as { trackUserSettings?: unknown })?.trackUserSettings
                ?? track?.trackUserSettings
                ?? null,
            // No provenance is claimed here on purpose. Nothing in this method reads the personal
            // layer, so the only honest thing this snapshot can say about it is nothing — and the
            // guard treats a track it has not seen read as one no wholesale write may be built on.
            // The hand-written ladder that used to sit here only ever copied a null, and having two
            // places write the same field was how a later third path was going to disagree with both.
            request: effectiveRequest,
        };

        const configKey = Constants.buildConfigKey({
            trackId: effectiveRequest.trackId,
            orbiterId: effectiveRequest.orbiterId,
            entangledWorldId: effectiveRequest.entangledWorldId,
            version: effectiveRequest.version,
        });

        Constants.setCurrentConfig(configKey, combined);
        this.currentConfigKey = configKey;
        this.activeConfigRequest = { ...effectiveRequest };
        this._pruneMemoryCaches(this.activeConfigRequest);
        await this._publishOfflineAssetBindings(combined);
        this._loadProgress.setStep('trackLoaded', true);
        this._loadProgress.setStep('orbiterLoaded', !!orbiter);
        this._loadProgress.setStep('modelLoaded', !!entangledWorld);

        safeResolveSession(
            {
                trackId: effectiveRequest.trackId,
                trackVersion: effectiveRequest.trackVersion,
                orbiterId: effectiveRequest.orbiterId,
                orbiterVersion: effectiveRequest.orbiterVersion,
                entangledWorldId: effectiveRequest.entangledWorldId,
                entangledWorldVersion: effectiveRequest.entangledWorldVersion,
            },
            { source: 'data-manager', status: 'resolved' }
        );

        this._eventBus?.dispatchEvent(new CustomEvent('dataManager:configUpdated', {
            detail: {
                combined,
                request: this.activeConfigRequest,
            },
        }));

        return combined;
    }

    /**
     * Applies configuration overrides and reloads data as needed.
     * @async
     * @public
     * @param overrides - Configuration overrides
     * @returns Combined configuration data
     */
    async applyConfigOverrides(overrides: Record<string, unknown> = {}): Promise<Combined | null> {
        try {
            const baseTrackId = (overrides.trackId as string | null | undefined)
                || this.activeConfigRequest?.trackId
                || getPlatformDefaults().trackId;

            const currentRequest: DataRequest = this.activeConfigRequest
                ? { ...this.activeConfigRequest }
                : { ...resolveConfigRequest(baseTrackId, this._sessionDescriptor) };

            const sanitizedOverrides = Object.fromEntries(
                Object.entries(overrides).filter(([_, value]) => value !== undefined)
            );

            const nextRequest: DataRequest = {
                ...currentRequest,
                ...sanitizedOverrides,
                trackId: baseTrackId,
            };

            resolveRequestVersionPins({ currentRequest, sanitizedOverrides, nextRequest });

            const configKey = Constants.buildConfigKey(nextRequest);

            let combined: Combined | null = Constants.getCurrentConfig(configKey);
            if (!combined) {
                combined = await assembleConfig(nextRequest);

                if (!combined && baseTrackId && baseTrackId === getPlatformDefaults().trackId) {
                    
                    const fallback = buildEditModeFallback({ trackId: baseTrackId });
                    combined = fallback.combined;
                }

                if (!combined) {
                    console.warn('[DataManager] applyConfigOverrides: unable to resolve configuration for request', nextRequest);
                    safeUpdateSession({ status: 'pending' }, { source: 'data-manager' });
                    return null;
                }
            }
            combined = (await this._attachTrackUserSettings(combined, nextRequest.trackId ?? null))!;
            Constants.setCurrentConfig(configKey, combined);

            this.currentConfigKey = configKey;
            // The active request records what was ASKED FOR, not what came back. Every later
            // override inherits its pins from here, and `combined.*.version` is the version that
            // was SERVED — for an unpinned request simply the live release's number. Storing that
            // re-pinned a live voice the moment it loaded, so the next override that did not name
            // a version inherited a pin nobody had asked for and the voice stopped following live.
            this.activeConfigRequest = {
                trackId: combined.track?.trackId || nextRequest.trackId,
                trackVersion: nextRequest.trackVersion ?? null,
                orbiterId: combined.orbiter?.orbiterId || nextRequest.orbiterId || null,
                orbiterVersion: nextRequest.orbiterVersion ?? null,
                entangledWorldId: combined.entangledWorld?.worldId || nextRequest.entangledWorldId || null,
                entangledWorldVersion: nextRequest.entangledWorldVersion ?? null,
                version: nextRequest.version ?? null,
            };
            this._pruneMemoryCaches(this.activeConfigRequest);
            await this._publishOfflineAssetBindings(combined);

            this._loadProgress.setStep('trackLoaded', true);
            this._loadProgress.setStep('orbiterLoaded', !!combined.orbiter);
            this._loadProgress.setStep('modelLoaded', !!combined.entangledWorld);

            // The RESOLVED session still reports the versions actually served — that is what a
            // resolved descriptor means, and what the host reads to show which version is on
            // screen. Only the inherited request above is kept as-asked.
            safeResolveSession(
                {
                    trackId: this.activeConfigRequest.trackId,
                    trackVersion: combined.track?.version ?? this.activeConfigRequest.trackVersion ?? null,
                    orbiterId: this.activeConfigRequest.orbiterId,
                    orbiterVersion: combined.orbiter?.version ?? this.activeConfigRequest.orbiterVersion ?? null,
                    entangledWorldId: this.activeConfigRequest.entangledWorldId,
                    entangledWorldVersion:
                        combined.entangledWorld?.version ?? this.activeConfigRequest.entangledWorldVersion ?? null,
                },
                { source: 'data-manager', status: 'resolved' }
            );

            this._eventBus?.dispatchEvent(new CustomEvent('dataManager:configUpdated', {
                detail: {
                    combined,
                    request: this.activeConfigRequest,
                },
            }));

            return combined;
        } catch (error) {
            safeUpdateSession(
                {
                    status: 'error',
                    errors: [{ message: (error as Error | null)?.message || 'Failed to load session', source: 'data-manager' }],
                },
                { source: 'data-manager' }
            );
            throw error;
        }
    }

    /**
     * Swaps the current track with a new one.
     * @async
     * @public
     * @param trackId - The new track ID
     * @param options - Additional options
     * @returns Combined configuration data
     */
    async swapTrack(trackId: string, options: Record<string, unknown> = {}): Promise<Combined | null> {
        return this.applyConfigOverrides({ trackId, ...options });
    }

    /**
     * Swaps the current orbiter with a new one.
     * @async
     * @public
     * @param orbiterId - The new orbiter ID
     * @param options - Additional options
     * @returns Combined configuration data
     */
    async swapOrbiter(orbiterId: string, options: Record<string, unknown> = {}): Promise<Combined | null> {
        return this.applyConfigOverrides({ orbiterId, ...options });
    }

    /**
     * Swaps the current entangled world with a new one.
     * @async
     * @public
     * @param entangledWorldId - The new world ID
     * @param options - Additional options
     * @returns Combined configuration data
     */
    async swapEntangledWorld(entangledWorldId: string, options: Record<string, unknown> = {}): Promise<Combined | null> {
        return this.applyConfigOverrides({ entangledWorldId, ...options });
    }

    // ========================================================================
    // Public API - Edit Mode
    // ========================================================================

    isEditModeEnabled() {
        return this.editModeEnabled;
    }

    setEditModeEnabled(enabled: unknown) {
        this.editModeEnabled = Boolean(enabled);
    }

    // ========================================================================
    // Public API - Direct Fetchers (for external use)
    // ========================================================================

    async fetchTrackRelease(trackId: string, options?: Parameters<typeof fetchTrackRelease>[1]) {
        return fetchTrackRelease(trackId, options);
    }

    async fetchOrbiterRelease(orbiterId: string, options?: Parameters<typeof fetchOrbiterRelease>[1]) {
        return fetchOrbiterRelease(orbiterId, options);
    }

    async fetchEntangledWorldRelease(worldId: string, options?: Parameters<typeof fetchEntangledWorldRelease>[1]) {
        return fetchEntangledWorldRelease(worldId, options);
    }
}

// ============================================================================
// Named Exports for Direct Module Access
// ============================================================================

export {
    // Loaders
    fetchTrackRelease,
    fetchOrbiterRelease,
    fetchEntangledWorldRelease,
    
    // Normalizers
    normalizeTrackRelease,
    normalizeOrbiterRelease,
    normalizeWorldRelease,
    
    // Assembler
    assembleConfig,
    resetOrbiterFallbackNotification,
    
    // Hydration
    loadFromHydratedSession,
    
    // Session Bridge
    safeResolveSession,
    safeUpdateSession,
};
