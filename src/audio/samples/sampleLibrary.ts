/**
 * The sample libraries the Sampler plays from, read from the API (mycelium's sample read API):
 * `GET /samples/libraries` lists the published libraries, `GET /samples/libraries/builtin/<id>` is
 * one library's manifest, and each sample is `GET /samples/files/<hash>`: a short signed URL (asked
 * for as JSON), fetched directly. The app never knows where the files are stored.
 *
 * - A rack names an instrument by id, `builtin:<library>/<instrument>`, never a URL: moving storage
 *   never touches a saved rack.
 * - Samples never change (a new sound is a new hash), so they are fetched once and kept on the device
 *   in Cache Storage keyed by hash (the signed URL changes, the hash doesn't); a manifest is fetched
 *   once a session.
 * - A released Orbiter plays the instruments its release pinned (samplePins.ts), not the live
 *   manifest: a later edit of a library never changes it.
 * - Decoded at the audio context's rate, so every zone plays at ratio 1 against its root.
 * - What the voice needs to build its node (the size) comes from the manifest, before any sample.
 *
 * Main thread only. Every peer of a room loads the same instrument from the reference it already has.
 */
import { resolveApiBase } from '../../api/httpClient';
import { MAX_ZONE_SECONDS, samplesFloats } from '../modules/engines/faust/samplesProcessor';
import type { Keymap } from '../notes/keyNames';
import type { ZoneData } from './instrumentData';
import { parseInstrumentRef, pinnedInstrument } from './samplePins';
import { readDownloadedFile } from '../../offline/downloadedFile';
import { sampleKey } from '../../offline/offlineKeys';
import { PLAYED_SAMPLES_STORE, playedSampleKey, sampleFileUrl } from '../../offline/orbiterReleaseFiles';

/** A zone as a library's manifest lists it. */
export interface LibraryZone {
  /** The sample's content hash. */
  sample: string;
  lokey: number;
  hikey: number;
  root: number;
  lovel: number;
  hivel: number;
  rr: number;
  rrCount: number;
  gain: number;
  frames: number;
  rate: number;
  source: string;
  licence: string;
}

export interface LibraryInstrument {
  id: string;
  name: string;
  /** What it was cut from, in the source library's words. */
  from: string;
  tags: string[];
  channels: number;
  zones: LibraryZone[];
  /** Decoded at 48 kHz, float32. */
  bytes: number;
  layers: number;
  roundRobins: number;
  keymap: Keymap;
  /** Values the instrument wants with it (the kit plays one-shot). */
  preset?: Record<string, string | number>;
}

export interface Library {
  v: 1;
  /** `builtin` for the platform's libraries. */
  owner: string;
  id: string;
  name: string;
  source: string;
  licence: string;
  url: string;
  /** Rises on every publish. */
  version: number;
  instruments: LibraryInstrument[];
}

export interface LibraryIndex {
  v: 1;
  libraries: Array<{ owner: string; id: string; name: string; licence: string; version: number; instruments: Array<{ id: string; name: string; tags: string[] }> }>;
}

export { parseInstrumentRef, type InstrumentRef } from './samplePins';
export const instrumentRef = (library: string, instrument: string) => `builtin:${library}/${instrument}`;

/** Each zone's peaks, for a screen: the main thread keeps them, so a screen never reads the worklet. */
export interface ZonePeaks {
  /** Max |x| per bucket, 0 … 1 after the zone's gain is left out (the shape, not the level). */
  peaks: Float32Array;
  seconds: number;
}

/** A loaded instrument: its zones at the context's rate, ready for the node, and their peaks. */
export interface LoadedInstrument {
  ref: string;
  entry: LibraryInstrument;
  zones: ZoneData[];
  peaks: ZonePeaks[];
  rate: number;
}

const PEAK_BUCKETS = 256;
const STORE = PLAYED_SAMPLES_STORE;
/** Files fetched at once. */
const PARALLEL = 6;

/** The sample read API, under the app's API base. */
function samplesApi(): string {
  const base = resolveApiBase();
  if (!base) throw new Error('no API configured');
  return `${base}/samples`;
}

let index: Promise<LibraryIndex> | null = null;
const libraries = new Map<string, Promise<Library>>();
/** Libraries in hand, for what reads them synchronously (the key names). */
const known = new Map<string, Library>();
const listeners = new Set<() => void>();
/** Rises as libraries arrive: a snapshot for what re-reads them (useSyncExternalStore). */
let arrivals = 0;
export const librariesVersion = () => arrivals;

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json() as Promise<T>;
}

/** The libraries there are. A failed fetch is not kept: the next call asks again. */
export function loadIndex(): Promise<LibraryIndex> {
  if (!index) {
    index = Promise.resolve().then(() => fetchJson<LibraryIndex>(`${samplesApi()}/libraries`));
    index.catch(() => { index = null; });
  }
  return index;
}

export function loadLibrary(id: string): Promise<Library> {
  let pending = libraries.get(id);
  if (!pending) {
    pending = Promise.resolve().then(() => fetchJson<Library>(`${samplesApi()}/libraries/builtin/${encodeURIComponent(id)}`)).then((library) => {
      known.set(id, library);
      arrivals += 1;
      listeners.forEach((listener) => listener());
      return library;
    });
    libraries.set(id, pending);
    pending.catch(() => libraries.delete(id));
  }
  return pending;
}

/** The instrument a reference names, or a thrown reason. */
export async function instrumentEntry(ref: string): Promise<LibraryInstrument> {
  const parsed = parseInstrumentRef(ref);
  if (!parsed) throw new Error(`not an instrument: ${ref}`);
  const pinned = pinnedInstrument(ref);
  if (pinned) return pinned.instrument as unknown as LibraryInstrument;
  const library = await loadLibrary(parsed.library);
  const entry = library.instruments.find((instrument) => instrument.id === parsed.instrument);
  if (!entry) throw new Error(`no ${parsed.instrument} in ${library.name}`);
  return entry;
}

/** The instrument, if its library is already in hand (no fetch): what the key names read. */
export function knownInstrument(ref: string): LibraryInstrument | undefined {
  const pinned = pinnedInstrument(ref);
  if (pinned) return pinned.instrument as unknown as LibraryInstrument;
  const parsed = parseInstrumentRef(ref);
  return parsed ? known.get(parsed.library)?.instruments.find((instrument) => instrument.id === parsed.instrument) : undefined;
}

/** Called when a library arrives (what reads `knownInstrument` reads again). */
export function onLibraries(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Frames the zones take at `rate` (the context's): each one's own frames, resampled, rounded up. */
const framesAt = (zone: LibraryZone, rate: number) => Math.ceil((zone.frames * rate) / zone.rate) + 2;

/** The floats a node needs to hold this instrument at `rate`. */
export const instrumentFloats = (entry: LibraryInstrument, rate: number) =>
  samplesFloats(entry.zones.reduce((sum, zone) => sum + framesAt(zone, rate), 0));

/** The most any built-in instrument may hold (24 MB at 48 kHz): a node built while the manifest can't be read. */
export const BUDGET_FLOATS = samplesFloats((24 * 1024 * 1024) / 4);

/** How long the longest zone sounds at its root, seconds: how long a one-shot voice can stay busy. */
export const longestZoneSeconds = (entry: LibraryInstrument) =>
  Math.min(MAX_ZONE_SECONDS, Math.max(0, ...entry.zones.map((zone) => zone.frames / zone.rate)));

/**
 * One sample's file. Kept copies first — the Sampler's own store, then a downloaded collection's: a
 * sample never changes under its hash. `fresh` skips them, for a kept copy that would not decode.
 */
async function fetchSample(hash: string, { fresh = false } = {}): Promise<{ bytes: ArrayBuffer; kept: boolean }> {
  try {
    const store = typeof caches === 'undefined' ? null : await caches.open(STORE);
    const key = playedSampleKey(hash);
    if (!fresh) {
      const hit = (store ? await store.match(key) : undefined) ?? await readDownloadedFile(sampleKey(hash));
      if (hit) return { bytes: await hit.arrayBuffer(), kept: true };
    }
    // The signed URL as JSON, then the file from it: a browser following the API's redirect to the
    // storage origin would send `Origin: null`, which private storage refuses.
    const address = sampleFileUrl(hash);
    if (!address) throw new Error('no API configured');
    const { url } = await fetchJson<{ url: string }>(address);
    const response = await fetch(url, { credentials: 'omit' });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    const bytes = await response.arrayBuffer();
    if (store) void store.put(key, new Response(bytes.slice(0), { headers: { 'Content-Type': 'audio/flac' } })).catch(() => {});
    return { bytes, kept: false };
  } catch (error) {
    throw new Error(`a sample didn't arrive (${error instanceof Error ? error.message : String(error)})`);
  }
}

function peaksOf(data: Float32Array, rate: number): ZonePeaks {
  const peaks = new Float32Array(PEAK_BUCKETS);
  const per = Math.max(1, data.length / PEAK_BUCKETS);
  let top = 0;
  for (let b = 0; b < PEAK_BUCKETS; b += 1) {
    let max = 0;
    for (let i = Math.floor(b * per), end = Math.min(data.length, Math.floor((b + 1) * per)); i < end; i += 1) max = Math.max(max, Math.abs(data[i]));
    peaks[b] = max;
    top = Math.max(top, max);
  }
  if (top > 0) for (let b = 0; b < PEAK_BUCKETS; b += 1) peaks[b] /= top;
  return { peaks, seconds: data.length / rate };
}

/**
 * Fetch and decode every zone of an instrument at `rate`. `onProgress` hears 0 … 1 as files land.
 * Rejects with a short reason a person can read.
 */
export async function loadInstrument(ref: string, rate: number, onProgress?: (done: number) => void): Promise<LoadedInstrument> {
  const parsed = parseInstrumentRef(ref);
  if (!parsed) throw new Error(`not an instrument: ${ref}`);
  const entry = await instrumentEntry(ref);
  const decoder = new OfflineAudioContext(1, 1, rate);
  const decoded: Float32Array[] = new Array(entry.zones.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < entry.zones.length) {
      const i = next;
      next += 1;
      const hash = entry.zones[i].sample;
      const first = await fetchSample(hash);
      // A kept copy that will not decode is not the sample: ask for it again rather than fail on it forever.
      const buffer = await decoder.decodeAudioData(first.bytes).catch(async () => {
        if (!first.kept) throw new Error('a sample couldn\'t be decoded');
        return decoder.decodeAudioData((await fetchSample(hash, { fresh: true })).bytes)
          .catch(() => { throw new Error('a sample couldn\'t be decoded'); });
      });
      decoded[i] = buffer.getChannelData(0);
      done += 1;
      onProgress?.(done / entry.zones.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, entry.zones.length) }, worker));
  const zones = entry.zones.map((zone, i): ZoneData => ({
    lokey: zone.lokey, hikey: zone.hikey, lovel: zone.lovel, hivel: zone.hivel, root: zone.root, gain: zone.gain, rr: zone.rr, audio: decoded[i],
  }));
  return { ref, entry, zones, peaks: decoded.map((data) => peaksOf(data, rate)), rate };
}
