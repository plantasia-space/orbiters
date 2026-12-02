/**
 * @file src/session/sessionShape.ts
 * @description What a session is, from the ids it names: an audio (`track`, played with its Orbiter
 * and its World), an Orbiter on its own (`orbiter`, no audio until one is picked), or nothing that
 * opens (null; a World alone is not a session yet). The one place this is said: every reader that
 * guards on it (the session store, the resolver, the data manager, the config key, the embed's
 * bridge, the playback loader) asks here.
 */

export type SessionShape = 'track' | 'orbiter';

/** A real id: a non-empty string once trimmed (a number is read as its digits). */
const named = (value: unknown): boolean => value != null && String(value).trim().length > 0;

export function sessionShape(ids: { trackId?: unknown; orbiterId?: unknown } | null | undefined): SessionShape | null {
  if (named(ids?.trackId)) return 'track';
  if (named(ids?.orbiterId)) return 'orbiter';
  return null;
}

