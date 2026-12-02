/**
 * @file src/offline/collectionManifest.ts
 * @description Turn a collection into the list of files that make it playable with no server.
 *
 * A collection's roster names entities; it does not name files. Files are named by RELEASES, so the
 * manifest is built from a full hydration of each roster entry — the same `hydrate=2` payload a
 * voice boots from, which carries the track's audio assets AND the orbiter and world releases it
 * plays with. Fetching anything less would leave a downloaded collection able to name its tracks
 * and unable to draw them.
 *
 * ## Versions are pinned here, once
 *
 * Every entry records the exact `trackVersion` / `orbiterVersion` / `entangledWorldVersion` it was
 * built from. That is not bookkeeping — an unpinned request resolves `version: null`, seeds the
 * release cache under the live key and would boot a downloaded collection against a release whose
 * bytes were never fetched. The pin is what makes the offline boot ask for the thing that is
 * actually here.
 *
 * ## What is stored, and what is deliberately not
 *
 * Audio is the COMPRESSED streaming variant only (see `offlineConfig.ts`). The waveform and the
 * cover come along because they are small and their absence is visible. World textures are resolved
 * per world — two or three files — rather than caching the whole platform catalog. The sky is one
 * small file per world (its host star's night sky) plus Earth's, the one a world without a planet
 * shows.
 */
import { buildGatedTrackAudioUrl } from '../api/mediaGate';
import { fetchTrackRelease } from '../api/dataManager/loaders';
import {
  normalizeTrackRelease,
  normalizeWorldRelease,
  pickHydratedEntity,
  pickHydratedRelease,
} from '../api/dataManager/normalizers';
import { resolveWorldTextureUrls } from '../world/worldTextureUrls';
import { resolveTrackCoverUrl } from './offlineAssetBindings';
import { skyFileUrl, skyPlanetOf } from '../world/skyFile';
import { fetchEntangledWorldRelease, fetchOrbiterRelease } from '../api/dataManager/loaders';
import { resolveApiBase } from '../api/httpClient';
import { RELEASE_KIND, releaseRecordKey } from './offlineLibraryStore';
import {
  DEFAULT_OFFLINE_QUALITY,
  audioVariantForQuality,
  normalizeOfflineQuality,
  OFFLINE_QUALITY,
  trackHasQuality,
  type OfflineQuality,
} from './offlineConfig';
import { buildOfflineEntryUrl } from './offlineEntryUrl';
import {
  modelFileUrl,
  programFileUrl,
  releaseProgramFiles,
  releaseSamples,
  sampleFileUrl,
  sampleLibraryUrl,
} from './orbiterReleaseFiles';
import { parseInstrumentRef, unpinnedInstrumentRefs, type InstrumentRef } from '../audio/samples/samplePins';
import { pinnedModelFiles } from '../audio/models/modelPins';
import { MODEL_RUNTIME_BYTES, MODEL_RUNTIME_URL, modelRuntimeFile } from '../audio/models/modelRuntime';
import {
  collectionCoverKey,
  coverKey,
  entityCoverKey,
  modelKey,
  modelRuntimeKey,
  programKey,
  sampleKey,
  skyKey,
  textureKey,
  toCacheRequestUrl,
  trackAudioKey,
  waveformKey,
} from './offlineKeys';


/** One file a download stores: its cache entry, its logical identity, and where it is fetched from. */
export interface ManifestAsset {
  /** The cache request URL the bytes are filed under. */
  key: string;
  identity: string;
  url: string;
  kind: string;
  optional?: boolean;
  signed?: boolean;
  hash?: string;
  played?: string;
  estimatedBytes?: number;
}

/** Release metadata, as far as a download reads it. */
export type ManifestReleaseMetadata = {
  programs?: unknown;
  samples?: Record<string, unknown> | null;
  models?: unknown;
  orbiterSession?: unknown;
  [field: string]: unknown;
};

/** A published release, as far as a download reads it. */
export type ManifestRelease = {
  version?: string | number | null;
  metadata?: ManifestReleaseMetadata | null;
};

/** A release lookup's answer: the release, and the releases it was hydrated with. */
export interface ReleasePayloadLike {
  release?: ManifestRelease | null;
  hydration?: Record<string, unknown> | null;
  [field: string]: unknown;
}

/** A failure with what the code above branches on. */
type CodedError = Error & { code?: unknown };

/** A sample library document, as far as pinning an instrument reads it. */
interface SampleLibraryDoc {
  name?: string;
  version?: number;
  instruments?: ({ id?: string } | null)[];
}

/** A dependency a download could not resolve this time. */
export interface UnresolvedDependency {
  kind: string;
  id: string;
  version?: string | number | null;
}

/** A roster item handed to a download — the drawer's own card shape. */
export interface RosterEntry {
  voiceId?: string | null;
  itemId?: string | null;
  entityType?: string | null;
  trackId?: string | null;
  orbiterId?: string | null;
  entangledWorldId?: string | null;
  title?: string | null;
  subtitle?: string | null;
  image?: string | null;
  isOfficial?: boolean | null;
  soundKind?: string | null;
  load?: unknown;
  audioQuality?: string | null;
}

/** One stored roster item. */
export type ManifestEntry = {
  voiceId: string | null;
  itemId: string | null;
  title: string | null;
  subtitle: string | null;
  isOfficial: boolean;
  entityType: 'track' | 'orbiter' | 'world';
  soundKind?: string | null;
  load: unknown;
  trackId: string | null;
  trackVersion: string | number | null;
  orbiterId: string | null;
  orbiterVersion: string | number | null;
  entangledWorldId: string | null;
  entangledWorldVersion: string | number | null;
  audio: string[];
  audioQuality: OfflineQuality | null;
  audioVariant: string | null;
  audioFormat: string | null;
  waveform: string | null;
  cover: string | null;
  textures: string[];
  assets: ManifestAsset[];
  releaseKeys: string[];
  unresolvedDependencies: UnresolvedDependency[];
};

/** A stored release row a manifest carries to the store. */
export interface ManifestReleaseRecord {
  /** Null when the release named no id to file it under; the store skips those. */
  key: string | null;
  payload: ReleasePayloadLike;
}

/** The fallback pair a download stores, and what storing it took. */
export interface DefaultPairDependency {
  pair: {
    orbiterId: string;
    orbiterVersion: string | number | null;
    worldId: string;
    worldVersion: string | number | null;
    resolvedAt: number;
  } | null;
  assets: ManifestAsset[];
  releaseRecords: ManifestReleaseRecord[];
  unresolved: boolean;
}

/** What a download is asked to store. */
export interface CollectionToDownload {
  collectionId: string;
  name?: string | null;
  coverImage?: string | null;
  layout?: unknown;
  roster?: RosterEntry[] | null;
  /** The address the download was started from; only what renders it is kept. */
  sourceUrl?: string | null;
}

/** A manifest as the readers below take one: built here, or read back from the store. */
export interface ManifestLike {
  contents?: unknown;
  requestedQuality?: unknown;
  assets?: ManifestAsset[] | null;
  entries?: ({ assets?: ManifestAsset[] | null; audio?: string[] | null } | null)[] | null;
  [field: string]: unknown;
}

function normalize(value: unknown) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed.length ? trimmed : null;
}

/**
 * The URL a downloaded track's bytes are fetched from — the `/tracks/:id/audio` proxy, always.
 *
 * Never the presigned `originalUrl` a release may also carry: that URL expires, and a download is a
 * thing that has to still work tomorrow. The proxy is stable, is keyed by version and variant, and
 * re-authorizes on every request, so a resumed download a week later asks the same question and
 * gets the same answer about whether this person may still have these bytes.
 */
function buildDownloadAudioUrl({
  trackId,
  version,
  variant,
}: {
  trackId: string;
  version: string | number | null;
  variant: string;
}): string | null {
  // The media gate's permanent address when it is on: same per-request check, then a redirect to the file.
  const gated = buildGatedTrackAudioUrl({ trackId, version, variant });
  if (gated) return gated;
  const base = resolveApiBase();
  const numericVersion = Number.parseInt(String(version), 10);
  // The proxy serves published releases only; a draft (version 0) has no stable URL to pin, so it
  // is simply not downloadable rather than downloadable from a URL that will stop working.
  if (!base || !trackId || !Number.isInteger(numericVersion) || numericVersion < 1) return null;
  try {
    const url = new URL(`${String(base).replace(/\/+$/, '')}/tracks/${encodeURIComponent(trackId)}/audio`);
    url.searchParams.set('v', String(numericVersion));
    url.searchParams.set('variant', variant);
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * One asset: what it is called in the store, and where its bytes come from when they are not there.
 * Both halves are required — a key with no source can never be repaired after an eviction, and a
 * source with no key cannot be found again.
 */
function asset(key: string | null, url: unknown, kind: string): ManifestAsset | null {
  const identity = normalize(key);
  const source = normalize(url);
  if (!identity || !source) return null;
  const requestUrl = toCacheRequestUrl(identity);
  return requestUrl ? { key: requestUrl, identity, url: source, kind } : null;
}

/**
 * What a released Orbiter plays from beyond its release record: the compiled files of its notes
 * chains and the samples its Samplers play. Both are REQUIRED — an Orbiter missing either is silent
 * with no connection, so the download is not complete without them.
 *
 * For every Orbiter a download keeps, a track's included: any voice with an Orbiter plays its
 * release's notes chains, and a stage that goes silent mid-set is the failure this exists to stop.
 *
 * Each carries `estimatedBytes`, about what its file weighs, so the size check before a download
 * counts them. A sample's address answers with a signed URL rather than the bytes (`signed`), and the
 * loaders read these straight from the bucket by key (`downloadedFile.ts`), not through the worker.
 *
 * Takes the release as `pinLiveInstruments` left it, so every instrument it plays is a pin here.
 */
export function orbiterReleaseAssets(release: ManifestRelease | null | undefined): ManifestAsset[] {
  const metadata = release?.metadata;
  const assets: ManifestAsset[] = [];
  for (const file of releaseProgramFiles(metadata?.programs)) {
    const entry = asset(programKey(file), programFileUrl(file.sources, file.key), 'program');
    // A compiled file is 20 … 100 kB.
    if (entry) assets.push({ ...entry, estimatedBytes: 100 * 1024 });
  }
  for (const { hash, estimatedBytes } of releaseSamples(metadata?.samples)) {
    const entry = asset(sampleKey(hash), sampleFileUrl(hash), 'sample');
    if (entry) assets.push({ ...entry, signed: true, hash, estimatedBytes });
  }
  // Its Latent Generators' models, and the runtime that runs them (once, whatever the models).
  const models = pinnedModelFiles(metadata?.models);
  for (const { hash, bytes } of models) {
    const entry = asset(modelKey(hash), modelFileUrl(hash), 'model');
    if (entry) assets.push({ ...entry, signed: true, hash, played: hash, estimatedBytes: bytes || 512 * 1024 });
  }
  if (models.length) {
    const entry = asset(modelRuntimeKey(modelRuntimeFile()), new URL(MODEL_RUNTIME_URL, globalThis.location?.href ?? 'http://localhost/').href, 'model');
    if (entry) assets.push({ ...entry, played: `runtime-${modelRuntimeFile()}`, estimatedBytes: MODEL_RUNTIME_BYTES });
  }
  return assets;
}

/**
 * Library manifests read by recent downloads, by id, for a few minutes: forty tracks that play one
 * Orbiter ask for its library once, not forty times. Short-lived, because a library's live version
 * rises on every publish and a download should pin what is live when it runs.
 */
const LIBRARY_READ_TTL_MS = 10 * 60 * 1000;
const libraryReads = new Map<string, { at: number; read: Promise<SampleLibraryDoc> }>();

/**
 * The shared read, handed to one download — which may stop waiting on its own cancel without
 * ending the read for another collection downloading at the same time.
 */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException('Download cancelled', 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Download cancelled', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

function readLibrary(id: string, signal: AbortSignal | undefined): Promise<SampleLibraryDoc> {
  const kept = libraryReads.get(id);
  if (kept && Date.now() - kept.at < LIBRARY_READ_TTL_MS) return untilAborted(kept.read, signal);
  const url = sampleLibraryUrl(id);
  // Not tied to this download's signal: other downloads share the read.
  const read = (async (): Promise<SampleLibraryDoc> => {
    if (!url) throw new Error('No API configured to read a sample library.');
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Could not read the sample library ${id}: ${response.status}`);
    return response.json();
  })();
  libraryReads.set(id, { at: Date.now(), read });
  // A failed read is not kept: the next item asks again.
  read.catch(() => { if (libraryReads.get(id)?.read === read) libraryReads.delete(id); });
  return untilAborted(read, signal);
}

/**
 * The release with every instrument its rack plays pinned, as a download keeps it.
 *
 * A release pins its Sampler instruments at release, but one made before pinning existed — or a
 * reference the server left as it was — plays the library's LIVE version, read from the network
 * each time. Offline there is no live version. So the download pins it, as the release would have:
 * the live instrument, as it is now, is written into the stored release's `metadata.samples`, and
 * the release normalizer plays that pin offline like any other. Online the live release is fetched
 * and plays live, exactly as before; only the downloaded copy holds what was current when it ran.
 *
 * Never throws for a library that will not read: the release is kept as it is (everything else
 * about the item still downloads), and the instruments it could not pin come back as `unresolved`
 * dependencies, which keep the download from reading as ready and are retried on Resume.
 */
export async function pinLiveInstruments(
  release: ManifestRelease | null | undefined,
  signal: AbortSignal | undefined,
): Promise<{ release: ManifestRelease | null | undefined; unresolved: UnresolvedDependency[] }> {
  const metadata = release?.metadata;
  const refs = unpinnedInstrumentRefs(metadata?.orbiterSession, metadata?.samples);
  const pins: Record<string, unknown> = {};
  const unresolved: UnresolvedDependency[] = [];
  for (const ref of refs) {
    const { library: id, instrument } = parseInstrumentRef(ref) as InstrumentRef;
    let library: SampleLibraryDoc;
    try {
      library = await readLibrary(id, signal);
    } catch (error) {
      if ((error as CodedError | null)?.name === 'AbortError') throw error;
      console.warn('[offline] Could not read a sample library for this download.', id, error);
      unresolved.push({ kind: 'instrument', id: ref });
      continue;
    }
    const entry = library?.instruments?.find((item) => item?.id === instrument);
    // An instrument the library no longer has is silent online too; nothing a download can keep.
    if (!entry || !Number.isInteger(library.version)) continue;
    pins[ref] = { library: id, libraryName: library.name, version: library.version, instrument: entry };
  }
  if (!Object.keys(pins).length) return { release, unresolved };
  return { release: { ...release, metadata: { ...metadata, samples: { ...metadata?.samples, ...pins } } }, unresolved };
}

/**
 * Every Orbiter release a stored release record carries: its own, for an Orbiter; the one it plays
 * with, for a track.
 */
export function storedOrbiterReleases(payload: ReleasePayloadLike | null | undefined) {
  if (!payload) return [];
  if (payload.hydration) {
    return [payload.hydration.orbiterRelease, payload.hydration.orbiterFallbackRelease].filter(Boolean);
  }
  return payload.release?.metadata?.orbiterSession || payload.release?.metadata?.programs ? [payload.release] : [];
}

/** Whether an Orbiter release plays from anything beyond its record (compiled files or samples). */
export function orbiterReleasePlaysFromFiles(release: ManifestRelease | null | undefined) {
  const metadata = release?.metadata;
  return releaseProgramFiles(metadata?.programs).length > 0
    || releaseSamples(metadata?.samples).length > 0
    || pinnedModelFiles(metadata?.models).length > 0
    || unpinnedInstrumentRefs(metadata?.orbiterSession, metadata?.samples).length > 0;
}

/**
 * What a manifest holds, as a number that rises when a download starts keeping something it did
 * not before. A manifest from an older number is behind only if what it stored actually plays from
 * those files — see `offlineLibrary.ts`, which asks that of the stored releases.
 *
 * 2: a released Orbiter's compiled files and samples.
 */
export const MANIFEST_CONTENTS = 2;

/** Whether a stored manifest predates what a download keeps today. */
export function manifestContentsBehind(manifest: ManifestLike | null | undefined) {
  return (Number(manifest?.contents) || 1) < MANIFEST_CONTENTS;
}

/**
 * Mark an asset as one whose absence must not make the download incomplete.
 *
 * A missing asset normally means `partial`, which is right for the things a collection is: its audio,
 * its textures. It is wrong for the decoration around them — a host star whose sky file is not
 * made yet would otherwise turn every download holding that world partial, and every resume would
 * fail the same file again forever.
 */
function optional(entry: ManifestAsset): ManifestAsset;
function optional(entry: ManifestAsset | null): ManifestAsset | null;
function optional(entry: ManifestAsset | null): ManifestAsset | null {
  return entry ? { ...entry, optional: true } : null;
}

/**
 * A real-sky file, as an OPTIONAL asset: a world whose sky file is missing still plays, and shows
 * Earth's sky (or black) in its place, which is what it does online too.
 */
function skyAsset(planet: string | null): ManifestAsset | null {
  const url = skyFileUrl(planet);
  return url ? optional(asset(skyKey(url), url, 'sky')) : null;
}

/**
 * What a world draws from beyond its release record: its texture files and its sky file. The same
 * for a collection entry, a world on its own and the account's fallback world.
 */
function worldAssets(world: unknown, worldId: string | null | undefined, version: unknown): ManifestAsset[] {
  const assets: ManifestAsset[] = [];
  for (const url of resolveWorldTextureUrls(world as object)) {
    const entry = asset(textureKey({ worldId, version: version as string | number | null, url }), url, 'texture');
    if (entry) assets.push(entry);
  }
  const planet = skyPlanetOf(world);
  const sky = planet ? skyAsset(planet) : null;
  if (sky) assets.push(sky);
  return assets;
}

/**
 * The account's default orbiter and world, as something a download keeps.
 *
 * Not decoration and not this collection's business, which is exactly why it was missed: every
 * account HAS a default pair, it is what any fallback resolves to, and it is the whole answer for a
 * file imported from this machine — a local file has no author and no track document, so nobody ever
 * paired it. With no connection the chain that finds it cannot run: the settings read fails, the
 * platform session cannot be hydrated, and the in-app fallback constants are reached and then
 * requested from the API by id, which fails. The world does not draw.
 *
 * So the pair is resolved here, while there IS a connection, and all three parts of it are stored:
 * the ids and versions on the manifest, the two release payloads as release records, and the world's
 * textures as assets. `offlineDefaultPair.ts` puts them back.
 *
 * The textures are required download assets. Runtime can still degrade to a plain world if a stored
 * texture is later reclaimed or corrupt, but the downloader must not call the collection complete
 * while it already knows the fallback world is incomplete.
 */
export async function resolveDefaultPairManifestDependency({
  signal,
}: { signal?: AbortSignal } = {}): Promise<DefaultPairDependency> {
  const empty: DefaultPairDependency = { pair: null, assets: [], releaseRecords: [], unresolved: true };
  // Checked before settings resolution; the release lookups below also receive the signal.
  if (signal?.aborted) throw new DOMException('Download cancelled', 'AbortError');

  let pair;
  try {
    // Dynamic, and not as a style choice: the pair reaches account settings, which reaches viewer
    // auth, which is session auth — and session auth imports the offline library, so a STATIC import
    // here closes a cycle whose victim is whichever half the bundler loads second. This is a download
    // path, so the extra round trip costs nothing. `tests/offline/offlineImportCycle.test.js` guards it.
    const { resolveDefaultPair } = await import('../config/defaultPair');
    pair = await resolveDefaultPair();
  } catch (error) {
    if ((error as CodedError | null)?.name === 'AbortError') throw error;
    console.warn('[offline] Could not resolve the fallback orbiter and world for this download.', error);
    return empty;
  }

  const orbiterId = normalize(pair?.orbiterId);
  const worldId = normalize(pair?.worldId);
  if (!orbiterId || !worldId) return empty;

  // `resolveDefaultPair` normally carries both releases. Keep the fetches as a narrow compatibility
  // boundary for an older/mocked resolver that still returns only ids.
  let orbiterPayload: ReleasePayloadLike | null = pair.orbiterRelease ? { release: pair.orbiterRelease as ManifestRelease } : null;
  let worldPayload: ReleasePayloadLike | null = pair.worldRelease ? { release: pair.worldRelease as ManifestRelease } : null;
  try {
    if (!orbiterPayload) {
      const fetched = await fetchOrbiterRelease(orbiterId, {
        version: (pair.orbiterVersion ?? null) as number | null,
        useFallback: false,
        signal,
      });
      orbiterPayload = fetched?.release ? fetched : null;
    }
    if (!worldPayload) {
      const fetched = await fetchEntangledWorldRelease(worldId, {
        version: (pair.worldVersion ?? null) as number | null,
        signal,
      });
      worldPayload = fetched?.release ? fetched : null;
    }
  } catch (error) {
    if ((error as CodedError | null)?.name === 'AbortError') throw error;
    console.warn("[offline] Could not read the fallback pair's releases for this download.", error);
  }

  if (!orbiterPayload || !worldPayload) {
    console.warn('[offline] This download has no stored fallback world; a local file played offline will draw a plain one.');
    return empty;
  }
  if (signal?.aborted) throw new DOMException('Download cancelled', 'AbortError');
  // An instrument that could not be pinned keeps the pair stored and marks it unresolved, so a
  // Resume tries again; everything else about the pair is kept as it is.
  const pinned = await pinLiveInstruments(orbiterPayload.release, signal);
  orbiterPayload = { ...orbiterPayload, release: pinned.release };

  const orbiterVersion = orbiterPayload.release?.version ?? pair.orbiterVersion ?? null;
  const worldVersion = worldPayload.release?.version ?? pair.worldVersion ?? null;

  // The world's own texture files, resolved exactly as a collection entry's are.
  const world = normalizeWorldRelease({ worldId, release: worldPayload.release });
  const assets = worldAssets(world, worldId, worldVersion);
  assets.push(...orbiterReleaseAssets(orbiterPayload.release));

  return {
    pair: {
      orbiterId,
      orbiterVersion,
      worldId,
      worldVersion,
      resolvedAt: Number(pair?.resolvedAt) || Date.now(),
    },
    assets,
    releaseRecords: [
      { key: releaseRecordKey({ kind: RELEASE_KIND.ORBITER, id: orbiterId, version: orbiterVersion }), payload: orbiterPayload },
      { key: releaseRecordKey({ kind: RELEASE_KIND.WORLD, id: worldId, version: worldVersion }), payload: worldPayload },
    ].filter((record): record is ManifestReleaseRecord => Boolean(record.key)),
    unresolved: pinned.unresolved.length > 0,
  };
}

/**
 * Which quality this track will actually be stored at, given the one that was asked for.
 *
 * A collection is asked for at ONE quality; a track either has that variant or it does not. Taking
 * the other one is better than leaving a hole: a downloaded collection that silently omits two of
 * its forty tracks is a worse promise than one that says two of them are compressed. Both flags are
 * known before a byte is fetched, so a quote can include the substitution rather than discover it.
 *
 * Returns null when the track has NEITHER variant — a draft, or a card that is not a recording.
 */
function resolveEntryQuality(track: Parameters<typeof trackHasQuality>[0], requested: unknown) {
  const asked = normalizeOfflineQuality(requested);
  if (trackHasQuality(track, asked)) return asked;
  const other =
    asked === OFFLINE_QUALITY.LOSSLESS ? OFFLINE_QUALITY.COMPRESSED : OFFLINE_QUALITY.LOSSLESS;
  return trackHasQuality(track, other) ? other : null;
}

/**
 * Build one roster entry's manifest entry from its hydrated release.
 *
 * Returns null for an entry with no downloadable audio at all. That covers a draft and an orbiter or
 * world card — which are not recordings and have nothing to play. A collection of those downloads as
 * an empty manifest rather than a broken one.
 *
 * ## The variant is recorded PER ENTRY, not per collection
 *
 * The collection records what was ASKED for; each entry records what it actually holds. They differ
 * whenever a track lacks the asked-for variant, and — more importantly — all through a quality
 * switch, which replaces one entry's audio at a time. A manifest that named the target variant for
 * forty tracks while twelve had arrived would report the other twenty-eight as missing, and an
 * offline boot would refuse a collection whose compressed copies are sitting right there. So the
 * entry names the bytes that exist, always, and "what quality is this collection" is a question
 * answered by reading the entries.
 */
export function buildManifestEntry(
  rosterEntry: RosterEntry,
  hydratedPayload: ReleasePayloadLike | null | undefined,
  {
    quality = DEFAULT_OFFLINE_QUALITY,
    unresolvedDependencies = [],
  }: { quality?: unknown; unresolvedDependencies?: UnresolvedDependency[] } = {},
): ManifestEntry | null {
  const trackId = normalize(rosterEntry?.trackId);
  if (!trackId || !hydratedPayload) return null;

  const track = normalizeTrackRelease(hydratedPayload);
  const trackVersion = track?.version ?? null;
  if (!track || trackVersion === null || trackVersion === undefined) return null;

  // The variant flags, not the URLs: a listener's payload carries neither key nor signed URL, and
  // reading absence from the URL would make every listener's collection undownloadable.
  const entryQuality = resolveEntryQuality(track, quality);
  if (!entryQuality) return null;
  const { variant, assetFormat } = audioVariantForQuality(entryQuality);

  const audioUrl = buildDownloadAudioUrl({
    trackId,
    version: trackVersion,
    variant,
  });
  if (!audioUrl) return null;

  const audioAsset = asset(
    trackAudioKey({
      trackId,
      version: trackVersion,
      variant,
      assetFormat,
    }),
    audioUrl,
    'audio',
  );
  if (!audioAsset) return null;

  const hydration = hydratedPayload?.hydration || null;
  // What plays, by the id and version the assembler answers to — see `pickHydratedEntity`.
  const playedOrbiter = pickHydratedEntity(hydration, 'orbiter');
  const playedWorld = pickHydratedEntity(hydration, 'world');
  const orbiterRelease = playedOrbiter?.release ?? null;
  const worldReleaseRaw = playedWorld?.release ?? null;
  const orbiterId =
    normalize(playedOrbiter?.id)
    || normalize(track.defaultOrbiterId)
    || normalize(rosterEntry?.orbiterId);
  const worldId =
    normalize(playedWorld?.id)
    || normalize(track.defaultEntangledWorldId)
    || normalize(rosterEntry?.entangledWorldId);
  // A substitute goes by its own version or none; the track's links name the original's.
  const orbiterVersion = playedOrbiter?.version ?? (playedOrbiter?.substituted ? null : track.defaultOrbiterVersion) ?? null;

  // `normalizeWorldRelease` reads a release RESPONSE (`{ release: {...} }`); the hydration carries
  // the release itself, so it is wrapped rather than passed raw — otherwise every texture field
  // reads as absent and the world downloads with no textures at all.
  const world = worldReleaseRaw
    ? normalizeWorldRelease({ worldId, release: worldReleaseRaw })
    : null;
  const worldVersion = playedWorld?.version ?? (playedWorld?.substituted ? null : track.defaultEntangledWorldVersion) ?? null;

  const assets = [audioAsset];

  const waveform = optional(asset(
    waveformKey({ trackId, version: trackVersion }),
    track.waveformJSONURL,
    'waveform',
  ));
  if (waveform) assets.push(waveform);

  const cover = optional(asset(
    coverKey({ trackId, version: trackVersion }),
    resolveTrackCoverUrl(track),
    'cover',
  ));
  if (cover) assets.push(cover);

  assets.push(...worldAssets(world, worldId, worldVersion));
  assets.push(...orbiterReleaseAssets(orbiterRelease));

  const releaseKeys = [releaseRecordKey({ kind: RELEASE_KIND.TRACK, id: trackId, version: trackVersion })].filter((key): key is string => Boolean(key));

  return {
    voiceId: normalize(rosterEntry?.voiceId) || trackId,
    itemId: normalize(rosterEntry?.itemId),
    title: rosterEntry?.title ?? track.trackName ?? null,
    // The card's second line and its official mark. Display-only, and stored for the same reason
    // the title is: an offline boot builds its cards from THIS and has nothing else to ask.
    subtitle: rosterEntry?.subtitle ?? null,
    isOfficial: rosterEntry?.isOfficial === true,
    /**
     * What this stage IS. Written even though `track` is what an absent value means: a collection can
     * hold an orbiter or a world on its own, the boot hands each kind a different release, and an
     * untyped row leaves that to be inferred. Stored manifests from before this field read as tracks,
     * which is what they were.
     */
    entityType: 'track',
    // How heavy the Orbiter it opens in is, for the card offline as online.
    load: rosterEntry?.load ?? null,
    trackId,
    trackVersion,
    orbiterId,
    orbiterVersion,
    entangledWorldId: worldId,
    entangledWorldVersion: worldVersion,
    // Human-readable identities used by the offline boot. The resolution table below carries the
    // versioned logical key for every URL.
    audio: [audioAsset.identity],
    // What this entry's audio actually IS. Read by playback to pick the stored bytes over the
    // streaming preset, by the library page to say what a collection holds, and by a switch to know
    // which entries are still to do.
    audioQuality: entryQuality,
    audioVariant: variant,
    audioFormat: assetFormat,
    waveform: waveform?.identity ?? null,
    cover: cover?.identity ?? null,
    textures: resolveWorldTextureUrls(world as object),
    // The resolution table the download and every later repair read: key → where its bytes live.
    assets,
    releaseKeys,
    unresolvedDependencies,
  };
}

/**
 * A roster item that is an ORBITER or a WORLD, as a manifest entry.
 *
 * A collection is not only tracks. An orbiter on a stage is an instrument you play — it has no audio
 * file at all — and a world is a place to play it in. Both were dropped on the floor by a download,
 * which filtered the roster down to items with a `trackId`, so a mixed collection came back offline
 * with its tracks and empty stages where everything else had been.
 *
 * What such an entry needs is its OWN release and nothing else: an orbiter is fully described by its
 * release payload (the app never fetches the orbiter file the metadata names — the parameters and
 * effects are inline), and a world needs its release plus the texture files it points at. The other
 * half of the pair comes from the account's fallback, which a download stores anyway.
 *
 * `audio` is an empty list, deliberately and not as an omission: there is nothing to fetch and an
 * entry that claimed audio it has no key for would be judged unplayable forever.
 */
async function buildEntityManifestEntry(rosterEntry: RosterEntry, fallbackPair: DefaultPairDependency["pair"], signal: AbortSignal | undefined): Promise<{ entry: ManifestEntry; releaseRecords: ManifestReleaseRecord[] } | null> {
  const entityType = normalize(rosterEntry?.entityType)?.toLowerCase() ?? null;
  const isOrbiter = entityType === 'orbiter' || (!entityType && normalize(rosterEntry?.orbiterId));
  const isWorld =
    entityType === 'world'
    || entityType === 'entangled-world'
    || (!entityType && normalize(rosterEntry?.entangledWorldId));
  if (!isOrbiter && !isWorld) return null;

  const releaseRecords: ManifestReleaseRecord[] = [];
  const assets: ManifestAsset[] = [];
  const unresolvedDependencies: UnresolvedDependency[] = [];
  let orbiterId = normalize(rosterEntry?.orbiterId);
  let worldId = normalize(rosterEntry?.entangledWorldId);
  let orbiterVersion = null;
  let worldVersion = null;

  if (isOrbiter) {
    if (!orbiterId) return null;
    // `useFallback` left ON so a release that is simply NOT THERE comes back as a descriptor rather
    // than a throw. The difference decides where the item is filed: an entity with no published
    // release is permanently un-downloadable (`skipped`), while a request that failed for any other
    // reason is worth retrying (`failed`). Filed as a failure, a collection holding one such item
    // would read `partial` forever and every resume would fail it again.
    let payload = await fetchOrbiterRelease(orbiterId, { version: null, signal });
    if (!payload) throw new Error('The orbiter release lookup did not answer.');
    if (payload?.error) {
      if (payload.isNotFound || isUnpublishedReleaseError(payload.error)) return null;
      throw payload.error;
    }
    if (!payload.release) return null;
    const pinned = await pinLiveInstruments(payload.release, signal);
    payload = { ...payload, release: pinned.release };
    unresolvedDependencies.push(...pinned.unresolved);
    orbiterVersion = payload.release.version ?? null;
    const key = releaseRecordKey({ kind: RELEASE_KIND.ORBITER, id: orbiterId, version: orbiterVersion });
    if (key) releaseRecords.push({ key, payload });
    assets.push(...orbiterReleaseAssets(payload.release));
    // The world it plays in is the account's fallback, which is stored for the whole download.
    worldId = worldId || fallbackPair?.worldId || null;
    worldVersion = fallbackPair?.worldVersion ?? null;
  }

  if (isWorld) {
    if (!worldId) return null;
    // The world loader has no fallback flag and throws, so the same distinction is drawn from the
    // error: `*-not-found` is permanent, anything else is worth retrying. See the orbiter above.
    let payload;
    try {
      payload = await fetchEntangledWorldRelease(worldId, { version: null, signal });
    } catch (error) {
      if ((error as CodedError | null)?.name === 'AbortError') throw error;
      if (String((error as CodedError | null)?.message || '').includes('not-found') || isUnpublishedReleaseError(error)) return null;
      throw error;
    }
    if (!payload) throw new Error('The world release lookup did not answer.');
    if (!payload.release) return null;
    worldVersion = payload.release.version ?? null;
    const key = releaseRecordKey({ kind: RELEASE_KIND.WORLD, id: worldId, version: worldVersion });
    if (key) releaseRecords.push({ key, payload });
    const world = normalizeWorldRelease({ worldId, release: payload.release });
    assets.push(...worldAssets(world, worldId, worldVersion));
    // A world row must remain a world row. The collection app and stage swap both classify by id
    // precedence, so attaching a fallback orbiter here makes them boot/swap the orbiter instead.
    orbiterId = null;
    orbiterVersion = null;
  }

  // The drawer already resolved the card's public thumbnail while online. Keep those bytes beside
  // the entity release just as a track entry keeps its cover; otherwise the offline roster has the
  // right title and type but can only render its letter placeholder. The key names the entity and
  // release, so two releases that happen to reuse a URL do not claim to be the same stored cover.
  const cover = optional(asset(
    entityCoverKey({
      entityType: isOrbiter ? 'orbiter' : 'world',
      entityId: isOrbiter ? orbiterId : worldId,
      version: isOrbiter ? orbiterVersion : worldVersion,
    }),
    rosterEntry?.image,
    'cover',
  ));
  if (cover) assets.push(cover);

  return {
    entry: {
      voiceId: normalize(rosterEntry?.voiceId) || orbiterId || worldId,
      itemId: normalize(rosterEntry?.itemId),
      title: rosterEntry?.title ?? null,
      subtitle: rosterEntry?.subtitle ?? null,
      isOfficial: rosterEntry?.isOfficial === true,
      /** What this stage IS. Read by the offline boot to know which release to hand the voice. */
      entityType: isOrbiter ? 'orbiter' : 'world',
      // Audio or Notes, for the card's badge offline as online.
      soundKind: isOrbiter ? rosterEntry?.soundKind ?? null : null,
      load: isOrbiter ? rosterEntry?.load ?? null : null,
      trackId: null,
      trackVersion: null,
      orbiterId,
      orbiterVersion,
      entangledWorldId: worldId,
      entangledWorldVersion: worldVersion,
      // Nothing to fetch, and nothing to judge as missing. See the note above.
      audio: [],
      audioQuality: null,
      audioVariant: null,
      audioFormat: null,
      waveform: null,
      cover: cover?.identity ?? null,
      textures: assets.filter((item) => item.kind === 'texture').map((item) => item.url),
      assets,
      releaseKeys: releaseRecords.map((record) => record.key as string),
      // Instruments it plays that could not be pinned for offline (a library that would not read).
      unresolvedDependencies,
    },
    releaseRecords,
  };
}

/** A valid entity with no published release cannot become downloadable by retrying this release. */
function isUnpublishedReleaseError(error: unknown) {
  const code = String((error as CodedError | null)?.code || '').toLowerCase();
  const message = String((error as CodedError | null)?.message || '').toLowerCase();
  return code === 'noreleaseyet'
    || message.includes('no release is available yet')
    || message.includes('noreleaseyet');
}

/**
 * Collection hydration normally carries the world release inline. A few older/partial responses
 * carry only the world id, though; the live assembler follows that id with a second release read.
 * A download has to do the same before it can discover the texture URLs, otherwise the track looks
 * complete while its world (often just the shared cloud layer) is absent from the manifest.
 */
async function ensureDependencyReleasesForManifest(payload: ReleasePayloadLike | null | undefined, signal: AbortSignal | undefined) {
  const hydration = payload?.hydration || {};
  const track = normalizeTrackRelease(payload);
  if (signal?.aborted) throw new DOMException('Download cancelled', 'AbortError');
  const next: Record<string, unknown> = { ...hydration };
  const unresolvedDependencies: UnresolvedDependency[] = [];

  if (!pickHydratedRelease(hydration.orbiterRelease, hydration.orbiterFallbackRelease)) {
    const orbiterId = normalize(
      hydration.orbiterId || hydration.orbiterFallbackId || track?.defaultOrbiterId,
    );
    if (orbiterId) {
      const version = hydration.orbiterVersion ?? track?.defaultOrbiterVersion ?? null;
      try {
        const orbiterPayload = await fetchOrbiterRelease(orbiterId, {
          version,
          useFallback: false,
          signal,
        });
        if (!orbiterPayload?.release) throw new Error('The track orbiter release lookup did not answer.');
        next.orbiterId = orbiterId;
        next.orbiterRelease = orbiterPayload.release;
        next.orbiterVersion = orbiterPayload.release.version ?? version;
      } catch (error) {
        if ((error as CodedError | null)?.name === 'AbortError') throw error;
        unresolvedDependencies.push({ kind: 'orbiter', id: orbiterId, version });
      }
    }
  }

  if (!pickHydratedRelease(hydration.worldRelease, hydration.worldFallbackRelease)) {
    const worldId = normalize(
      hydration.worldId || hydration.worldFallbackId || track?.defaultEntangledWorldId,
    );
    if (worldId) {
      const version = hydration.worldVersion ?? track?.defaultEntangledWorldVersion ?? null;
      try {
        const worldPayload = await fetchEntangledWorldRelease(worldId, { version, signal });
        if (!worldPayload?.release) throw new Error('The track world release lookup did not answer.');
        next.worldId = worldId;
        next.worldRelease = worldPayload.release;
        next.worldVersion = worldPayload.release.version ?? version;
      } catch (error) {
        if ((error as CodedError | null)?.name === 'AbortError') throw error;
        unresolvedDependencies.push({ kind: 'world', id: worldId, version });
      }
    }
  }

  // The Orbiter the track plays keeps the instruments it plays, as an Orbiter on its own does
  // (`pinLiveInstruments`). Only that one: the other is never played. One that could not be pinned
  // leaves the track's audio downloaded and the track unresolved, to be retried on Resume.
  const playedRelease = pickHydratedRelease(next.orbiterRelease, next.orbiterFallbackRelease);
  const played = !playedRelease ? null : playedRelease === next.orbiterRelease ? 'orbiterRelease' : 'orbiterFallbackRelease';
  if (played) {
    const pinned = await pinLiveInstruments(next[played] as ManifestRelease, signal);
    next[played] = pinned.release;
    unresolvedDependencies.push(...pinned.unresolved);
  }

  return { payload: { ...payload, hydration: next }, unresolvedDependencies };
}

/** Re-resolve one stored track's visual dependencies without changing its pinned audio release. */
export async function repairTrackManifestEntry(entry: RosterEntry, payload: ReleasePayloadLike | null | undefined, { signal }: { signal?: AbortSignal } = {}) {
  const resolved = await ensureDependencyReleasesForManifest(payload, signal);
  const rebuilt = buildManifestEntry(entry, resolved.payload, {
    quality: entry?.audioQuality ?? DEFAULT_OFFLINE_QUALITY,
    unresolvedDependencies: resolved.unresolvedDependencies,
  });
  return rebuilt
    ? {
      entry: { ...rebuilt, voiceId: entry.voiceId, itemId: entry.itemId },
      payload: resolved.payload,
    }
    : null;
}

/**
 * Build the whole manifest for a collection.
 *
 * Entries are hydrated one at a time on purpose. Mycelium's per-item hydration is measured in
 * seconds and a collection can hold dozens; firing them all at once buys nothing (the server is the
 * bottleneck, not the client) and makes the progress report a lie, since nothing can be said to be
 * done until everything is. `onProgress` reports resolution separately from the byte download that
 * follows, because on a slow backend the resolve is the part that looks like a hang.
 *
 * A single entry that will not hydrate is skipped, not fatal: one archived track in a collection of
 * twenty should cost that track, not the download.
 */
export async function buildCollectionManifest(
  collection: CollectionToDownload,
  {
    signal,
    onProgress = null,
    sourceUrl = null,
    quality = DEFAULT_OFFLINE_QUALITY,
  }: {
    signal?: AbortSignal;
    onProgress?: ((done: number, total: number) => void) | null;
    sourceUrl?: string | null;
    quality?: unknown;
  } = {},
) {
  const requestedQuality = normalizeOfflineQuality(quality);
  const roster = Array.isArray(collection?.roster) ? collection.roster : [];
  // Every item, not only the ones with a track behind them. A collection can hold an orbiter on its
  // own — an instrument, with no audio file anywhere — and a world on its own, and filtering those
  // out is why a mixed collection came back offline with empty stages where they had been.
  const downloadable = roster.filter(
    (entry) => normalize(entry?.trackId) || normalize(entry?.orbiterId) || normalize(entry?.entangledWorldId),
  );
  const entries: ManifestEntry[] = [];
  const releaseRecords: ManifestReleaseRecord[] = [];
  const skipped: (string | null | undefined)[] = [];
  const failed: (string | null)[] = [];
  const failedEntries: RosterEntry[] = [];

  // Earth's sky: what any world without a planet (or without its own sky file) shows. Once for the
  // whole download; each world's own sky comes with its entry.
  const earthSky = skyAsset(null);

  // The account's fallback orbiter and world. Resolved BEFORE the entries, because an item that is an
  // orbiter on its own borrows a world from it, and an item that is a world borrows an orbiter.
  const defaults = await resolveDefaultPairManifestDependency({ signal });

  let done = 0;
  for (const rosterEntry of downloadable) {
    if (signal?.aborted) throw new DOMException('Download cancelled', 'AbortError');
    try {
      // The signal goes INTO the request, not just around it. Checking `aborted` between items
      // left a cancel waiting out whichever hydration was in flight — and mycelium's are measured
      // in seconds — so a removal waiting on that cancel stalled with it.
      if (normalize(rosterEntry.trackId)) {
        const fetchedPayload = await fetchTrackRelease(rosterEntry.trackId as string, { hydrate: 2, signal });
        const resolved = await ensureDependencyReleasesForManifest(fetchedPayload, signal);
        const payload = resolved.payload;
        const entry = buildManifestEntry(rosterEntry, payload, {
          quality: requestedQuality,
          unresolvedDependencies: resolved.unresolvedDependencies,
        });
        if (entry) {
          entries.push(entry);
          releaseRecords.push({
            key: releaseRecordKey({ kind: RELEASE_KIND.TRACK, id: entry.trackId, version: entry.trackVersion }),
            payload,
          });
        } else {
          // Nothing downloadable about it: a draft, or a card that is not a recording. Permanent.
          skipped.push(rosterEntry.trackId);
        }
      } else {
        // An orbiter or a world on its own: no audio anywhere, just its own release and, for a world,
        // the textures it points at. See `buildEntityManifestEntry`.
        const built = await buildEntityManifestEntry(rosterEntry, defaults.pair, signal);
        if (built) {
          entries.push(built.entry);
          releaseRecords.push(...built.releaseRecords);
        } else {
          skipped.push(normalize(rosterEntry.orbiterId) || normalize(rosterEntry.entangledWorldId));
        }
      }
    } catch (error) {
      if ((error as CodedError | null)?.name === 'AbortError') throw error;
      console.warn(
        '[offline] Could not resolve a collection entry for download.',
        rosterEntry?.trackId || rosterEntry?.orbiterId || rosterEntry?.entangledWorldId,
        error,
      );
      // A request that FAILED is a different fact and must not be filed with the permanent ones:
      // treated as un-downloadable, one timed-out hydration would exclude that track from the roster
      // check for good, leaving the collection calling itself complete with no route to ever fetch
      // it.
      failed.push(
        normalize(rosterEntry.trackId)
          || normalize(rosterEntry.orbiterId)
          || normalize(rosterEntry.entangledWorldId),
      );
      failedEntries.push({ ...rosterEntry });
    }
    done += 1;
    onProgress?.(done, downloadable.length);
  }

  // The collection's OWN artwork. It used to be recorded as a URL and nothing else, which read as
  // "we have the cover" and meant "we have a link to the cover" — so every card on the library page
  // drew a broken image the moment there was no connection, which is the only condition that page
  // exists for. A picture that is only a URL is not downloaded.
  const collectionCover = collectionCoverAsset(collection?.coverImage);

  return {
    collectionId: collection.collectionId,
    // What KIND of thing was downloaded. A collection today, and only a collection — but the
    // library page renders one card per downloaded entity and reads this to know what it is
    // looking at, so a track or a world joining later is a new value here rather than a second
    // page. Writing it now costs a field; retrofitting it means every stored entry is untyped.
    kind: 'collection',
    contents: MANIFEST_CONTENTS,
    // The quality this download was ASKED for. Descriptive, never authoritative: what plays and what
    // is released on removal is decided by the entries and by `pinnedKeys`, which are the record of
    // bytes that actually exist. A collection asked for as lossless can hold compressed entries
    // (a track with no lossless variant, or a switch still in flight), and reading this field as if
    // it named the keys would unpin audio that is still being played.
    requestedQuality,
    name: collection?.name ?? null,
    coverImage: collection?.coverImage ?? null,
    // The saved arrangement, kept with the download. Without it an offline boot rebuilt the default
    // stage layout while the same collection online restored the one the person had arranged — the
    // downloaded copy quietly being the worse one.
    layout: collection?.layout ?? null,
    // Its logical key, so the library page can read the BYTES back rather than re-request the URL.
    coverKey: collectionCover?.identity ?? null,
    // Assets that belong to the collection itself rather than to any one of its entries. A second
    // list rather than a fake entry, because an entry means "a stage that plays"; `manifestAssets`
    // walks both.
    assets: [...(collectionCover ? [collectionCover] : []), ...(earthSky ? [earthSky] : []), ...defaults.assets],
    /**
     * The account's fallback orbiter and world, pinned to the versions that were stored. What a file
     * imported from this machine plays with, and what any fallback resolves to — see
     * `offlineDefaultPair.ts`. Null when they could not be read.
     */
    defaultPair: defaults.pair,
    /** Retryable: without the stored pair a local/fallback voice is not fully downloaded. */
    defaultPairUnresolved: defaults.unresolved,
    // Where this reopens. Rebuilt from an allowlist rather than copied from the address the
    // download was started at — see `offlineEntryUrl.ts` for what is dropped and why a room or a
    // host parameter stored here would boot into something that cannot exist.
    entryUrl: buildOfflineEntryUrl(
      collection.collectionId,
      sourceUrl ?? (typeof window !== 'undefined' ? window.location?.href : null),
    ),
    entries,
    releaseKeys: [...releaseRecords, ...defaults.releaseRecords].map((record) => record.key),
    releaseRecords: [...releaseRecords, ...defaults.releaseRecords],
    skippedTrackIds: skipped,
    /** Tracks whose hydration failed this run. Worth retrying, unlike `skippedTrackIds`. */
    failedTrackIds: failed,
    /** Roster data retained so Resume can retry a transient resolution without a live collection read. */
    failedEntries,
  };
}

/** Every distinct asset a manifest needs, de-duplicated by key (two tracks can share a texture). */
/**
 * The collection's own artwork as an asset, or null when there is none. Exported so a download made
 * before covers were kept can be given one later without re-running the whole download.
 */
export function collectionCoverAsset(coverUrl: unknown) {
  const url = normalize(coverUrl);
  if (!url) return null;
  return optional(asset(collectionCoverKey(url), url, 'collection-cover'));
}

/**
 * What quality a stored collection was downloaded at.
 *
 * The COLLECTION's answer, not a tally of its tracks: a lossless download is lossless, and a track
 * that has no lossless variant simply took the other one. Reporting that as a third state made every
 * row arithmetic ("lossless, 40 of 45") for a distinction nobody acts on.
 *
 * Falls back to reading the variant out of an entry's audio key, which is how a collection
 * downloaded before quality existed answers without a migration — those keys have always spelled
 * `:variant:compressed:`.
 */
export function manifestQuality(manifest: ManifestLike | null | undefined) {
  if (manifest?.requestedQuality) return normalizeOfflineQuality(manifest.requestedQuality);
  const identity = manifest?.entries?.[0]?.audio?.[0];
  return identity && String(identity).includes(`:variant:${OFFLINE_QUALITY.LOSSLESS}:`)
    ? OFFLINE_QUALITY.LOSSLESS
    : OFFLINE_QUALITY.COMPRESSED;
}

export function manifestAssets(manifest: ManifestLike | null | undefined) {
  const byKey = new Map();
  // Collection-level assets first — the cover belongs to the collection, not to any entry.
  for (const item of manifest?.assets || []) {
    if (item?.key && !byKey.has(item.key)) byKey.set(item.key, item);
  }
  for (const entry of manifest?.entries || []) {
    for (const item of entry?.assets || []) {
      if (item?.key && !byKey.has(item.key)) byKey.set(item.key, item);
    }
  }
  return [...byKey.values()];
}
