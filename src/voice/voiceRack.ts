/**
 * @file src/voice/voiceRack.ts
 * @description What a voice runs of its Orbiter's rack: each dimension's chain, clip and visual
 * rack, the Moon and the Star, how the dimensions are wired, what the axes and toggles drive, and
 * the automation that moves them. Built once per voice, beside its scene, and kept for the voice's
 * life: the interface (play and the Studio) is mounted again with every session the voice loads, and
 * only reads and edits this. The voice's audio engine is rebuilt with a new track; every engine the
 * voice has not seen yet is handed what the rack wants.
 *
 * The boot hands play the Orbiter's released rack (`play`); the Studio hands the draft it edits
 * through `modules` (RackVoiceSync). A voice is ready once the chains it was handed run
 * (`settled`).
 */
import { PERF_BUILD, perfCount, perfSample } from '../perf/perf';
import type {
  EngineModules,
  BodyDimensions,
  EngineModuleSlot,
  EngineTap,
  HeldNoteReading,
  TransportState,
} from '../ui/react/engine/engineTypes';
import type { RawAudioEngine, RawDimensionProvider, RawParameterManager } from '../ui/react/engine/createEngineContext';
import { playPressStops } from '../room/playPressStops';
import { bindSlotVoice, slotRoomLink } from '../room/roomSlots';
import { applyBeats, drumBeatsOf, sameContent, slotEdits, slotTarget, type DimensionEdits, type SlotContent, type SlotEdit, type VoiceEdits } from '../room/slotEdits';
import { createAxisDriver } from '../audio/modules/axisDriver';
import { createDrivenTargets } from '../audio/modules/drivenTargets';
import { createDrivenKinds } from '../ui/react/engine/drivenKinds';
import { createToggleDriver, toggleParam } from '../audio/modules/toggleDriver';
import type { FollowerController } from '../audio/modules/dimensionFollower';
import { heldAtRest, NO_VOICE_AXES, type VoiceAxes } from '../audio/modules/axisNames';
import { BUS_DIMENSION_IDS, bodyOfDimension, busDimensionId, mixerValues, parseBusDimensionId, type MixerValues } from '../audio/mainBus';
import { getWorldInteractionModeFromUrl } from '../utils/urlParams';
import { degreesToRack, rackToDegrees } from '../audio/modules/axisMapping';
import { createRecorder } from './recorder';
import { heardBeats } from './recParts';
import { notesRoomSeed } from '../audio/notes/notesRoom';
import { drumVoiceOf, withHeardHit } from '../audio/modules/midi-effects/drumSequencer/v1/recordHit';
import { lengthOfStep, nearestStep, noteIntoStep } from '../audio/modules/midi-effects/stepSequencer/v1/recordStep';
import { STEP_COUNT, defaultStep, patternKey } from '../rack/stepPatterns';

import { AUTOMATION_ADDRESSES, compactLane, createAutomationPlayer, type AutomationAddress, type AutomationLane } from '../audio/modules/automationPlayer';
import { declareGeneratorSource, isGeneratorSource } from '../input/source/InputRouter';
import { CLIP_PLACES, DEFAULT_CLIP_LOOP, DIMENSION_IDS, MODULE_BYPASS, STAR_MIXER, type AxisKey, type DimensionId } from '../rack/constants';
import type { DrumPattern, NoteClip, SlotPattern } from '../rack/types';
import {
  clipAt, clipPositionAt, defaultClipSet, editPlaceOf, editedClip, launchStateOf, playingClip, restoredLaunch, withClipAt, withClips, withLaunchState, type NoteClipSet,
} from '../rack/clipSet';
import { getPriority } from '../config/Constants';
import type { InstrumentLocks } from '../audio/modules/instrumentHost';
import { listParams, offeredOn, type ModuleManifest, type PanelContext } from '../audio/modules/schema';
import { MODULE_CATALOG } from '../audio/modules/catalog';
import type { SceneRuntime, SceneSlot, SceneSource } from '../visual/scene/runtime';
import { createRackHandOff } from '../ui/react/studio/rack/rackVoice';
import { bodyOf, type Rack } from '../ui/react/studio/rack/stageRack';
import { enabledOf } from '../ui/react/studio/dimensions/routingPresets';
import type { LfoBank } from '../input/lfoBank';

/** The step rows a REC take writes into a Step Sequencer (its Chance stays the player's). */
const STEP_ROWS = ['on', 'note', 'oct', 'len', 'vel'] as const;

/** Who plays the piano roll's automation into an axis or a toggle: a modulation, below the hand. */
const AUTOMATION_SOURCE = 'clip-automation';
const AUTOMATION_PRIORITY = getPriority(AUTOMATION_SOURCE);
// A lane playing is a stream, not a hand: in a room it takes no lease, and its moves are thinned.
declareGeneratorSource(AUTOMATION_SOURCE);

/** Who writes a World or Moon axis a Star axis drives, and at what priority: a modulation, below the hand. */
const STAR_AXIS_SOURCE = 'star-axis';
const STAR_AXIS_PRIORITY = getPriority(STAR_AXIS_SOURCE);

/** A slot with no instrument locks nothing; a voice with no engine follows nothing. Shared, so a read that finds none stays the same object. */
const NO_LOCKS: InstrumentLocks = Object.freeze({});
const NO_CONTEXT: PanelContext = Object.freeze({});
const NO_NOTES: readonly { key: number; velocity: number; at: number; off?: number }[] = Object.freeze([]);
const NO_HELD: readonly HeldNoteReading[] = Object.freeze([]);
/** A voice's bodies before its rack lands (an Orbiter saved before racks keeps it). */
export const NO_BODY_DIMENSIONS: BodyDimensions = Object.freeze({ moon: [], star: [] });

/**
 * Whether play offers a body of a voice (its switcher, Q W E, the assistant): the World always, the Moon or
 * the Star only when the voice's rack has it. Before a rack lands every body is offered; in the Studio
 * too (it edits the rack: its own rail decides).
 */
export function offersBody(dimensions: BodyDimensions | null | undefined, body: 'world' | 'moon' | 'star'): boolean {
  if (body === 'world' || !dimensions || dimensions === NO_BODY_DIMENSIONS) return true;
  if (getWorldInteractionModeFromUrl() === 'edit') return true;
  return dimensions[body].length > 0;
}

/** What the voice gives its rack: where it runs, and the transport its toggles read and flip. */
export interface VoiceRackHost {
  /** The voice as a room and the play capabilities know it (null: the lone voice of the page). */
  voiceId: string | null;
  /** The voice as the registry and the note router know it (the lone voice too); absent: `voiceId`. */
  registryId?: string | null;
  parameterManager: Pick<RawParameterManager, 'subscribe' | 'unsubscribe' | 'getDimensionValue' | 'setDimensionValue'>;
  /** The voice's audio engine now (rebuilt with a new track); null before the first. */
  engine: () => RawAudioEngine | null;
  /** The voice's scene runtime, which mounts the visual racks. */
  scenes: () => Pick<SceneRuntime, 'setScenes' | 'setParam'> | null;
  /** The voice's World dimensions (known once its World is loaded). */
  dimensions: () => Pick<RawDimensionProvider, 'getAvailableDimensions' | 'setEnabledDimensionCount'> | null;
  /** The deck's switches as the toggles read them; `act` runs a play capability for this voice. */
  transport: { getState(): TransportState; isPlaying(): boolean; loopActive(): boolean };
  act: (name: string, args?: Record<string, unknown>, mode?: 'preview' | 'commit') => void;
  /** Have `act` ready to run at once (an arm is set: a take's writes must land in order, each on the last). */
  readyAct?: () => void;
  /** Called when the voice's transport changes or its engine is rebuilt (the rack catches the new engine up). */
  onEngineChange: (listener: () => void) => () => void;
  /** The voice's LFO bank: the rack's LFOs load into it. */
  lfoBank?: Pick<LfoBank, 'load' | 'setDimensions'> | null;
}

export function createVoiceRack(host: VoiceRackHost) {
  const { parameterManager } = host;
  const resolveAudioEngine = host.engine;
  const sceneRuntimeProvider = host.scenes;
  // Chain builds still running on an engine, so `settled` can wait for them.
  const building = new Set<Promise<boolean>>();
  const wantedChains = new Map<string, EngineModuleSlot[]>();
  // Monitor controls as set on each running slot, per dimension: slotId → its module and values. Never
  // the rack's: laid over a chain the rack hands again, so a rebuild keeps what is being listened to.
  const monitors = new Map<string, Map<string, { moduleId: string; values: Record<string, number | string>; rests: Record<string, number | string> }>>();
  let chainsEngine: RawAudioEngine | null = null;
  const runChain = (engine: RawAudioEngine, dimensionId: string, slots: EngineModuleSlot[]): Promise<boolean> => {
    const run = (engine.setModuleChain?.(dimensionId, slots) ?? Promise.resolve(false)).catch((error: unknown) => {
      console.warn('[modules] could not run the chain', error);
      return false;
    });
    building.add(run);
    void run.finally(() => building.delete(run));
    return run;
  };
  let routing: string[][] | null = null;
  // The Moon and the Star (rack v2): kept like the chains, for every engine the voice builds. Null
  // until the Studio hands them, so a voice that never has them builds no main bus.
  let bus: { moon: boolean; routing: Record<'moon' | 'star', string[][]>; mixer: Partial<MixerValues> } | null = null;
  // The Main mix as it runs: the stored values (`bus.mixer`), with what the Star's axes drive
  // over them, like a chain slot's params.
  let runningMixer: MixerValues = mixerValues(null);
  let mixerSnapshot: Readonly<MixerValues> | null = null;
  // The Moon's dimensions that are on, I · II · III (each takes a send from every World dimension).
  let moonSnapshot: readonly DimensionId[] | null = null;
  const runBus = (engine: RawAudioEngine) => {
    if (!bus) return;
    engine.setMoon?.(bus.moon);
    engine.setMixer?.(runningMixer);
    for (const body of ['moon', 'star'] as const) {
      void engine.setBusRouting?.(body, bus.routing[body])?.catch((error: unknown) => {
        console.warn('[modules] could not route the bus', error);
      });
    }
  };
  const runRouting = (engine: RawAudioEngine) => {
    void engine.setDimensionRouting?.(routing)?.catch((error: unknown) => {
      console.warn('[modules] could not route the dimensions', error);
    });
  };
  // Each dimension's clip set, kept like the chains for every engine the voice builds: the engine
  // plays its playing clip.
  const wantedClips = new Map<string, NoteClipSet>();
  // What the rack handed (the Orbiter every peer of a room loads): what a player's edits are told
  // apart from, so a late joiner is handed only those.
  const rackSlots = new Map<string, Map<string, SlotContent>>();
  const rackClips = new Map<string, NoteClipSet>();
  // Disposed with its voice: nothing of it reaches an engine again.
  let released = false;
  const catchUpChains = async () => {
    const engine = resolveAudioEngine();
    if (released || !engine?.setModuleChain || engine === chainsEngine) return;
    chainsEngine = engine;
    if (routing) runRouting(engine);
    runBus(engine);
    wantedClips.forEach((set, dimensionId) => engine.setDimensionClip?.(dimensionId, playingClip(set), set.launched));
    await Promise.all([...wantedChains].map(([dimensionId, slots]) => runChain(engine, dimensionId, slots)));
  };
  // The axes and the toggles drive their mappings here, in the voice, from the parameter manager:
  // not from the UI. Both follow the same controls the same way; only what a value does differs.
  const followChains = {
    subscribe: (controller: FollowerController, name: string, priority: number, dimensionId: string) =>
      parameterManager.subscribe(controller, name, priority, dimensionId),
    unsubscribe: (controller: FollowerController, name: string) => parameterManager.unsubscribe(controller, name),
    get: (name: string, dimensionId: string) => parameterManager.getDimensionValue(name, dimensionId) ?? null,
    slot: (dimensionId: string, slotId: string) => wantedChains.get(dimensionId)?.find((slot) => slot.slotId === slotId),
  };
  // Each dimension's visual rack, as the rack holds it, with what the axes drive over it. Handed to the
  // voice's scene runtime, which mounts what its cost allows; kept here so a driven knob and the next
  // rack change agree.
  const wantedScenes = new Map<string, SceneSlot[]>();
  const sceneOf = (dimensionId: string, slotId: string) => wantedScenes.get(dimensionId)?.find((scene) => scene.slotId === slotId);
  // The visual slots as the rack last handed them: what a knob goes back to once no axis drives it.
  const rackScenes = new Map<string, readonly SceneSlot[]>();
  // Where a linked visual module reads its instrument: one source per dimension, read every frame.
  const sceneSources = new Map<string, SceneSource>();
  const sceneSourceOf = (dimensionId: string): SceneSource => {
    const held = sceneSources.get(dimensionId);
    if (held) return held;
    const source: SceneSource = {
      device: (slotId) => {
        const slots = wantedChains.get(dimensionId);
        if (slots) for (let i = 0; i < slots.length; i += 1) if (slots[i].slotId === slotId) return slots[i];
        return undefined;
      },
      grainTap: (slotId) => followEngine((engine) => engine.createModuleGrainTap?.(dimensionId, slotId)),
    };
    sceneSources.set(dimensionId, source);
    return source;
  };
  let scenesSnapshot: Record<string, readonly SceneSlot[]> | null = null;
  // The same copy while a Scene's values are unchanged, so an axis moving one Scene re-renders its card only.
  const sceneCopies = new WeakMap<SceneSlot, { params: SceneSlot['params']; copy: SceneSlot }>();
  const sceneCopyOf = (scene: SceneSlot): SceneSlot => {
    const cached = sceneCopies.get(scene);
    if (cached && cached.params === scene.params) return cached.copy;
    const copy = { ...scene, params: { ...scene.params } };
    sceneCopies.set(scene, { params: scene.params, copy });
    return copy;
  };
  const writeScene = (dimensionId: string, slotId: string, key: string, value: number) => {
    const scene = sceneOf(dimensionId, slotId);
    if (!scene) return;
    scene.params = { ...scene.params, [key]: value };
    scenesSnapshot = null;
    sceneRuntimeProvider?.()?.setParam(dimensionId, slotId, key, value);
    chainsChangedThisFrame();
  };
  // What a mapping names, as the voice runs it: each kind brings its range, its reading, its write and
  // its let-go (drivenKinds.ts); the drivers know none of them.
  const driven = createDrivenTargets(createDrivenKinds({
    slots: {
      slot: followChains.slot,
      read: (dimensionId, slotId, key) => readSlot(dimensionId, slotId, key),
      // The axes move many times a frame: the UI hears of their writes once a frame.
      write: (dimensionId, slotId, key, value, via) => {
        if (via === 'axis') writeParam(dimensionId, slotId, key, value as number | string, false);
        else if (key === MODULE_BYPASS) modules.setBypass(dimensionId, slotId, Number(value));
        else writeParam(dimensionId, slotId, key, value as number | string, true);
      },
    },
    scene: (dimensionId, slotId) => sceneOf(dimensionId, slotId),
    scenes: (dimensionId) => wantedScenes.get(dimensionId) ?? [],
    storedScene: (dimensionId, slotId) => rackScenes.get(dimensionId)?.find((s) => s.slotId === slotId)?.params ?? {},
    writeScene: (dimensionId, slotId, key, value) => writeScene(dimensionId, slotId, key, value),
    forgetScene: (dimensionId, slotId, key) => {
      const scene = sceneOf(dimensionId, slotId);
      if (!scene) return;
      const { [key]: _gone, ...rest } = scene.params;
      scene.params = rest;
      scenesSnapshot = null;
      sceneRuntimeProvider?.()?.setScenes(dimensionId, wantedScenes.get(dimensionId) ?? [], sceneSourceOf(dimensionId), bodyOfDimension(dimensionId));
    },
    mixer: () => runningMixer,
    storedMixer: () => mixerValues(bus?.mixer),
    writeMixer: (values, now) => writeMixer(values, now),
    starDimensions: () => BUS_DIMENSION_IDS.filter(isStarDimension),
    isStar: (dimensionId) => isStarDimension(dimensionId),
    writeBodyAxis: (body, dimensionId, axis, value) => writeBodyAxis(body, dimensionId, axis, value),
    // The deck's switches, read as they run and written through the play capabilities (validated,
    // prechecked, ganged like a hand on the button): one path, whoever flips them.
    transport: {
      read: (key) => {
        switch (key) {
          case 'play': return host.transport.isPlaying();
          case 'stop': return host.transport.getState() === 'stopped';
          case 'loop': return host.transport.loopActive();
          case 'rec': return recorder.state().on;
        }
      },
      // `solo`: the toggle that flips a button is ganged already, so each selected voice's own rack
      // drives its own transport; replaying the effect too would cross the voices' mappings.
      write: (key, on) => {
        switch (key) {
          // Off pauses; in a room it is the routed stop, as a press of the play button (playPressStops).
          case 'play': host.act(on ? 'transport.play' : playPressStops(host.transport.getState()) ? 'transport.stop' : 'transport.pause', { solo: true }); break;
          // Stop is an act, not a state: on stops, and handing it back (off) does nothing.
          case 'stop': if (on) host.act('transport.stop', { solo: true }); break;
          case 'loop': host.act('loop.setActive', { on, solo: true }); break;
          case 'rec': host.act('rec.set', { on }); break;
        }
      },
    },
  }));
  const axisDriver = createAxisDriver({ ...followChains, target: driven.of });
  const toggleDriver = createToggleDriver({ ...followChains, target: driven.of });
  // What each dimension's axes and toggles hold, as last set (the drawer hands them over).
  const voiceAxes = new Map<string, VoiceAxes>();
  let axesSnapshot: Record<string, VoiceAxes> | null = null;
  // Whoever shows the chains (the drawer) reads them here, the one copy: a snapshot that stays the
  // same object until something changes.
  const chainListeners = new Set<() => void>();
  // Copies, so a reader cannot change what runs; the same copy while its slot is unchanged, so a
  // reader re-renders only the module whose values moved. (A value write replaces `params`.)
  const copies = new WeakMap<EngineModuleSlot, {
    params: EngineModuleSlot['params']; bypass: number | undefined; pattern: SlotPattern | undefined; assets: EngineModuleSlot['assets']; copy: EngineModuleSlot;
  }>();
  const copyOf = (slot: EngineModuleSlot): EngineModuleSlot => {
    const cached = copies.get(slot);
    if (cached && cached.params === slot.params && cached.bypass === slot.bypass && cached.pattern === slot.pattern && cached.assets === slot.assets) return cached.copy;
    const copy = { ...slot, params: { ...slot.params } };
    copies.set(slot, { params: slot.params, bypass: slot.bypass, pattern: slot.pattern, assets: slot.assets, copy });
    return copy;
  };
  let chainSnapshot: Record<string, EngineModuleSlot[]> | null = null;
  let chainFrame = 0;
  const chainsChanged = () => {
    chainSnapshot = null;
    for (const listener of chainListeners) listener();
  };
  const chainsChangedThisFrame = () => {
    if (chainFrame) return;
    const schedule = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (run: () => void) => setTimeout(run, 16);
    chainFrame = schedule(() => {
      chainFrame = 0;
      chainsChanged();
    }) as number;
  };
  /** Tell listeners now, taking in a change already waiting for the next frame. */
  const chainsChangedNow = () => {
    if (chainFrame) {
      const unschedule = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : (id: number) => clearTimeout(id);
      unschedule(chainFrame);
      chainFrame = 0;
    }
    chainsChanged();
  };
  /** A slot's value as it runs: a parameter's, or its bypass for `MODULE_BYPASS`. */
  const readSlot = (dimensionId: string, slotId: string, key: string) => {
    const slot = wantedChains.get(dimensionId)?.find((s) => s.slotId === slotId);
    return key === MODULE_BYPASS ? slot?.bypass ?? 0 : slot?.params?.[key];
  };
  const writeParam = (dimensionId: string, slotId: string, key: string, value: number | string, now: boolean) => {
    if (PERF_BUILD) perfCount('modules.setParam');
    // Replaced in place on purpose: these slot objects are the ones a build in flight holds, so
    // a unit still registering starts from the latest value rather than the one it was asked for.
    // A structural one lands too, while playing: the unit fades it in through its bypass.
    const slot = wantedChains.get(dimensionId)?.find((s) => s.slotId === slotId);
    if (slot) slot.params = { ...slot.params, [key]: value };
    void catchUpChains();
    resolveAudioEngine()?.setModuleParam?.(dimensionId, slotId, key, value);
    if (now) chainsChanged();
    else chainsChangedThisFrame();
  };
  /** Mixer values as they run now (driven, or stored ones given back), into the engine. */
  const writeMixer = (values: Partial<MixerValues>, now: boolean) => {
    runningMixer = { ...runningMixer, ...values };
    mixerSnapshot = null;
    const engine = resolveAudioEngine();
    if (bus && engine && engine === chainsEngine) engine.setMixer?.(values);
    else void catchUpChains();
    if (now) chainsChanged();
    else chainsChangedThisFrame();
  };
  /**
   * A Star axis turning a World or Moon axis: a write into the parameter manager like any other
   * source's, so the last write wins by its arbitration (a hand, MIDI or the LFO within the same
   * instant, at a higher priority, keeps it). A World dimension the voice doesn't have is skipped.
   */
  const writeBodyAxis = (body: 'world' | 'moon', at: DimensionId, axis: string, value: number) => {
    const index = DIMENSION_IDS.indexOf(at);
    const dimensionId = body === 'moon'
      ? busDimensionId('moon', at)
      : host.dimensions()?.getAvailableDimensions()[index]?.id;
    if (!dimensionId) return;
    parameterManager.setDimensionValue(axis, dimensionId, rackToDegrees(value), STAR_AXIS_SOURCE, STAR_AXIS_PRIORITY, { updateIntent: 'live' });
  };
  const isStarDimension = (dimensionId: string) => parseBusDimensionId(dimensionId)?.body === 'star';
  /** The mixer parameters a Star axis drives now. */
  const drivenMixerKeys = () => new Set(Object.keys(runningMixer).filter((key) =>
    BUS_DIMENSION_IDS.some((id) => isStarDimension(id)
      && (axisDriver.drives(id, STAR_MIXER, key) || toggleDriver.held(id, STAR_MIXER, key) !== undefined))));
  /** A probe re-made on each read when the voice's engine was replaced while the panel is open. */
  const followEngine = <T,>(open: (engine: RawAudioEngine) => EngineTap<T> | null | undefined): EngineTap<T> => {
    let engine: RawAudioEngine | null = null;
    let tap: EngineTap<T> | null = null;
    return {
      read(into) {
        const current = resolveAudioEngine() ?? null;
        if (current !== engine) {
          tap?.dispose();
          engine = current;
          tap = current ? open(current) ?? null : null;
        }
        return tap?.read(into) ?? null;
      },
      dispose() {
        tap?.dispose();
        tap = null;
        engine = null;
      },
    };
  };
  // The automation: drawn or recorded axis and toggle moves, played each frame while the transport
  // runs (session play state, never the rack's). The frame loop runs only while there is any.
  // One reading of the clock, and of which dimensions play the track, per frame: every lane and the
  // take read them, and building a reading is not free.
  let frameTime: ReturnType<NonNullable<RawAudioEngine['getMusicalTime']>> | null | undefined;
  const frameTracks = new Map<string, boolean>();
  const timeNow = () => (frameTime !== undefined ? frameTime : (frameTime = resolveAudioEngine()?.getMusicalTime?.() ?? null));
  /** Does this dimension play the track (no notes instrument at its head)? Its lanes then follow the track. */
  const trackTimed = (dimensionId: string) => {
    let track = frameTracks.get(dimensionId);
    if (track === undefined) frameTracks.set(dimensionId, track = !resolveAudioEngine()?.noteTarget?.(dimensionId));
    return track;
  };
  /** The parameter an address drives. */
  const paramOf = (address: AutomationAddress) => {
    const [kind, a, b] = address.split(':');
    return kind === 'axis' ? a : toggleParam(b as AxisKey, Number(a));
  };
  // While Rec is armed: the controls of its dimension a hand moved (not a modulation, nor a lane).
  const handMoved = new Set<string>();
  const notByHand = (source: unknown) => source === AUTOMATION_SOURCE || source === STAR_AXIS_SOURCE || isGeneratorSource(source);
  const handWatch = {
    onParameterChanged: (name: string, _value: number, dimensionId: string | null, metadata?: { reason?: string; sourceController?: unknown }) => {
      const armed = automation.armed();
      if (!armed || dimensionId !== armed.dimensionId || metadata?.reason === 'subscribe' || notByHand(metadata?.sourceController)) return;
      const address = AUTOMATION_ADDRESSES.find((a) => paramOf(a) === name);
      if (address) handMoved.add(`${dimensionId}|${address}`);
    },
  };
  let watching: string[] = [];
  /** Listen for hands on the armed dimension's controls (the ones it has), or stop. */
  const watchHands = (dimensionId: string | null) => {
    watching.forEach((name) => parameterManager.unsubscribe(handWatch as never, name));
    watching = [];
    handMoved.clear();
    if (!dimensionId) return;
    for (const address of AUTOMATION_ADDRESSES) {
      const name = paramOf(address);
      if (parameterManager.getDimensionValue(name, dimensionId) == null) continue;
      parameterManager.subscribe(handWatch as never, name, Infinity, dimensionId);
      watching.push(name);
    }
  };
  const automation = createAutomationPlayer({
    beat: (dimensionId, heard) => {
      const time = timeNow();
      if (!time) return null;
      // Over a track: its own beat, the playhead the editor draws (it carries its lead already).
      const track = trackTimed(dimensionId) ? time.source : null;
      if (track) return { beats: track.beats, running: time.running, at: track.beats };
      const beats = heard && time.running ? heardBeats(time.beats, time) : time.beats;
      // Over notes: where the playing clip is, from its launch, as the editor's playhead reads it.
      const set = setOf(dimensionId);
      const clip = playingClip(set);
      return { beats, running: time.running, at: clip ? clipPositionAt(clip, set.launched, Math.max(0, beats)).beat : undefined };
    },
    loopOf: (dimensionId) => {
      const track = trackTimed(dimensionId) ? timeNow()?.source : null;
      // The playing clip's loop: the envelopes follow it from a launch on.
      if (!track) return playedClip(dimensionId) ?? DEFAULT_CLIP_LOOP;
      // The track's loop while one is on, else the whole track from the grid marker.
      if (track.loop && track.loop.end > track.loop.start) return { loopStart: track.loop.start, loopLength: track.loop.end - track.loop.start };
      return track.lengthBeats > 0 ? { loopStart: 0, loopLength: track.lengthBeats } : DEFAULT_CLIP_LOOP;
    },
    write: (dimensionId, address, value) => {
      const [kind, a, b] = address.split(':');
      if (kind === 'axis') parameterManager.setDimensionValue(a, dimensionId, rackToDegrees(value), AUTOMATION_SOURCE, AUTOMATION_PRIORITY, { updateIntent: 'live' });
      else parameterManager.setDimensionValue(toggleParam(b as AxisKey, Number(a)), dimensionId, value, AUTOMATION_SOURCE, AUTOMATION_PRIORITY, { updateIntent: 'live' });
    },
    read: (dimensionId, address) => {
      const raw = parameterManager.getDimensionValue(paramOf(address), dimensionId);
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
      return address.startsWith('axis:') ? degreesToRack(raw) : raw >= 0.5 ? 1 : 0;
    },
    moved: (dimensionId, address) => handMoved.delete(`${dimensionId}|${address}`),
    changed: () => chainsChanged(),
  });
  let automationFrame = 0;
  const runAutomation = () => {
    if (automationFrame || !automation.active() || typeof requestAnimationFrame !== 'function') return;
    const frame = () => {
      automationFrame = 0;
      if (!automation.active()) return;
      frameTime = undefined;
      frameTracks.clear();
      automation.tick();
      automationFrame = requestAnimationFrame(frame);
    };
    automationFrame = requestAnimationFrame(frame);
  };

  const writeLane = (dimensionId: string, address: AutomationAddress, lane: AutomationLane | null) => {
    automation.setLane(dimensionId, address, lane);
    runAutomation();
    chainsChanged();
  };
  /** The armed dimension's lanes as they were when the take began: each put back if the room refuses it. */
  let takeFrom = new Map<AutomationAddress, AutomationLane>();
  /**
   * The take ends: each lane it wrote goes out whole now in a room, and one refused (the deck lost) is
   * put back as it was.
   */
  const takeListeners = new Set<Parameters<EngineModules['subscribeTakes']>[0]>();
  const endTake = () => {
    const armed = automation.armed();
    if (!armed) return;
    const before = takeFrom;
    takeFrom = new Map();
    const changed: Record<string, AutomationLane | null> = {};
    for (const address of automation.taken()) {
      // Small enough to travel and to keep, the same here as on every peer.
      const taken = automation.lanes(armed.dimensionId).get(address);
      const lane = taken ? compactLane(taken) : null;
      if (taken) automation.setLane(armed.dimensionId, address, lane);
      const was = before.get(address) ?? null;
      if (sameContent(was, lane)) continue;
      if (slotRoomLink()?.editLane(host.voiceId, armed.dimensionId, address, lane, false) === false) {
        automation.setLane(armed.dimensionId, address, was);
      } else {
        changed[address] = was;
      }
    }
    if (Object.keys(changed).length) takeListeners.forEach((listener) => listener({ dimensionId: armed.dimensionId, before: changed }));
  };

  /** The automation take follows REC: it runs on the armed envelopes' dimension while REC is on. */
  const takeOn = (dimensionId: string | null) => {
    if ((automation.armed()?.dimensionId ?? null) === dimensionId) return;
    endTake();
    automation.arm(dimensionId ? { dimensionId } : null);
    watchHands(dimensionId);
    takeFrom = new Map(dimensionId ? automation.lanes(dimensionId) : []);
    runAutomation();
    chainsChanged();
  };
  const recorder = createRecorder({
    voiceId: host.registryId !== undefined ? host.registryId : host.voiceId,
    act: (name, args, mode) => host.act(name, args, mode),
    canEdit: () => slotRoomLink()?.canEdit(host.voiceId) !== false,
    time: () => resolveAudioEngine()?.getMusicalTime?.() ?? null,
    audioNow: () => resolveAudioEngine()?.noteBeat?.().nowSec ?? null,
    clips: (dimensionId) => setOf(dimensionId),
    pattern: (dimensionId, slotId) => wantedChains.get(dimensionId)?.find((slot) => slot.slotId === slotId)?.pattern,
    drumHit: (dimensionId, slotId, pattern, pitch, strike, heard) => {
      const values = slotValues(dimensionId, slotId);
      if (!values) return null;
      const voice = drumVoiceOf(values, pitch);
      if (voice < 0) return null;
      const sounding = resolveAudioEngine()?.drumsReading?.(dimensionId)?.beat;
      return withHeardHit(pattern as DrumPattern | undefined, values, sounding, heard, voice, strike, 0);
    },
    stepNote: (dimensionId, slotId, pitch, strike, heard) => {
      const values = slotValues(dimensionId, slotId);
      if (!values) return null;
      const engine = resolveAudioEngine();
      const s = nearestStep(values, heard, engine?.getMusicalTime?.()?.bar, engine?.clockReading?.(dimensionId, slotId));
      return { s, values: noteIntoStep(values, stepContext(dimensionId, slotId), s, pitch, strike) };
    },
    stepLength: (dimensionId, slotId, s, beats) => {
      const values = slotValues(dimensionId, slotId);
      const engine = resolveAudioEngine();
      return values
        ? lengthOfStep(values, stepContext(dimensionId, slotId), s, beats, engine?.getMusicalTime?.()?.bar, engine?.clockReading?.(dimensionId, slotId))
        : null;
    },
    stepRows: (dimensionId, slotId) => {
      const values = slotValues(dimensionId, slotId);
      if (!values) return null;
      return Object.fromEntries(STEP_ROWS.flatMap((field) => Array.from({ length: STEP_COUNT }, (_, i) => {
        const key = patternKey(field, i);
        return [key, Number(values[key] ?? defaultStep(field, i))];
      })));
    },
    editValues: (dimensionId, slotId, values) => { modules.editSlot(dimensionId, slotId, { values }, { held: true }); },
    shownPlace: (dimensionId) => editPlace(dimensionId, setOf(dimensionId)),
    launch: (dimensionId, set) => modules.editClips(dimensionId, set),
    envelopes: takeOn,
  });
  /** A slot's values as it plays them: the module's defaults, then what the slot holds. */
  function slotValues(dimensionId: string, slotId: string): Record<string, number | string> | null {
    const slot = wantedChains.get(dimensionId)?.find((s) => s.slotId === slotId);
    const definition = slot ? MODULE_CATALOG.get(slot.moduleId) : undefined;
    if (!slot || !definition) return null;
    return { ...Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, param.default])), ...slot.params };
  }
  /** What a Step Sequencer reads its steps with, beyond its values: as its screen does. */
  const stepContext = (dimensionId: string, slotId: string) => ({
    tonality: resolveAudioEngine()?.tonality?.(),
    room: notesRoomSeed(),
    slot: Math.max(0, (wantedChains.get(dimensionId) ?? []).findIndex((s) => s.slotId === slotId)),
  });
  recorder.subscribe(() => {
    if (recorder.state().arms.length || recorder.state().on) host.readyAct?.();
  });

  // A launch the engine made in force: the clip and the beat it plays from. The launcher's write of it
  // that follows is then no news for the engine (handed anew, its notes would start over).
  const inForce = new Map<string, { clip: NoteClip | null; at: number }>();
  /** A dimension's clip set: the engine hears its playing clip when that (or its launch) changed. */
  const writeClips = (dimensionId: string, set: NoteClipSet) => {
    const was = wantedClips.get(dimensionId);
    if (was === set) return;
    wantedClips.set(dimensionId, set);
    void catchUpChains();
    const clip = playingClip(set);
    const made = inForce.get(dimensionId);
    inForce.delete(dimensionId);
    const engineHasIt = !!made && sameContent(made.clip, clip) && (clip === null || set.launched?.at === made.at);
    // The same clip again is no new clip: handed anew, its notes would start over.
    if (!engineHasIt && (!was || !sameContent(playingClip(was), clip) || !sameContent(was.launched ?? null, set.launched ?? null))) {
      resolveAudioEngine()?.setDimensionClip?.(dimensionId, clip, set.launched);
    }
    chainsChanged();
  };
  // A dimension handed no set reads the default one: the same object every time.
  const noClips = defaultClipSet();
  const setOf = (dimensionId: string): NoteClipSet => wantedClips.get(dimensionId) ?? noClips;
  /** The playing clip of a dimension, or null (stopped). */
  const playedClip = (dimensionId: string) => playingClip(setOf(dimensionId));
  // The place picked to edit in each dimension (a double click on its pad), for the session.
  const openPlaces = new Map<string, number>();
  /** The place picked to edit, while it holds a clip. */
  const openOf = (dimensionId: string, set: NoteClipSet): number | null => {
    const place = openPlaces.get(dimensionId);
    return place !== undefined && clipAt(set, place) ? place : null;
  };
  /** Where an edit of "the clip" goes: the place picked to edit, else the set's edit place (`editPlaceOf`). */
  const editPlace = (dimensionId: string, set: NoteClipSet): number => openOf(dimensionId, set) ?? editPlaceOf(set);
  /** The clip an edit names: the one at `place`, else at the dimension's edit place. */
  const editedAt = (dimensionId: string, set: NoteClipSet, place?: number) => clipAt(set, place ?? editPlace(dimensionId, set));

  /**
   * The bypass a slot plays with: a module its manifest keeps off this body (a Limiter on a Moon, from a
   * stored rack) stays bypassed whatever a mapping, a toggle or a peer writes. One owner: the voice.
   */
  const bypassOn = (dimensionId: string, slotId: string, bypass: number): number => {
    const moduleId = wantedChains.get(dimensionId)?.find((s) => s.slotId === slotId)?.moduleId;
    return moduleId && !offeredOn(MODULE_CATALOG.get(moduleId)?.manifest, bodyOfDimension(dimensionId)) ? 1 : bypass;
  };

  /** Several of a slot's fields together, as one write: the engine hears each, the UI once. */
  const writeSlot = (dimensionId: string, slotId: string, edit: SlotEdit) => {
    if (PERF_BUILD) perfCount('modules.writeSlot');
    // In place, like a value, so a unit still building starts from it.
    const slot = wantedChains.get(dimensionId)?.find((s) => s.slotId === slotId);
    if (!slot) return;
    const calls: Array<(engine: RawAudioEngine) => void> = [];
    const pattern = 'pattern' in edit ? edit.pattern ?? null
      : edit.beats ? applyBeats(drumBeatsOf(slot.pattern), edit.beats) : undefined;
    if (pattern !== undefined && !sameContent(slot.pattern ?? null, pattern)) {
      if (pattern) slot.pattern = pattern;
      else delete slot.pattern;
      calls.push((engine) => engine.setModulePattern?.(dimensionId, slotId, pattern));
    }
    if (edit.values && Object.keys(edit.values).length) {
      slot.params = { ...slot.params, ...edit.values };
      for (const [key, value] of Object.entries(edit.values)) calls.push((engine) => engine.setModuleParam?.(dimensionId, slotId, key, value));
    }
    for (const [key, ref] of Object.entries(edit.assets ?? {})) {
      if (slot.assets?.[key] === ref) continue;
      slot.assets = { ...(slot.assets ?? {}), [key]: ref };
      calls.push((engine) => engine.setModuleAsset?.(dimensionId, slotId, key, ref));
    }
    const bypass = edit.bypass === undefined ? undefined : bypassOn(dimensionId, slotId, edit.bypass);
    if (bypass !== undefined && (slot.bypass ?? 0) !== bypass) {
      slot.bypass = bypass;
      calls.push((engine) => engine.setModuleBypass?.(dimensionId, slotId, bypass));
    }
    if (!calls.length) return;
    void catchUpChains();
    const engine = resolveAudioEngine();
    if (engine) calls.forEach((call) => call(engine));
    chainsChanged();
  };
  /**
   * A value that is never a player's edit: one the axes move on every peer by themselves, or a monitor
   * control (an audition, a solo) that is this voice's alone.
   */
  const isDriven = (dimensionId: string, slotId: string, key: string) =>
    axisDriver.drives(dimensionId, slotId, key) || toggleDriver.held(dimensionId, slotId, key) !== undefined
    || monitors.get(dimensionId)?.get(slotId)?.values[key] !== undefined;
  /** What the voice holds that the rack didn't, by dimension; null before the rack handed any. */
  const sessionEdits = (): VoiceEdits | null => {
    if (!rackSlots.size) return null;
    const out: VoiceEdits = {};
    for (const [dimensionId, chain] of wantedChains) {
      const rack = rackSlots.get(dimensionId);
      if (!rack) continue;
      const dimension: DimensionEdits = { slots: {} };
      for (const slot of chain) {
        const handed = rack.get(slot.slotId);
        if (handed?.moduleId !== slot.moduleId) continue;
        const edit = slotEdits(handed, slot, (key) => isDriven(dimensionId, slot.slotId, key));
        if (edit) dimension.slots[slot.slotId] = edit;
      }
      // The clips by place, against the rack's at the same place (null: a place emptied), and the launch
      // when it isn't the rack's.
      const set = setOf(dimensionId);
      const rackSet = rackClips.get(dimensionId) ?? noClips;
      const clips: Record<number, NoteClip | null> = {};
      for (let n = 0; n < CLIP_PLACES; n += 1) {
        const clip = clipAt(set, n);
        if (!sameContent(clipAt(rackSet, n), clip)) clips[n] = clip;
      }
      if (Object.keys(clips).length) dimension.clips = clips;
      const launch = launchStateOf(set);
      if (!sameContent(launchStateOf(rackSet), launch)) dimension.launch = launch;
      const lanes = automation.lanes(dimensionId);
      if (lanes.size) dimension.automation = Object.fromEntries(lanes);
      out[dimensionId] = dimension;
    }
    return out;
  };
  /** Make a dimension the rack's with `edits` over it: only what differs from what runs is written. */
  const restoreEdits = (dimensionId: string, edits: DimensionEdits, manifest: (moduleId: string) => ModuleManifest | null, held: (slotId: string, key: string) => boolean, joining = true) => {
    const rack = rackSlots.get(dimensionId);
    for (const slot of wantedChains.get(dimensionId) ?? []) {
      const handed = rack?.get(slot.slotId);
      if (handed?.moduleId !== slot.moduleId) continue;
      const edit = edits.slots[slot.slotId];
      const module = manifest(slot.moduleId);
      const keys = [...new Set([...Object.keys(slot.params ?? {}), ...Object.keys(edit?.values ?? {})])]
        .filter((key) => !isDriven(dimensionId, slot.slotId, key) && !held(slot.slotId, key));
      const target = slotTarget(handed, edit, module, keys);
      const change: SlotEdit = {};
      const values = Object.fromEntries(Object.entries(target.params).filter(([key, value]) => slot.params?.[key] !== value));
      if (Object.keys(values).length) change.values = values;
      // Beats still coming in parts: the ones held stay until they do.
      if (!edit?.partial && !sameContent(slot.pattern ?? null, target.pattern ?? null)) change.pattern = target.pattern ?? null;
      const assets: Record<string, string> = {};
      for (const key of new Set([...Object.keys(slot.assets ?? {}), ...Object.keys(target.assets ?? {})])) {
        const ref = target.assets?.[key] ?? module?.assets?.find((asset) => asset.key === key)?.default;
        if (ref && ref !== slot.assets?.[key]) assets[key] = ref;
      }
      if (Object.keys(assets).length) change.assets = assets;
      if (!isDriven(dimensionId, slot.slotId, MODULE_BYPASS) && (slot.bypass ?? 0) !== target.bypass) change.bypass = target.bypass;
      if (Object.keys(change).length) writeSlot(dimensionId, slot.slotId, change);
    }
    // The clips: the rack's with the edits over them (a place still coming as a clip message keeps what
    // runs until it does), then the launch. Written once, and only when it differs: the same clip again
    // is no new clip (handed anew, its notes would start over).
    const runningSet = setOf(dimensionId);
    const rackSet = rackClips.get(dimensionId) ?? noClips;
    let target = runningSet;
    for (let n = 0; n < CLIP_PLACES; n += 1) {
      const given = edits.clips && n in edits.clips;
      if (!given && edits.clipsPartial) continue;
      const clip = given ? edits.clips![n] : clipAt(rackSet, n);
      if (!sameContent(clipAt(target, n), clip)) target = withClipAt(target, n, clip);
    }
    const launch = restoredLaunch(runningSet, edits.launch ?? launchStateOf(rackSet), joining);
    if (!sameContent(launchStateOf(target), launch)) target = withLaunchState(target, launch);
    if (target !== runningSet) writeClips(dimensionId, target);
    // The lanes are the edits' exactly; the one this player is recording into stays its own until the take ends.
    const lanes = edits.automation ?? {};
    const running = automation.lanes(dimensionId);
    for (const address of new Set([...running.keys(), ...Object.keys(lanes)]) as Set<AutomationAddress>) {
      if (automation.inTake(dimensionId, address)) continue;
      // Lanes still coming as their own messages: the ones held stay until they do.
      if (edits.automationPartial && !(address in lanes)) continue;
      const lane = lanes[address] ?? null;
      if (!sameContent(running.get(address) ?? null, lane)) writeLane(dimensionId, address, lane);
    }
  };

  /** The Moon's and the Star's dimensions on in the Orbiter play runs: read once per Orbiter (or release), until another starts clean. */
  let bodyDimensions: BodyDimensions = NO_BODY_DIMENSIONS;
  const modules: EngineModules = {
    available: () => typeof resolveAudioEngine()?.setModuleChain === 'function',
    getChains: () => (chainSnapshot ??= Object.fromEntries([...wantedChains].map(([dimensionId, slots]) => [
      dimensionId, slots.map(copyOf),
    ]))),
    subscribe: (listener) => {
      chainListeners.add(listener);
      return () => chainListeners.delete(listener);
    },
    bodyDimensions: () => bodyDimensions,
    setChain: async (dimensionId, slots) => {
      if (PERF_BUILD) perfCount('modules.setChain');
      // A slot still running the same module keeps its monitors; the rest are forgotten (off again).
      const held = monitors.get(dimensionId);
      if (held) {
        for (const [slotId, entry] of held) if (!slots.some((s) => s.slotId === slotId && s.moduleId === entry.moduleId)) held.delete(slotId);
        if (held.size === 0) monitors.delete(dimensionId);
      }
      wantedChains.set(dimensionId, slots.map((slot) => ({ ...slot, params: { ...slot.params, ...held?.get(slot.slotId)?.values } })));
      // Without the bypass: a slot's power is the voice's, never the rack's, so it is always an edit.
      rackSlots.set(dimensionId, new Map(slots.map(({ bypass: _power, ...slot }) => [slot.slotId, slot])));
      axisDriver.chainChanged(dimensionId);
      toggleDriver.chainChanged(dimensionId);
      chainsChanged();
      const engine = resolveAudioEngine();
      if (!engine?.setModuleChain) return;
      // An engine not seen yet gets every wanted chain, this one included.
      if (engine !== chainsEngine) return catchUpChains();
      const started = PERF_BUILD ? performance.now() : 0;
      const ran = await runChain(engine, dimensionId, wantedChains.get(dimensionId)!);
      // Build to rewire, for a chain that landed (an overtaken one never ran). A first engine's
      // catch-up is not a swap: it registers the modules' code too, so it is left out.
      if (PERF_BUILD && ran) perfSample('modules.setChain.ms', performance.now() - started);
    },
    setScenes: (dimensionId, scenes) => {
      const before = wantedScenes.get(dimensionId) ?? [];
      // A knob an axis drives, or a toggle holds, stays where it put it; the rack's value comes back with the mapping's end.
      rackScenes.set(dimensionId, scenes);
      const next = scenes.map((scene) => {
        const was = before.find((s) => s.slotId === scene.slotId && s.moduleId === scene.moduleId);
        const params = { ...scene.params };
        if (was) {
          for (const key of Object.keys(was.params)) {
            if (axisDriver.drives(dimensionId, scene.slotId, key) || toggleDriver.held(dimensionId, scene.slotId, key) !== undefined) params[key] = was.params[key];
          }
        }
        return { ...scene, params };
      });
      if (next.length) wantedScenes.set(dimensionId, next);
      else wantedScenes.delete(dimensionId);
      scenesSnapshot = null;
      // Each draws on its dimension's body: the World's, the Moon's or the Star's.
      sceneRuntimeProvider?.()?.setScenes(dimensionId, next, sceneSourceOf(dimensionId), bodyOfDimension(dimensionId));
      // A visual module that came or went: the axes reach it (or no longer) from now on.
      const shape = (list: readonly SceneSlot[]) => list.map((s) => `${s.slotId}\u0000${s.moduleId}`).join('\u0001');
      if (shape(before) !== shape(next)) {
        axisDriver.chainChanged(dimensionId);
        toggleDriver.retarget(dimensionId);
      }
      chainsChanged();
    },
    getScenes: () => (scenesSnapshot ??= Object.fromEntries([...wantedScenes].map(([dimensionId, scenes]) => [dimensionId, scenes.map(sceneCopyOf)]))),
    setBypass: (dimensionId, slotId, wanted) => {
      if (PERF_BUILD) perfCount('modules.setBypass');
      const bypass = bypassOn(dimensionId, slotId, wanted);
      // In place, like a value, so a unit still building starts bypassed if it should.
      const slot = wantedChains.get(dimensionId)?.find((s) => s.slotId === slotId);
      if (slot) slot.bypass = bypass;
      void catchUpChains();
      resolveAudioEngine()?.setModuleBypass?.(dimensionId, slotId, bypass);
      chainsChanged();
    },
    setParam: (dimensionId, slotId, key, value) => writeParam(dimensionId, slotId, key, value, true),
    setMonitor: (dimensionId, slotId, key, value, rest) => {
      const slot = wantedChains.get(dimensionId)?.find((s) => s.slotId === slotId);
      if (!slot) return;
      const held = monitors.get(dimensionId) ?? new Map();
      const entry = held.get(slotId)?.moduleId === slot.moduleId ? held.get(slotId) : undefined;
      held.set(slotId, { moduleId: slot.moduleId, values: { ...entry?.values, [key]: value }, rests: { ...entry?.rests, [key]: rest } });
      monitors.set(dimensionId, held);
      writeParam(dimensionId, slotId, key, value, true);
    },
    clearMonitors: () => {
      const all = [...monitors];
      monitors.clear();
      for (const [dimensionId, held] of all) {
        for (const [slotId, entry] of held) for (const [key, rest] of Object.entries(entry.rests)) writeParam(dimensionId, slotId, key, rest, true);
      }
    },
    setClips: (dimensionId, set) => {
      const clips = set ?? noClips;
      rackClips.set(dimensionId, clips);
      writeClips(dimensionId, clips);
    },
    commitClips: (dimensionId, set) => writeClips(dimensionId, set),
    // A player's edit of the set (a launch named, a clip made): for the session. In a room, asked first:
    // the places it changes go out by place, then the launch (so the clip it names is there before it).
    editClips: (dimensionId, set) => {
      const room = slotRoomLink();
      if (room) {
        if (!room.canEdit(host.voiceId)) return false;
        const was = setOf(dimensionId);
        // A peer applies each message as it comes: the place playing there goes last, after the launch,
        // so its clip never empties under it on the way (a scene row removed moves it up one place).
        const playingNow = was.playing;
        const order = [...Array(CLIP_PLACES).keys()].filter((n) => n !== playingNow);
        // What went out before a refusal is the room's now: this player keeps it too, not the rest.
        let sent = was;
        const refused = () => {
          if (sent !== was) writeClips(dimensionId, sent);
          return false;
        };
        const place = (n: number) => {
          const clip = clipAt(set, n);
          if (sameContent(clipAt(was, n), clip)) return true;
          if (!room.editClip(host.voiceId, dimensionId, n, clip, false)) return false;
          sent = withClipAt(sent, n, clip);
          return true;
        };
        for (const n of order) if (!place(n)) return refused();
        const launch = launchStateOf(set);
        if (!sameContent(launchStateOf(was), launch)) {
          if (!room.editLaunch(host.voiceId, dimensionId, launch)) return refused();
          sent = withLaunchState(sent, launch);
        }
        if (playingNow !== null && !place(playingNow)) return refused();
      }
      writeClips(dimensionId, set);
      return true;
    },
    launchClip: (dimensionId, clip, atBeat, done) => resolveAudioEngine()?.swapDimensionClip?.(dimensionId, clip, atBeat, (made = true, fromBeat) => {
      if (made) inForce.set(dimensionId, { clip, at: fromBeat ?? atBeat });
      done?.(made, fromBeat);
    }) ?? false,
    cancelClipLaunch: (dimensionId) => resolveAudioEngine()?.cancelDimensionClipSwap?.(dimensionId),
    setParams: (dimensionId, slotId, values) => writeSlot(dimensionId, slotId, { values: { ...values } }),
    editSlot: (dimensionId, slotId, edit, options) => {
      const slot = wantedChains.get(dimensionId)?.find((s) => s.slotId === slotId);
      if (!slot) return false;
      // Asked before it runs: a room refuses it at the write, or has it on its way.
      if (slotRoomLink()?.edit(host.voiceId, dimensionId, slot, edit, options?.held === true) === false) return false;
      writeSlot(dimensionId, slotId, edit);
      return true;
    },
    // Each dimension in the order given (the grid names the one a clip lands in first, the one it
    // leaves last, so a room refusing midway leaves a copy, never a loss); landed anywhere is the edit.
    setClipSets: (sets) => sets
      .map(({ dimensionId, clips, playing }) => modules.editClips(dimensionId, withClips(setOf(dimensionId), clips, playing)))
      .reduce((any, done) => any || done, false),
    editClip: (dimensionId, clip, options) => {
      const set = setOf(dimensionId);
      const place = options?.place ?? editPlace(dimensionId, set);
      const edited = clip && editedClip(set, place, clip, options?.given);
      if (slotRoomLink()?.editClip(host.voiceId, dimensionId, place, edited, options?.held === true) === false) return false;
      writeClips(dimensionId, withClipAt(set, place, edited));
      return true;
    },
    setPattern: (dimensionId, slotId, pattern) => {
      // In place, like a value, so a head still building starts with it.
      const slot = wantedChains.get(dimensionId)?.find((s) => s.slotId === slotId);
      if (!slot || (slot.pattern ?? null) === pattern) return;
      if (pattern) slot.pattern = pattern;
      else delete slot.pattern;
      void catchUpChains();
      resolveAudioEngine()?.setModulePattern?.(dimensionId, slotId, pattern);
      chainsChanged();
    },
    launchParams: (dimensionId, slotId, values, atBeat, done) =>
      resolveAudioEngine()?.launchModuleParams?.(dimensionId, slotId, values, atBeat, done) ?? false,
    setAsset: (dimensionId, slotId, key, ref) => {
      // In place, like a value, so a head still building starts with it.
      const slot = wantedChains.get(dimensionId)?.find((s) => s.slotId === slotId);
      if (!slot || slot.assets?.[key] === ref) return;
      slot.assets = { ...(slot.assets ?? {}), [key]: ref };
      void catchUpChains();
      resolveAudioEngine()?.setModuleAsset?.(dimensionId, slotId, key, ref);
      chainsChanged();
    },
    getClip: (dimensionId) => editedAt(dimensionId, setOf(dimensionId)),
    openClip: (dimensionId, place) => {
      if ((openPlaces.get(dimensionId) ?? null) === place) return;
      if (place === null) openPlaces.delete(dimensionId);
      else openPlaces.set(dimensionId, place);
      chainsChanged();
    },
    getOpenClip: (dimensionId) => openOf(dimensionId, setOf(dimensionId)),
    getClips: (dimensionId) => setOf(dimensionId),
    getAutomation: (dimensionId) => Object.fromEntries(automation.lanes(dimensionId)),
    setAutomationLane: (dimensionId, address, lane, options) => {
      // Asked before it runs, like a clip: a room refuses it at the write, or has it on its way.
      if (slotRoomLink()?.editLane(host.voiceId, dimensionId, address, lane, options?.held === true) === false) return false;
      // Drawn into a lane the take is writing: the take starts from the drawn one.
      if (automation.inTake(dimensionId, address)) {
        if (lane) takeFrom.set(address, lane);
        else takeFrom.delete(address);
      }
      writeLane(dimensionId, address, lane);
      return true;
    },
    rec: () => recorder.state(),
    subscribeRec: (listener) => recorder.subscribe(listener),
    setRec: (on) => recorder.setRec(on),
    armRec: (arm, on) => recorder.armRec(arm, on),
    focusRec: (arm) => recorder.focusRec(arm),
    recordPattern: (dimensionId, slotId, pattern) => recorder.recordPattern(dimensionId, slotId, pattern),
    setRecWriter: (writer) => recorder.setWriter(writer),
    subscribeTakes: (listener) => {
      takeListeners.add(listener);
      return () => takeListeners.delete(listener);
    },
    automationRecording: () => automation.recording(),
    setAxes: (dimensionId, axes) => {
      const before = voiceAxes.get(dimensionId) ?? NO_VOICE_AXES;
      if (before === axes || JSON.stringify(before) === JSON.stringify(axes)) return;
      voiceAxes.set(dimensionId, axes);
      axesSnapshot = null;
      // A muted mapping holds its parameter at rest: the driver is handed it that way.
      axisDriver.set(dimensionId, heldAtRest(axes.mappings, axes.muted));
      toggleDriver.set(dimensionId, axes.toggles);
      // A parameter the axes let go of gets its resting value back: the rack's, the look's.
      // Held by a toggle counts as driven: a toggle's value stays until the toggle lets go.
      driven.release(dimensionId, (id, module, parameter) =>
        axisDriver.drives(id, module, parameter) || toggleDriver.held(id, module, parameter) !== undefined);
      // What the driver just wrote (a mapping edit moves its parameter) lands in this same
      // render, not a frame later: a handle drag redraws the dock once per step.
      chainsChangedNow();
    },
    getAxes: () => (axesSnapshot ??= Object.fromEntries(voiceAxes)),
    panelValue: (dimensionId, slotId, key) => {
      const held = toggleDriver.held(dimensionId, slotId, key);
      if (held !== undefined) return held;
      return readSlot(dimensionId, slotId, key);
    },
    setRouting: (stages) => {
      routing = stages ? stages.map((stage) => [...stage]) : null;
      // An engine not seen yet gets it on catch-up, with the chains.
      const engine = resolveAudioEngine();
      if (engine && engine === chainsEngine) runRouting(engine);
      else void catchUpChains();
    },
    setBus: (next) => {
      const same = JSON.stringify(next) === JSON.stringify(bus);
      const storedBefore = mixerValues(bus?.mixer);
      const moonBefore = JSON.stringify(bus?.routing.moon ?? []);
      bus = next ? { moon: next.moon, routing: { moon: next.routing.moon.map((s) => [...s]), star: next.routing.star.map((s) => [...s]) }, mixer: { ...next.mixer } } : null;
      if (same) return;
      // The Moon's dimensions changed: a World channel's screen draws one send per dimension.
      const moonMoved = JSON.stringify(bus?.routing.moon ?? []) !== moonBefore;
      if (moonMoved) moonSnapshot = null;
      // A stored mixer value that changed runs, unless a Star axis drives it (it holds it).
      const stored = mixerValues(bus?.mixer);
      const driven = drivenMixerKeys();
      const changed = (Object.keys(stored) as (keyof MixerValues)[]).filter((key) => stored[key] !== storedBefore[key] && !driven.has(key));
      if (changed.length) {
        runningMixer = { ...runningMixer, ...Object.fromEntries(changed.map((key) => [key, stored[key]])) };
        mixerSnapshot = null;
      }
      if (changed.length) chainsChanged();
      // Only the Moon list moved: listeners re-read it, the chains' snapshot stays (nothing rebuilds).
      else if (moonMoved) for (const listener of chainListeners) listener();
      const engine = resolveAudioEngine();
      if (engine && engine === chainsEngine) runBus(engine);
      else void catchUpChains();
    },
    getMixer: () => (mixerSnapshot ??= Object.freeze({ ...runningMixer })),
    getMoonDimensions: () => {
      if (moonSnapshot) return moonSnapshot;
      const routed = new Set(bus?.routing.moon.flat() ?? []);
      return (moonSnapshot = Object.freeze(DIMENSION_IDS.filter((id) => routed.has(id))));
    },
    setMixerParam: (key, value) => writeMixer({ [key]: value }, true),
    spectrum: (dimensionId, slotId, frequencies) => followEngine((engine) => engine.createModuleSpectrumTap?.(dimensionId, slotId, frequencies)),
    readings: (dimensionId, slotId, labels) => followEngine((engine) => engine.createModuleReadingsTap?.(dimensionId, slotId, labels)),
    track: (dimensionId, slotId) => followEngine((engine) => engine.createModuleTrackTap?.(dimensionId, slotId)),
    level: (dimensionId, slotId) => followEngine((engine) => engine.createModuleLevelTap?.(dimensionId, slotId)),
    bodyLevel: (body) => followEngine((engine) => engine.createInputTap?.(body)),
    dimensionLevel: (dimensionId) => followEngine((engine) => engine.createDimensionLevelTap?.(dimensionId)),
    instrumentLocks: (dimensionId, slotId) => resolveAudioEngine()?.getInstrumentLocks?.(dimensionId, slotId) ?? NO_LOCKS,
    instrumentContext: () => resolveAudioEngine()?.getInstrumentContext?.() ?? NO_CONTEXT,
    recentNotes: (dimensionId) => resolveAudioEngine()?.recentNotes?.(dimensionId) ?? NO_NOTES,
    musicalTime: () => resolveAudioEngine()?.getMusicalTime?.() ?? null,
    heldNotes: (dimensionId) => resolveAudioEngine()?.heldNotes?.(dimensionId) ?? NO_HELD,
    ringingNotes: (dimensionId) => resolveAudioEngine()?.ringingNotes?.(dimensionId) ?? NO_HELD,
    hopNotes: (dimensionId, place) => resolveAudioEngine()?.hopNotes?.(dimensionId, place) ?? null,
    drumsReading: (dimensionId) => resolveAudioEngine()?.drumsReading?.(dimensionId) ?? null,
    clockReading: (dimensionId, slotId) => resolveAudioEngine()?.clockReading?.(dimensionId, slotId) ?? null,
    latentReading: (dimensionId) => resolveAudioEngine()?.latentReading?.(dimensionId) ?? null,
    // Follows the voice's engine: a play that builds a new one (a new sink) is a change, heard afresh.
    subscribeInstruments: (listener) => {
      let engine: RawAudioEngine | null = null;
      let offSource = () => {};
      const follow = (changed: boolean) => {
        const current = resolveAudioEngine() ?? null;
        if (current === engine) return;
        offSource();
        engine = current;
        offSource = current?.subscribeInstrumentSource?.(listener) ?? (() => {});
        if (changed) listener();
      };
      follow(false);
      const offEngine = host.onEngineChange(() => follow(true));
      return () => {
        offEngine();
        offSource();
      };
    },
  };
  // A play (or any transport change), or a rebuilt engine, is when a new engine shows up.
  const stopCatchingUp = host.onEngineChange(() => { void catchUpChains(); });
  // In a room, the room reads and writes this voice's slots through here. Bound again whenever a rack
  // is played: the room then restores the edits it holds onto the chains that run now (not the last
  // Orbiter's).
  const bindSlots = () => (host.voiceId != null ? bindSlotVoice(host.voiceId, {
    chains: () => Object.fromEntries(wantedChains),
    apply: writeSlot,
    // A peer's clip is the place's as it sent it: its name and start marker too.
    applyClip: (dimensionId, place, clip) => writeClips(dimensionId, withClipAt(setOf(dimensionId), place, clip)),
    applyLaunch: (dimensionId, launch) => writeClips(dimensionId, withLaunchState(setOf(dimensionId), launch)),
    clips: (dimensionId) => setOf(dimensionId),
    applyLane: (dimensionId, address, lane) => {
      // The lane this player is recording into is its own until the take ends (then it goes out); the
      // room's meanwhile is what comes back if the room refuses the take.
      if (automation.inTake(dimensionId, address)) {
        if (lane) takeFrom.set(address, lane);
        else takeFrom.delete(address);
        return;
      }
      writeLane(dimensionId, address, lane);
    },
    edits: sessionEdits,
    restore: restoreEdits,
    subscribe: modules.subscribe,
  }) : () => {});
  let unbindSlots = bindSlots();

  // Play's hand-off: the Orbiter's released rack, to the voice's World dimensions.
  const newHandOff = () => createRackHandOff({
    modules,
    dims: { setEnabledCount: (count) => host.dimensions()?.setEnabledDimensionCount?.(count) },
    lfo: host.lfoBank ?? null,
  });
  let handOff = newHandOff();
  /** The Orbiter (and its release) whose rack was last handed; another one starts clean. */
  let playing: string | null = null;
  const releaseKey = (orbiterId: string | null, version: unknown) => `${orbiterId ?? ''}@${version ?? ''}`;
  /** Every dimension anything was handed to, so a clean start reaches all of them. */
  const dimensionsHanded = () => new Set([...wantedChains.keys(), ...wantedClips.keys(), ...wantedScenes.keys(), ...voiceAxes.keys()]);

  /** Start clean for another Orbiter: nothing the last one left (a module switched off by hand, a monitored value, drawn automation) carries over. */
  // It forgets what the rack wanted without handing the engine anything: another Orbiter is loaded
  // on an engine of its own (the voice rebuilds it), and handing empty chains would tell this one it
  // plays no track (an Orbiter saved before racks is handed nothing and plays its track).
  const startClean = () => {
    for (const dimensionId of dimensionsHanded()) {
      for (const address of automation.lanes(dimensionId).keys()) automation.setLane(dimensionId, address as AutomationAddress, null);
      // Nothing drives it any more, and its visual modules go.
      modules.setAxes(dimensionId, NO_VOICE_AXES);
      if (wantedScenes.has(dimensionId)) modules.setScenes(dimensionId, []);
    }
    // The take was the last Orbiter's: dropped, never committed into this one.
    automation.arm(null);
    watchHands(null);
    takeFrom = new Map();
    recorder.reset();
    wantedChains.clear();
    wantedClips.clear();
    openPlaces.clear();
    rackSlots.clear();
    rackClips.clear();
    monitors.clear();
    voiceAxes.clear();
    rackScenes.clear();
    routing = null;
    bus = null;
    runningMixer = mixerValues(null);
    // The next engine catches up with what the next Orbiter is handed, and nothing else.
    chainsEngine = null;
    chainSnapshot = null;
    axesSnapshot = null;
    mixerSnapshot = null;
    moonSnapshot = null;
    handOff = newHandOff();
    bodyDimensions = NO_BODY_DIMENSIONS;
    host.dimensions()?.setEnabledDimensionCount?.(null);
    // Its LFOs at their defaults: an Orbiter saved before racks has none of its own.
    host.lfoBank?.load(null);
    host.lfoBank?.setDimensions(null);
    chainsChanged();
  };

  const expect = (orbiterId: string | null, version: unknown = null) => {
    // Another Orbiter, or another release of it (which may hold another rack, or none): it is loaded
    // on an engine of its own. The same release (another audio, another World) keeps what it runs.
    const key = releaseKey(orbiterId, version);
    if (key === playing) return;
    startClean();
    playing = key;
  };

  return {
    modules,
    /**
     * The voice is about to load the Orbiter `orbiterId` (before its engine is built, so a new engine
     * is never handed the last Orbiter's chains). Another Orbiter than the one it plays starts clean;
     * the same one (another audio picked, another World) keeps what it runs.
     */
    expect,
    /**
     * Play the Orbiter `orbiterId`'s rack (null: one saved before racks, handed nothing): only
     * what differs from what the voice runs changes.
     */
    play(rack: Rack | null, orbiterId: string | null, version: unknown = null) {
      expect(orbiterId, version);
      // An Orbiter saved before racks is handed nothing: it plays its track as it always has.
      if (!rack) return;
      const ids = () => (host.dimensions()?.getAvailableDimensions() ?? []).map((d) => d.id);
      // A rack that switches on more World dimensions than the last one offered: every dimension the
      // voice has is offered again first (the hand-off sets the count to this rack's).
      const wanted = bodyOf(rack, 'world')?.dimensions.filter((d) => d.enabled).length ?? 0;
      if (wanted > ids().length) host.dimensions()?.setEnabledDimensionCount?.(null);
      handOff.hand(rack, ids());
      unbindSlots();
      unbindSlots = bindSlots();
      // Its bodies' dimensions follow the rack; the same ones (another audio or World for the same
      // Orbiter) keep the object, and with it what the play UI picked.
      const next = { moon: enabledOf(rack, 'moon'), star: enabledOf(rack, 'star') };
      if (bodyDimensions === NO_BODY_DIMENSIONS || next.moon.join() !== bodyDimensions.moon.join() || next.star.join() !== bodyDimensions.star.join()) {
        bodyDimensions = Object.freeze(next);
        chainsChangedNow();
      }
    },
    /** Resolves once every chain handed so far runs on the voice's engine (or failed to). */
    async settled() {
      await catchUpChains();
      while (building.size) await Promise.all([...building]);
    },
    dispose() {
      released = true;
      stopCatchingUp();
      unbindSlots();
      axisDriver.dispose();
      toggleDriver.halt();
      automation.dispose();
      recorder.dispose();
      if (automationFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(automationFrame);
    },
  };
}

export type VoiceRack = ReturnType<typeof createVoiceRack>;
