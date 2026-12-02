import { syncCoordinator } from './SyncCoordinator';

const SYNC_CONTROL_EVENT = 'orbiters:sync-control';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- host and URL input; each field is checked before use
type Loose = Record<string, any>;

/** What a host or the URL may set: the normalized, partial sync settings. */
export interface SyncControlPatch {
  enabled?: boolean;
  bpm?: number;
  trackBpm?: number;
  gridStartTimeSec?: number;
  mode?: 'TEMPO_ONLY' | 'PHASE_LOCK';
}

/** The parameter manager and audio engine bits external control drives. */
type ControlParameterManager = { setRawValue?: (id: string, value: number) => void };
type ControlAudioEngine = {
  setGridMarkerTimeSec?: (sec: number) => unknown;
  setWrapGridStartTimeSec?: (sec: number) => unknown;
};

let externalSyncControlInitialized = false;
let activeParameterManager: ControlParameterManager | null = null;
let activeAudioEngine: ControlAudioEngine | null = null;

function parseBoolean(value: unknown) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized) return null;
  if (['1', 'true', 'on', 'yes', 'enabled'].includes(normalized)) return true;
  if (['0', 'false', 'off', 'no', 'disabled'].includes(normalized)) return false;
  return null;
}

function parsePositiveNumber(value: unknown) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function normalizeMode(value: unknown) {
  const normalized = String(value ?? '').trim().toUpperCase();
  if (normalized === 'TEMPO_ONLY' || normalized === 'PHASE_LOCK') {
    return normalized;
  }
  return null;
}

function normalizeSyncControl(input: Loose | null = {}): SyncControlPatch | null {
  if (!input || typeof input !== 'object') return null;

  const enabled = parseBoolean(
    input.enabled ??
      input.syncEnabled ??
      input.sync ??
      input.sessionSync,
  );

  const bpm = parsePositiveNumber(
    input.bpm ??
      input.tempo ??
      input.sessionBpm ??
      input.syncBpm,
  );

  const trackBpm = parsePositiveNumber(
    input.trackBpm ??
      input.audioBpm ??
      input.audioTempo,
  );

  const gridStartTimeSec = (() => {
    const numeric = Number(
      input.gridMarkerTimeSec ??
      input.gridStartTimeSec ??
      input.wrapGridStartTimeSec ??
      input.beat1StartSec,
    );
    return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
  })();

  const mode = normalizeMode(input.mode ?? input.syncMode);

  const patch: SyncControlPatch = {};
  if (enabled !== null) patch.enabled = enabled;
  if (bpm !== null) patch.bpm = bpm;
  if (trackBpm !== null) patch.trackBpm = trackBpm;
  if (gridStartTimeSec !== null) patch.gridStartTimeSec = gridStartTimeSec;
  if (mode) patch.mode = mode;

  return Object.keys(patch).length ? patch : null;
}

function readSyncControlFromUrl() {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search || '');
  return normalizeSyncControl({
    enabled:
      params.get('syncEnabled') ??
      params.get('sync') ??
      params.get('sessionSync'),
    bpm:
      params.get('syncBpm') ??
      params.get('sessionBpm') ??
      params.get('tempo'),
    trackBpm:
      params.get('trackBpm') ??
      params.get('audioBpm') ??
      params.get('audioTempo'),
    gridStartTimeSec:
      params.get('gridMarkerTimeSec') ??
      params.get('gridStartTimeSec') ??
      params.get('wrapGridStartTimeSec') ??
      params.get('beat1StartSec'),
    mode: params.get('syncMode'),
  });
}

function applyTrackBpm(trackBpm: number) {
  syncCoordinator.setTrackBpm(trackBpm, { source: 'external-control' });
  try {
    activeParameterManager?.setRawValue?.('sync-track-bpm', trackBpm);
  } catch (_) {}
}

export function applyExternalSyncControl(control: Loose | null, { source = 'external' }: { source?: string } = {}) {
  const patch = normalizeSyncControl(control);
  if (!patch) return false;

  if (patch.mode) {
    syncCoordinator.setMode(patch.mode);
  }
  if (patch.trackBpm != null) {
    applyTrackBpm(patch.trackBpm);
  }
  if (patch.gridStartTimeSec != null) {
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions -- the first setter the engine has wins
    activeAudioEngine?.setGridMarkerTimeSec?.(patch.gridStartTimeSec)
      ?? activeAudioEngine?.setWrapGridStartTimeSec?.(patch.gridStartTimeSec);
  }
  if (patch.bpm != null) {
    // System-level write (host/URL control, not a specific voice): no `byVoiceId`, so
    // syncCoordinator.setTempo's per-voice gate never applies to it.
    syncCoordinator.setTempo(patch.bpm, { sourceType: source });
  }
  if (patch.enabled === true) {
    syncCoordinator.enable();
  } else if (patch.enabled === false) {
    syncCoordinator.disable();
  }

  return true;
}

export function initExternalSyncControl({ parameterManager = null, audioEngine = null }: { parameterManager?: ControlParameterManager | null; audioEngine?: ControlAudioEngine | null } = {}) {
  activeParameterManager = parameterManager || activeParameterManager;
  activeAudioEngine = audioEngine || activeAudioEngine;

  const initial = readSyncControlFromUrl();
  if (initial) {
    applyExternalSyncControl(initial, { source: 'url' });
  }

  if (externalSyncControlInitialized || typeof window === 'undefined') {
    return;
  }

  window.addEventListener(SYNC_CONTROL_EVENT, (event: Event) => {
    const detail = (event as CustomEvent<Loose | null>)?.detail;
    const control = detail?.control ?? detail ?? null;
    if (!control) return;
    applyExternalSyncControl(control, { source: detail?.source || 'host' });
  });

  externalSyncControlInitialized = true;
}
