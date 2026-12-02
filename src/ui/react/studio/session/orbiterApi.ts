/**
 * @file src/ui/react/studio/session/orbiterApi.ts
 * @description The API calls behind the Studio: read, save and release the Orbiter, check a name,
 * search the viewer's audio (and, for play, the public audios), the worlds and the people to share with, draw a name or a cover from
 * the libraries, upload a cropped cover, and read the assistant's knowledge pages. Every call goes straight to the platform API with the
 * viewer's auth (`resolveViewerAuth`), the same transport the rest of the app uses. Orbiters,
 * tracks, worlds and people come back in the Studio's shapes, mapped by orbiterRecord.ts; the
 * library draws and the upload read their own small answers here.
 */
import { pictureCheckPending, uploadViaSignedUrl, waitForPictureCheck } from 'entangled-worlds-orbiters-shared/uploads';
import type { PictureCheckOutcome } from 'entangled-worlds-orbiters-shared/uploads';

import { fetchJsonFromApi } from '../../../../api/httpClient';
import { resolveViewerAuth } from '../../../../auth/viewerAuth';
import { firstString, toPerson, toTrackEntity, toWorldEntity } from './orbiterRecord';
import type { RawOrbiter, RawTrack, RawUser, RawWorld, ReleaseLoad } from './orbiterRecord';
import type { EntityRef, StudioPerson } from './studioSession';
import type { ReleaseProgramsRequest } from '../release/releasePrograms';

/** An answer's message, when the API words one. */
type Worded = { message?: string } | null;

/** An API answer that was not 2xx. `status` lets callers tell "taken" (409) from "broken". */
export class ApiError extends Error {
  declare status: number | null;
  declare body: unknown;

  constructor(message: string, { status, body }: { status?: number; body?: unknown } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status ?? null;
    this.body = body ?? null;
  }
}

/**
 * One authenticated JSON call. Throws `ApiError` on a non-2xx answer.
 * `T`: the answer's shape, as the caller reads it (unchecked: the API's word).
 */
export async function apiJson<T = unknown>(
  path: string,
  { method = 'GET', body, signal, auth = true }: { method?: string; body?: unknown; signal?: AbortSignal; auth?: boolean } = {},
): Promise<T> {
  const { authToken } = auth ? await resolveViewerAuth() : { authToken: null };
  const res = await fetchJsonFromApi(path, { method, body, signal, authToken });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError((data as Worded)?.message || `${method} ${path} failed (${res.status})`, { status: res.status, body: data });
  }
  return data as T;
}

const enc = encodeURIComponent;

/**
 * Orchidea's platform tools' `request` (search, the person's library, stars, collections…): their
 * `/v1/...` paths straight to the API with the viewer's auth, as every call here. A refusal comes
 * back as an answer (the tools read its body); a request that never reached the API throws.
 * @param path `/v1/...`, query included
 */
export async function platformRequest(
  path: string,
  { method = 'GET', body, headers }: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const { authToken } = await resolveViewerAuth();
  const res = await fetchJsonFromApi(path.replace(/^\/v1(?=\/)/, ''), { method, body, headers, authToken });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

/**
 * @returns the `orbiter` of the read
 */
export async function fetchOrbiter(orbiterId: string, { signal }: { signal?: AbortSignal } = {}): Promise<RawOrbiter & { orbiterId: string }> {
  const data = await apiJson<{ orbiter?: RawOrbiter & { orbiterId: string }; message?: string } | null>(`/orbiters/${enc(orbiterId)}`, { signal });
  if (!data?.orbiter) throw new ApiError(data?.message || 'Orbiter not available', { status: 409, body: data });
  return data.orbiter;
}

/**
 */
export function patchOrbiter(orbiterId: string, patch: Record<string, unknown>): Promise<unknown> {
  return apiJson(`/orbiters/${enc(orbiterId)}`, { method: 'PATCH', body: patch });
}

/**
 * Whether another Orbiter already uses this name (case-insensitive) or it is protected.
 */
export async function checkOrbiterName(
  name: string,
  { excludeId, signal }: { excludeId?: string; signal?: AbortSignal } = {},
): Promise<{ available: boolean; reason: 'taken' | 'protected' | null }> {
  const q = new URLSearchParams({ name });
  if (excludeId) q.set('excludeId', excludeId);
  try {
    await apiJson(`/orbiters/check-name?${q}`, { signal, auth: false });
    return { available: true, reason: null };
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      return { available: false, reason: (err.body as { protected?: unknown } | null)?.protected ? 'protected' : 'taken' };
    }
    throw err;
  }
}


const present = (list: (EntityRef | null)[]): EntityRef[] => list.filter(Boolean) as EntityRef[];

/** A search answer: the rows under `search` (a query), `suggested` (none), or at the top. */
type SearchPayload = {
  search?: Record<string, unknown> | null;
  suggested?: Record<string, unknown> | null;
  [key: string]: unknown;
} | null;

/** `T`: what a row is, as the caller reads it. */
function rows<T>(payload: SearchPayload, key: string): T[] {
  const list = payload?.search?.[key] ?? payload?.suggested?.[key] ?? payload?.[key];
  return Array.isArray(list) ? list : [];
}

/**
 * One audio search, as picker rows. With a query the API answers `search.tracks`, without one
 * `suggested.tracks`; `rows` reads either.
 */
async function searchTracks(query: string, scope: Record<string, string>, signal?: AbortSignal): Promise<EntityRef[]> {
  const q = new URLSearchParams({ ...scope, limit: '20' });
  if (query) q.set('q', query);
  const data = await apiJson<SearchPayload>(`/tracks/search?${q}`, { signal });
  return present(rows<RawTrack>(data, 'tracks').map(toTrackEntity));
}

/**
 * The viewer's own audio.
 */
export function searchMyTracks(query: string, { signal }: { signal?: AbortSignal } = {}): Promise<EntityRef[]> {
  return searchTracks(query, { me: 'true' }, signal);
}

/**
 * The audios anyone may play: the public ones, plus the viewer's own when signed in. Play's audio
 * search reads this one, so it also answers a visitor who is not signed in.
 */
export function searchAudios(query: string, { signal }: { signal?: AbortSignal } = {}): Promise<EntityRef[]> {
  return searchTracks(query, {}, signal);
}

/**
 * The worlds the viewer owns or may publish or edit.
 */
export async function searchWorlds(query: string, { signal }: { signal?: AbortSignal } = {}): Promise<EntityRef[]> {
  const q = new URLSearchParams({ limit: '20', me: 'true', publisher: 'true', editor: 'true' });
  if (query) q.set('q', query);
  const data = await apiJson<SearchPayload>(`/entangled-worlds/search?${q}`, { signal });
  return present(rows<RawWorld>(data, 'worlds').map(toWorldEntity));
}

const DRAW_TRIES = 5;

/** A random draw from the image library: its plates, each with its images by size. */
interface LibraryImages {
  items?: Array<{
    originalUrl?: unknown;
    reference?: unknown;
    images?: Record<string, { original?: unknown; mid?: unknown } | null> | null;
  } | null>;
}

/**
 * A random plate from the image library for a kingdom, as a URL the cropper can load. A random draw
 * can land on a plate with no usable image, so it retries a few times before giving up.
 * @param kingdom plantae | fungi | animalia
 */
export async function drawLibraryCover(kingdom: string, { signal }: { signal?: AbortSignal } = {}): Promise<{ url: string; reference: string | null }> {
  const q = new URLSearchParams({ album: kingdom, random: 'true', limit: '1', fields: 'images', imageSize: 'mid' });
  for (let i = 0; i < DRAW_TRIES; i++) {
    const data = await apiJson<LibraryImages | null>(`/regenerate/image-assets?${q}`, { signal, auth: false });
    const item = data?.items?.[0];
    const entries = Object.values(item?.images ?? {});
    const url = firstString(item?.originalUrl, ...entries.map((e) => e?.original), ...entries.map((e) => e?.mid));
    if (url) return { url, reference: firstString(item?.reference) };
  }
  throw new Error('No library image available');
}

/**
 * Upload a cropped cover and make it the Orbiter's square cover (`images['square-cover']`). The API
 * writes it to the Orbiter as soon as the upload completes and queues its thumbnails.
 */
export async function uploadOrbiterCover(
  orbiterId: string,
  file: File,
  { onProgress, signal }: { onProgress?: (p: number) => void; signal?: AbortSignal } = {},
): Promise<{ key: string; previewUrl: string | null; checkPending: boolean }> {
  // The slug goes with both calls: it is a folder of the image's key (`…/image/square/cover/<id>.webp`).
  // The thumbnails are only made for a key that has it, and each upload gets a key of its own.
  const entity = { entityType: 'orbiter', entityId: orbiterId, fileType: 'image', variant: 'square', slug: 'cover' };
  const { key, completed } = await uploadViaSignedUrl({
    fetchJson: (path, init) => apiJson(path, init),
    file,
    init: { ...entity, fileName: file.name, mimeType: file.type, sizeBytes: file.size },
    complete: entity,
    onProgress,
    signal,
  });
  return {
    key,
    previewUrl: firstString((completed as { previewURL?: unknown } | null)?.previewURL),
    // The cover is kept once its safety check passes (1–3 s); see waitForCoverCheck.
    checkPending: pictureCheckPending(completed),
  };
}

/** how the safety check of an uploaded cover went (refused: what it flagged). */
export function waitForCoverCheck(orbiterId: string, key: string, signal?: AbortSignal): Promise<PictureCheckOutcome> {
  return waitForPictureCheck({
    getJson: (path, init) => apiJson(path, { signal: init?.signal }),
    entityType: 'orbiter',
    entityId: orbiterId,
    imagesKey: 'square-cover',
    key,
    signal,
  });
}

const LANG3: Readonly<Record<string, string>> = { en: 'eng', es: 'spa', de: 'deu', fr: 'fra', it: 'ita', pt: 'por', nl: 'nld' };

/** A `/regenerate/col-taxa` item: its names, any of them missing. */
interface RawTaxon {
  scientificName?: unknown;
  name?: unknown;
  vernaculars?: Array<{ name?: unknown; language?: unknown } | null> | null;
}

/**
 * A taxon's name as an Orbiter name: a common name in the viewer's language when the catalogue has
 * one, else any common name, else the scientific name — folded to the characters an Orbiter name
 * allows and cut to its length at a word boundary.
 * @param taxon a `/regenerate/col-taxa` item
 * @param lang e.g. navigator.language
 */
export function taxonToOrbiterName(taxon: RawTaxon | null | undefined, lang: string, maxLength: number): string {
  const vernaculars = Array.isArray(taxon?.vernaculars) ? taxon.vernaculars : [];
  const two = String(lang || '').toLowerCase().slice(0, 2);
  const wanted = [two, LANG3[two]].filter(Boolean);
  const local = vernaculars.find((v) => wanted.some((w) => String(v?.language || '').toLowerCase().startsWith(w)));
  const any = vernaculars[Math.floor(Math.random() * vernaculars.length)];
  const raw = firstString(local?.name, any?.name, taxon?.scientificName, taxon?.name) ?? '';
  const folded = raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‐‑‒–—―]/g, '-')
    .replace(/[^A-Za-z0-9 _-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (folded.length <= maxLength) return folded;
  const cut = folded.slice(0, maxLength + 1);
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : folded.slice(0, maxLength)).trim();
}

/** Drawn taxa not yet used, per kingdom: one request serves several names. */
const taxaQueue = new Map<string, RawTaxon[]>();

/**
 * A name drawn from the Catalogue of Life for a kingdom.
 * @param kingdom plantae | fungi | animalia
 */
export async function drawOrbiterName(
  kingdom: string,
  { lang, maxLength, signal }: { lang: string; maxLength: number; signal?: AbortSignal },
): Promise<string> {
  for (let i = 0; i < DRAW_TRIES; i++) {
    let queue = taxaQueue.get(kingdom);
    if (!queue?.length) {
      const q = new URLSearchParams({ kingdom, limit: '10' });
      const data = await apiJson<{ items?: RawTaxon[] } | null>(`/regenerate/col-taxa?${q}`, { signal, auth: false });
      queue = (Array.isArray(data?.items) ? data.items : []).sort(() => Math.random() - 0.5);
      if (!queue.length) break;
      taxaQueue.set(kingdom, queue);
    }
    const name = taxonToOrbiterName(queue.shift(), lang, maxLength);
    if (name) return name;
  }
  throw new Error('No name available');
}

/**
 * Release the Orbiter as it is stored: the API snapshots it as the next release version and marks
 * it complete. It refuses an Orbiter without a name (409) and anyone but the owner or a publisher.
 * With `programs`, it also compiles the Orbiter's note heads for play mode, after the release is
 * saved (the release never waits for that, and plays without them until they are there). `load` is
 * the load meter's reading of the rack: the release keeps it, for its cards.
 */
export function finalizeOrbiter(orbiterId: string, programs: ReleaseProgramsRequest | null = null, load: ReleaseLoad | null = null): Promise<unknown> {
  return apiJson(`/orbiters/${enc(orbiterId)}/finalize`, { method: 'POST', body: { ...(programs ? { programs } : {}), ...(load ? { load } : {}) } });
}

/**
 * xPlorers matching a query; an empty query asks for suggestions.
 */
export async function searchPeople(
  query: string,
  { signal }: { signal?: AbortSignal } = {},
): Promise<{ results: StudioPerson[] } | { suggested: StudioPerson[] }> {
  // Nobody is offered themselves: an editor could otherwise re-role their own access.
  type Users = { users?: RawUser[] | null } | null;
  const data = await apiJson<{ search?: Users; suggested?: Users } | null>(
    `/users/search-users?${new URLSearchParams({ q: query, excludeSelf: '1' })}`,
    { signal },
  );
  const people = (list: RawUser[] | null | undefined): StudioPerson[] =>
    (Array.isArray(list) ? list.map(toPerson).filter(Boolean) : []) as StudioPerson[];
  return query
    ? { results: people(data?.search?.users) }
    : { suggested: people(data?.suggested?.users ?? data?.search?.users) };
}

let licencesState: Promise<boolean> | null = null;
/**
 * Whether Orbiters take a licence yet (the platform switches it on once every kind of work does).
 * Read once and shared; false when it cannot be read.
 */
export function fetchLicencesEnabled(): Promise<boolean> {
  if (!licencesState) {
    licencesState = apiJson<{ enabled?: unknown } | null>('/licences/state')
      .then((data) => data?.enabled === true)
      .catch(() => {
        licencesState = null;
        return false;
      });
  }
  return licencesState;
}
