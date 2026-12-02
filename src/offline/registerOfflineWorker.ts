/**
 * @file src/offline/registerOfflineWorker.ts
 * @description Installing the worker that makes a downloaded collection survive a closed tab.
 *
 * Registered by hand rather than by the plugin's injected snippet, for two reasons worth keeping.
 * The first is timing: the snippet runs at parse time on every page, and this app's first frame is
 * already competing with a renderer, an audio graph and a collection fetch — a worker install that
 * kicks off a precache of the whole build is exactly the thing to do AFTER that, not during it. The
 * second is honesty about dev: the plugin does not build a worker for the dev server, and a
 * registration that silently 404s every reload is noise nobody reads.
 *
 * ## How a new build arrives
 *
 * The worker is built with `skipWaiting` off, so a new build installs beside the running one and
 * waits. This module decides when it may take over: as soon as nothing on the page is busy (audio
 * engines, a download in flight and the Studio's unsaved edit register probes in `appActivity.ts`),
 * it asks the waiting worker to take over; the worker asks every window on the origin the same
 * question and swaps only when none is busy, and the page reloads once when it has. While something
 * is busy, the page asks again every few seconds. The browser is also asked to look for a new build
 * whenever the tab comes back to the front: a phone keeps a tab open for days, and before this a
 * deploy never reached it until every tab was closed, so the site ran old code against new servers.
 *
 * ## What is deliberately NOT here
 *
 * No update prompt. Offering a person a "reload to update" button mid-session, in a player, is
 * offering to interrupt what they are listening to; the swap waits for the music to stop instead.
 *
 * No unregister path. A worker that has been asked to keep a library is not a thing to remove
 * behind the person's back — removing downloads is what removes downloads.
 */

import { isAppBusy } from './appActivity';
import { BUSY_QUERY_MESSAGE, LIBRARY_CHANGED_MESSAGE, TAKE_OVER_MESSAGE } from './offlineAssetIndex';

/** Where the generated worker lands. Matches the plugin's default output. */
const WORKER_URL = '/sw.js';

let registration: ServiceWorkerRegistration | null = null;

/** Whether this browser can hold a worker at all. */
export function supportsOfflineWorker(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
}

/**
 * Install the worker, once, after the page has settled.
 *
 * Never rejects. A worker that will not install means offline boot is unavailable — a feature
 * quietly missing — and there is nothing about that worth taking a boot down for. The reason is
 * logged because the difference between "not registered" and "registered and failing" is the first
 * thing anybody debugging this will want.
 *
 * @returns {Promise<ServiceWorkerRegistration|null>}
 */
export async function registerOfflineWorker(): Promise<ServiceWorkerRegistration | null> {
  if (registration) return registration;
  if (!supportsOfflineWorker()) return null;

  // The worker is a build artifact. In dev there is none, and asking for it gets a 404 that Vite
  // answers with `index.html` — which the browser then refuses as a worker, once per reload.
  if (import.meta.env?.DEV) return null;

  // A worker registered from a page served over plain HTTP on a real host is refused outright;
  // localhost is the standing exception. Checking first turns a console error into a known state.
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    console.info('[offline] No service worker: this origin is not a secure context.');
    return null;
  }

  try {
    registration = await navigator.serviceWorker.register(WORKER_URL, { scope: '/' });
    watchForNewBuild(registration);
    return registration;
  } catch (error) {
    console.warn('[offline] Service worker registration failed; downloads will not survive a closed tab.', error);
    registration = null;
    return null;
  }
}

/** How often, at most, the tab coming to the front asks the browser for a new build. */
const UPDATE_CHECK_MIN_INTERVAL_MS = 60 * 1000;
/** How soon a page with a build still waiting asks again (its own audio, or another tab's, was playing). */
const TAKE_OVER_RETRY_MS = 5 * 1000;

/**
 * Let a new build take over as soon as it is safe, and look for one whenever the tab is looked at.
 *
 * Three moments are covered: a build already waiting (or still installing) when the page loads —
 * the common phone case: the tab stayed open across a deploy —, one that finishes installing while
 * the page is open, and one the browser finds when the tab comes back to the front or the network
 * comes back. Each ends the same way: while a build waits and this tab is visible and idle, the
 * waiting worker gets `TAKE_OVER_MESSAGE`; the worker asks EVERY window on the origin whether it is
 * busy (`BUSY_QUERY_MESSAGE`, answered from `isAppBusy()`) and swaps only when none is, since a swap
 * changes every tab's controller at once. A tab the old worker controlled reloads on
 * `controllerchange`; a tab no worker controlled yet (the first load after an install) reloads when
 * the worker it asked becomes active, so it too lands on the new build.
 *
 * @param {ServiceWorkerRegistration} reg
 */
function watchForNewBuild(reg: ServiceWorkerRegistration): void {
  let reloading = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let armedWorker: ServiceWorker | null = null;
  const reload = () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  };

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type !== BUSY_QUERY_MESSAGE) return;
    event.ports?.[0]?.postMessage({ busy: isAppBusy() });
  });
  navigator.serviceWorker.addEventListener('controllerchange', reload);

  const askForTakeOver = () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    const waiting = reg.waiting;
    // Hidden: nothing to decide now; the visibility listener asks again when the tab is looked at.
    if (!waiting || document.visibilityState === 'hidden') return;
    if (!isAppBusy()) {
      if (!navigator.serviceWorker.controller && armedWorker !== waiting) {
        armedWorker = waiting;
        waiting.addEventListener('statechange', () => {
          if (waiting.state === 'activated') reload();
        });
      }
      waiting.postMessage({ type: TAKE_OVER_MESSAGE });
    }
    // Still waiting in a few seconds (this tab or another one was busy): ask again.
    retryTimer = setTimeout(askForTakeOver, TAKE_OVER_RETRY_MS);
  };

  const watchInstall = (worker: ServiceWorker | null) => {
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed') askForTakeOver();
    });
  };
  watchInstall(reg.installing);
  reg.addEventListener('updatefound', () => watchInstall(reg.installing));

  let lastCheck = 0;
  const checkForNewBuild = () => {
    if (!navigator.onLine) return;
    const now = Date.now();
    if (now - lastCheck < UPDATE_CHECK_MIN_INTERVAL_MS) return;
    lastCheck = now;
    reg.update().catch(() => {
      /* offline, or the worker file could not be fetched: the next look tries again */
    });
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    checkForNewBuild();
    askForTakeOver();
  });
  window.addEventListener('online', checkForNewBuild);

  askForTakeOver();
}

/**
 * Whether a worker is controlling THIS page right now.
 *
 * Not the same question as "is one registered". The very first load after an install has a
 * registered worker and no controller — nothing it serves is being served yet — and that is the
 * load on which a person is most likely to be told they can now go offline. They cannot, until the
 * next one. Anything that says "ready for offline" has to ask this, not the registration.
 */
export function isOfflineWorkerControlling(): boolean {
  return supportsOfflineWorker() && Boolean(navigator.serviceWorker.controller);
}

/**
 * Tell the controlling worker that what is downloaded has changed.
 *
 * The worker keeps an in-memory map of `remote url → pinned cache entry`, built from the stored
 * manifests. It rebuilds that map on a miss, but only if it is already stale — otherwise a miss
 * (most cross-origin requests are not downloaded assets) would mean a store read per request. This
 * closes the one gap that leaves: downloading a collection and going offline straight afterwards,
 * which is the main way anybody uses this at all.
 *
 * Best effort by design. No controller means nothing is being served through a worker anyway, and a
 * `postMessage` that will not send changes nothing about whether the download worked.
 */
export function notifyOfflineWorkerLibraryChanged(): void {
  if (!isOfflineWorkerControlling()) return;
  try {
    navigator.serviceWorker.controller?.postMessage({ type: LIBRARY_CHANGED_MESSAGE });
  } catch {
    // A worker that will not take a message re-reads the manifests on its own soon enough.
  }
}
