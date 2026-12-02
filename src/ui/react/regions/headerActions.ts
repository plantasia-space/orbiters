/**
 * @file src/ui/react/regions/headerActions.ts
 * @description The header dropdown ACTIONS, owned by React (replaces the
 * `legacyHeaderActions` bridge that `.click()`ed hidden legacy `ButtonGroup` items). Each action runs
 * the real logic directly: no legacy DOM, no double UI.
 *
 *  - INFO menu (monitor / track / entangled-world / orbiter): the React InfoPanel owns the DISPLAY
 *    (it reads the `info`/`monitor` engine surfaces); here we only emit the view telemetry the legacy
 *    `handleInformationDropdown` did. The old monitor-visible gate is dropped — `getMonitorVisible`
 *    has no readers (dead state).
 *  - MORE menu: midi (enter MIDI-learn), share (copy track link), fullscreen, screen capture.
 *
 * Ported from `ButtonGroup.handleInformationDropdown` / `handleMoreDropdown` (+ helpers). Plain TS; the
 * engine reads (track/world ids, MIDI learn) come in from the caller's EngineContext, never a global.
 */
import { isLocalEntryId } from '../../../local/localAudioIds';
import { getT } from '../../../i18n/index';
import { getWorldInteractionModeFromUrl } from '../../../utils/urlParams';
import { Constants } from '../../../config/Constants';
import notifications from '../../../core/AppNotifications';
import {
  isPerformanceModeEnabled,
} from '../../../config/performanceMode';
import type { EngineInfo, EngineMidi, EngineTile, EngineView } from '../engine/engineTypes';
import { openLightSettings } from '../../../light/lightOutGate';

/** The slice of this tile's EngineContext the MORE actions need: each action is a play capability. */
export type HeaderActionEngine = {
  voiceId: string | null;
  midi: Pick<EngineMidi, 'toggleLearnMode'>;
  view: EngineView;
  tile: Pick<EngineTile, 'closeStage'>;
};

/** The platform's page for what the voice plays: an audio's, or an Orbiter's. */
function buildShareUrl(entity: 'track' | 'orbiter', id: string): string | null {
  const base = (Constants.ROOT_BASE as string | undefined)
    || (typeof window !== 'undefined' ? window.location?.origin : '')
    || '';
  const sanitizedBase = typeof base === 'string' && base.trim().length ? base.replace(/\/+$/, '') : '';
  if (!sanitizedBase) return null;
  return `${sanitizedBase}/${entity}/${encodeURIComponent(id)}`;
}

function emitShareTelemetry(trackId: string | null, method: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('orbiters:share-clicked', { detail: { trackId, method } }));
}

function promptShareLink(shareUrl: string, trackId: string | null): void {
  emitShareTelemetry(trackId, 'prompt');
  notifications.showToast('Copy the share link shown in the dialog.', 'info');
  try {
    window.prompt('Share this link with your collaborators:', shareUrl);
  } catch {
    notifications.showToast(`Share URL: ${shareUrl}`, 'info');
  }
}

function copyShareLink(shareUrl: string, trackId: string | null): void {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(shareUrl)
      .then(() => {
        emitShareTelemetry(trackId, 'clipboard');
        notifications.showToast('Share link copied to clipboard.', 'success');
      })
      .catch(() => promptShareLink(shareUrl, trackId));
    return;
  }
  promptShareLink(shareUrl, trackId);
}

/**
 * Copy the share link of what the voice plays (clipboard, with a prompt fallback): its audio's, or,
 * for an Orbiter playing on its own, the Orbiter's.
 */
export function shareTrack(trackId: string | null, orbiterId: string | null = null): void {
  // A file on this machine has no page anywhere; a link to it would name a machine-local id.
  if (isLocalEntryId(trackId)) {
    notifications.showToast(getT()('studio.local.noShare'), 'info');
    return;
  }
  if (!trackId && !orbiterId) {
    notifications.showToast('Unable to find a track to share.', 'warning');
    return;
  }
  const shareUrl = trackId ? buildShareUrl('track', trackId) : buildShareUrl('orbiter', orbiterId!);
  if (!shareUrl) {
    notifications.showToast('Share link could not be generated.', 'warning');
    return;
  }
  copyShareLink(shareUrl, trackId);
}

/** Toggle fullscreen (with iOS new-tab + edit-mode handling) for one element. Must run inside a user
 *  gesture. Exit is target-agnostic — whatever is fullscreen is what leaves it. */
async function toggleFullscreenFor(target: HTMLElement): Promise<void> {
  const doc = document as Document & {
    webkitFullscreenElement?: Element;
    webkitExitFullscreen?: () => Promise<void>;
  };
  const el = target as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void>;
  };
  const isFullscreen = doc.fullscreenElement || doc.webkitFullscreenElement;

  if (isFullscreen) {
    try {
      await (doc.exitFullscreen?.() || doc.webkitExitFullscreen?.());
      notifications.showToast('Exited fullscreen mode.');
    } catch (err) {
      console.warn('[Fullscreen] Exit failed:', err);
    }
    return;
  }

  const isEditMode = getWorldInteractionModeFromUrl() === 'edit';
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as { MSStream?: unknown }).MSStream;

  if (isIOS && !isEditMode) {
    try {
      window.open(window.location.href, '_blank');
      notifications.showToast('Opening in new tab...');
    } catch (err) {
      console.warn('[Fullscreen] Failed to open new tab:', err);
    }
    return;
  }
  if (isIOS && isEditMode) {
    notifications.showToast('Fullscreen not available in edit mode.', 'info');
    return;
  }

  try {
    await (el.requestFullscreen?.() || el.webkitRequestFullscreen?.());
  } catch (err) {
    console.warn('[Fullscreen] Request failed:', err);
    notifications.showToast('Fullscreen not available.', 'warning');
  }
}

/** Toggle fullscreen for ONE voice's cell. In a shared realm (feed / collection / multi) each voice
 *  owns a `.multi-orbiter-cell`; fullscreen must fill the screen with THAT cell (the ViewportCompositor
 *  moves the shared canvas into it and solo-renders the voice), not the whole page. Single-orbiter has
 *  no cell, so it falls back to `documentElement`, which IS the orbiter's page standalone/in an iframe. */
export async function toggleFullscreen(tile: Pick<EngineTile, 'cell'>): Promise<void> {
  await toggleFullscreenFor(tile.cell() ?? document.documentElement);
}

/** Toggle fullscreen for the WHOLE shell — every orbiter plus the chrome around them. The collection's
 *  Options menu is a view-level control, so it must never resolve to one voice's cell the way the
 *  per-orbiter More menu does; the document element is the shell. */
export async function toggleShellFullscreen(): Promise<void> {
  await toggleFullscreenFor(document.documentElement);
}

/** React info value → telemetry infoType (monitor has none, matching legacy `infoTypeMap`). */
const INFO_TELEMETRY_TYPE: Record<string, string> = {
  track: 'track',
  'entangled-world': 'world',
  orbiter: 'orbiter',
};

/** Emit the info-panel-viewed telemetry for a chosen info view (the React InfoPanel owns the display). */
export function handleInfoAction(value: string, info: Pick<EngineInfo, 'trackId' | 'worldId'>): void {
  if (typeof window === 'undefined') return;
  const infoType = INFO_TELEMETRY_TYPE[value];
  if (!infoType) return;
  window.dispatchEvent(new CustomEvent('orbiters:info-panel-viewed', {
    detail: {
      infoType,
      trackId: info.trackId(),
      worldId: infoType === 'world' ? info.worldId() : null,
    },
  }));
}

/** Run a MORE-menu action (midi / performance mode / share / fullscreen / screen capture) for this tile's
 *  engine; fullscreen fills the screen with THAT voice's cell. */
export function handleMoreAction(value: string, engine: HeaderActionEngine): void {
  switch (value) {
    case 'midi':
      // Activates Web MIDI on first use, then flips learn mode; the menu click is the user gesture
      // the permission prompt needs. The toggle reports its own failures.
      void engine.midi.toggleLearnMode();
      break;
    case 'performanceMode':
      engine.view.setPerformanceMode(!isPerformanceModeEnabled());
      break;
    case 'share':
      engine.view.share();
      break;
    case 'fullscreen':
      engine.view.toggleFullscreen();
      break;
    case 'screenCapture':
      engine.view.openCapture();
      break;
    case 'light':
      openLightSettings();
      break;
    case 'closeOrbiter':
      // Clears this Orbiter's stage back to a placeholder (offered only on a stage that can close).
      engine.tile.closeStage();
      break;
    default:
      console.warn(`[headerActions] Unknown more action: ${value}`);
  }
}
