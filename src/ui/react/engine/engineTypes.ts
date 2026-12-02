/**
 * @file src/ui/react/engine/engineTypes.ts
 * @description Typed read-models + actions for the orbiters `EngineContext`
 * boundary (React-UI ground-up strategy §3).
 *
 * THE RULE (Phase-0 hard gate): React component code consumes ONLY these typed
 * surfaces. It never imports `Main.ts`, never reads `window.__orbiters*` /
 * `window.MIDIControllerInstance`, never reaches a raw singleton. The single
 * place that bridges the singletons into these shapes is `createEngineContext.ts`,
 * called once at the mount boundary.
 *
 * These are deliberately NARROW — only the methods the React UI actually needs —
 * so the boundary stays honest and the singletons can be reshaped behind it
 * (e.g. the `params` write side moving onto the `InputSource` seam) without
 * touching component code.
 */
import type { BodyKey, DimensionId, RackRecord } from '../../../rack';
import type { MixerValues } from '../../../audio/mainBus';
import type { VoiceAxes } from '../../../audio/modules/axisNames';
import type { InstrumentLocks } from '../../../audio/modules/instrumentHost';
import type { PanelContext, TrackReading } from '../../../audio/modules/schema';
import type { Clip, NoteClip, ParamValues, SlotPattern } from '../../../rack/types';
import type { NoteClipSet } from '../../../rack/clipSet';
import type { SceneFrames, SceneSlot } from '../../../visual/scene/runtime';
import type { PreviewVoice } from '../../../visual/scene/previewStage';
import type { AutomationAddress, AutomationLane } from '../../../audio/modules/automationPlayer';
import type { Tonality } from '../../../sync/tonality';
import type { TrackTonality } from '../../../sync/playBase';
import type { RackPlay } from '../../../rack/types';
import type { MusicalTimeReading } from '../../../audio/modules/engines/faust/musicalTimeFeed';
import type { DrumsView } from '../../../audio/modules/engines/faust/notesUnit';
import type { LatentReading } from '../../../audio/modules/schema';
import type { PlaySnapshot, RecallResult } from '../../../input/playSnapshot';
import type { SnapshotSlot } from '../../../input/snapshotSlots';
import type { SlotEdit } from '../../../room/slotEdits';
import type { LfoBankEdit, LfoBankRecord } from '../../../input/lfoBank';
import type { BodyRates, LfoId, LfoRateIn, LfoValues } from '../../../input/lfoBankModel';

export type UpdateIntent = 'live' | 'commit';

export interface WriteOptions {
  updateIntent: UpdateIntent;
  notifyIfUnchanged?: boolean;
}

/** A parameter subscriber: the React seam implements this to receive changes. */
export interface ParamController {
  onParameterChanged(name: string, value: number, dimensionId?: string, metadata?: unknown): void;
  onParameterLocked?(name: string, locked: boolean, dimensionId?: string): void;
}

/**
 * The `params` read-model + actions — a narrow facade over ParameterManager.
 * `dimensionId = null` means "follow the active dimension" (Option C).
 */
export interface EngineParams {
  /** Current value for a param in a dimension (null dim → active dimension). */
  get(name: string, dimensionId?: string | null): number | null | undefined;
  /** Param descriptor (whether multidimensional + which dimension is active). */
  getParameter(name: string): { isMultidimensional?: boolean; activeDimensionId?: string | null } | null | undefined;
  /** Subscribe a controller (null dim → active-dimension display, Option C). */
  subscribe(controller: ParamController, name: string, priority?: number, dimensionId?: string | null): void;
  unsubscribe(controller: ParamController, name: string): void;
  /** Write to a specific dimension (the gesture-captured one). */
  setDimensionValue(name: string, dimensionId: string, value: number, source: unknown, priority: number, options: WriteOptions): void;
  /** Write to the active dimension / a non-dimensional param. */
  setValue(name: string, value: number, source: unknown, priority: number, options: WriteOptions): void;
  isLocked(name: string): boolean;
  isDimensionLocked(name: string, dimensionId: string): boolean;
}

/**
 * A scoped MIDI-learn target. `componentId` MUST match the WAC widget being
 * replaced (e.g. "x.knob") so persisted mappings carry over; the scoped key
 * derives from it. `id` is a STABLE LOGICAL id (componentId+dimension), not a
 * remount-churning `useId()` (strategy §6).
 */
export interface ScopedMidiBinding {
  id: string;
  element: HTMLElement;
  componentId: string;
  /**
   * Multi-orbiter: the voice/tile this control belongs to ('v1'…; null in single-orbiter).
   * Inbound MIDI routes the value to THIS voice's ParameterManager, so a CC drives the orbiter it was
   * mapped on — never whichever orbiter happens to be focused. Null → the single active PM (byte-identical).
   */
  voiceId?: string | null;
  /**
   * The dimension a DIMENSION-scoped control always speaks for (a Moon's or Star's, drawn in its own
   * view), instead of the one in focus. Its mapping is then that dimension's.
   */
  dimensionId?: string | null;
  componentType?: 'knob' | 'slider' | 'param' | 'switch' | 'kick' | 'toggle' | 'select' | 'value';
  scope?: 'DIMENSION' | 'GLOBAL';
  axis?: string;
  min?: number;
  max?: number;
  /**
   * Momentary-trigger action (kick switches). When set with
   * `componentType: 'kick'`, inbound MIDI fires this on a rising edge instead of
   * writing a value to ParameterManager. Re-supplied on every mount (the CC mapping
   * persists; the action does not).
   */
  onTrigger?: () => void;
  /**
   * On/off toggle FLIP action (an LFO output, sensor-enable, loop). When set with
   * `componentType: 'toggle'`, inbound MIDI fires this on a RISING edge (a press, CC crossing 64
   * upward) to LATCH-flip the maintained state — not on the level — so a momentary pad flips on
   * press and flips back on the next press. The seam closure inverts the control's CURRENT state
   * (read fresh) and applies it; it owns persistence + the active dimension. Re-supplied on every
   * mount (the CC mapping persists; the action does not).
   */
  onToggle?: () => void;
  /**
   * With `componentType: 'value'`: every inbound value (0 … 127) as it is, for a control that reads
   * it itself (a drum pad: velocity on, 0 off). Bind it GLOBAL. Re-supplied on every mount.
   */
  onValue?: (midiValue: number) => void;
  /**
   * With `componentType: 'value'`: where the control is now (0–1). With it an endless encoder moves the
   * control from there (handed on through `onValue`); without, an encoder learns there as a plain CC.
   */
  valuePosition?: () => number | null;
  /**
   * With `componentType: 'select'`: the option chosen now. With it an endless encoder steps one option
   * per click from there, round the list.
   */
  selectIndex?: () => number;
  /**
   * Option count for a stepped SELECT (an LFO input or rate in / waveform). With
   * `componentType: 'select'`, inbound MIDI maps the CC value across these options by index.
   */
  selectCount?: number;
  /**
   * Select-by-index action for a stepped SELECT. Inbound MIDI fires this with the resolved
   * option index (deduped per index) instead of writing a value to ParameterManager. The
   * callback maps the index to the option and applies it. Re-supplied on every mount.
   */
  onSelectIndex?: (index: number) => void;
}

/** The `midi` read-model + actions — a narrow facade over MIDIController. */
export interface EngineMidi {
  /** Register a control as a scoped MIDI-learn target. */
  registerTarget(binding: ScopedMidiBinding): void;
  unregisterTarget(id: string): void;
  /** True when MIDI is available in this environment (no controller → false). */
  readonly available: boolean;
  /** Exit MIDI-learn mode (tears down the learn overlays). Gives React a reliable click-to-exit —
   *  the legacy UI lacked a working way out of learn mode. No-op if MIDI isn't up. */
  exitLearnMode(): void;
  /** Toggle MIDI-learn mode, activating Web MIDI on first use. Run it from a user gesture so the
   *  browser allows the permission prompt. */
  toggleLearnMode(): Promise<void>;
  /** The active orbiter id (or null) — used by the load-saved-mappings dialog to scope the
   *  transfer and exclude the current orbiter from the source list. */
  currentOrbiterId(): string | null;
  /** The collection whose shell MIDI targets are registered (or null outside the collection
   *  studio) — scopes the dialog's shell-mapping transfers the same way. */
  currentCollectionId(): string | null;
  /** Re-fetch the active orbiter's scoped mappings and re-apply them live. Called after the
   *  load-saved-mappings dialog copies a source orbiter's bindings in. */
  reloadPersistedMappings(): Promise<void>;
  /** Replace one entity's saved mappings with a copy of another's (copy first, then clear leftovers,
   *  so the target is never empty mid-failure). Rejects when a write fails. */
  replaceMappings(args: {
    scope: 'orbiter' | 'collection';
    sourceBindings: Record<string, object>;
    targetEntityId: string;
    targetParamIds: string[];
    onProgress?: (done: number, total: number) => void;
  }): Promise<void>;
}

/** A selectable dimension (strategy §3 `dims.list`). */
export interface DimensionOption {
  id: string;
  label: string;
}

/** The `dims` read-model + action: the dimension list, which is active, how to
 *  switch, and a change subscription (strategy §3). */
export interface EngineDims {
  /** The selectable dimensions. Empty when no dimension provider is wired
   *  (e.g. non-edit modes) — the selector region renders nothing then. */
  list(): DimensionOption[];
  /** The active dimension id (or null when none / non-multidimensional). */
  active(): string | null;
  /** Switch the active dimension (full hydration when a provider is wired). */
  setActive(dimensionId: string): void;
  /** How many dimensions are switched on — the first ones (null: all). The others leave `list()`
   *  and can't be made active; the Studio sets it from its rack. No-op when no provider is wired. */
  setEnabledCount(count: number | null): void;
  /** Subscribe to active-dimension changes (from React OR the legacy chrome).
   *  Returns an unsubscribe. No-op subscription when no provider is wired. */
  subscribe(listener: () => void): () => void;
}

/** A selectable interaction panel (strategy §3 `panels`). */
export interface PanelOption {
  /** The PanelManager panel id (e.g. "SENSORS_PANEL"). */
  id: string;
  /** The interaction-menu action token from index.html (e.g. "sensors"). */
  action: string;
  /** Display label. */
  label: string;
}

/**
 * The `panels` read-model + actions — a narrow facade over PanelManager (strategy
 * §3). PanelManager mutates DOM + dispatches events; this surface exposes ONLY the
 * activate/active/subscribe seam the interaction menu needs (no raw DOM), so the
 * imperative coupling stays at the mount boundary (Codex P0).
 */
export interface EnginePanels {
  /** The selectable interaction panels (Sensors / Cosmic LFO / Playback / Jamming). */
  list(): PanelOption[];
  /** The active panel id (or null before the first activation). */
  active(): string | null;
  /** Activate a panel by id (runs PanelManager's onExit/onEnter side effects). */
  activate(panelId: string): void;
  /** Subscribe to active-panel changes (from React OR the legacy chrome).
   *  Returns an unsubscribe. No-op subscription when no panel manager is wired. */
  subscribe(listener: () => void): () => void;
}

/**
 * The `waveform` loop-engage surface — the engine-backed LOOP on/off the transport bar's loop
 * button drives. The Playback panel's full loop CHROME (in/out/snap/size/grid + the
 * range geometry) now lives in the kit panel via {@link EngineWaveformData} + `useLoopControls`;
 * this is only the shared engaged-state toggle so the transport button and the kit panel agree
 * (both reflect via the `ui:loop-toggle` document event).
 */
export interface EngineWaveform {
  /** Toggle the loop engaged — engages an existing range or creates a full-track loop. */
  setLoopActive(enabled: boolean): void;
  /** The EFFECTIVE loop-engaged state (loop-on by default before the first play applies
   *  the range), so a control renders the right state from its first frame (no off→on flash). */
  getLoopActive(): boolean;
  /**
   * Subscribe to LOOP-ENGAGED (on/off) changes, DURABLE across mount timing: keys on the
   * `ui:loop-toggle` document event broadcast on every loop-engaged change (the transport button,
   * the kit panel, or MIDI). Calls back with the current `loopActive`. Returns unsubscribe.
   */
  subscribeLoopActive(listener: (active: boolean) => void): () => void;
}

/** A loop range in seconds — the shape the design-lib timeline kit `LoopRegion` reads. */
export interface WaveformLoopRange {
  startSec: number;
  endSec: number;
}

/**
 * The lean, read-mostly waveform DATA surface the React timeline kit binds to —
 * the orbiter's live waveform url, duration, playhead position, seek, and loop range, all
 * in SECONDS. A sibling to {@link EngineWaveform} (which owns the Peaks loop CHROME): this
 * exposes the geometry the kit `Waveform`/`Playhead`/`TimelineRuler`/`LoopRegion` need so the
 * orbiter timeline can be rebuilt from the kit instead of Peaks.js. Thin wrappers over the
 * active voice's `AudioEngineAdapter` (the existing position/seek/loop owner) — no second
 * playback-rate owner, no new ticker (the kit panel runs the one RAF while it is mounted).
 */
export interface EngineWaveformData {
  /** The current track's waveform JSON url (audiowaveform v2), or null before a track loads. */
  getWaveformUrl(): string | null;
  /** Track duration in seconds (0 until known). */
  getDurationSec(): number;
  /** Live playhead position in seconds. */
  getPositionSec(): number;
  /** Seek the engine to `sec` (clamped at 0). */
  seek(sec: number): void;
  /** Where the NEXT START begins — the play-from cursor. Stopped, the playhead moves there now;
   *  playing, the engine remembers it and opens the next start at that spot. */
  setStartPositionSec(sec: number): void;
  /** The cue as last set (0 on a new track): the engine's own is gone once playback starts from it. */
  getStartPositionSec(): number;
  /** Called with the cue when it is set (by the waveform, the assistant, an undo). */
  subscribeCue(listener: (sec: number) => void): () => void;
  /** The active loop range in seconds, or null when no loop is set. */
  getLoopRangeSec(): WaveformLoopRange | null;
  /** Set the loop range (engaged) from seconds, or clear it when null; `held` while a drag moves it. */
  setLoopSec(loop: WaveformLoopRange | null, options?: { held?: boolean }): void;
  /** Whether a loop is currently engaged. */
  isLoopActive(): boolean;
  /** Engage / disengage the loop WITHOUT changing its range (the LOOP toggle). */
  setLoopActive(active: boolean): void;
  /** A loop range exists (set), even if not currently engaged. */
  hasLoopRange(): boolean;
  /** The track tempo (BPM) used for beat-grid loop math, or null when unknown. */
  getTrackBpm(): number | null;
  /** The beat-grid origin (the downbeat) in seconds — the snap reference. */
  getGridMarkerSec(): number;
  /** Move the beat-grid origin (downbeat) — the GRID button; persist separately via the UI commit.
   *  False when a room refused it — the downbeat is shared
   *  state there, so a deck this client does not hold cannot move it, and the caller must not persist. */
  setGridMarkerSec(sec: number): boolean;
  /** This voice's own per-track meter id (e.g. "3/4"). Meter is always per-voice — never shared, even
   *  between two synced voices. Null before a track has loaded. */
  getMeterId(): string | null;
  /** Subscribe to this voice's own meter changing (a local edit via `setOwnMeter`). Returns
   *  unsubscribe. */
  subscribeMeterChange(listener: () => void): () => void;
  /** Subscribe to this voice's track-config change (a new track/orbiter/world loaded
   *  mid-session), so the kit waveform re-reads its OWN voice's data — not on a sibling tile's load.
   *  Keys on the per-voice `dataManager:configUpdated` (window for single-orbiter). Returns unsubscribe. */
  subscribeConfig(listener: () => void): () => void;
  /** Broadcast a loop engaged/disengaged change from the kit panel. Dispatched on the
   *  shared `ui:loop-toggle` document event (so the active-voice Interaction recorder + usage-events
   *  hear it) but stamped with this voice's id so sibling tiles ignore it. `source` is 'waveform'. */
  /** Say the loop changed; `source` 'transport' for a change the kit panel did not make (it re-reads). */
  broadcastLoopToggle(enabled: boolean, source?: 'transport' | 'waveform'): void;
  /** Subscribe to loop-toggle changes for THIS voice (other tiles' toggles are
   *  filtered out by voiceId). The listener receives `{ enabled, source }` so the kit panel can ignore
   *  its OWN 'waveform' broadcasts and re-read only on external (transport/MIDI) changes. */
  subscribeLoopToggle(listener: (detail: { enabled: boolean; source?: string }) => void): () => void;
}

/** Transport playback state (mirrors TransportControl.currentState). */
export type TransportState = 'playing' | 'paused' | 'stopped';

/**
 * The quantized-start count-in (the wait between pressing Play and the next launch-grid
 * boundary, on a shared clock). While `active`, playback is ARMED — the UI shows a count-down so the
 * wait reads as "armed", not "broken". Emitted by `AudioEngineAdapter` when it schedules the delayed
 * start, and cleared (`active:false`) when the start fires or is canceled (pause / superseding play).
 */
export interface TransportCountIn {
  /** True while waiting for the launch bar; false (the only guaranteed field) once fired/canceled. */
  active: boolean;
  /** `performance.now()` timestamp the quantized start fires at — drive the countdown against this. */
  targetTime?: number;
  /** Shared tempo (BPM) — converts the remaining time to beats for the countdown. */
  bpm?: number;
  /**
   * For a quantized SEEK (not a launch), the track position the seek will land on, in
   * seconds. Present only for a pending seek — lets the waveform blink a marker AT the set position (the
   * count shown in the action), not just at the top. Absent for a quantized play/launch.
   */
  seekTargetSec?: number;
}

/**
 * The `transport` read-model + actions — a narrow facade over TransportControl
 * (play / pause / stop / toggle). The legacy `.action-stack--transport`
 * dropdown drove TransportControl directly; under `?ui=react` the React Transport
 * region is the visible control, so it reaches the same singleton through this surface
 * instead of `window.transportControl` (keeps the no-globals boundary). State changes
 * broadcast on the `orbiters:transport-state-change` window event; `subscribe` wraps it.
 * `record` (a capture-window flow) and `loop` (a waveform concern) are intentionally NOT
 * here — they belong to their own surfaces.
 */
export interface EngineTransport {
  /** True when transport is wired (a TransportControl was provided at the boundary). */
  readonly available: boolean;
  /** Current playback state. */
  getState(): TransportState;
  isPlaying(): boolean;
  play(): void;
  pause(): void;
  stop(): void;
  /** Toggle play/pause (mirrors the legacy `play-toggle`). */
  toggle(): void;
  /** Subscribe to state changes (from React OR the legacy chrome). Returns unsubscribe. */
  subscribe(listener: (state: TransportState) => void): () => void;
  /** The current quantized-start count-in (inactive when no quantized start is pending). */
  getCountIn(): TransportCountIn;
  /** Pause every voice in the realm that is playing (a stopped one stays stopped). Single-orbiter:
   *  the one voice. */
  pauseEveryVoice(): void;
  /** Subscribe to quantized-start count-in changes (armed → cleared). Returns unsubscribe. */
  subscribeCountIn(listener: (state: TransportCountIn) => void): () => void;
}

/**
 * The `sync` read-model — a facade over the singleton `SyncCoordinator` for the header SYNC toggle.
 * The shared tempo (BPM) is a PM param (the `sync-bpm` Param via `params`); THIS surface is just the
 * enable toggle for the tempo-sync engine (the multiplayer/clock sync). `enable()` can fail silently
 * if the transport adapter won't connect, so consumers re-read `isEnabled()` on the
 * `orbiters:sync-status-change` event rather than assuming the toggle took. null coordinator (tests /
 * pre-init) → `available` false + safe defaults.
 */
export interface EngineSync {
  /** True when the SyncCoordinator is wired. */
  readonly available: boolean;
  /** Whether the tempo-sync engine is currently enabled. */
  isEnabled(): boolean;
  /** Enable/disable the tempo-sync engine (SyncCoordinator.enable/disable). */
  setEnabled(enabled: boolean): void;
  /** Other participants in the sync session (NOT counting self). The SYNC badge shows the
   *  total in-session count as `peerCount + 1` (legacy `Interaction.ts` `SYNC ${peerCount + 1}`). */
  peerCount(): number;
  /** Σ of the OTHER tabs' announced SYNCED-voice counts (never self), room-scoped. The badge adds this
   *  to `inTabSyncedCount` for the true session total — a multi-orbiter tab counts as its N voices, not
   *  the 1 connection `peerCount` sees. 0 for the in-tab-only path. */
  remoteSyncedVoiceCount(): number;
  /** Voices in THIS tab that want sync, incl. self when this tile is on (in-tab session size).
   *  The SYNC badge adds this to `remoteSyncedVoiceCount` so two synced in-tab orbiters show "2". */
  inTabSyncedCount(): number;
  /** Subscribe to sync status changes (enable/disable/tempo/mode/peers). Returns unsubscribe. */
  subscribe(listener: () => void): () => void;
}

/** A glide from a slot under way: where to, over how long, and since when (`Date.now()`). One object per glide. */
export interface SnapshotGlide { readonly slot: number; readonly durationMs: number; readonly startedAt: number }

/** What the engine shows of a voice's snapshot slots: the slots and the glide time to read, and the two settings a player changes. */
export interface EngineSnapshotSlots {
  /** Every slot, empty ones as null. A new array whenever one changes. */
  list(): ReadonlyArray<SnapshotSlot | null>;
  glideSec(): number;
  subscribe(listener: () => void): () => void;
  setGlideSec(seconds: number): void;
  /** Read the slots from the platform, the first time they are wanted. Resolves when the read has settled. */
  load(): Promise<void>;
}

/**
 * The voice's play state as a snapshot (see `input/playSnapshot`): captured from, and recalled
 * through, its parameter manager. Reached as capabilities (`snapshot.*`).
 */
export interface EngineSnapshots {
  capture(): PlaySnapshot;
  /** Jump (`glideMs` 0) or glide there, all or nothing: `ok` false, and nothing written, when refused. */
  recall(snapshot: unknown, glideMs: number): RecallResult;
  /** End the recall under way where it stands; true when there was one. */
  stopGlide(): boolean;
  gliding(): boolean;
  /** The voice's slots and the glide time a recall from them travels over. */
  slots: EngineSnapshotSlots;
  /** Keep where the voice stands now in a slot. */
  save(slot: number): void;
  /** Call a slot that holds a snapshot by a name (blank for none). */
  rename(slot: number, name: string): void;
  /** Recall what a slot holds, over the slots' glide time; null when it is empty (`ok` false when refused). */
  recallSlot(slot: number): RecallResult | null;
  /** The slot a glide recalled from is travelling to; -1 when no glide from a slot is under way. */
  glidingSlot(): number;
  /** The slot last recalled (where the voice stands or is gliding to, until something else moves it); -1 for none yet. */
  lastRecalled(): number;
  /** The slot the voice stands at (stored, or recalled and landed, and not moved since); -1 for none. */
  standingSlot(): number;
  /** The glide from a slot under way; null when none is. */
  glide(): SnapshotGlide | null;
  /** Hear a recall from a slot, a store, a glide start and end, and the voice moving off its slot. Returns the unsubscribe. */
  subscribeRecall(listener: () => void): () => void;
  /** The slot a recall would leave the voice where it stands now (it would write nothing); -1 when none. Reads only. */
  current(): number;
}

/**
 * The `lfo` read-model: the voice's LFO bank (nine LFOs, LFO 1 X … 3 Z) and what each World axis
 * reads. Every value is a parameter (`lfoBankModel.ts` names them), written through `params` like any
 * other; this surface reads what the parameters do not say: the rate an LFO runs at (derived from its
 * rate in, the World and the tempo), the rate ins this World offers, and the World's bodies' rates.
 * `subscribe` re-reads on the bank's change event and a dimension switch.
 */
export interface EngineLfo {
  /** True when the voice has its bank. */
  available(): boolean;
  /** The LFO an axis reads in the active dimension: always its own (dimension I's Y: 1cY). */
  lfoOf(axis: string): LfoId;
  /** How many dimensions exist (1 … 3, the body with the most): only their LFOs are on offer. */
  dimensions(): number;
  /** Whether an axis's LFO output is on in the active dimension. */
  isOn(axis: string): boolean;
  /** An LFO's values (its rate in, Hz, Beats index, octave, Shape, Depth). */
  definition(id: LfoId): LfoValues;
  /** The rate an LFO runs at now, Hz. */
  rateHz(id: LfoId): number;
  /** The rate ins an LFO can take in this World, in the menu's order. */
  rateIns(): readonly LfoRateIn[];
  /** The World's body rates in Hz, keyed by body (only those the World supplies), for any control
   *  that tunes to the bodies. */
  bodyRates(): BodyRates;
  /** An LFO's rate an octave down (−1) or up (1): a body's octave, else its Hz. Follows the focused voices. */
  kick(id: LfoId, step: -1 | 1): void;
  /** Where an LFO's rate comes from; to Hz it keeps the rate heard. Follows the focused voices. */
  setRateIn(id: LfoId, rateIn: LfoRateIn): void;
  /** Load the rack's bank (the Studio's draft): only what changed is written. */
  load(record: LfoBankRecord | null): void;
  /**
   * How many dimensions the Orbiter has (its body with the most; null: all): only their LFOs are on
   * offer. `world`: how many of the World's are switched on (default `count`): only their axes move.
   */
  setDimensions(count: number | null, world?: number | null): void;
  /** Hear edits made on the bank (a commit that is not a load), to keep them in the draft. */
  subscribeEdits(listener: (edit: LfoBankEdit) => void): () => void;
  /** Subscribe to bank changes (an input, an output, a definition, the World, the tempo) and a dimension switch. */
  subscribe(listener: () => void): () => void;
}

/**
 * The `sensors` read-model — a per-axis facade over the singleton `SensorController` for the
 * device-motion enable toggles. The enable is the voice's `x-sensor-enable` parameter, per dimension,
 * but a press also settles WHOSE device drives the axis (and may start the motion listeners), so it
 * is a surface rather than a bare `useParameter`. Re-reads on the controller's `sensorToggleChanged`
 * event (+ dimension change).
 */
export interface EngineSensors {
  /** True when the SensorController is wired and the axis is a sensor axis (x/y/z). */
  available(axis: string): boolean;
  /** Whether device-sensor input is enabled for the axis on the active dimension, or on
   *  `dimensionId` (a Moon or Star dimension picked, `moon:II`). */
  isEnabled(axis: string, dimensionId?: string): boolean;
  /** Enable/disable device-sensor input for the axis on the active dimension, or on `dimensionId`
   *  (persists + may request the device-orientation permission + start/stop the motion listeners). */
  setEnabled(axis: string, enabled: boolean, dimensionId?: string): void;
  /**
   * The room client whose device is on this axis, or null (off, solo, or nobody nameable). A
   * sensor is somebody's actual phone, so with two players "on" alone does not say whose — the
   * sensor toggle draws this player's avatar on the hexagon.
   */
  driver(axis: string, dimensionId?: string): string | null;
  /** Re-zero the device orientation reference (SensorController.calibrateDevice). */
  calibrate(): void;
  /** Subscribe to sensor toggle changes (+ dimension). Returns unsubscribe. */
  subscribe(listener: () => void): () => void;
}

/** One available local (same-machine) sensor source offered in the "choice" pairing view. */
export interface PairingSource {
  sourceId: string;
  label?: string;
  ownerInstanceId?: string | null;
  [key: string]: unknown;
}

/** The pairing-modal view state React renders, published by `WebRTCManager` on
 *  `orbiters:sensor-pairing` (Tier-1 React migration). `null` = no pairing modal open. */
export interface PairingState {
  /** `qr` = QR code + manual link; `choice` = "use connected" vs "connect new device" cards. */
  view: 'qr' | 'choice';
  /** Reconnect copy (device dropped) vs first-connect copy. */
  reconnect: boolean;
  /** The pairing URL — encoded into the QR and shown as the manual link. */
  pairingInfo: string;
  /** Available local sources for the `choice` view (empty for `qr`). */
  sources: PairingSource[];
}

/**
 * The `connection` read-model — a facade over the singleton `WebRTCManager` for the sensor
 * device-pairing button. Reflects live-connection state + drives the React pairing dialog.
 */
export interface EngineConnection {
  /** True when the WebRTCManager is wired (desktop, post-init). */
  available(): boolean;
  /** True when a mobile sensor device is live-connected. */
  isConnected(): boolean;
  /** True once a device has paired at any point this session — still live, or dropped. Not persisted:
   *  a reload starts over. Distinguishes a first connection from a reconnection. */
  hasPaired(): boolean;
  /** Open the "Connect External Sensor" pairing modal (QR + link) — the connect-button action. */
  openConnect(): void;
  /** Subscribe to connect/disconnect changes. Returns unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** Pairing-modal surface (Tier-1 React migration): the React `SensorPairingDialog` reads its view
   *  state + drives the choice/close actions through here instead of the legacy vanilla modal. */
  pairing: {
    /** Subscribe to pairing-modal open/close/view changes. Returns unsubscribe. */
    subscribe(listener: (state: PairingState | null) => void): () => void;
    /** Choice view → "use this connected device": consume the shared local source. */
    useConnectedSource(source: PairingSource): void;
    /** Choice view → "connect a new device": switch to the direct-QR view. */
    connectNewDevice(reconnect: boolean): void;
    /** Dialog dismissed: reset the manager's modal re-entrancy flags. */
    close(): void;
    /** The pairing view as last published (null = closed). */
    current(): PairingState | null;
  };
}

/** The two points on the voice's chain a level meter can be pointed at. */
export type LevelChannel = 'input' | 'output';

/**
 * The `levels` read-model — live signal level at each user gain stage, for metering.
 *
 * Deliberately a PULL surface with no subscription: a meter samples it from its own animation
 * frame and writes straight to the DOM. Pushing level through React state would re-render the
 * whole region 60 times a second to move one bar.
 */
export interface EngineLevels {
  /** Linear peak (0..1 unclipped, above 1 when hot) at `channel`. 0 before the engine is wired.
   *  Cheap; safe to call every frame. */
  read(channel: LevelChannel): number;
}

/** One metadata row in a static Info view: a label and its display value. */
export interface InfoTagRow {
  label: string;
  value: string;
}

/**
 * The `info` read-model — the STATIC metadata rows for the Info panel's non-Monitor views
 * (track / entangled-world / orbiter). A narrow facade over `buildInfoTags` (the row form of the
 * same tag builders the legacy grid uses), reading the loaded the focused orbiter`s `trackData`. The Monitor
 * view is the separate `monitor` surface (live audio values). `subscribe` keys on dimension changes
 * (the orbiter view's axis-module rows follow the active dimension) AND on config updates (a new
 * track/orbiter/world loaded mid-session).
 */
export interface EngineInfo {
  /** Metadata rows for a static info mode ('track' | 'entangled-world' | 'orbiter'); [] if unwired. */
  getTags(mode: string): InfoTagRow[];
  /** The loaded track's id (share link, telemetry); null before a track loads. */
  trackId(): string | null;
  /** The loaded entangled world's id; null when the track has none. */
  worldId(): string | null;
  /** The loaded Orbiter's id; null before one loads. */
  orbiterId(): string | null;
  /** The loaded Orbiter's rack, as play runs it; null: an Orbiter saved before racks, or none loaded. */
  rack(): RackRecord | null;
  /** The voice was opened on an Orbiter with no audio named: its audio is picked while it plays. */
  opensOrbiter(): boolean;
  /** Whether the voice plays a track: its Orbiter's rack holds a track instrument (or it has none, as before racks). */
  playsTrack(): boolean;
  /** The audio that plays, as a picker shows it; null: none. */
  audio(): { id: string; title: string; imageUrl: string | null } | null;
  /**
   * Play this audio through the running Orbiter (null: no audio again), in the World the voice was
   * opened with; with none named, each audio shows its own. The same in-place swap the Studio's
   * preview asks for.
   */
  playAudio(trackId: string | null): void;
  /** Subscribe to info-data changes: an active-dimension switch (orbiter axis rows) or a config
   *  update (a new track/orbiter/world loaded). Returns unsubscribe. */
  subscribe(listener: () => void): () => void;
}

/**
 * The injected engine boundary. `params`/`midi`/`dims`/`panels`/`waveform`/`transport`/`lfo`/
 * `sensors`/`connection`/`monitor`/`info` are present; `scene` (strategy §3) is added as its region
 * lands — kept off this type until then so nothing depends on an unbuilt surface.
 */
/** A module slot as the edit runtime runs it: rack v2's `{ slotId, moduleId, params }`. */
export interface EngineModuleSlot {
  slotId: string;
  moduleId: string;
  params?: Record<string, number | string>;
  /** The slot's bypass: 0 processing … 1 fully dry. Absent means 0. */
  bypass?: number;
  /** A Drum Sequencer's beats (the rack slot's); absent = its default beat. */
  pattern?: SlotPattern;
  /** What it plays besides its values (the rack slot's: a Sampler's instrument); absent = the defaults. */
  assets?: Record<string, string>;
}

/**
 * The `modules` surface: run a dimension's module chain (rack v2) in this voice. Values are
 * targets; each module's .dsp smooths them. Nothing here saves.
 */
/** What the voice's main bus runs: see `EngineModules.setBus`. */
export interface EngineBus {
  /** Whether the voice has a Moon (what reaches it are the World dimensions' sends). */
  moon: boolean;
  routing: Record<'moon' | 'star', string[][]>;
  mixer: Partial<MixerValues>;
}

/** Per Moon and Star, the dimensions switched on. */
export type BodyDimensions = Readonly<Record<'moon' | 'star', readonly DimensionId[]>>;

/** A module REC records into: a dimension's notes (its playing clip), its envelopes, or a Drum Sequencer. */
export type RecArm =
  | { kind: 'notes'; dimensionId: string }
  | { kind: 'envelopes'; dimensionId: string }
  | { kind: 'drums'; dimensionId: string; slotId: string }
  | { kind: 'steps'; dimensionId: string; slotId: string };

/**
 * Where a REC take writes, when not into the running voice: the Studio's, into the rack it saves.
 * `commit` false holds (heard at once), true is the take's one undo step.
 */
export interface RecWriter {
  /** `take` names the take: every write of one take is one gesture, one undo step. */
  clip(dimensionId: string, place: number, clip: NoteClip, commit: boolean, take: string): void;
  pattern(dimensionId: string, slotId: string, pattern: SlotPattern, commit: boolean, take: string): void;
  /** A module's values (a Step Sequencer's steps). */
  values(dimensionId: string, slotId: string, values: Record<string, number | string>, commit: boolean, take: string): void;
  /** REC launched a clip where none played: the set with the launch named, part of the take's step. */
  launch(dimensionId: string, set: NoteClipSet, take: string): void;
}

export interface RecState {
  on: boolean;
  arms: readonly RecArm[];
  /** The module the player is looking at (`focusRec`): what REC arms when nothing is. */
  focus: RecArm | null;
}

export interface EngineModules {
  /** True once this voice's audio engine is up. */
  available(): boolean;
  /**
   * The chains this voice runs (or will run once its engine is up), by dimension: one snapshot, the
   * same object until something changes. Read it; never change it.
   */
  getChains(): Record<string, EngineModuleSlot[]>;
  /** Called when the chains change: at once for an edit, once a frame for what the axes drive. */
  subscribe(listener: () => void): () => void;
  /**
   * The Moon's and the Star's dimensions switched on in the released rack play runs (none for an
   * Orbiter saved before racks): the same object until another Orbiter (or release) is played, heard
   * through `subscribe`. The Studio's edits are not in it: its stage picks its own.
   */
  bodyDimensions?(): BodyDimensions;
  /** Run exactly these effect slots, in order, in the dimension's stage. */
  setChain(dimensionId: string, slots: EngineModuleSlot[]): Promise<void>;
  /**
   * The dimension's visual rack (the rack's `visual.rack`): each module mounts in the voice's 3D scene
   * while it is on. A knob an axis drives keeps the axis's value. Kept; the same content again changes
   * nothing that runs.
   */
  setScenes(dimensionId: string, scenes: readonly SceneSlot[]): void;
  /**
   * Each dimension's visual slots as the voice runs them: the rack's values with what the axes drive over
   * them. One snapshot, the same object until something changes (heard through `subscribe`).
   */
  getScenes(): Readonly<Record<string, readonly SceneSlot[]>>;
  /** Fade a slot toward `bypass` (0 processing … 1 dry); a live crossfade, never a cut. */
  setBypass(dimensionId: string, slotId: string, bypass: number): void;
  /** Write one value to a running slot. */
  setParam(dimensionId: string, slotId: string, key: string, value: number | string): void;
  /** Several values into a running slot together: one write, heard once. */
  setParams(dimensionId: string, slotId: string, values: Readonly<Record<string, number | string>>): void;
  /**
   * A player's edit of a slot while it plays (a surface's tap, a knob held with `held`): its values,
   * its pattern, a Drum Sequencer's beats, its assets, its bypass, together. In a room it reaches every
   * peer, or is refused (false) and changes nothing: the player doesn't hold the Orbiter, the room
   * isn't playing, or another hand is on the value. The rack's own writes are the setters above.
   */
  editSlot(dimensionId: string, slotId: string, edit: SlotEdit, options?: { held?: boolean }): boolean;
  /**
   * A player's edit of a dimension's clip while it plays, as `editSlot`: the clip at `place`, else the
   * one the roll edits (`getClip`); null empties its place. `given`: the edit as its caller wrote it,
   * before fitting (a name or start it names, even empty, is cleared: `editedClip`).
   */
  editClip(dimensionId: string, clip: Clip | null, options?: { held?: boolean; place?: number; given?: object }): boolean;
  /**
   * Write a monitor control's value (MODULE_DESIGN_STANDARD.md §3: a Utility's Audition, its solos) to a
   * running slot. It is the voice's alone: the rack never stores it, a rebuilt chain keeps it on the same
   * slot and module, and a slot gone (or another module in its place) forgets it. `getChains` shows it.
   * Only a monitor parameter's key (the caller checks the manifest); `rest` is its resting value.
   */
  setMonitor(dimensionId: string, slotId: string, key: string, value: number | string, rest: number | string): void;
  /** Every monitor control back to its resting value (the Studio's modules closed): nothing listens on. */
  clearMonitors(): void;
  /**
   * The dimension's clip set (the rack's): its playing clip plays into its note head from the
   * transport's beat on the audio thread, its loop repeating, on the phase it was launched with. Kept,
   * and handed to every engine the voice builds later; the same clip again changes nothing. A generator
   * in the head silences it. Null: the default set.
   */
  setClips(dimensionId: string, set: NoteClipSet | null): void;
  /**
   * The clip launcher's write once a launch is in force (which clip plays, nothing waiting): for the
   * session, never sent to a room's peers (each makes the switch on the same beat itself).
   */
  commitClips(dimensionId: string, set: NoteClipSet): void;
  /**
   * A launch on the running voice: `clip` plays from beat `atBeat` on, from its start marker (null: a
   * stop). `done` once it is in force, false when let go unmade. The set is not changed: the launcher
   * writes it once `done` says so. False when nothing plays the dimension's notes.
   */
  launchClip(dimensionId: string, clip: NoteClip | null, atBeat: number, done?: (inForce?: boolean, fromBeat?: number) => void): boolean;
  /** A dimension's launch waiting, taken back. */
  cancelClipLaunch(dimensionId: string): void;
  /** A player's edit of a dimension's clip set while it plays (a launch named, a clip made), for the session. */
  editClips(dimensionId: string, set: NoteClipSet): boolean;
  /**
   * The clip grid's edit: these dimensions' places now hold these clips (clips moved, copied, removed,
   * renamed, a scene row gone), one edit over all of them (in play, one undo step). What plays goes on
   * playing its clip (`withClips`). False when the room refused it.
   */
  setClipSets(sets: readonly ClipPlaces[]): boolean;
  /** A Drum Sequencer slot's beats (null: its default beat), played by its head's note layer; kept for every engine the voice builds. */
  setPattern(dimensionId: string, slotId: string, pattern: SlotPattern | null): void;
  /**
   * Some of a slot's values, in force together from beat `atBeat` on the running voice (a Step
   * Sequencer's pattern switch on the launch grid); null takes back the write still waiting. The slot's
   * kept values are not changed: the caller writes them once `done` says they are in force. False when
   * nothing runs the slot.
   */
  launchParams(dimensionId: string, slotId: string, values: ParamValues | null, atBeat?: number, done?: (inForce?: boolean) => void): boolean;
  /** A slot's asset (a Sampler's instrument), loaded and swapped in by its head; kept for every engine the voice builds. */
  setAsset(dimensionId: string, slotId: string, key: string, ref: string): void;
  /**
   * The clip the roll edits: the playing one, else the first place holding one (null: none). A change is
   * heard through `subscribe`.
   */
  getClip(dimensionId: string): Clip | null;
  /** The dimension's clip set (the default one when it was handed none). */
  getClips(dimensionId: string): NoteClipSet;
  /**
   * The clip the roll edits, picked without launching it (a double click on its pad); null: none
   * picked, so the roll edits the playing clip (`getClip`). For this session only: never saved, never
   * sent to a room.
   */
  openClip(dimensionId: string, place: number | null): void;
  /** The place picked to edit, while it still holds a clip; null: none. */
  getOpenClip(dimensionId: string): number | null;
  /**
   * The dimension's automation lanes, by address (`axis:x`, `toggle:0:y` …): drawn or recorded moves
   * of its axes and toggles, played from the transport's beat as a source below a hand. Play state:
   * kept for the session, never in the rack. A change is heard through `subscribe`.
   */
  getAutomation(dimensionId: string): Readonly<Record<string, AutomationLane>>;
  /**
   * Set (or with null clear) one of a dimension's automation lanes; `held` while a drag draws it. In a
   * room the lane travels whole, and false says the room refused it (nothing changed).
   */
  setAutomationLane(dimensionId: string, address: AutomationAddress, lane: AutomationLane | null, options?: { held?: boolean }): boolean;
  /**
   * REC: whether it is on, and the modules armed to record (each player's own: never saved or sent).
   * The same object until something changes; a change is heard through `subscribeRec`.
   */
  rec(): RecState;
  /** Hear a change of `rec()` (nothing else of the voice). */
  subscribeRec(listener: () => void): () => void;
  /**
   * Turn REC on or off. On, every armed module records while the transport runs: notes into its
   * dimension's playing clip, hits into a Drum Sequencer's beat, the controls a hand moves into their
   * envelopes. Off ends the take: what it wrote is one undo step, and in a room it travels then.
   * False: a room refused it (the player may not edit the voice).
   */
  setRec(on: boolean): boolean;
  /** Arm a module to record, or disarm it. Envelopes record one dimension at a time: arming one disarms another. */
  armRec(arm: RecArm, on: boolean): boolean;
  /**
   * The module the player is looking at: what REC arms when it is turned on with nothing armed. The
   * returned function lets go (the last one set wins).
   */
  focusRec(arm: RecArm): () => void;
  /** The Studio's writer for takes (null: the running voice's play actions). */
  setRecWriter(writer: RecWriter | null): void;
  /** A take's hits into a Drum Sequencer's beat: held until the take ends, then one undo step. */
  recordPattern(dimensionId: string, slotId: string, pattern: SlotPattern): void;
  /**
   * Called when a take has ended with lanes it changed: each, as it was before the take (null: none).
   * Play's undo takes a take back as one step.
   */
  subscribeTakes(listener: (take: { dimensionId: string; before: Readonly<Record<string, AutomationLane | null>> }) => void): () => void;
  /** The controls the take is writing now (a change is heard through `subscribe`). */
  automationRecording(): readonly AutomationAddress[];
  /**
   * What the dimension's axes drive and its toggles flip, which mappings are muted for a listen, and
   * what the author named them. The voice drives them from then on, whoever moves an axis or flips a
   * toggle and whatever the UI shows; the same content again changes nothing.
   */
  setAxes(dimensionId: string, axes: VoiceAxes): void;
  /**
   * What each dimension's axes and toggles hold, as last set: one snapshot, the same object until
   * something changes (heard through `subscribe`). Play's monitor and jam panel read it.
   */
  getAxes(): Readonly<Record<string, VoiceAxes>>;
  /**
   * A switch's own value, as its panel holds it (a parameter's, or `bypass` for the slot's power):
   * while a toggle holds the switch, the value it goes back to, not the one the toggle set.
   */
  panelValue(dimensionId: string, slotId: string, key: string): number | string | boolean | undefined;
  /**
   * How the voice's dimensions are wired: stages of engine dimension ids, in series, the dimensions
   * in a stage in parallel. A dimension no stage holds is out of the path; null is the fixed ladder.
   * Kept, and applied to every engine the voice builds later. A change while playing fades.
   */
  setRouting(stages: string[][] | null): void;
  /**
   * The voice's Moon and Star (rack v2): whether it has a Moon and where its send is taken, how each
   * body's dimensions are wired (stages of `I` / `II` / `III`), and the Star's mixer (sparse). Their
   * chains are `setChain('moon:I', …)` / `setChain('star:I', …)` like any other. Kept, and applied to
   * every engine the voice builds later; null builds nothing (the voice is wired as before). A
   * mixer value a Star axis drives stays where the axis puts it; it gets the stored one back when no
   * axis drives it any more, like a chain's parameter.
   */
  setBus(bus: EngineBus | null): void;
  /**
   * The Star's mixer as the voice runs it: the stored values, with what the Star's axes drive over
   * them. One snapshot, the same object until something changes (heard through `subscribe`).
   */
  getMixer(): Readonly<MixerValues>;
  /**
   * The Moon's dimensions that are on (`I` / `II` / `III`, in order), [] with no Moon: one send each on
   * a World channel. One snapshot, the same array until the bus changes (heard through `subscribe`).
   */
  getMoonDimensions(): readonly string[];
  /**
   * A hand on one of the Main mix's levels: the running value, now. A Star axis that drives it moves it
   * again with its next move (the last write wins, as for a chain's parameter); the stored value is the
   * rack's, which the Studio saves separately. A level in dB, a Mute or Solo `off` / `on`. `held`: a
   * gesture still running (in play, its undo step is taken when it ends).
   */
  setMixerParam<K extends keyof MixerValues>(key: K, value: MixerValues[K], options?: { held?: boolean }): void;
  /**
   * A spectrum probe on a slot's output, dBFS at each of `frequencies`, for a module screen that
   * draws what the module outputs (edit runtime only). It follows the slot's unit and the voice's
   * engine as they are rebuilt; `read()` is null while the slot runs nothing.
   */
  spectrum(dimensionId: string, slotId: string, frequencies: readonly number[]): SpectrumTap;
  /**
   * What a slot's unit reports, by label (the definition's `readings`), for a module screen that
   * draws where a modulated value is now (edit runtime only). Follows the unit and the engine like
   * `spectrum`; `read()` is null until the unit has reported.
   */
  readings(dimensionId: string, slotId: string, labels: readonly string[]): ReadingsTap;
  /**
   * The voice's track as the instrument in a slot reads it (duration, playhead, where its grains
   * read) and the grains it is sounding, for a module screen with `track` (edit runtime only).
   * Follows the unit and the engine like `spectrum`; `read()` is null while the slot runs nothing.
   */
  track(dimensionId: string, slotId: string): TrackTap;
  /**
   * The peak level of a slot's output, left and right (linear), for the meter after it in the
   * chain; read every frame. Follows the unit and the engine like `spectrum`.
   */
  level(dimensionId: string, slotId: string): LevelTap;
  /**
   * The peak level of one body group (`world` · `moon` · `star`), left and right (linear), after its level in
   * the Main mix: the meter under its fader. Follows the bus as it is rebuilt.
   */
  bodyLevel(body: 'world' | 'moon' | 'star'): LevelTap;
  /**
   * The peak level a World or Moon dimension leaves at, left and right (linear), after its Channel's
   * Level: the meter under its fader. Follows the voice's engine like `spectrum`.
   */
  dimensionLevel(dimensionId: string): LevelTap;
  /**
   * What the instrument in a slot can't play on the backend that runs, by parameter; {} when the
   * slot runs no instrument. Changes with the backend: re-read when the transport or the backend changes.
   */
  instrumentLocks(dimensionId: string, slotId: string): InstrumentLocks;
  /** The voice's transport as its instruments hear it (following, tempo). Re-read when the transport changes. */
  instrumentContext(): PanelContext;
  /**
   * The last few notes struck on a dimension's note head, oldest first, each with its velocity (0 … 1)
   * and when it sounds (ms, `performance.now()`'s clock): what its MIDI effects' screens and meters
   * show. Poll it; [] with no head.
   */
  recentNotes(dimensionId: string): readonly { key: number; velocity: number; at: number; off?: number }[];
  /**
   * The voice's beat as its compiled modules hear it, read now: what a generator's screen draws its
   * steps from. Poll it per frame; null with no engine.
   */
  musicalTime(): MusicalTimeReading | null;
  /** The notes held on a dimension's note head now (its id, key, velocity 0 … 127); [] with no head. Poll it. */
  heldNotes(dimensionId: string): readonly HeldNoteReading[];
  /** The notes its instrument sounds now: as `heldNotes`, but a kit's struck pads for their whole ring. Poll it. */
  ringingNotes(dimensionId: string): readonly HeldNoteReading[];
  /** A clocked note module's last hit (the step it plays, the beat it struck on, the span in beats), or null. Poll it. */
  clockReading?(dimensionId: string, slotId: string): { count: number; beat: number; span: number } | null;
  /** A Drum Sequencer's last reading in a dimension's head (the step, the voices struck, the mutes in force), or null. */
  drumsReading(dimensionId: string): DrumsView | null;
  /** What a dimension's Latent Generator plays now and how its model stands, or null with none running (`onLatentReadings` says when it changes). */
  latentReading(dimensionId: string): LatentReading | null;
  /**
   * The notes at a point of a dimension's note head, as the program's taps report them: after its
   * entry (`in`: keys, MIDI in and the clip) or after the note module at that chain index. The ones
   * sounding there now and the last few that began (velocity 0 … 1, `at` on `performance.now()`'s
   * clock). Null where it has no tap (no head, or an instrument alone). Poll it.
   */
  hopNotes(dimensionId: string, place: 'in' | number): HopNotesReading | null;
  /**
   * Called when the backend playing the voice's track changed (a reload, a fallback), so its
   * instruments' locks may have too. Subscribes to the engine running now; returns the unsubscribe.
   */
  subscribeInstruments(listener: () => void): () => void;
}

/** A probe on a running slot: read it on a slow timer, dispose it when done. */
export interface EngineTap<T> {
  /** `into`: where to write the reading, for a tap that fills one (a level tap given four places adds RMS). */
  read(into?: T): T | null;
  dispose(): void;
}
/** A spectrum probe: dBFS per frequency. */
export type SpectrumTap = EngineTap<number[]>;
/** Peak level per channel, left then right, linear; read into four places, each side's RMS after. */
export type LevelTap = EngineTap<number[]>;
/** A unit's reported values, by label. */
export type ReadingsTap = EngineTap<Record<string, number>>;
/** The track and the grains an instrument sounds. */
export type TrackTap = EngineTap<TrackReading>;

/** What the deck reports about this voice's player (all live reads). */
export interface DeckReadout {
  /** The launch grid in bars (0 = a launch fires at once). */
  launchGridBars: number;
  /** Whether the audio time-stretches to the shared tempo (on by default). */
  warp: boolean;
  /** The audio is pinned to its native rate (mobile streaming), so warp is refused. */
  speedLocked: boolean;
  /** The track has no tempo, so warp is refused until one is set. */
  tempoMissing: boolean;
  /** The track streams, so the modules that need all of it in memory are locked. */
  featuresBlocked: boolean;
  /** The root and scale this voice plays in (its own, with what it follows of the session's). */
  tonality: Tonality;
  /** Key sync: it takes the session's root (apart from tempo sync; on by default). */
  keySync: boolean;
  /** Scale sync: it takes the session's scale (on by default). */
  scaleSync: boolean;
  /** This Orbiter's offset against the other Orbiters here, in ms (positive = earlier; 0 = none). */
  orbiterOffsetMs: number;
  /** The track's meter id ('4/4', '6/8'): what a launch grid's note value is measured against. */
  meter: string;
  /** The tempo the transport plays (BPM). */
  tempo: number | null;
  /** The Orbiter's own key, scale, tempo and launch grid (null: none set): the base under the audio. */
  orbiterPlay: RackPlay | null;
  /** The key the audio leads with and who set it; null when it has none (the Orbiter's plays). */
  audioTonality: TrackTonality | null;
  /** The tempo the audio leads with (its track tempo); null when it has none (the Orbiter's plays). */
  audioTempo: number | null;
}

/**
 * The `deck` surface — this voice's player settings: launch grid, warp, and the per-track tempo,
 * downbeat and meter that apply AND save to this user's track settings (one seam, no path that
 * applies without saving). In a multi realm the launch grid follows the selection; tempo never does.
 */
export interface EngineDeck {
  read(): DeckReadout;
  /** Any change to this voice's deck (tempo, downbeat, meter, warp, launch grid, speed lock).
   *  The listener gets the deck's reason ('bpm' | 'grid-marker' | 'meter' | 'launch-grid' | …),
   *  or null for a speed-lock change. */
  subscribe(listener: (reason: string | null) => void): () => void;
  setLaunchGridBars(bars: number): void;
  /** Apply and save warp. Refused (nothing saved) while speed-locked or without a tempo. */
  setWarp(enabled: boolean): void;
  commitTempo(bpm: number): void;
  /** Apply and save the downbeat; null clears it. */
  commitGridMarker(sec: number | null): void;
  /** Move the meter while a field is edited; `commitMeter` applies and saves it. */
  previewMeter(meterId: string): void;
  commitMeter(meterId: string): void;
  /** Set the root and scale, and save them as this listener's key for the track (none saved for a
   *  voice with no track). What it syncs is proposed to the session too (the root with key sync, the
   *  scale with scale sync). */
  setTonality(tonality: Tonality): void;
  /** The Orbiter's own values arrive (a load), or its author changed them (`edit`): the player
   *  starts from them wherever its audio says nothing. The Studio's hand-off, not an edit of its own. */
  setOrbiterPlay(play: RackPlay | null, options?: { edit?: boolean; orbiterId?: string | null }): void;
  /** Turn key sync (the root) on or off. */
  setKeySync(on: boolean): void;
  /** Turn scale sync (the scale) on or off. */
  setScaleSync(on: boolean): void;
  /** Move this Orbiter's offset (ms) while a control is dragged; `commitOrbiterOffset` applies it,
   *  re-aligns the playhead, and saves it with the Orbiter. */
  previewOrbiterOffset(ms: number): void;
  commitOrbiterOffset(ms: number): void;
  /** Whether the full-download reload that lifts the speed lock can start now. */
  canUnlockSpeed(): boolean;
  /** Download the whole track so its speed can change; resolves false when it failed. */
  unlockSpeed(): Promise<boolean>;
}

/**
 * The `tile` surface — this voice's place in the realm: whether it is the focused (primary) voice or
 * in the selection, and the element that holds it on screen. Single-orbiter is always primary.
 */
export interface EngineTile {
  isPrimary(): boolean;
  /** The voice this UI stands for: its own, or the focused one for a page's only Orbiter (null before one loads). */
  ownerVoiceId(): string | null;
  isSelected(): boolean;
  /** The focused voice or the selection changed. */
  subscribe(listener: () => void): () => void;
  /** The element that holds this voice on screen (null = the whole page). */
  cell(): HTMLElement | null;
  /** Whether this voice sits on a stage of a collection that can be cleared. */
  canCloseStage(): boolean;
  /** The voices on stage changed (so may `canCloseStage`). */
  subscribeStage(listener: () => void): () => void;
  /** Clear this voice's stage back to a placeholder (nothing where it cannot be). */
  closeStage(): void;
}

export type CameraFocus = 'world' | 'moon' | 'star';

/** The `camera` surface — what this voice's camera orbits. */
export interface EngineCamera {
  /** False before any voice is loaded. */
  available(): boolean;
  getFocus(): CameraFocus;
  setFocus(focus: CameraFocus): void;
  /**
   * The Moon or Star dimension the stage's axes drive (`moon:II`), so its X, Y and Z turn the camera
   * on that body as the World's do; undefined hands them back to the World's active dimension.
   */
  setAxes(dimensionId: string | undefined): void;
  /**
   * Pick a body off the stage, as the paired phone does: asks the stage to pick a Moon or Star dimension
   * (`moon:II`), which takes the camera there when that dimension is on; null, the World.
   */
  requestAxes?(dimensionId: string | null): void;
  /** Hears a body picked off the stage (the paired phone's): a Moon or Star dimension (`moon:II`), or null for the World. */
  onAxesRequest?(listener: (dimensionId: string | null) => void): () => void;
  subscribe(listener: () => void): () => void;
}

/**
 * The `look` surface — what this voice shows of its Orbiter's look (colours, faces, Ring). The Studio
 * drives it while open: its record and the body and dimension it shows.
 */
export interface EngineLook {
  /** The Studio takes over what is shown (true), or hands it back to play's dimension switches. */
  drive(byStudio: boolean): void;
  setRecord(record: RackRecord | null): void;
  show(body: BodyKey, dimension: DimensionId): void;
}

/** One grain as it starts playing: the audio slice it reads and how it sounds. */
export interface GrainSpawn {
  positionSec: number;
  durationSec: number;
  pan: number;
  pitch: number;
  reversed: boolean;
}

/** The grains a running instrument renders, as the waveform draws them. */
export interface GrainSource {
  addGrainListener(listener: (spawn: GrainSpawn) => void): () => void;
  peekParams(): { positionSpray: number };
}

/** The `grains` surface — the grains this voice's instrument renders, which come and go with it. */
export interface EngineGrains {
  /** Called now with the current source (or null) and again whenever one starts or stops. */
  observe(listener: (source: GrainSource | null) => void): () => void;
}

/** The `viewport` surface — the scene's canvas box, which the Studio's panels squeeze. */
export interface EngineViewport {
  /** Reserve room on the right for a side panel (0 = none). */
  setInset(rightPx: number): void;
  /** Re-fit the renderer and camera after the canvas box changed through CSS. */
  refit(): void;
}

/**
 * The `view` surface — the More menu and the Record button: fullscreen, share, the tooltips and the
 * performance-mode preferences, and the capture dialog. Each is a play capability too.
 */
export interface EngineView {
  toggleFullscreen(): void;
  share(): void;
  setTooltips(on: boolean): void;
  setPerformanceMode(on: boolean): void;
  openCapture(): void;
}

export interface EngineContextValue {
  /** The voice this UI is bound to (null for single-orbiter). Lets single-focus surfaces
   *  (e.g. the capture/record dialog) know which tile they belong to. */
  voiceId: string | null;
  params: EngineParams;
  midi: EngineMidi;
  dims: EngineDims;
  panels: EnginePanels;
  waveform: EngineWaveform;
  /** The waveform DATA surface (url/duration/position/seek/loop in seconds) the kit binds to. */
  waveformData: EngineWaveformData;
  transport: EngineTransport;
  sync: EngineSync;
  lfo: EngineLfo;
  sensors: EngineSensors;
  connection: EngineConnection;
  levels: EngineLevels;
  info: EngineInfo;
  modules: EngineModules;
  deck: EngineDeck;
  tile: EngineTile;
  snapshots: EngineSnapshots;
  camera: EngineCamera;
  look: EngineLook;
  grains: EngineGrains;
  viewport: EngineViewport;
  view: EngineView;
  scene: EngineScene;
}

/** The voice's 3D scene as the Studio's Scene previews read it: its frame clock and the cost it runs at. */
export interface EngineScene {
  /** Null without a scene (tests, the 3D never built): the previews are stills. */
  previewVoice(): PreviewVoice | null;
  /** The voice's frame clock: a callback runs on every frame the scene draws. Null without a scene. */
  frames(): SceneFrames | null;
  /** The visual modules drawing now (ids), and how many are switched on in all. Null without a scene. */
  drawing(): { modules: string[]; on: number } | null;
}

/** A note held on a note head, as a generator's screen and surface read it. */
/** A note at a point of the chain: its key, velocity (0 … 1), when it began and when its key went up (ms, once known). */
export interface HopNoteReading { key: number; velocity: number; at: number; off?: number }
export interface HopNotesReading { sounding: readonly HopNoteReading[]; recent: readonly HopNoteReading[] }

export interface HeldNoteReading {
  id: string;
  key: number;
  /** 0 … 127. */
  vel: number;
}

/** A dimension's places as the clip grid leaves them: a clip, or null (empty), from place 1 on. */
export interface ClipPlaces {
  dimensionId: string;
  clips: readonly (NoteClip | null)[];
  /** The place that plays, said outright (an undo); left out, what plays follows its clip (`withClips`). */
  playing?: number | null;
}
