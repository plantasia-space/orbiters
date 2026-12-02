/**
 * @file src/offline/pinnedAssetRoute.ts
 * @description Answering for a downloaded asset's REAL url.
 *
 * The bug this closes: a download pins world textures, waveforms and covers under logical keys
 * (`offlineKeys.ts`) and nothing read them back. The renderer starts from the remote URL the release
 * named and so does the waveform, so with no network a fully downloaded collection fetched nothing
 * and drew no planet.
 *
 * Substituting a `blob:` URL where those URLs are resolved was tried and reverted: the world and
 * moons managers take the value as `textureUrl` and re-resolve it against the herbarium base, which
 * produces `https://…herbarium…/blob:https://local…` and a 403. A URL in that position is PLUMBING,
 * not an address — so the answer has to come from underneath, for the real url, which is what a
 * service worker is for.
 *
 * Lives here rather than inside `src/sw.ts` so it can be tested without a worker: everything below
 * takes its cache, its index and its `fetch` as arguments, and `sw.ts` only wires them to the real
 * ones.
 *
 * ## Exact live identity first; URL-only fallback only after network failure
 *
 * A controlled page announces the exact logical cache key selected by its live release metadata.
 * That key is cache-first. A different release reusing the same URL has a different key, so its old
 * bytes cannot win. After a worker restart the first request waits briefly for the page to restore
 * its bindings; a missing or conflicting release identity is never guessed. Assets for which the
 * backend supplies no publication identity (sky files, collection cover) remain network-first
 * and use the URL index only after failure.
 *
 * ## Why the matcher is coarse and the handler does the work
 *
 * Workbox matches routes SYNCHRONOUSLY (`Router.findMatchingRoute`), and it warns about an async
 * matcher for a reason worth writing down: a promise is truthy, so an async matcher matches every
 * request and hands the handler a Promise where it expected `params`. Looking the URL up in the
 * matcher is therefore not available — the lookup needs a store read.
 *
 * So the matcher asks the only question it can answer without one (is this a cross-origin GET) and
 * the handler decides. That costs nothing on the happy path: a request that succeeds is returned
 * without the index ever being read, and the store is consulted only after something has already
 * failed.
 */

import { readPinnedAssetIndex } from './offlineAssetIndex';

/**
 * How stale the index may be before a MISS is allowed to rebuild it.
 *
 * A miss is the only thing that can reveal the index is behind. Offline, a page can fail a great
 * many requests in a row and most of them are not downloaded assets, so rebuilding on every miss
 * would mean a store read per failure. The throttle bounds that. The window only matters when
 * something is downloaded and then immediately needed offline, and the page closes that gap directly
 * by posting `LIBRARY_CHANGED_MESSAGE` when a download settles.
 */
export const INDEX_MAX_AGE_MS = 30_000;

/** The parts of a request this route reads; Workbox hands it the whole `Request`. */
export type RouteRequest = Pick<Request, 'method' | 'url'> & Partial<Pick<Request, 'mode'>>;

/**
 * Build the route.
 *
 * @param {object} deps
 * @param {() => Promise<Cache>} deps.openBucket the cache holding the downloaded bytes
 * @param {() => Promise<Map<string,string[]>>} [deps.readIndex] remote url → cache request urls
 * @param {typeof fetch} [deps.fetch]
 * @param {() => number} [deps.now]
 * @returns {{ match: Function, handler: Function, invalidate: () => void,
 *   replaceClientBindings: Function, clearClientBindings: Function }}
 */
export function createPinnedAssetRoute({
  openBucket,
  readIndex = readPinnedAssetIndex,
  fetch: fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  requestBindings = () => {},
  bindingRestoreTimeoutMs = 1_000,
}: {
  openBucket: () => Promise<Pick<Cache, 'match'>>;
  readIndex?: () => Promise<unknown>;
  fetch?: (...args: Parameters<typeof fetch>) => Promise<Response>;
  now?: () => number;
  requestBindings?: (clientId: string) => void;
  bindingRestoreTimeoutMs?: number;
}) {
  /** Exact URL → cache-key choices announced by each controlled page. */
  const clientBindings = new Map<string, Map<string, string[]>>();
  const requestedClients = new Set<string>();
  const bindingWaiters = new Map<string, { promise: Promise<void>; resolve: () => void }>();
  /**
   * The address book, in memory. Rebuilt from the stored manifests, which are the only record of
   * what was downloaded — this holds no opinion of its own, so there is nothing here to fall out of
   * step with the library. A worker is evicted and restarted freely, which is exactly the right
   * lifetime for a cache of something durable.
   */
  let index: Map<string, string[]> | null = null;
  let inFlight: Promise<Map<string, string[]>> | null = null;
  let builtAt = 0;
  /**
   * Bumped whenever what is downloaded has changed. A read that was already running when that
   * happened took its snapshot BEFORE the change, so installing its result would put a pre-download
   * map back in place and stamp it fresh — and the next thirty seconds would miss the very asset the
   * message was sent to announce. The generation is captured when a read starts and checked when it
   * lands; a read from a previous generation is simply dropped.
   */
  let generation = 0;

  /**
   * Replace one page's complete binding set. A URL with more than one key is deliberately kept as
   * a conflict: two live releases in one page asking for the same real URL cannot be distinguished
   * at fetch time, so the route must use the network rather than choose one.
   */
  function replaceClientBindings(clientId: unknown, bindings: { url?: unknown; keys?: unknown[] }[] | null | undefined) {
    const id = typeof clientId === 'string' ? clientId.trim() : '';
    if (!id) return;
    const byUrl = new Map<string, string[]>();
    for (const binding of bindings || []) {
      const url = typeof binding?.url === 'string' ? binding.url.trim() : '';
      if (!url) continue;
      const keys = [...new Set(
        (binding?.keys || []).filter((key): key is string => typeof key === 'string' && Boolean(key.trim())).map((key) => key.trim()),
      )];
      if (Array.isArray(binding?.keys)) byUrl.set(url, keys);
    }
    clientBindings.set(id, byUrl);
    requestedClients.delete(id);
    bindingWaiters.get(id)?.resolve();
    bindingWaiters.delete(id);
  }

  function clearClientBindings(clientId: string) {
    if (typeof clientId === 'string') clientBindings.delete(clientId);
    requestedClients.delete(clientId);
    bindingWaiters.get(clientId)?.resolve();
    bindingWaiters.delete(clientId);
  }

  function retainClientBindings(clientIds: Iterable<string> | null | undefined) {
    const active = new Set<string>(clientIds || []);
    for (const clientId of clientBindings.keys()) {
      if (!active.has(clientId)) clearClientBindings(clientId);
    }
    for (const clientId of requestedClients) {
      if (!active.has(clientId)) clearClientBindings(clientId);
    }
  }

  async function restoreClientBindings(clientId: string) {
    if (!clientId || clientBindings.has(clientId)) return;
    let waiter = bindingWaiters.get(clientId);
    if (!waiter) {
      let resolve: () => void = () => {};
      const promise = new Promise<void>((done) => { resolve = done; });
      waiter = { promise, resolve };
      bindingWaiters.set(clientId, waiter);
      requestedClients.add(clientId);
      try {
        requestBindings(clientId);
      } catch {
        resolve();
      }
      setTimeout(() => {
        if (bindingWaiters.get(clientId) !== waiter) return;
        bindingWaiters.delete(clientId);
        requestedClients.delete(clientId);
        resolve();
      }, bindingRestoreTimeoutMs);
    }
    await waiter.promise;
  }

  function exactKeyFor(clientId: string, href: string): string | null {
    const keys = clientBindings.get(clientId)?.get(href);
    return keys?.length === 1 ? keys[0] : null;
  }

  function hasBindingFor(clientId: string, href: string): boolean {
    return clientBindings.get(clientId)?.has(href) === true;
  }

  /**
   * Start a read, and install its result only if it is still the current one.
   *
   * A FAILED read installs an empty map rather than leaving nothing held, which looks wrong and is
   * not: leaving nothing held means the next request reads again, and offline — where a store that
   * will not open is exactly the kind of thing that happens — that is one IndexedDB open per failed
   * request with no ceiling. Installing the failure puts it behind the same staleness window as a
   * success, so the cost of a broken store is one read every thirty seconds.
   */
  function read(): Promise<Map<string, string[]>> {
    const startedAt = generation;
    return Promise.resolve()
      .then(readIndex)
      .then((built) => (built instanceof Map ? (built as Map<string, string[]>) : new Map<string, string[]>()))
      .catch(() => new Map<string, string[]>())
      .then((map) => {
        if (startedAt === generation) {
          index = map;
          builtAt = now();
          inFlight = null;
        }
        return map;
      });
  }

  /** Discard what is held and abandon any read in flight. What the page's message calls. */
  function invalidate() {
    index = null;
    builtAt = 0;
    inFlight = null;
    generation += 1;
  }

  async function load() {
    if (index) return index;
    // Assigned before any await, so concurrent callers join one read rather than starting several.
    if (!inFlight) inFlight = read();
    return inFlight;
  }

  /**
   * Re-read because a lookup missed against a stale index.
   *
   * Coalesced, and that is the whole point of it being separate from {@link invalidate}: offline, a
   * page boot fails a burst of cross-origin requests at once — fonts, analytics, an icon that is not
   * in the icon cache — and every one of them misses. Each calling `invalidate()` and then `load()`
   * opened its own IndexedDB read: one build plus twenty concurrent misses measured twenty-one reads.
   * A read already running IS the refresh, so they wait on it instead.
   */
  async function refresh() {
    if (inFlight) return inFlight;
    index = null;
    builtAt = 0;
    generation += 1;
    inFlight = read();
    return inFlight;
  }

  /**
   * Every cache entry this URL's bytes may be under, newest knowledge first. Re-reads once on a miss
   * against a stale index, which is what makes a collection downloaded in another tab visible here
   * without anybody reloading.
   */
  async function pinnedKeysFor(href: string): Promise<string[]> {
    const current = await load();
    const hit = current.get(href);
    if (hit?.length) return hit;
    if (now() - builtAt < INDEX_MAX_AGE_MS) return [];
    const fresh = await refresh();
    return fresh.get(href) || [];
  }

  /**
   * The downloaded bytes for this URL, or null.
   *
   * A URL-only lookup is safe only when the manifests name one logical identity. More than one key
   * means releases reused the URL; without a page binding there is no correct way to pick one.
   */
  async function downloadedCopy(href: string): Promise<Response | null> {
    const keys = await pinnedKeysFor(href);
    if (keys.length !== 1) return null;
    const bucket = await openBucket();
    return (await bucket.match(keys[0])) || null;
  }

  /**
   * Synchronous, as Workbox requires.
   *
   * Same-origin requests are left alone: the app's own files are the precache's business, and the
   * audio bucket is read by the page directly. NAVIGATIONS are left alone too, and that one is not
   * obvious — a link out of the app is a cross-origin GET, and putting a top-level navigation through
   * `fetch()` inside a worker changes how its redirects resolve. Nothing downloadable is ever a
   * navigation, so there is nothing to gain by touching them.
   */
  function match({ request, url, sameOrigin }: { request: RouteRequest; url?: URL | null; sameOrigin?: boolean }): boolean {
    if (request.method !== 'GET') return false;
    if (request.mode === 'navigate') return false;
    const isSameOrigin =
      sameOrigin ?? (url ? url.origin === self?.location?.origin : false);
    return !isSameOrigin;
  }

  async function handler({ request, event }: { request: RouteRequest; event?: { clientId?: string } | null }): Promise<Response> {
    const clientId = event?.clientId || '';
    await restoreClientBindings(clientId);
    const hasExactBinding = hasBindingFor(clientId, request.url);
    const exactKey = exactKeyFor(clientId, request.url);

    // A live release told this page exactly which logical bytes its URL represents. Only that key
    // may win locally; a miss must go to the network, never to another release filed at the URL.
    if (hasExactBinding) {
      if (exactKey) {
        try {
          const hit = await (await openBucket()).match(exactKey);
          if (hit) return hit;
        } catch {
          // A broken bucket costs the optimization, not the request.
        }
      }
      try {
        return await fetchImpl(request as Request);
      } catch {
        return Response.error();
      }
    }

    // A page request with no exact binding is not permission to infer identity from the URL. This
    // is especially important during the short worker-restart window before the page resends its
    // bindings: even a single stored key might be an older release than the page has resolved.
    if (clientId && !clientBindings.has(clientId)) {
      try {
        return await fetchImpl(request as Request);
      } catch {
        return Response.error();
      }
    }

    try {
      const response = await fetchImpl(request as Request);
      // `ok` is false for an OPAQUE response too (a no-cors fetch has status 0 and an unreadable
      // status), and an opaque response is an answer, not a failure. Treating it as one would mean a
      // store read for every cross-origin image on the page.
      if (!response || response.ok || response.status === 0) return response;
      // A real answer that is not OK — a 404, a 403 — belongs to the caller, EXCEPT that a
      // downloaded copy is a better answer than a failure for bytes this person was promised.
      return (await downloadedCopy(request.url)) || response;
    } catch {
      // No network at all. This is the case the whole feature exists for.
      const pinned = await downloadedCopy(request.url);
      if (pinned) return pinned;
      // Nothing downloaded after all — the bytes were reclaimed, or the manifest outlived them.
      //
      // A network-error Response rather than a rethrow. Both make the caller's `fetch` reject with
      // the same "Failed to fetch", but Workbox does not catch a throwing handler, so rethrowing
      // logged an `Uncaught (in promise)` for EVERY failed request on the page — pages of them on an
      // offline boot, all pointing at this file, which makes the route look like the thing that is
      // broken when it is simply the one reporting.
      return Response.error();
    }
  }

  return {
    match,
    handler,
    invalidate,
    replaceClientBindings,
    clearClientBindings,
    retainClientBindings,
  };
}
