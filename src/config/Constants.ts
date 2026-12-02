/**
 * @file src/config/Constants.ts
 * @description Shared constants, feature flags, and helper setters used across the Orbiters runtime.
 */
import { sessionShape } from '../session/sessionShape';
import { tabBag } from './deviceStorage';

/** An assembled session the cache holds, keyed by its config key. Read loosely: its shape is the assembler's. */
export interface ConfigSnapshot {
    orbiter?: { orbiterId?: string | null } | null;
    entangledWorld?: { worldId?: string | null } | null;
    [key: string]: unknown;
}

/** The boot steps the loading screen follows. */
export interface LoadingState {
    trackLoaded: boolean;
    orbiterLoaded: boolean;
    modelLoaded: boolean;
    uiReady: boolean;
}

/** Where a release is cached: by id, and by version when one was named. */
interface ReleaseCacheOptions {
    version?: string | number | null;
}

/** The globals a host page may name the root site through, and the loading screen's hook. */
interface ConstantsWindowGlobals {
    VITE_ROOT_BASE?: unknown;
    ROOT_BASE?: unknown;
    __ROOT_BASE__?: unknown;
    updateLoadingScreen?: unknown;
}

// Utility helpers -----------------------------------------------------------

function buildCacheKey(prefix: string, id: string, version?: string | number | null): string {
    if (!id || typeof id !== 'string') {
        throw new Error('Invalid cache key id. Must be a string.');
    }
    return version ? `${prefix}${id}@${version}` : `${prefix}${id}`;
}

function extractIdFromCacheKey(prefix: string, key: unknown): string | null {
    if (typeof key !== 'string' || !key.startsWith(prefix)) {
        return null;
    }
    const payload = key.slice(prefix.length);
    const versionMarker = payload.indexOf('@');
    return versionMarker >= 0 ? payload.slice(0, versionMarker) : payload;
}

/**
 * @file constants.js
 * @description Defines and manages application-wide constants and utility functions.
 * Handles caching mechanisms and prioritization for various controller types.
 * @version 2.0.0
 * @date 2024-12-18
 */

/**
 * Checks if the current environment supports sensors.
 * @returns {boolean} - True if DeviceMotion or DeviceOrientation APIs are available.
 */
export const SENSORS_SUPPORTED = (): boolean => {
    return typeof DeviceMotionEvent !== 'undefined' || typeof DeviceOrientationEvent !== 'undefined';
};

/**
 * Detects if the current device is a mobile device.
 * @returns {boolean} - True if the device is mobile, false otherwise.
 */
export const isMobileDevice = (): boolean => {
    return typeof navigator !== 'undefined' &&
        /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
};

/**
 * Determines if internal sensors are usable based on device type and sensor support.
 * @constant
 * @type {boolean}
 */
export const INTERNAL_SENSORS_USABLE = SENSORS_SUPPORTED() && isMobileDevice();

/**
 * Whether this device can be driven by an external sensor — a phone paired over the Connect relay.
 * That's a property of the DEVICE (a desktop has no motion sensors of its own, so it hosts a phone's),
 * not of the current connection: it is equally true before pairing, while paired, and after the phone
 * drops. It was previously a mutable flag that also tried to mean "a sensor is active right now", and
 * leaving the sensors panel without a live axis set it to false — which permanently disabled the
 * pairing path for EVERY orbiter on the page, since one module-level flag is shared by all of them.
 * Capability is a constant; liveness belongs to the controller/connection that owns it.
 * @constant
 * @type {boolean}
 */
export const EXTERNAL_SENSORS_USABLE = !isMobileDevice();

/**
 * Indicates whether the browser supports the Web MIDI API.
 * @constant
 * @type {boolean}
 */
export const MIDI_SUPPORTED = typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;

// Throttle values optimized for sensor and MIDI feedback
// LOW = best quality (faster updates), HIGH = power saving (slower updates)
export const THROTTLE_LOW_MS = 33;  // 30 FPS - Best quality
export const THROTTLE_MID_MS = 50;  // 20 FPS - Balanced
export const THROTTLE_HIGH_MS = 66; // 15 FPS - Power saving

export let PERFORMANCE_THROTTLE_MS: number = THROTTLE_MID_MS;
export let MIDI_FEEDBACK_THROTTLE_MS: number = THROTTLE_MID_MS;
export let SENSOR_FEEDBACK_THROTTLE_MS: number = THROTTLE_MID_MS;

/**
 * Updates every shared feedback throttle (MIDI, sensors, etc.) so they stay in
 * lockstep with the active performance preset.
 * @returns The sanitized throttle value that was stored.
 */
export function setPerformanceThrottleMs(nextThrottleMs: number): number {
    const sanitized = Number.isFinite(nextThrottleMs) && nextThrottleMs >= 0 ? nextThrottleMs : THROTTLE_MID_MS;
    if (
        PERFORMANCE_THROTTLE_MS === sanitized &&
        MIDI_FEEDBACK_THROTTLE_MS === sanitized &&
        SENSOR_FEEDBACK_THROTTLE_MS === sanitized
    ) {
        return sanitized;
    }
    PERFORMANCE_THROTTLE_MS = sanitized;
    MIDI_FEEDBACK_THROTTLE_MS = sanitized;
    SENSOR_FEEDBACK_THROTTLE_MS = sanitized;
    return sanitized;
}

/** What `Constants` holds; exported below with the two constraints it also carries. */
const constantsStore = {
    /**
     * Cache prefixes for release data stored within in-memory maps.
     */
    TRACK_CACHE_PREFIX: 'trackRelease:',
    ORBITER_CACHE_PREFIX: 'orbiterRelease:',
    WORLD_CACHE_PREFIX: 'worldRelease:',
    CONFIG_CACHE_PREFIX: 'configSnapshot:',

    ROOT_BASE: ((): string => {
        const sanitize = (value: unknown): string => (typeof value === 'string' ? value.replace(/\/+$/, '') : '');
        let envBase: unknown;
        try {
            envBase = import.meta.env?.VITE_ROOT_BASE;
        } catch {
            envBase = undefined;
        }

        const globals = typeof window !== 'undefined' ? (window as Window & ConstantsWindowGlobals) : undefined;
        const candidates: unknown[] = [
            envBase,
            globals ? globals.VITE_ROOT_BASE : undefined,
            globals ? globals.ROOT_BASE : undefined,
            globals ? globals.__ROOT_BASE__ : undefined,
            globals ? globals.location?.origin : undefined,
        ];

        const match = candidates.find((value) => typeof value === 'string' && value.trim().length > 0);
        return sanitize(match || '');
    })(),

    /**
     * In-memory mirrors for quick access to release data.
     */
    _trackReleases: new Map<string, unknown>(),
    _orbiterReleases: new Map<string, unknown>(),
    _worldReleases: new Map<string, unknown>(),
    _configSnapshots: new Map<string, ConfigSnapshot>(),



        /** 
     * Centralized loading state for tracking application initialization.
     */
        LOADING_STATE: {
            trackLoaded: false,
            orbiterLoaded: false,
            modelLoaded: false,
            uiReady: false,
        } as LoadingState,
    
        /**
         * Updates the loading state and calls updateLoadingScreen().
         * Ensures that only valid keys are updated.
         * @param {string} key - The loading step (e.g., "trackLoaded").
         * @param {boolean} value - True if the step is completed.
         */
        setLoadingState(key: string, value: boolean): void {
            if (this.LOADING_STATE.hasOwnProperty(key)) {
                this.LOADING_STATE[key as keyof LoadingState] = value;
                if (typeof document !== 'undefined' && document.body) {
                    document.body.setAttribute(
                        'data-ui-ready',
                        this.LOADING_STATE.uiReady ? 'true' : 'false',
                    );
                }
                const host = typeof window !== 'undefined' ? (window as Window & ConstantsWindowGlobals) : undefined;
                if (host && typeof host.updateLoadingScreen === 'function') {
                    host.updateLoadingScreen(); // Automatically update the loading screen
                }
            } else {
                console.warn(`[Constants] Attempted to set unknown loading state: ${key}`);
            }
        },
    
        /**
         * Retrieves the current loading state.
         * @returns {object} The current state of all loading steps.
         */
        getLoadingState(): LoadingState {
            return this.LOADING_STATE;
        },

        
    /**
     * Sets and caches track data for the specified trackId.
     * @param {string} trackId - The unique identifier for the track.
     * @param {object} trackData - The data object containing track information.
     * @throws Will throw an error if `trackId` is not a valid string.
     */
    setTrackData(trackId: string, trackData: ConfigSnapshot): void {
        if (!trackId || typeof trackId !== 'string') {
            throw new Error('Invalid trackId. Must be a string.');
        }
        const configKey = this.buildConfigKey({
            trackId,
            orbiterId: trackData?.orbiter?.orbiterId || null,
            entangledWorldId: trackData?.entangledWorld?.worldId || null,
        });
        this.setCurrentConfig(configKey, trackData);
    },

    setCurrentConfig(configKey: string, configData: ConfigSnapshot): void {
        if (!configKey || typeof configKey !== 'string') {
            throw new Error('Invalid configKey. Must be a string.');
        }
        // The keyed snapshot Map is the SOLE store — no single-current TRACK_DATA pointer.
        // Two voices showing the same track share this snapshot; identity lives per-voice on each
        // voice's DataManager (currentConfigKey / activeConfigRequest.trackId).
        // Delete-then-set so re-setting an existing key moves it to the END of insertion order — this
        // makes it the most-recently-used, which trimConfigSnapshots (oldest-first eviction) keeps.
        this._configSnapshots.delete(configKey);
        this._configSnapshots.set(configKey, configData);
    },

    getCurrentConfig(configKey: string): ConfigSnapshot | null {
        if (!configKey || typeof configKey !== 'string') {
            throw new Error('Invalid configKey. Must be a string.');
        }
        return this._configSnapshots.has(configKey)
            ? this._configSnapshots.get(configKey)!
            : null;
    },

    /**
     * Resolve the cached combined config for a trackId, regardless of which orbiter/world it is keyed
     * under (configKeys are `trackId|orbiterId|worldId|…`). Replaces the old single-current TRACK_DATA
     * fallback that `getTrackData` relied on when the orbiter/world were non-default. Returns the first
     * matching snapshot (single-orbiter has exactly one).
     * @param {string} trackId
     * @returns {object|null}
     */
    getConfigByTrackId(trackId: string): ConfigSnapshot | null {
        if (!trackId || typeof trackId !== 'string') {
            return null;
        }
        const prefix = `${trackId}|`;
        for (const [key, value] of this._configSnapshots) {
            if (key === trackId || key.startsWith(prefix)) {
                return value;
            }
        }
        return null;
    },

    /**
     * EVERY cached config holding this track, not just the first one found.
     *
     * The same track can be held under several configKeys at once — two collection stages showing it
     * with different orbiters, or the same track at two versions. Anything that is true of the TRACK
     * AND THE PERSON rather than of one voice's arrangement is equally true of all of them, so a
     * caller patching that kind of value has to reach all of them: patching only the first leaves
     * the others holding a value that was just superseded, and `getConfigByTrackId` returns
     * whichever the snapshot map happened to insert first, which is not the voice that asked.
     * @param {string} trackId
     * @returns {object[]} possibly empty, never null
     */
    getConfigsByTrackId(trackId: string): ConfigSnapshot[] {
        if (!trackId || typeof trackId !== 'string') {
            return [];
        }
        const prefix = `${trackId}|`;
        const found: ConfigSnapshot[] = [];
        for (const [key, value] of this._configSnapshots) {
            if (key === trackId || key.startsWith(prefix)) {
                found.push(value);
            }
        }
        return found;
    },

    buildConfigKey({ trackId, orbiterId = null, entangledWorldId = null, version = null }: {
        trackId?: string | null;
        orbiterId?: string | null;
        entangledWorldId?: string | null;
        version?: string | number | null;
    }): string {
        // An Orbiter opened on its own has no track: its key starts with an empty track part.
        if (!sessionShape({ trackId, orbiterId })) {
            throw new Error('trackId or orbiterId is required to build a config key.');
        }
        const parts = [trackId || '', orbiterId || 'default', entangledWorldId || 'default'];
        if (version) {
            parts.push(String(version));
        }
        return parts.join('|');
    },

    setTrackRelease<T>(trackId: string, release: T, { version = null }: ReleaseCacheOptions = {}): T {
        const key = buildCacheKey(this.TRACK_CACHE_PREFIX, trackId, version);
        this._trackReleases.set(key, release);
        return release;
    },

    getTrackRelease(trackId: string, { version = null }: ReleaseCacheOptions = {}): unknown {
        const key = buildCacheKey(this.TRACK_CACHE_PREFIX, trackId, version);
        if (this._trackReleases.has(key)) {
            return this._trackReleases.get(key);
        }
        return null;
    },

    setOrbiterRelease<T>(orbiterId: string, release: T, { version = null }: ReleaseCacheOptions = {}): T {
        const key = buildCacheKey(this.ORBITER_CACHE_PREFIX, orbiterId, version);
        this._orbiterReleases.set(key, release);
        return release;
    },

    getOrbiterRelease(orbiterId: string, { version = null }: ReleaseCacheOptions = {}): unknown {
        const key = buildCacheKey(this.ORBITER_CACHE_PREFIX, orbiterId, version);
        if (this._orbiterReleases.has(key)) {
            return this._orbiterReleases.get(key);
        }
        return null;
    },

    setWorldRelease<T>(worldId: string, release: T, { version = null }: ReleaseCacheOptions = {}): T {
        const key = buildCacheKey(this.WORLD_CACHE_PREFIX, worldId, version);
        this._worldReleases.set(key, release);
        return release;
    },

    getWorldRelease(worldId: string, { version = null }: ReleaseCacheOptions = {}): unknown {
        const key = buildCacheKey(this.WORLD_CACHE_PREFIX, worldId, version);
        if (this._worldReleases.has(key)) {
            return this._worldReleases.get(key);
        }
        return null;
    },

    /**
     * Retrieves cached track data for the specified trackId.
     * @param {string} trackId - The unique identifier for the track.
     * @returns {object|null} - Returns the cached track data or null if not found.
     * @throws Will throw an error if `trackId` is not a valid string.
     */
    getTrackData(trackId: string): ConfigSnapshot | null {
        if (!trackId || typeof trackId !== 'string') {
            throw new Error('Invalid trackId. Must be a string.');
        }
        // Resolve from the keyed snapshot cache by trackId (any orbiter/world variant). The exact
        // `trackId|default|default` key is checked first as a fast path.
        const defaultKey = this.buildConfigKey({ trackId });
        if (this._configSnapshots.has(defaultKey)) {
            return this._configSnapshots.get(defaultKey)!;
        }
        const byTrack = this.getConfigByTrackId(trackId);
        if (byTrack) {
            return byTrack;
        }
        console.warn(`[CACHE] No track data found for trackId: ${trackId}`);
        return null;
    },

    /**
     * Clears cached data for the specified trackId.
     * @param {string} trackId - The unique identifier for the track.
     * @throws Will throw an error if `trackId` is not a valid string.
     */
    clearTrackData(trackId: string): void {
        if (!trackId || typeof trackId !== 'string') {
            throw new Error('Invalid trackId. Must be a string.');
        }
        // Drop every cached snapshot for this trackId (any orbiter/world variant).
        const prefix = `${trackId}|`;
        for (const key of [...this._configSnapshots.keys()]) {
            if (key === trackId || key.startsWith(prefix)) {
                this._configSnapshots.delete(key);
            }
        }
    },

    clearStaleReleaseCaches({ trackIds = null, orbiterIds = null, worldIds = null }: {
        trackIds?: Iterable<string> | null;
        orbiterIds?: Iterable<string> | null;
        worldIds?: Iterable<string> | null;
    } = {}): void {
        const retainTracks = trackIds instanceof Set ? trackIds : new Set(trackIds || []);
        const retainOrbiters = orbiterIds instanceof Set ? orbiterIds : new Set(orbiterIds || []);
        const retainWorlds = worldIds instanceof Set ? worldIds : new Set(worldIds || []);

        if (retainTracks.size) {
            for (const key of this._trackReleases.keys()) {
                const id = extractIdFromCacheKey(this.TRACK_CACHE_PREFIX, key);
                if (id && !retainTracks.has(id)) {
                    this._trackReleases.delete(key);
                }
            }
        }

        if (retainOrbiters.size) {
            for (const key of this._orbiterReleases.keys()) {
                const id = extractIdFromCacheKey(this.ORBITER_CACHE_PREFIX, key);
                if (id && !retainOrbiters.has(id)) {
                    this._orbiterReleases.delete(key);
                }
            }
        }

        if (retainWorlds.size) {
            for (const key of this._worldReleases.keys()) {
                const id = extractIdFromCacheKey(this.WORLD_CACHE_PREFIX, key);
                if (id && !retainWorlds.has(id)) {
                    this._worldReleases.delete(key);
                }
            }
        }
    },

    /**
     * Forget every assembled session for a track. Used when the track's RELEASE changed underneath
     * it (a local entry whose peaks or gain just landed) so the next boot assembles from the new one.
     * @param {string} trackId
     */
    dropConfigsForTrack(trackId: string): void {
        if (!trackId || typeof trackId !== 'string') return;
        const prefix = `${trackId}|`;
        for (const key of Array.from(this._configSnapshots.keys())) {
            if (key === trackId || key.startsWith(prefix)) this._configSnapshots.delete(key);
        }
    },

    trimConfigSnapshots(maxEntries: number = 24): void {
        const limit = Number.isFinite(maxEntries) && maxEntries > 0 ? Math.floor(maxEntries) : 24;
        if (this._configSnapshots.size <= limit) {
            return;
        }

        // Insertion-ordered eviction, oldest-first. setCurrentConfig re-inserts on every write, so the
        // most-recently-USED snapshots sit at the end and survive (LRU).
        const keys = Array.from(this._configSnapshots.keys());
        for (const key of keys) {
            if (this._configSnapshots.size <= limit) break;
            this._configSnapshots.delete(key);
        }
    },

    clearAllCaches(): void {
        this._trackReleases.clear();
        this._orbiterReleases.clear();
        this._worldReleases.clear();
        this._configSnapshots.clear();
    },
};

/** The axis and gain-stage constraints, also reachable on `Constants` (set just below their declarations). */
interface SharedConstraints {
    AXIS_ROTATION_CONSTRAINTS: typeof AXIS_ROTATION_CONSTRAINTS;
    GAIN_STAGE_CONSTRAINTS: typeof GAIN_STAGE_CONSTRAINTS;
}

/**
 * @namespace Constants
 * @description A collection of application-wide constants and utility functions for track data caching.
 */
export const Constants = constantsStore as typeof constantsStore & SharedConstraints;


/**
 * @constant
 * @memberof CoreModule
 * @description Defines priority levels for various controller types.
 */
export const PRIORITY_MAP: Record<string, number> = {
    "MIDI": 1,
    "webaudio-knob": 2,
    "webaudio-slider": 3,
    "webaudio-switch": 4,
    "webaudio-numeric-keyboard": 5,
    "webaudio-param": 6,
    "webaudio-keyboard": 7,

    // NEW: Visual controllers inserted in priority
    "visual-x": 7.5,
    "visual-y": 8.5,
    "visual-z": 9.5,

    // Existing sensors
    "sensor-x": 8,
    "sensor-y": 9,
    "sensor-z": 10,
    "sensor-distance": 10.5,   // The 4th sensor axis, sits just below x/y/z, above the LFO

    // The LFO bank writing an axis (background modulations): one per axis (x/y/z), below sensors.
    "lfo-x": 11,
    "lfo-y": 12,
    "lfo-z": 13,

    // A Star axis driving a World or Moon axis: a modulation like the LFO, so a hand (or the LFO)
    // in the same instant keeps it; otherwise the last write wins.
    "star-axis": 14,

    // The piano roll's automation playing an axis or a toggle back: a modulation, below the hand.
    "clip-automation": 15,

    // A snapshot recalled. A jump is a deliberate act: it lands over a hand's or MIDI's write of the
    // same instant, but never over a load's reset or a room's remote write (both 0), which must land
    // here as they land everywhere else. A glide travels below everything: any other source's write
    // of the same instant takes the value.
    "snapshot": 0.5,
    "snapshot-glide": Infinity,

    // 3D camera (orbit drag). Replaces the dead, never-read "orbit": 14 entry.
    // Direct user manipulation wins over modulation, so it sits at the top of the band;
    // an explicit recenter/reset wins over everything (priority 0).
    "camera": 1,
    "camera-reset": 0,
};
/**
 * @constant
 * @description Tracks the current playback state of the orbiter.
 */
export let PLAYBACK_STATE: string = "stopped"; // Can be "playing", "paused", "stopped"

/**
 * Updates the `PLAYBACK_STATE` global variable.
 * @param state - The new playback state ("playing", "paused", "stopped").
 */
export function setPlaybackState(state: string): void {
    if (["playing", "paused", "stopped"].includes(state)) {
        PLAYBACK_STATE = state;
        //console.log(`[Constants] Playback state updated: ${PLAYBACK_STATE}`);
    } else {
        console.warn(`[Constants] Invalid playback state: ${state}`);
    }
}

/**
 * Retrieves the current playback state.
 * @returns The current playback state.
 */
export function getPlaybackState(): string {
    return PLAYBACK_STATE;
}

/**
 * @constant
 * @memberof CoreModule
 * @type {number}
 * @description Fallback priority value for undefined controller types.
 */
export const DEFAULT_PRIORITY = 100;

/**
 * Retrieves the priority for a given controller type.
 * Defaults to `DEFAULT_PRIORITY` if the type is not defined in `PRIORITY_MAP`.
 * @param controllerType - The type of the controller (e.g., 'webaudio-knob').
 * @returns The priority value associated with the controller type.
 */
export function getPriority(controllerType: string): number {
    // `??` not `||`: a priority of 0 is the HIGHEST (e.g. camera-reset) and must be respected,
    // not coerced to DEFAULT_PRIORITY as a falsy value.
    return PRIORITY_MAP[controllerType] ?? DEFAULT_PRIORITY;
}

/**
 * Generates and retrieves a persistent `uniqueId` for the desktop client.
 * Kept for this tab (in memory where storage is blocked).
 * @returns The persistent `uniqueId`.
 */
export function getUniqueId(): string {
    const UNIQUE_ID_KEY = 'uniqueId';
    let uniqueId = tabBag.getItem(UNIQUE_ID_KEY);
    if (!uniqueId) {
        uniqueId = 'unique-' + Math.random().toString(36).substr(2, 16);
        tabBag.setItem(UNIQUE_ID_KEY, uniqueId);
    }
    return uniqueId;
}

/**
 * @constant
 * @type {string}
 * @description Persistent unique identifier for the desktop client.
 */
export const UNIQUE_ID = getUniqueId();

/**
 * @constant
 * @description Shared constraints for orbiter axis parameters (degrees).
 */
export const AXIS_ROTATION_CONSTRAINTS = Object.freeze({
    min: -180,
    max: 180,
    equilibrium: 0,
    step: 0.01
});

Constants.AXIS_ROTATION_CONSTRAINTS = AXIS_ROTATION_CONSTRAINTS;

/**
 * The dB axis shared by BOTH user gain stages (input trim, output fader) and by the level meter
 * drawn on the same rail. One declaration because the fader handle and the metering are painted on
 * one track: separate numbers would put them on different scales, and would silently change what a
 * learned MIDI CC maps to.
 *
 * `min` is a true MUTE, not -60 dB of residual signal — the engine snaps the gain to 0 there.
 */
export const GAIN_STAGE_CONSTRAINTS = Object.freeze({
    min: -60,
    max: 6,
    equilibrium: 0,
    step: 0.1
});

Constants.GAIN_STAGE_CONSTRAINTS = GAIN_STAGE_CONSTRAINTS;

