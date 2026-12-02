// Fixed-size capture window — the orbiters analogue of the studio popup recorder.
//
// "New window" capture opens the SAME orbiter in a separate browser window sized to the
// chosen aspect's exact pixel dimensions, with the full interface intact. The window snaps
// itself to those dims and, as soon as the orbiter has finished loading, auto-starts the
// recording — the user only has to approve the browser's screen-share permission prompt.
// Capture runs via getDisplayMedia + MediaRecorder (clamped to the target resolution); on
// stop the file downloads to the user's device. Orbiters does not upload (unlike the studio,
// which posts the blob back to its opener for ingestion).
//
// Mirrors src/studio/core/renderMode.js: a same-origin popup opened from a user gesture can
// call getDisplayMedia after async work without its own gesture, so the capture starts
// automatically once playback is ready.

import { CAPTURE_STATE_CHANGE_EVENT, CAPTURE_STATES } from './capture';
import {
  clampCustomCaptureSide,
  customCaptureId,
  getCaptureFormatMeta,
  normalizeCaptureAspect,
  parseCustomCaptureId,
  setCaptureAspect,
  CUSTOM_CAPTURE_MIN,
} from './captureSettings';
import notifications from '../core/AppNotifications';
import { getT } from '../i18n/index';
import { voiceRegistry } from '../voice/VoiceRegistry';

const CAPTURE_PARAM = 'capture';
// `sizing=free`: a custom-size window that is NOT locked yet. The user sizes it by hand or by
// numbers in its own size panel, and the size locks when they press Record there.
const SIZING_PARAM = 'sizing';
const SIZING_FREE = 'free';
const TRACK_PARAM = 'trackId';
const WINDOW_NAME = 'orbiters-capture';
const SNAP_BURST_MS = 600;
const SNAP_BURST_MAX = 3;
const CLOSE_WATCH_MS = 1000;

function readAspectParam() {
  try {
    return new URLSearchParams(window.location.search).get(CAPTURE_PARAM);
  } catch {
    return null;
  }
}

export function isCaptureWindow() {
  return Boolean(readAspectParam());
}

function isFreeSizing() {
  try {
    return new URLSearchParams(window.location.search).get(SIZING_PARAM) === SIZING_FREE;
  } catch {
    return false;
  }
}

// ----------------------------------------------------------------------------
// Opener side — launch the fixed-size capture window.
// Must run inside a user gesture (the format-picker button click) so window.open
// is not blocked.
// ----------------------------------------------------------------------------

// The capture window opens the SAME orbiter the RECORD button belongs to. Two contexts:
//   - Standalone app (single-orbiter, or the collection studio at `?collection=`): the current page IS
//     the orbiter, so the capture window reuses this URL — it already carries the trackId / collection +
//     graphics/audio/lang, so those are preserved for free.
//   - Embedded in a host page (the feed's shared realm, where the engine runs INSIDE the site): the
//     current page is the host site, not the orbiter app. Reusing it would reopen the whole feed page
//     (the old `:3000/…&capture=` bug). Instead build the STANDALONE single-orbiter URL for the
//     recording voice's track, off the app base the host publishes on `window.ORBITER_APP_URL`.
function resolveCaptureTargetUrl(voiceId: string | null) {
  const appBase = typeof window !== 'undefined' ? (window as { ORBITER_APP_URL?: string }).ORBITER_APP_URL : null;
  if (!appBase) {
    // Standalone app — reuse the current page URL.
    try {
      return new URL(window.location.href);
    } catch {
      return null;
    }
  }
  // Embedded host — target the standalone orbiter app for the recording voice's track. Prefer the voice
  // that opened the RECORD dialog; fall back to the focused voice.
  const voice = (voiceId && voiceRegistry.get(voiceId)) || voiceRegistry.getActive();
  const trackId = (voice as { getTrackId?: () => string | null } | null)?.getTrackId?.() ?? null;
  if (!trackId) return null;
  try {
    const url = new URL(appBase, window.location.href);
    url.searchParams.set(TRACK_PARAM, trackId);
    return url;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------------
// Render hold — the source realm stops drawing while a capture window is live.
// ----------------------------------------------------------------------------

// Recording used to run TWO orbiter render loops on one machine: the capture window's, and the one
// in the window the RECORD button was pressed in. The source realm hands its rendering over for the
// duration and takes it back when the capture window closes.
//
// A hold, not a teardown, and not a close. Nothing is disposed, so there is no reload to come back
// from. And the source window itself stays: standalone, it is a tab the user opened and browsers
// refuse to let a script close those; embedded, it is the host page the orbiter renders inside.
// Parking the render loop is what actually costs nothing while recording — the window around it
// doesn't.
let closeWatch: ReturnType<typeof setInterval> | null = null;
let unsubscribeRoster: (() => void) | null = null;

/** True while a capture window is open and this realm has handed its rendering over. */
export function isRenderHeldForCapture() {
  return closeWatch !== null;
}

function setRealmRendering(active: boolean) {
  for (const voice of voiceRegistry.all()) {
    try {
      if (active) voice?.resumeVisuals?.();
      else voice?.suspendVisuals?.();
    } catch (error) {
      console.warn('[CaptureWindow] failed to hand over voice rendering', error);
    }
  }
}

function releaseRenderHold() {
  if (closeWatch === null) return;
  clearInterval(closeWatch);
  unsubscribeRoster?.();
  unsubscribeRoster = null;
  // Cleared BEFORE resuming — a voice refuses to resume while the hold reads as on.
  closeWatch = null;
  // A voice whose page is hidden stays parked: `resumeVisuals` declines and the page's own
  // visibility handler picks it up when it actually comes forward.
  setRealmRendering(true);
}

// One `closed` read a second is the whole watch. A postMessage handshake would be tidier on paper
// and worse in practice: a capture window that crashes or is force-closed never gets to say
// goodbye, and the source realm would sit dark forever.
function holdRenderingUntilClosed(captureWindow: Window) {
  // Re-record into the same named window: keep the hold, re-aim the watch at the new reference.
  if (closeWatch !== null) clearInterval(closeWatch);
  closeWatch = setInterval(() => {
    if (captureWindow.closed) releaseRenderHold();
  }, CLOSE_WATCH_MS);
  // A stage that fills DURING a recording — a collection drag, a feed card scrolling in — registers a
  // voice that never saw the hold and would start rendering behind the capture window. Suspending is
  // idempotent per voice, so re-walking the roster on every change is the whole fix.
  unsubscribeRoster ??= voiceRegistry.onVoicesChange(() => setRealmRendering(false));
  setRealmRendering(false);
}

/**
 * Open the fixed-size capture window for the chosen aspect.
 * @param aspectId one of CAPTURE_ASPECTS ids.
 * @param [opts] the voice whose RECORD button opened the dialog — used only
 *   when the engine is embedded in a host page, to target that voice's track in the standalone app.
 */
export function openCaptureWindow(
  aspectId: string,
  { voiceId = null, freeSizing = false }: { voiceId?: string | null; freeSizing?: boolean } = {},
) {
  const format = getCaptureFormatMeta(aspectId);
  const url = resolveCaptureTargetUrl(voiceId);
  if (!url) return null;
  url.searchParams.set(CAPTURE_PARAM, format.id);
  if (freeSizing) url.searchParams.set(SIZING_PARAM, SIZING_FREE);

  const features = [
    `width=${format.width}`,
    `height=${format.height}`,
    'menubar=no',
    'toolbar=no',
    'location=no',
    'status=no',
    'noopener=no',
  ].join(',');

  try {
    const captureWindow = window.open(url.toString(), WINDOW_NAME, features);
    // Only once the capture window is actually up — a blocked open leaves the source realm exactly
    // as it was, still rendering.
    if (captureWindow) {
      holdRenderingUntilClosed(captureWindow);
      // The realm goes still on screen; say why, so a frozen stage doesn't read as a crash.
      notifications.showToast(getT()('capture.renderPaused'), 'info', 5000);
    }
    return captureWindow;
  } catch (error) {
    console.warn('[CaptureWindow] window.open failed', error);
    return null;
  }
}

// ----------------------------------------------------------------------------
// Capture-window side.
// ----------------------------------------------------------------------------

// Resize the window so its INNER content area is width × height. window.resizeTo sets the OUTER
// window, so the chrome offset is added.
function resizeInnerTo(width: number, height: number) {
  const chromeW = Math.max(0, (window.outerWidth || 0) - (window.innerWidth || 0));
  const chromeH = Math.max(0, (window.outerHeight || 0) - (window.innerHeight || 0));
  try {
    window.resizeTo(width + chromeW, height + chromeH);
  } catch {
    /* noop — resizeTo can throw on tabs the browser won't resize */
  }
}

/** The window's inner size as a custom capture size: clamped, even. */
function currentCustomSize() {
  return {
    width: clampCustomCaptureSide(window.innerWidth),
    height: clampCustomCaptureSide(window.innerHeight),
  };
}

/** The largest custom size (clamped, even) whose window still fits on this screen. */
function fitCustomSizeToScreen(width: number, height: number) {
  const chromeW = Math.max(0, (window.outerWidth || 0) - (window.innerWidth || 0));
  const chromeH = Math.max(0, (window.outerHeight || 0) - (window.innerHeight || 0));
  const availW = (window.screen?.availWidth || 0) - chromeW;
  const availH = (window.screen?.availHeight || 0) - chromeH;
  const fit = (value: number, avail: number) => {
    const side = clampCustomCaptureSide(value);
    // Even, and never past the screen (round DOWN here, unlike a typed size).
    const maxSide = Math.floor(avail / 2) * 2;
    return maxSide >= CUSTOM_CAPTURE_MIN ? Math.min(side, maxSide) : side;
  };
  return { width: fit(width, availW), height: fit(height, availH) };
}

// Snap the window's INNER content area to the target dims. Run twice because Chrome doesn't
// always update outer/inner in the same frame. A capped snap-back keeps the captured stream from
// drifting if the user drags the window edge, without fighting an unsatisfiable target forever.
function lockWindowToSize(width: number, height: number) {
  const resizeToTarget = () => resizeInnerTo(width, height);

  resizeToTarget();
  setTimeout(resizeToTarget, 50);

  let snapAttempts = 0;
  let snapBurstResetAt = 0;
  const onResize = () => {
    const dw = Math.abs((window.innerWidth || 0) - width);
    const dh = Math.abs((window.innerHeight || 0) - height);
    if (dw <= 1 && dh <= 1) {
      snapAttempts = 0;
      return;
    }
    const now = (typeof performance !== 'undefined' ? performance.now() : 0) || 0;
    if (now - snapBurstResetAt > SNAP_BURST_MS) {
      snapAttempts = 0;
      snapBurstResetAt = now;
    }
    if (snapAttempts >= SNAP_BURST_MAX) return;
    snapAttempts += 1;
    resizeToTarget();
  };
  window.addEventListener('resize', onResize);
}

// Resolve once the orbiter has fully booted. Constants.setLoadingState('uiReady', true)
// sets body[data-ui-ready="true"] right before the loading screen is removed.
function whenOrbiterReady(run: () => void) {
  const isReady = () => document.body?.getAttribute('data-ui-ready') === 'true';
  if (isReady()) {
    run();
    return;
  }
  const observer = new MutationObserver(() => {
    if (isReady()) {
      observer.disconnect();
      run();
    }
  });
  observer.observe(document.body, { attributes: true, attributeFilter: ['data-ui-ready'] });
}

async function startAutoCapture(format: { width: number; height: number }) {
  const t = getT();
  const capture = window.captureControl;
  if (!capture?.isSupported?.()) {
    notifications.showToast(t('captureWindow.unsupported'), 'warning', 5000);
    return;
  }

  const started = await capture.startRecording({
    targetSize: { width: format.width, height: format.height },
  });

  if (!started) {
    // The user dismissed the share prompt (or the browser refused it). Let any click
    // retry — no in-frame button, so the recorded output stays clean.
    notifications.showToast(t('captureWindow.retry'), 'info', 6000);
    window.addEventListener(
      'pointerdown',
      () => startAutoCapture(format),
      { once: true },
    );
    return;
  }

  // Recording is live — start playback from the top so the capture runs from frame 0. Play EVERY voice
  // in the realm CONCURRENTLY (single-orbiter has exactly one voice, so this is identical to before): a
  // multi/collection capture starts each ready stage together rather than staggering them behind each
  // `play()`'s await. Voices that only join the realm AFTER this point (a collection filled by drags in
  // the capture window) aren't caught here — that fuller multi-stage sync is a known follow-up.
  // IMPORTANT: do NOT call transport.stop() here. TransportControl.stop() also calls
  // captureControl.stop(), which would end the recording we just started (producing a
  // sub-second, unplayable file). A freshly loaded window is already at position 0.
  await Promise.all(
    voiceRegistry.all().map((voice) =>
      Promise.resolve(voice?.transportControl?.play?.()).catch((error) =>
        console.warn('[CaptureWindow] failed to start playback for capture', error),
      ),
    ),
  );
}

// A free-sizing custom window: start at the requested size (shrunk to fit the screen), show the
// size panel, and keep the window free until Record is pressed there. Then lock and record, exactly
// like a preset window.
async function bootFreeSizing(initial: { width: number; height: number }) {
  const start = fitCustomSizeToScreen(initial.width, initial.height);
  resizeInnerTo(start.width, start.height);
  setTimeout(() => resizeInnerTo(start.width, start.height), 50);

  const { mountCaptureSizePanel } = await import('../ui/react/regions/CaptureSizePanel');
  const unmount = mountCaptureSizePanel({
    readSize: currentCustomSize,
    applySize: (width, height) => {
      const fitted = fitCustomSizeToScreen(width, height);
      resizeInnerTo(fitted.width, fitted.height);
      // Second pass once the browser has settled outer/inner (the chrome offset is stale mid-resize).
      setTimeout(() => resizeInnerTo(fitted.width, fitted.height), 50);
      return fitted;
    },
    onRecord: (size) => {
      // The size is fixed from here on: the panel leaves the frame, the window snaps to the even size
      // and stays there, and the recorder is clamped to it.
      unmount();
      setCaptureAspect(customCaptureId(size.width, size.height));
      lockWindowToSize(size.width, size.height);
      whenOrbiterReady(() => startAutoCapture(size));
    },
  });
}

export function bootCaptureWindow() {
  const aspectId = normalizeCaptureAspect(readAspectParam());
  const format = getCaptureFormatMeta(aspectId);

  // Confirm to the user once the file is on its way down.
  window.addEventListener(CAPTURE_STATE_CHANGE_EVENT, (event) => {
    if ((event as CustomEvent<{ state?: string }>)?.detail?.state === CAPTURE_STATES.saving) {
      notifications.showToast(getT()('captureWindow.saved'), 'success', 5000);
    }
  });

  if (isFreeSizing() && parseCustomCaptureId(format.id)) {
    void bootFreeSizing(format);
    return;
  }

  lockWindowToSize(format.width, format.height);
  whenOrbiterReady(() => startAutoCapture(format));
}
