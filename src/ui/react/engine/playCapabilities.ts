/**
 * @file src/ui/react/engine/playCapabilities.ts
 * @description What play mode can do, as capabilities in the shared registry: transport, loop,
 * deck, tempo sync, the active dimension, panels, the camera, the LFO bank, sensors, MIDI learn,
 * playing notes and the automation lanes (drawing them, Rec).
 * Every caller (the UI through `EngineContext`, the assistant, MCP) invokes the same named, validated,
 * prechecked action; `list()` / `describe()` is the catalog.
 *
 * ONE registry for the realm. Each action names the voice it is for (`voice`, the voice id; left
 * out in single-orbiter, which has one voice), and each voice's `EngineContext` binds its engine
 * surfaces here when it is built. With several voices focused, an action the gang table allows
 * (`multiFocusBroadcast.BROADCAST_ACTIONS`) is replayed on the other selected voices inside
 * `execute`, so the gang rule lives with the action, whoever calls it.
 *
 * Live gestures use the registry's `preview` / `commit` modes: a knob or an axis turn is many
 * `preview` writes and one `commit`, the downbeat and the meter preview while a field is edited.
 *
 * Each voice has an undo history (`playHistory.ts`) of the content a player builds while playing:
 * its automation lanes (one step per commit, one per take), its piano roll clip, its modules' edits
 * (patterns, beats, values), and where its track plays from (the loop range, the cue, the downbeat).
 * The actions that edit them are `reversible`; a performance (an axis, the transport, the loop
 * button, a note, a snapshot, a panel) is not. `history.undo` / `history.redo` are
 * edits too: in a room they pass the same gate, and a player's history holds only their own edits.
 *
 * The parameter writes (`axis.set`, `gain.set`, `param.set`) are the hot path: an axis moves every
 * frame. Who writes and at what priority (ParameterManager settles contention between a hand, MIDI,
 * the LFO and a sensor with them) ride along as `writer`, outside the schema; a caller that leaves it
 * out writes as the assistant, at the priority of a hand on a control.
 */
import { loadHeadline, type StagesLoad } from '../../../multi/stagesLoad';
import type { RealmVisualReading } from '../../../multi/realmVisualLoad';
import {
  PrecheckError,
  UnavailableError,
  ValidationError,
  createCapabilityRegistry,
  type CapabilityDescriptor,
  type CapabilityRegistry,
  type InvokeMeta,
  type JsonSchema,
  type PrecheckResult,
} from 'plantasia.space-orchidea/capabilities';
import { broadcastAction } from '../../../multi/multiFocusBroadcast';
import { INPUT_GAIN_PARAM, PREMIX_PARAM } from '../../../audio/gainStageParams';
import { PERF_BUILD, perfCount, perfSample } from '../../../perf/perf';
import { isControlTooltipsEnabled, setControlTooltipsEnabled } from '../../controlTooltips';
import { isPerformanceModeEnabled, setPerformanceModeEnabled } from '../../../config/performanceMode';
import { shareTrack, toggleFullscreen } from '../regions/headerActions';
import { openCaptureDialog } from '../regions/captureDialogStore';
import { isToggleOn, toggleParam } from '../../../audio/modules/toggleDriver';
import { CLIP_PLACES, DIMENSION_IDS, LFO_IDS, LFO_RATE_INS, MAX_TOGGLE_LINES, STAR_MIXER_PARAMS, isChannel, isMoonMixerParam, isOneOf, type LfoId, type LfoRateIn, type StarMixerParam } from '../../../rack/constants';
import { mixerValueRefusal } from '../../../audio/modules/starMixer';
import { BUS_DIMENSION_IDS, busDimensionId, type MixerValues } from '../../../audio/mainBus';
import { MIX_SWITCH_KINDS, mixSwitchWrites, mixerSwitchKey, type MixSwitchKind, type MixSwitchState } from '../../../audio/mixSwitches';
import { PITCH_CLASSES, SCALE_IDS, type ScaleId } from '../../../sync/tonality';
import { SENSOR_ENABLE_PARAMS } from '../../../input/enableParams';
import { MAX_GLIDE_MS, SNAPSHOT_SLOT_COUNT, normalizeSnapshot } from '../../../input/playSnapshot';
import { noteDestination, panicNotes, playNote, releaseNote } from '../../../input/notes/notePlayer';
import { AUTOMATION_ADDRESSES, fitLane, type AutomationAddress } from '../../../audio/modules/automationPlayer';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { fitClip, fitSlotEdit, type SlotEdit } from '../../../room/slotEdits';
import type { Clip, NoteClip } from '../../../rack/types';
import { editPlaceOf } from '../../../rack/clipSet';
import { slotRoomLink } from '../../../room/roomSlots';
import { createPlayHistory, slotPiece, type PlayHistory, type PlayPiece } from './playHistory';
import { createAudioDrops } from '../../../audio/audioDrops';
import type {
  CameraFocus,
  EngineCamera,
  EngineConnection,
  EngineInfo,
  EngineTile,
  EngineLfo,
  EngineDeck,
  EngineDims,
  EngineMidi,
  EngineModules,
  EngineParams,
  EnginePanels,
  EngineSensors,
  EngineSnapshots,
  EngineSync,
  EngineTransport,
  EngineWaveform,
  EngineWaveformData,
  RecArm,
  WaveformLoopRange,
  WriteOptions,
} from './engineTypes';
import { offersBody } from '../../../voice/voiceRack';

/** The engine surfaces of one voice, un-ganged: what a capability acts on. */
export interface PlayVoice {
  params: EngineParams;
  transport: EngineTransport;
  waveform: EngineWaveform;
  waveformData: EngineWaveformData;
  deck: EngineDeck;
  sync: EngineSync;
  dims: EngineDims;
  panels: EnginePanels;
  lfo: EngineLfo;
  sensors: EngineSensors;
  midi: EngineMidi;
  camera: EngineCamera;
  connection: EngineConnection;
  info: EngineInfo;
  tile: EngineTile;
  snapshots: EngineSnapshots;
  modules: EngineModules;
}

/** The key of single-orbiter's one voice (its `EngineContext` has no voice id). */
export const SOLE_VOICE = 'main';

const voices = new Map<string, PlayVoice>();
/** Each voice's undo history: kept while its context is bound, and gone with it (its content goes too). */
const histories = new Map<string, PlayHistory>();

/** Bind a voice's surfaces (a rebuilt context replaces its voice's). Returns the unbind. */
export function bindPlayVoice(voiceId: string | null, surfaces: PlayVoice): () => void {
  const key = voiceId ?? SOLE_VOICE;
  voices.set(key, surfaces);
  let history = histories.get(key);
  if (!history) histories.set(key, history = createPlayHistory(() => voices.get(key) ?? null));
  // A take is written by the hands on the axes, not by an action: it is one step when it ends.
  const offTakes = surfaces.modules?.subscribeTakes?.(({ dimensionId, before }) =>
    history.record({ kind: 'lanes', dimension: dimensionId, addresses: Object.keys(before) as AutomationAddress[] }, before));
  return () => {
    offTakes?.();
    if (voices.get(key) !== surfaces) return;
    voices.delete(key);
    histories.get(key)?.clear();
    histories.delete(key);
  };
}

/**
 * How heavy the realm is now, as the multi view's load meter reads it: the sound from what each
 * stage's Orbiter weighs (kept with its release), the visuals measured live from the realm's frames.
 * Bound by the realm that can read it; none bound, `load.read` is unavailable.
 */
export interface RealmLoad {
  sound(): StagesLoad | null;
  visuals(): RealmVisualReading | null;
}

let realmLoad: RealmLoad | null = null;

/** Bind the realm's load readings. Returns the unbind. */
export function bindRealmLoad(load: RealmLoad): () => void {
  realmLoad = load;
  return () => {
    if (realmLoad === load) realmLoad = null;
  };
}

/** A voice's info surface (its loaded Orbiter, its rack as play runs it); null: no such voice. */
export const playInfoOf = (voice: string | null | undefined): EngineInfo | null => voices.get(voice ?? SOLE_VOICE)?.info ?? null;

/** The output's drops, one window for the whole page: every meter reads the same minute. */
const audioDrops = createAudioDrops();

/** A voice's history, for the UI's undo buttons to follow (null: no such voice). */
export const playHistoryOf = (voice: string | null | undefined): PlayHistory | null => histories.get(voice ?? SOLE_VOICE) ?? null;

/** An undoable edit: through the voice's history, which keeps what it replaced. */
const undoable = (args: Args, piece: PlayPiece, meta: InvokeMeta, write: () => boolean): boolean => {
  const history = histories.get(args.voice ?? SOLE_VOICE);
  return history ? history.edit(piece, meta.mode === 'preview', write) : write();
};

type Args = { voice?: string } & Record<string, unknown>;
type Descriptor = CapabilityDescriptor<Record<string, unknown>, Args>;

/** The voice (its id); left out when there is only one. */
const VOICE_ARG: JsonSchema = { type: 'string' };
const AXIS_ARG: JsonSchema = { type: 'string', enum: ['x', 'y', 'z'] };
const SEC_ARG: JsonSchema = { type: 'number', minimum: 0 };

const schema = (properties: Record<string, JsonSchema> = {}, required: string[] = []): JsonSchema => ({
  type: 'object',
  required,
  properties: { voice: VOICE_ARG, ...properties },
});

const voiceOf = (args: Args): PlayVoice | undefined => voices.get(args.voice ?? SOLE_VOICE);
/**
 * The id the gang replays from: none for the sole voice, which has no siblings, nor for a `solo` act.
 * `solo` rides along outside the schema, like `writer`: the voice's own mapping drivers say it, because
 * the toggle that flips a mapped button is ganged already and each selected voice's rack drives its
 * own transport (replaying the effect too would send every voice every other voice's mapping).
 */
const gangId = (args: Args): string | null => (args.solo === true ? null : args.voice ?? null);
const must = (args: Args): PlayVoice => {
  const voice = voiceOf(args);
  if (!voice) throw new Error(`[playCapabilities] no voice "${args.voice ?? SOLE_VOICE}"`);
  return voice;
};

/**
 * The voice and dimension a note capability names; left out, the router's focus decides. The sole
 * voice's key here (`main`) is not a registry id, so it means "the one voice", as left out does.
 */
const noteRequest = (args: Args): { voice?: string; dimension?: string } => ({
  ...(args.voice !== undefined && args.voice !== SOLE_VOICE ? { voice: args.voice } : {}),
  ...(typeof args.dimension === 'string' ? { dimension: args.dimension } : {}),
});
/**
 * How an action names a voice of the registry: by its id when it is bound by it (a stage of a
 * collection), left out when the page's one voice is bound without one (single-orbiter, whose
 * chrome has no voice id although the registry calls the voice `primary`).
 */
export function playVoiceArgs(voiceId: string | null | undefined): { voice?: string } {
  if (voiceId && voices.has(voiceId)) return { voice: voiceId };
  return voices.has(SOLE_VOICE) ? {} : voiceId ? { voice: voiceId } : {};
}

/** The voice a note went to, by the key the other actions take (`main` for the sole voice). */
const capabilityVoice = (voiceId: string | null) => (voiceId && voices.has(voiceId) ? voiceId : SOLE_VOICE);

const ok: PrecheckResult = { ok: true };
const refuse = (reason: string): PrecheckResult => ({ ok: false, reason });

/** Precheck: the voice is there, and whatever else `more` says about it. */
function onVoice(more?: (voice: PlayVoice, args: Args, meta: InvokeMeta) => PrecheckResult): Descriptor['precheck'] {
  return (args, _ctx, meta) => {
    const voice = voiceOf(args);
    if (!voice) return refuse('unknownVoice');
    return more ? more(voice, args, meta) : ok;
  };
}

/**
 * The browser allows a few things only inside a click or tap (fullscreen, the clipboard, the first
 * MIDI permission). Asked from anywhere else (a voice command, the assistant), they are refused with this
 * reason rather than failing silently. Where the browser can't tell, the action is let through.
 */
function inGesture(): boolean {
  const activation = (globalThis.navigator as { userActivation?: { isActive: boolean } } | undefined)?.userActivation;
  return activation ? activation.isActive : true;
}
const needsGesture = onVoice(() => (inGesture() ? ok : refuse('needsGesture')));

const AXES = ['x', 'y', 'z'] as const;

const transportThere = onVoice((v) => (v.transport.available ? ok : refuse('transportUnavailable')));
const sensorsThere = onVoice((v, a) => (v.sensors.available(a.axis as string) ? ok : refuse('sensorsUnavailable')));

/** A transport button: acts on the voice, then on the other focused voices. */
function transportAction(method: 'play' | 'pause' | 'stop' | 'toggle', description: string): Descriptor {
  return {
    name: `transport.${method}`,
    kind: 'mutation',
    description,
    inputSchema: schema(),
    precheck: transportThere,
    execute: (args) => {
      must(args).transport[method]();
      broadcastAction(gangId(args), 'transport', method, []);
    },
  };
}

// ── parameters ─────────────────────────────────────────────────────────────

/** Who writes a parameter and how (see the file header). */
export interface ParamWriter {
  source: unknown;
  priority: number;
  notifyIfUnchanged?: boolean;
}

const ORCHIDEA_WRITER: ParamWriter = { source: 'orchidea', priority: 100 };

export const AXIS_PARAMS: ReadonlySet<string> = new Set(['x', 'y', 'z']);
export const GAIN_STAGES: Readonly<Record<string, string>> = { [INPUT_GAIN_PARAM]: 'input', [PREMIX_PARAM]: 'premix' };
const GAIN_PARAM_OF: Readonly<Record<string, string>> = { input: INPUT_GAIN_PARAM, premix: PREMIX_PARAM };

/** Write one parameter on a voice, then on the other focused voices when the gang allows it. */
function writeParam(args: Args, name: string, value: number, meta: InvokeMeta): void {
  const writer = (args.writer as ParamWriter | undefined) ?? ORCHIDEA_WRITER;
  const options: WriteOptions = {
    updateIntent: meta.mode === 'preview' ? 'live' : 'commit',
    ...(writer.notifyIfUnchanged ? { notifyIfUnchanged: true } : {}),
  };
  const params = must(args).params;
  const dimension = args.dimension as string | undefined;
  if (dimension != null) {
    params.setDimensionValue(name, dimension, value, writer.source, writer.priority, options);
    broadcastAction(gangId(args), 'params', 'setDimensionValue', [name, dimension, value, writer.source, writer.priority, options]);
  } else {
    params.setValue(name, value, writer.source, writer.priority, options);
    broadcastAction(gangId(args), 'params', 'setValue', [name, value, writer.source, writer.priority, options]);
  }
}

const DIMENSION_ARG: JsonSchema = { type: 'string' };
/** A line of toggles, 0 (the first) … MAX_TOGGLE_LINES − 1. */
const LINE_ARG: JsonSchema = { type: 'integer', minimum: 0, maximum: MAX_TOGGLE_LINES - 1 };

/** A snapshot slot, 0 (the first) … SNAPSHOT_SLOT_COUNT − 1. */
const SLOT_ARG: JsonSchema = { type: 'integer', minimum: 0, maximum: SNAPSHOT_SLOT_COUNT - 1 };

const DESCRIPTORS: Descriptor[] = [
  {
    name: 'axis.set',
    kind: 'mutation',
    description: "Move one of the voice's axes (x, y or z) in a dimension (the active one when none is given), in degrees from -180 to 180, at rest at 0: the performance gesture every mapping follows. Mode `preview` while it moves, `commit` when it lands. Follows the focused voices.",
    inputSchema: schema({ axis: AXIS_ARG, dimension: DIMENSION_ARG, value: { type: 'number' } }, ['axis', 'value']),
    precheck: onVoice(),
    execute: (args, _ctx, meta) => writeParam(args, args.axis as string, args.value as number, meta),
  },
  {
    name: 'toggle.set',
    kind: 'mutation',
    description: "Flip one of the voice's X/Y/Z toggles on or off in a dimension (the active one when none is given), on a line of toggles (`line` 0–3, the first when omitted): on sets every switch it maps (an LFO, an envelope, a module's bypass), off gives each back its panel value. Follows the focused voices.",
    inputSchema: schema({ axis: AXIS_ARG, line: LINE_ARG, dimension: DIMENSION_ARG, on: { type: 'boolean' } }, ['axis', 'on']),
    precheck: onVoice(),
    execute: (args, _ctx, meta) => writeParam(args, toggleParam(args.axis as 'x' | 'y' | 'z', (args.line as number | undefined) ?? 0), args.on ? 1 : 0, { ...meta, mode: 'commit' }),
  },
  {
    name: 'gain.set',
    kind: 'mutation',
    description: "Set one of the voice's two gain stages, in dB from -60 (silent) to 6, 0 at rest: 'input' (into its modules) or 'premix' (out of them, into the mix). Mode `preview` while a fader moves. Follows the focused voices.",
    inputSchema: schema({ stage: { type: 'string', enum: ['input', 'premix'] }, value: { type: 'number' } }, ['stage', 'value']),
    precheck: onVoice(),
    execute: (args, _ctx, meta) => writeParam(args, GAIN_PARAM_OF[args.stage as string], args.value as number, meta),
  },
  {
    name: 'param.set',
    kind: 'mutation',
    description: "Set any other of the voice's parameters by name, in a dimension for one that has them. Mode `preview` while a knob turns. Follows the focused voices when the parameter may (tempo and the deck clock never do).",
    inputSchema: schema({ name: { type: 'string' }, dimension: DIMENSION_ARG, value: { type: 'number' } }, ['name', 'value']),
    // A sensor switch is not a bare value: a press also says whose phone drives the axis, so it is
    // pressed through `sensors.setEnabled`, never written here.
    precheck: onVoice((_v, a) => (SENSOR_ENABLE_PARAMS.includes(a.name as string) ? refuse('useSensorsSetEnabled') : ok)),
    execute: (args, _ctx, meta) => writeParam(args, args.name as string, args.value as number, meta),
  },

  // ── snapshots ─────────────────────────────────────────────────────────────
  {
    name: 'snapshot.capture',
    kind: 'query',
    description: "The voice's play state as a snapshot: where every axis stands, which toggles are on, which LFO each axis reads and whether its output is on, and the nine LFOs of the bank, in every dimension of the World, the Moon and the Star. Raw values by dimension id; hand it back to `snapshot.recall`.",
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => must(args).snapshots.capture(),
  },
  {
    name: 'snapshot.save',
    kind: 'mutation',
    description: "Keep the voice's play state in one of its snapshot slots (`slot` 0 is the first), over whatever the slot held.",
    inputSchema: schema({ slot: SLOT_ARG }, ['slot']),
    precheck: onVoice(),
    execute: (args) => { must(args).snapshots.save(args.slot as number); },
  },
  {
    name: 'snapshot.recall',
    kind: 'mutation',
    description: "Put the voice where a snapshot says: the one in a `slot`, over the slots' glide time, or a `snapshot` handed in, over `glideSec`. It jumps, or with a glide time the axes and the LFOs' rates, Shapes, Depths and Offsets travel there over that time while the switches and the LFOs' inputs and rate ins flip at once; a value another source moves on the way is left to it. An axis a sensor or an LFO output left on drives is left alone. In a room it is all or nothing: when the player may not write every value it writes nothing and answers `ok` false, reason `notAllowed`. This voice only.",
    inputSchema: schema({ slot: SLOT_ARG, snapshot: { type: 'object' }, glideSec: { type: 'number', minimum: 0, maximum: MAX_GLIDE_MS / 1000 } }),
    // The room's gate is the recall's own first step (it plans the recall once): checked here is only
    // that there is a snapshot to recall.
    precheck: onVoice((v, a) => {
      if (a.slot != null) return v.snapshots.slots.list()[a.slot as number] ? ok : refuse('emptySlot');
      return normalizeSnapshot(a.snapshot) ? ok : refuse('notASnapshot');
    }),
    execute: (args) => {
      const snapshots = must(args).snapshots;
      if (args.slot == null) return snapshots.recall(args.snapshot, ((args.glideSec as number | undefined) ?? 0) * 1000);
      return snapshots.recallSlot(args.slot as number);
    },
  },
  {
    name: 'snapshot.setGlide',
    kind: 'mutation',
    description: "How long a recall from the voice's snapshot slots glides, in seconds (0 jumps). The player's, whichever Orbiter they play.",
    inputSchema: schema({ sec: { type: 'number', minimum: 0, maximum: MAX_GLIDE_MS / 1000 } }, ['sec']),
    precheck: onVoice((v, a) => ({ ok: true, willMutate: v.snapshots.slots.glideSec() !== a.sec })),
    execute: (args) => { must(args).snapshots.slots.setGlideSec(args.sec as number); },
  },
  {
    name: 'snapshot.loadSlots',
    kind: 'query',
    description: "Read the voice's snapshot slots from the platform, the first time they are wanted (the menu opening does the same). Resolves when the read has settled.",
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => must(args).snapshots.slots.load(),
  },
  {
    name: 'snapshot.rename',
    kind: 'mutation',
    description: "Call one of the voice's snapshot slots by a name (`name` blank for none). Only a slot that holds a snapshot has a name.",
    inputSchema: schema({ slot: SLOT_ARG, name: { type: 'string', maxLength: 200 } }, ['slot', 'name']),
    precheck: onVoice((v, a) => (v.snapshots.slots.list()[a.slot as number] ? ok : refuse('emptySlot'))),
    execute: (args) => { must(args).snapshots.rename(args.slot as number, args.name as string); },
  },
  {
    name: 'snapshot.stopGlide',
    kind: 'mutation',
    description: "End the voice's snapshot recall under way (a glide) where it stands.",
    inputSchema: schema(),
    precheck: onVoice((v) => ({ ok: true, willMutate: v.snapshots.gliding() })),
    execute: (args) => must(args).snapshots.stopGlide(),
  },

  // ── realm ─────────────────────────────────────────────────────────────────
  {
    name: 'load.read',
    kind: 'query',
    description:
      "How heavy the stages are now. `summary`: the headline, halfway between `sound` and `visuals` (the one there is, when only one is). `sound`: what plays on each stage weighs, worked out from its modules and kept with its release (null when no stage has a reading), with the total. `visuals`: measured live from this device's frames, every stage together (null while nothing is drawing): frames a second, the time a frame's drawing takes and its share of a frame at 60 a second, draw calls, triangles, the visual modules drawing. Both are on one scale: `total` 0 to 100 and past it, `step` light, medium, heavy or tooHeavy (Light, Moderate, Intensive, Very intensive). A guide to how smoothly it plays, not an alarm. `drops`: the output's audio drops in the last minute, measured live (`events`, `ms`; null where the browser does not count them).",
    inputSchema: { type: 'object' },
    available: () => realmLoad !== null,
    execute: () => {
      const sound = realmLoad?.sound() ?? null;
      const visuals = realmLoad?.visuals() ?? null;
      return { summary: loadHeadline(sound, visuals), sound, visuals, drops: audioDrops.read() };
    },
  },
  {
    name: 'realm.voices',
    kind: 'query',
    description: 'The voices playing in this realm: their ids (the `voice` every action takes).',
    inputSchema: { type: 'object' },
    execute: () => [...voices.keys()],
  },

  // ── transport ─────────────────────────────────────────────────────────────
  transportAction('play', 'Start the voice (on its launch grid when one is set).'),
  transportAction('pause', 'Pause the voice where it is.'),
  transportAction('stop', 'Stop the voice and return to its start.'),
  transportAction('toggle', 'Play if paused or stopped, else pause.'),
  {
    name: 'transport.state',
    kind: 'query',
    description: "The voice's transport: 'playing', 'paused' or 'stopped'.",
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => must(args).transport.getState(),
  },
  {
    name: 'transport.pauseAll',
    kind: 'mutation',
    description: 'Pause every voice in the realm that is playing; a stopped one stays stopped.',
    inputSchema: schema(),
    precheck: transportThere,
    execute: (args) => must(args).transport.pauseEveryVoice(),
  },
  {
    name: 'transport.seek',
    kind: 'mutation',
    description: 'Move the playhead to a time in the track, in seconds (before the start is the start).',
    inputSchema: schema({ sec: { type: 'number' } }, ['sec']),
    precheck: onVoice(),
    execute: (args) => must(args).waveformData.seek(args.sec as number),
  },
  {
    name: 'transport.cue',
    kind: 'mutation',
    description: 'Set where the next play starts, in seconds (before the start is the start), without moving a playing voice. One undo step.',
    inputSchema: schema({ sec: { type: 'number' } }, ['sec']),
    reversible: true,
    precheck: onVoice(),
    execute: (args, _ctx, meta) => {
      const data = must(args).waveformData;
      undoable(args, { kind: 'cue' }, meta, () => {
        data.setStartPositionSec(args.sec as number);
        return true;
      });
    },
  },

  // ── loop ──────────────────────────────────────────────────────────────────
  {
    name: 'loop.setActive',
    kind: 'mutation',
    description: 'The loop button: loop the set range (the whole track when none is set), or stop looping.',
    inputSchema: schema({ on: { type: 'boolean' } }, ['on']),
    precheck: onVoice(),
    execute: (args) => {
      must(args).waveform.setLoopActive(args.on as boolean);
      broadcastAction(gangId(args), 'waveform', 'setLoopActive', [args.on]);
    },
  },
  {
    name: 'loop.engage',
    kind: 'mutation',
    description: 'Engage or release the loop range that is set, creating none (the loop editor).',
    inputSchema: schema({ on: { type: 'boolean' } }, ['on']),
    precheck: onVoice(),
    execute: (args) => must(args).waveformData.setLoopActive(args.on as boolean),
  },
  {
    name: 'loop.setRange',
    kind: 'mutation',
    description: 'Set the loop range in seconds (which engages it), or clear it with null. Mode `preview` while a drag moves it; a commit is one undo step (putting back the loop as it was, on or off). Creating a whole-track loop where none was set is a step too; switching a loop on or off is not.',
    inputSchema: schema({
      range: { type: ['object', 'null'], required: ['startSec', 'endSec'], properties: { startSec: SEC_ARG, endSec: SEC_ARG } },
    }, ['range']),
    precheck: onVoice((_v, a) => {
      const range = a.range as WaveformLoopRange | null;
      return range && range.endSec <= range.startSec ? refuse('emptyRange') : ok;
    }),
    reversible: true,
    execute: (args, _ctx, meta) => {
      const data = must(args).waveformData;
      undoable(args, { kind: 'loop' }, meta, () => {
        data.setLoopSec(args.range as WaveformLoopRange | null);
        return true;
      });
    },
  },

  // ── deck ──────────────────────────────────────────────────────────────────
  {
    name: 'deck.setLaunchGrid',
    kind: 'mutation',
    description: 'The grid a play or seek waits for, in bars (0 = at once). Follows the focused voices.',
    inputSchema: schema({ bars: { type: 'number', minimum: 0 } }, ['bars']),
    precheck: onVoice(),
    execute: (args) => {
      must(args).deck.setLaunchGridBars(args.bars as number);
      broadcastAction(gangId(args), 'deck', 'setLaunchGridBars', [args.bars]);
    },
  },
  {
    name: 'deck.setWarp',
    kind: 'mutation',
    description: "Time-stretch the voice to the shared tempo (on) or let it play at its own (off). Saved to the user's track settings. Refused while the audio streams or the track has no tempo.",
    inputSchema: schema({ on: { type: 'boolean' } }, ['on']),
    precheck: onVoice((v, a) => {
      if (!a.on) return ok;
      const deck = v.deck.read();
      if (deck.speedLocked) return refuse('speedLocked');
      if (deck.tempoMissing) return refuse('tempoMissing');
      return ok;
    }),
    execute: (args) => must(args).deck.setWarp(args.on as boolean),
  },
  {
    name: 'deck.setTempo',
    kind: 'mutation',
    description: "The track's own tempo in BPM, the grid everything else counts on. Saved to the user's track settings.",
    inputSchema: schema({ bpm: { type: 'number', minimum: 20, maximum: 300 } }, ['bpm']),
    precheck: onVoice(),
    execute: (args) => must(args).deck.commitTempo(args.bpm as number),
  },
  {
    name: 'deck.setGridMarker',
    kind: 'mutation',
    description: "Where the track's first downbeat is, in seconds (null clears it). Mode `preview` moves it while dragged and returns whether it moved; `commit` moves it and saves it to the user's track settings, one undo step.",
    inputSchema: schema({ sec: { type: ['number', 'null'], minimum: 0 } }, ['sec']),
    reversible: true,
    precheck: onVoice(),
    execute: (args, _ctx, meta) => {
      const voice = must(args);
      return undoable(args, { kind: 'downbeat' }, meta, () => {
        if (meta.mode === 'preview') return args.sec == null ? false : voice.waveformData.setGridMarkerSec(args.sec as number);
        // Moved too (where a drag's previews left it, it is already there), unless the room refuses it.
        if (args.sec != null && !voice.waveformData.setGridMarkerSec(args.sec as number)) return false;
        voice.deck.commitGridMarker(args.sec as number | null);
        return true;
      });
    },
  },
  {
    name: 'deck.setMeter',
    kind: 'mutation',
    description: "The track's meter, as 'beats/unit' (e.g. '4/4', '7/8'). Mode `preview` while a field is edited; `commit` also saves it to the user's track settings.",
    inputSchema: schema({ meter: { type: 'string' } }, ['meter']),
    precheck: onVoice(),
    execute: (args, _ctx, meta) => {
      const deck = must(args).deck;
      if (meta.mode === 'preview') deck.previewMeter(args.meter as string);
      else deck.commitMeter(args.meter as string);
    },
  },
  {
    name: 'deck.setTonality',
    kind: 'mutation',
    description: "The key the voice plays in: a root (0 = C … 11 = B) and a scale (null = none, only the key). What it syncs is proposed to the shared tonality too: the root with key sync on, the scale with scale sync on. Saved to the user's track settings, where it leads the Orbiter's own key (a voice with no track keeps it for the session).",
    inputSchema: schema({
      root: { type: 'integer', minimum: 0, maximum: PITCH_CLASSES - 1 },
      scale: { type: ['string', 'null'], enum: [...SCALE_IDS, null] },
    }, ['root', 'scale']),
    precheck: onVoice(),
    execute: (args) => must(args).deck.setTonality({ root: args.root as number, scale: args.scale as ScaleId | null }),
  },
  {
    name: 'deck.setKeySync',
    kind: 'mutation',
    description: "Take the shared tonality's root (on) or keep its own (off). Its own switch, apart from tempo sync.",
    inputSchema: schema({ on: { type: 'boolean' } }, ['on']),
    precheck: onVoice(),
    execute: (args) => must(args).deck.setKeySync(args.on as boolean),
  },
  {
    name: 'deck.setScaleSync',
    kind: 'mutation',
    description: "Take the shared tonality's scale (on) or keep its own (off). A shared tonality with no scale leaves its own either way.",
    inputSchema: schema({ on: { type: 'boolean' } }, ['on']),
    precheck: onVoice(),
    execute: (args) => must(args).deck.setScaleSync(args.on as boolean),
  },
  {
    name: 'deck.setOrbiterOffset',
    kind: 'mutation',
    description: "This Orbiter's offset against the other Orbiters here, in ms (positive = its audio leaves earlier; ±250). It adds to the device's network offset. Mode `preview` while a control is dragged; `commit` also re-aligns the playhead and saves it with the Orbiter's track settings.",
    inputSchema: schema({ ms: { type: 'number', minimum: -250, maximum: 250 } }, ['ms']),
    precheck: onVoice(),
    execute: (args, _ctx, meta) => {
      const deck = must(args).deck;
      if (meta.mode === 'preview') deck.previewOrbiterOffset(args.ms as number);
      else deck.commitOrbiterOffset(args.ms as number);
    },
  },
  {
    name: 'deck.unlockSpeed',
    kind: 'mutation',
    description: 'Download the whole track so its speed can change (a streamed track plays at its own rate). Resolves false when the download failed.',
    inputSchema: schema(),
    precheck: onVoice((v) => (v.deck.canUnlockSpeed() ? ok : refuse('cannotUnlock'))),
    execute: (args) => must(args).deck.unlockSpeed(),
  },

  // ── sync, dimension, panels, camera ───────────────────────────────────────
  {
    name: 'sync.setEnabled',
    kind: 'mutation',
    description: 'Follow the shared tempo (on) or run on its own clock (off). Follows the focused voices.',
    inputSchema: schema({ on: { type: 'boolean' } }, ['on']),
    precheck: onVoice((v) => (v.sync.available ? ok : refuse('syncUnavailable'))),
    execute: (args) => {
      must(args).sync.setEnabled(args.on as boolean);
      broadcastAction(gangId(args), 'sync', 'setEnabled', [args.on]);
    },
  },
  {
    name: 'dimension.select',
    kind: 'mutation',
    description: 'Make a dimension the active one: the one the axes play. Follows the focused voices.',
    inputSchema: schema({ dimension: { type: 'string' } }, ['dimension']),
    precheck: onVoice((v, a) => {
      const list = v.dims.list();
      return list.length && !list.some((d) => d.id === a.dimension) ? refuse('unknownDimension') : ok;
    }),
    execute: (args) => {
      must(args).dims.setActive(args.dimension as string);
      broadcastAction(gangId(args), 'dims', 'setActive', [args.dimension]);
    },
  },
  {
    name: 'view.openPanel',
    kind: 'mutation',
    description: 'Open an interaction panel (the axes, Cosmic LFO, sensors…). Follows the focused voices.',
    inputSchema: schema({ panel: { type: 'string' } }, ['panel']),
    precheck: onVoice((v, a) => {
      const list = v.panels.list();
      return list.length && !list.some((p) => p.id === a.panel) ? refuse('unknownPanel') : ok;
    }),
    execute: (args) => {
      must(args).panels.activate(args.panel as string);
      broadcastAction(gangId(args), 'panels', 'activate', [args.panel]);
    },
  },
  {
    name: 'view.focusCamera',
    kind: 'mutation',
    description: "What the voice's camera orbits: its world, its moon, or its star system (the world when it shows no star).",
    inputSchema: schema({ focus: { type: 'string', enum: ['world', 'moon', 'star'] } }, ['focus']),
    precheck: onVoice((v, args) => {
      if (!v.camera.available()) return refuse('noScene');
      // Play offers no Moon or Star the Orbiter doesn't have.
      return offersBody(v.modules.bodyDimensions?.(), args.focus as CameraFocus) ? ok : refuse('noBody');
    }),
    execute: (args) => must(args).camera.setFocus(args.focus as CameraFocus),
  },

  // ── sensors ───────────────────────────────────────────────────────────────
  {
    name: 'sensors.setEnabled',
    kind: 'mutation',
    description: "Let the device's motion drive an axis of this voice (on) or not (off), on the dimension it is playing or on `dimension` (a Moon or Star one, `moon:II`). Never follows the focused voices: each voice has its own switch.",
    inputSchema: schema({ axis: AXIS_ARG, on: { type: 'boolean' }, dimension: { type: 'string', enum: [...BUS_DIMENSION_IDS] } }, ['axis', 'on']),
    precheck: sensorsThere,
    execute: (args) => must(args).sensors.setEnabled(args.axis as string, args.on as boolean, args.dimension as string | undefined),
  },
  {
    name: 'sensors.calibrate',
    kind: 'mutation',
    description: "Take the device's current position as the axes' rest.",
    inputSchema: schema(),
    precheck: onVoice((v) => (v.sensors.available('x') ? ok : refuse('sensorsUnavailable'))),
    execute: (args) => must(args).sensors.calibrate(),
  },

  // ── Notes ─────────────────────────────────────────────────────────────────
  // Notes are played, not ganged: a note plays one Orbiter's dimension, whatever else is focused.
  {
    name: 'note.play',
    kind: 'mutation',
    description:
      "Play a note on the instrument at the head of a dimension (the voice's focused dimension when left out). With `duration` (seconds) it ends on its own; without, it holds until `note.release`. Returns `{ id, voice, dimension }`.",
    inputSchema: schema(
      {
        dimension: { type: 'string' },
        pitch: { type: 'integer', minimum: 0, maximum: 127 },
        velocity: { type: 'number', minimum: 0, maximum: 1 },
        duration: SEC_ARG,
      },
      ['pitch', 'velocity'],
    ),
    precheck: onVoice((v, a) => {
      const list = v.dims.list();
      if (a.dimension && list.length && !list.some((d) => d.id === a.dimension)) return refuse('unknownDimension');
      return noteDestination(noteRequest(a)) ? ok : refuse('noNotesInstrument');
    }),
    execute: (args) => {
      const played = playNote({ ...noteRequest(args), pitch: args.pitch as number, velocity: args.velocity as number, duration: args.duration as number | undefined });
      return played && { ...played, voice: capabilityVoice(played.voice) };
    },
  },
  {
    name: 'note.release',
    kind: 'mutation',
    description: 'End a note `note.play` started, by its id. Returns `{ released }`: false when it had already ended.',
    inputSchema: schema({ id: { type: 'string' } }, ['id']),
    precheck: () => ok,
    execute: (args) => ({ released: releaseNote(args.id as string) }),
  },
  {
    name: 'notes.panic',
    kind: 'mutation',
    description: 'Silence every note, from every source (MIDI, the keys, capability calls), in every Orbiter.',
    inputSchema: schema(),
    precheck: () => ok,
    execute: () => panicNotes(),
  },

  // ── MIDI ──────────────────────────────────────────────────────────────────
  {
    name: 'midi.toggleLearn',
    kind: 'mutation',
    description: 'Enter or leave MIDI learn (turns Web MIDI on the first time, which asks the browser). Returns `{ started }`, the promise of the toggle.',
    inputSchema: schema(),
    precheck: onVoice((v) => (v.midi.available || inGesture() ? ok : refuse('needsGesture'))),
    // Synchronous on purpose: the first toggle asks the browser for MIDI, which it grants only inside
    // the click that asked. So it runs through `invokeSync` and hands the promise back wrapped.
    execute: (args) => ({ started: must(args).midi.toggleLearnMode() }),
  },
  {
    name: 'midi.exitLearn',
    kind: 'mutation',
    description: 'Leave MIDI learn.',
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => must(args).midi.exitLearnMode(),
  },
  {
    name: 'midi.loadMappings',
    kind: 'mutation',
    description: "Replace an orbiter's or a collection's saved MIDI mappings with a copy of another's, and play by what was saved (on a failure too: copy first, then clear, so nothing is ever left empty).",
    inputSchema: schema({
      scope: { type: 'string', enum: ['orbiter', 'collection'] },
      sourceBindings: { type: 'object' },
      targetEntityId: { type: 'string' },
      targetParamIds: { type: 'array', items: { type: 'string' } },
    }, ['scope', 'sourceBindings', 'targetEntityId', 'targetParamIds']),
    precheck: onVoice(),
    execute: async (args) => {
      const midi = must(args).midi;
      try {
        await midi.replaceMappings(args as unknown as Parameters<EngineMidi['replaceMappings']>[0]);
      } finally {
        // Best effort: a failed refresh only delays the live mappings, it never turns a load into an error.
        await midi.reloadPersistedMappings().catch(() => {});
      }
    },
  },
];

// ── automation lanes ──────────────────────────────────────────────────────────────────────────────

const CONTROL_ARG: JsonSchema = { type: 'string', enum: [...AUTOMATION_ADDRESSES] };
const LANE_ARG: JsonSchema = {
  type: ['object', 'null'],
  required: ['keyframes'],
  properties: {
    keyframes: {
      type: 'array',
      items: { type: 'object', required: ['t', 'value'], properties: { t: { type: 'number', minimum: 0 }, value: { type: 'number', minimum: 0, maximum: 1 }, curve: { type: 'number' } } },
    },
    shape: { type: 'string', enum: ['line', 'step'] },
    linked: { type: 'boolean' },
    lengthBeats: { type: 'number', minimum: 0.25 },
  },
};
/** The dimension an automation action names, else the active one. */
/** Every Solo (or Mute) of the running mix, each Channel with its voice ids, then each body's in the Main mix. */
function voiceSwitches(voice: PlayVoice, kind: MixSwitchKind): (MixSwitchState & { engineId?: string; slotId?: string })[] {
  const chains = voice.modules.getChains();
  const mixer = voice.modules.getMixer();
  const world = voice.dims.list().map((d) => d.id);
  return (['world', 'moon'] as const).flatMap((body) => [
    ...DIMENSION_IDS.flatMap((dimension, i) => {
      const engineId = body === 'world' ? world[i] : busDimensionId('moon', dimension);
      const channel = engineId ? chains[engineId]?.find(isChannel) : undefined;
      return channel && engineId ? [{ body, dimension, engineId, slotId: channel.slotId, on: channel.params?.[kind] === 'on' }] : [];
    }),
    { body, on: mixer[mixerSwitchKey(body, kind)] === 'on' },
  ]);
}

const laneDimension = (voice: PlayVoice, args: Args): string | null => (args.dimension as string | undefined) ?? voice.dims.active();

DESCRIPTORS.push(
  {
    name: 'automation.setLane',
    kind: 'mutation',
    description: "Set one automation lane of a dimension (the active one when none is given): the moves of an axis or a toggle, as keyframes in beats with values 0 … 1; null clears it. Mode `preview` while a drag draws it; a commit is one undo step. In a room it travels to everyone, and false says the room refused it.",
    inputSchema: schema({ dimension: DIMENSION_ARG, control: CONTROL_ARG, lane: LANE_ARG }, ['control', 'lane']),
    reversible: true,
    precheck: onVoice((v, a) => (laneDimension(v, a) ? ok : refuse('noDimension'))),
    execute: (args, _ctx, meta) => {
      const voice = must(args);
      const lane = args.lane === null ? null : fitLane(args.lane);
      if (args.lane !== null && !lane) return false;
      const dimension = laneDimension(voice, args)!;
      const control = args.control as AutomationAddress;
      return undoable(args, { kind: 'lanes', dimension, addresses: [control] }, meta, () =>
        voice.modules.setAutomationLane(dimension, control, lane, { held: meta.mode === 'preview' }));
    },
  },
  {
    name: 'clip.edit',
    kind: 'mutation',
    description: "Set a clip of a dimension's clip set (the active dimension when none is given; the clip at `place` 0 … 15, else the playing one, else the first there is): its notes, in beats, and its loop; a clip with no notes stays an (empty) clip, only null empties its place (an empty place stops the lane). Mode `preview` while a drag moves it; a commit is one undo step. In a room it travels to everyone, and false says the room refused it.",
    inputSchema: schema({ dimension: DIMENSION_ARG, clip: { type: ['object', 'null'] }, place: { type: 'integer', minimum: 0, maximum: CLIP_PLACES - 1 } }, ['clip']),
    reversible: true,
    precheck: onVoice((v, a) => (laneDimension(v, a) ? ok : refuse('noDimension'))),
    execute: (args, _ctx, meta) => {
      const voice = must(args);
      // The UI's clip is the editor's model already; another caller's is fitted (an empty one stays an empty clip: only null empties the place).
      const clip = args.clip === null ? null : meta.source === 'ui' ? args.clip as Clip : fitClip(args.clip);
      const dimension = laneDimension(voice, args)!;
      // The place is named once, so its undo goes back to the same clip whatever plays by then.
      // Unnamed: the clip picked to edit, else the set's edit place (the playing one).
      const place = typeof args.place === 'number' ? args.place : voice.modules.getOpenClip(dimension) ?? editPlaceOf(voice.modules.getClips(dimension));
      return undoable(args, { kind: 'clip', dimension, place }, meta, () =>
        voice.modules.editClip(dimension, clip, { held: meta.mode === 'preview', place, given: args.clip as object | null ?? undefined }));
    },
  },
  {
    name: 'clip.setPlaces',
    kind: 'mutation',
    description: "Set every place of some World dimensions' clip sets at once, as the clip grid does (clips moved or copied between places and dimensions, removed, a scene row gone): `sets` is [{ dimension, clips: [clip | null, …] }] (clips[0] is clip 1, at most 16, each as clip.edit takes it with its name and start; null is an empty place). What plays goes on playing its clip wherever it now stands, and stops when no place holds it. One undo step over all of them. In a room it travels to everyone, and false says the room refused it.",
    inputSchema: schema({
      sets: { type: 'array', minItems: 1, items: { type: 'object', required: ['dimension', 'clips'], properties: { dimension: DIMENSION_ARG, clips: { type: 'array', maxItems: CLIP_PLACES, items: { type: ['object', 'null'] } } } } },
    }, ['sets']),
    reversible: true,
    precheck: onVoice((v, a) => {
      const sets = a.sets as { dimension?: unknown }[];
      return sets.every((set) => typeof set.dimension === 'string' && laneDimension(v, { dimension: set.dimension })) ? ok : refuse('noDimension');
    }),
    execute: (args, _ctx, meta) => {
      const voice = must(args);
      // The UI's clips are the grid's model already; another caller's are fitted, and one that fits
      // no clip refuses the edit (it never empties a place by mistake).
      let fits = true;
      const sets = (args.sets as { dimension: string; clips: unknown[] }[]).map(({ dimension, clips }) => ({
        dimensionId: laneDimension(voice, { dimension })!,
        clips: clips.map((clip): NoteClip | null => {
          if (clip === null) return null;
          const fitted = meta.source === 'ui' ? clip as NoteClip : fitClip(clip);
          if (!fitted) fits = false;
          return fitted;
        }),
      }));
      if (!fits) return false;
      const dimensions = [...new Set(sets.map((set) => set.dimensionId))];
      return undoable(args, { kind: 'clips', dimensions }, meta, () => voice.modules.setClipSets(sets));
    },
  },
  {
    name: 'slot.edit',
    kind: 'mutation',
    description: "Edit a module of a dimension (the active one when none is given) while it plays, by its slot id: its `values`, its `pattern` (a Step or Drum Sequencer's), a Drum Sequencer's `beats` that changed. Mode `preview` while a knob is held; a commit of its pattern or values is one undo step. In a room it travels to everyone, and false says the room refused it (or another hand is on the value).",
    inputSchema: schema({ dimension: DIMENSION_ARG, slot: { type: 'string' }, edit: { type: 'object' } }, ['slot', 'edit']),
    reversible: true,
    precheck: onVoice((v, a) => {
      const dimension = laneDimension(v, a);
      if (!dimension) return refuse('noDimension');
      return v.modules.getChains()[dimension]?.some((s) => s.slotId === a.slot) ? ok : refuse('unknownSlot');
    }),
    execute: (args, _ctx, meta) => {
      const voice = must(args);
      const dimension = laneDimension(voice, args)!;
      const slot = voice.modules.getChains()[dimension]!.find((s) => s.slotId === args.slot)!;
      // The UI's edit is the module's model already; another caller's is fitted.
      const edit = meta.source === 'ui' ? args.edit as SlotEdit : fitSlotEdit(slot.moduleId, MODULE_CATALOG.get(slot.moduleId)?.manifest, args.edit);
      if (!edit) return false;
      const write = () => voice.modules.editSlot(dimension, slot.slotId, edit, { held: meta.mode === 'preview' });
      const piece = slotPiece(dimension, slot.slotId, edit);
      return piece ? undoable(args, piece, meta, write) : write();
    },
  },
  {
    name: 'mixer.set',
    kind: 'mutation',
    description: "Set one of the Main mix values (the Orbiter's, with or without a Star) while it plays: a body's level (`worldLevel`, `moonLevel`, in dB) or its Mute or Solo (`worldMute`, `worldSolo`, `moonMute`, `moonSolo`: off / on). For the session: the Studio saves the stored mix. Mode `preview` while a knob is held; a commit is one undo step. A Star axis that drives the value moves it again with its next move.",
    inputSchema: schema({ key: { type: 'string', enum: [...STAR_MIXER_PARAMS] }, value: { type: ['number', 'string'] } }, ['key', 'value']),
    reversible: true,
    precheck: onVoice((v, a) => {
      // The Main mix is the Orbiter's; the Moon's values wait for a Moon.
      if (typeof a.key === 'string' && isMoonMixerParam(a.key) && !offersBody(v.modules.bodyDimensions?.(), 'moon')) return refuse('noMoon');
      const refused = typeof a.key === 'string' && isOneOf(STAR_MIXER_PARAMS, a.key) ? mixerValueRefusal(a.key, a.value) : 'unknownParameter';
      return refused ? refuse(refused) : ok;
    }),
    execute: (args, _ctx, meta) => {
      const voice = must(args);
      // As its precheck let through.
      const key = args.key as StarMixerParam;
      const value = args.value as MixerValues[StarMixerParam];
      return undoable(args, { kind: 'mixer', keys: [key] }, meta, () => {
        voice.modules.setMixerParam(key, value);
        return true;
      });
    },
  },
  {
    name: 'mix.setSwitch',
    kind: 'mutation',
    description: "Set a Solo or a Mute (`kind`) while it plays: a World or Moon dimension's Channel's (`dimension`, I · II · III), or, without one, the body's in the Main mix. `only` true also turns every other switch of that kind off, Channels and Main mix alike (⌘-click): on, it is the only one left on; off, none is. For the session; one undo step.",
    inputSchema: schema({
      kind: { type: 'string', enum: [...MIX_SWITCH_KINDS] },
      body: { type: 'string', enum: ['world', 'moon'] },
      dimension: { type: 'string', enum: [...DIMENSION_IDS] },
      on: { type: 'boolean' },
      only: { type: 'boolean' },
    }, ['kind', 'body', 'on']),
    reversible: true,
    precheck: onVoice((v, a) => {
      if (!a.dimension) return ok;
      return voiceSwitches(v, a.kind as MixSwitchKind).some((s) => s.body === a.body && s.dimension === a.dimension) ? ok : refuse('unknownSlot');
    }),
    execute: (args, _ctx, meta) => {
      const voice = must(args);
      const kind = args.kind as MixSwitchKind;
      const states = voiceSwitches(voice, kind);
      const pressed = { body: args.body as 'world' | 'moon', ...(args.dimension ? { dimension: args.dimension as MixSwitchState['dimension'] } : {}) };
      const writes = mixSwitchWrites(states, pressed, args.on === true, args.only === true) as typeof states;
      if (!writes.length) return true;
      const channels = writes.filter((w) => w.engineId && w.slotId);
      const mixer = writes.filter((w) => !w.dimension).map((w) => mixerSwitchKey(w.body, kind));
      const piece: PlayPiece = { kind: 'switches', key: kind, slots: channels.map((w) => ({ dimension: w.engineId!, slot: w.slotId! })), mixer };
      return undoable(args, piece, meta, () => {
        // The Channels first: refused all (a room's), the mix stays as it was too.
        const landed = channels.map((w) => voice.modules.editSlot(w.engineId!, w.slotId!, { values: { [kind]: w.on ? 'on' : 'off' } }));
        if (landed.length && !landed.some(Boolean)) return false;
        for (const w of writes) if (!w.dimension) voice.modules.setMixerParam(mixerSwitchKey(w.body, kind), w.on ? 'on' : 'off');
        return true;
      });
    },
  },
  {
    name: 'rec.set',
    kind: 'mutation',
    description: "Turn REC on or off for the voice. It records musical and control data, never sound: while it is on and the transport runs, each armed module records (notes into its dimension's playing clip, hits into a Drum Sequencer's beat, notes into a Step Sequencer's nearest steps, the axes and toggles a hand moves into their envelopes), added to what is there at the time played. Turned on with nothing armed, it arms the module shown (else the active dimension's envelopes). Off ends the take: what it wrote is one undo step. Each player's own. False: the room refused it.",
    inputSchema: schema({ on: { type: 'boolean' } }, ['on']),
    precheck: onVoice((v, a) => (a.on !== true || v.modules.rec().arms.length || v.modules.rec().focus || laneDimension(v, {}) ? ok : refuse('noDimension'))),
    execute: (args) => {
      const voice = must(args);
      const { arms, focus } = voice.modules.rec();
      const implicit = args.on === true && !arms.length ? focus ?? { kind: 'envelopes' as const, dimensionId: laneDimension(voice, {})! } : null;
      if (implicit) voice.modules.armRec(implicit, true);
      // Off ends the take: every piece it wrote (clips, beats, lanes) commits, as one undo step.
      const setRec = () => voice.modules.setRec(args.on === true);
      const history = histories.get(args.voice ?? SOLE_VOICE);
      const done = args.on !== true && history ? history.group(setRec) : setRec();
      // Refused (a room's): the arm the player never chose goes again.
      if (!done && implicit) voice.modules.armRec(implicit, false);
      return done;
    },
  },
  {
    name: 'rec.arm',
    kind: 'mutation',
    description: "Arm a module of a dimension (the active one when none is given) to record when REC is on, or disarm it: `notes` (the playing clip) and `envelopes` (one dimension at a time) arm together, `drums` (a Drum Sequencer) and `steps` (a Step Sequencer: a played note lands in the nearest step) by their slot id. Each player's own, never saved.",
    inputSchema: schema({ kind: { type: 'string', enum: ['notes', 'envelopes', 'drums', 'steps'] }, dimension: DIMENSION_ARG, slot: { type: 'string' }, on: { type: 'boolean' } }, ['kind', 'on']),
    precheck: onVoice((v, a) => {
      if (!laneDimension(v, a)) return refuse('noDimension');
      return (a.kind !== 'drums' && a.kind !== 'steps') || v.modules.getChains()[laneDimension(v, a)!]?.some((s) => s.slotId === a.slot) ? ok : refuse('unknownSlot');
    }),
    execute: (args) => {
      const voice = must(args);
      const dimensionId = laneDimension(voice, args)!;
      const arm: RecArm = args.kind === 'drums' || args.kind === 'steps'
        ? { kind: args.kind, dimensionId, slotId: args.slot as string }
        : { kind: args.kind as 'notes' | 'envelopes', dimensionId };
      return voice.modules.armRec(arm, args.on === true);
    },
  },
  {
    name: 'rec.state',
    kind: 'query',
    description: "The voice's REC: whether it is on, the modules armed, and the one shown (what REC arms when nothing is).",
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => must(args).modules.rec(),
  },
  {
    name: 'automation.state',
    kind: 'query',
    description: "A dimension's automation lanes (the active one when none is given), by control, and which controls a REC take is writing.",
    inputSchema: schema({ dimension: DIMENSION_ARG }),
    precheck: onVoice(),
    execute: (args) => {
      const voice = must(args);
      const dimension = laneDimension(voice, args);
      return {
        dimension,
        lanes: dimension ? voice.modules.getAutomation(dimension) : {},
        recording: [...voice.modules.automationRecording()],
      };
    },
  },
);

// ── undo / redo ───────────────────────────────────────────────────────────────────────────────────

/** Precheck of a step back or forward: one to take, and in a room a player who may edit the voice. */
const historyStep = (can: 'canUndo' | 'canRedo'): Descriptor['precheck'] => onVoice((_v, a) => {
  if (!histories.get(a.voice ?? SOLE_VOICE)?.state()[can]) return refuse(can === 'canUndo' ? 'nothingToUndo' : 'nothingToRedo');
  return slotRoomLink()?.canEdit(a.voice ?? null) === false ? refuse('notAllowed') : ok;
});

DESCRIPTORS.push(
  {
    name: 'history.undo',
    kind: 'mutation',
    description: "Take back the voice's last undoable edit while playing (a lane drawn or recorded, the piano roll clip, a module's pattern or values, the loop range, the cue, the downbeat). In a room it is a new edit: refused ('notAllowed') where an edit would be. A step whose piece changed since (another player's edit) or whose module was removed is dropped, never written over it. False: nothing changed (refused at the write, or the step was dropped).",
    inputSchema: schema(),
    precheck: historyStep('canUndo'),
    execute: (args) => histories.get(args.voice ?? SOLE_VOICE)!.undo(),
  },
  {
    name: 'history.redo',
    kind: 'mutation',
    description: 'Make again the edit `history.undo` last took back, as an undo is made (refused the same way).',
    inputSchema: schema(),
    precheck: historyStep('canRedo'),
    execute: (args) => histories.get(args.voice ?? SOLE_VOICE)!.redo(),
  },
  {
    name: 'history.state',
    kind: 'query',
    description: "Whether the voice has an edit to take back (`canUndo`) and one to make again (`canRedo`).",
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => histories.get(args.voice ?? SOLE_VOICE)?.state() ?? { canUndo: false, canRedo: false },
  },
);

// ── reading state (what the assistant or a voice interface asks before it acts) ─────────────────────────

DESCRIPTORS.push(
  {
    name: 'transport.position',
    kind: 'query',
    description: "Where the voice's playhead is and how long its track is, in seconds.",
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => {
      const data = must(args).waveformData;
      return { sec: data.getPositionSec(), durationSec: data.getDurationSec() };
    },
  },
  {
    name: 'loop.state',
    kind: 'query',
    description: "Whether the voice loops, and the loop range in seconds (null when none is set).",
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => {
      const data = must(args).waveformData;
      return { active: data.isLoopActive(), range: data.getLoopRangeSec() };
    },
  },
  {
    name: 'axis.values',
    kind: 'query',
    description: "Where the voice's three axes are, in a dimension (the active one when none is given).",
    inputSchema: schema({ dimension: DIMENSION_ARG }),
    precheck: onVoice(),
    execute: (args) => {
      const params = must(args).params;
      const dimension = (args.dimension as string | undefined) ?? null;
      return Object.fromEntries(AXES.map((axis) => [axis, params.get(axis, dimension) ?? null]));
    },
  },
  {
    name: 'toggle.values',
    kind: 'query',
    description: "Which of the voice's X/Y/Z toggles are on, in a dimension (the active one when none is given), on a line of toggles (`line` 0–3, the first when omitted).",
    inputSchema: schema({ line: LINE_ARG, dimension: DIMENSION_ARG }),
    precheck: onVoice(),
    execute: (args) => {
      const params = must(args).params;
      const dimension = (args.dimension as string | undefined) ?? null;
      const line = (args.line as number | undefined) ?? 0;
      return Object.fromEntries(AXES.map((axis) => [axis, isToggleOn(params.get(toggleParam(axis, line), dimension))]));
    },
  },
  {
    name: 'dimension.list',
    kind: 'query',
    description: "The voice's dimensions and which one is active.",
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => {
      const dims = must(args).dims;
      return { active: dims.active(), dimensions: dims.list() };
    },
  },
  {
    name: 'panel.list',
    kind: 'query',
    description: 'The interaction panels that can be opened, and which one is open.',
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => {
      const panels = must(args).panels;
      return { active: panels.active(), panels: panels.list() };
    },
  },
  {
    name: 'deck.state',
    kind: 'query',
    description: "The voice's deck: tempo, meter, downbeat, launch grid, warp, and whether its speed is locked.",
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => {
      const voice = must(args);
      return {
        ...voice.deck.read(),
        bpm: voice.waveformData.getTrackBpm(),
        meter: voice.waveformData.getMeterId(),
        gridMarkerSec: voice.waveformData.getGridMarkerSec(),
      };
    },
  },
  {
    name: 'sync.state',
    kind: 'query',
    description: 'Whether the voice follows the shared tempo, and how many others are in the session.',
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => {
      const sync = must(args).sync;
      return { on: sync.isEnabled(), peers: sync.peerCount(), inTab: sync.inTabSyncedCount() };
    },
  },
  {
    name: 'lfo.state',
    kind: 'query',
    description: "The voice's LFO bank: what each axis reads in the active dimension (its own LFO, '1x' … '3z': an axis has no input, dimension I's Y reads 1y; and whether its output is on), how many dimensions exist (those of the Orbiter's body with the most, World, Moon or Star; only their LFOs are on offer: 1 → 1x 1y 1z), and each of the nine LFOs (its rate in, the rate it runs at in Hz, its Shape and Depth). Every one of them is a parameter (`x-lfo-on`, `x-lfo-offset`; an LFO's `<axis>-lfo-rate-in|hz|beats|octave|shape|depth` in its own dimension), written with `param.set`.",
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => {
      const lfo = must(args).lfo;
      if (!lfo.available()) return null;
      return {
        axes: Object.fromEntries(AXES.map((axis) => [axis, { lfo: lfo.lfoOf(axis), on: lfo.isOn(axis) }])),
        dimensions: lfo.dimensions(),
        lfos: Object.fromEntries(LFO_IDS.map((id) => {
          const def = lfo.definition(id);
          return [id, { rateIn: def.rateIn, hz: lfo.rateHz(id), shape: def.shape, depth: def.depth }];
        })),
        rateIns: [...lfo.rateIns()],
      };
    },
  },
  {
    name: 'lfo.kick',
    kind: 'mutation',
    description: "One of the voice's nine LFOs (`lfo`: '1x' … '3z') an octave down (`step` −1, ×½) or up (1, ×2): on a body of the World its octave from the body's own rate, on Hz its Hz. Nothing on Beats. Each focused voice steps its own LFO from its own rate.",
    inputSchema: schema({ lfo: { type: 'string', enum: [...LFO_IDS] }, step: { type: 'integer', enum: [-1, 1] } }, ['lfo', 'step']),
    precheck: onVoice(),
    execute: (args) => {
      must(args).lfo.kick(args.lfo as LfoId, args.step as -1 | 1);
      broadcastAction(gangId(args), 'lfo', 'kick', [args.lfo, args.step]);
    },
  },
  {
    name: 'lfo.setRateIn',
    kind: 'mutation',
    description: "Where one of the voice's nine LFOs (`lfo`: '1x' … '3z') takes its rate from (`rateIn`: 'hz', 'beats' or a body of the World). To Hz it keeps the rate it runs at; to a body it starts at the body's own rate. Each focused voice moves its own LFO.",
    inputSchema: schema({ lfo: { type: 'string', enum: [...LFO_IDS] }, rateIn: { type: 'string', enum: [...LFO_RATE_INS] } }, ['lfo', 'rateIn']),
    precheck: onVoice(),
    execute: (args) => {
      must(args).lfo.setRateIn(args.lfo as LfoId, args.rateIn as LfoRateIn);
      broadcastAction(gangId(args), 'lfo', 'setRateIn', [args.lfo, args.rateIn]);
    },
  },
  {
    name: 'sensors.state',
    kind: 'query',
    description: "Each axis's sensor switch (on, and what drives it) on the dimension the voice is playing, or on `dimension` (a Moon or Star one, `moon:II`), and whether a device is connected.",
    inputSchema: schema({ dimension: { type: 'string', enum: [...BUS_DIMENSION_IDS] } }),
    precheck: onVoice(),
    execute: (args) => {
      const voice = must(args);
      const dimension = args.dimension as string | undefined;
      return {
        connected: voice.connection.isConnected(),
        paired: voice.connection.hasPaired(),
        axes: Object.fromEntries(AXES.map((axis) => [axis, voice.sensors.available(axis)
          ? { on: voice.sensors.isEnabled(axis, dimension), driver: voice.sensors.driver(axis, dimension) }
          : null])),
      };
    },
  },
  {
    name: 'sensors.pairing',
    kind: 'query',
    description: 'The device pairing in progress: the QR link to open on the phone, and the devices already paired (null when pairing is closed).',
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => {
      const pairing = must(args).connection.pairing.current();
      return pairing && {
        view: pairing.view,
        link: pairing.pairingInfo,
        devices: pairing.sources.map((s) => ({ id: s.sourceId, label: s.label ?? null })),
      };
    },
  },
  {
    name: 'view.state',
    kind: 'query',
    description: 'The tooltips and performance-mode preferences.',
    inputSchema: { type: 'object' },
    execute: () => ({ tooltips: isControlTooltipsEnabled(), performanceMode: isPerformanceModeEnabled() }),
  },

  // ── sensor pairing ────────────────────────────────────────────────────────
  {
    name: 'sensors.connect',
    kind: 'mutation',
    description: "Start pairing a phone as the voice's motion sensor (or open the connected device's menu).",
    inputSchema: schema(),
    precheck: onVoice((v) => (v.connection.available() ? ok : refuse('sensorsUnavailable'))),
    execute: (args) => must(args).connection.openConnect(),
  },
  {
    name: 'sensors.useDevice',
    kind: 'mutation',
    description: 'While pairing, use a device that is already paired (its id from `sensors.pairing`).',
    inputSchema: schema({ device: { type: 'string' } }, ['device']),
    precheck: onVoice((v, a) => {
      const pairing = v.connection.pairing.current();
      if (!pairing) return refuse('notPairing');
      return pairing.sources.some((s) => s.sourceId === a.device) ? ok : refuse('unknownDevice');
    }),
    execute: (args) => {
      const pairing = must(args).connection.pairing;
      const source = pairing.current()!.sources.find((s) => s.sourceId === args.device)!;
      pairing.useConnectedSource(source);
    },
  },
  {
    name: 'sensors.pairNew',
    kind: 'mutation',
    description: 'While pairing, pair a new device instead (shows its QR code).',
    inputSchema: schema(),
    precheck: onVoice((v) => (v.connection.pairing.current() ? ok : refuse('notPairing'))),
    execute: (args) => {
      const pairing = must(args).connection.pairing;
      pairing.connectNewDevice(pairing.current()?.reconnect ?? false);
    },
  },
  {
    name: 'sensors.closePairing',
    kind: 'mutation',
    description: 'Close the pairing dialog.',
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => must(args).connection.pairing.close(),
  },

  // ── the More menu and Record ──────────────────────────────────────────────
  {
    name: 'view.fullscreen',
    kind: 'mutation',
    description: "Enter or leave fullscreen with the voice filling the screen. The browser allows it only inside a click or tap ('needsGesture' otherwise).",
    inputSchema: schema(),
    precheck: needsGesture,
    execute: (args) => { void toggleFullscreen(must(args).tile); },
  },
  {
    name: 'view.share',
    kind: 'mutation',
    description: "Copy the link to the voice's track, or to its Orbiter when it plays on its own. The browser allows the copy only inside a click or tap ('needsGesture' otherwise).",
    inputSchema: schema(),
    precheck: needsGesture,
    execute: (args) => { const { info } = must(args); shareTrack(info.trackId(), info.orbiterId()); },
  },
  {
    name: 'view.setTooltips',
    kind: 'mutation',
    description: "Show the controls' tooltips (on) or not (off).",
    inputSchema: { type: 'object', required: ['on'], properties: { on: { type: 'boolean' } } },
    execute: (args) => setControlTooltipsEnabled(args.on as boolean),
  },
  {
    name: 'view.setPerformanceMode',
    kind: 'mutation',
    description: 'Performance mode: fewer visual effects so the audio has the device to itself.',
    inputSchema: { type: 'object', required: ['on'], properties: { on: { type: 'boolean' } } },
    execute: (args) => setPerformanceModeEnabled(args.on as boolean),
  },
  {
    name: 'capture.open',
    kind: 'mutation',
    description: 'Open the screen capture dialog for the voice: a video of the Orbiter with its sound, in a new window (choosing the format; the capture starts from the dialog). Not REC, which records notes and control moves.',
    inputSchema: schema(),
    precheck: onVoice(),
    execute: (args) => openCaptureDialog(args.voice ?? null),
  },
);

let registry: CapabilityRegistry<Record<string, unknown>> | null = null;

/** The realm's play registry (built on first use). */
export function playRegistry(): CapabilityRegistry<Record<string, unknown>> {
  if (!registry) registry = createCapabilityRegistry<Record<string, unknown>>().registerAll(DESCRIPTORS as CapabilityDescriptor[]);
  return registry;
}

/** For the UI a refusal (bad input, a failed precheck, not available) is an answer, not a failure:
 *  the control does nothing, as it always has. The assistant calling the registry gets the error. */
const refused = (error: unknown) =>
  error instanceof PrecheckError || error instanceof UnavailableError || error instanceof ValidationError;

/** Run a play action for the UI: a refusal returns undefined, anything else throws. */
export function runPlay(name: string, args: Args, mode: InvokeMeta['mode'] = 'commit'): unknown {
  const started = PERF_BUILD ? performance.now() : 0;
  try {
    return playRegistry().invokeSync(name, args, { source: 'ui', mode });
  } catch (error) {
    if (refused(error)) return undefined;
    throw error;
  } finally {
    if (PERF_BUILD) {
      perfCount('play.invoke');
      perfSample('play.invoke.ms', performance.now() - started);
    }
  }
}

/** The async form, for the actions that wait (MIDI learn, loading mappings, unlocking speed). */
export async function runPlayAsync(name: string, args: Args): Promise<unknown> {
  try {
    return await playRegistry().invoke(name, args, { source: 'ui', mode: 'commit' });
  } catch (error) {
    if (refused(error)) return undefined;
    throw error;
  }
}

/** The async form that lets every failure through, refusals included (loading mappings). */
export function runPlayAsyncStrict(name: string, args: Args): Promise<unknown> {
  return playRegistry().invoke(name, args, { source: 'ui', mode: 'commit' });
}
