/**
 * @file tests/api/dataManager/helpers/InMemoryReleaseCache.ts
 * @description Dependency-free, in-memory replica of the release/config cache surface
 * that the DataManager pipeline calls on the `Constants` singleton (src/config/Constants.ts).
 *
 * Tests-first: this double exists so the cache surface can be exercised — and the
 * future seam justified — without importing the global `Constants` singleton (which touches
 * `navigator`/`import.meta.env` at module-load time). It must be OBSERVATIONALLY EQUIVALENT to
 * the real singleton for the methods the pipeline uses; the parity contract in
 * `../releaseCache.contract.test.ts` enforces that equivalence against the live `Constants`.
 *
 * Implementation mirrors src/config/Constants.ts EXACTLY (each method below names the one it mirrors). It uses
 * plain Maps + scalars only — zero import.meta.env, window, document, navigator, or console.
 */

// Utility helpers — mirror buildCacheKey / extractIdFromCacheKey in src/config/Constants.ts ---------------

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

export class InMemoryReleaseCache {
    _configSnapshots: Map<string, unknown>;
    _worldReleases: Map<string, unknown>;
    _orbiterReleases: Map<string, unknown>;
    _trackReleases: Map<string, unknown>;
    CONFIG_CACHE_PREFIX: string;
    WORLD_CACHE_PREFIX: string;
    ORBITER_CACHE_PREFIX: string;
    TRACK_CACHE_PREFIX: string;
    constructor() {
        // Cache prefixes — mirror Constants.ts.
        this.TRACK_CACHE_PREFIX = 'trackRelease:';
        this.ORBITER_CACHE_PREFIX = 'orbiterRelease:';
        this.WORLD_CACHE_PREFIX = 'worldRelease:';
        this.CONFIG_CACHE_PREFIX = 'configSnapshot:';

        // In-memory mirrors — the keyed snapshot cache is the SOLE store (no single-current
        // TRACK_ID/TRACK_DATA/CURRENT_CONFIG_KEY pointers).
        this._trackReleases = new Map();
        this._orbiterReleases = new Map();
        this._worldReleases = new Map();
        this._configSnapshots = new Map();
    }

    // setTrackData — Constants.ts.
    setTrackData(trackId: string, trackData: { orbiter?: { orbiterId?: string | null } | null; entangledWorld?: { worldId?: string | null } | null } | null) {
        if (!trackId || typeof trackId !== 'string') {
            throw new Error('Invalid trackId. Must be a string.');
        }
        const configKey = this.buildConfigKey({
            trackId,
            orbiterId: trackData?.orbiter?.orbiterId || null,
            entangledWorldId: trackData?.entangledWorld?.worldId || null,
        });
        this.setCurrentConfig(configKey, trackData);
    }

    // setCurrentConfig — Constants.ts (keyed Map is the sole store; delete-then-set = LRU touch).
    setCurrentConfig(configKey: string, configData: unknown) {
        if (!configKey || typeof configKey !== 'string') {
            throw new Error('Invalid configKey. Must be a string.');
        }
        this._configSnapshots.delete(configKey);
        this._configSnapshots.set(configKey, configData);
    }

    // getCurrentConfig — Constants.ts (snapshot-or-null; no single-current fallback).
    getCurrentConfig(configKey: string) {
        if (!configKey || typeof configKey !== 'string') {
            throw new Error('Invalid configKey. Must be a string.');
        }
        return this._configSnapshots.has(configKey)
            ? this._configSnapshots.get(configKey)
            : null;
    }

    // getConfigByTrackId — Constants.ts (prefix scan over the keyed snapshot cache).
    getConfigByTrackId(trackId: string) {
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
    }

    // buildConfigKey — Constants.ts (throws on missing trackId; joins with '|').
    buildConfigKey({ trackId, orbiterId = null, entangledWorldId = null, version = null }: {
        trackId?: string | null;
        orbiterId?: string | null;
        entangledWorldId?: string | null;
        version?: string | number | null;
    }) {
        if (!trackId && !orbiterId) {
            throw new Error('trackId or orbiterId is required to build a config key.');
        }
        const parts = [trackId || '', orbiterId || 'default', entangledWorldId || 'default'];
        if (version) {
            parts.push(String(version));
        }
        return parts.join('|');
    }

    // setTrackRelease — Constants.ts (RETURNS the stored release; load-bearing).
    setTrackRelease<T>(trackId: string, release: T, { version = null }: { version?: string | number | null } = {}): T {
        const key = buildCacheKey(this.TRACK_CACHE_PREFIX, trackId, version);
        this._trackReleases.set(key, release);
        return release;
    }

    // getTrackRelease — Constants.ts.
    getTrackRelease(trackId: string, { version = null }: { version?: string | number | null } = {}): unknown {
        const key = buildCacheKey(this.TRACK_CACHE_PREFIX, trackId, version);
        if (this._trackReleases.has(key)) {
            return this._trackReleases.get(key);
        }
        return null;
    }

    // setOrbiterRelease — Constants.ts (RETURNS the stored release).
    setOrbiterRelease<T>(orbiterId: string, release: T, { version = null }: { version?: string | number | null } = {}): T {
        const key = buildCacheKey(this.ORBITER_CACHE_PREFIX, orbiterId, version);
        this._orbiterReleases.set(key, release);
        return release;
    }

    // getOrbiterRelease — Constants.ts.
    getOrbiterRelease(orbiterId: string, { version = null }: { version?: string | number | null } = {}): unknown {
        const key = buildCacheKey(this.ORBITER_CACHE_PREFIX, orbiterId, version);
        if (this._orbiterReleases.has(key)) {
            return this._orbiterReleases.get(key);
        }
        return null;
    }

    // setWorldRelease — Constants.ts (RETURNS the stored release).
    setWorldRelease<T>(worldId: string, release: T, { version = null }: { version?: string | number | null } = {}): T {
        const key = buildCacheKey(this.WORLD_CACHE_PREFIX, worldId, version);
        this._worldReleases.set(key, release);
        return release;
    }

    // getWorldRelease — Constants.ts.
    getWorldRelease(worldId: string, { version = null }: { version?: string | number | null } = {}): unknown {
        const key = buildCacheKey(this.WORLD_CACHE_PREFIX, worldId, version);
        if (this._worldReleases.has(key)) {
            return this._worldReleases.get(key);
        }
        return null;
    }

    // getTrackData — Constants.ts. NOTE: the real singleton console.warn()s on a
    // miss; this double intentionally omits the warn (no console), but the RETURN value is identical.
    getTrackData(trackId: string) {
        if (!trackId || typeof trackId !== 'string') {
            throw new Error('Invalid trackId. Must be a string.');
        }
        const defaultKey = this.buildConfigKey({ trackId });
        if (this._configSnapshots.has(defaultKey)) {
            return this._configSnapshots.get(defaultKey);
        }
        return this.getConfigByTrackId(trackId);
    }

    // clearTrackData — Constants.ts (drop every snapshot for the trackId, any orbiter/world variant).
    clearTrackData(trackId: string) {
        if (!trackId || typeof trackId !== 'string') {
            throw new Error('Invalid trackId. Must be a string.');
        }
        const prefix = `${trackId}|`;
        for (const key of [...this._configSnapshots.keys()]) {
            if (key === trackId || key.startsWith(prefix)) {
                this._configSnapshots.delete(key);
            }
        }
    }

    // clearStaleReleaseCaches — Constants.ts (prunes only non-retained ids; a
    // retain set that is empty leaves that entity untouched).
    clearStaleReleaseCaches({ trackIds = null, orbiterIds = null, worldIds = null }: {
        trackIds?: Iterable<string> | null;
        orbiterIds?: Iterable<string> | null;
        worldIds?: Iterable<string> | null;
    } = {}) {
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
    }

    // trimConfigSnapshots — Constants.ts (insertion-ordered: evict oldest first).
    trimConfigSnapshots(maxEntries = 24) {
        const limit = Number.isFinite(maxEntries) && maxEntries > 0 ? Math.floor(maxEntries) : 24;
        if (this._configSnapshots.size <= limit) {
            return;
        }

        const keys = Array.from(this._configSnapshots.keys());
        for (const key of keys) {
            if (this._configSnapshots.size <= limit) break;
            this._configSnapshots.delete(key);
        }
    }

    // clearAllCaches — Constants.ts (clears every keyed cache; no single-current pointers).
    clearAllCaches() {
        this._trackReleases.clear();
        this._orbiterReleases.clear();
        this._worldReleases.clear();
        this._configSnapshots.clear();
    }
}

/**
 * Factory mirror of `new InMemoryReleaseCache()`.
 */
export function createInMemoryReleaseCache(): InMemoryReleaseCache {
    return new InMemoryReleaseCache();
}
