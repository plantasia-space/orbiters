/**
 * The generator models the Latent Generator plays, read from the API (mycelium's model read API), as
 * the Sampler's instruments are (`sampleLibrary.ts`): `GET /models/libraries` lists the published
 * libraries, `GET /models/libraries/builtin/<id>` is one library's manifest, and each model's decoder is
 * `GET /models/files/<hash>`: a short signed URL (asked for as JSON), fetched directly.
 *
 * - A rack names a model by reference, `model:builtin/<library>/<model>`, never a URL.
 * - A decoder never changes under its hash: fetched once, kept on the device in Cache Storage by hash.
 * - A released Orbiter plays the models its release pinned (`modelPins.ts`), not the live manifest: a
 *   later edit of a library never changes it.
 * - A deprecated model (or every model of a deprecated library) is never offered (`pickableModels`), but
 *   an Orbiter that names it keeps playing it. A deleted one's file answers 404: it is gone for this
 *   session (`modelGone`), and the slot plays a replacement (loop.ts `resolveModel`).
 * - The menu's sections (`knownCategories`) come with the index, in order.
 *
 * Main thread only: the decoder worker is handed the bytes.
 */
import { resolveApiBase } from '../../api/httpClient';
import { readDownloadedFile } from '../../offline/downloadedFile';
import { modelKey } from '../../offline/offlineKeys';
import { PLAYED_MODELS_STORE, modelFileUrl, playedModelKey } from '../../offline/orbiterReleaseFiles';
import { onModelPins, pinnedModel } from './modelPins';
import type { VoiceSpec } from '../modules/midi-effects/latentGenerator/v1/voices';

/** What a model makes: percussion, a melody, or several voices from one point (a style's ensemble). */
export type ModelKind = 'drums' | 'melody' | 'voices';

/** One model as a library's manifest lists it (mycelium's `manifestModel`). */
export interface ModelEntry {
  id: string;
  ref: string;
  name: string;
  description?: string;
  tags: string[];
  kind: ModelKind;
  style: string;
  version: string;
  latentDims: 2 | 3;
  steps: number;
  stepsPerBar: number;
  bars: number | null;
  /** Drums: one class per lane, with its GM key. */
  classes?: Array<{ name: string; gmPitch: number }>;
  /** Melody: the token vocabulary (rest, hold, then notes). */
  vocab?: { size: number; rest?: number; hold?: number; note?: string };
  inputs: Record<string, number[]>;
  outputs: Record<string, number[]>;
  /** Melody and voices: what the `mode` input's entries mean (['major', 'minor']). */
  modeInput?: string[];
  /** Voices: every voice it gives, in the model's order (its first is a generator's default). */
  voices?: VoiceSpec[];
  /** Voices: steps the 16th before each beat moves on its lines (−0.333 a triplet feel); null straight. */
  swing?: number | null;
  /** How its outputs become a loop (free-form, read by the module's decoding). */
  decoding: Record<string, unknown>;
  sources: Array<{ source: string; licence: string | null; licenceLabel?: string; windows: number; credit?: string }>;
  file: { hash: string; bytes: number };
  /** A credits file (per-piece credits), when the model has one. */
  credits: { hash: string; bytes: number } | null;
  /** Out of the pickers (its own or its library's); it still plays where named. */
  deprecated?: boolean;
  /** Its menu section (a category's id), when it has one; else it sits under its kind's word. */
  category?: string;
}

/** A section of the model menu, as the index lists them (in order). */
export interface ModelCategory {
  id: string;
  name: string;
  order: number;
}

export interface ModelLibrary {
  v: 1;
  owner: string;
  id: string;
  name: string;
  description: string;
  source: string;
  licence: string;
  url: string;
  version: number;
  deprecated?: boolean;
  models: ModelEntry[];
}

interface ModelIndex {
  v: 1;
  libraries: Array<{ owner: string; id: string; name: string; version: number }>;
  categories?: ModelCategory[];
}

/** A model file the API no longer has (a deleted model): no retry brings it back. */
class ModelGoneError extends Error {
  constructor(readonly hash: string) {
    super('this model was deleted');
    this.name = 'ModelGoneError';
  }
}

/** A model reference, parsed: only the platform's (`builtin`) resolve for now. */
const REF = /^model:(builtin|user)\/([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)(?:@(\d{1,9}))?$/;
/** `version` is set on a released Orbiter's pinned reference (modelPins.ts). */
export function parseModelRef(ref: unknown): { owner: string; library: string; model: string; version?: number } | null {
  const match = REF.exec(String(ref ?? ''));
  return match ? { owner: match[1], library: match[2], model: match[3], ...(match[4] ? { version: Number(match[4]) } : {}) } : null;
}
/** A reference without its release's version: the model's row in the menu. */
export const listedModelRef = (ref: unknown): string => String(ref ?? '').replace(/@\d+$/, '');

function modelsApi(): string {
  const base = resolveApiBase();
  if (!base) throw new Error('no API configured');
  return `${base}/models`;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json() as Promise<T>;
}

let everything: Promise<ModelLibrary[]> | null = null;
let known: readonly ModelLibrary[] = [];
let categories: readonly ModelCategory[] = [];
/** Files the API answered 404 for, this session. */
const gone = new Set<string>();
/** The libraries were read (even if they hold nothing): a model not found then is missing, not loading. */
let loaded = false;
const listeners = new Set<() => void>();
let version = 0;
function changed() {
  version += 1;
  listeners.forEach((listener) => listener());
}
onModelPins(changed);

/** Every published library with its manifest, once a session. A failed read is not kept: the next call asks again. */
export function loadModelLibraries(): Promise<ModelLibrary[]> {
  if (!everything) {
    everything = Promise.resolve()
      .then(() => fetchJson<ModelIndex>(`${modelsApi()}/libraries`))
      .then((index) => Promise.all(index.libraries.filter((l) => l.owner === 'builtin')
        .map((l) => fetchJson<ModelLibrary>(`${modelsApi()}/libraries/builtin/${encodeURIComponent(l.id)}`)))
        .then((libraries) => ({ libraries, sections: Array.isArray(index.categories) ? index.categories : [] })))
      .then(({ libraries, sections }) => {
        known = libraries;
        categories = [...sections].sort((a, b) => a.order - b.order);
        loaded = true;
        changed();
        return libraries;
      });
    everything.catch(() => { everything = null; });
  }
  return everything;
}

/** Whether the libraries have landed (none until `loadModelLibraries` does), and a snapshot version that rises as they do. */
export const modelLibrariesLoaded = () => loaded;
export const modelLibrariesVersion = () => version;
export function onModelLibraries(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Every model there is, in the libraries' order, deprecated ones too (an Orbiter may name one). */
export const knownModels = (): ModelEntry[] => known.flatMap((library) => library.models);
/** A model is offered: neither it nor its library is deprecated, and its file is there. */
const offered = (library: ModelLibrary, model: ModelEntry) => !library.deprecated && !model.deprecated && !gone.has(model.file.hash);
/** The models the menu offers, in the libraries' order. */
export const pickableModels = (): ModelEntry[] => known.flatMap((library) => library.models.filter((m) => offered(library, m)));
/** The menu's sections, in order (none until the libraries land). */
export const knownCategories = (): readonly ModelCategory[] => categories;
/** The API no longer has this file (its model was deleted): it never plays again this session. */
export const modelGone = (hash: string): boolean => gone.has(hash);

/** The model a reference names, if in hand (a release's pin first), with no fetch. */
export function knownModel(ref: unknown): ModelEntry | undefined {
  const pinned = pinnedModel(String(ref));
  if (pinned) return pinned.model as unknown as ModelEntry;
  const parsed = parseModelRef(ref);
  return parsed ? known.find((l) => l.id === parsed.library)?.models.find((m) => m.id === parsed.model) : undefined;
}

/**
 * One file's bytes by hash: the device's own copy first (played before, or a downloaded collection's),
 * else the signed URL as JSON and the file from it (a browser following the API's redirect to private
 * storage would send `Origin: null`, which it refuses).
 */
export async function fetchModelFile(hash: string): Promise<ArrayBuffer> {
  const store = typeof caches === 'undefined' ? null : await caches.open(PLAYED_MODELS_STORE).catch(() => null);
  const key = playedModelKey(hash);
  const hit = (store ? await store.match(key) : undefined) ?? await readDownloadedFile(modelKey(hash));
  if (hit) return hit.arrayBuffer();
  const address = modelFileUrl(hash);
  if (!address) throw new Error('no API configured');
  const answer = await fetch(address, { headers: { Accept: 'application/json' } });
  const body = await answer.json().catch(() => null) as { url?: string; message?: string } | null;
  // Only the API's own answer that the file isn't there means deleted (a proxy's 404 is a retry).
  if (answer.status === 404 && body?.message === 'no such model file') {
    gone.add(hash);
    changed();
    throw new ModelGoneError(hash);
  }
  if (!answer.ok || !body?.url) throw new Error(`${answer.status} ${answer.statusText}`);
  const { url } = body as { url: string };
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  const bytes = await response.arrayBuffer();
  if (store) void store.put(key, new Response(bytes.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } })).catch(() => {});
  return bytes;
}
