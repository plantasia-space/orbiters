/**
 * @file src/api/mediaGate.ts
 * @description The media gate: private files at permanent `<mediaBase>/private/…`
 * addresses. mycelium checks who may read them, then answers with a link to the file itself
 * (DigitalOcean Spaces).
 *
 * `mediaBase` comes from mycelium's `GET /system/config/client` (`./clientConfig`) and is null while the gate is off
 * (on prod until storage moves there) or the answer has not arrived: every caller then keeps today's API proxy
 * address, so nothing changes. The address grammar is mycelium's
 * (`services/mediaGate/addresses.js`); this file only builds the track-audio one the player and
 * offline downloads construct themselves. Every other private address arrives ready-made in API
 * payloads.
 */

import { getMediaBase } from './clientConfig';
import { getRoomGrantId } from '../room/roomGrant';
import { getCurrentAuthToken } from '../auth/viewerAuth';

/** Is this a media-gate address (needs credentials; the grant rides in its query)? */
export function isGatedMediaUrl(url: string | null | undefined): boolean {
  const mediaBase = getMediaBase();
  if (!url || !mediaBase) return false;
  return String(url).startsWith(`${mediaBase}/private/`);
}

/** Is this a gate address for a track's audio (the player's "stable" URL)? */
export function isGatedTrackAudioUrl(url: string | null | undefined): boolean {
  return isGatedMediaUrl(url) && /\/private\/tracks\/[^/]+\/audio\?/.test(String(url));
}

/**
 * The permanent gate address of a release's audio, or null when the gate is off. Drafts (version
 * < 1) have no release address. Inside a room the grant goes in the address: an <audio> element
 * cannot send the `x-room-grant` header.
 */
export function buildGatedTrackAudioUrl({ trackId, version, variant }: { trackId: string; version: string | number | null; variant: string }): string | null {
  const mediaBase = getMediaBase();
  if (!mediaBase || !trackId || !variant) return null;
  const numericVersion = Number.parseInt(String(version), 10);
  if (!Number.isInteger(numericVersion) || numericVersion < 1) return null;
  const params = new URLSearchParams({ v: String(numericVersion), variant });
  const grant = getRoomGrantId();
  if (grant) params.set('grant', grant);
  return `${mediaBase}/private/tracks/${encodeURIComponent(trackId)}/audio?${params.toString()}`;
}

/** Credentialed fetch; on a refusal (401, 403, 404) retry once with a fresh login token as Bearer. */
async function fetchWithLogin(url: string, init: RequestInit = {}): Promise<Response> {
  const first = await fetch(url, { ...init, credentials: 'include' });
  if (![401, 403, 404].includes(first.status)) return first;
  const token = await getCurrentAuthToken();
  if (!token) return first;
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...init, headers, credentials: 'include' });
}

/** A refusal from the address, carried to the caller (an <audio> element never sees the status). */
export class MediaLinkRefused extends Error {
  readonly status: number;
  constructor(readonly response: Response) {
    super(`media refused: ${response.status}`);
    this.status = response.status;
  }
}

/**
 * Ask an address for the file's link as JSON (`?as=json`), with the login (cookie, then a fresh
 * token): a credentialed request cannot follow the redirect to storage. Nothing is remembered, so
 * the check runs on every ask; the browser still keeps the file under the stable link. The answer
 * is a refusal, the link, or (from an API that still sends the file itself) the bytes.
 */
async function askLink(url: string, init: RequestInit): Promise<{ link: string } | { answer: Response }> {
  const ask = new URL(url);
  ask.searchParams.set('as', 'json');
  // The headers ride along: inside a room the API's own file route reads the grant from a header.
  const answer = await fetchWithLogin(ask.toString(), { cache: 'no-store', signal: init.signal, headers: init.headers });
  if (!answer.ok || !answer.headers.get('content-type')?.includes('application/json')) return { answer };
  const body = (await answer.json().catch(() => null)) as { url?: unknown } | null;
  if (typeof body?.url !== 'string') return { answer: new Response(null, { status: 502 }) };
  return { link: body.url };
}

/**
 * The file's own link, for an <audio> element to read without the login. Null when the API sends
 * the file itself: read the address directly, with the login. Throws `MediaLinkRefused`.
 */
export async function resolveMediaLink(url: string, init: RequestInit = {}): Promise<string | null> {
  const result = await askLink(url, init);
  if ('link' in result) return result.link;
  if (!result.answer.ok) throw new MediaLinkRefused(result.answer);
  await result.answer.body?.cancel();
  return null;
}

/**
 * Fetch a gate address or the API's stable file route with the viewer's login. Both answer with a
 * link, and the file is read from the link without credentials. A refusal comes back as the
 * address's own response, so callers keep reading the status.
 */
export async function fetchGated(url: string, init: RequestInit = {}): Promise<Response> {
  const result = await askLink(url, init);
  if ('answer' in result) return result.answer;
  return fetch(result.link, { ...init, credentials: 'omit' });
}

/**
 * Fetch a media url the API handed us, whatever kind it is: a gate address goes through
 * `fetchGated` (login cookie, then a fresh token); any other url (a signed link, a public CDN file)
 * is a plain fetch, as before. Use this for every file url that comes from an API payload — a bare
 * `fetch` sends no login across origins, and the gate then refuses it (401/403).
 */
export function fetchMedia(url: string, init: RequestInit = {}): Promise<Response> {
  return isGatedMediaUrl(url) ? fetchGated(url, init) : fetch(url, init);
}
