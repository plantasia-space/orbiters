// Rack description — the shape of a normalized record (normalizeRack output). Pure; see constants.ts.

import type { StepPatterns } from './stepPatterns';
import type { AxisKey, Curve, RACK_SCHEMA_VERSION, DimensionId, LfoId, LfoRateIn, LookColor, LookFont, PanelShow, StarMixerParam, VisualInput } from './constants';

/** A stored parameter value: a number, an enum option, or a switch. */
export type ParamValue = number | string | boolean;
export type ParamValues = Record<string, ParamValue>;

/**
 * The preset a module's values were last loaded from: its name, shown on the module, and for a
 * published library's preset where it is listed (the library's id and the preset's id in it). A
 * record of where the values came from, never a link: the values are the slot's own.
 */
export interface SlotPreset {
  name: string;
  library?: string;
  id?: string;
}

/** One module in a rack. `params` is sparse: only what the author changed. */
export interface RackSlot {
  slotId: string;
  moduleId: string;
  moduleVersion: string | null;
  params: ParamValues;
  /** Shown folded to its column in the Studio's drawer. Absent = open. */
  folded?: true;
  /**
   * Authored content too large for parameters, by its module: a Drum Sequencer's beats (absent = its
   * default beat), a Step Sequencer's 16 patterns (absent = the one in its values, as pattern 1).
   */
  pattern?: SlotPattern;
  /**
   * What it plays besides its values, by its manifest's asset key: an id of content kept elsewhere (a
   * Sampler's `instrument: 'builtin:vcsl/marimba'`), never a URL. Sparse: absent = the default.
   */
  assets?: Record<string, string>;
  /** The preset its values were last loaded from. Absent = none (it started at the module's own defaults). */
  preset?: SlotPreset;
}

/**
 * One hit of a drum beat: voice 0 … 31, step 0 … 127, velocity 1 … 127, chance 0 … 100 (%),
 * ratchet 1 … 4, offset −50 … 50 (% of a step).
 */
export type DrumHit = [voice: number, step: number, velocity: number, chance: number, ratchet: number, offset: number, tune?: number];

/** A beat: 1, 2, 4 or 8 bars of 16 steps, and its hits (sparse, sorted by voice then step). */
export interface DrumBeat {
  bars: 1 | 2 | 4 | 8;
  hits: DrumHit[];
  /** The name its author gave it (at most 12 characters); absent, it reads "Beat 7". */
  name?: string;
}

/** A Drum Sequencer's beats; `beats[0]` is beat 1. A beat past the end is empty, one bar. */
export interface DrumPattern {
  v: 1;
  beats: DrumBeat[];
}

/** What a slot's `pattern` holds: which one is its module's to say. */
export type SlotPattern = DrumPattern | StepPatterns;

/** An axis driving one parameter: `min → equilibrium → max`, a curve each side of the resting point. */
export interface AxisMapping {
  /** A slot id, `mixer`, or a body axis ref (`world.I`). */
  module: string;
  parameter: string;
  min: number;
  equilibrium: number;
  max: number;
  curveLow: Curve;
  curveHigh: Curve;
  /**
   * Only on a two-state switch: where in the axis travel (0…1, rest at 0.5) it flips on. The switch is
   * on strictly above it (strictly below with `inverse`), so at the default middle an axis at rest
   * leaves it off. `min`, `equilibrium` and `max` then name the travel and are not used.
   */
  threshold?: number;
  /** A switch only: on below the threshold instead of above it. */
  inverse?: true;
}

export interface RackAxis {
  /** The author's name for it ("Cuts"). Absent = named after what it drives. */
  name?: string;
  mappings: AxisMapping[];
  /** A World axis only: where its own LFO swings it. Absent = at rest. */
  lfo?: AxisLfoRecord;
}

/**
 * One LFO of the bank: how fast (its rate in, and the Hz, the Beats rate or the octave from a planet
 * that rate in reads), its Shape (0 … 1, along the Shape knob's stops) and its Depth (0 … 1). Shared by
 * every axis and module that reads it.
 */
export interface LfoDefinitionRecord {
  rateIn: LfoRateIn;
  hz: number;
  /** A Beats rate by its name (`1/4`): the bank reads a name it does not know as its default. */
  beats: string;
  /** ×2 per octave from the planet's value, −15 … 15. */
  octave: number;
  shape: number;
  depth: number;
}

/** A World axis's connection to its own LFO of the bank (the axis's in its dimension): the value it swings around (0 … 1, 0.5 at rest). */
export interface AxisLfoRecord {
  offset: number;
}

/**
 * A toggle flipping one two-state switch: a live off/on parameter of a module in one of the
 * dimension's racks, or its bypass (`MODULE_BYPASS`). Toggle on sets the switch on (a bypass: bypassed); with
 * `inverse`, toggle on sets it off. Toggle off leaves the switch at its panel value.
 */
export interface ToggleMapping {
  module: string;
  parameter: string;
  /** A switch: toggle on sets it off. A number: toggle on sets its minimum instead of its maximum. */
  inverse?: true;
  /** A number only: the value toggle on sets. Absent: its maximum (its minimum with `inverse`). */
  on?: number;
}

export interface RackToggle {
  /** The author's name for it. Absent = named after what it flips. */
  name?: string;
  mappings: ToggleMapping[];
}

/** One line of X/Y/Z toggles under a dimension's knobs. */
export type RackToggleLine = Record<AxisKey, RackToggle>;

/** One note of a clip, in beats from the clip start. */
export interface ClipNote {
  id: string;
  /** MIDI key, 0 … 127. */
  pitch: number;
  /** Beats ≥ 0. */
  start: number;
  /** Beats > 0. */
  length: number;
  /** 1 … 127. */
  velocity: number;
  /** Release velocity 0 … 127. Absent = 64. */
  release?: number;
  /** The chance the note plays on a pass, 0 … 100. Absent = 100. */
  chance?: number;
  /** Kept and drawn, never played. */
  muted?: true;
}

/**
 * The notes a notes instrument plays when no generator sits before it: the piano roll's clip. Beats
 * from the clip start; the loop plays up to its end, then repeats from its start.
 */
export interface Clip {
  notes: ClipNote[];
  loopStart: number;
  loopLength: number;
}

/**
 * A clip kept in a dimension's clip set: a piano-roll clip with its name and its launch start.
 */
export interface NoteClip extends Clip {
  /** The name its author gave it (at most 12 characters); absent, it reads "Clip 3". */
  name?: string;
  /** Where a launch plays it from, in beats from the clip start. Absent = its loop start. */
  start?: number;
}

/**
 * Where the playing clip was launched: on transport beat `at`, from clip beat `start` (its start marker
 * then). Every peer plays the same phase from it.
 */
export interface ClipLaunch {
  at: number;
  start: number;
}

/**
 * The clips a dimension keeps and launches: `CLIP_PLACES` places, one plays (or none: stopped). A launch
 * waits in `next` / `at` for its beat, as a Step Sequencer's pattern switch waits in its values, so the
 * tap is one undo step and a room's snapshot carries it. `next`, `at` and `launched` are one session's
 * transport: dropped at save.
 */
export interface ClipSet<C> {
  v: 1;
  /** By place, 0-based; null = an empty place. */
  clips: (C | null)[];
  /** The place that plays; null = stopped (the stop pad). */
  playing: number | null;
  /** A waiting launch: a place, or null = a waiting stop. Absent = nothing waits. */
  next?: number | null;
  /** The beat the waiting launch is made on. */
  at?: number;
  /** How the playing clip was launched. Absent = as the Orbiter opens: clip beat 0 on beat 0. */
  launched?: ClipLaunch;
}

/** A dimension's sound modules, in signal order. */
export interface DomainRack {
  rack: RackSlot[];
  /** Its piano-roll clips. Absent = one empty clip in place 1, playing. */
  clips?: ClipSet<NoteClip>;
}

/**
 * The Panel look (2D): a theme, and the colours and fonts that are its own. An absent colour or font
 * follows the theme. `theme` is a theme catalog id (a variant may follow: `th-001::dark`); null = the
 * default theme.
 */
export interface LookPanel {
  theme: string | null;
  colors: Partial<Record<LookColor, string>>;
  /** Font catalog ids. */
  fonts: Partial<Record<LookFont, string>>;
}

/** An Orbiter's look: the Panel. (The Ring is a module of a World dimension's visual rack.) */
export interface RackLook {
  panel: LookPanel;
}

/**
 * One sound module's Panel: whether play shows it, and as what. A dimension holds one per sound slot,
 * in the order play shows them (see DimensionVisual.panels).
 */
export interface DevicePanel {
  slotId: string;
  on: boolean;
  show: PanelShow;
}

/**
 * One module in a dimension's visual rack: a 3D effect the author added, on its dimension's body. Its
 * own knobs (`params`, sparse) are mapped by the dimension's axes and toggles like a sound slot's; the
 * mapping names this slot's id.
 */
export interface VisualSlot {
  slotId: string;
  moduleId: string;
  moduleVersion: string | null;
  /** Off costs nothing: it is not mounted. */
  on: boolean;
  params: ParamValues;
  /** The sound it reacts to. Absent = none: it follows its knobs and axes only. */
  input?: VisualInput;
  /**
   * How much the input's level moves what shows, 0 … 100 (%):
   * `shown = amount × (1 − react + react × level) × gate`. Absent = 0: the input is not read.
   */
  react?: number;
  /** It shows while nothing plays (a look). Absent = the transport gates it. */
  stopped?: true;
  /**
   * The sound slot whose arrival added it (the dimension's Auto visuals): a later mapping of that sound
   * module also maps this slot's Amount, and its suggestion is not offered twice. A memory, never a tie:
   * the sound module removed, the field goes and this module stays.
   */
  suggestedBy?: string;
  /**
   * A linked module only (one that draws an instrument's own events, the Grain disk): the instrument's
   * sound slot it reads, in place of an Input. The instrument removed or replaced, the link goes and it
   * draws nothing until linked again.
   */
  link?: string;
}

/**
 * A dimension's own look: its Panel when untied (the dimension shows it instead of the record's);
 * absent, it follows the record's.
 */
export interface DimensionLook {
  panel?: LookPanel;
}

/**
 * A dimension's visual part. `look`: what it has of its own (see DimensionLook); absent, it is tied.
 * `rack`: its visual modules, in the order the author keeps them. `panels`: one Panel per sound slot,
 * in the order play shows them, its own (a new module's comes in where the module sits in the sound
 * rack, and then the two orders are apart); at most `MAX_PANELS_ON` on (see `arrangePanels`).
 */
export interface DimensionVisual {
  look?: DimensionLook;
  rack: VisualSlot[];
  panels: DevicePanel[];
  /**
   * Auto visuals: adding a sound module also adds the visual module it suggests, and a new mapping of
   * that sound brings the visual module's Amount onto the same axis. It acts when adding and when
   * mapping, never later. Absent = on; stored only as `false`, switched off.
   */
  auto?: false;
}

/**
 * One dimension of a body: a sound rack, a visual rack, and the axes and toggles that drive both (a
 * mapping names a sound slot or a visual slot by its id).
 */
export interface RackDimension {
  id: DimensionId;
  enabled: boolean;
  sound: DomainRack;
  visual: DimensionVisual;
  axes: Record<AxisKey, RackAxis>;
  /** Its lines of on/off toggles: one to `MAX_TOGGLE_LINES`. */
  toggles: RackToggleLine[];
  /** The dimension's axes module shown folded in the Studio's drawer. Absent = open. */
  axesFolded?: true;
}

export interface RackRouting {
  /** Stages run in series; the dimensions in a stage run in parallel. */
  stages: DimensionId[][];
}

export interface RackBody {
  dimensions: RackDimension[];
  routing: RackRouting;
}

/** The Moon: what it hears comes from the World dimensions' sends (their Channels). */
export type MoonBody = RackBody;

/** The Star: effects over the Main mix, when the author adds one. */
export type StarBody = RackBody;

/** The Main mix: each body's level and switches, the Orbiter's own (sparse: absent = its default). */
export interface RackMixer {
  params: Partial<Record<StarMixerParam, ParamValue>>;
}

export interface RackRecord {
  schemaVersion: typeof RACK_SCHEMA_VERSION;
  /** The tied look: every dimension without its own. */
  look: RackLook;
  /** The LFO bank, by LFO: only the ones changed. Absent = every LFO at its default. */
  lfos?: Partial<Record<LfoId, LfoDefinitionRecord>>;
  /** The Main mix, World + Moon on the way out: there with or without a Star. */
  mixer: RackMixer;
  /** What the Orbiter plays in: only the values its author set. Absent = none set. */
  play?: RackPlay;
  bodies: { world: RackBody; moon: MoonBody | null; star: StarBody | null };
}

/**
 * The Orbiter's own key, scale, tempo and launch grid: what play starts from when nothing outranks
 * them. The audio does: its listener's and its owner's track settings, then what its analysis found,
 * lead tempo and key; the Orbiter's are the base under them (sync/playBase.ts).
 */
export interface RackPlay {
  /** The key: root 0 (C) … 11 (B), and a scale id (null: none, only the key). */
  tonality?: { root: number; scale: string | null };
  /** BPM. */
  tempo?: number;
  /** By name, as the pickers show it: '1bar', '2bar', '1/16', '1/8T', 'none' (launches fire at once).
   *  A name, not bars: a note value's length in bars depends on the meter it plays in. */
  launchGrid?: string;
}

/** One rule a record breaks: a code the UI and tests speak, where, and why. */
export interface RackIssue {
  code: string;
  path: string;
  message: string;
}
