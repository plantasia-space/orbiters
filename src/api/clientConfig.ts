/**
 * @file src/api/clientConfig.ts
 * @description What mycelium's public `GET /system/config/client` tells this app: the media gate's
 * origin and the platform's default entities. Read once at boot (both the fullscreen app and a host
 * that bundles the engine await `loadClientConfig`), never from build env — a host such as the
 * root site builds this source without Vite's env, and a default baked into a build goes stale the
 * moment an admin changes it in the dashboard (Content → Default Entities).
 *
 * Never throws. No answer (offline, a slow API) leaves the gate off and every default null, which
 * every caller handles: the person's own defaults, a stored offline pair, then the built-in
 * placeholders answer instead.
 */

import { resolveApiBase } from './httpClient';

/** The platform's default entities. Each is also the stand-in for one of its kind that is gone. */
export interface PlatformDefaults {
  trackId: string | null;
  orbiterId: string | null;
  worldId: string | null;
  collectionId: string | null;
}

const NO_DEFAULTS: PlatformDefaults = Object.freeze({ trackId: null, orbiterId: null, worldId: null, collectionId: null });

let mediaBase: string | null = null;
let defaults: PlatformDefaults = NO_DEFAULTS;
let answered = false;
/** The staged features released to everyone (`true` each); one that is missing is still in beta. */
let releasedFeatures: Record<string, unknown> = {};
let loading: Promise<void> | null = null;

function normaliseBase(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/\/+$/, '');
  // An origin, or an origin with a path (`<api>/v1/media`, mycelium's own gate).
  return /^https:\/\/[^/?#\s]+(\/[^?#\s]*)?$/i.test(trimmed) ? trimmed : null;
}

const id = (value: unknown): string | null => (typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value.trim()) ? value.trim() : null);

function normaliseDefaults(value: unknown): PlatformDefaults {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return { trackId: id(raw.trackId), orbiterId: id(raw.orbiterId), worldId: id(raw.worldId), collectionId: id(raw.collectionId) };
}

/** Ask mycelium once. Safe to call many times; every call shares the one answer. */
export function loadClientConfig(): Promise<void> {
  if (loading) return loading;
  const apiBase = resolveApiBase();
  if (!apiBase || typeof fetch !== 'function') return Promise.resolve();
  loading = fetch(`${apiBase.replace(/\/+$/, '')}/system/config/client`, {
    credentials: 'omit',
    // Boot waits on this answer: a slow API must not hold the app up (no answer = gate off, no
    // defaults). Older browsers lack AbortSignal.timeout: no cap there rather than a boot that throws.
    ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? { signal: AbortSignal.timeout(2000) }
      : {}),
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((body) => {
      if (!body?.config) return;
      mediaBase = normaliseBase(body.config.mediaBase);
      const released = body.config.releasedFeatures;
      releasedFeatures = released && typeof released === 'object' ? released : {};
      // A host's stand-in answer (the root site's proxy when mycelium is down) carries no defaults:
      // that is "unknown", not "none set".
      if (!body.config.defaults) return;
      defaults = normaliseDefaults(body.config.defaults);
      answered = true;
    })
    .catch(() => {});
  return loading;
}

/** The gate's base, or null (gate off / not loaded yet). */
export function getMediaBase(): string | null {
  return mediaBase;
}

/**
 * Whether mycelium answered. A null default then means "none is set"; before an answer (offline,
 * a failed read) it means "unknown", and a stored offline copy may stand in.
 */
export function hasClientConfig(): boolean {
  return answered;
}

/** The platform's default entities (all null until loaded, or when unset). */
export function getPlatformDefaults(): PlatformDefaults {
  return defaults;
}

/**
 * Whether a staged feature is released to everyone. Until it is (or with no answer), only people in
 * the Beta program get it.
 */
export function isFeatureReleased(key: string): boolean {
  return releasedFeatures[key] === true;
}

/** Test-only. */
export function __setClientConfigForTests({ mediaBase: base = null, defaults: next = {}, answered: didAnswer = true }: { mediaBase?: string | null; defaults?: Partial<PlatformDefaults>; answered?: boolean } = {}) {
  mediaBase = normaliseBase(base);
  defaults = { ...NO_DEFAULTS, ...next };
  answered = didAnswer;
  loading = Promise.resolve();
}
