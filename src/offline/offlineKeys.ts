/**
 * @file src/offline/offlineKeys.ts
 * @description The logical identity of everything a download stores, in one place.
 *
 * The audio bucket's key scheme (`audioAssetSource.ts`) was always more than a URL: it names the
 * track, the release version, the variant and the format, which is exactly what "the same bytes"
 * means when the same file is served from a signed URL one moment and a proxy the next. A download
 * needs the same property for the things around the audio — a waveform, a cover, a world texture —
 * so they are keyed the same way, in the same bucket, under one scheme.
 *
 * ## Namespaces
 *
 * Every key here begins with a namespace segment. Track assets and world textures describe a
 * PUBLISHED RELEASE. Collection covers and sky files have no trustworthy
 * publication version in the current backend contract, so their keys retain URL identity and their
 * reads remain network-first. A user's own file is not a release: it has no platform
 * id and no version, and there is no honest value to put in those segments. It gets its own
 * namespace — `local:` — rather than a fabricated track id, and the store below is written to hold
 * both because a faked id is impossible to take back once bytes are filed under it.
 *
 * Nothing here reaches for a store. These are names; who holds the bytes is somebody else's job.
 */

const CACHE_URL_PREFIX = '/__orbiters/audio-cache__';

/**
 * Namespaces in use. `LOCAL` is declared and unused on purpose — see the file comment; it is the
 * reservation, and a reservation nobody can see is not one.
 */
export const KEY_NAMESPACE = {
  TRACK_AUDIO: 'track',
  WAVEFORM: 'waveform',
  COVER: 'cover',
  TEXTURE: 'texture',
  /** A real-sky file (a host star's night sky, or Earth's). */
  SKY: 'sky',
  /** A released Orbiter's compiled module file (its notes heads), filed by what it was built from. */
  PROGRAM: 'program',
  /** A Sampler sample, by its content hash. */
  SAMPLE: 'sample',
  /** A generator model's file (its decoder), by its content hash; and the runtime that runs it, by its file name. */
  MODEL: 'model',
  /** Reserved for a user's own files. Nothing writes it yet. */
  LOCAL: 'local',
} as const;

export type KeyNamespace = (typeof KEY_NAMESPACE)[keyof typeof KEY_NAMESPACE];

/** One segment of a key as a caller hands it over: anything that prints, or nothing. */
type KeyPart = string | number | null | undefined;

function normalize(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed.length ? trimmed : null;
}

/**
 * Wrap a logical identity into the same-origin request URL the bucket is actually keyed by.
 * Cache Storage keys on requests, so a logical name has to become one; this is the same transform
 * `audioAssetSource.ts` applies, kept identical so a track pinned by a download and the same track
 * cached by playing it are ONE entry, never two.
 * @param {string|null} identityKey
 * @returns {string|null}
 */
export function toCacheRequestUrl(identityKey: KeyPart): string | null {
  const identity = normalize(identityKey);
  if (!identity) return null;
  try {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'http://localhost';
    const url = new URL(CACHE_URL_PREFIX, origin);
    url.searchParams.set('key', identity);
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * The audio key — byte-identical to `buildLogicalCacheIdentity` in `audioAssetSource.ts`, which is
 * the whole point: a download must pin the entry playback already writes, not a parallel one.
 *
 * `assetFormat` defaults to null rather than 'mp3' so it can be DERIVED from the variant. The two
 * always travel together in practice (a compressed release is mp3, a lossless one pcm), and a
 * default that quietly stated one of them would name lossless bytes as mp3 for any caller that gave
 * only the variant.
 * @param {{ trackId: string, version: string|number, variant?: 'compressed'|'lossless', assetFormat?: 'mp3'|'pcm'|null }} params
 * @returns {string|null}
 */
export function trackAudioKey({ trackId, version, variant = 'compressed', assetFormat = null }: {
  trackId: KeyPart;
  version: KeyPart;
  variant?: KeyPart;
  assetFormat?: KeyPart;
}): string | null {
  const id = normalize(trackId);
  const release = normalize(version);
  const chosenVariant = normalize(variant);
  if (!id || !release || !chosenVariant) return null;
  const format = normalize(assetFormat) || (chosenVariant === 'lossless' ? 'pcm' : 'mp3');
  return `${KEY_NAMESPACE.TRACK_AUDIO}:${id}:version:${release}:variant:${chosenVariant}:format:${format}`;
}

/** The track's waveform JSON, pinned to the same release version as its audio. */
export function waveformKey({ trackId, version }: { trackId: KeyPart; version: KeyPart }): string | null {
  const id = normalize(trackId);
  const release = normalize(version);
  if (!id || !release) return null;
  return `${KEY_NAMESPACE.WAVEFORM}:track:${id}:version:${release}`;
}

/**
 * A collection cover. Collections deliberately have no release version, so its URL is the only
 * identity available; it must remain network-first online.
 */
export function collectionCoverKey(url: KeyPart): string | null {
  const resolved = normalize(url);
  if (!resolved) return null;
  return `${KEY_NAMESPACE.COVER}:collection:${resolved}`;
}

/** Cover art for a versioned published entity. */
export function entityCoverKey({ entityType, entityId, version }: { entityType: KeyPart; entityId: KeyPart; version: KeyPart }): string | null {
  const kind = normalize(entityType)?.toLowerCase() ?? '';
  const id = normalize(entityId);
  const release = normalize(version);
  if (!['track', 'orbiter', 'world'].includes(kind) || !id || !release) return null;
  return `${KEY_NAMESPACE.COVER}:${kind}:${id}:version:${release}`;
}

/** The track's cover art, at whatever tier the release named. */
export function coverKey({ trackId, version }: { trackId: KeyPart; version: KeyPart }): string | null {
  return entityCoverKey({ entityType: 'track', entityId: trackId, version });
}

/**
 * A world texture, pinned to the world release that named it. This is deliberately not URL-only:
 * publishing a new world release may replace bytes at the same remote URL.
 */
export function textureKey({ worldId, version, url }: { worldId: KeyPart; version: KeyPart; url: KeyPart }): string | null {
  const id = normalize(worldId);
  const release = normalize(version);
  const resolved = normalize(url);
  if (!id || !release || !resolved) return null;
  return `${KEY_NAMESPACE.TEXTURE}:world:${id}:version:${release}:${resolved}`;
}

/**
 * A real-sky file, keyed by URL and always network-first online. The backend serves it by planet (or
 * Earth's) with no publication version, so the URL is its identity.
 */
export function skyKey(url: KeyPart): string | null {
  const resolved = normalize(url);
  return resolved ? `${KEY_NAMESPACE.SKY}:${resolved}` : null;
}

/**
 * A released Orbiter's compiled module file. `sources` and `key` already name the exact bytes (the
 * server files them by what they were built from and with), so the pair is the whole identity: the
 * same file named by two releases is one entry.
 */
export function programKey({ sources, key }: { sources: KeyPart; key: KeyPart }): string | null {
  const namespace = normalize(sources);
  const program = normalize(key);
  if (!namespace || !program) return null;
  return `${KEY_NAMESPACE.PROGRAM}:${namespace}:${program}`;
}

/** A Sampler sample. A sample never changes under its hash, so the hash is the identity. */
export function sampleKey(hash: KeyPart): string | null {
  const id = normalize(hash);
  return id ? `${KEY_NAMESPACE.SAMPLE}:${id}` : null;
}

/** A generator model's decoder. It never changes under its hash, so the hash is the identity. */
export function modelKey(hash: KeyPart): string | null {
  const id = normalize(hash);
  return id ? `${KEY_NAMESPACE.MODEL}:${id}` : null;
}

/** The runtime that runs the models (its build file's name carries its content hash). */
export function modelRuntimeKey(file: KeyPart): string | null {
  const id = normalize(file);
  return id ? `${KEY_NAMESPACE.MODEL}:runtime:${id}` : null;
}

/** The namespace a key belongs to, or null for anything that is not one of ours. */
export function keyNamespace(identityKey: KeyPart): KeyNamespace | null {
  const identity = normalize(identityKey);
  if (!identity) return null;
  const namespace = identity.split(':', 1)[0];
  return (Object.values(KEY_NAMESPACE) as string[]).includes(namespace) ? (namespace as KeyNamespace) : null;
}
