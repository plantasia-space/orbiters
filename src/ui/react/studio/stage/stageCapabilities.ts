/**
 * @file src/ui/react/studio/stage/stageCapabilities.ts
 * @description The Studio stage's capabilities, registered by the studio session: picking a body,
 * a dimension and an axis (view state the drawer follows),
 * editing what an axis drives (`rack.addAxisMapping`, `rack.editAxisMapping`,
 * `rack.removeAxisMapping`, or a dimension's whole list at once with `rack.setAxisMappings`) and
 * editing a dimension's sound rack (`rack.addModule`, `rack.removeModule`, `rack.moveModule`,
 * `rack.replaceModule`, `rack.setModuleParam`) and a body's dimensions and their wiring
 * (`rack.setDimensionEnabled`, `rack.setRouting`), and how play shows each sound module
 * (`visual.setPanel`), all reversible document edits. The World's voice
 * plays what they leave in the rack (RackVoiceSync).
 *
 * A rack edit that leaves a mapping nothing to drive takes it along in the same edit
 * (`mappingsAfterRackEdit`), so one undo brings back both.
 *
 * What a mapping may claim is decided here, at `precheck`, for every caller alike (the drawer, the
 * assistant, MCP): a live parameter of a module in the dimension's own racks (the Star also reaches its
 * mixer and the other bodies' axes), and one owner per parameter in the whole body.
 *
 * A knob turn (or a mapping's handle drag) is many `preview` calls and one `commit`. The turn's
 * first real move takes the undo step and the rest of the turn does not, so a whole turn undoes at
 * once. The session ends a turn
 * whenever the document is replaced or history moves (`endTurn`).
 */
import type { CapabilityDescriptor, InvokeMeta, JsonSchema } from 'plantasia.space-orchidea/capabilities';
import {
  DEFAULT_CURVE,
  MAX_TOGGLE_LINES,
  MAX_PANELS_ON,
  PANEL_SHOWS,
  panelsFull,
  MODULE_BYPASS,
  NAME_MAX_LENGTH,
  isChannel,
  RACK_ERRORS,
  STAR_MIXER,
  STAR_MIXER_PARAMS,
  isMoonMixerParam,
  TRANSPORT_SWITCHES,
  LFO_IDS,
  LFO_RATE_INS,
  LFO_HZ_MIN,
  LFO_HZ_MAX,
  LFO_MAX_OCTAVES,
  type AxisLfoRecord,
  type LfoDefinitionRecord,
  type LfoId,
  findCrossClaims,
  findDoubleClaims,
  findDoubleToggleClaims,
  findDoubleTransportClaims,
  mappingsAfterRackEdit,
  normalizeRack,
  normalizeClip,
  normalizeClipSet,
  clipSetNotes,
  editPlaceOf,
  editedClip,
  withClipAt,
  type NoteClipSet,
  normalizeSlotPattern,
  STEP_SEQUENCER_ID,
  MAX_DRUM_HITS,
  resolveAxisTarget,
  validateRack,
  DIMENSION_IDS,
  MAX_CLIP_NOTES,
  MAX_CLIP_SET_NOTES,
  MAX_CLIP_NAME,
  CLIP_PLACES,
  type AxisTarget as MappingTarget,
  type DevicePanel,
  type VisualInput,
  type VisualSlot,
  VISUAL_INPUTS,
  isOneOf,
  targetKindOf,
  type PanelShow,
  type RackBody as RecordBody,
  type RackIssue,
  type RackRecord,
} from '../../../../rack';
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { LFO_RATES } from '../../../../sync/lfoClock';
import { PITCH_CLASSES, SCALE_IDS } from '../../../../sync/tonality';
import { TEMPO_MAX_BPM, TEMPO_MIN_BPM } from '../../../../sync/tempoRange';
import { LAUNCH_GRID_NAMES } from '../../../../sync/launchGridNames';
import { SCENE_CATALOG } from '../../../../visual/scene/catalog';
import { tutorialSignal } from '../../../../utils/tutorialSignal';
import { SCENE_AMOUNT_KEY } from '../../../../visual/modules/schema';
import { parseInstrumentRef } from '../../../../audio/samples/sampleLibrary';
import { isMixerSwitch, mixerParam, mixerValueRefusal } from '../../../../audio/modules/starMixer';
import { fixedTargetOf } from '../../../../audio/modules/mappingTargets';
import { placedParams, placementParams } from '../../../../audio/modules/sections';
import { applyModulePreset } from '../../../../presets/preset';
import { moduleDefaultPreset } from '../../../../presets/presetLibrary';
import type { MixerValues } from '../../../../audio/mainBus';
import { MIX_SWITCH_KINDS, mixSwitchWrites, mixerSwitchKey, type MixSwitchKind, type MixSwitchTarget } from '../../../../audio/mixSwitches';
import { addProblemAt, effectsOnly, fitVoices, fitted, fixedProblem, noteChainProblem, playsTrack, removeProblem, replaceProblem, slotRange, withoutStrandedNotes } from '../rack/rackKinds';
import { enableProblem, enabledOf, routingFor, routingProblem, sameStages } from '../dimensions/routingPresets';
import { createLookCapabilities } from './lookCapabilities';
import { OPTIONAL_BODIES, emptyBody, withoutBody, type OptionalBody } from '../../../../rack/bodies';
import { findParam, isKitManifest, isMappable, isDrumsPlayerDefinition, mappingDefaults, notOfferedWords, offeredOn, paramFits, switchValues, valueFromText, type ModuleManifest, type NumberParam, type ParamValue } from '../../../../audio/modules/schema';

import {
  AXES,
  BODIES,
  DEFAULT_STAGE_SELECTION,
  DIMENSIONS,
  axisMappingsOf,
  mappingKey,
  toggleLinesOf,
  toggleMappingsOf,
  withAxisName,
  withToggle,
  axisLfoOf,
  lfoOf,
  withAxisLfo,
  withLfo,
  withPlay,
  type PlayChange,
  AXES_MODULE,
  bodyOf,
  mixerOf,
  withMixer,
  rackOf,
  rackSwitches,
  isFolded,
  newSlotId,
  withFolded,
  devicePanelOf,
  panelsOf,
  withPanels,
  autoVisualsOf,
  newVisualSlotId,
  suggestedVisual,
  visualRackFull,
  embeddedVisualOf,
  isEmbeddedVisual,
  ownVisualSlots,
  visualRackOf,
  withAutoVisuals,
  withVisualRack,
  withAxisMappings,
  withRack,
  withClips,
  clipsOf,
  type AxisKey,
  type AxisMapping,
  type BodyKey,
  type DimensionId,
  type Rack,
  type RackSlot,
  type StageSelection,
  type ToggleMapping,
  type ToggleMappings,
} from '../rack/stageRack';

interface StageHost {
  getRack: () => Rack;
  setRack: (rack: Rack) => void;
  getStage: () => StageSelection;
  setStage: (stage: StageSelection) => void;
  /** The document changed and wants saving. */
  markDirty: () => void;
  /** The mappings muted for a listen (`mappingKey`): the session's, never the Orbiter's. */
  getMuted: () => readonly string[];
  setMuted: (muted: readonly string[]) => void;
}

interface MappingsTarget {
  body: BodyKey;
  dimension: DimensionId;
  /** Each axis's mappings, the whole dimension at once: one edit, one undo step. */
  mappings: Record<AxisKey, AxisMapping[]>;
}

/** One mapping, named by the parameter it drives. */
interface MappingRef {
  body: BodyKey;
  dimension: DimensionId;
  module: string;
  parameter: string;
}

type MappingShape = Pick<AxisMapping, 'min' | 'equilibrium' | 'max' | 'curveLow' | 'curveHigh'>;

/** What a switch's mapping adds to the shape: where it flips, and which way. Meaningless on a number. */
interface SwitchShape {
  threshold?: number;
  inverse?: boolean;
}

interface AddTarget {
  body: BodyKey;
  dimension: DimensionId;
  axis: AxisKey;
  /** Where it starts; a module parameter's full range, at rest on its default, when left out. */
  mapping: { module: string; parameter: string } & Partial<MappingShape> & SwitchShape;
}

interface EditTarget extends MappingRef {
  edit: Partial<MappingShape> & SwitchShape;
}

interface RemoveTarget extends MappingRef {
  /** The value the parameter keeps once no axis drives it (where its axis left it). */
  value?: number;
}

/** A module slot of a dimension's sound rack. */
interface FoldTarget {
  body: BodyKey;
  dimension: DimensionId;
  /** A slot id, or AXES_MODULE. */
  module: string;
  folded: boolean;
}

interface SlotRef {
  body: BodyKey;
  dimension: DimensionId;
  slotId: string;
}

const CURVE_ARG: JsonSchema = { type: 'string', enum: ['lin', 'exp', 'log'] };
const SHAPE_PROPERTIES: Record<string, JsonSchema> = {
  min: { type: 'number' },
  equilibrium: { type: 'number' },
  max: { type: 'number' },
  curveLow: CURVE_ARG,
  curveHigh: CURVE_ARG,
  threshold: { type: 'number', minimum: 0, maximum: 1 },
  inverse: { type: 'boolean' },
};
const NAME_ARG: JsonSchema = { type: 'string', nullable: true, maxLength: NAME_MAX_LENGTH };
const LINE_ARG: JsonSchema = { type: 'integer', minimum: 0, maximum: MAX_TOGGLE_LINES - 1 };

const MAPPING_ARG: JsonSchema = {
  type: 'object',
  required: ['module', 'parameter', 'min', 'equilibrium', 'max'],
  properties: {
    module: { type: 'string', minLength: 1 },
    parameter: { type: 'string', minLength: 1 },
    ...SHAPE_PROPERTIES,
  },
};

/** A parameter's value by key, as `rack.setModuleParam` takes each one. */
const PARAM_VALUES_ARG: JsonSchema = { type: 'object', additionalProperties: { type: ['number', 'string'] } };

/** A piano-roll clip, as `normalizeClip` reads it (it clamps what is out of range). */
const CLIP_ARG: JsonSchema = {
  type: 'object',
  nullable: true,
  required: ['notes'],
  properties: {
    notes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['pitch', 'start', 'length'],
        properties: {
          id: { type: 'string' },
          pitch: { type: 'number' },
          start: { type: 'number' },
          length: { type: 'number' },
          velocity: { type: 'number' },
          release: { type: 'number' },
          chance: { type: 'number' },
          muted: { type: 'boolean' },
        },
      },
    },
    loopStart: { type: 'number' },
    loopLength: { type: 'number' },
    name: { type: 'string' },
    start: { type: 'number' },
  },
};

/** A dimension's clip set, as `normalizeClipSet` reads it. */
const CLIP_SET_ARG: JsonSchema = {
  type: 'object',
  required: ['clips', 'playing'],
  properties: {
    v: { type: 'integer' },
    clips: { type: 'array', items: CLIP_ARG },
    playing: { type: 'integer', nullable: true },
    next: { type: 'integer', nullable: true },
    at: { type: 'number' },
    launched: { type: 'object', required: ['at', 'start'], properties: { at: { type: 'number' }, start: { type: 'number' } } },
  },
};

/** A sequencer's content, as `normalizeSlotPattern` reads it: a Step Sequencer's stored patterns, or a Drum Sequencer's beats. */
const PATTERN_ARG: JsonSchema = {
  type: 'object',
  properties: {
    v: { type: 'integer' },
    patterns: {
      type: 'array',
      items: { type: 'object', nullable: true, required: ['values'], properties: { name: { type: 'string' }, values: PARAM_VALUES_ARG } },
    },
    beats: {
      type: 'array',
      items: {
        type: 'object',
        required: ['bars', 'hits'],
        properties: { name: { type: 'string' }, bars: { type: 'integer' }, hits: { type: 'array', items: { type: 'array', items: { type: 'number' } } } },
      },
    },
  },
};

const sameMappings = (a: Readonly<Record<AxisKey, readonly AxisMapping[]>>, b: Readonly<Record<AxisKey, readonly AxisMapping[]>>) =>
  AXES.every((axis) => JSON.stringify(a[axis]) === JSON.stringify(b[axis]));

/** The mappings as the rack keeps them: trimmed names, a curve on each half (linear unless said). */
const tidy = (mappings: Record<AxisKey, AxisMapping[]>): Record<AxisKey, AxisMapping[]> =>
  Object.fromEntries(AXES.map((axis) => [axis, (mappings[axis] ?? []).map((m) => ({
    // The mapping's own fields only: nothing else goes into the record.
    module: (m.module ?? '').trim(),
    parameter: (m.parameter ?? '').trim(),
    min: m.min,
    equilibrium: m.equilibrium,
    max: m.max,
    curveLow: m.curveLow ?? DEFAULT_CURVE,
    curveHigh: m.curveHigh ?? DEFAULT_CURVE,
    ...(typeof m.threshold === 'number' ? { threshold: m.threshold } : {}),
    ...(m.inverse ? { inverse: true as const } : {}),
  }))])) as Record<AxisKey, AxisMapping[]>;

/** A mapping names its slot and its parameter; the rack drops one that does not. */
const unnamed = (mappings: Record<AxisKey, AxisMapping[]>) => AXES.some((axis) => mappings[axis].some((m) => !m.module || !m.parameter));

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each descriptor takes its own argument shape, and a handler's args are contravariant: no narrower type lets them share one array
type Descriptor = CapabilityDescriptor<Record<string, unknown>, any>;

const BODY_ARG: JsonSchema = { type: 'string', enum: [...BODIES] };
const DIMENSION_ARG: JsonSchema = { type: 'string', enum: [...DIMENSIONS] };

/** `rack.setMixSwitch`'s target: a Solo or Mute set `on`, the others of its kind off with `only`. */
type MixSwitchArgs = MixSwitchTarget & { kind: MixSwitchKind; on: boolean; only?: boolean };
const AXIS_ARG: JsonSchema = { type: 'string', enum: [...AXES] };

const MAPPING_REF_PROPERTIES: Record<string, JsonSchema> = {
  body: BODY_ARG,
  dimension: DIMENSION_ARG,
  module: { type: 'string', minLength: 1 },
  parameter: { type: 'string', minLength: 1 },
};

const TOGGLE_REF_PROPERTIES: Record<string, JsonSchema> = {
  body: BODY_ARG,
  dimension: DIMENSION_ARG,
  axis: AXIS_ARG,
  line: LINE_ARG,
};

/** What a mapping may drive: a module's live parameter, one of the Star's fixed targets, or why neither. */
type Reach = {
  problem?: string;
  param?: NumberParam;
  /** A two-state switch (a live choice of two, a bypass): its [off, on] values. */
  switch?: readonly [ParamValue, ParamValue];
  /** The value of another of the slot's parameters (an enum's option), set or default. */
  optionOf?: (key: string) => ParamValue | undefined;
  fixed?: Exclude<MappingTarget, { kind: 'slot' | 'visual' }>;
};

/** Only a mapping's shape fields, and only those given: an edit never renames what it drives. */
const shapeOf = (edit: Partial<MappingShape>): Partial<MappingShape> =>
  Object.fromEntries((['min', 'equilibrium', 'max', 'curveLow', 'curveHigh'] as const)
    .filter((key) => edit?.[key] !== undefined).map((key) => [key, edit[key]]));

/** A mapping with an edit laid over it. A flip point stays inside the axis travel; no inverse is none stored. */
const edited = (m: AxisMapping, edit: Partial<MappingShape> & SwitchShape): AxisMapping => {
  const next: AxisMapping = { ...m, ...shapeOf(edit) };
  if (typeof edit.threshold === 'number') next.threshold = Math.min(1, Math.max(0, edit.threshold));
  if (edit.inverse !== undefined) {
    delete next.inverse;
    if (edit.inverse) next.inverse = true;
  }
  return next;
};

/** A toggle mapping with an edit laid over it: `inverse` false and `on` null leave nothing stored. */
const toggleEdited = (m: ToggleMapping, edit: { inverse?: boolean; on?: number | null }): ToggleMapping => {
  const next: ToggleMapping = { ...m };
  if (edit.inverse !== undefined) {
    delete next.inverse;
    if (edit.inverse) next.inverse = true;
  }
  if (edit.on !== undefined) {
    delete next.on;
    if (edit.on !== null) next.on = edit.on;
  }
  return next;
};

/** A name as the rack keeps it: trimmed, or none (named after what it drives). */
const nameOf = (name: string | null | undefined) => (typeof name === 'string' ? name.trim().slice(0, NAME_MAX_LENGTH).trim() : '') || null;

/** One toggle, named by its line and axis. */
interface ToggleRef {
  body: BodyKey;
  dimension: DimensionId;
  axis: AxisKey;
  /** Which line of toggles (the first when omitted). */
  line?: number;
}

/** One switch a toggle flips, named by its slot and its parameter (or `bypass`). */
interface SwitchRef {
  body: BodyKey;
  dimension: DimensionId;
  module: string;
  parameter: string;
}


/** A sound module's Panel: what to set of it (left out = as it is). */
interface PanelTarget extends SlotRef {
  on?: boolean;
  show?: PanelShow;
  /** Its embedded visual module's power, set in the same step (a module with one: the Granular). */
  scene?: boolean;
}

/** A Panel with what an edit sets laid over it. */
const panelAfter = (was: DevicePanel, { on, show }: PanelTarget): DevicePanel => ({ ...was, on: on ?? was.on, show: show ?? was.show });

/**
 * A visual slot: what to set of it (left out = as it is). `params` sets only the knobs it names;
 * `input` takes null for none.
 */
interface VisualTarget extends SlotRef {
  on?: boolean;
  params?: Record<string, number>;
  /** A module with a colour of its own (the Ring): `#rrggbb`, or null to follow the look's. */
  color?: string | null;
  input?: VisualInput | null;
  react?: number;
  stopped?: boolean;
}

/** Where a visual module with a colour of its own keeps it, among its slot's values. */
const VISUAL_COLOR_KEY = 'color';
const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** A visual slot's knob turn, keyed by its slot: one turn, one undo step. */
const visualTurn = ({ body, dimension, slotId }: SlotRef) => `visual:${body}.${dimension}.${slotId}`;

const isRef = (m: { module: string; parameter: string }, module: string, parameter: string) => m.module === module && m.parameter === parameter;

const SLOT_REF_PROPERTIES: Record<string, JsonSchema> = {
  body: BODY_ARG,
  dimension: DIMENSION_ARG,
  slotId: { type: 'string', minLength: 1 },
};

/** What an instrument plays, from its manifest: the one-track rule's question. */
export const resolvePlays = (id: string, version: string | null) => MODULE_CATALOG.resolve(id, version).definition?.manifest.plays ?? (MODULE_CATALOG.resolveKind(id, version) === 'instrument' ? 'track' : undefined);

/** What in the rack stops a release: the release gate (validateRack) with the catalogue's kinds. */
export function rackReleaseIssues(rack: Rack): RackIssue[] {
  return validateRack(rack as RackRecord, {
    resolveKind: (id, version) => MODULE_CATALOG.resolveKind(id, version),
    resolveDomain: (id, version) => MODULE_CATALOG.resolveDomain(id, version),
    resolveNotes: (id, version, params) => MODULE_CATALOG.resolveNotes(id, version, params),
    resolvePlays,
  }).errors;
}

/**
 * A module's knob turn, keyed by its slot: a screen point moves two parameters at once (an EQ band's
 * frequency and gain), and that drag is still one turn, one undo step.
 */
/**
 * A module as it arrives in a rack: with the default preset pinned for it in a published library,
 * else at its own defaults. A pinned preset that can't be read (made for a newer module), or that
 * does not fit where the module lands (`fits`), is passed over.
 */
function freshSlot(slotId: string, moduleId: string, body: BodyKey, dimension: DimensionId, fits?: (slot: RackSlot) => boolean, rack: readonly RackSlot[] = []): RackSlot {
  const definition = MODULE_CATALOG.get(moduleId)!;
  // On a Moon an effect starts fully wet, on a World half wet (audio effects standard §3); each LFO it
  // reads is its dimension's own.
  const n = DIMENSION_IDS.indexOf(dimension) + 1;
  const placement = placementParams(definition.manifest, body, n);
  // What the module wants explicit from the start (a Latent Generator's model, by the instrument it plays).
  const kit = rack.some((s) => isKitManifest(MODULE_CATALOG.get(s.moduleId)?.manifest));
  const start = definition.startValues?.({ kit }) ?? {};
  const slot: RackSlot = { slotId, moduleId, moduleVersion: definition.version, params: { ...placement, ...start } };
  const pinned = moduleDefaultPreset(moduleId);
  if (!pinned) return slot;
  try {
    const loaded = applyModulePreset(slot, pinned.preset.document as Parameters<typeof applyModulePreset>[1], MODULE_CATALOG, { library: pinned.library.id, id: pinned.preset.id });
    // A start value the preset doesn't set stays (a preset that names a model keeps its own).
    const opened = { ...loaded, params: placedParams(definition.manifest, body, { ...start, ...loaded.params }, n) };
    return !fits || fits(opened) ? opened : slot;
  } catch {
    return slot;
  }
}

const paramTurn = ({ body, dimension, slotId, turn }: SlotRef & { turn?: string }) => (turn ? takeTurn(turn) : `param:${body}.${dimension}.${slotId}`);
/** What `rack.setClip` edits: one place of a dimension's clip set (absent: the playing clip's). */
interface ClipTarget { body: BodyKey; dimension: DimensionId; clip: unknown; place?: number; turn?: string }
const placeOf = (set: NoteClipSet, target: ClipTarget): number => target.place ?? editPlaceOf(set);
/** A gesture on a dimension's clip (a note dragged, a lane drawn): one turn, one undo step. */
const clipTurn = ({ body, dimension, place, turn }: { body: BodyKey; dimension: DimensionId; place?: number; turn?: string }) => (turn ? takeTurn(turn) : `clip:${body}.${dimension}.${place ?? ''}`);
/** One gesture named across clips and sequencers (a REC take: its notes and its beats), one undo step. */
const takeTurn = (turn: string) => `take:${turn}`;
/** A clip set's gesture: its dimension's own, or one named across several (a scene launched in every lane: one step). */
const clipsTurn = ({ body, dimension, turn }: { body: BodyKey; dimension: DimensionId; turn?: string }) => (turn ? takeTurn(turn) : `clips:${body}.${dimension}`);
/** The set with `rack.setClip`'s edit in it, or null (no such place). */
function clipEdit(set: NoteClipSet, target: ClipTarget): NoteClipSet | null {
  const n = placeOf(set, target);
  if (!(Number.isInteger(n) && n >= 0 && n < CLIP_PLACES)) return null;
  const clip = target.clip === null ? null : normalizeClip(target.clip);
  if (!clip) return withClipAt(set, n, null);
  // A name or start the edit leaves out stays the place's.
  return withClipAt(set, n, editedClip(set, n, clip, target.clip as object));
}
const patternTurn = ({ body, dimension, slotId, turn }: SlotRef & { turn?: string }) => (turn ? takeTurn(turn) : `pattern:${body}.${dimension}.${slotId}`);

/** A module refused where its manifest's `bodies` leaves the body out, with the words why (`wrongBody:…`). */
const notOnBodyReason = (moduleId: string, body: BodyKey) =>
  `wrongBody:${notOfferedWords(MODULE_CATALOG.get(moduleId)?.manifest, body) ?? ''}`;

/** Where a move of the slot at `from` toward `index` lands: within its kind's place in the rack. */
const moveTarget = (slots: readonly RackSlot[], from: number, index: number) => {
  const rest = slots.filter((_, i) => i !== from);
  const [first, last] = slotRange(rest, slots[from].moduleId);
  return Math.min(Math.max(index, first), last);
};

/** A slot's parameter as it runs: the rack's value, else its module's default (the rack is sparse). */
const valueOf = (slot: RackSlot, key: string) =>
  slot.params[key] ?? findParam(MODULE_CATALOG.get(slot.moduleId)?.manifest, key)?.default;

export function createStageCapabilities({ getRack, setRack, getStage, setStage, markDirty, getMuted, setMuted }: StageHost) {
  /** The axis turn (or mapping edit) in progress (`body.dimension.axis`, `map:` for a mapping). */
  let turning: string | null = null;
  /** The look's own capabilities (look.*), registered with these. */
  const look = createLookCapabilities({ getRack, setRack, markDirty });

  /**
   * A mute goes with its mapping: once the rack holds no such mapping (removed, its module gone, an
   * undo), a parameter mapped again (a new module can take a freed slot id) starts heard.
   */
  const pruneMuted = () => {
    const muted = getMuted();
    if (!muted.length) return;
    const rack = getRack();
    const live = new Set(BODIES.flatMap((b) => bodyOf(rack, b)?.dimensions.flatMap((d) => AXES.flatMap((a) =>
      d.axes[a].mappings.map((m) => mappingKey({ body: b, dimension: d.id, module: m.module, parameter: m.parameter }))),
    ) ?? []));
    const kept = muted.filter((key) => live.has(key));
    if (kept.length !== muted.length) setMuted(kept);
  };

  const hasDimension = (body: BodyKey, dimension: DimensionId) => !!bodyOf(getRack(), body)?.dimensions.some((d) => d.id === dimension);

  /**
   * What `module.parameter` is to the dimension's axes: a live number parameter of a module in its
   * slots (its manifest entry), one of the Star's fixed targets (`fixed`), or why it cannot be.
   */
  const reach = (body: BodyKey, dimension: DimensionId, module: string, parameter: string): Reach => {
    const target = resolveAxisTarget(getRack() as RackRecord, body, dimension, module, parameter);
    if (!target) return { problem: 'unreachable' };
    // A visual slot: its knobs map like a sound module's.
    if (target.kind === 'visual') {
      const scene = target.slot;
      const manifest = SCENE_CATALOG.get(scene.moduleId)?.manifest as unknown as ModuleManifest | undefined;
      const param = findParam(manifest, parameter);
      if (!param) return { problem: 'unknownParameter' };
      if (!isMappable(param)) return { problem: 'notMappable' };
      return { param, optionOf: (key: string) => scene.params[key] ?? findParam(manifest, key)?.default };
    }
    // The Main mix's Solo and Mute: switches an axis flips past a point, as a module's.
    if (target.kind === 'mixer' && isMixerSwitch(parameter)) return { switch: ['off', 'on'] };
    if (target.kind !== 'slot') return { fixed: target };
    const manifest = MODULE_CATALOG.get(target.slot.moduleId)?.manifest;
    const param = findParam(manifest, parameter);
    // An axis drives live numbers over a range; a live choice of two (or a bypass) it flips past a point.
    // A structural parameter rebuilds the voice and a menu has no single "on": neither has an axis.
    if (!isMappable(param)) {
      const values = switchValues(manifest, parameter);
      if (!values) return { problem: param ? 'notMappable' : 'unknownParameter' };
      // The Channel has no bypass: it is always in.
      const slot = rackOf(getRack(), body, dimension).find((s) => s.slotId === target.slot.slotId);
      if (parameter === MODULE_BYPASS && isChannel(slot)) return { problem: 'fixedModule' };
      // A module this body doesn't take runs bypassed: nothing switches it on.
      if (parameter === MODULE_BYPASS && !offeredOn(manifest, body)) return { problem: 'wrongBody' };
      return { switch: values };
    }
    // What the slot's other parameters are set to (a filter's type), for a suggestion that depends on it.
    const params = rackOf(getRack(), body, dimension).find((slot) => slot.slotId === target.slot.slotId)?.params ?? {};
    return { param, optionOf: (key: string) => params[key] ?? findParam(manifest, key)?.default };
  };

  /**
   * Each mapping as the target it names reads it: a switch has its flip point (the middle where none was
   * given), a number none (a flip point or an `inverse` carried onto one means nothing and is dropped).
   * One that names nothing the dimension reaches is left as it came.
   */
  const withFlipPoints = (body: BodyKey, dimension: DimensionId, mappings: Record<AxisKey, AxisMapping[]>) =>
    Object.fromEntries(AXES.map((axis) => [axis, mappings[axis].map((m) => {
      const { problem, switch: flips } = reach(body, dimension, m.module, m.parameter);
      if (problem) return m;
      if (flips) return m.threshold === undefined ? { ...m, threshold: 0.5 } : m;
      const { threshold: _threshold, inverse: _inverse, ...number } = m;
      return number;
    })])) as Record<AxisKey, AxisMapping[]>;

  /**
   * One owner per parameter in the body: the claims the dimension would make with `mappings` that
   * another claim already owns (in it or in another of the body's dimensions). Claims the other
   * dimensions already break among themselves are not this edit's to answer for, and neither is a
   * double claim the record already holds (normalizeRack keeps them): only one this edit adds is.
   */
  const claimsTaken = (body: BodyKey, dimension: DimensionId, mappings: Record<AxisKey, readonly AxisMapping[]>) => {
    const rack = getRack();
    if (!bodyOf(rack, body)) return false;
    const doubled = (from: typeof rack) => {
      const counts = new Map<string, number>();
      for (const claim of findDoubleClaims(bodyOf(from, body) as unknown as RecordBody)) {
        if (claim.dimensionId !== dimension && claim.ownedBy.dimensionId !== dimension) continue;
        const id = `${claim.module}\u0000${claim.parameter}`;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      return counts;
    };
    const before = doubled(rack);
    const after = withAxisMappings(rack, body, dimension, mappings);
    if ([...doubled(after)].some(([id, n]) => n > (before.get(id) ?? 0))) return true;
    // A toggle already flips it: one driver of either kind.
    const crossed = (from: typeof rack) => findCrossClaims(bodyOf(from, body) as unknown as RecordBody).length;
    return crossed(after) > crossed(rack);
  };

  /** Replace the dimension's mappings, as one edit of the turn keyed `key` (`preview` keeps it open). */
  const applyMappings = (body: BodyKey, dimension: DimensionId, edit: Record<AxisKey, readonly AxisMapping[]>, key: string, meta: InvokeMeta) => {
    const next = withoutLoneFollowers(body, dimension, edit);
    if (turning !== key && sameMappings(axisMappingsOf(getRack(), body, dimension), next)) return;
    turning = meta?.mode === 'preview' ? key : null;
    setRack(withAxisMappings(getRack(), body, dimension, next));
    pruneMuted();
    if (!turning) markDirty();
  };

  /** The dimension's mappings with the one on `module.parameter` changed by `change` (null drops it). */
  const withMapping = ({ body, dimension, module, parameter }: MappingRef, change: (m: AxisMapping) => AxisMapping | null) => {
    const current = axisMappingsOf(getRack(), body, dimension);
    return Object.fromEntries(AXES.map((axis) => [axis, current[axis].flatMap((m) => {
      if (!isRef(m, module.trim(), parameter.trim())) return [m];
      const next = change(m);
      return next ? [next] : [];
    })])) as Record<AxisKey, AxisMapping[]>;
  };

  /** Names are matched trimmed, as an add (and the rack) stores them. */
  const mappingThere = ({ body, dimension, module, parameter }: MappingRef) => {
    const current = axisMappingsOf(getRack(), body, dimension);
    return AXES.some((axis) => current[axis].some((m) => isRef(m, module.trim(), parameter.trim())));
  };

  const slotThere = ({ body, dimension, slotId }: SlotRef) => rackOf(getRack(), body, dimension).some((slot) => slot.slotId === slotId);
  /** A device the Visual step shows: a sound slot, or the Main mix at the head of Star I. */
  const deviceThere = (target: SlotRef) => slotThere(target) || (target.body === 'star' && target.dimension === 'I' && target.slotId === STAR_MIXER);

  const visualSlotOf = ({ body, dimension, slotId }: SlotRef) => visualRackOf(getRack(), body, dimension).find((slot) => slot.slotId === slotId);

  /** Whether a sound slot's instrument gives a linked visual module its events (`link`: what it draws). */
  const offersLink = (slot: Pick<RackSlot, 'moduleId' | 'moduleVersion'>, link: string) => suggestedVisual(slot)?.manifest.link === link;

  /**
   * A visual module as it arrives in `dimension`: on, at its designed look (its defaults, nothing
   * stored), reacting to its body's group at its designed React; an embedded one linked to the
   * instrument it is part of (`linkTo`).
   */
  const visualOnArrival = (body: BodyKey, moduleId: string, slotId: string, linkTo?: string): VisualSlot => {
    const { manifest } = SCENE_CATALOG.get(moduleId)!;
    // Embedded: linked to its instrument, which it also remembers like a suggestion (its Amount follows that sound's first mapping).
    if (manifest.link && linkTo) return { slotId, moduleId, moduleVersion: manifest.version, on: true, params: {}, link: linkTo, suggestedBy: linkTo };
    return { slotId, moduleId, moduleVersion: manifest.version, on: true, params: {}, input: body, ...(manifest.react ? { react: manifest.react } : {}) };
  };

  /** The visual module embedded in a sound slot's module (the Granular's Grain disk), or null. */
  const embeddedOffer = ({ body, dimension, slotId }: SlotRef) => {
    const slot = rackOf(getRack(), body, dimension).find((s) => s.slotId === slotId);
    const suggested = slot && suggestedVisual(slot);
    return suggested?.manifest.link ? suggested : null;
  };

  /** The sound slot an embedded module may join: it offers the module's events and holds none yet. */
  const embedsIn = (body: BodyKey, dimension: DimensionId, moduleId: string, link: string | undefined) => {
    const wanted = SCENE_CATALOG.get(moduleId)?.manifest.link;
    const instrument = link === undefined ? undefined : rackOf(getRack(), body, dimension).find((slot) => slot.slotId === link);
    return !!wanted && !!instrument && offersLink(instrument, wanted) && !embeddedVisualOf(getRack(), body, dimension, link!);
  };

  /** A visual rack in its order: the modules of its own as given, the embedded ones after them. */
  const arranged = (own: readonly VisualSlot[], all: readonly VisualSlot[]) => [...own, ...all.filter((slot) => isEmbeddedVisual(slot))];

  /**
   * At the moment a sound module arrives. Its embedded visual module (the Granular's Grain disk) comes
   * with it, always: it is part of the module. Else Auto visuals: the visual module it suggests joins the same
   * dimension's visual rack and remembers the sound slot (`suggestedBy`). Nothing when the dimension's
   * Auto visuals is off, the module suggests none, its suggestion is already there, or the rack is full
   * (the suggestion then stays on the sound module's card). `remembered`: the visual slots that
   * remembered this sound slot before a replace; one that holds the module the new sound module suggests
   * too keeps its memory, and nothing is added (a Bitcrusher replaced by a Saturator keeps its one Lo-fi).
   */
  const visualOnArrivalOf = (body: BodyKey, dimension: DimensionId, slotId: string, remembered: readonly string[] = []) => {
    const rack = getRack();
    const slot = rackOf(rack, body, dimension).find((s) => s.slotId === slotId);
    const suggested = slot && suggestedVisual(slot);
    const visual = visualRackOf(rack, body, dimension);
    if (!suggested) return;
    if (suggested.manifest.link) {
      if (embeddedVisualOf(rack, body, dimension, slotId)) return;
      setRack(withVisualRack(rack, body, dimension, [...visual, visualOnArrival(body, suggested.manifest.id, newVisualSlotId(rack, body, dimension), slotId)]));
      return;
    }
    if (!autoVisualsOf(rack, body, dimension)) return;
    const kept = visual.find((v) => remembered.includes(v.slotId) && v.moduleId === suggested.manifest.id);
    if (kept) {
      setRack(withVisualRack(rack, body, dimension, visual.map((v) => (v === kept ? { ...v, suggestedBy: slotId } : v))));
      return;
    }
    if (visualRackFull(rack, body, dimension) || visual.some((v) => v.suggestedBy === slotId)) return;
    const added = { ...visualOnArrival(body, suggested.manifest.id, newVisualSlotId(rack, body, dimension), slotId), suggestedBy: slotId };
    setRack(withVisualRack(rack, body, dimension, [...visual, added]));
  };

  /**
   * The mappings with a sound module's suggested visual following its sound: the Amount of each visual
   * slot that remembers it (`suggestedBy`) on `axis`, at the visual module's designed sweep, while the
   * slot is on, its dimension's Auto visuals is on and its Amount follows no axis yet. Unchanged
   * otherwise (the author's removal or range is never undone by this; only a new sound mapping brings it).
   */
  const withVisualFollowing = (body: BodyKey, dimension: DimensionId, slotId: string, axis: AxisKey, mappings: Record<AxisKey, readonly AxisMapping[]>) => {
    if (!autoVisualsOf(getRack(), body, dimension)) return mappings;
    let next = mappings;
    for (const visual of visualRackOf(getRack(), body, dimension)) {
      const module = visual.slotId;
      if (visual.suggestedBy !== slotId || !visual.on || AXES.some((a) => next[a].some((m) => m.module === module && m.parameter === SCENE_AMOUNT_KEY))) continue;
      const follow = startOf(body, dimension, { module, parameter: SCENE_AMOUNT_KEY });
      if ('problem' in follow) continue;
      const added = { ...next, [axis]: [...next[axis], follow.mapping] };
      if (!claimsTaken(body, dimension, added)) next = added;
    }
    return next;
  };

  /**
   * `next` without the Scene Amounts left behind by the sound they followed (`withVisualFollowing`): an
   * axis that drove the sound slot's numbers before this edit and no longer does lets its follower go,
   * as it came with them. Only while Auto visuals is on; a sound module removed keeps them (never tied).
   */
  const withoutLoneFollowers = (body: BodyKey, dimension: DimensionId, next: Record<AxisKey, readonly AxisMapping[]>) => {
    const rack = getRack();
    if (!autoVisualsOf(rack, body, dimension)) return next;
    const followed = new Map(visualRackOf(rack, body, dimension).flatMap((v) => (v.suggestedBy ? [[v.slotId, v.suggestedBy] as const] : [])));
    if (!followed.size) return next;
    const before = axisMappingsOf(rack, body, dimension);
    const drives = (list: readonly AxisMapping[], slotId: string) => list.some((m) => m.module === slotId && m.threshold === undefined);
    let dropped = false;
    const kept = Object.fromEntries(AXES.map((axis) => [axis, next[axis].filter((m) => {
      const sound = m.parameter === SCENE_AMOUNT_KEY ? followed.get(m.module) : undefined;
      const lone = !!sound && drives(before[axis], sound) && !drives(next[axis], sound);
      dropped ||= lone;
      return !lone;
    })])) as Record<AxisKey, AxisMapping[]>;
    return dropped ? kept : next;
  };

  /**
   * A visual rack edit, as one change: the dimension's new visual rack, and the mappings the edit leaves
   * nothing to drive dropped with it. A sound module is never touched.
   */
  const applyVisualRack = (body: BodyKey, dimension: DimensionId, next: VisualSlot[]) => {
    const rack = getRack();
    const before = visualRackOf(rack, body, dimension);
    const mappings = mappingsAfterRackEdit(axisMappingsOf(rack, body, dimension), before, next);
    const lines = toggleLinesOf(rack, body, dimension).map((_, line) => toggleMappingsOf(rack, body, dimension, line));
    const kept = lines.map((line) => mappingsAfterRackEdit(line, before, next));
    turning = null;
    setRack(withVisualRack(rack, body, dimension, next, mappings, kept.some((line, i) => line !== lines[i]) ? kept : undefined));
    pruneMuted();
    markDirty();
  };

  /** A visual slot with what an edit sets laid over it (sparse: none, 0 and off are stored as absent). */
  const visualAfter = (was: VisualSlot, { on, params, color, input, react, stopped }: VisualTarget): VisualSlot => {
    const { input: wasInput, react: wasReact, stopped: wasStopped, ...rest } = was;
    // Its own colour sits with its values (`color`), absent while it follows the look's.
    const { [VISUAL_COLOR_KEY]: wasColor, ...knobs } = { ...was.params, ...params };
    const nextColor = color === undefined ? wasColor : color?.toLowerCase();
    const nextInput = input === undefined ? wasInput : input ?? undefined;
    const nextReact = react === undefined ? wasReact : react;
    const nextStopped = stopped === undefined ? wasStopped : stopped;
    return {
      ...rest,
      on: on ?? was.on,
      params: params || color !== undefined ? { ...knobs, ...(nextColor ? { [VISUAL_COLOR_KEY]: nextColor } : {}) } : was.params,
      ...(nextInput ? { input: nextInput } : {}),
      ...(nextReact ? { react: nextReact } : {}),
      ...(nextStopped ? { stopped: true as const } : {}),
    };
  };

  /** The parameter a module's lanes out follow (a chord's Notes, an echo's Repeats). */
  const isLanesParam = (manifest: ModuleManifest, key: string) => typeof manifest.lanesOut === 'object' && manifest.lanesOut.param === key;
  /** The dimension's rack as a lanes-out turn began: what each of its writes fits from. */
  let turnStart: readonly RackSlot[] = [];

  /**
   * A rack edit, as one change: the dimension's new sound rack, and the mappings the edit leaves
   * nothing to drive dropped with it.
   */
  const applyRack = (body: BodyKey, dimension: DimensionId, next: RackSlot[]) => {
    const rack = getRack();
    const before = rackOf(rack, body, dimension);
    const mappings = mappingsAfterRackEdit(axisMappingsOf(rack, body, dimension), before, next);
    // A toggle's switches follow the same rule as an axis's parameters.
    const lines = toggleLinesOf(rack, body, dimension).map((_, line) => toggleMappingsOf(rack, body, dimension, line));
    const kept = lines.map((line) => mappingsAfterRackEdit(line, before, next));
    turning = null;
    let edited = withRack(rack, body, dimension, next, mappings, kept.some((line, i) => line !== lines[i]) ? kept : undefined);
    // A visual module embedded in a slot that left went with it: so do the mappings that drove its knobs.
    const visualWas = visualRackOf(rack, body, dimension);
    const visualNow = visualRackOf(edited, body, dimension);
    if (visualNow.length !== visualWas.length) {
      const axes = mappingsAfterRackEdit(axisMappingsOf(edited, body, dimension), visualWas, visualNow);
      const switches = toggleLinesOf(edited, body, dimension).map((_, line) => mappingsAfterRackEdit(toggleMappingsOf(edited, body, dimension, line), visualWas, visualNow));
      edited = withVisualRack(edited, body, dimension, [...visualNow], axes, switches);
    }
    // An instrument added or taken out can make the World's wiring one it may no longer take (a
    // dimension without one left in the first stage): it goes to the first shape it may, in the
    // same undo step.
    const world = bodyOf(edited, 'world');
    if (body === 'world' && world && routingProblem(edited, 'world', world.routing.stages)) {
      const stages = routingFor(edited, 'world', enabledOf(edited, 'world'));
      edited = { ...edited, bodies: { ...edited.bodies, world: { ...world, routing: { stages } } } };
    }
    setRack(edited);
    pruneMuted();
    markDirty();
  };

  /** World I now plays the track (an add or a replace): an Audio Orbiter's II and III keep their effects only. */
  const audioWorld = (body: BodyKey, dimension: DimensionId, moduleId: string) => {
    if (body !== 'world' || dimension !== 'I' || !playsTrack(moduleId)) return;
    for (const other of ['II', 'III'] as const) {
      const rest = rackOf(getRack(), 'world', other);
      if (effectsOnly(rest).length !== rest.length) applyRack('world', other, effectsOnly(rest));
    }
  };

  /** The mapping an add makes: its own fields where given, else where the parameter starts. */
  const startOf = (body: BodyKey, dimension: DimensionId, { module, parameter, ...given }: AddTarget['mapping']) => {
    const name = { module: module.trim(), parameter: parameter.trim() };
    const { problem, param, fixed, optionOf, switch: flips } = reach(body, dimension, name.module, name.parameter);
    if (problem) return { problem };
    // A switch starts off at rest, flipping at the middle of the travel (or where it is told).
    if (flips) {
      const mapping: AxisMapping = {
        ...name,
        min: 0,
        equilibrium: 0.5,
        max: 1,
        curveLow: DEFAULT_CURVE,
        curveHigh: DEFAULT_CURVE,
        threshold: Math.min(1, Math.max(0, given.threshold ?? 0.5)),
        ...(given.inverse ? { inverse: true as const } : {}),
      };
      return { mapping };
    }
    // A fixed target starts where its reader says.
    const start: Partial<MappingShape> | null = param
      ? mappingDefaults(param, optionOf)
      : fixed ? fixedTargetOf(name.module, name.parameter)?.start(optionOf) ?? null : null;
    const min = given.min ?? start?.min;
    const equilibrium = given.equilibrium ?? start?.equilibrium;
    const max = given.max ?? start?.max;
    if (min === undefined || equilibrium === undefined || max === undefined) return { problem: 'rangeRequired' };
    const mapping: AxisMapping = {
      ...name,
      min,
      equilibrium,
      max,
      curveLow: given.curveLow ?? start?.curveLow ?? DEFAULT_CURVE,
      curveHigh: given.curveHigh ?? start?.curveHigh ?? DEFAULT_CURVE,
    };
    return { mapping };
  };

  /** A body named (or, when omitted, the picked one) must be on the rack to pick in it. */
  const bodyThere = ({ body }: { body?: BodyKey }) =>
    getRack().bodies[body ?? getStage().body] ? { ok: true } : { ok: false, reason: 'noBody' };

  /** A pick for `body` (the picked one when omitted), which also makes it the picked body. */
  const pickIn = <K extends 'dimension' | 'axis'>(key: K, body: BodyKey | undefined, value: StageSelection[K][BodyKey]) => {
    const stage = getStage();
    const target = body ?? stage.body;
    setStage({ ...stage, body: target, [key]: { ...stage[key], [target]: value } });
  };

  /** A mapping the dimension's axes hold, by the parameter it drives. */
  const axisOfMapping = ({ body, dimension, module, parameter }: MappingRef): AxisKey | null => {
    const current = axisMappingsOf(getRack(), body, dimension);
    return AXES.find((axis) => current[axis].some((m) => isRef(m, module.trim(), parameter.trim()))) ?? null;
  };

  /** The toggle a ref names, if the dimension has it. */
  const toggleThere = ({ body, dimension, axis, line = 0 }: ToggleRef) => toggleLinesOf(getRack(), body, dimension)[line]?.[axis] ?? null;

  /** Every line of the dimension's toggle mappings, `change` applied to the one switch it names (null drops it). */
  const withSwitch = ({ body, dimension, module, parameter }: SwitchRef, change: (m: ToggleMapping) => ToggleMapping | null) =>
    toggleLinesOf(getRack(), body, dimension).map((_, line) => {
      const current = toggleMappingsOf(getRack(), body, dimension, line);
      return Object.fromEntries(AXES.map((axis) => [axis, current[axis].flatMap((m) => {
        if (!isRef(m, module.trim(), parameter.trim())) return [m];
        const next = change(m);
        return next ? [next] : [];
      })])) as unknown as ToggleMappings;
    });

  const switchThere = (ref: SwitchRef) => toggleLinesOf(getRack(), ref.body, ref.dimension)
    .some((line) => AXES.some((axis) => line[axis].mappings.some((m) => isRef(m, ref.module.trim(), ref.parameter.trim()))));

  /**
   * Why a toggle cannot drive `module.parameter`: it must be a two-state switch (a live off / on choice,
   * or a module's bypass) or a live number it can set, of a module in the dimension's own racks (sound
   * or visual) or the Star's mixer. Another body's axis has a life of its own and no
   * resting value to hand back, so a toggle does not take it.
   */
  const switchProblem = (body: BodyKey, dimension: DimensionId, module: string, parameter: string) => {
    const kind = targetKindOf(module);
    // The voice's transport: four switches, on any body's dimension (no axis reaches it).
    if (kind === 'transport') return isOneOf(TRANSPORT_SWITCHES, parameter) ? null : 'unknownParameter';
    if (kind === 'bodyAxis') return body === 'star' ? 'notToggleable' : 'unreachable';
    const { problem } = reach(body, dimension, module, parameter);
    if (!problem) return null;
    // A menu of more than two options, or a structural parameter: nothing to set.
    if (problem === 'notMappable') return 'notToggleable';
    return problem;
  };

  /** The number a toggle would set, when `module.parameter` is one (a switch has none). */
  const numberOf = (body: BodyKey, dimension: DimensionId, module: string, parameter: string): NumberParam | undefined => {
    const reached = reach(body, dimension, module, parameter);
    return reached.param ?? (reached.fixed ? fixedTargetOf(module, parameter)?.param : undefined);
  };

  /** Why `on` cannot be what toggle on sets for `module.parameter`: it is a number, within the parameter's range. */
  const onProblem = (body: BodyKey, dimension: DimensionId, module: string, parameter: string, on: number) => {
    const param = numberOf(body, dimension, module, parameter);
    if (!param) return 'notNumber';
    return on < param.min || on > param.max ? 'outOfRange' : null;
  };

  /** One switch, one toggle, in the whole body: would these lines add a second claim? */
  const switchTaken = (body: BodyKey, dimension: DimensionId, lines: readonly ToggleMappings[]) => {
    const rack = getRack();
    if (!bodyOf(rack, body)) return false;
    let next = rack;
    lines.forEach((line, index) => {
      for (const axis of AXES) next = withToggle(next, body, dimension, index, axis, { mappings: [...line[axis]] });
    });
    const count = (from: Rack) => findDoubleToggleClaims(bodyOf(from, body) as unknown as RecordBody).length;
    // An axis already drives it: one driver of either kind.
    const crossed = (from: Rack) => findCrossClaims(bodyOf(from, body) as unknown as RecordBody).length;
    // The voice has one transport: a button of it has one toggle in the whole record, not one per body.
    const transportTwice = (from: Rack) => findDoubleTransportClaims(from.bodies as never).length;
    return count(next) > count(rack) || crossed(next) > crossed(rack) || transportTwice(next) > transportTwice(rack);
  };

  /** Replace the dimension's toggle mappings, one line per entry: one edit, one undo step. */
  const applySwitches = (body: BodyKey, dimension: DimensionId, lines: readonly ToggleMappings[]) => {
    let next = getRack();
    lines.forEach((line, index) => {
      for (const axis of AXES) {
        const current = toggleMappingsOf(next, body, dimension, index)[axis];
        if (JSON.stringify(current) !== JSON.stringify(line[axis])) next = withToggle(next, body, dimension, index, axis, { mappings: [...line[axis]] });
      }
    });
    turning = null;
    setRack(next);
    markDirty();
  };

  /** After a new rack arrives: a body it does not have cannot stay picked. */
  const reconcile = () => {
    const stage = getStage();
    if (!getRack().bodies[stage.body]) setStage({ ...stage, body: DEFAULT_STAGE_SELECTION.body });
  };

  const descriptors: Descriptor[] = [
    {
      name: 'rack.replace',
      kind: 'mutation',
      description: 'Replace the complete rack with a normalized rack, as one reversible edit.',
      inputSchema: { type: 'object', required: ['rack'], properties: { rack: { type: 'object' } } },
      reversible: true,
      precheck: ({ rack }: { rack: unknown }) => {
        const normalized = normalizeRack(rack);
        if (!normalized) return { ok: false, reason: 'invalidRack' };
        // A whole rack arrives at once, so it meets the rules each edit meets on its own; a draft may
        // still be short or without an instrument, as it may while being edited, or hold a track
        // instrument outside I from before the one-track rule (the author takes it out; release says so).
        // Audio and notes instruments never mix: a rack (a preset) that does is not loaded.
        const draft: string[] = [RACK_ERRORS.RACK_TOO_SHORT, RACK_ERRORS.INSTRUMENT_REQUIRED, RACK_ERRORS.TRACK_OUTSIDE_FIRST];
        const { errors } = validateRack(normalized, {
          resolveKind: (id, version) => MODULE_CATALOG.resolveKind(id, version),
          resolveDomain: (id, version) => MODULE_CATALOG.resolveDomain(id, version),
          resolveNotes: (id, version, params) => MODULE_CATALOG.resolveNotes(id, version, params),
          resolvePlays,
        });
        if (errors.some((error) => error.code === RACK_ERRORS.AUDIO_ORBITER_INSTRUMENT)) return { ok: false, reason: 'mixedKinds' };
        // The rules it breaks travel with the refusal (`code@path message`, `;` between): the words shown to
        // the user are made from the code and path, a bug report keeps the validator's message too.
        const broken = errors.filter((error) => !draft.includes(error.code));
        if (broken.length) return { ok: false, reason: `rackStructure:${broken.map((error) => `${error.code}@${error.path} ${error.message}`).join(';')}` };
        return { ok: true, willMutate: JSON.stringify(normalized) !== JSON.stringify(getRack()) };
      },
      execute: ({ rack }: { rack: unknown }) => {
        const normalized = normalizeRack(rack);
        if (!normalized) return;
        turning = null;
        setRack(normalized);
        pruneMuted();
        reconcile();
        markDirty();
      },
    },
    {
      name: 'studio.selectBody',
      kind: 'mutation',
      description: 'Pick the body the stage and the drawer edit: the Star, the Moon or the World.',
      inputSchema: { type: 'object', required: ['body'], properties: { body: BODY_ARG } },
      precheck: bodyThere,
      execute: ({ body }: { body: BodyKey }) => setStage({ ...getStage(), body }),
    },
    {
      name: 'studio.selectDimension',
      kind: 'mutation',
      description:
        'Pick a dimension (I, II or III) of a body, the picked body when none is given. An off dimension can be picked; the drawer then offers to enable it.',
      inputSchema: { type: 'object', required: ['dimension'], properties: { dimension: DIMENSION_ARG, body: BODY_ARG } },
      precheck: bodyThere,
      execute: ({ dimension, body }: { dimension: DimensionId; body?: BodyKey }) => pickIn('dimension', body, dimension),
    },
    {
      name: 'studio.selectAxis',
      kind: 'mutation',
      description: 'Pick the axis (x, y or z) of a body, the picked body when none is given.',
      inputSchema: { type: 'object', required: ['axis'], properties: { axis: AXIS_ARG, body: BODY_ARG } },
      precheck: bodyThere,
      execute: ({ axis, body }: { axis: AxisKey; body?: BodyKey }) => pickIn('axis', body, axis),
    },
    {
      name: 'rack.setAxisMappings',
      kind: 'mutation',
      description:
        "Set the parameters a dimension's axes drive, all three axes at once: each a module slot's parameter, where it sits with the axis all the way down (min), at rest (equilibrium) and all the way up (max), and a curve for each half. A parameter belongs to one axis at most; a second claim is refused. Mode `preview` while a handle is dragged; `commit` ends the edit. One edit is one undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'mappings'],
        properties: {
          body: BODY_ARG,
          dimension: DIMENSION_ARG,
          mappings: {
            type: 'object',
            required: ['x', 'y', 'z'],
            properties: Object.fromEntries(AXES.map((axis) => [axis, { type: 'array', items: MAPPING_ARG }])),
          },
        },
      },
      reversible: true,
      precheck: ({ body, dimension, mappings }: MappingsTarget) => {
        if (!hasDimension(body, dimension)) return { ok: false, reason: 'noDimension' };
        const current = axisMappingsOf(getRack(), body, dimension);
        const next = tidy(mappings);
        if (unnamed(next)) return { ok: false, reason: 'unnamedMapping' };
        // What the dimension already drives stays as it is, even one whose module has since left;
        // only a parameter it did not drive yet must be one it can reach.
        for (const axis of AXES) {
          for (const m of next[axis]) {
            if (AXES.some((a) => current[a].some((c) => isRef(c, m.module, m.parameter)))) continue;
            const { problem } = reach(body, dimension, m.module, m.parameter);
            if (problem) return { ok: false, reason: problem };
          }
        }
        if (claimsTaken(body, dimension, next)) return { ok: false, reason: 'doubleClaim' };
        const inTurn = turning === `map:${body}.${dimension}`;
        return { ok: true, willMutate: !inTurn && !sameMappings(current, next) };
      },
      execute: ({ body, dimension, mappings }: MappingsTarget, _ctx: unknown, meta: InvokeMeta) =>
        applyMappings(body, dimension, withFlipPoints(body, dimension, tidy(mappings)), `map:${body}.${dimension}`, meta),
    },
    {
      name: 'rack.addAxisMapping',
      kind: 'mutation',
      description:
        "Map a parameter or a switch to a dimension's axis (x, y or z), at the end of that axis's list: a live parameter of a module in the dimension's sound rack, or a knob of a visual module in its visual rack (Glow, Lens, Lo-fi…: `module` is the visual slot id, keys from modules.describe) (the Star also reaches its mixer, `mixer`, and the World's and Moon's axes, `world.I` + `x`). A module or mixer parameter starts at the mapping it suggests (at rest where it has no effect), unless min / equilibrium / max are given. A switch (a live choice of two options, a module's bypass, the Ring's power) starts at a flip point in the middle of the travel, off at rest, or where `threshold` (and `inverse`) say. A module's parameter brings the Amount of the visual module it suggested onto the same axis while the dimension's Auto visuals is on (`visual.setAuto`), that module is on and its Amount is on no axis yet (removable like any mapping). A parameter belongs to one axis of the body at most: a second claim is refused (`doubleClaim`). One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'axis', 'mapping'],
        properties: {
          body: BODY_ARG,
          dimension: DIMENSION_ARG,
          axis: AXIS_ARG,
          mapping: {
            type: 'object',
            required: ['module', 'parameter'],
            properties: { module: { type: 'string', minLength: 1 }, parameter: { type: 'string', minLength: 1 }, ...SHAPE_PROPERTIES },
          },
        },
      },
      reversible: true,
      precheck: ({ body, dimension, axis, mapping }: AddTarget) => {
        if (!hasDimension(body, dimension)) return { ok: false, reason: 'noDimension' };
        const added = startOf(body, dimension, mapping);
        if ('problem' in added) return { ok: false, reason: added.problem };
        const current = axisMappingsOf(getRack(), body, dimension);
        if (claimsTaken(body, dimension, { ...current, [axis]: [...current[axis], added.mapping] })) return { ok: false, reason: 'doubleClaim' };
        return { ok: true, willMutate: true };
      },
      execute: ({ body, dimension, axis, mapping }: AddTarget, _ctx: unknown, meta: InvokeMeta) => {
        const added = startOf(body, dimension, mapping);
        if ('problem' in added) return;
        const current = axisMappingsOf(getRack(), body, dimension);
        let next: Record<AxisKey, readonly AxisMapping[]> = { ...current, [axis]: [...current[axis], added.mapping] };
        // A device's sound on an axis brings the visual module it suggested along, in the same step (a
        // number sweeping its range; a switch flipping past a point has nothing for it to follow).
        if (added.mapping.threshold === undefined && targetKindOf(added.mapping.module) === 'slot' && slotThere({ body, dimension, slotId: added.mapping.module })) {
          next = withVisualFollowing(body, dimension, added.mapping.module, axis, next);
        }
        // An add is one step whatever the mode: nothing drags it.
        applyMappings(body, dimension, next, `map:${body}.${dimension}`, { ...meta, mode: 'commit' });
        // A guided tutorial waits for a mapping, or for one module's one parameter (by the module's id).
        tutorialSignal('orbiter-mapping-added');
        const moduleId = rackOf(getRack(), body, dimension).find((slot) => slot.slotId === added.mapping.module)?.moduleId;
        if (moduleId) tutorialSignal(`orbiter-mapped:${moduleId}.${added.mapping.parameter}`);
      },
    },
    {
      name: 'rack.editAxisMapping',
      kind: 'mutation',
      description:
        "Change where a mapped parameter sits with its axis all the way down (min), at rest (equilibrium) and all the way up (max), or the curve of either half (lin, exp, log). For a switch (a two-state choice, a bypass, the Ring's power) the axis flips it instead: `threshold` is where in the travel (0 to 1, rest at 0.5) and `inverse` makes it on below that point rather than above. Mode `preview` while a handle is dragged; `commit` ends the edit. One edit is one undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'module', 'parameter', 'edit'],
        properties: { ...MAPPING_REF_PROPERTIES, edit: { type: 'object', properties: SHAPE_PROPERTIES } },
      },
      reversible: true,
      precheck: (target: EditTarget) => {
        if (!mappingThere(target)) return { ok: false, reason: 'notMapped' };
        const { body, dimension } = target;
        // A flip point belongs to a switch; a number has its range.
        if ((target.edit?.threshold !== undefined || target.edit?.inverse !== undefined)
          && !reach(body, dimension, target.module.trim(), target.parameter.trim()).switch) return { ok: false, reason: 'notASwitch' };
        const inTurn = turning === `map:${body}.${dimension}`;
        const next = withMapping(target, (m) => edited(m, target.edit));
        return { ok: true, willMutate: !inTurn && !sameMappings(axisMappingsOf(getRack(), body, dimension), next) };
      },
      execute: (target: EditTarget, _ctx: unknown, meta: InvokeMeta) => {
        applyMappings(target.body, target.dimension, withMapping(target, (m) => edited(m, target.edit)), `map:${target.body}.${target.dimension}`, meta);
        // Once per edit, when it lands (a drag previews many times first).
        if (meta.mode === 'commit') tutorialSignal('orbiter-mapping-edited');
      },
    },
    {
      name: 'rack.removeAxisMapping',
      kind: 'mutation',
      description:
        "Stop an axis driving a parameter. The parameter keeps the value it has; the axis's other mappings keep their order. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'module', 'parameter'],
        properties: { ...MAPPING_REF_PROPERTIES, value: { type: 'number' } },
      },
      reversible: true,
      precheck: (target: RemoveTarget) => {
        if (!mappingThere(target)) return { ok: false, reason: 'notMapped' };
        // The value it keeps must be one the parameter can hold.
        if (typeof target.value === 'number') {
          const module = target.module.trim();
          const parameter = target.parameter.trim();
          const param = reach(target.body, target.dimension, module, parameter).param ?? fixedTargetOf(module, parameter)?.param;
          if (param && (target.value < param.min || target.value > param.max)) return { ok: false, reason: 'outOfRange' };
        }
        return { ok: true, willMutate: true };
      },
      execute: (target: RemoveTarget, _ctx: unknown, meta: InvokeMeta) => {
        const { body, dimension, value } = target;
        const module = target.module.trim();
        const parameter = target.parameter.trim();
        const mappings = withoutLoneFollowers(body, dimension, withMapping(target, () => null));
        const resolved = resolveAxisTarget(getRack() as RackRecord, body, dimension, module, parameter);
        // The Main mix keeps where the axis left it too, in the same step (a Moon value only with a Moon).
        if (typeof value === 'number' && resolved?.kind === 'mixer') {
          turning = null;
          const rack = withAxisMappings(getRack(), body, dimension, mappings);
          setRack(isMoonMixerParam(parameter) && !rack.bodies.moon ? rack : withMixer(rack, { [parameter]: value }));
          pruneMuted();
          markDirty();
          return;
        }
        // A visual slot's knob keeps where the axis left it too, in the same step.
        const visual = targetKindOf(module) === 'visual' ? visualSlotOf({ body, dimension, slotId: module }) : undefined;
        if (typeof value === 'number' && visual) {
          const rack = withAxisMappings(getRack(), body, dimension, mappings);
          turning = null;
          setRack(withVisualRack(rack, body, dimension, visualRackOf(rack, body, dimension).map((slot) => (slot === visual ? { ...slot, params: { ...slot.params, [parameter]: value } } : slot))));
          pruneMuted();
          markDirty();
          return;
        }
        if (typeof value !== 'number' || !slotThere({ body, dimension, slotId: module })) {
          applyMappings(body, dimension, mappings, `map:${body}.${dimension}`, { ...meta, mode: 'commit' });
          return;
        }
        // Where the axis left it becomes the parameter's own value, in the same step (one write).
        const slots = rackOf(getRack(), body, dimension).map((slot) =>
          slot.slotId === module ? { ...slot, params: { ...slot.params, [parameter]: value } } : slot);
        turning = null;
        setRack(withRack(getRack(), body, dimension, slots, mappings));
        pruneMuted();
        markDirty();
      },
    },
    {
      name: 'rack.moveAxisMapping',
      kind: 'mutation',
      description:
        "Move a mapping to another axis of its dimension, as it is (its range and curves), at the end of that axis's list. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'module', 'parameter', 'axis'],
        properties: { ...MAPPING_REF_PROPERTIES, axis: AXIS_ARG },
      },
      reversible: true,
      precheck: (target: MappingRef & { axis: AxisKey }) => {
        const from = axisOfMapping(target);
        if (!from) return { ok: false, reason: 'notMapped' };
        return { ok: true, willMutate: from !== target.axis };
      },
      execute: (target: MappingRef & { axis: AxisKey }, _ctx: unknown, meta: InvokeMeta) => {
        const from = axisOfMapping(target);
        if (!from || from === target.axis) return;
        const current = axisMappingsOf(getRack(), target.body, target.dimension);
        const moved = current[from].find((m) => isRef(m, target.module.trim(), target.parameter.trim()))!;
        const next = { ...current, [from]: current[from].filter((m) => m !== moved), [target.axis]: [...current[target.axis], moved] };
        applyMappings(target.body, target.dimension, next, `map:${target.body}.${target.dimension}`, { ...meta, mode: 'commit' });
      },
    },
    {
      name: 'rack.setAxisName',
      kind: 'mutation',
      description:
        "Name a dimension's axis (\"Cuts\"), shown after its letter wherever it appears: X · Cuts. An empty or null name clears it, and the axis is named after what it drives again. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'axis', 'name'],
        properties: { body: BODY_ARG, dimension: DIMENSION_ARG, axis: AXIS_ARG, name: NAME_ARG },
      },
      reversible: true,
      precheck: ({ body, dimension, axis, name }: { body: BodyKey; dimension: DimensionId; axis: AxisKey; name: string | null }) => {
        if (!hasDimension(body, dimension)) return { ok: false, reason: 'noDimension' };
        const current = bodyOf(getRack(), body)?.dimensions.find((d) => d.id === dimension)?.axes[axis].name ?? null;
        return { ok: true, willMutate: current !== nameOf(name) };
      },
      execute: ({ body, dimension, axis, name }: { body: BodyKey; dimension: DimensionId; axis: AxisKey; name: string | null }) => {
        turning = null;
        setRack(withAxisName(getRack(), body, dimension, axis, nameOf(name)));
        markDirty();
      },
    },
    {
      name: 'rack.setLfo',
      kind: 'mutation',
      description:
        "Set one of the Orbiter's nine LFOs (`lfo`: '1x' … '3z'): where its rate comes from (`rateIn`: 'hz', 'beats' or a body of the World), its Hz, its Beats rate by name ('1/4', '1/8D', '2 bars'), its octave from the body's value, its Shape (0 … 1) and its Depth (0 … 1). The fields left out keep their value. Shared by every axis and module reading it; kept with the Orbiter; one undo step.",
      inputSchema: {
        type: 'object',
        required: ['lfo'],
        properties: {
          lfo: { type: 'string', enum: [...LFO_IDS] },
          rateIn: { type: 'string', enum: [...LFO_RATE_INS] },
          hz: { type: 'number', minimum: LFO_HZ_MIN, maximum: LFO_HZ_MAX },
          // A name the Beats table knows: the voice reads any other as its default, and the rack and
          // the voice would disagree.
          beats: { type: 'string', enum: LFO_RATES.map((rate) => rate.id) },
          octave: { type: 'integer', minimum: -LFO_MAX_OCTAVES, maximum: LFO_MAX_OCTAVES },
          shape: { type: 'number', minimum: 0, maximum: 1 },
          depth: { type: 'number', minimum: 0, maximum: 1 },
        },
      },
      reversible: true,
      precheck: ({ lfo, ...fields }: { lfo: LfoId } & Partial<LfoDefinitionRecord>) => {
        const current = lfoOf(getRack(), lfo);
        const next = { ...current, ...fields };
        return { ok: true, willMutate: JSON.stringify(next) !== JSON.stringify(current) };
      },
      execute: ({ lfo, ...fields }: { lfo: LfoId } & Partial<LfoDefinitionRecord>) => {
        const current = lfoOf(getRack(), lfo);
        const next = { ...current, ...fields };
        if (JSON.stringify(next) === JSON.stringify(current)) return;
        turning = null;
        setRack(withLfo(getRack(), lfo, next));
        markDirty();
      },
    },
    {
      name: 'rack.setPlay',
      kind: 'mutation',
      description:
        "Set what the Orbiter plays in: its key (`tonality`: { root 0 = C … 11 = B, scale, null for none: only the key }), its tempo (`tempo`, BPM) and its launch grid (`launchGrid`, by the name the header shows: '1bar' is one bar, '1/16' a sixteenth note, '1/8T' an eighth-note triplet, 'none' fires a play or seek at once). They play at once (an audio playing stretches to the tempo while warp is on). When the Orbiter opens, an audio's own tempo and key (its listener's, then its owner's track settings, then what its analysis found) come first, and these play where the audio has none (a Notes Orbiter, an audio with no tempo or key); the launch grid always does. A player can still change them while playing. A field left out keeps its value. Kept with the Orbiter. Mode `preview` while a value is dragged; `commit` ends it. One edit is one undo step.",
      inputSchema: {
        type: 'object',
        properties: {
          tonality: {
            type: 'object',
            required: ['root', 'scale'],
            properties: {
              root: { type: 'integer', minimum: 0, maximum: PITCH_CLASSES - 1 },
              scale: { type: ['string', 'null'], enum: [...SCALE_IDS, null] },
            },
          },
          tempo: { type: 'number', minimum: TEMPO_MIN_BPM, maximum: TEMPO_MAX_BPM },
          launchGrid: { type: 'string', enum: [...LAUNCH_GRID_NAMES] },
        },
      },
      reversible: true,
      precheck: (change: PlayChange) => {
        const rack = getRack();
        return { ok: true, willMutate: turning !== 'play' && JSON.stringify(withPlay(rack, change).play ?? null) !== JSON.stringify(rack.play ?? null) };
      },
      execute: (change: PlayChange, _ctx: unknown, meta: InvokeMeta) => {
        const rack = getRack();
        const next = withPlay(rack, change);
        if (turning !== 'play' && JSON.stringify(next.play ?? null) === JSON.stringify(rack.play ?? null)) return;
        turning = meta?.mode === 'preview' ? 'play' : null;
        setRack(next);
        if (!turning) markDirty();
      },
    },
    {
      name: 'rack.setAxisLfo',
      kind: 'mutation',
      description:
        "Set the value a World axis's LFO swings it around (`offset`, its travel 0 … 1, 0.5 at rest). An axis always reads its own LFO, the one of its axis in its dimension (dimension I's Y: 1cY); only modules pick an LFO. Kept with the Orbiter; one undo step. Its on/off is play, never kept.",
      inputSchema: {
        type: 'object',
        required: ['dimension', 'axis', 'offset'],
        properties: {
          dimension: DIMENSION_ARG,
          axis: AXIS_ARG,
          offset: { type: 'number', minimum: 0, maximum: 1 },
        },
      },
      reversible: true,
      precheck: ({ dimension, axis, offset }: { dimension: DimensionId; axis: AxisKey } & AxisLfoRecord) => {
        if (!hasDimension('world', dimension)) return { ok: false, reason: 'noDimension' };
        return { ok: true, willMutate: offset !== axisLfoOf(getRack(), dimension, axis).offset };
      },
      execute: ({ dimension, axis, offset }: { dimension: DimensionId; axis: AxisKey } & AxisLfoRecord) => {
        if (offset === axisLfoOf(getRack(), dimension, axis).offset) return;
        turning = null;
        setRack(withAxisLfo(getRack(), dimension, axis, { offset }));
        markDirty();
      },
    },
    {
      name: 'studio.muteAxisMapping',
      kind: 'mutation',
      description:
        "Mute a mapping for a moment, or unmute it, to hear what it adds to its axis: a muted mapping holds its parameter at rest (its equilibrium) whatever the axis does. For listening only: it is not saved with the Orbiter and is not an undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'module', 'parameter', 'muted'],
        properties: { ...MAPPING_REF_PROPERTIES, muted: { type: 'boolean' } },
      },
      precheck: (target: MappingRef & { muted: boolean }) => {
        if (!mappingThere(target)) return { ok: false, reason: 'notMapped' };
        return { ok: true, willMutate: getMuted().includes(mappingKey(target)) !== target.muted };
      },
      execute: (target: MappingRef & { muted: boolean }) => {
        const key = mappingKey(target);
        const others = getMuted().filter((k) => k !== key);
        setMuted(target.muted ? [...others, key] : others);
      },
    },
    {
      name: 'rack.setToggleName',
      kind: 'mutation',
      description:
        "Name one of a dimension's toggles, shown after its label: tX · Mods. An empty or null name clears it, and the toggle is named after what it flips again. One undo step.",
      inputSchema: { type: 'object', required: ['body', 'dimension', 'axis', 'name'], properties: { ...TOGGLE_REF_PROPERTIES, name: NAME_ARG } },
      reversible: true,
      precheck: (target: ToggleRef & { name: string | null }) => {
        const toggle = toggleThere(target);
        if (!toggle) return { ok: false, reason: 'noToggle' };
        return { ok: true, willMutate: (toggle.name ?? null) !== nameOf(target.name) };
      },
      execute: ({ body, dimension, axis, line = 0, name }: ToggleRef & { name: string | null }) => {
        turning = null;
        setRack(withToggle(getRack(), body, dimension, line, axis, { name: nameOf(name) }));
        markDirty();
      },
    },
    {
      name: 'rack.addToggleMapping',
      kind: 'mutation',
      description:
        "Let a toggle drive a parameter of a module in its dimension's sound rack: a switch (a live off / on parameter such as an LFO's or an envelope's on switch, or the module's bypass, `parameter: 'bypass'`) or a live number (also a Scene's knob, the World's Ring, the Star's Main mix). By default toggle on sets a switch on (a bypass: bypassed) and a number to its maximum; `inverse` makes it set the switch off, or the number to its minimum; `on` sets the number to that value instead (`notNumber` for a switch, `outOfRange` outside the parameter's range). Toggle off hands back the panel value. A parameter has one driver of either kind, an axis or a toggle: a second claim is refused (`doubleClaim`). Menus of more than two options (a filter type) can't be mapped (`notToggleable`). One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'axis', 'mapping'],
        properties: {
          ...TOGGLE_REF_PROPERTIES,
          mapping: {
            type: 'object',
            required: ['module', 'parameter'],
            properties: { module: { type: 'string', minLength: 1 }, parameter: { type: 'string', minLength: 1 }, inverse: { type: 'boolean' }, on: { type: 'number' } },
          },
        },
      },
      reversible: true,
      precheck: (target: ToggleRef & { mapping: ToggleMapping | { module: string; parameter: string; inverse?: boolean; on?: number } }) => {
        if (!toggleThere(target)) return { ok: false, reason: 'noToggle' };
        const { module, parameter, on } = target.mapping;
        const problem = switchProblem(target.body, target.dimension, module.trim(), parameter.trim());
        if (problem) return { ok: false, reason: problem };
        if (typeof on === 'number') {
          const unfit = onProblem(target.body, target.dimension, module.trim(), parameter.trim(), on);
          if (unfit) return { ok: false, reason: unfit };
        }
        const lines = toggleLinesOf(getRack(), target.body, target.dimension).map((_, i) => toggleMappingsOf(getRack(), target.body, target.dimension, i));
        const line = target.line ?? 0;
        const added = lines.map((l, i) => (i === line ? { ...l, [target.axis]: [...l[target.axis], { module: module.trim(), parameter: parameter.trim() }] } : l));
        if (switchTaken(target.body, target.dimension, added)) return { ok: false, reason: 'doubleClaim' };
        return { ok: true, willMutate: true };
      },
      execute: ({ body, dimension, axis, line = 0, mapping }: ToggleRef & { mapping: { module: string; parameter: string; inverse?: boolean; on?: number } }) => {
        const added: ToggleMapping = {
          module: mapping.module.trim(),
          parameter: mapping.parameter.trim(),
          ...(mapping.inverse ? { inverse: true as const } : {}),
          ...(typeof mapping.on === 'number' ? { on: mapping.on } : {}),
        };
        const lines = toggleLinesOf(getRack(), body, dimension).map((_, i) => toggleMappingsOf(getRack(), body, dimension, i));
        applySwitches(body, dimension, lines.map((l, i) => (i === line ? { ...l, [axis]: [...l[axis], added] } : l)));
      },
    },
    {
      name: 'rack.editToggleMapping',
      kind: 'mutation',
      description:
        "Change what toggle on sets for a parameter a toggle drives: `inverse` false sets a switch on (a bypass: bypassed) or a number to its maximum, true sets it off or to its minimum; `on` sets a number to that value (null goes back to the maximum). One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'module', 'parameter'],
        properties: { ...MAPPING_REF_PROPERTIES, inverse: { type: 'boolean' }, on: { type: 'number', nullable: true } },
      },
      reversible: true,
      precheck: (target: SwitchRef & { inverse?: boolean; on?: number | null }) => {
        if (!switchThere(target)) return { ok: false, reason: 'notMapped' };
        const module = target.module.trim();
        const parameter = target.parameter.trim();
        if (typeof target.on === 'number') {
          const unfit = onProblem(target.body, target.dimension, module, parameter, target.on);
          if (unfit) return { ok: false, reason: unfit };
        }
        const current = withSwitch(target, (m) => m).flatMap((l) => AXES.flatMap((a) => l[a])).find((m) => isRef(m, module, parameter));
        const next = current && toggleEdited(current, target);
        return { ok: true, willMutate: JSON.stringify(current) !== JSON.stringify(next) };
      },
      execute: (target: SwitchRef & { inverse?: boolean; on?: number | null }) =>
        applySwitches(target.body, target.dimension, withSwitch(target, (m) => toggleEdited(m, target))),
    },
    {
      name: 'rack.removeToggleMapping',
      kind: 'mutation',
      description: "Stop a toggle flipping a switch; the switch goes back to its panel value. One undo step.",
      inputSchema: { type: 'object', required: ['body', 'dimension', 'module', 'parameter'], properties: MAPPING_REF_PROPERTIES },
      reversible: true,
      precheck: (target: SwitchRef) => (switchThere(target) ? { ok: true, willMutate: true } : { ok: false, reason: 'notMapped' }),
      execute: (target: SwitchRef) => applySwitches(target.body, target.dimension, withSwitch(target, () => null)),
    },
    {
      name: 'rack.setDimensionEnabled',
      kind: 'mutation',
      description:
        "Switch a body's dimension on or off. Only the next one up can be switched on and only the last one off (dimension I is always on); an off dimension costs nothing. The body's wiring goes to the first shape the new set allows (serial first); the Moon's goes side by side (I + II + III), each dimension taking the World's sends. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'enabled'],
        properties: { body: BODY_ARG, dimension: DIMENSION_ARG, enabled: { type: 'boolean' } },
      },
      reversible: true,
      precheck: ({ body, dimension, enabled }: { body: BodyKey; dimension: DimensionId; enabled: boolean }) => {
        const problem = enableProblem(getRack(), body, dimension, enabled);
        return problem ? { ok: false, reason: problem } : { ok: true, willMutate: true };
      },
      execute: ({ body, dimension, enabled }: { body: BodyKey; dimension: DimensionId; enabled: boolean }) => {
        const rack = getRack();
        const current = bodyOf(rack, body)!;
        const dimensions = current.dimensions.map((d) => (d.id === dimension ? { ...d, enabled } : d));
        const on = dimensions.filter((d) => d.enabled).map((d) => d.id);
        // The new dimensions first (the World's head reads them), then the wiring they allow.
        const next = { ...rack, bodies: { ...rack.bodies, [body]: { ...current, dimensions } } } as Rack;
        // Any body: its own extra field (the Star's mixer) rides along in the spread.
        (next.bodies as Record<BodyKey, Rack["bodies"]["world"] | null>)[body] = { ...next.bodies[body]!, routing: { stages: routingFor(next, body, on) } };
        setRack(next);
        markDirty();
      },
    },
    {
      name: 'rack.setBody',
      kind: 'mutation',
      description:
        "Add the Moon or the Star to the Orbiter (`present` true: its dimension I on and empty, II and III off), or remove it with everything in it (`present` false): its modules, its mappings, the Star's mappings onto the Moon's axes, and the World's sends to the Moon. An Orbiter starts as the World alone; the World is always there. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'present'],
        properties: { body: { type: 'string', enum: [...OPTIONAL_BODIES] }, present: { type: 'boolean' } },
      },
      reversible: true,
      precheck: ({ body, present }: { body: string; present: boolean }) => {
        if (!isOneOf(OPTIONAL_BODIES, body)) return { ok: false, reason: 'noBody' };
        return { ok: true, willMutate: !!bodyOf(getRack(), body) !== present };
      },
      execute: ({ body, present }: { body: OptionalBody; present: boolean }) => {
        const rack = getRack();
        if (!!bodyOf(rack, body) === present) return;
        const next = present ? normalizeRack({ ...rack, bodies: { ...rack.bodies, [body]: emptyBody() } }) : withoutBody(rack as RackRecord, body);
        if (!next) return;
        turning = null;
        setRack(next);
        pruneMuted();
        reconcile();
        markDirty();
      },
    },
    {
      name: 'rack.setRouting',
      kind: 'mutation',
      description:
        "Wire a body's enabled dimensions: stages run one after another, the dimensions in a stage side by side on the same input, summed. One of the common shapes for the enabled count (I · I → II, I + II · I → II → III, I → II + III, I + II → III, I + II + III). In the World the first stage holds exactly dimension I and every dimension with an instrument; with an instrument in III but none in II, that is I + III → II. In the Star, dimension I runs first and alone (I → II, I → II → III, I → II + III). One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'stages'],
        properties: { body: BODY_ARG, stages: { type: 'array', minItems: 1, items: { type: 'array', minItems: 1, items: DIMENSION_ARG } } },
      },
      reversible: true,
      precheck: ({ body, stages }: { body: BodyKey; stages: DimensionId[][] }) => {
        const problem = routingProblem(getRack(), body, stages);
        if (problem) return { ok: false, reason: problem };
        return { ok: true, willMutate: !sameStages(bodyOf(getRack(), body)!.routing.stages, stages) };
      },
      execute: ({ body, stages }: { body: BodyKey; stages: DimensionId[][] }) => {
        const rack = getRack();
        const current = bodyOf(rack, body)!;
        if (sameStages(current.routing.stages, stages)) return;
        // Stored in the enabled order inside each stage, as the normalizer keeps it.
        const order = enabledOf(rack, body);
        const sorted = stages.map((stage) => [...stage].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
        setRack({ ...rack, bodies: { ...rack.bodies, [body]: { ...current, routing: { stages: sorted } } } } as Rack);
        markDirty();
      },
    },
    {
      name: 'rack.addModule',
      kind: 'mutation',
      description:
        "Add a module to a dimension's sound rack, at `index` or at the end of its kind's place: Body axes (`ps.bodyAxes`, a Star dimension's only, one at most, at the head: its knobs are the World's and Moon's axes, so this dimension's X Y Z can drive them; taking it out takes those mappings with it), an effect (three at most; in a World dimension of the first stage, only once it has an instrument), or an instrument in an enabled World dimension that has none (it goes in front of the effects; a dimension outside the first stage moves into it, in the same step). It starts with the default preset pinned for its module, else at its defaults. Returns the new slot's id, which names it for life (moves, a replace). One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'moduleId'],
        properties: { body: BODY_ARG, dimension: DIMENSION_ARG, moduleId: { type: 'string', minLength: 1 }, index: { type: 'integer', minimum: 0 }, dropNotes: { type: 'boolean' } },
      },
      reversible: true,
      precheck: ({ body, dimension, moduleId, dropNotes }: { body: BodyKey; dimension: DimensionId; moduleId: string; dropNotes?: boolean }) => {
        const problem = addProblemAt(getRack(), body, dimension, moduleId);
        if (problem === 'wrongBody') return { ok: false, reason: notOnBodyReason(moduleId, body) };
        if (problem && !(problem === 'dropsBand' && dropNotes)) return { ok: false, reason: problem };
        return { ok: true, willMutate: true };
      },
      execute: ({ body, dimension, moduleId, index }: { body: BodyKey; dimension: DimensionId; moduleId: string; index?: number; dropNotes?: boolean }) => {
        const slots = [...rackOf(getRack(), body, dimension)];
        // The add was checked at the module's own defaults: a pinned preset whose lanes can't be fitted is passed over.
        const slot = freshSlot(newSlotId(getRack(), body, dimension), moduleId, body, dimension, (opened) => noteChainProblem(fitted([...slots, opened])) !== 'laneBudget', slots);
        // Its kind's place: an instrument in front of the effects, an effect after it, Body axes at the head.
        const [first, last] = slotRange(slots, moduleId);
        slots.splice(Math.min(Math.max(index ?? last, first), last), 0, slot);
        // Past the lane budget, the instrument's Voices drop to fit, in this same undo step (MIDI standard §2).
        applyRack(body, dimension, fitted(slots));
        visualOnArrivalOf(body, dimension, slot.slotId);
        audioWorld(body, dimension, moduleId);
        const kind = MODULE_CATALOG.get(moduleId)?.kind;
        if (kind === 'instrument') tutorialSignal('orbiter-instrument-added');
        if (kind === 'effect') tutorialSignal('orbiter-effect-added');
        return slot.slotId;
      },
    },
    {
      name: 'rack.removeModule',
      kind: 'mutation',
      description: "Take a module out of a dimension's sound rack; what its parameters were mapped to goes with it. The instrument can't go while generators or MIDI effects play into it, unless `dropNotes`: they go with it. One undo step brings back all of it.",
      inputSchema: { type: 'object', required: ['body', 'dimension', 'slotId'], properties: { ...SLOT_REF_PROPERTIES, dropNotes: { type: 'boolean' } } },
      reversible: true,
      precheck: ({ dropNotes, ...target }: SlotRef & { dropNotes?: boolean }) => {
        const problem = removeProblem(getRack(), target.body, target.dimension, target.slotId);
        return problem && !(problem === 'needsNotes' && dropNotes) ? { ok: false, reason: problem } : { ok: true, willMutate: true };
      },
      execute: ({ body, dimension, slotId }: SlotRef & { dropNotes?: boolean }) =>
        applyRack(body, dimension, withoutStrandedNotes(rackOf(getRack(), body, dimension).filter((slot) => slot.slotId !== slotId))),
    },
    {
      name: 'rack.moveModule',
      kind: 'mutation',
      description: "Move a module to another place in its dimension's sound rack (order changes the sound), within its kind's place: effects among the effects, after the instrument. Its mappings stay. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId', 'index'],
        properties: { ...SLOT_REF_PROPERTIES, index: { type: 'integer', minimum: 0 } },
      },
      reversible: true,
      precheck: (target: SlotRef & { index: number }) => {
        if (!slotThere(target)) return { ok: false, reason: 'noSlot' };
        const fixed = fixedProblem(getRack(), target.body, target.dimension, target.slotId);
        if (fixed) return { ok: false, reason: fixed };
        const slots = rackOf(getRack(), target.body, target.dimension);
        const from = slots.findIndex((slot) => slot.slotId === target.slotId);
        return { ok: true, willMutate: from !== moveTarget(slots, from, target.index) };
      },
      execute: ({ body, dimension, slotId, index }: SlotRef & { index: number }) => {
        const slots = [...rackOf(getRack(), body, dimension)];
        const from = slots.findIndex((slot) => slot.slotId === slotId);
        const to = moveTarget(slots, from, index);
        if (from === to) return;
        const [slot] = slots.splice(from, 1);
        slots.splice(to, 0, slot);
        applyRack(body, dimension, slots);
      },
    },
    {
      name: 'rack.replaceModule',
      kind: 'mutation',
      description:
        "Put another module of the same kind in a slot (an effect for an effect, an instrument for an instrument), at its defaults, keeping the slot's place and id. The old module's mappings go (another module's parameter is not the one that was mapped). An instrument that plays no notes can't take the place of one generators or MIDI effects play into, unless `dropNotes`: they go. Likewise a track instrument in World I makes the Orbiter Audio, whose II and III hold effects only: their instruments and note chains go with `dropNotes`. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId', 'moduleId'],
        properties: { ...SLOT_REF_PROPERTIES, moduleId: { type: 'string', minLength: 1 }, dropNotes: { type: 'boolean' } },
      },
      reversible: true,
      precheck: ({ dropNotes, ...target }: SlotRef & { moduleId: string; dropNotes?: boolean }) => {
        const problem = replaceProblem(getRack(), target.body, target.dimension, target.slotId, target.moduleId);
        if (problem === 'wrongBody') return { ok: false, reason: notOnBodyReason(target.moduleId, target.body) };
        if (problem && !((problem === 'needsNotes' || problem === 'dropsBand') && dropNotes)) return { ok: false, reason: problem };
        const current = rackOf(getRack(), target.body, target.dimension).find((slot) => slot.slotId === target.slotId);
        return { ok: true, willMutate: current?.moduleId !== target.moduleId };
      },
      execute: ({ body, dimension, slotId, moduleId }: SlotRef & { moduleId: string; dropNotes?: boolean }) => {
        const slots = rackOf(getRack(), body, dimension);
        if (slots.find((slot) => slot.slotId === slotId)?.moduleId === moduleId) return;
        // The swap was checked at the module's own defaults: a pinned preset that asks for more lanes than the budget is passed over.
        const fresh = freshSlot(slotId, moduleId, body, dimension, (opened) => noteChainProblem(slots.map((slot) => (slot.slotId === slotId ? opened : slot))) !== 'laneBudget', slots);
        const remembered = visualRackOf(getRack(), body, dimension).filter((v) => v.suggestedBy === slotId).map((v) => v.slotId);
        // A new module in the same place keeps how the drawer shows it (folded or open).
        applyRack(body, dimension, withoutStrandedNotes(slots.map((slot) => (slot.slotId === slotId ? { ...fresh, ...(slot.folded ? { folded: true as const } : {}) } : slot))));
        visualOnArrivalOf(body, dimension, slotId, remembered);
        audioWorld(body, dimension, moduleId);
      },
    },
    {
      name: 'rack.foldModule',
      kind: 'mutation',
      description:
        "Fold a module of a dimension's sound rack to its column in the drawer, or open it (`module`: a slot id, or `axes` for the dimension's axes module). The view only: the sound never changes. Kept with the Orbiter; one undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'module', 'folded'],
        properties: { body: BODY_ARG, dimension: DIMENSION_ARG, module: { type: 'string', minLength: 1 }, folded: { type: 'boolean' } },
      },
      reversible: true,
      precheck: ({ body, dimension, module, folded }: FoldTarget) => {
        if (!hasDimension(body, dimension)) return { ok: false, reason: 'noDimension' };
        if (module !== AXES_MODULE && !slotThere({ body, dimension, slotId: module })) return { ok: false, reason: 'noSlot' };
        return { ok: true, willMutate: isFolded(getRack(), body, dimension, module) !== folded };
      },
      execute: ({ body, dimension, module, folded }: FoldTarget) => {
        if (isFolded(getRack(), body, dimension, module) === folded) return;
        turning = null;
        setRack(withFolded(getRack(), body, dimension, module, folded));
        markDirty();
      },
    },
    {
      name: 'rack.setModuleParam',
      kind: 'mutation',
      description:
        "Set one parameter of a module in a sound rack: a number in its range, or one of its options. Mode `preview` while a knob turns; `commit` ends the turn. One turn is one undo step. A parameter an axis drives follows its axis instead.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId', 'key', 'value'],
        properties: { ...SLOT_REF_PROPERTIES, key: { type: 'string', minLength: 1 }, value: { type: ['number', 'string'] } },
      },
      reversible: true,
      precheck: (asked: SlotRef & { key: string; value: number | string }) => {
        const slot = rackOf(getRack(), asked.body, asked.dimension).find((s) => s.slotId === asked.slotId);
        if (!slot) return { ok: false, reason: 'noSlot' };
        const definition = MODULE_CATALOG.get(slot.moduleId);
        const param = findParam(definition?.manifest, asked.key);
        if (!definition || !param) return { ok: false, reason: 'unknownParameter' };
        const target = { ...asked, value: valueFromText(param, asked.value) };
        // A monitor control (an Audition) is the running voice's, set from its panel: never stored.
        if (param.monitor) return { ok: false, reason: 'monitorControl' };
        if (!paramFits(definition.manifest, param, target.value)) return { ok: false, reason: 'outOfRange' };
        // A polyphony, a chord's size: a structural value can take the notes past the lane budget. A
        // lanes-out value (Notes, Repeats) lowers the instrument's Voices to fit instead (MIDI standard
        // §2); a polyphony past it is refused.
        if (param.reactivity === 'structural') {
          const next = rackOf(getRack(), target.body, target.dimension)
            .map((s) => (s === slot ? { ...s, params: { ...s.params, [target.key]: target.value } } : s));
          const notes = noteChainProblem(isLanesParam(definition.manifest, target.key) ? fitted(next) : next);
          if (notes) return { ok: false, reason: notes };
        }
        const inTurn = turning === paramTurn(target);
        return { ok: true, willMutate: !inTurn && valueOf(slot, target.key) !== target.value };
      },
      execute: (target: SlotRef & { key: string; value: number | string }, _ctx: unknown, meta: InvokeMeta) => {
        const { body, dimension, slotId, key } = target;
        const turn = paramTurn(target);
        const slots = rackOf(getRack(), body, dimension);
        const slot = slots.find((s) => s.slotId === slotId)!;
        const manifest = MODULE_CATALOG.get(slot.moduleId)?.manifest;
        const value = typeof target.value === 'string' ? valueFromText(findParam(manifest, key), target.value) : target.value;
        if (turning !== turn && valueOf(slot, key) === value) return;
        // A turn fits from the rack as it began, so a drag past the budget and back leaves Voices be.
        if (turning !== turn) turnStart = slots;
        turning = meta?.mode === 'preview' ? turn : null;
        // Notes or Repeats past the budget take the instrument's Voices down with them, in one step.
        const lanes = !!manifest && isLanesParam(manifest, key);
        const base = lanes ? turnStart : slots;
        const next = base.map((s) => (s.slotId === slotId ? { ...s, params: { ...s.params, [key]: value } } : s));
        const fit = lanes ? fitVoices(next) : null;
        setRack(withRack(getRack(), body, dimension, fit?.slots ?? next));
        if (!turning) markDirty();
        // A module this body doesn't take (a stored rack had it there) keeps the value and runs bypassed: say why.
        const bypassed = notOfferedWords(manifest, body);
        // What lane fitting did, for the module's screen to say ("Voices 8 → 5").
        return fit || bypassed ? { ...(fit ? { voices: { from: fit.from, to: fit.to } } : {}), ...(bypassed ? { bypassed } : {}) } : undefined;
      },
    },
    {
      name: 'rack.setModuleParams',
      kind: 'mutation',
      description:
        "Set several parameters of one module in a sound rack at once (a step sequencer's pattern: a drawn line, a whole row). Each value as rack.setModuleParam takes it. Mode `preview` while a gesture runs; `commit` ends it. One gesture is one undo step; `turn` names one gesture across modules and clips (rack.setClip and rack.setPattern take it too).",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId', 'values'],
        properties: {
          ...SLOT_REF_PROPERTIES,
          // By parameter key; precheck holds each to its parameter.
          values: PARAM_VALUES_ARG,
          turn: { type: 'string' },
        },
      },
      reversible: true,
      precheck: (target: SlotRef & { values: Record<string, number | string> }) => {
        const slot = rackOf(getRack(), target.body, target.dimension).find((s) => s.slotId === target.slotId);
        if (!slot) return { ok: false, reason: 'noSlot' };
        const definition = MODULE_CATALOG.get(slot.moduleId);
        const entries = Object.entries(target.values ?? {})
          .map(([key, value]): [string, number | string] => [key, typeof value === 'string' ? valueFromText(findParam(definition?.manifest, key), value) : value]);
        if (!definition || !entries.length) return { ok: false, reason: 'unknownParameter' };
        for (const [key, value] of entries) {
          const param = findParam(definition.manifest, key);
          if (!param) return { ok: false, reason: 'unknownParameter' };
          if (param.monitor) return { ok: false, reason: 'monitorControl' };
          // Structural values reshape the voice: they go one at a time, through rack.setModuleParam.
          if (param.reactivity === 'structural') return { ok: false, reason: 'structural' };
          if (!paramFits(definition.manifest, param, value)) return { ok: false, reason: 'outOfRange' };
        }
        const inTurn = turning === paramTurn(target);
        return { ok: true, willMutate: !inTurn && entries.some(([key, value]) => valueOf(slot, key) !== value) };
      },
      execute: (target: SlotRef & { values: Record<string, number | string>; turn?: string }, _ctx: unknown, meta: InvokeMeta) => {
        const { body, dimension, slotId } = target;
        const turn = paramTurn(target);
        const slots = rackOf(getRack(), body, dimension);
        const slot = slots.find((s) => s.slotId === slotId)!;
        const manifest = MODULE_CATALOG.get(slot.moduleId)?.manifest;
        const values = Object.fromEntries(Object.entries(target.values).map(([key, value]) => [key, typeof value === 'string' ? valueFromText(findParam(manifest, key), value) : value]));
        if (turning !== turn && Object.entries(values).every(([key, value]) => valueOf(slot, key) === value)) return;
        turning = meta?.mode === 'preview' ? turn : null;
        setRack(withRack(getRack(), body, dimension, slots.map((s) => (s === slot ? { ...s, params: { ...s.params, ...values } } : s))));
        if (!turning) markDirty();
      },
    },
    {
      name: 'rack.setClip',
      kind: 'mutation',
      description:
        `Set one clip of a World dimension's clip set: the notes its notes instrument plays when no generator leads it. \`clip\` is { notes: [{ id, pitch 0…127, start beats, length beats, velocity 1…127, release?, chance? 0…100, muted? }], loopStart, loopLength, name? (at most ${MAX_CLIP_NAME} characters), start? (where a launch plays it from, beats; absent: its loop start) } in beats from the clip start, or null to empty its place. A name or start left out stays the place's. A beat is a quarter note: a 1/16 is 0.25, a 1/8 0.5, a 1/8T 1/3, a bar of 4/4 is 4. \`place\` is 0 … ${CLIP_PLACES - 1} (clip 1 is 0); absent: the playing clip's place. An empty place holding a clip neither plays nor launches until launched (rack.setClips). Mode \`preview\` while a gesture runs; \`commit\` ends it. One gesture is one undo step; \`turn\` names one gesture across clips and sequencers (rack.setPattern takes it too).`,
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'clip'],
        properties: { body: BODY_ARG, dimension: DIMENSION_ARG, clip: CLIP_ARG, place: { type: 'integer', minimum: 0, maximum: CLIP_PLACES - 1 }, turn: { type: 'string' } },
      },
      reversible: true,
      precheck: (target: ClipTarget) => {
        if (target.body !== 'world') return { ok: false, reason: 'worldOnly' };
        if (!bodyOf(getRack(), 'world')?.dimensions.some((d) => d.id === target.dimension)) return { ok: false, reason: 'noDimension' };
        const set = clipsOf(getRack(), 'world', target.dimension);
        const next = clipEdit(set, target);
        if (!next) return { ok: false, reason: 'noPlace' };
        const clip = next.clips[placeOf(set, target)];
        if (clip && clip.notes.length > MAX_CLIP_NOTES) return { ok: false, reason: 'clipTooLong' };
        if (clipSetNotes(next) > MAX_CLIP_SET_NOTES) return { ok: false, reason: 'clipsTooBig' };
        const inTurn = turning === clipTurn(target);
        return { ok: true, willMutate: !inTurn && JSON.stringify(next) !== JSON.stringify(set) };
      },
      execute: (target: ClipTarget, _ctx: unknown, meta: InvokeMeta) => {
        const turn = clipTurn(target);
        const set = clipsOf(getRack(), 'world', target.dimension);
        const next = clipEdit(set, target)!;
        if (turning !== turn && JSON.stringify(next) === JSON.stringify(set)) return;
        turning = meta?.mode === 'preview' ? turn : null;
        setRack(withClips(getRack(), 'world', target.dimension, next));
        if (!turning) markDirty();
      },
    },
    {
      name: 'rack.setClips',
      kind: 'mutation',
      description:
        `Set a World dimension's whole clip set: { v: 1, clips: [clip | null, …] (at most ${CLIP_PLACES} places, clips[0] is clip 1, each as rack.setClip takes it), playing: the place that plays or null (stopped), next?: a launch waiting (a place, or null for a stop), at?: the transport beat it waits for, launched?: { at, start } }. Launching a clip names it in \`next\` with the beat in \`at\`; the launcher makes it on that beat and writes \`playing\` (with \`launch: true\`: no undo step of its own, the step is the one that named it). A launch waiting is not saved. At most ${MAX_CLIP_NOTES} notes per clip and ${MAX_CLIP_SET_NOTES} together. Mode \`preview\` while a gesture runs; \`commit\` ends it. One gesture is one undo step; \`turn\` names one gesture across several dimensions (their previews, then the last one's commit).`,
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'clips'],
        properties: { body: BODY_ARG, dimension: DIMENSION_ARG, clips: CLIP_SET_ARG, launch: { type: 'boolean' }, turn: { type: 'string' } },
      },
      reversible: true,
      precheck: (target: { body: BodyKey; dimension: DimensionId; clips: unknown; launch?: boolean; turn?: string }) => {
        if (target.body !== 'world') return { ok: false, reason: 'worldOnly' };
        if (!bodyOf(getRack(), 'world')?.dimensions.some((d) => d.id === target.dimension)) return { ok: false, reason: 'noDimension' };
        const raw = target.clips as { clips?: unknown[] } | null;
        if (Array.isArray(raw?.clips) && raw.clips.length > CLIP_PLACES) return { ok: false, reason: 'clipsTooBig' };
        const next = normalizeClipSet(target.clips);
        if (next.clips.some((clip) => clip && clip.notes.length > MAX_CLIP_NOTES)) return { ok: false, reason: 'clipTooLong' };
        if (clipSetNotes(next) > MAX_CLIP_SET_NOTES) return { ok: false, reason: 'clipsTooBig' };
        // A launch's own write is part of the step that named it: undoing that step takes both back.
        if (target.launch) return { ok: true, willMutate: false };
        const inTurn = turning === clipsTurn(target);
        return { ok: true, willMutate: !inTurn && JSON.stringify(next) !== JSON.stringify(clipsOf(getRack(), 'world', target.dimension)) };
      },
      execute: (target: { body: BodyKey; dimension: DimensionId; clips: unknown; launch?: boolean; turn?: string }, _ctx: unknown, meta: InvokeMeta) => {
        const next = normalizeClipSet(target.clips);
        // A launch made lands in the middle of whatever gesture runs: that gesture stays one step.
        if (target.launch) {
          setRack(withClips(getRack(), 'world', target.dimension, next));
          if (!turning) markDirty();
          return;
        }
        const turn = clipsTurn(target);
        if (turning !== turn && JSON.stringify(next) === JSON.stringify(clipsOf(getRack(), 'world', target.dimension))) return;
        turning = meta?.mode === 'preview' ? turn : null;
        setRack(withClips(getRack(), 'world', target.dimension, next));
        if (!turning) markDirty();
      },
    },
    {
      name: 'rack.setPattern',
      kind: 'mutation',
      description:
        "Set a sequencer's content in a sound rack. A Step Sequencer's `pattern` is { v: 1, patterns: [{ name?, values (by key: on01 … chance32, start, length, octLength, lenLength, velLength, chanceLength) } | null, …] }, patterns[0] being pattern 1, at most 16 (its playing values are the module's parameters). A Drum Sequencer's `pattern` is { v: 1, beats: [{ bars: 1|2|4|8, hits: [[voice 0…31, step 0…127, velocity 1…127, chance 0…100, ratchet 1…4, offset −50…50], …] }] }, beats[0] being beat 1; a step is a 1/16 note, 16 to a bar (step 4 is the second quarter note); at most 16 384 hits. `values` (optional) are parameters of the same module written with it, as rack.setModuleParams takes them (a pattern switch writes the pattern's values and which one plays). `launch: true` marks the write that makes a waiting pattern switch: it is no undo step of its own (the step is the one that named the switch). Mode `preview` while a gesture runs; `commit` ends it. One gesture is one undo step; `turn` names one gesture across sequencers and clips (rack.setClip takes it too).",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId', 'pattern'],
        properties: { ...SLOT_REF_PROPERTIES, pattern: PATTERN_ARG, values: PARAM_VALUES_ARG, launch: { type: 'boolean' }, turn: { type: 'string' } },
      },
      reversible: true,
      precheck: (target: SlotRef & { pattern: unknown; values?: Record<string, number | string>; launch?: boolean; turn?: string }) => {
        const slot = rackOf(getRack(), target.body, target.dimension).find((s) => s.slotId === target.slotId);
        if (!slot) return { ok: false, reason: 'noSlot' };
        const definition = MODULE_CATALOG.get(slot.moduleId);
        if (!definition || !(isDrumsPlayerDefinition(definition) || slot.moduleId === STEP_SEQUENCER_ID)) return { ok: false, reason: 'noPattern' };
        const entries = Object.entries(target.values ?? {})
          .map(([key, value]): [string, number | string] => [key, typeof value === 'string' ? valueFromText(findParam(definition.manifest, key), value) : value]);
        for (const [key, value] of entries) {
          const param = findParam(definition.manifest, key);
          if (!param || param.monitor || param.reactivity === 'structural') return { ok: false, reason: 'unknownParameter' };
          if (!paramFits(definition.manifest, param, value)) return { ok: false, reason: 'outOfRange' };
        }
        const raw = target.pattern as { beats?: Array<{ hits?: unknown[] }> } | null;
        const hits = (raw?.beats ?? []).reduce((sum, beat) => sum + (Array.isArray(beat?.hits) ? beat.hits.length : 0), 0);
        if (hits > MAX_DRUM_HITS) return { ok: false, reason: 'patternTooBig' };
        const inTurn = turning === patternTurn(target);
        const moved = entries.some(([key, value]) => valueOf(slot, key) !== value);
        // A launch's own write is part of the step that named it: undoing that step takes both back.
        if (target.launch) return { ok: true, willMutate: false };
        return { ok: true, willMutate: !inTurn && (moved || JSON.stringify(normalizeSlotPattern(slot.moduleId, target.pattern)) !== JSON.stringify(slot.pattern ?? null)) };
      },
      execute: (target: SlotRef & { pattern: unknown; values?: Record<string, number | string>; turn?: string }, _ctx: unknown, meta: InvokeMeta) => {
        const { body, dimension, slotId } = target;
        const turn = patternTurn(target);
        const slots = rackOf(getRack(), body, dimension);
        const slot = slots.find((s) => s.slotId === slotId)!;
        const manifest = MODULE_CATALOG.get(slot.moduleId)?.manifest;
        const values = Object.fromEntries(Object.entries(target.values ?? {})
          .map(([key, value]) => [key, typeof value === 'string' ? valueFromText(findParam(manifest, key), value) : value]));
        const next = normalizeSlotPattern(slot.moduleId, target.pattern);
        const moved = Object.entries(values).some(([key, value]) => valueOf(slot, key) !== value);
        if (turning !== turn && !moved && JSON.stringify(next) === JSON.stringify(slot.pattern ?? null)) return;
        turning = meta?.mode === 'preview' ? turn : null;
        setRack(withRack(getRack(), body, dimension, slots.map((s) => (s === slot ? { ...s, pattern: next, ...(moved ? { params: { ...s.params, ...values } } : {}) } : s))));
        if (!turning) markDirty();
      },
    },
    {
      name: 'rack.setAsset',
      kind: 'mutation',
      description:
        "Set what a module in a sound rack plays besides its values: a Sampler's `instrument`, `builtin:<library>/<instrument>` (e.g. builtin:vcsl/marimba; the libraries list them). The voice loads it and swaps it in; the module keeps every value. Never on an axis or a toggle.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId', 'key', 'ref'],
        properties: { ...SLOT_REF_PROPERTIES, key: { type: 'string', minLength: 1 }, ref: { type: 'string', minLength: 1, maxLength: 200 } },
      },
      reversible: true,
      precheck: (target: SlotRef & { key: string; ref: string }) => {
        const slot = rackOf(getRack(), target.body, target.dimension).find((s) => s.slotId === target.slotId);
        if (!slot) return { ok: false, reason: 'noSlot' };
        const asset = MODULE_CATALOG.get(slot.moduleId)?.manifest.assets?.find((a) => a.key === target.key);
        if (!asset) return { ok: false, reason: 'noAsset' };
        if (!parseInstrumentRef(target.ref)) return { ok: false, reason: 'badAsset' };
        return { ok: true, willMutate: (slot.assets?.[target.key] ?? asset.default) !== target.ref };
      },
      execute: (target: SlotRef & { key: string; ref: string }) => {
        const { body, dimension, slotId, key, ref } = target;
        const slots = rackOf(getRack(), body, dimension);
        setRack(withRack(getRack(), body, dimension, slots.map((s) => (s.slotId === slotId ? { ...s, assets: { ...(s.assets ?? {}), [key]: ref } } : s))));
        markDirty();
      },
    },
    {
      name: 'rack.setMixerParam',
      kind: 'mutation',
      description:
        "Set one of the Main mix's parameters (the Orbiter's, with or without a Star; World + Moon → Main mix → the Star's effects, if any → Out): `worldLevel` or `moonLevel` (dB, −60 is off, up to +6; each the level of its body's dimensions together), or a body's switch, `worldMute`, `worldSolo`, `moonMute`, `moonSolo` (`off` / `on`: Mute silences that body in the mix; Solo plays only the soloed bodies; Mute wins). The Moon's only while there is a Moon (else `noMoon`). Mode `preview` while a knob turns; `commit` ends the turn. One turn is one undo step. A parameter a Star axis or toggle drives follows it instead.",
      inputSchema: {
        type: 'object',
        required: ['key', 'value'],
        properties: { key: { type: 'string', enum: [...STAR_MIXER_PARAMS] }, value: { type: ['number', 'string'] } },
      },
      reversible: true,
      precheck: ({ key, value: asked }: { key: string; value: number | string }) => {
        const value = valueFromText(mixerParam(key), asked);
        // The Main mix is the Orbiter's; the Moon's values wait for a Moon.
        if (isMoonMixerParam(key) && !bodyOf(getRack(), 'moon')) return { ok: false, reason: 'noMoon' };
        const refused = mixerValueRefusal(key, value);
        if (refused) return { ok: false, reason: refused };
        if (isMixerSwitch(key)) return { ok: true, willMutate: mixerOf(getRack())[key] !== value };
        return { ok: true, willMutate: turning !== `mixer:${key}` && mixerOf(getRack())[key as keyof MixerValues] !== value };
      },
      execute: ({ key, value: asked }: { key: string; value: number | string }, _ctx: unknown, meta: InvokeMeta) => {
        const value = valueFromText(mixerParam(key), asked);
        const turn = `mixer:${key}`;
        const rack = getRack();
        if (turning !== turn && mixerOf(rack)[key as keyof MixerValues] === value) return;
        turning = meta?.mode === 'preview' ? turn : null;
        setRack(withMixer(rack, { [key]: value }));
        if (!turning) markDirty();
      },
    },
    {
      name: 'rack.setMixSwitch',
      kind: 'mutation',
      description:
        "Set a Solo or a Mute (`kind`): a World or Moon dimension's Channel's (`dimension`), or, without one, the body's in the Main mix. `only` true also turns every other switch of that kind off, Channels and Main mix alike (⌘-click): on, it is the only one left on; off, none is. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['kind', 'body', 'on'],
        properties: {
          kind: { type: 'string', enum: [...MIX_SWITCH_KINDS] },
          body: { type: 'string', enum: ['world', 'moon'] },
          dimension: DIMENSION_ARG,
          on: { type: 'boolean' },
          only: { type: 'boolean' },
        },
      },
      reversible: true,
      precheck: (target: MixSwitchArgs) => {
        if (target.dimension && !rackOf(getRack(), target.body, target.dimension).some(isChannel)) return { ok: false, reason: 'noSlot' };
        return { ok: true, willMutate: mixSwitchWrites(rackSwitches(getRack(), target.kind), target, target.on, !!target.only).length > 0 };
      },
      execute: (target: MixSwitchArgs) => {
        const writes = mixSwitchWrites(rackSwitches(getRack(), target.kind), target, target.on, !!target.only);
        if (!writes.length) return;
        turning = null;
        let rack = getRack();
        const mixer: Record<string, string> = {};
        for (const write of writes) {
          const value = write.on ? 'on' : 'off';
          if (!write.dimension) {
            mixer[mixerSwitchKey(write.body, target.kind)] = value;
            continue;
          }
          const slots = rackOf(rack, write.body, write.dimension);
          rack = withRack(rack, write.body, write.dimension, slots.map((s) => (isChannel(s) ? { ...s, params: { ...s.params, [target.kind]: value } } : s)));
        }
        setRack(Object.keys(mixer).length ? withMixer(rack, mixer) : rack);
        markDirty();
      },
    },
    {
      name: 'visual.setPanel',
      kind: 'mutation',
      description:
        `How play shows a sound module of a dimension (\`slotId\`): its Panel on or off (\`on\`), and what it shows (\`show\`: \`screen\`, the module's own screen, or \`mapping\`, its mapped values as lines from min to max). Every Panel that is on shows in play, mapped or not, in the Panels' order (see visual.movePanel), in a grid of three columns and two rows: at most ${MAX_PANELS_ON} on, so a Panel comes on only while one of those places is free (else \`panelsFull\`). A module without a screen shows its lines either way. What is left out stays as it is; off keeps the choice for when it comes back on. One undo step. For a module with an embedded visual module (the Granular's Grain disk), \`scene\` sets that module's power in the same undo step.`,
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId'],
        properties: { ...SLOT_REF_PROPERTIES, on: { type: 'boolean' }, show: { type: 'string', enum: [...PANEL_SHOWS] }, scene: { type: 'boolean' } },
      },
      reversible: true,
      precheck: (target: PanelTarget) => {
        if (!hasDimension(target.body, target.dimension)) return { ok: false, reason: 'noDimension' };
        const was = devicePanelOf(getRack(), target.body, target.dimension, target.slotId);
        // A sound slot's Panel, or the Main mix's (Star I).
        if (!deviceThere(target) || !was) return { ok: false, reason: 'noSlot' };
        const next = panelAfter(was, target);
        if (next.on && !was.on && panelsFull(panelsOf(getRack(), target.body, target.dimension))) return { ok: false, reason: 'panelsFull' };
        const embedded = embeddedVisualOf(getRack(), target.body, target.dimension, target.slotId);
        if (target.scene !== undefined && !embedded && !embeddedOffer(target)) return { ok: false, reason: 'noScene' };
        const sceneMoves = target.scene !== undefined && (embedded ? embedded.on !== target.scene : target.scene);
        return { ok: true, willMutate: next.on !== was.on || next.show !== was.show || sceneMoves };
      },
      execute: (target: PanelTarget) => {
        const { body, dimension, slotId, scene } = target;
        let rack = getRack();
        const panels = panelsOf(rack, body, dimension);
        const was = panels.find((panel) => panel.slotId === slotId);
        const next = was && panelAfter(was, target);
        if (was && next && (next.on !== was.on || next.show !== was.show)) rack = withPanels(rack, body, dimension, panels.map((panel) => (panel === was ? next : panel)));
        // Its embedded visual module with it, in the same step: switched, or given back to a module saved without it.
        if (scene !== undefined) {
          const visual = visualRackOf(rack, body, dimension);
          const embedded = visual.find((slot) => slot.link === slotId);
          const offer = embeddedOffer(target);
          if (embedded && embedded.on !== scene) rack = withVisualRack(rack, body, dimension, visual.map((slot) => (slot === embedded ? { ...slot, on: scene } : slot)));
          else if (!embedded && scene && offer) rack = withVisualRack(rack, body, dimension, [...visual, visualOnArrival(body, offer.manifest.id, newVisualSlotId(rack, body, dimension), slotId)]);
        }
        if (rack === getRack()) return;
        turning = null;
        setRack(rack);
        markDirty();
      },
    },
    {
      name: 'visual.movePanel',
      kind: 'mutation',
      description:
        "Move a sound module's Panel (`slotId`) to `index` in its dimension's Panel order: the order play shows the Panels that are on, row by row in a grid of three columns and two rows. It is the Panels' own, apart from the sound rack's (a new module's Panel comes in where the module sits in the sound rack). One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId', 'index'],
        properties: { ...SLOT_REF_PROPERTIES, index: { type: 'integer', minimum: 0 } },
      },
      reversible: true,
      precheck: (target: SlotRef & { index: number }) => {
        if (!hasDimension(target.body, target.dimension)) return { ok: false, reason: 'noDimension' };
        const panels = panelsOf(getRack(), target.body, target.dimension);
        const from = panels.findIndex((panel) => panel.slotId === target.slotId);
        if (from < 0) return { ok: false, reason: 'noSlot' };
        return { ok: true, willMutate: Math.min(target.index, panels.length - 1) !== from };
      },
      execute: ({ body, dimension, slotId, index }: SlotRef & { index: number }) => {
        const panels = [...panelsOf(getRack(), body, dimension)];
        const from = panels.findIndex((panel) => panel.slotId === slotId);
        const to = Math.min(index, panels.length - 1);
        if (from < 0 || from === to) return;
        panels.splice(to, 0, ...panels.splice(from, 1));
        turning = null;
        setRack(withPanels(getRack(), body, dimension, panels));
        markDirty();
      },
    },
    {
      name: 'visual.add',
      kind: 'mutation',
      description:
        "Add a visual module (a 3D effect, or the World's Ring `ps.ring`, by `moduleId`) to a dimension's visual rack, at `index` (the end when left out): at most three per dimension; the Ring only in a World dimension, where it draws while that dimension is on show. It arrives on, at its designed look, reacting to its body's sound (Input = the body's group, at the module's designed React); an embedded module (the Grain disk) is its instrument's: it comes with its Granular and leaves with it, and is added here only to a Granular that has none, named by `link` (the Granular's slot id); it takes none of the three places. It is independent of the sound rack: its knobs are mapped like a sound module's, by its own slot id. One undo step. Returns its slot id.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'moduleId'],
        properties: { body: BODY_ARG, dimension: DIMENSION_ARG, moduleId: { type: 'string', minLength: 1 }, index: { type: 'integer', minimum: 0 }, link: { type: 'string', minLength: 1 } },
      },
      reversible: true,
      precheck: ({ body, dimension, moduleId, link }: { body: BodyKey; dimension: DimensionId; moduleId: string; link?: string }) => {
        if (!hasDimension(body, dimension)) return { ok: false, reason: 'noDimension' };
        const definition = SCENE_CATALOG.get(moduleId);
        if (!definition) return { ok: false, reason: 'unknownModule' };
        // The Ring is the World's alone.
        if (definition.manifest.bodies && !definition.manifest.bodies.includes(body)) return { ok: false, reason: 'wrongBody' };
        // An embedded module is its instrument's: it joins only the one that lost it, never the rack on its own.
        if (definition.manifest.link) return embedsIn(body, dimension, moduleId, link) ? { ok: true, willMutate: true } : { ok: false, reason: 'embedded' };
        if (link !== undefined) return { ok: false, reason: 'notLinked' };
        if (visualRackFull(getRack(), body, dimension)) return { ok: false, reason: 'rackFull' };
        return { ok: true, willMutate: true };
      },
      execute: ({ body, dimension, moduleId, index, link }: { body: BodyKey; dimension: DimensionId; moduleId: string; index?: number; link?: string }) => {
        const all = visualRackOf(getRack(), body, dimension);
        const slot = visualOnArrival(body, moduleId, newVisualSlotId(getRack(), body, dimension), link);
        if (link !== undefined) {
          applyVisualRack(body, dimension, [...all, slot]);
          return slot.slotId;
        }
        const own = ownVisualSlots(all);
        own.splice(Math.min(Math.max(index ?? own.length, 0), own.length), 0, slot);
        applyVisualRack(body, dimension, arranged(own, all));
        tutorialSignal('orbiter-visual-added');
        return slot.slotId;
      },
    },
    {
      name: 'visual.remove',
      kind: 'mutation',
      description:
        "Remove a visual module (`slotId`) from a dimension's visual rack, with the mappings that drove its knobs. No sound module is touched, and a later mapping of the sound module that suggested it never brings it back. One undo step.",
      inputSchema: { type: 'object', required: ['body', 'dimension', 'slotId'], properties: SLOT_REF_PROPERTIES },
      reversible: true,
      precheck: (target: SlotRef) => {
        const slot = visualSlotOf(target);
        if (!slot) return { ok: false, reason: 'noSlot' };
        // An embedded module leaves with its instrument; on its own it is switched off, not removed.
        return isEmbeddedVisual(slot) ? { ok: false, reason: 'embedded' } : { ok: true, willMutate: true };
      },
      execute: ({ body, dimension, slotId }: SlotRef) => {
        applyVisualRack(body, dimension, visualRackOf(getRack(), body, dimension).filter((slot) => slot.slotId !== slotId));
      },
    },
    {
      name: 'visual.move',
      kind: 'mutation',
      description:
        "Move a visual module (`slotId`) to `index` in its dimension's visual rack. Its mappings stay. Frame effects compose by the strongest of each kind, so their order does not change the picture; the first modules mount when a voice is past its budget. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId', 'index'],
        properties: { ...SLOT_REF_PROPERTIES, index: { type: 'integer', minimum: 0 } },
      },
      reversible: true,
      precheck: (target: SlotRef & { index: number }) => {
        const all = visualRackOf(getRack(), target.body, target.dimension);
        if (all.some((slot) => slot.slotId === target.slotId && isEmbeddedVisual(slot))) return { ok: false, reason: 'embedded' };
        // Its place among the modules of the rack's own: an embedded one has none.
        const slots = ownVisualSlots(all);
        const from = slots.findIndex((slot) => slot.slotId === target.slotId);
        if (from < 0) return { ok: false, reason: 'noSlot' };
        return { ok: true, willMutate: Math.min(target.index, slots.length - 1) !== from };
      },
      execute: ({ body, dimension, slotId, index }: SlotRef & { index: number }) => {
        const all = visualRackOf(getRack(), body, dimension);
        const slots = ownVisualSlots(all);
        const from = slots.findIndex((slot) => slot.slotId === slotId);
        const to = Math.min(index, slots.length - 1);
        if (from < 0 || from === to) return;
        slots.splice(to, 0, ...slots.splice(from, 1));
        applyVisualRack(body, dimension, arranged(slots, all));
      },
    },
    {
      name: 'visual.replace',
      kind: 'mutation',
      description:
        "Replace the visual module in `slotId` by another (`moduleId`), in the same place: it arrives as a new one does (visual.add), keeps the slot's power, and the mappings of the module that left go with it. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId', 'moduleId'],
        properties: { ...SLOT_REF_PROPERTIES, moduleId: { type: 'string', minLength: 1 } },
      },
      reversible: true,
      precheck: (target: SlotRef & { moduleId: string }) => {
        const slot = visualSlotOf(target);
        if (!slot) return { ok: false, reason: 'noSlot' };
        const definition = SCENE_CATALOG.get(target.moduleId);
        if (!definition) return { ok: false, reason: 'unknownModule' };
        if (definition.manifest.bodies && !definition.manifest.bodies.includes(target.body)) return { ok: false, reason: 'wrongBody' };
        // An embedded module takes no other's place, and none takes its.
        if (definition.manifest.link || isEmbeddedVisual(slot)) return { ok: false, reason: 'embedded' };
        return { ok: true, willMutate: slot.moduleId !== target.moduleId };
      },
      execute: ({ body, dimension, slotId, moduleId }: SlotRef & { moduleId: string }) => {
        const slots = visualRackOf(getRack(), body, dimension);
        const was = slots.find((slot) => slot.slotId === slotId)!;
        if (was.moduleId === moduleId) return;
        applyVisualRack(body, dimension, slots.map((slot) => (slot === was ? { ...visualOnArrival(body, moduleId, slotId), on: was.on } : slot)));
      },
    },
    {
      name: 'visual.set',
      kind: 'mutation',
      description:
        "Set a visual module (`slotId`, in a dimension's visual rack): its power (`on`; off, it is not mounted and costs nothing), its knobs (`params`, by key: `amount` and its own, each in its range), for a module with a colour of its own (the Ring) that colour (`color`: `#rrggbb`, or null to follow the look's primary), the sound it reacts to (`input`: `world`, `moon` or `star`, one analysis per body group; null for none), how much that sound's level moves what shows (`react`, 0 to 100 %), whether it shows while nothing plays (`stopped`). An embedded module (the Grain disk) has no Input and no React: it draws its instrument. What shows is amount × (1 − react + react × level) × gate, the gate being the transport unless `stopped` is on. What is left out stays as it is. Mode `preview` while a knob turns; `commit` ends the turn. One turn is one undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId'],
        properties: {
          ...SLOT_REF_PROPERTIES,
          on: { type: 'boolean' },
          params: { type: 'object', additionalProperties: { type: 'number' } },
          color: { type: ['string', 'null'] },
          input: { type: ['string', 'null'] },
          react: { type: 'number', minimum: 0, maximum: 100 },
          stopped: { type: 'boolean' },
        },
      },
      reversible: true,
      precheck: (target: VisualTarget) => {
        if (!hasDimension(target.body, target.dimension)) return { ok: false, reason: 'noDimension' };
        const was = visualSlotOf(target);
        if (!was) return { ok: false, reason: 'noSlot' };
        const manifest = SCENE_CATALOG.get(was.moduleId)?.manifest;
        if (!manifest) return { ok: false, reason: 'unknownModule' };
        for (const [key, value] of Object.entries(target.params ?? {})) {
          const param = findParam(manifest as unknown as ModuleManifest, key);
          if (!isMappable(param)) return { ok: false, reason: 'unknownParameter' };
          if (typeof value !== 'number' || value < param.min || value > param.max) return { ok: false, reason: 'outOfRange' };
        }
        if (target.color !== undefined && (!manifest.color || (target.color !== null && !HEX_COLOR.test(target.color)))) return { ok: false, reason: manifest.color ? 'badColor' : 'noColor' };
        if (target.input != null && !isOneOf(VISUAL_INPUTS, target.input)) return { ok: false, reason: 'invalidInput' };
        if (target.react !== undefined && !(target.react >= 0 && target.react <= 100)) return { ok: false, reason: 'outOfRange' };
        // An embedded module draws its instrument: it has no Input and no React.
        if (manifest.link && (target.input != null || target.react !== undefined)) return { ok: false, reason: 'embedded' };
        const inTurn = turning === visualTurn(target);
        return { ok: true, willMutate: !inTurn && JSON.stringify(visualAfter(was, target)) !== JSON.stringify(was) };
      },
      execute: (target: VisualTarget, _ctx: unknown, meta: InvokeMeta) => {
        const { body, dimension } = target;
        const was = visualSlotOf(target)!;
        const next = visualAfter(was, target);
        const turn = visualTurn(target);
        if (turning !== turn && JSON.stringify(next) === JSON.stringify(was)) return;
        turning = meta?.mode === 'preview' ? turn : null;
        setRack(withVisualRack(getRack(), body, dimension, visualRackOf(getRack(), body, dimension).map((slot) => (slot === was ? next : slot))));
        if (!turning) markDirty();
      },
    },
    {
      name: 'visual.setAuto',
      kind: 'mutation',
      description:
        "A dimension's Auto visuals (`auto`, on by default): on, adding a sound module also adds the visual module it suggests to the same dimension (while its visual rack has room), and mapping that sound module's parameter to an axis also maps that visual module's Amount to the same axis (when it is on and its Amount is on no axis yet). Off, nothing is added or mapped by itself. It acts at the moment of adding and of mapping, never later: what is there stays, and nothing ties the two afterwards (removing either never removes the other). One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'auto'],
        properties: { body: SLOT_REF_PROPERTIES.body, dimension: SLOT_REF_PROPERTIES.dimension, auto: { type: 'boolean' } },
      },
      reversible: true,
      precheck: ({ body, dimension, auto }: { body: BodyKey; dimension: DimensionId; auto: boolean }) => {
        if (!hasDimension(body, dimension)) return { ok: false, reason: 'noDimension' };
        if (typeof auto !== 'boolean') return { ok: false, reason: 'invalidAuto' };
        return { ok: true, willMutate: autoVisualsOf(getRack(), body, dimension) !== auto };
      },
      execute: ({ body, dimension, auto }: { body: BodyKey; dimension: DimensionId; auto: boolean }) => {
        setRack(withAutoVisuals(getRack(), body, dimension, auto));
        markDirty();
      },
    },
  ];

  return {
    descriptors: [...descriptors, ...look.descriptors],
    /** History moved or the document was replaced: the next move starts a new turn. */
    endTurn: () => {
      turning = null;
      look.endTurn();
      pruneMuted();
    },
    reconcile,
  };
}
