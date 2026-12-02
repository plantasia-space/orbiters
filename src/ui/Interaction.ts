// src/Interaction.ts

/**
 * @file Interaction.ts
 * @description Sets up interactions for dynamic placeholder updates, button groups, and applies UI color configurations based on track data.
 * @version 2.0.0
 * @license MIT
 * @date 2024-12-07
 */

import {
  initializePanels,
  PANEL_IDS,
  type PanelManager,
} from "../core/PanelManager";
import type { ParameterManager } from "../core/ParameterManager";
import { KeyboardController } from "../input/KeyboardController";
import { voiceRegistry } from "../voice/VoiceRegistry";
import { byId as scopedById } from "../voice/voiceDom";
import notifications from "../core/AppNotifications";
import { prefsBag } from "../config/deviceStorage";
import { getT } from "../i18n/index";
import { syncCoordinator } from "../sync/SyncCoordinator";
import type { TransportControl, TransportOrbiter } from "./TransportControl";

/** A playback-state change, as the engine reports one. */
interface PlaybackStatePayload {
  state?: string;
  source?: string;
  timestamp?: number;
  transient?: boolean;
}

/** Where the engine's buffer stands. */
interface BufferingState {
  isBuffering?: boolean;
  bufferedAheadMs?: number;
  readyState?: number;
  source?: string;
  timestamp?: number;
}

/** What the page-level wiring reads of a voice's audio engine (the AudioEngineAdapter). */
type InteractionOrbiter = TransportOrbiter & {
  getSpeedControlState?(): Record<string, unknown> | null;
  getBufferingState?(): BufferingState | null;
  getPlaybackState?(): string;
  addPlaybackStateListener?(listener: (payload?: PlaybackStatePayload) => void): () => void;
};

/** The sync conductor's status, as the SYNC button shows it. */
interface SyncStatus {
  enabled?: boolean;
  peerCount?: number;
  isConductor?: boolean;
  mode?: string;
  bpm?: number | null;
  trackBpm?: number | null;
  detectedTrackBpm?: number | null;
}

/** One voice's page-level wiring: what the keyboard's cached deps and the buffering listener follow. */
interface Wiring {
  orbiter: InteractionOrbiter | null;
  worldModeController: unknown;
  panelManager: PanelManager | null;
  unsubscribe: (() => void) | null;
}

/** The local count of speed-lock toasts shown, in its 24-hour window. */
interface ToastState {
  count: number;
  windowStartedAt: number;
}

declare global {
  interface Window {
    __orbitersKeyboard?: unknown;
  }
}

const PLAYBACK_BUFFERING_EVENT = "orbiters:playback-buffering";
const SPEED_CONTROL_LOCK_EVENT = "orbiters:speed-control-lock";
const SPEED_CONTROL_LOCK_TOAST_STORAGE_KEY = "orbiters:speed-lock-toast:v1";
const SPEED_CONTROL_LOCK_TOAST_MAX_SHOWS = 2;
const SPEED_CONTROL_LOCK_TOAST_WINDOW_MS = 24 * 60 * 60 * 1000;
/** The active orbiter / audio engine — the focused voice's AudioEngineAdapter (replaces a
 *  module-level `currentOrbiter` that duplicated the engine the voice already holds). The React
 *  shell's `waveform` surface reads it through resolveEngineSingletons so the PlaybackPanel's
 *  waveform kit can bind to the engine. */
export function getCurrentOrbiter() {
  return voiceRegistry.getActive()?.audioEngine ?? null;
}

/**
 * Every voice the page-level wiring below is set up for. One is live: it owns the playback-buffering
 * listener and the keyboard's cached deps. A voice set up takes them when it is the focused one or
 * none has them; when the live one goes, the voice the registry focuses next takes them back, so
 * removing a tile never leaves the others without them.
 */
const wirings: Wiring[] = [];
let liveWiring: Wiring | null = null;
let speedControlLockListening = false;
let syncStatusListening = false;
let syncButtonListening = false;
let speedControlLockToastShown = false;

function readSpeedControlLockToastState(): ToastState | null {
  try {
    const raw = prefsBag.getItem(SPEED_CONTROL_LOCK_TOAST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const count = Math.max(0, Number(parsed?.count) || 0);
    const windowStartedAt = Number(parsed?.windowStartedAt);
    if (!Number.isFinite(windowStartedAt) || windowStartedAt <= 0) return null;
    return { count, windowStartedAt };
  } catch (_) {
    return null;
  }
}

function writeSpeedControlLockToastState(nextState: ToastState): void {
  // A storage-blocked profile keeps it in memory: the notification still works this session.
  prefsBag.setItem(SPEED_CONTROL_LOCK_TOAST_STORAGE_KEY, JSON.stringify(nextState));
}

function shouldShowSpeedControlLockToast() {
  const now = Date.now();
  const current = readSpeedControlLockToastState();
  if (!current || now - current.windowStartedAt > SPEED_CONTROL_LOCK_TOAST_WINDOW_MS) {
    writeSpeedControlLockToastState({ count: 0, windowStartedAt: now });
    return true;
  }
  return current.count < SPEED_CONTROL_LOCK_TOAST_MAX_SHOWS;
}

function markSpeedControlLockToastShown() {
  const now = Date.now();
  const current = readSpeedControlLockToastState();
  if (!current || now - current.windowStartedAt > SPEED_CONTROL_LOCK_TOAST_WINDOW_MS) {
    writeSpeedControlLockToastState({ count: 1, windowStartedAt: now });
    return;
  }
  writeSpeedControlLockToastState({
    count: current.count + 1,
    windowStartedAt: current.windowStartedAt,
  });
}

function formatSyncBpmValue(value: unknown, fallback = "--"): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return fallback;
  }
  return numeric.toFixed(2).replace(/\.00$/, "");
}

function updateSyncButtonUi(detail: SyncStatus = {}): void {
  if (typeof document === "undefined") return;
  const button = document.getElementById("sync-enable");
  const bpmButton = document.getElementById("sync-bpm");
  if (!button) return;

  const enabled = detail?.enabled === true;
  const peerCount = Math.max(0, Number(detail?.peerCount) || 0);
  const isConductor = detail?.isConductor === true;
  const mode = detail?.mode === "PHASE_LOCK" ? "phase lock" : "tempo only";
  const formattedBpm = formatSyncBpmValue(detail?.bpm, "120");

  button.dataset.syncEnabled = enabled ? "true" : "false";
  button.dataset.syncMode = detail?.mode || "TEMPO_ONLY";
  button.dataset.syncPeers = String(peerCount);
  button.dataset.syncRole = isConductor ? "conductor" : "peer";
  button.textContent = enabled && peerCount > 0 ? `SYNC ${peerCount + 1}` : "SYNC";
  button.classList.toggle("is-active", enabled);
  button.setAttribute("aria-pressed", enabled ? "true" : "false");

  const roleLabel = isConductor ? "Conductor" : "Peer";
  const stateLabel = enabled ? "Tempo sync enabled" : "Tempo sync disabled";
  const peerLabel = peerCount === 1 ? "1 peer" : `${peerCount} peers`;
  const label = `${stateLabel} · ${roleLabel} · ${peerLabel} · ${mode}`;
  button.setAttribute("title", label);
  button.setAttribute("aria-label", label);

  if (bpmButton) {
    bpmButton.setAttribute("title", `Shared BPM: ${formattedBpm}`);
    bpmButton.setAttribute("aria-label", `Shared BPM: ${formattedBpm}`);
  }
}

function ensureTransportBufferingIndicator() {
  const transportButton = document.getElementById("transportMenuButton");
  if (!transportButton) return null;
  let indicator = transportButton.querySelector<HTMLElement>("[data-transport-buffering-indicator]");
  if (!indicator) {
    indicator = document.createElement("span");
    indicator.className = "transport-buffering-indicator";
    indicator.setAttribute("data-transport-buffering-indicator", "true");
    indicator.setAttribute("aria-hidden", "false");
    indicator.setAttribute("aria-live", "polite");
    transportButton.appendChild(indicator);
  }
  const loadingLabel = getT()("loading.short", "Loading");
  indicator.textContent = loadingLabel;
  indicator.setAttribute("aria-label", loadingLabel);
  return indicator;
}

function ensureWaveformBufferingDetails() {
  const container = scopedById("waveform-container");
  if (!container) return null;
  let details = scopedById("waveform-buffering-status");
  if (!details) {
    details = document.createElement("div");
    details.id = "waveform-buffering-status";
    details.className = "waveform-buffering-status";
    details.setAttribute("aria-live", "polite");
    details.setAttribute("aria-atomic", "true");
    container.appendChild(details);
  }
  return details;
}

function updatePlaybackBufferingUi({ isBuffering }: BufferingState = {}): void {
  const transportButton = document.getElementById("transportMenuButton");
  if (transportButton) {
    const indicator = ensureTransportBufferingIndicator();
    if (indicator) {
      const loadingLabel = getT()("loading.short", "Loading");
      indicator.textContent = loadingLabel;
      indicator.setAttribute("aria-label", loadingLabel);
    }
    transportButton.classList.toggle("is-buffering", Boolean(isBuffering));
  }

  const details = ensureWaveformBufferingDetails();
  if (details) {
    details.classList.toggle("visible", Boolean(isBuffering));
    if (isBuffering) {
      details.textContent = `${getT()("loading.short", "Loading")}...`;
    } else {
      details.textContent = "";
    }
  }
}

/**
 * Sets up interactions for dynamic placeholder updates.
 * Initializes ButtonGroups and Single Buttons, registers MIDI controllers if supported.
 * @memberof CoreModule
 * @function setupInteractions
 * @param _dataManager - The shared DataManager instance (unused).
 * @param orbiter - The shared Orbiter instance.
 * @param parameterManager - The user manager instance.
 * @param worldModeController - Controller coordinating world modes.
 */

// The page-level handlers below outlive every voice, so they are module functions: one made inside
// `setupInteractions` would close over that call's scope (its `orbiter`, its panels) and keep the
// voice that first booted alive for the whole session, even after it leaves a collection.
function onSpeedControlLock(event: Event): void {
  const detail = (event as CustomEvent<{ disabled?: boolean } | null>)?.detail || {};
  const disabled = Boolean(detail?.disabled);
  document.body?.classList?.toggle("speed-control-locked", disabled);
  document.body?.setAttribute?.("data-speed-control-locked", disabled ? "true" : "false");

  if (disabled && !speedControlLockToastShown && shouldShowSpeedControlLockToast()) {
    speedControlLockToastShown = true;
    markSpeedControlLockToastShown();
    notifications.showToast(
      getT()("notifications.speedControlDisabledLongMobile"),
      "info",
      7000,
    );
  }
}

function onSyncStatus(detail: SyncStatus | null | undefined): void {
  updateSyncButtonUi(detail || {});
}

function onSyncButtonClick(event: Event): void {
  event.preventDefault();
  if (syncCoordinator.isEnabled) {
    syncCoordinator.disable();
  } else {
    syncCoordinator.enable();
  }
}

function goLive(wiring: Wiring): unknown {
  liveWiring = wiring;
  wiring.unsubscribe = subscribePlaybackBuffering(wiring.orbiter);
  return KeyboardController.initialize(wiring);
}

function goIdle(wiring: Wiring): void {
  if (liveWiring === wiring) liveWiring = null;
  wiring.unsubscribe?.();
  wiring.unsubscribe = null;
}

// Once the removal is over (a voice is disposed before it is unregistered, and a voice loading a new
// track sets itself up again straight away), the focused voice takes the wiring back, if none has.
function handBack(): void {
  if (liveWiring || wirings.length === 0) return;
  const focused = voiceRegistry.getActive()?.audioEngine;
  goLive(wirings.find((wiring) => wiring.orbiter === focused) ?? wirings[wirings.length - 1]);
}

/**
 * A voice is going away: whatever page-level wiring still points at it lets go (its playback
 * listener, the keyboard's cached deps), or the page keeps the removed voice alive.
 */
function releaseWiring(wiring: Wiring): void {
  const index = wirings.indexOf(wiring);
  if (index === -1) return;
  wirings.splice(index, 1);
  KeyboardController.release(wiring);
  if (liveWiring !== wiring) return;
  goIdle(wiring);
  queueMicrotask(handBack);
}

export function setupInteractions(
  _dataManager: unknown,
  orbiter: InteractionOrbiter | null,
  parameterManager: ParameterManager | null,
  worldModeController: unknown = null,
  // De-singletonization: this voice's PanelManager instance (no longer a singleton).
  // Falls back to the focused voice's manager for any legacy single-orbiter caller.
  panelManager: PanelManager | null = voiceRegistry.getActive()?.panelManager ?? null,
  // De-singletonization: this voice's TransportControl instance (no longer a singleton).
  transportControl: TransportControl | null = voiceRegistry.getActive()?.transportControl ?? null,
): () => void {
  speedControlLockToastShown = false;

  if (typeof document !== "undefined") {
    if (!speedControlLockListening) {
      speedControlLockListening = true;
      document.addEventListener(SPEED_CONTROL_LOCK_EVENT, onSpeedControlLock);
    }
  }

  if (orbiter && typeof orbiter.getSpeedControlState === "function" && typeof document !== "undefined") {
    const currentSpeedState = orbiter.getSpeedControlState() || {};
    document.dispatchEvent(
      new CustomEvent(SPEED_CONTROL_LOCK_EVENT, { detail: currentSpeedState }),
    );
  }

  // Initialize THIS voice's transport control (per-voice instance, not a singleton)
  transportControl?.init(orbiter);

  // Initialize THIS voice's default panel state (per-voice instance, not a singleton). The Sensors panel
  // reads `panelManager.parameterManager`, so thread it in. The world controller is no longer
  // threaded here — the PanelManager built no CameraController (the voice session owns that now), which
  // is what used to force a getActive()-during-construction resolution of this voice's world.
  if (panelManager) {
    panelManager.parameterManager = parameterManager;
    initializePanels(panelManager, PANEL_IDS.JAMMING);
  }

  // Legacy ButtonGroup dropdowns + their MIDI registration, the legacy TopBar, and the hidden-WAC
  // static MIDI registration are gone — the React UI owns all of these now.

  // Subscribe to the conductor's session-level status surface directly (replaces the
  // `orbiters:sync-status-change` window event). Registered once (sentinel guard), matching the prior
  // never-removed listener lifetime; the conductor singleton outlives the chrome.
  if (!syncStatusListening) {
    syncStatusListening = true;
    syncCoordinator.onStatusChange(onSyncStatus);
  }
  updateSyncButtonUi({
    enabled: syncCoordinator.isEnabled,
    mode: syncCoordinator.mode,
    bpm: syncCoordinator.bpm,
    trackBpm: syncCoordinator.trackBpm,
    detectedTrackBpm: syncCoordinator.detectedTrackBpm,
    peerCount: syncCoordinator.peerCount,
    isConductor: syncCoordinator.isConductor,
  });

  if (typeof document !== "undefined" && !syncButtonListening) {
    const syncButton = document.getElementById("sync-enable");
    if (syncButton) {
      syncButtonListening = true;
      syncButton.addEventListener("click", onSyncButtonClick);
    }
  }

  // The tempo + grid-marker controls (BPM display, track BPM, GRID pick) are React-owned now
  // (PlaybackPanel via the engine surface). Their owner-only persistence is wired through
  // the commit seam in `src/sync/trackSettingsCommit.ts`; the legacy
  // DOM handlers that drove the stripped #sync-bpm / #audio-track-bpm / #grid-marker-pick elements
  // (and the wrap-grid-change mirror) are gone.

  const wiring: Wiring = { orbiter, worldModeController, panelManager, unsubscribe: null };
  wirings.push(wiring);
  // A background tile loading a new track does not take the wiring from the focused one.
  const focused = voiceRegistry.getActive()?.audioEngine ?? null;
  if (!liveWiring || !focused || focused === orbiter) {
    if (liveWiring) goIdle(liveWiring);
    const keyboardController = goLive(wiring);
    if (typeof window !== "undefined") {
      window.__orbitersKeyboard = keyboardController;
    }
  }
  return () => releaseWiring(wiring);
}

/** The buffering UI follows this orbiter's playback; returns how to stop following it. */
function subscribePlaybackBuffering(orbiter: InteractionOrbiter | null): (() => void) | null {
  if (!orbiter || typeof orbiter !== "object") return null;
  if (typeof orbiter.addPlaybackStateListener !== "function") {
    updatePlaybackBufferingUi({ isBuffering: false, bufferedAheadMs: 0 });
    return null;
  }
  const onPlaybackState = (payload: PlaybackStatePayload = {}) => {
    const bufferingState =
      typeof orbiter.getBufferingState === "function"
        ? orbiter.getBufferingState() || {}
        : {};
    const terminalState = payload?.state === "stopped" || payload?.state === "paused";
    const isBuffering =
      !terminalState &&
      (payload?.state === "buffering" || Boolean(bufferingState?.isBuffering));
    const uiPayload = {
      isBuffering,
      bufferedAheadMs: Number(bufferingState?.bufferedAheadMs) || 0,
      readyState: Number(bufferingState?.readyState) || 0,
      source: payload?.source || bufferingState?.source || "playback-state",
      timestamp:
        Number(payload?.timestamp) ||
        Number(bufferingState?.timestamp) ||
        (typeof performance !== "undefined" ? performance.now() : Date.now()),
    };
    updatePlaybackBufferingUi(uiPayload);
    if (typeof document !== "undefined") {
      document.dispatchEvent(
        new CustomEvent(PLAYBACK_BUFFERING_EVENT, {
          detail: uiPayload,
        }),
      );
    }
  };
  const unsubscribe = orbiter.addPlaybackStateListener(onPlaybackState);
  onPlaybackState({ state: orbiter.getPlaybackState?.() || "stopped", source: "init" });
  // The React PlaybackPanel owns the waveform lifecycle (it renders the kit waveform panel bound
  // to the engine's waveformData surface), so there's no legacy auto-construct to subscribe here.
  return unsubscribe;
}
