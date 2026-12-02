/**
 * @file src/ui/react/engine/createEngineContext.ts
 * @description Builds the typed {@link EngineContextValue} from the engine
 * singletons (strategy §3). THIS is the one bridge between the imperative core
 * and the React boundary — the only place allowed to know the singletons' raw
 * shapes. React component code consumes the returned read-models, never this.
 *
 * Dependency-injected: the manager + MIDI controller are passed IN (see
 * `resolveEngineSingletons.ts` for the real wiring at the mount site), so this is
 * unit-testable with fakes and free of `Main.ts` / `window.*` imports.
 */

import { AXIS_PARAMS, GAIN_STAGES, bindPlayVoice, playHistoryOf, runPlay, runPlayAsync, runPlayAsyncStrict } from './playCapabilities';
import { capturePlayState, glideTag, isGliding, leftAt, onGlideChange, recallPlayState, standsAt, stopGlide, type RecallResult, type SnapshotParams } from '../../../input/playSnapshot';
import { openSnapshotSlots } from '../../../input/snapshotSlots';
import { PERF_BUILD, perfExpose } from '../../../perf/perf';
import type {
  EngineContextValue,
  EngineScene,
  EngineParams,
  EngineMidi,
  EngineDims,
  EnginePanels,
  EngineWaveform,
  EngineWaveformData,
  WaveformLoopRange,
  CameraFocus,
  EngineTransport,
  EngineSync,
  EngineLfo,
  EngineSensors,
  EngineSnapshots,
  EngineSnapshotSlots,
  SnapshotGlide,
  EngineConnection,
  PairingState,
  PairingSource,
  EngineLevels,
  LevelChannel,
  EngineInfo,
  EngineModules,
  EngineModuleSlot,
  EngineDeck,
  EngineTile,
  EngineCamera,
  EngineLook,
  EngineGrains,
  EngineViewport,
  EngineView,
  GrainSource,
  InfoTagRow,
  TransportState,
  TransportCountIn,
  DimensionOption,
  PanelOption,
  ParamController,
  ScopedMidiBinding,
  LevelTap,
  SpectrumTap,
  ReadingsTap,
  TrackTap,
  EngineTap,
  WriteOptions,
  HeldNoteReading,
  HopNotesReading,
} from './engineTypes';
import { voiceRegistry } from '../../../voice/VoiceRegistry';
import { deckFor, WRAP_GRID_CHANGE_EVENT } from '../../../voice/Deck';
import { getCameraFocus, requestCameraAxes, setCameraAxes, setCameraFocus, subscribeCameraAxesRequests, subscribeCameraFocus } from '../../../world/cameraFocus';
import { replaceScopedMappings } from '../../../input/midi/replaceScopedMappings';
import {
  commitTrackBpmFromUi,
  commitGridMarkerFromUi,
  commitWarpFromUi,
  setTrackMeterLiveFromUi,
  commitTrackMeterFromUi,
  setOrbiterOffsetLiveFromUi,
  commitOrbiterOffsetFromUi,
  commitTonalityFromUi,
} from '../../../sync/trackSettingsCommit';
import { DEFAULT_LFO_VALUES, dimensionCount, lfoAt, rateInsOf, type LfoId, type LfoRateIn } from '../../../input/lfoBankModel';
import type { LfoBank } from '../../../input/lfoBank';
import * as sensorSwitches from '../../../input/sensorSwitches';
import { createVoiceRack, type VoiceRack } from '../../../voice/voiceRack';
import { PLAY_AUDIO_SOURCE } from '../../../session/sessionController';
import { rackPlaysNoTrack } from '../../../audio/modules/loadPlan';
import { isStudioEnabled } from '../studio/session/studioMode';
import type { MixerValues } from '../../../audio/mainBus';
import type { Clip, ClipLaunch, NoteClip, ParamValues, SlotPattern } from '../../../rack/types';
import type { RackRecord } from '../../../rack';
import type { DrumsView } from '../../../audio/modules/engines/faust/notesUnit';
import type { LatentReading } from '../../../audio/modules/schema';
import { DEFAULT_TONALITY, type Tonality } from '../../../sync/tonality';
import { DEFAULT_METER_ID } from '../../../sync/meter';
import type { InstrumentLocks } from '../../../audio/modules/instrumentHost';
import type { PanelContext } from '../../../audio/modules/schema';
import type { SceneFrames, SceneRuntime } from '../../../visual/scene/runtime';
import type { SceneGrains } from '../../../visual/scene/types';
import type { MusicalTimeReading } from '../../../audio/modules/engines/faust/musicalTimeFeed';

/** No rows: shared, so a view with none reads the same object every time (never written to). */
const NO_ROWS: InfoTagRow[] = [];

/** The slice of ParameterManager the `params` facade calls. */
export interface RawParameterManager {
  subscribe(controller: ParamController, name: string, priority?: number, dimensionId?: string | null): void;
  unsubscribe(controller: ParamController, name: string): void;
  setDimensionValue(name: string, dimensionId: string, value: number, source: unknown, priority: number, options: WriteOptions): void;
  setRawValue(name: string, value: number, source: unknown, priority: number, options: WriteOptions): void;
  getDimensionValue(name: string, dimensionId?: string | null): number | null | undefined;
  /** The dimensions a per-dimension parameter keeps a value for; null for any other. */
  getDimensionIds?(name: string): string[] | null;
  /** The room's gate: whether a source may write the parameter in a dimension. */
  writeAllowed?(name: string, source: unknown, dimensionId?: string | null): boolean;
  /** The live normalized (0–1) value per dimension — the real parameter state (incl. at load). This
   *  is the SAME getter the audio engine uses to drive the racks, so mapping it gives the Engine
   *  Monitor the true value rather than the rack's stale `controlNormalized`. */
  getNormalizedValue(name: string, dimensionId?: string | null): number | null | undefined;
  getParameter(name: string): { isMultidimensional?: boolean; activeDimensionId?: string | null; scale?: string } | null | undefined;
  isParameterLocked(name: string): boolean;
  isParameterDimensionLocked(name: string, dimensionId: string): boolean;
  setActiveDimension(dimensionId: string): void;
}

/** The slice of MIDIController the `midi` facade calls. */
export interface RawMidiController {
  registerMidiLearnTarget(binding: ScopedMidiBinding): void;
  unregisterMidiLearnTarget(id: string): void;
  /** Tear down MIDI-learn mode + its overlays. Optional so an older controller snapshot that
   *  predates it doesn't fail the `readMidiController` shape guard. */
  exitMidiLearnMode?(): void;
  /** The active orbiter id (or null) — for the load-saved-mappings dialog. Optional for the same
   *  snapshot-compatibility reason as above. */
  getActiveOrbiterId?(): string | null;
  /** The collection whose shell MIDI targets are registered (or null outside the collection
   *  studio) — scopes the dialog's shell-mapping transfers. Optional, same reason. */
  getActiveCollectionId?(): string | null;
  /** Re-fetch the active orbiter's scoped mappings and re-apply them live. Optional. */
  reloadPersistedMappings?(): Promise<void>;
}

/**
 * The slice of the dimension owner (OrbitersEditMode) the `dims` facade calls.
 * Provided only in modes that have a dimension catalog (edit); absent otherwise,
 * in which case `dims.list()` is empty and the selector region renders nothing.
 * `setActive` runs the full hydration (not just PM's flat `setActiveDimension`),
 * so React and the legacy chrome stay in sync.
 */
export interface RawDimensionProvider {
  getAvailableDimensions(): DimensionOption[];
  getActiveDimensionId(): string | null;
  setActiveDimension(dimensionId: string): void;
  /** Optional: an older provider snapshot without it keeps every dimension on. */
  setEnabledDimensionCount?(count: number | null): void;
}

/**
 * The slice of PanelManager the `panels` facade calls. PanelManager owns the
 * interaction-mode side effects (sensors/MIDI/Cosmic LFO panel onEnter/onExit). We wrap only
 * activate/active here; change notifications come from the `orbiters:panel-change`
 * window event PanelManager already dispatches (so React stays in sync with the
 * legacy chrome without a new emitter).
 */
export interface RawPanelManager {
  activatePanel(panelId: string): void;
  getActivePanel(): string | null;
}

/**
 * The slice of TransportControl the `transport` facade calls (play/pause/stop/toggle
 * + state reads). TransportControl has no subscribe of its own — it
 * broadcasts `orbiters:transport-state-change` on `window`, which the facade's
 * `subscribe` wraps. The async methods are fire-and-forget here (the facade ignores
 * the returned promise). null when no orbiter/engine is wired (tests) →
 * `transport.available` is false.
 */
export interface RawTransportController {
  getState(): TransportState;
  isPlaying(): boolean;
  play(): void | Promise<void>;
  pause(): void | Promise<void>;
  stop(): void | Promise<void>;
  toggle(): void | Promise<void>;
}

/**
 * The slice of the singleton `SyncCoordinator` the `sync` facade calls. `isEnabled` is an accessor;
 * `enable()` may no-op (and emit no status change) if the transport adapter fails to connect, so the
 * facade re-reads `isEnabled` on the conductor's `onStatusChange` subscription. null in tests /
 * pre-init → `sync.available` false.
 */
export interface RawSyncCoordinator {
  readonly isEnabled: boolean;
  /** Other participants in the sync session, NOT counting self (adapter peer set). */
  readonly peerCount?: number;
  /** LIVE, room-scoped present-peer count for the SYNC badge (0 in-tab). */
  readonly sessionPeerCount?: number;
  /** Σ of other tabs' announced synced-voice counts — the badge's cross-tab source (room-scoped, 0
   *  in-tab). Counts voices, so a remote multi-orbiter tab contributes its N, not 1 connection. */
  readonly sessionRemoteVoiceCount?: number;
  enable(): void;
  disable(): void;
  /** Session-level sync-status subscription (replaces the `orbiters:sync-status-change`
   *  window event). Returns an unsubscribe fn. Optional so a stub coordinator without it is tolerated. */
  onStatusChange?(fn: (detail: unknown) => void): () => void;
}

/** The slice of a voice's LFO bank the `lfo` surface reads. */
export type RawLfoBank = Pick<LfoBank, 'lfoOf' | 'dimensions' | 'isOn' | 'definition' | 'rateHz' | 'rateIns' | 'bodyRates' | 'kick' | 'setRateIn' | 'load' | 'setDimensions' | 'subscribeEdits' | 'subscribe'>;

/**
 * The slice of the singleton `SensorController` the `sensors` facade calls. Toggle state
 * is per-axis-per-dimension: `isAxisEnabled(axis)` reads the ACTIVE dimension's persisted state
 * (order-independent of the dimension-change sync), `setAxisActive(axis, on)` drives the enable +
 * persistence + device-motion listeners, `calibrateDevice()` re-zeros orientation. Resolved
 * through a provider (lazy creation) → null until the controller is up → `sensors` unavailable.
 */
export interface RawSensors {
  isAxisEnabled(axis: string): boolean;
  setAxisActive(axis: string, isActive: boolean): void;
  calibrateDevice(): void;
}

/**
 * The slice of the singleton `WebRTCManager` the `connection` facade calls. `isConnected`
 * is an accessor that dispatches `orbiters:connection-changed` on change; `handleConnectionButtonClick`
 * opens the pairing/QR modal (the legacy connect-button action). null before init / on mobile.
 */
export interface RawWebRTC {
  readonly isConnected: boolean;
  /** Latches true on the first successful pairing this session and never clears. */
  readonly hasPairedThisSession?: boolean;
  handleConnectionButtonClick(): void;
  /** Choice view → consume an already-connected shared local source. */
  connectToSharedLocalSource(source: PairingSource): void;
  /** Choice view → "connect a new device": resume direct signalling + switch to the QR view. */
  requestDirectConnection(reconnect: boolean): void;
  /** The React dialog was dismissed: clear the manager's modal re-entrancy flag. */
  notifyPairingClosed(): void;
}

/** The slice of AudioEngineAdapter the engine facades call (the active voice's engine). */
export interface RawAudioEngine {
  /**
   * Run a dimension's module chain (rack v2) as inserts in its stage: true once its units are
   * built and handed to the stage, false when a newer chain overtook it.
   */
  setModuleChain(dimensionId: string, slots: EngineModuleSlot[]): Promise<boolean>;
  setModuleParam?(dimensionId: string, slotId: string, key: string, value: number | string): boolean;
  setModuleBypass?(dimensionId: string, slotId: string, bypass: number): boolean;
  /** A dimension's piano-roll clip, played into its note head from the beat (null: none), on the phase it was launched with. */
  setDimensionClip?(dimensionId: string, clip: Clip | null, launched?: ClipLaunch): void;
  /** A launch: the clip plays from beat `atBeat` on (null: a stop); `done` once in force. False: nothing plays there. */
  swapDimensionClip?(dimensionId: string, clip: NoteClip | null, atBeat: number, done?: (inForce?: boolean, fromBeat?: number) => void): boolean;
  cancelDimensionClipSwap?(dimensionId: string): void;
  /** A Drum Sequencer slot's beats changed. */
  setModulePattern?(dimensionId: string, slotId: string, pattern: SlotPattern | null): boolean;
  launchModuleParams?(dimensionId: string, slotId: string, values: ParamValues | null, atBeat?: number, done?: (inForce?: boolean) => void): boolean;
  setModuleAsset?(dimensionId: string, slotId: string, key: string, ref: string): boolean;
  /** Wire the dimensions in stages (series of parallel groups); null is the ladder. */
  setDimensionRouting?(stages: string[][] | null): Promise<boolean>;
  setBusRouting?(body: 'moon' | 'star', stages: string[][]): Promise<boolean>;
  setMixer?(values: Partial<MixerValues>): void;
  setMoon?(present: boolean): void;
  /** A spectrum probe on a slot's output that follows the slot's unit as it is rebuilt. */
  createModuleSpectrumTap?(dimensionId: string, slotId: string, frequencies: readonly number[]): SpectrumTap;
  /** The peak level of a slot's output, left and right, following the slot's unit as it is rebuilt. */
  createModuleLevelTap?(dimensionId: string, slotId: string): LevelTap;
  /** The level of one body group (`world` · `moon` · `star`), following the voice's bus as it is rebuilt. */
  createInputTap?(source: 'world' | 'moon' | 'star'): LevelTap;
  /** The level a World or Moon dimension leaves at, after its Channel's Level. */
  createDimensionLevelTap?(dimensionId: string): LevelTap;
  /** The peak level on a slot's wet path (silent when bypassed), following its unit as it is rebuilt. */
  createModuleWetTap?(dimensionId: string, slotId: string): { read(): number; dispose(): void };
  /** What a slot's unit reports, by label, following the slot's unit as it is rebuilt. */
  createModuleReadingsTap?(dimensionId: string, slotId: string, labels: readonly string[]): ReadingsTap;
  recentNotes?(dimensionId: string): readonly { key: number; velocity: number; at: number; off?: number }[];
  /** The voice's beat as its compiled modules hear it. */
  getMusicalTime?(): MusicalTimeReading;
  /** The transport's beat and the audio clock now, read together (a note's time on the grid). */
  noteBeat?(): { beats: number; beatsPerSec: number; nowSec: number };
  /** The voice's tonality (its deck's), as its note modules play in it. */
  tonality?(): Tonality;
  /** The note port at the head of a dimension; null when it plays the track (or nothing). */
  noteTarget?(dimensionId: string): unknown;
  /** The notes held on a dimension's note head now. */
  heldNotes?(dimensionId: string): readonly HeldNoteReading[];
  /** The notes a dimension's instrument is sounding now: a kit's struck pads, for their whole ring. */
  ringingNotes?(dimensionId: string): readonly HeldNoteReading[];
  /** The notes at a point of a dimension's note head, from its taps. */
  hopNotes?(dimensionId: string, place: 'in' | number): HopNotesReading | null;
  drumsReading?(dimensionId: string): DrumsView | null;
  clockReading?(dimensionId: string, slotId: string): { count: number; beat: number; span: number } | null;
  latentReading?(dimensionId: string): LatentReading | null;
  /** The track and the grains the instrument in a slot sounds. */
  createModuleTrackTap?(dimensionId: string, slotId: string): TrackTap;
  /** The grains the instrument in a slot was born with since the last read, for its Scene. */
  createModuleGrainTap?(dimensionId: string, slotId: string): EngineTap<SceneGrains>;
  /** What the instrument in a slot can't play on the backend that runs, by parameter. */
  getInstrumentLocks?(dimensionId: string, slotId: string): InstrumentLocks;
  /** The voice's transport as its instruments hear it. */
  getInstrumentContext?(): PanelContext;
  /** Called when the backend playing the track changed; returns the unsubscribe. */
  subscribeInstrumentSource?(listener: () => void): () => void;
  /** The effective loop state for the UI (loop-on by default until the first play applies
   *  it), so the loop control reflects the real state from interface load. */
  isLoopActive?(): boolean;
  /** The current quantized-start count-in snapshot (so a freshly-mounted Transport reads the
   *  armed state even if it mounted mid-wait). Inactive (or absent) → no count-in. */
  getCountInState?(): TransportCountIn;
  // The lean waveform DATA reads the kit timeline binds to (all already on AudioEngineAdapter).
  /** The current track's waveform JSON url (audiowaveform v2), resolved from trackData. */
  getWaveformUrl?(): string | null;
  /** Track duration in milliseconds. */
  getDurationMs?(): number;
  /** Live playhead position in milliseconds. */
  getCurrentPositionMs?(): number;
  /** Seek the engine to `ms`. */
  seekToMilliseconds?(ms: number): void | Promise<void>;
  /** Where the next start begins (the play-from cursor). */
  setStartPositionMs?(ms: number): void;
  /** The active loop range in MILLISECONDS (player.ts' native unit), or null. The kit works in
   *  seconds — `waveformData.getLoopRangeSec()` converts; do not read this raw as seconds. */
  getLoopRange?(): { start: number; end: number } | null;
  /** Set (and engage) the loop range in milliseconds. */
  setLoopRange?(startMs: number, endMs: number, opts?: { active?: boolean }): void;
  /** Clear the loop. */
  clearLoop?(): void;
  /** Engage / disengage the loop without changing its range. */
  setLoopEnabled?(enabled: boolean): void;
  /** A loop range is set (even if not engaged). */
  hasLoopRange?(): boolean;
  /** Whether a loop is currently engaged. */
  isLooping?(): boolean;
  /** This voice's DECK — its snapshot carries the native track BPM the loop grid uses, and this
   *  voice's own effective meter. Also exposes `onChange` directly (used for live meter updates). */
  getGridMarkerState?(): {
    getSnapshot?(): { trackBpm?: number | null; meter?: string | null };
    meter?: string | null;
    onChange?(listener: () => void): () => void;
  } | null;
  /** Linear peak level at one of the two user gain stages, for the level meter. */
  getChannelLevel?(channel: LevelChannel): number;
  /** The beat-grid origin (downbeat) in seconds. */
  getGridMarkerTimeSec?(): number;
  /** Set the beat-grid origin (seconds). Returns false when a room refused the write. */
  setGridMarkerTimeSec?(sec: number): boolean | void;
  /** The grains a running instrument renders: the listener now and on every change (null: none). */
  observeGrains?(listener: (source: GrainSource | null) => void): () => void;
  /** How the track plays; `engineFeaturesBlocked` while it streams. */
  getPlaybackStrategyInfo?(): { engineFeaturesBlocked?: boolean } | null;
  /** Download the whole track so its speed can change (lifts the mobile speed lock). */
  requestBufferedReload?(): Promise<boolean>;
  isBufferedReloadPending?(): boolean;
}

/** The static info-tag rows the `info` facade exposes, keyed by React info-menu value. Resolved
 *  from the focused orbiter`s `trackData` via `buildInfoTags` at the mount boundary. */
export type RawInfoTags = Record<string, InfoTagRow[]>;

/** The loaded track's and world's ids, read off the same `trackData` as the info rows. */
export interface RawInfoIds {
  trackId: string | null;
  worldId: string | null;
  orbiterId: string | null;
  /** The loaded Orbiter's rack (null: saved before racks). */
  rack: RackRecord | null;
  /** The voice was opened on an Orbiter with no audio named. */
  opensOrbiter: boolean;
  /** The World that voice was opened with (null: none named). */
  openedWorldId: string | null;
  /** The audio that plays, as a picker shows it. */
  audio: { id: string; title: string; imageUrl: string | null } | null;
}

export interface EngineSingletons {
  /** ParameterManager (`parameterManager`). */
  parameterManager: RawParameterManager;
  /**
   * The per-voice event channel engine surfaces subscribe to (panel-change, …). A multi tile
   * passes its own EventTarget so changes don't cross-talk; omit → `window` (single-orbiter, identical).
   */
  eventBus?: EventTarget | null;
  /** The voice this context is bound to (null for single-orbiter). */
  voiceId?: string | null;
  /** Per-voice sync ENABLE backend. Null → direct single-orbiter coordinator path. */
  syncEnableState?: {
    isEnabled: () => boolean;
    setEnabled: (enabled: boolean) => void;
    /** How many sibling voices in this tab want sync (in-tab session size). */
    syncedCount?: () => number;
  } | null;
  /**
   * MIDIController (`MIDIControllerInstance`); null when MIDI is unsupported.
   * A one-shot SNAPSHOT — fine for tests / when MIDI is already up. For the live
   * shell prefer `midiControllerProvider`, since the controller is created lazily
   * on first MIDI activation and may not exist yet at mount.
   */
  midiController?: RawMidiController | null;
  /**
   * Lazy resolver for the MIDIController, called on EVERY `midi` access. Lets
   * `midi.available` flip true (and registrations start working) once MIDI is
   * activated AFTER the shell mounted, instead of being frozen at mount time.
   * Takes precedence over `midiController` when provided.
   */
  midiControllerProvider?: () => RawMidiController | null;
  /** OrbitersEditMode (the dimension owner); null outside edit mode. */
  dimensionProvider?: RawDimensionProvider | null;
  /** PanelManager (the interaction-mode owner); null before it initializes. */
  panelManager?: RawPanelManager | null;
  /** The interaction panels to expose (id+action+label); empty when unwired. */
  panelOptions?: PanelOption[];
  /** TransportControl (`transportControl`); null when no engine/orbiter is wired
   *  (e.g. tests) → `transport.available` is false. */
  transportController?: RawTransportController | null;
  /** SyncCoordinator (`syncCoordinator`, a module singleton); null in tests → `sync.available` false. */
  syncCoordinator?: RawSyncCoordinator | null;
  /** The voice's LFO bank (`voice.lfoBank`), called on every access so it tolerates the bank not
   *  existing yet. Null → `lfo.available()` is false. */
  lfoBankProvider?: (() => RawLfoBank | null) | null;
  /** Lazy resolver for the singleton SensorController, called on EVERY `sensors` access (it's
   *  created lazily — PanelManager builds it on first Sensors-panel use — so a mount-time snapshot
   *  could be frozen null). Returns null until it's up → `sensors.available()` is false. */
  sensorsProvider?: (() => RawSensors | null) | null;
  /** Lazy resolver for the singleton WebRTCManager (desktop), called on EVERY `connection` access
   *  (created lazily with SensorController on first Sensors-panel use). Returns null until up / on
   *  mobile → `connection.available()` is false. */
  webRtcProvider?: (() => RawWebRTC | null) | null;
  /** Lazy resolver for the AudioEngineAdapter (the active voice's engine), called on EVERY access
   *  (the engine is built after audio init, so a mount-time snapshot could be frozen null). Returns
   *  null until up. */
  audioEngineProvider?: (() => RawAudioEngine | null) | null;
  /** The voice's scene effects (its 3D scene's runtime); null without a scene (tests, the 3D never built). */
  sceneRuntimeProvider?: (() => Pick<SceneRuntime, 'setScenes' | 'setParam' | 'cost' | 'drawing'> | null) | null;
  /** The voice's rack (what it runs), which outlives this context; null builds one for this context alone. */
  voiceRack?: VoiceRack | null;
  /** The voice's frame clock (its scene controller), for the Studio's Scene previews; null without a scene. */
  sceneFramesProvider?: (() => SceneFrames | null) | null;
  /** Resolver for the static info-tag rows (track/world/orbiter), called on every `info.getTags`
   *  access so it reflects the loaded track data + active dimension. Returns null/{} before load. */
  infoTagsProvider?: (() => RawInfoTags | null) | null;
  /** Resolver for the loaded track/world ids, called on every `info.trackId`/`info.worldId` read.
   *  Returns null before load. */
  infoIdsProvider?: (() => RawInfoIds | null) | null;
  /** The scene's canvas box (inset + re-fit). Null → both are no-ops (tests, no scene). */
  viewport?: EngineViewport | null;
  /** The MIDI-learn toggle (activates Web MIDI on first use). Null → `midi.toggleLearnMode` is a no-op. */
  midiLearnToggle?: (() => Promise<void>) | null;
}

export interface RawEngineCommands {
  params: EngineParams;
  dims: EngineDims;
  panels: EnginePanels;
  waveform: EngineWaveform;
  transport: EngineTransport;
  sync: EngineSync;
  /** Deck-owned per-player settings the multi-focus gang may replay (launch grid). */
  deck: { setLaunchGridBars(bars: number): void };
  /** A kick or a rate-in pick on THIS voice's own LFO, from its own values (×2 doubles each voice's rate). */
  lfo: Pick<EngineLfo, 'kick' | 'setRateIn'>;
}

/**
 * The DOM event the dimension owner dispatches on every active-dimension change
 * (from React OR the legacy chrome). The `dims.subscribe` listener keys on it so
 * the React selector re-reads `active()` whenever anything switches dimension.
 */
const DIMENSION_CHANGED_EVENT = 'orbiters:dimension-changed';

/**
 * The window event PanelManager dispatches on every active-panel change (from
 * React OR the legacy chrome). The `panels.subscribe` listener keys on it so the
 * React interaction menu re-reads `active()` whenever anything switches panel.
 */
const PANEL_CHANGE_EVENT = 'orbiters:panel-change';

/**
 * The window event TransportControl dispatches on every state change (from React OR
 * the legacy chrome). `transport.subscribe` keys on it so React reflects play/pause/stop
 * regardless of what drove the change (button, MIDI, keyboard, playback-end).
 */
const TRANSPORT_STATE_CHANGE_EVENT = 'orbiters:transport-state-change';
// The quantized-start count-in window event (emitted by AudioEngineAdapter when it schedules
// the delayed start, and on fire/cancel). Carries a `TransportCountIn` in `detail`.
const QUANTIZE_COUNTIN_EVENT = 'orbiters:quantize-countin';

/**
 * The document event broadcast on every loop-ENGAGED change (`detail.enabled`), by both the
 * transport bar's loop toggle (`waveform.setLoopActive`) and the kit Playback panel
 * (`useLoopControls`). `waveform.subscribeLoopActive` keys on it so the two surfaces stay linked
 * to the same engine loop regardless of which drove the change or when each mounted.
 */
const LOOP_TOGGLE_EVENT = 'ui:loop-toggle';

/**
 * The document event SensorController dispatches on every toggle change (from React, a remote
 * peer, or the legacy chrome). `sensors.subscribe` keys on it (+ the dimension-change event) so
 * the React sensor toggles re-read regardless of what drove the change.
 */
const SENSOR_CHANGED_EVENT = 'sensorToggleChanged';

/** The sensor axes the `sensors` facade exposes (x/y/z; 'distance' is not a UI toggle here). */
const SENSOR_AXES = new Set(['x', 'y', 'z']);

/**
 * The document event WebRTCManager dispatches whenever its live-connection state flips (its
 * `isConnected` accessor). `connection.subscribe` keys on it so the React connect button reflects
 * connect/disconnect regardless of what drove it (data channel, ICE failure, the modal).
 */
const CONNECTION_CHANGED_EVENT = 'orbiters:connection-changed';

/** The document event WebRTCManager dispatches to drive the React pairing dialog (Tier-1 migration):
 *  `{ open, view, reconnect, pairingInfo, sources }`. `connection.pairing.subscribe` keys on it. */
const PAIRING_EVENT = 'orbiters:sensor-pairing';

/** The window event DataManager dispatches when the loaded track/orbiter/world config changes
 *  (`dataManager:configUpdated`). The `info` facade keys on it so the static Track/World/Orbiter
 *  rows refresh when a new track loads mid-session, not just on a dimension switch. */
const CONFIG_UPDATED_EVENT = 'dataManager:configUpdated';


/**
 * Fire-and-forget a transport action: the React click handlers don't await, and a
 * misbehaving controller whose action rejects must NOT leak an unhandled rejection
 * (TransportControl already try/catches internally, but the boundary stays defensive).
 * Tolerates a sync (void) return too.
 */
/** What each built context holds in the realm (its play-capability binding), let go on release. */
const releases = new WeakMap<object, () => void>();

/** Let go of a context's voice in the realm's play registry: a removed tile is no longer callable. */
export function releaseEngineContext(context: EngineContextValue): void {
  releases.get(context)?.();
  releases.delete(context);
}

// The pairing view as last published, for callers that ask rather than listen (the assistant choosing a
// paired device). Realm-wide, like the one manager that publishes it: one listener for the page.
let lastPairing: PairingState | null = null;
let pairingWatched = false;
function watchPairing(): void {
  if (pairingWatched || typeof document === 'undefined') return;
  pairingWatched = true;
  document.addEventListener(PAIRING_EVENT, (event: Event) => {
    const detail = (event as CustomEvent).detail as (PairingState & { open: boolean }) | undefined;
    lastPairing = !detail || detail.open === false
      ? null
      : { view: detail.view, reconnect: detail.reconnect, pairingInfo: detail.pairingInfo, sources: detail.sources ?? [] };
  });
  // The manager publishes no close: the dialog shuts itself once a device connects (and on a
  // dismissal, below), so pairing is over there too.
  document.addEventListener(CONNECTION_CHANGED_EVENT, (event: Event) => {
    if ((event as CustomEvent).detail?.connected) lastPairing = null;
  });
}

const NO_VIEWPORT: EngineViewport = { setInset: () => {}, refit: () => {} };

function fireAndForget(result: void | Promise<void> | undefined): void {
  if (result && typeof (result as Promise<void>).catch === 'function') {
    (result as Promise<void>).catch(() => {});
  }
}

/**
 * Axis params probed (in order) to recover the active dimension when no dimension
 * provider is wired. The XYZ axes share a single active dimension, so the first
 * multidimensional one answers; probing the set avoids hardcoding a single 'x'.
 */
const FALLBACK_AXIS_PARAMS = ['x', 'y', 'z'] as const;

/**
 * The React face of a surface: its reads as they are (getters kept live), with the named writes
 * replaced — here, by the play capabilities that own them.
 */
function withWrites<T extends object>(surface: T, writes: Partial<T>): T {
  const descriptors = Object.getOwnPropertyDescriptors(surface) as PropertyDescriptorMap;
  for (const [method, value] of Object.entries(writes)) {
    descriptors[method] = { configurable: true, enumerable: true, writable: true, value };
  }
  return Object.defineProperties({}, descriptors) as T;
}

/**
 * Wrap the singletons in the narrow typed read-models the React UI consumes.
 * Pure: holds no React, performs no side-effects beyond the calls it forwards.
 */
export function createEngineContext({
  parameterManager,
  midiController = null,
  midiControllerProvider,
  dimensionProvider = null,
  panelManager = null,
  panelOptions = [],
  transportController = null,
  syncCoordinator = null,
  lfoBankProvider = null,
  sensorsProvider = null,
  webRtcProvider = null,
  audioEngineProvider = null,
  sceneRuntimeProvider = null,
  voiceRack = null,
  sceneFramesProvider = null,
  infoTagsProvider = null,
  infoIdsProvider = null,
  midiLearnToggle = null,
  viewport = null,
  // The per-voice event channel engine surfaces subscribe to (panel-change, …). Defaults to
  // `window` so single-orbiter is byte-identical; a multi tile passes its own EventTarget.
  eventBus = (typeof window !== 'undefined' ? (window as unknown as EventTarget) : null),
  // The voice this context is bound to (null for single-orbiter).
  voiceId = null,
  // Per-voice sync ENABLE backend (reads/writes this voice's flag, drives the shared
  // coordinator by the realm aggregate). Null → the direct single-orbiter coordinator path.
  syncEnableState = null,
}: EngineSingletons): EngineContextValue {
  // Resolve the controller lazily on every access. With a provider, MIDI can come
  // up AFTER mount and `available`/registration start working without a re-mount;
  // without one, fall back to the (constant) snapshot for tests / already-up MIDI.
  const resolveMidi = midiControllerProvider ?? (() => midiController);

  const rawParams: EngineParams = {
    get: (name, dimensionId = null) => parameterManager.getDimensionValue(name, dimensionId),
    getParameter: (name) => parameterManager.getParameter(name),
    subscribe: (controller, name, priority, dimensionId = null) =>
      parameterManager.subscribe(controller, name, priority, dimensionId),
    unsubscribe: (controller, name) => parameterManager.unsubscribe(controller, name),
    setDimensionValue: (name, dimensionId, value, source, priority, options) =>
      parameterManager.setDimensionValue(name, dimensionId, value, source, priority, options),
    setValue: (name, value, source, priority, options) =>
      parameterManager.setRawValue(name, value, source, priority, options),
    isLocked: (name) => parameterManager.isParameterLocked(name),
    isDimensionLocked: (name, dimensionId) => parameterManager.isParameterDimensionLocked(name, dimensionId),
  };

  const rawMidi: EngineMidi = {
    // Getter, not a snapshot: re-resolves each read so MIDI activated after mount
    // is reflected (was a one-shot `midiController != null`, frozen at mount).
    get available() {
      return resolveMidi() != null;
    },
    registerTarget: (binding) => resolveMidi()?.registerMidiLearnTarget(binding),
    unregisterTarget: (id) => resolveMidi()?.unregisterMidiLearnTarget(id),
    exitLearnMode: () => resolveMidi()?.exitMidiLearnMode?.(),
    toggleLearnMode: async () => {
      await midiLearnToggle?.();
    },
    currentOrbiterId: () => resolveMidi()?.getActiveOrbiterId?.() ?? null,
    currentCollectionId: () => resolveMidi()?.getActiveCollectionId?.() ?? null,
    reloadPersistedMappings: async () => {
      await resolveMidi()?.reloadPersistedMappings?.();
    },
    replaceMappings: (args) => replaceScopedMappings(args),
  };

  const rawDims: EngineDims = {
    list: () => (dimensionProvider ? dimensionProvider.getAvailableDimensions() : []),
    // Prefer the provider's active id (authoritative). With no provider, fall back
    // to the active dimension off the first multidimensional axis param — the axes
    // share one active dimension, so any of them answers. Probing the set (not a
    // single hardcoded 'x') means the fallback survives if 'x' isn't registered or
    // the axis naming changes.
    active: () => {
      if (dimensionProvider) return dimensionProvider.getActiveDimensionId();
      for (const axis of FALLBACK_AXIS_PARAMS) {
        const p = parameterManager.getParameter(axis);
        if (p?.isMultidimensional) return p.activeDimensionId ?? null;
      }
      return null;
    },
    // Through the provider when present (full hydration); otherwise PM's flat switch.
    setActive: (dimensionId) =>
      dimensionProvider
        ? dimensionProvider.setActiveDimension(dimensionId)
        : parameterManager.setActiveDimension(dimensionId),
    setEnabledCount: (count) => dimensionProvider?.setEnabledDimensionCount?.(count),
    // Per-voice: re-read on THIS voice's dimension switch only (a sibling tile's switch is filtered out).
    subscribe: (listener) => onDimensionChanged(listener),
  };

  const rawPanels: EnginePanels = {
    list: () => (panelManager ? panelOptions : []),
    active: () => panelManager?.getActivePanel() ?? null,
    activate: (panelId) => panelManager?.activatePanel(panelId),
    subscribe: (listener) => {
      // Per-voice: this tile's PanelManager broadcasts on the SAME eventBus we listen to here, so a
      // panel change in another tile does not re-render this one. (window for single-orbiter.)
      if (!eventBus || !panelManager) return () => {};
      eventBus.addEventListener(PANEL_CHANGE_EVENT, listener);
      return () => eventBus.removeEventListener(PANEL_CHANGE_EVENT, listener);
    },
  };

  // Some engine signals stay on the shared `document` event (loop-toggle, dimension-
  // changed) because active-voice / legacy listeners depend on them; the per-tile React surfaces filter
  // by voiceId instead. An event targets THIS voice unless BOTH ids are present and differ — so single-
  // orbiter (voiceId null) and any unstamped legacy dispatch always pass (byte-identical).
  const eventTargetsThisVoice = (evtVoiceId: string | null | undefined): boolean =>
    voiceId == null || evtVoiceId == null || evtVoiceId === voiceId;

  // Subscribe to dimension-changed for THIS voice only (filters out sibling tiles' switches so e.g. a
  // dimension change in tile A doesn't clear tile B's monitor). `document`-based: the dispatchers
  // (OrbitersEditMode per-voice, KeyboardController active-voice) stamp the originating voiceId.
  const onDimensionChanged = (handler: (event: Event) => void): (() => void) => {
    if (typeof document === 'undefined') return () => {};
    const wrapped = (event: Event) => {
      const evtVoiceId = (event as CustomEvent<{ voiceId?: string | null }>).detail?.voiceId;
      if (eventTargetsThisVoice(evtVoiceId)) handler(event);
    };
    document.addEventListener(DIMENSION_CHANGED_EVENT, wrapped);
    return () => document.removeEventListener(DIMENSION_CHANGED_EVENT, wrapped);
  };

  // Loop-toggle shares dimension-changed's shape: a `document` event the active-voice Interaction
  // loop-default recorder + the (per-voice) usage-events listener must still hear, so per-tile surfaces
  // stamp/filter by voiceId rather than use a private eventBus. `source` ('transport' vs 'waveform')
  // lets the kit panel ignore its OWN broadcasts. One writer + one filtered subscriber, shared by the
  // transport button (`waveform`) and the kit panel (`waveformData`).
  const dispatchLoopToggle = (enabled: boolean, source: 'transport' | 'waveform'): void => {
    if (typeof document === 'undefined') return;
    // Stamp voiceId ONLY for a multi tile (voiceId set). Single-orbiter (voiceId null) omits it so the
    // `ui:loop-toggle` detail is byte-identical to before — `{ enabled, source }`, no extra field.
    const detail = voiceId == null ? { enabled, source } : { enabled, source, voiceId };
    document.dispatchEvent(new CustomEvent(LOOP_TOGGLE_EVENT, { detail }));
  };
  const onLoopToggle = (handler: (detail: { enabled: boolean; source?: string }) => void): (() => void) => {
    if (typeof document === 'undefined') return () => {};
    const wrapped = (event: Event) => {
      const detail = (event as CustomEvent<{ enabled?: boolean; source?: string; voiceId?: string | null }>).detail;
      if (!eventTargetsThisVoice(detail?.voiceId)) return; // another tile's loop — ignore
      handler({ enabled: Boolean(detail?.enabled), source: detail?.source });
    };
    document.addEventListener(LOOP_TOGGLE_EVENT, wrapped);
    return () => document.removeEventListener(LOOP_TOGGLE_EVENT, wrapped);
  };

  // The `waveform` facade — the shared LOOP on/off the transport bar's loop button drives.
  // The full loop CHROME lives in the kit Playback panel (`waveformData` + useLoopControls); this only
  // owns the engaged-state toggle, broadcasting `ui:loop-toggle` so the transport button and the kit
  // panel stay linked to the same engine loop.
  const rawWaveform: EngineWaveform = {
    setLoopActive: (enabled) => {
      // Drive the engine loop directly: engage an existing range or create a full-track loop.
      const engine = resolveAudioEngine();
      if (!engine) return;
      if (enabled) {
        if (engine.hasLoopRange?.()) {
          engine.setLoopEnabled?.(true);
        } else {
          const durMs = engine.getDurationMs?.() ?? 0;
          if (durMs > 0) engine.setLoopRange?.(0, durMs, { active: true });
        }
      } else {
        engine.setLoopEnabled?.(false);
      }
      // Stamp this voice's id (see dispatchLoopToggle) so sibling tiles ignore it while the shared
      // document listeners (Interaction loop-default recorder, usage-events) still hear it.
      dispatchLoopToggle(enabled, 'transport');
    },
    // The EFFECTIVE loop state (loop-on by default before the first play applies it), so the
    // header toggle's initial render is correct from frame 0 (no off→on flash).
    getLoopActive: (): boolean => Boolean(resolveAudioEngine()?.isLoopActive?.() ?? false),
    subscribeLoopActive: (listener) => {
      if (typeof document === 'undefined') return () => {};
      // Honour the contract — emit the CURRENT loop state immediately so a control mounted before any
      // loop event (the header loop toggle) reflects it from load.
      listener(rawWaveform.getLoopActive());
      return onLoopToggle((detail) => listener(detail.enabled));
    },
  };

  // TransportControl facade (T5). The async play/pause/stop/toggle are
  // fire-and-forget (the React click handlers don't await). State is read live and
  // changes arrive via the window event, so React tracks transport regardless of what
  // drove it (button, MIDI through the still-mounted legacy chrome, keyboard, end-of-track).
  const rawTransport: EngineTransport = {
    get available() {
      return transportController != null;
    },
    pauseEveryVoice: () => {
      for (const voice of voiceRegistry.all()) {
        const tc = (voice as { transportControl?: { isPlaying?(): boolean; pause?(): unknown } } | null)?.transportControl;
        if (tc?.isPlaying?.()) fireAndForget(tc.pause?.() as void | Promise<void>);
      }
    },
    getState: () => transportController?.getState() ?? 'stopped',
    isPlaying: () => transportController?.isPlaying() ?? false,
    play: () => fireAndForget(transportController?.play()),
    pause: () => fireAndForget(transportController?.pause()),
    stop: () => fireAndForget(transportController?.stop()),
    toggle: () => fireAndForget(transportController?.toggle()),
    subscribe: (listener) => {
      if (typeof window === 'undefined') return () => {};
      const handler = (event: Event) => {
        const detail = (event as CustomEvent).detail as { state?: TransportState } | undefined;
        const state = detail?.state;
        if (state === 'playing' || state === 'paused' || state === 'stopped') {
          listener(state);
        }
      };
      // Per-voice: this tile's TransportControl dispatches on the same eventBus (window for single).
      if (!eventBus) return () => {};
      eventBus.addEventListener(TRANSPORT_STATE_CHANGE_EVENT, handler);
      return () => eventBus.removeEventListener(TRANSPORT_STATE_CHANGE_EVENT, handler);
    },
    // The quantized-start count-in. The adapter owns the state (single owner) — read the live
    // snapshot for the initial render (covers mounting mid-wait), then track the window event. The
    // adapter resolver is lazy (audio inits after mount), so `getCountIn` re-resolves on every call.
    getCountIn: () => resolveAudioEngine()?.getCountInState?.() ?? { active: false },
    subscribeCountIn: (listener) => {
      // Per-voice: this tile's AudioEngineAdapter mirrors its count-in on the SAME eventBus we listen to
      // here, so another tile's count-in doesn't drive this one. (window for single-orbiter, identical.)
      if (!eventBus) return () => {};
      const handler = (event: Event) => {
        const detail = (event as CustomEvent).detail as TransportCountIn | undefined;
        listener(detail ?? { active: false });
      };
      eventBus.addEventListener(QUANTIZE_COUNTIN_EVENT, handler);
      return () => eventBus.removeEventListener(QUANTIZE_COUNTIN_EVENT, handler);
    },
  };

  // The voice's LFO bank, resolved on each call (tolerates it not existing yet). Its values are
  // parameters, written through `params`; this reads what they do not say.
  const resolveLfo = lfoBankProvider ?? (() => null);
  // The `sync` facade: the header SYNC enable toggle over the singleton SyncCoordinator. The shared
  // BPM rides its own PM param; this is only the tempo-sync enable. `enable()` can fail silently
  // (adapter won't connect → no status event), so the toggle re-reads `isEnabled` on the event.
  const rawSync: EngineSync = {
    available: syncCoordinator != null,
    // Per-voice sync ENABLE when a `syncEnableState` is supplied (multi tile reads/writes its
    // OWN flag; the shared coordinator is driven by the realm aggregate inside it). No state → the
    // direct single-orbiter coordinator path (byte-identical).
    isEnabled: () => (syncEnableState ? syncEnableState.isEnabled() : Boolean(syncCoordinator?.isEnabled)),
    setEnabled: (enabled) => {
      if (syncEnableState) {
        syncEnableState.setEnabled(enabled);
        return;
      }
      if (!syncCoordinator) return;
      if (enabled) syncCoordinator.enable();
      else syncCoordinator.disable();
    },
    // How many OTHERS are in the session — LIVE + room-scoped. Reads `sessionPeerCount`
    // (the room/WebSocket adapter's server-scoped peer set, 0 for in-tab) so cross-room / cross-tab peers
    // never inflate the badge. The status event carries peer changes so the SyncStack re-reads on
    // `subscribe`. NaN/missing → 0.
    peerCount: () => {
      const n = Number(syncCoordinator?.sessionPeerCount);
      return Number.isFinite(n) && n > 0 ? n : 0;
    },
    // Σ of other tabs' announced synced-voice counts — the badge's cross-tab source, so a multi-orbiter
    // tab counts as its true voice count (not 1 connection). Room-scoped (0 in-tab). NaN/missing → 0.
    remoteSyncedVoiceCount: () => {
      const n = Number(syncCoordinator?.sessionRemoteVoiceCount);
      return Number.isFinite(n) && n > 0 ? n : 0;
    },
    // How many voices in THIS tab want sync (incl. self when this tile is on). Multi reads the
    // per-voice aggregate; single-orbiter (no syncEnableState) counts itself via the coordinator's
    // enable. The SYNC badge adds this to peerCount so two synced in-tab orbiters show "2".
    inTabSyncedCount: () =>
      syncEnableState?.syncedCount
        ? syncEnableState.syncedCount()
        : (Boolean(syncCoordinator?.isEnabled) ? 1 : 0),
    subscribe: (listener) => {
      // Subscribe to the conductor's session-level status surface directly (replaces the
      // `orbiters:sync-status-change` window event). Null coordinator (tests) → no-op subscription.
      if (!syncCoordinator?.onStatusChange) return () => {};
      const unsub = syncCoordinator.onStatusChange(() => listener());
      return () => unsub();
    },
  };

  const rawLfo: EngineLfo = {
    available: () => resolveLfo() != null,
    // No bank yet: the axis's own LFO in the active dimension all the same (dimension I's off the World's).
    lfoOf: (axis) => resolveLfo()?.lfoOf(axis as never) ?? lfoAt(axis, rawDims.active()) ?? (`1${axis}` as LfoId),
    dimensions: () => resolveLfo()?.dimensions() ?? dimensionCount(null),
    isOn: (axis) => resolveLfo()?.isOn(axis as never) ?? false,
    definition: (id) => resolveLfo()?.definition(id) ?? { ...DEFAULT_LFO_VALUES },
    rateHz: (id) => resolveLfo()?.rateHz(id) ?? DEFAULT_LFO_VALUES.hz,
    // No bank yet means the World has not spoken: nothing is ruled out.
    rateIns: () => resolveLfo()?.rateIns() ?? rateInsOf(null),
    bodyRates: () => resolveLfo()?.bodyRates() ?? {},
    kick: (id, step) => resolveLfo()?.kick(id, step),
    setRateIn: (id, rateIn) => resolveLfo()?.setRateIn(id, rateIn),
    load: (record) => resolveLfo()?.load(record),
    setDimensions: (count, world) => resolveLfo()?.setDimensions(count, world),
    subscribeEdits: (listener) => resolveLfo()?.subscribeEdits(listener) ?? (() => {}),
    subscribe: (listener) => {
      // The bank dispatches on this voice's bus, so another tile's change doesn't re-read this one.
      const offBank = resolveLfo()?.subscribe(listener) ?? (() => {});
      const offDim = onDimensionChanged(listener);
      return () => {
        offBank();
        offDim();
      };
    },
  };

  // The `sensors` facade: per-axis device-motion switch for THIS voice. The switch is the voice's
  // `x-sensor-enable` parameter, per dimension, like the Cosmic LFO's — but a press also settles whose
  // phone drives the axis, and there is one SensorController per client (one phone in one hand). So
  // presses go through `sensorSwitches`, which writes the deck's switch and keeps who drives it, and
  // every tile reads and presses its own; the controller only ever works the device behind the
  // focused deck's switch. Tolerates a null controller (unavailable + safe
  // defaults) so tests / pre-init mounts don't throw. In a room the same store carries every deck's
  // switch to every client, including one that never opened the Sensors panel and so has no
  // controller at all, yet still must see the other player's toggle lit and be able to press it off.
  const resolveSensors = sensorsProvider ?? (() => null);
  // Single-orbiter mounts have no voice of their own; the switch belongs to the one voice there is.
  const switchVoiceId = () => voiceId ?? sensorSwitches.defaultSensorVoiceId();
  const rawSensors: EngineSensors = {
    available: (axis) => SENSOR_AXES.has(axis)
      && (sensorSwitches.isRoomActive() || resolveSensors() != null),
    // A `dimensionId` names a Moon or Star dimension the player picked (`moon:II`); none is the
    // dimension the World is playing.
    isEnabled: (axis, dimensionId) => SENSOR_AXES.has(axis)
      && sensorSwitches.isSensorEnabledOn(switchVoiceId(), dimensionId, axis),
    setEnabled: (axis, enabled, dimensionId) => {
      if (!SENSOR_AXES.has(axis)) return;
      sensorSwitches.pressSensor(switchVoiceId(), axis, enabled, { dimensionId });
    },
    // Whose device is on this axis — a room client id, or null when it is off or nobody can be
    // named. Solo there is only one answer and it is not worth drawing, so it is null.
    driver: (axis, dimensionId) => (SENSOR_AXES.has(axis) ? sensorSwitches.sensorDriver(switchVoiceId(), axis, dimensionId) : null),
    calibrate: () => resolveSensors()?.calibrateDevice(),
    subscribe: (listener) => {
      if (typeof document === 'undefined') return () => {};
      document.addEventListener(SENSOR_CHANGED_EVENT, listener);
      const offDim = onDimensionChanged(listener); // per-voice dimension re-read
      // …and this deck's own switch, which moves when the other player presses it.
      const offRoom = sensorSwitches.subscribeVoiceSensors(switchVoiceId(), listener);
      return () => {
        document.removeEventListener(SENSOR_CHANGED_EVENT, listener);
        offDim();
        offRoom();
      };
    },
  };

  // The `connection` facade: device-pairing (WebRTC) state + the connect modal, for the sensor
  // connection button. Lazy provider (the manager is built with SensorController on Sensors-panel
  // use). Null-tolerant so tests / pre-init / mobile don't throw.
  const resolveWebRtc = webRtcProvider ?? (() => null);
  watchPairing();
  const rawConnection: EngineConnection = {
    available: () => resolveWebRtc() != null,
    isConnected: () => Boolean(resolveWebRtc()?.isConnected),
    // Has a device paired at any point this session (still live, or dropped)? The device button only
    // exists once there IS a device to talk about, and the sensors panel only offers a first-time QR
    // while there isn't. Latched in the manager, so it survives the disconnect it describes.
    hasPaired: () => Boolean(resolveWebRtc()?.hasPairedThisSession),
    // Focus THIS voice first. The pairing dialog is realm-global (one manager, one document event)
    // and only the ACTIVE voice's dialog renders it — so pressing tile B's device button while tile A
    // was focused opened the QR over A, and B, whose button you pressed, showed nothing. Pressing a
    // tile's own button is a statement about that tile.
    openConnect: () => {
      if (voiceId != null && voiceRegistry.get(voiceId)) voiceRegistry.setActive(voiceId);
      resolveWebRtc()?.handleConnectionButtonClick();
    },
    subscribe: (listener) => {
      if (typeof document === 'undefined') return () => {};
      document.addEventListener(CONNECTION_CHANGED_EVENT, listener);
      return () => document.removeEventListener(CONNECTION_CHANGED_EVENT, listener);
    },
    pairing: {
      // The manager publishes the pairing view on `orbiters:sensor-pairing` (Tier-1 migration);
      // re-shape the CustomEvent detail into the typed PairingState (or null on close).
      subscribe: (listener) => {
        if (typeof document === 'undefined') return () => {};
        const handler = (event: Event) => {
          const detail = (event as CustomEvent).detail as
            | (PairingState & { open: boolean })
            | undefined;
          if (!detail || detail.open === false) {
            listener(null); // always forward CLOSE so no tile's dialog gets stuck open
            return;
          }
          // The device connection is realm-global (ONE WebRTCManager for all voices), but this
          // pairing event is on `document` and every voice's dialog subscribes to it — so N open orbiters
          // used to stack N identical connect/reconnect modals. Show it on exactly ONE voice: the active
          // one (the orbiter you're pairing/reconnecting for). Single-orbiter (voiceId null) always owns.
          if (voiceId != null && voiceId !== voiceRegistry.activeId) return;
          listener({
            view: detail.view,
            reconnect: detail.reconnect,
            pairingInfo: detail.pairingInfo,
            sources: detail.sources ?? [],
          });
        };
        document.addEventListener(PAIRING_EVENT, handler);
        return () => document.removeEventListener(PAIRING_EVENT, handler);
      },
      useConnectedSource: (source) => resolveWebRtc()?.connectToSharedLocalSource(source),
      connectNewDevice: (reconnect) => resolveWebRtc()?.requestDirectConnection(reconnect),
      close: () => {
        lastPairing = null;
        resolveWebRtc()?.notifyPairingClosed();
      },
      current: () => lastPairing,
    },
  };

  const resolveAudioEngine = audioEngineProvider ?? (() => null);

  // The `levels` facade — signal level at each user gain stage, for the gain rail's meter. No
  // subscription on purpose: the meter samples this from its own frame loop and writes the DOM
  // directly, so level never enters React state (see EngineLevels).
  const levels: EngineLevels = {
    read: (channel: LevelChannel) => resolveAudioEngine()?.getChannelLevel?.(channel) ?? 0,
  };

  // The `waveformData` facade — the kit timeline's DATA surface. Thin, seconds-normalized
  // wrappers over the active voice's AudioEngineAdapter (the existing position/seek/loop owner). No
  // ticker here: the kit panel runs the single RAF for the playhead while it is mounted (the Peaks
  // path's TonePeaksAdapter is the same single owner when Peaks renders instead — only one mounts).
  // The cue (where the next start begins) as the player last set it: the engine forgets its own on
  // a start or a seek, and the waveform's marker and play's undo read this one.
  let cueSec = 0;
  const cueListeners = new Set<(sec: number) => void>();
  const setCue = (sec: number) => {
    cueSec = sec;
    cueListeners.forEach((listener) => listener(sec));
  };
  const rawWaveformData: EngineWaveformData = {
    getWaveformUrl: () => resolveAudioEngine()?.getWaveformUrl?.() ?? null,
    getDurationSec: () => (resolveAudioEngine()?.getDurationMs?.() ?? 0) / 1000,
    getPositionSec: () => (resolveAudioEngine()?.getCurrentPositionMs?.() ?? 0) / 1000,
    seek: (sec) => {
      void resolveAudioEngine()?.seekToMilliseconds?.(Math.max(0, sec) * 1000);
    },
    setStartPositionSec: (sec) => {
      resolveAudioEngine()?.setStartPositionMs?.(Math.max(0, sec) * 1000);
      setCue(Math.max(0, sec));
    },
    getStartPositionSec: () => cueSec,
    subscribeCue: (listener) => {
      cueListeners.add(listener);
      return () => cueListeners.delete(listener);
    },
    getLoopRangeSec: (): WaveformLoopRange | null => {
      // player.ts stores + returns the loop range in MILLISECONDS (set via setLoopRange(startMs,endMs));
      // the kit works in seconds, so convert here (mirrors the sec→ms in setLoopSec below).
      const r = resolveAudioEngine()?.getLoopRange?.();
      return r ? { startSec: r.start / 1000, endSec: r.end / 1000 } : null;
    },
    setLoopSec: (loop) => {
      const engine = resolveAudioEngine();
      if (!engine) return;
      if (loop) engine.setLoopRange?.(loop.startSec * 1000, loop.endSec * 1000, { active: true });
      else engine.clearLoop?.();
    },
    // Use the EFFECTIVE loop state (loop-on-by-default before the first play applies it) —
    // the same read the transport loop button uses — so the kit panel + transport button agree.
    isLoopActive: () => resolveAudioEngine()?.isLoopActive?.() ?? resolveAudioEngine()?.isLooping?.() ?? false,
    setLoopActive: (active) => resolveAudioEngine()?.setLoopEnabled?.(active),
    hasLoopRange: () => resolveAudioEngine()?.hasLoopRange?.() ?? false,
    getTrackBpm: () => {
      const bpm = resolveAudioEngine()?.getGridMarkerState?.()?.getSnapshot?.()?.trackBpm;
      return typeof bpm === 'number' && Number.isFinite(bpm) && bpm > 0 ? bpm : null;
    },
    getMeterId: () => resolveAudioEngine()?.getGridMarkerState?.()?.meter ?? null,
    // The deck's own onChange (not the eventBus/window pattern the other subscribes here use).
    // Meter is per-voice — changed only by a local edit (Deck.setMeter). The listener re-reads
    // getMeterId on any deck change; useSyncExternalStore's string-equality bail-out ignores
    // non-meter ones.
    subscribeMeterChange: (listener) => {
      const unsub = resolveAudioEngine()?.getGridMarkerState?.()?.onChange?.(() => listener());
      return typeof unsub === 'function' ? unsub : () => {};
    },
    getGridMarkerSec: () => resolveAudioEngine()?.getGridMarkerTimeSec?.() ?? 0,
    // True ONLY when an engine actually applied the move, so the caller can skip the persist that
    // normally follows. `!== false` would have read a missing engine (undefined) as success and
    // persisted a downbeat to the user's track settings that nothing ever applied.
    setGridMarkerSec: (sec) => resolveAudioEngine()?.setGridMarkerTimeSec?.(sec) === true,
    // Per-voice: this tile's DataManager dispatches config-update on the SAME eventBus, so the kit
    // waveform re-reads on ITS voice's track load, not a sibling tile's. (window for single-orbiter.)
    subscribeConfig: (listener) => {
      if (!eventBus) return () => {};
      eventBus.addEventListener(CONFIG_UPDATED_EVENT, listener);
      return () => eventBus.removeEventListener(CONFIG_UPDATED_EVENT, listener);
    },
    // The kit panel's loop broadcast/subscribe — same shared `document` event +
    // voiceId stamp/filter as the transport button (`dispatchLoopToggle`/`onLoopToggle`). `source:
    // 'waveform'` lets useLoopControls ignore its OWN broadcasts (re-read only on external changes).
    broadcastLoopToggle: (enabled, source = 'waveform') => dispatchLoopToggle(enabled, source),
    subscribeLoopToggle: (listener) => onLoopToggle(listener),
  };

  // The `info` facade: the static metadata rows for the Info panel's non-Monitor views. Resolves
  // the focused orbiter`s `trackData` → `buildInfoTags` on each read (cheap; reflects the active dimension for
  // the orbiter view). Re-reads on a dimension switch (orbiter axis rows) AND on a config update
  // (a new track/orbiter/world loaded mid-session → all rows change).
  const resolveInfoTags = infoTagsProvider ?? (() => null);
  // Whether the voice plays a track, read once per rack (the load plan is not free). The Studio is
  // fixed for the page.
  const inStudio = isStudioEnabled();
  let playsTrackOf: { rack: unknown; plays: boolean } = { rack: undefined, plays: true };
  const info: EngineInfo = {
    // A notes Orbiter loads no audio, whatever the session names: there is no audio to show.
    getTags: (mode) => (mode === 'track' && !info.playsTrack() ? NO_ROWS : resolveInfoTags()?.[mode] ?? NO_ROWS),
    trackId: () => infoIdsProvider?.()?.trackId ?? null,
    worldId: () => infoIdsProvider?.()?.worldId ?? null,
    orbiterId: () => infoIdsProvider?.()?.orbiterId ?? null,
    rack: () => infoIdsProvider?.()?.rack ?? null,
    opensOrbiter: () => infoIdsProvider?.()?.opensOrbiter === true,
    playsTrack: () => {
      // The Studio's audio is its draft's to decide (the saved rack is not what it edits).
      if (inStudio) return true;
      const rack = infoIdsProvider?.()?.rack ?? null;
      if (rack !== playsTrackOf.rack) playsTrackOf = { rack, plays: !rackPlaysNoTrack(rack) };
      return playsTrackOf.plays;
    },
    audio: () => infoIdsProvider?.()?.audio ?? null,
    playAudio: (trackId) => {
      const ids = infoIdsProvider?.();
      if (!eventBus || !ids?.orbiterId) return;
      // The Orbiter stays, and the World it was opened with. With none named, none is asked for:
      // each audio then shows its own, whatever was picked before it.
      const request = { trackId, orbiterId: ids.orbiterId, entangledWorldId: ids.openedWorldId };
      eventBus.dispatchEvent(new CustomEvent('orbiters:session-load', {
        detail: { session: { ...request, requested: request, source: PLAY_AUDIO_SOURCE }, payload: { source: PLAY_AUDIO_SOURCE } },
      }));
    },
    subscribe: (listener) => {
      // Per-voice: this tile's DataManager dispatches config-update on the SAME eventBus we listen to
      // here, so a new track loading in another tile doesn't refresh this one's info rows. (window for
      // single-orbiter, identical.) The dimension re-read stays on `document` (migrated separately).
      if (eventBus) eventBus.addEventListener(CONFIG_UPDATED_EVENT, listener);
      // Per-voice dimension re-read (filtered by voiceId); config-update already per-voice via eventBus.
      const offDim = onDimensionChanged(listener);
      return () => {
        if (eventBus) eventBus.removeEventListener(CONFIG_UPDATED_EVENT, listener);
        offDim();
      };
    },
  };

  // The `modules` facade is the voice's rack (src/voice/voiceRack.ts): it outlives this context, which
  // the interface builds again with every session the voice loads. A context built with no voice
  // rack (a test, a host with no voice) builds one of its own and lets it go with itself.
  const ownRack = voiceRack ? null : createVoiceRack({
    voiceId,
    parameterManager,
    engine: resolveAudioEngine,
    scenes: () => sceneRuntimeProvider?.() ?? null,
    dimensions: () => dimensionProvider,
    transport: { getState: () => rawTransport.getState(), isPlaying: () => rawTransport.isPlaying(), loopActive: () => rawWaveform.getLoopActive() },
    act: (name, args, mode) => act(name, args, mode),
    onEngineChange: (listener) => rawTransport.subscribe(() => listener()),
  });
  const modules: EngineModules = (voiceRack ?? ownRack!).modules;
  // What the voice shows of its Orbiter's look (the Studio drives it; the World's axes drive its Ring).
  const lookRuntime = () => ((voiceId != null ? voiceRegistry.get(voiceId) : null) ?? voiceRegistry.getActive())?.look ?? null;

  // The deck: this voice's player settings. Every read resolves the deck afresh (a voice swaps its
  // deck on a new track), and the change stream is the window fan-out filtered to this deck, which
  // survives that swap where a listener on one deck object would not.
  const SPEED_LOCK_EVENT = 'orbiters:speed-control-lock';
  const rawDeck: EngineDeck = {
    read: () => {
      const deck = deckFor(voiceId);
      return {
        launchGridBars: deck?.launchGridBars ?? 0,
        warp: deck?.warp !== false,
        speedLocked: deck?.speedLocked === true,
        tempoMissing: deck?.tempoMissing === true,
        featuresBlocked: resolveAudioEngine()?.getPlaybackStrategyInfo?.()?.engineFeaturesBlocked === true,
        tonality: deck?.tonality ?? { ...DEFAULT_TONALITY },
        keySync: deck?.keySync !== false,
        scaleSync: deck?.scaleSync !== false,
        orbiterOffsetMs: deck?.orbiterOffsetMs ?? 0,
        meter: deck?.meter ?? DEFAULT_METER_ID,
        tempo: deck?.tempo ?? null,
        orbiterPlay: deck?.orbiterPlay ?? null,
        audioTonality: deck?.trackTonality ?? null,
        audioTempo: deck?.audioTempo ?? null,
      };
    },
    subscribe: (listener) => {
      if (typeof window === 'undefined') return () => {};
      const onDeck = (event: Event) => {
        const detail = (event as CustomEvent).detail as { voiceId?: string | null; reason?: string } | undefined;
        const own = deckFor(voiceId)?.voiceId ?? voiceId;
        if (detail?.voiceId != null && own != null && detail.voiceId !== own) return;
        listener(detail?.reason ?? null);
      };
      const onSpeedLock = () => listener(null);
      window.addEventListener(WRAP_GRID_CHANGE_EVENT, onDeck);
      document.addEventListener(SPEED_LOCK_EVENT, onSpeedLock);
      return () => {
        window.removeEventListener(WRAP_GRID_CHANGE_EVENT, onDeck);
        document.removeEventListener(SPEED_LOCK_EVENT, onSpeedLock);
      };
    },
    setLaunchGridBars: (bars) => deckFor(voiceId)?.setLaunchGridBars(bars),
    setWarp: (enabled) => commitWarpFromUi(enabled, voiceId),
    commitTempo: (bpm) => commitTrackBpmFromUi(bpm, voiceId),
    commitGridMarker: (sec) => commitGridMarkerFromUi(sec, voiceId),
    previewMeter: (meterId) => { setTrackMeterLiveFromUi(meterId, voiceId); },
    commitMeter: (meterId) => { commitTrackMeterFromUi(meterId, voiceId); },
    setTonality: (tonality) => { commitTonalityFromUi(tonality, voiceId); },
    setOrbiterPlay: (play, options) => deckFor(voiceId)?.setOrbiterPlay(play, options),
    setKeySync: (on) => deckFor(voiceId)?.setKeySync(on),
    setScaleSync: (on) => deckFor(voiceId)?.setScaleSync(on),
    previewOrbiterOffset: (ms) => { setOrbiterOffsetLiveFromUi(ms, voiceId); },
    commitOrbiterOffset: (ms) => { commitOrbiterOffsetFromUi(ms, voiceId); },
    canUnlockSpeed: () => {
      const engine = resolveAudioEngine();
      return typeof engine?.requestBufferedReload === 'function' && engine.isBufferedReloadPending?.() !== true;
    },
    unlockSpeed: async () => {
      const engine = resolveAudioEngine();
      if (typeof engine?.requestBufferedReload !== 'function') return false;
      return (await engine.requestBufferedReload()) === true;
    },
  };

  // This voice's place in the realm. Single-orbiter (no voice id) is the only voice: always primary.
  // The voice this UI stands for: its own, or for a page's only Orbiter the active one.
  const ownerVoiceId = (): string | null => voiceId ?? voiceRegistry.activeId ?? null;
  const tile: EngineTile = {
    isPrimary: () => voiceId == null || voiceRegistry.activeId === voiceId,
    ownerVoiceId,
    isSelected: () => voiceId != null && voiceRegistry.isSelected(voiceId),
    subscribe: (listener) => {
      const offActive = voiceRegistry.onActiveChange(() => listener());
      const offSelection = voiceRegistry.onSelectionChange(() => listener());
      return () => { offActive(); offSelection(); };
    },
    cell: () => {
      const entry = voiceId != null ? voiceRegistry.get(voiceId) : voiceRegistry.getActive();
      const cell = (entry as { themeRoot?: unknown } | null)?.themeRoot;
      return cell instanceof HTMLElement ? cell : null;
    },
    canCloseStage: () => voiceRegistry.canCloseStage(voiceId),
    subscribeStage: (listener) => voiceRegistry.onVoicesChange(() => listener()),
    closeStage: () => voiceRegistry.closeStage(voiceId),
  };

  // The camera rig always binds a real voice id, so single-orbiter writes under the active voice's.
  const cameraVoiceId = ownerVoiceId;
  const rawCamera: EngineCamera = {
    available: () => cameraVoiceId() != null,
    getFocus: () => {
      const id = cameraVoiceId();
      return id ? getCameraFocus(id) : 'world';
    },
    setFocus: (focus) => {
      const id = cameraVoiceId();
      if (id) setCameraFocus(id, focus);
    },
    setAxes: (dimensionId) => {
      const id = cameraVoiceId();
      if (id) setCameraAxes(id, dimensionId ?? null);
    },
    requestAxes: (dimensionId) => {
      const id = cameraVoiceId();
      // A shared session that gates dimension switches gates a pick on another body too.
      if (!id || voiceRegistry.get(id)?.worldMode?.canSwitchDimension?.() === false) return;
      // The stage owns the pick: it takes the camera there only for a dimension that is on.
      requestCameraAxes(id, dimensionId);
    },
    onAxesRequest: (listener) => subscribeCameraAxesRequests((requested: string, dimensionId: string | null) => {
      if (requested === cameraVoiceId()) listener(dimensionId);
    }),
    subscribe: (listener) => subscribeCameraFocus((changed: string) => {
      if (changed === cameraVoiceId()) listener();
    }),
  };

  // The grains come and go with the instrument that renders them.
  const grains: EngineGrains = {
    observe: (listener) => resolveAudioEngine()?.observeGrains?.(listener) ?? (() => {}),
  };

  const rawCommands: RawEngineCommands = {
    params: rawParams,
    dims: rawDims,
    panels: rawPanels,
    waveform: rawWaveform,
    transport: rawTransport,
    sync: rawSync,
    // The gang replay target for a launch-grid pick: writes THIS voice's own deck.
    deck: { setLaunchGridBars: rawDeck.setLaunchGridBars },
    lfo: { kick: rawLfo.kick, setRateIn: rawLfo.setRateIn },
  };
  if (voiceId != null) {
    const voice = voiceRegistry.get(voiceId);
    if (voice) voice.engineCommands = rawCommands;
  }

  // Every play action is a capability of the realm's registry: bind this voice's own surfaces there,
  // and give React the same surfaces with their writes going through it (reads stay direct).
  // The voice's play state as a snapshot: read from, and recalled through, its own parameter manager.
  const snapshotParams: SnapshotParams = {
    getDimensionIds: (name) => parameterManager.getDimensionIds?.(name) ?? null,
    getDimensionValue: (name, dimensionId) => parameterManager.getDimensionValue(name, dimensionId),
    setDimensionValue: (name, dimensionId, value, source, priority, options) =>
      parameterManager.setDimensionValue(name, dimensionId, value, source, priority, options),
    getParameter: (name) => parameterManager.getParameter(name),
    writeAllowed: (name, source, dimensionId) => parameterManager.writeAllowed?.(name, source, dimensionId) ?? true,
    isParameterLocked: (name) => parameterManager.isParameterLocked(name),
    isParameterDimensionLocked: (name, dimensionId) => parameterManager.isParameterDimensionLocked(name, dimensionId),
  };
  const snapshotSlots = openSnapshotSlots();
  // The slots are the player's snapshots of the Orbiter whose play state is live. They move to the
  // one a load brings once it has loaded, not when it is asked for: until then the parameters are
  // still the Orbiter's before. A load of something else (another track, Orbiter or World) also
  // stops the recall under way, which would carry the old snapshot into it; a reload of the same
  // one (a refreshed sign-in) changes nothing here.
  type Loaded = { trackId?: unknown; orbiterId?: unknown; entangledWorldId?: unknown } | null | undefined;
  const loadKeyOf = (request: Loaded) => [request?.trackId, request?.orbiterId, request?.entangledWorldId].map((id) => String(id ?? '')).join('|');
  // The Orbiter this context was built on: the first load heard of it again is a reload, not a load.
  const builtOn = info.orbiterId();
  let loadKey: string | null = null;
  snapshotSlots.follow(builtOn);
  const onLoaded = (event: Event) => {
    const request = (event as CustomEvent<{ request?: Loaded } | null>).detail?.request;
    const orbiterId = typeof request?.orbiterId === 'string' && request.orbiterId ? request.orbiterId : null;
    const key = loadKeyOf(request);
    const first = loadKey === null;
    if (key === loadKey) return;
    loadKey = key;
    // A load replaces the play state: no recall under way goes on into it, and nothing stands at a slot.
    stopGlide(snapshotParams);
    lastRecalled = -1;
    stand(-1);
    recalled();
    // A new track starts from its top, and nothing done to the last one is taken back into this one.
    if (cueSec) setCue(0);
    playHistoryOf(voiceId)?.clear();
    if (first && orbiterId === builtOn) return;
    snapshotSlots.follow(orbiterId);
  };
  eventBus?.addEventListener(CONFIG_UPDATED_EVENT, onLoaded);
  const unfollowOrbiter = () => eventBus?.removeEventListener(CONFIG_UPDATED_EVENT, onLoaded);
  // Who hears a recall from a slot land or a glide start and end (the menu: its current slot, its camera).
  const recallListeners = new Set<() => void>();
  const recalled = () => recallListeners.forEach((listener) => listener());
  // The slot last recalled: where the voice stands, or is gliding to, until something else moves it.
  let lastRecalled = -1;
  // The glide from a slot under way, one object per glide (what the camera's bar runs over).
  let glideRun: SnapshotGlide | null = null;
  let glideMs = 0;
  // The slot the voice stands at, as the camera shows it: set by a store, or a recall that lands
  // whole; given up at the first move away. Watched only while one is shown, only the values the
  // slot holds, and each change costs one value read: whether a recall would write it again (an
  // axis its LFO or a sensor drives never counts, as a recall leaves it too).
  let standing = -1;
  let stopWatching: (() => void) | null = null;
  const stand = (slot: number) => {
    stopWatching?.();
    stopWatching = null;
    standing = slot;
    const kept = slot >= 0 ? snapshotSlots.list()[slot] : null;
    if (!kept) {
      standing = -1;
      return;
    }
    const snapshot = kept.snapshot;
    let replaying = true;
    const watcher = {
      onParameterChanged: (name: string, _value: number, dimensionId?: string) => {
        if (replaying || !dimensionId || isGliding(snapshotParams)) return;
        if (!leftAt(snapshotParams, snapshot, name, dimensionId)) return;
        stand(-1);
        recalled();
      },
    };
    // Each value by its dimension: a subscription with none hears the active dimension only, and the
    // Moon's and the Star's are never active.
    const names = new Set<string>();
    for (const [dimensionId, values] of Object.entries(snapshot.dims)) {
      for (const name of Object.keys(values)) {
        if (!parameterManager.getDimensionIds?.(name)?.includes(dimensionId)) continue;
        parameterManager.subscribe(watcher, name, Infinity, dimensionId);
        names.add(name);
      }
    }
    replaying = false;
    stopWatching = () => names.forEach((name) => parameterManager.unsubscribe(watcher, name));
  };
  const unwatchGlide = onGlideChange(snapshotParams, () => {
    const tag = glideTag(snapshotParams);
    if (typeof tag === 'number') {
      glideRun = { slot: tag, durationMs: glideMs, startedAt: Date.now() };
      stand(-1);
    } else if (glideRun) {
      // Landed whole, or given up somewhere on the way (a hand took a value).
      const kept = snapshotSlots.list()[glideRun.slot];
      const landed = kept && standsAt(snapshotParams, kept.snapshot) ? glideRun.slot : -1;
      glideRun = null;
      stand(landed);
    }
    recalled();
  });
  const recallSlot = (slot: number) => {
    const kept = snapshotSlots.list()[slot];
    if (!kept) return null;
    glideMs = snapshotSlots.glideSec() * 1000;
    const result = recallPlayState(snapshotParams, kept.snapshot, { glideMs, tag: slot });
    if (result.ok) {
      lastRecalled = slot;
      if (!result.gliding) stand(standsAt(snapshotParams, kept.snapshot) ? slot : -1);
      recalled();
    }
    return result;
  };
  // What React may read of the slots; every write goes through a capability.
  const slotsView: EngineSnapshotSlots = {
    list: () => snapshotSlots.list(),
    glideSec: () => snapshotSlots.glideSec(),
    subscribe: (listener) => snapshotSlots.subscribe(listener),
    setGlideSec: (seconds) => snapshotSlots.setGlideSec(seconds),
    load: () => snapshotSlots.load(),
  };
  const rawSnapshots: EngineSnapshots = {
    capture: () => capturePlayState(snapshotParams),
    recall: (snapshot, glideMs) => recallPlayState(snapshotParams, snapshot, { glideMs }),
    stopGlide: () => stopGlide(snapshotParams),
    gliding: () => isGliding(snapshotParams),
    slots: slotsView,
    save: (slot) => {
      snapshotSlots.set(slot, capturePlayState(snapshotParams));
      if (!isGliding(snapshotParams)) stand(slot);
      recalled();
    },
    rename: (slot, name) => snapshotSlots.rename(slot, name),
    recallSlot,
    glidingSlot: () => {
      const tag = glideTag(snapshotParams);
      return typeof tag === 'number' ? tag : -1;
    },
    lastRecalled: () => lastRecalled,
    standingSlot: () => standing,
    glide: () => glideRun,
    subscribeRecall: (listener) => {
      recallListeners.add(listener);
      return () => recallListeners.delete(listener);
    },
    current: () => snapshotSlots.list().findIndex((kept) => kept !== null && standsAt(snapshotParams, kept.snapshot)),
  };

  const unbindPlay = bindPlayVoice(voiceId, {
    params: rawParams, transport: rawTransport, waveform: rawWaveform, waveformData: rawWaveformData, deck: rawDeck, sync: rawSync,
    dims: rawDims, panels: rawPanels, lfo: rawLfo, sensors: rawSensors, midi: rawMidi, camera: rawCamera,
    connection: rawConnection, info, tile, snapshots: rawSnapshots, modules,
  });
  const voice = voiceId != null ? { voice: voiceId } : {};
  const act = (name: string, args: Record<string, unknown> = {}, mode?: 'preview' | 'commit') => runPlay(name, { ...voice, ...args }, mode);
  const actAsync = (name: string, args: Record<string, unknown> = {}) => runPlayAsync(name, { ...voice, ...args });
  // A player's edits go through the play actions, as every other play edit does (the UI, the keyboard
  // and the assistant the same way), and so into the voice's undo history. A refusal (a room's) is false.
  const playModules = withWrites(modules, {
    editSlot: (dimension, slot, edit, options) =>
      act('slot.edit', { dimension, slot, edit }, options?.held ? 'preview' : 'commit') === true,
    setMixerParam: (key, value, options) => {
      act('mixer.set', { key, value }, options?.held ? 'preview' : 'commit');
    },
    editClip: (dimension, clip, options) =>
      act('clip.edit', { dimension, clip, ...(options?.place !== undefined ? { place: options.place } : {}) }, options?.held ? 'preview' : 'commit') === true,
    setClipSets: (sets) =>
      act('clip.setPlaces', { sets: sets.map(({ dimensionId, clips }) => ({ dimension: dimensionId, clips })) }) === true,
    setAutomationLane: (dimension, control, lane, options) =>
      act('automation.setLane', { dimension, control, lane }, options?.held ? 'preview' : 'commit') === true,
    setRec: (on) => act('rec.set', { on }) === true,
    armRec: (arm, on) => act('rec.arm', { kind: arm.kind, dimension: arm.dimensionId, ...('slotId' in arm ? { slot: arm.slotId } : {}), on }) === true,
  });

  // The hot path (an axis moves every frame): one args object per write, no spread.
  const playParam = (name: string, dimension: string | null, value: number, source: unknown, priority: number, options: WriteOptions) => {
    const writer = { source, priority, notifyIfUnchanged: options.notifyIfUnchanged };
    const mode = options.updateIntent === 'live' ? 'preview' : 'commit';
    const args: Record<string, unknown> = AXIS_PARAMS.has(name)
      ? { axis: name, value, writer }
      : GAIN_STAGES[name] ? { stage: GAIN_STAGES[name], value, writer } : { name, value, writer };
    if (dimension != null) args.dimension = dimension;
    if (voiceId != null) args.voice = voiceId;
    runPlay(AXIS_PARAMS.has(name) ? 'axis.set' : GAIN_STAGES[name] ? 'gain.set' : 'param.set', args, mode);
  };
  const lfo = withWrites(rawLfo, {
    kick: (id: LfoId, step: -1 | 1) => { act('lfo.kick', { lfo: id, step }); },
    setRateIn: (id: LfoId, rateIn: LfoRateIn) => { act('lfo.setRateIn', { lfo: id, rateIn }); },
  });
  const params = withWrites(rawParams, {
    setDimensionValue: (name: string, dimension: string, value: number, source: unknown, priority: number, options: WriteOptions) =>
      playParam(name, dimension, value, source, priority, options),
    setValue: (name: string, value: number, source: unknown, priority: number, options: WriteOptions) =>
      playParam(name, null, value, source, priority, options),
  });

  const transport = withWrites(rawTransport, {
    play: () => { act('transport.play'); },
    pause: () => { act('transport.pause'); },
    stop: () => { act('transport.stop'); },
    toggle: () => { act('transport.toggle'); },
    pauseEveryVoice: () => { act('transport.pauseAll'); },
  });
  const waveform = withWrites(rawWaveform, {
    setLoopActive: (on: boolean) => { act('loop.setActive', { on }); },
  });
  const waveformData = withWrites(rawWaveformData, {
    seek: (sec: number) => { act('transport.seek', { sec }); },
    setStartPositionSec: (sec: number) => { act('transport.cue', { sec }); },
    setLoopSec: (range: WaveformLoopRange | null, options?: { held?: boolean }) => { act('loop.setRange', { range }, options?.held ? 'preview' : 'commit'); },
    setLoopActive: (on: boolean) => { act('loop.engage', { on }); },
    setGridMarkerSec: (sec: number) => act('deck.setGridMarker', { sec }, 'preview') === true,
  });
  const deck = withWrites(rawDeck, {
    setLaunchGridBars: (bars: number) => { act('deck.setLaunchGrid', { bars }); },
    setWarp: (on: boolean) => { act('deck.setWarp', { on }); },
    commitTempo: (bpm: number) => { act('deck.setTempo', { bpm }); },
    commitGridMarker: (sec: number | null) => { act('deck.setGridMarker', { sec }); },
    previewMeter: (meter: string) => { act('deck.setMeter', { meter }, 'preview'); },
    commitMeter: (meter: string) => { act('deck.setMeter', { meter }); },
    setTonality: (tonality: Tonality) => { act('deck.setTonality', { root: tonality.root, scale: tonality.scale }); },
    setKeySync: (on: boolean) => { act('deck.setKeySync', { on }); },
    setScaleSync: (on: boolean) => { act('deck.setScaleSync', { on }); },
    previewOrbiterOffset: (ms: number) => { act('deck.setOrbiterOffset', { ms }, 'preview'); },
    commitOrbiterOffset: (ms: number) => { act('deck.setOrbiterOffset', { ms }); },
    unlockSpeed: async () => (await actAsync('deck.unlockSpeed')) === true,
  });
  const sync = withWrites(rawSync, {
    setEnabled: (on: boolean) => { act('sync.setEnabled', { on }); },
  });
  const dims = withWrites(rawDims, {
    setActive: (dimension: string) => { act('dimension.select', { dimension }); },
  });
  const panels = withWrites(rawPanels, {
    activate: (panel: string) => { act('view.openPanel', { panel }); },
  });
  const camera = withWrites(rawCamera, {
    setFocus: (focus: CameraFocus) => { act('view.focusCamera', { focus }); },
  });
  const snapshots = withWrites(rawSnapshots, {
    save: (slot: number) => { act('snapshot.save', { slot }); },
    rename: (slot: number, name: string) => { act('snapshot.rename', { slot, name }); },
    recallSlot: (slot: number) => (act('snapshot.recall', { slot }) as RecallResult | null | undefined) ?? null,
    recall: (snapshot: unknown, glideMs: number) =>
      (act('snapshot.recall', { snapshot, glideSec: glideMs / 1000 }) as RecallResult | undefined) ?? { ok: false, reason: 'notASnapshot' },
    stopGlide: () => act('snapshot.stopGlide') === true,
    slots: withWrites(rawSnapshots.slots, {
      setGlideSec: (seconds: number) => { act('snapshot.setGlide', { sec: seconds }); },
      load: async () => { await actAsync('snapshot.loadSlots'); },
    }),
  });
  const sensors = withWrites(rawSensors, {
    setEnabled: (axis: string, on: boolean, dimension?: string) => { act('sensors.setEnabled', dimension ? { axis, on, dimension } : { axis, on }); },
    calibrate: () => { act('sensors.calibrate'); },
  });
  const midi = withWrites(rawMidi, {
    toggleLearnMode: async () => { await (act('midi.toggleLearn') as { started?: Promise<void> } | undefined)?.started; },
    exitLearnMode: () => { act('midi.exitLearn'); },
    // A failed load must reach the dialog (it keeps itself open), so it is not swallowed like a refusal.
    replaceMappings: (args) => runPlayAsyncStrict('midi.loadMappings', { ...voice, ...args }) as Promise<void>,
  });

  const connection = withWrites(rawConnection, {
    openConnect: () => { act('sensors.connect'); },
    pairing: withWrites(rawConnection.pairing, {
      useConnectedSource: (source: PairingSource) => { act('sensors.useDevice', { device: source.sourceId }); },
      connectNewDevice: () => { act('sensors.pairNew'); },
      close: () => { act('sensors.closePairing'); },
    }),
  });
  // The voice's look runtime (lookRuntime, above), found when used: the Studio can open before the voice registers.
  const look: EngineLook = {
    drive: (byStudio) => lookRuntime()?.drive(byStudio),
    setRecord: (record) => lookRuntime()?.setRecord(record),
    show: (body, dimension) => lookRuntime()?.show(body, dimension),
  };
  const view: EngineView = {
    toggleFullscreen: () => { act('view.fullscreen'); },
    share: () => { act('view.share'); },
    setTooltips: (on) => { act('view.setTooltips', { on }); },
    setPerformanceMode: (on) => { act('view.setPerformanceMode', { on }); },
    openCapture: () => { act('capture.open'); },
  };

  // The Studio's Scene previews tick on the voice's frame clock and follow the cost its scene runs at.
  const scene: EngineScene = {
    previewVoice: () => {
      const runtime = sceneRuntimeProvider?.() ?? null;
      const frames = sceneFramesProvider?.() ?? null;
      return runtime || frames ? { worldController: frames, sceneRuntime: runtime } : null;
    },
    frames: () => sceneFramesProvider?.() ?? null,
    drawing: () => sceneRuntimeProvider?.()?.drawing() ?? null,
  };
  const context = { voiceId, params, midi, dims, panels, waveform, waveformData, transport, sync, lfo, sensors, connection, levels, info, modules: playModules, deck, tile, snapshots, camera, look, grains, viewport: viewport ?? NO_VIEWPORT, view, scene };
  releases.set(context, () => {
    // A glide under way would keep writing a voice that is gone, and publishing it in a room.
    stopGlide(snapshotParams);
    unwatchGlide();
    stopWatching?.();
    unfollowOrbiter();
    snapshotSlots.close();
    unbindPlay();
    ownRack?.dispose();
  });
  // `?perf=`: the runner drives scenarios through the same surfaces the UI calls (one per voice).
  if (PERF_BUILD) perfExpose(`engine:${voiceId ?? 'main'}`, context);
  return context;
}
