/**
 * @file src/sw.ts
 * @description The service worker. Two jobs: keep the app's shell, and answer for the bytes a
 *              download already pinned.
 *
 * Hand-written rather than generated (`generateSW` → `injectManifest` in `vite.config.ts`) for one
 * reason, and it is worth stating plainly because a generated worker was the right answer until it
 * was not. A download pins world textures, waveforms and covers under LOGICAL keys
 * (`offlineKeys.ts`), and nothing in the app reads them back: the renderer starts from the remote
 * URL the release named, so offline it fetched nothing and drew no planet. The URL cannot be
 * swapped for a `blob:` at the point of resolution — the world managers re-resolve it against the
 * herbarium base and 403 — so what answers has to answer for the REAL url. That is a worker, and a
 * worker with a route of its own cannot be generated from config alone.
 *
 * ## What is deliberately not here
 *
 * No `skipWaiting` on install, no `clientsClaim`. A new build must not swap the code under a
 * session that is playing audio through worklets loaded from the previous one. The PAGE decides when
 * a finished install may take over (`registerOfflineWorker.ts`: as soon as nothing plays, then it
 * reloads once), and says so with `TAKE_OVER_MESSAGE`; a tab left open for days therefore still gets
 * the current build the next time it is looked at, instead of keeping the old one until every tab
 * closes. The FIRST load after an install has a registered worker and no controller, which is what
 * `isOfflineWorkerControlling()` exists to tell the page.
 *
 * No route for the audio bucket. Playback resolves its bytes by logical key before it considers a
 * URL, so the worker never sits in front of them — and a pinned entry is a whole 200, which is the
 * wrong answer to the Range request a media element makes.
 */

import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { ExpirationPlugin } from 'workbox-expiration';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkOnly } from 'workbox-strategies';

import {
  ASSET_BINDINGS_MESSAGE,
  ASSET_BINDINGS_NEEDED_MESSAGE,
  BUSY_QUERY_MESSAGE,
  LIBRARY_CHANGED_MESSAGE,
  TAKE_OVER_MESSAGE,
} from './offline/offlineAssetIndex';
import { createPinnedAssetRoute } from './offline/pinnedAssetRoute';
import type { PrecacheEntry } from 'workbox-precaching';

/** A window this worker can talk to. */
interface WorkerClient {
  id: string;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

/** A message a page posted to this worker. */
interface WorkerMessageEvent {
  data?: { type?: string; bindings?: { url?: unknown; keys?: unknown[] }[] } | null;
  source?: { id?: string } | null;
  ports?: readonly MessagePort[];
  waitUntil(promise: Promise<unknown>): void;
}

/**
 * The service worker's global, as far as this file uses it. Declared here because the program that
 * type-checks this file is the browser one, whose DOM types have no worker scope.
 */
interface WorkerScope {
  __WB_MANIFEST: (PrecacheEntry | string)[];
  location: Location;
  clients: {
    get(id: string): Promise<WorkerClient | undefined>;
    matchAll(options?: { type?: 'window'; includeUncontrolled?: boolean }): Promise<WorkerClient[]>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'message', listener: (event: WorkerMessageEvent) => void): void;
}

declare const self: WorkerScope;

/** The bucket a download writes its bytes into. Owned by `audio/playback/audioCacheStore.ts`. */
const AUDIO_CACHE_NAME = 'orbiters-audio-assets-v1';

// ── The app shell ────────────────────────────────────────────────────────────────────────────────

// The precache list is the BUILD MANIFEST, injected here. A hand-written list is wrong the first
// time a chunk is renamed, and it is wrong silently — the app boots offline and dies on the one lazy
// import nobody added.
// Read ONCE into a const, and not only for tidiness: `injectManifest` asserts that the source
// contains exactly one Workbox manifest placeholder, so referencing it twice fails the build.
const precacheManifest = self.__WB_MANIFEST;
// An empty manifest would be a worker that precaches NOTHING and says so nowhere — offline boot
// quietly unavailable. The build fails when the injection point is missing, so this should be
// unreachable; it is checked because if it ever is not, the failure is silent.
if (!precacheManifest?.length) {
  console.error('[offline] The build manifest is empty: this worker precaches nothing.');
}
precacheAndRoute(precacheManifest || []);
cleanupOutdatedCaches();

// A cold boot at `/?collection=<id>` is a navigation to a path that is not a file. It has to resolve
// to the app shell or the whole feature is a 404. The denylist entries are NOT anchored with `$`:
// these are tested against pathname + SEARCH, so `/offline.html?x=1` — a cache-buster, or a param
// the host frame adds — would miss an anchored pattern and be served the app shell instead.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [
      // The library page and the local-files page are their own documents and serve their own HTML.
      /^\/offline\.html/,
      /^\/local\.html/,
      // The module embed (a docs frame's page) is its own document too, never precached.
      /^\/embed\.html/,
      // Dev rigs are not the app and should 404 honestly when they are not there.
      /^\/harnesses\//,
    ],
  }),
);

// ── Mycelium: never cached, in either direction ──────────────────────────────────────────────────

// A stale roster or a replayed permissions answer is worse than no answer — offline boot reads the
// manifest, and that is the only story about stale data this feature is allowed to have. Registered
// BEFORE the pinned-asset route below, because Workbox matches routes in registration order and
// these URLs must never be looked for in the bucket.
registerRoute(
  ({ url }) =>
    url.origin !== self.location.origin &&
    /\/(collections|tracks|orbiters|worlds|platform-events)(\/|$)/.test(url.pathname),
  new NetworkOnly(),
);

// ── The design library's icons ───────────────────────────────────────────────────────────────────

// sw-icon-route — paired with `src/offline/uiAssetPrecache.ts`.
//
// The design library fetches its icons itself, from the herbarium, with a cache-buster on the
// manifest (`?t=<now>`) and a version on each glyph (`?v=<manifest version>`). Neither is stable, so
// matching on the full URL would store a fresh entry per reload and match none of them on the next
// one. The cache key is therefore the PATH alone, and the precache module requests these bare so
// that what it stores is what the library will later look for. Change one, change both.
//
// Scoped to the herbarium ORIGIN, not just the path: `/assets/icons/` is a path any host could
// serve, and a route matching on it alone would quietly start caching somebody else's files under
// our name. The origin is derived from the same env var the app's icon URLs are built from, so the
// route and the URLs cannot drift.
const herbariumBase =
  import.meta.env.VITE_HERBARIUM_BASE || import.meta.env.VITE_PUBLIC_HERBARIUM_BASE;
const iconOrigin = herbariumBase ? new URL(herbariumBase).origin : null;

if (iconOrigin) {
  registerRoute(
    ({ url }) => url.origin === iconOrigin && url.pathname.startsWith('/assets/icons/'),
    new CacheFirst({
      cacheName: 'orbiters-ui-icons-v1',
      plugins: [
        {
          cacheKeyWillBeUsed: async ({ request }) => {
            const url = new URL(request.url);
            url.search = '';
            return url.href;
          },
        },
        // Comfortably above the ~78 icons the library ships, so a manifest that adds a few does not
        // start evicting the others.
        new ExpirationPlugin({ maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 180 }),
        new CacheableResponsePlugin({ statuses: [0, 200] }),
      ],
    }),
  );
}

// ── Bytes a download pinned ─────────────────────────────────────────────────────────────────────

// The route that closes the bug this worker was written for: a download pins world textures,
// waveforms and covers under logical keys and nothing read them back, so offline a complete
// collection drew no planet. Exact live release bindings are local-first; unversioned
// sky-file and collection-cover requests stay network-first with downloaded fallback. Read
// `offline/pinnedAssetRoute.ts`.
const pinnedAssets = createPinnedAssetRoute({
  openBucket: () => caches.open(AUDIO_CACHE_NAME),
  requestBindings: (clientId: string) => {
    void self.clients.get(clientId).then((client) => {
      client?.postMessage({ type: ASSET_BINDINGS_NEEDED_MESSAGE });
    });
  },
});
registerRoute(pinnedAssets.match, pinnedAssets.handler);

// ── Messages ─────────────────────────────────────────────────────────────────────────────────────

/** How long a window gets to say whether it is busy. One that does not answer (an older build without the listener) is taken as free. */
const BUSY_ANSWER_TIMEOUT_MS = 1000;

/** Ask one window whether a swap would interrupt it. */
function askIfBusy(client: WorkerClient): Promise<boolean> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(false), BUSY_ANSWER_TIMEOUT_MS);
    channel.port1.onmessage = (reply) => {
      clearTimeout(timer);
      resolve(reply.data?.busy === true);
    };
    try {
      client.postMessage({ type: BUSY_QUERY_MESSAGE }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve(false);
    }
  });
}

/**
 * Take over now unless a window on this origin is busy. The swap is global: `skipWaiting` changes
 * the controller of EVERY tab, so the tab that asked is not the only one to consult. A refused
 * take-over is asked again by the page a few seconds later.
 */
async function takeOverIfNobodyIsBusy(): Promise<void> {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const answers = await Promise.all(windows.map(askIfBusy));
  if (answers.some(Boolean)) return;
  await self.skipWaiting();
}

self.addEventListener('message', (event) => {
  if (event.data?.type === TAKE_OVER_MESSAGE) event.waitUntil(takeOverIfNobodyIsBusy());
  if (event.data?.type === LIBRARY_CHANGED_MESSAGE) pinnedAssets.invalidate();
  if (event.data?.type === ASSET_BINDINGS_MESSAGE) {
    pinnedAssets.replaceClientBindings(event.source?.id, event.data.bindings);
    event.ports?.[0]?.postMessage({ ok: true });
    void self.clients.matchAll({ type: 'window' }).then((clients) => {
      pinnedAssets.retainClientBindings(clients.map((client) => client.id));
    });
  }
});
