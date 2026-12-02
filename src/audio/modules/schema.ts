// Module manifest v2 — the typed shape of a module and its validation (MODULE_DESIGN_STANDARD.md §3, §9, §10).
//
// Pure data checks, no Tone, no DOM. The registry runs them at load, so an invalid module is reported
// missing rather than half-loaded; the tests run them against every committed module.

import {
  BODY_KEYS, DOMAINS, MODULE_KINDS, CURVES, PARAM_CURVES, DEFAULT_CURVE, MODULE_BYPASS, MAX_NOTE_LANES, isOneOf, type BodyKey, type Curve, type Domain,
  type ModuleKind, type ParamCurve,
} from '../../rack/constants';
import type { StepPatterns } from '../../rack/stepPatterns';
import type { ParamValues } from '../../rack/types';
import type { SlotNotes } from '../../rack/validate';
import type { ModulePanelReading, ModulePanelScreen } from 'plantasia.space-design/react/module-components';
import type { FaustArtifact } from './engines/faust/faustArtifact';
import type { Tonality } from '../../sync/tonality';
import type { Keymap } from '../notes/keyNames';
import type { InstrumentHeld, InstrumentLoad } from '../samples/instrumentLoads';
import type { HostInstrumentFactory, InstrumentLocks } from './instrumentHost';
import { bargraphLabels, validateDspBinding } from './engines/faust/dspBinding';
import { SCENE_GROUPS, SCENE_GROUP_SPECS, type SceneGroup } from '../../visual/sceneGroups';

export type { ModuleKind, Curve } from '../../rack/constants';
import type { ParamValue } from '../../rack/types';
import type { BodyRates, LfoId, LfoRateIn, LfoValues } from '../../input/lfoBankModel';
import type { ClockSource } from '../notes/clock';
export type { ParamValue, ParamValues } from '../../rack/types';

export const PARAM_TYPES = Object.freeze(['float', 'int', 'enum', 'text'] as const);
export const REACTIVITIES = Object.freeze(['live', 'structural'] as const);
/**
 * A module family that reads and plays differently from the rest: `one`, a one-knob module (one
 * Amount, everything else automatic, no Output section). The picker groups a category's modules and
 * the panel's header wears its badge.
 */
export const MODULE_CATEGORIES = Object.freeze(['one'] as const);
export type ModuleCategory = (typeof MODULE_CATEGORIES)[number];

export const CONTROL_KINDS = Object.freeze(['knob', 'stepped', 'box', 'slider', 'vslider', 'knob-s', 'keys', 'amount'] as const);

export type ParamType = (typeof PARAM_TYPES)[number];
/** The capability vocabulary (entangled-worlds-orbiters-shared): live moves the running sound, structural rebuilds the voice. */
export type Reactivity = (typeof REACTIVITIES)[number];
/**
 * The arrow control a parameter is drawn with (default 'knob', 64 px): 'stepped' for up to 32 positions,
 * 'box' for long discrete ranges, 'knob-s' (38 px) for a trim (the Output section, a fine trim), 'keys' for a scale drawn on one octave of Keys (an int 12-bit mask of
 * semitones above a root, bit i = interval i; the definition's `keys` says what the keys show),
 * 'amount' for a table cell of a modulation grid (blank at 0, else its value and a bipolar bar,
 * dragged up or down).
 */
export type ControlKind = (typeof CONTROL_KINDS)[number];

/** How a parameter's knob turns. A centre origin sits on 0 when the range crosses it, else the middle, unless `originValue` says. */
export interface KnobSettings {
  origin?: 'start' | 'center';
  originValue?: number;
  sweep?: number;
  detent?: number;
  /** Ticks on the rim (a normal speed, a stop), which the value snaps to within the detent. */
  marks?: readonly number[];
  /** Draw the compass rose, as the navigation knob does: the knob turns an Orbiter's axis. */
  rose?: boolean;
}

interface ParamBase {
  /** Stored in slot.params and named by axis mappings; never a FAUST path. */
  key: string;
  caption: string;
  unit?: string | null;
  /**
   * Formatter id, e.g. 'db' (signed, with its unit), 'percent', 'hz' (Hz, then kHz), 'note' (a MIDI note's
   * name, C3 = 60: "C-2" … "G8"), 'pitch-class' ("C" … "B", sharps). The unit reads after the value,
   * never in the caption.
   */
  display?: string | null;
  reactivity: Reactivity;
  /**
   * Part of a generator's pattern (a step's key, a drum cell): live, so an edit plays at once with no
   * recompile, but never axis-mapped or toggled, so the pickers stay clean. Presets carry it as usual.
   */
  pattern?: true;
  /**
   * `false`: live, but never driven by an axis (a Scale's root: cyclic, with no "off"). It suggests
   * no mapping. Absent = mappable when live.
   */
  mappable?: false;
  /**
   * A value the panel and screen keep, never sent to the unit: it names or arms what other values do
   * (Chord's Set, whose pick writes the set's cells; its Capture). Live, stored and carried by presets,
   * never axis-mapped. No .dsp control.
   */
  ui?: true;
  /**
   * A value the host plays, not the .dsp: the definition's `expression` reads it and writes the
   * instrument's engine controls (Axis Notes' mod wheel and pressure). Live, stored, carried by presets
   * and axis-mapped like any other; no .dsp control.
   */
  host?: true;
  /**
   * Set by the Orbiter while its Follow switch is on: the panel shows the Orbiter's tonality here
   * (its root, or its scale) behind a padlock, live as it changes, and keeps the stored value for when
   * the switch is turned off.
   */
  follows?: FollowsTonality;
  /**
   * A monitor control (MODULE_DESIGN_STANDARD.md §3, "Monitor controls"): for listening while you set
   * something (a Utility's Audition, its Solo M / Solo S). The Studio sets it on the running unit only:
   * never in slot.params, a preset, an axis, a toggle or an export, so it is off on every load. Live;
   * its default is the neutral value.
   */
  monitor?: true;
  /** One line for describe() and the assistant's catalogue. */
  description?: string;
}

/**
 * When a control shows (a parameter's or a group enum's `when`): each named enum of this module holds
 * one of its values; a list of such conditions shows it while any one holds (Bass mono in Mid/Side, or
 * in Stereo with two channels and Mono off).
 */
export type When = Readonly<Record<string, readonly string[]>> | readonly Readonly<Record<string, readonly string[]>>[];

/** Whether `when` holds at these values (always, without one). */
export function whenHolds(when: When | undefined, values: Readonly<Record<string, unknown>>): boolean {
  if (when === undefined) return true;
  const all = (rule: Readonly<Record<string, readonly string[]>>) => Object.entries(rule).every(([key, options]) => options.includes(String(values[key])));
  return Array.isArray(when) ? when.some(all) : all(when as Readonly<Record<string, readonly string[]>>);
}

/** A parameter the Orbiter's tonality sets while `param` (an enum of this module) holds one of `values`. */
export interface FollowsTonality {
  param: string;
  values: readonly string[];
  /** Which half of the tonality it shows: a pitch class 0 … 11, or a scale (an enum of scale ids). */
  tonality: 'root' | 'scale';
  /** The option that reads "no scale", for an Orbiter that has none (a scale enum only). */
  none?: string;
  /** Why it is locked, in the tooltip: "following the Orbiter's tonality". */
  note: string;
}

/** A parameter's suggested axis mapping: any of min, equilibrium, max and the two curves. */
export interface MappingShapeSuggestion {
  min?: number;
  equilibrium?: number;
  max?: number;
  curveLow?: Curve;
  curveHigh?: Curve;
}

export interface MappingSuggestion extends MappingShapeSuggestion {
  /**
   * Where one of the module's enums changes what "no effect" is (a cutoff is open at the top on a
   * low-pass, at the bottom on a high-pass): per option, fields laid over the ones above.
   */
  byOption?: { param: string; options: Readonly<Record<string, MappingShapeSuggestion>> };
}

/** A float or int: a knob (or another arrow control), and what an axis can drive. */
export interface NumberParam extends ParamBase {
  type: 'float' | 'int';
  min: number;
  max: number;
  default: number;
  /** An int's step is a whole number. */
  step?: number;
  /** Decimals shown in the readout. */
  precision?: number;
  /** The natural domain; 'exp' and 'log' need min > 0. 'symlog' crosses or starts at 0 and needs a `knee`. */
  curve?: ParamCurve;
  /** The `symlog` curve's knee, in the parameter's unit: finer than linear within it, logarithmic beyond. */
  knee?: number;
  control?: ControlKind;
  knob?: KnobSettings;
  /**
   * Where a new axis mapping of this parameter starts (§3): at rest (equilibrium) where it has no
   * effect, and something different at each end. Each field left out falls back to min, default,
   * max and 'lin'. Only a starting point: the author reshapes the mapping in the axes module.
   */
  mapping?: MappingSuggestion;
  /**
   * Not applicable while `param` (an enum of this module) holds one of `values`: the setting ignores
   * it (a gain on a cut). The panel dims it and reads "n/a"; the value is kept, and it stays live.
   * Several rules: n/a while any holds, with the first one's note.
   */
  na?: NotApplicable | readonly NotApplicable[];
  /**
   * A place in its group that several parameters take in turn (Morph or Drive): the one whose `when`
   * holds is drawn there (every one, should several), and with none the place stays empty, so the
   * group never changes width while one holds.
   */
  slot?: string;
  /**
   * Shown only while each named enum of this module holds one of its values. With `slot`, the place
   * keeps its width; without one, the hidden control frees its place (a Scale's root while it follows).
   */
  when?: When;
  /**
   * A structural int that is a constant of the compiled program, its value the constant's number (a
   * Wavetable Synth's Unison 1 … 4 → `U`). `perVoice`: each note voice runs that many copies, so the
   * copies count against the voice budget: lanes × value ≤ MAX_NOTE_LANES, and the instrument plays
   * at most MAX_NOTE_LANES / value of its own polyphony. No .dsp control.
   */
  program?: { constant: string; perVoice?: boolean };
}

export interface NotApplicable {
  /** An enum of this module, or a number parameter (its values then numbers, written as text: '100'). */
  param: string;
  values: readonly string[];
  /** And only while each of these enums of this module holds one of its values too (Latch on, under Key down). */
  and?: Readonly<Record<string, readonly string[]>>;
  /** Why, in the tooltip: "not used by cuts or the notch". */
  note: string;
}

/** Why a parameter is n/a at these values (the first rule that holds), or null while it applies. */
export function notApplicable(na: NotApplicable | readonly NotApplicable[] | undefined, values: Readonly<Record<string, unknown>>): string | null {
  const holds = (key: string, options: readonly string[]) => options.includes(String(values[key]));
  const rules: readonly NotApplicable[] = na === undefined ? [] : 'param' in na ? [na] : na;
  const found = rules.find((rule) => holds(rule.param, rule.values) && Object.entries(rule.and ?? {}).every(([key, options]) => holds(key, options)));
  return found ? found.note : null;
}

/** A choice: its options are those of the group enum that names it; the default is an option value. */
export interface EnumParam extends ParamBase {
  type: 'enum';
  default: string;
  /**
   * A structural choice that is a constant of the compiled program, as polyphony is: its option
   * values name the constant's number (an Analog Synth's Unison Off · 2 · 4 → `U` = 1, 2, 4). The
   * composer writes it into the program, so an option's cost is only paid while it is chosen. The
   * default's number is the one the .dsp declares. No .dsp control.
   */
  program?: { constant: string; values: Readonly<Record<string, number>> };
}

/**
 * A short string the author writes (a kit pad's name): stored in the slot and carried by presets, a
 * capability like any parameter, never axis-mapped or toggled, no .dsp control. Live: what reads it
 * (a keymap's names) follows at once. An empty value reads as the default.
 */
export interface TextParam extends ParamBase {
  type: 'text';
  default: string;
  /** At most this many characters (1 … TEXT_MAX_LENGTH). */
  maxLength: number;
}

/** A float or an int: what has a range. */
export const isNumberParam = (param: ModuleParam | null | undefined): param is NumberParam => param?.type === 'float' || param?.type === 'int';

/** The longest a text parameter may be: a library reference (two 60-character ids and a version) fits. */
export const TEXT_MAX_LENGTH = 160;

export type ModuleParam = NumberParam | EnumParam | TextParam;

const NUMBER_TEXT = /^\s*[-+\u2212]?(\d+(\.\d*)?|\.\d+)\s*$/;

/**
 * A number written as text ("-6", "+3", "0.5", "−6"), as a model may send it, for a number
 * parameter: that number, whole where the parameter is. Any other value comes back as it was.
 */
export function valueFromText<T>(param: ModuleParam | null | undefined, value: T): T | number {
  if (typeof value !== 'string' || !param || param.type === 'enum' || param.type === 'text' || !NUMBER_TEXT.test(value)) return value;
  const number = Number(value.trim().replace('\u2212', '-'));
  return param.type === 'int' ? Math.round(number) : number;
}

/** A value this parameter can take as it is: one of an enum's options, a text within its length, a number within its range. */
export function paramFits(manifest: ModuleManifest | null | undefined, param: ModuleParam, value: unknown): boolean {
  if (param.type === 'enum') return enumOptions(manifest, param.key).some((option) => option.value === value);
  if (param.type === 'text') return typeof value === 'string' && value.length <= param.maxLength;
  return typeof value === 'number' && value >= param.min && value <= param.max;
}

/** A text parameter's value as it reads: the stored string, trimmed and cut to its length, or its default when empty. */
export function textValue(param: TextParam, stored: unknown): string {
  const text = typeof stored === 'string' ? stored.trim().slice(0, param.maxLength) : '';
  return text || param.default;
}

/**
 * A control of the Orbiter's LFO bank inside a module's panel (`sections.ts`, `lfoConnection`): not a
 * slot parameter, the shared LFO's, for the LFO the slot's `<prefix>Input` names. Listed in a strip
 * page as `bank:<prefix>.<field>`: `rateIn` (a menu), `rate` (Hz, Beats or a body's octave, as the
 * LFO takes it), `shape`, `depth`. The panel builds it from the context's `lfoBank`; its writes reach
 * the host's sink under the bank field they set (`bank:<prefix>.hz`, `.beats`, `.octave`, `.rate-in`).
 */
export const BANK_PREFIX = 'bank:';
export const bankKey = (prefix: string, field: string): string => `${BANK_PREFIX}${prefix}.${field}`;
/** A `bank:` key's connection prefix and field; null for any other key. */
export function parseBankKey(key: unknown): { prefix: string; field: string } | null {
  if (typeof key !== 'string' || !key.startsWith(BANK_PREFIX)) return null;
  const rest = key.slice(BANK_PREFIX.length);
  const dot = rest.indexOf('.');
  return dot > 0 ? { prefix: rest.slice(0, dot), field: rest.slice(dot + 1) } : null;
}
/** The connection param naming the LFO a `bank:` key reads. */
export const bankInputKey = (prefix: string): string => `${prefix}Input`;

export interface ModuleEnumOption {
  value: string;
  /** A glyph name; an option shows its icon, its text, or both. */
  icon?: string;
  /** A short text face, e.g. "24", beside the icon or on its own. */
  text?: string;
  caption: string;
  /** Its name in a menu's list when it differs from the caption's last part ("Low-pass (LP)"). */
  name?: string;
  /** Can't be picked while another enum holds one of `values` (a band-pass on the ladder): dimmed, with the note. */
  na?: NotApplicable;
}

export interface ModuleGroupEnum {
  param: string;
  options: readonly ModuleEnumOption[];
  /** Two options as one button that flips between them. */
  toggle?: boolean;
  /** An Off / On toggle (options 'off' and 'on', a toggle): filled in the accent while on. */
  enable?: boolean;
  /** One button that opens the list: for a set that may grow past a few options. */
  menu?: boolean;
  /** A tabs strip page's menu or buttons, on its own line above the page's controls. */
  above?: boolean;
  /** In a `stack` group: under its column of knobs, where it comes in the signal (a channel's Solo). */
  after?: boolean;
  /**
   * A menu in the controls row, its caption over it, before the knobs (a filter's Type beside its
   * knobs). With the definition's `grow`, from the Medium drawer up it moves to the line above.
   */
  row?: boolean;
  /**
   * A large borderless pad, icon over text, on a two-option toggle (the Arpeggiator's Hold, an echo's
   * Thru / Mute): a faint wash on the first option, the accent on the second.
   */
  big?: boolean;
  /** The buttons in this many columns (a 2 × 2 grid of four directions) instead of one row. */
  cols?: number;
  /** A menu's list shows this many rows, then scrolls. */
  maxRows?: number;
  /** Shown only while each named enum of this module holds one of its values (as a parameter's `when`). */
  when?: When;
}

/**
 * One item of a strip: its title (a band's number), the enum shown as its column's glyph menu, the
 * Off / On enum shown as its column's toggle, and the number parameters its editor shows.
 */
export interface ModuleStripPage {
  title: string;
  /** A glyph before a tab's title (an icon in the shared icon set). */
  icon?: string;
  /** Its column's glyph menu; on a tabs page, an `above` enum (a menu or buttons). */
  menu?: string;
  enable?: string;
  /** More menus beside `menu`, in order (a pad's Choke beside its Type); on a tabs page also `above` or `row` enums. */
  menus?: readonly string[];
  /** Names the page for the definition's `hints` (its own hint line while selected). */
  id?: string;
  params: readonly string[];
  /** The module's primary, when it is on this page: one of `params`, drawn first at 88 px. */
  hero?: string;
  /** Its parameters in a grid of this many columns (four lane lengths as 2 × 2) instead of one row. */
  cols?: number;
  /**
   * In a drawer shorter than `under` px: its parameters in `cols` columns, for a page too tall for the
   * smallest drawer. With `beside`, small, at the right of its table instead of under it.
   */
  compact?: { under: number; cols: number; beside?: boolean };
  /**
   * A tabs page's own envelope (an amp and a timbre envelope as two tabs), drawn while it is selected.
   * Its stages and curves belong to this page: they are not listed again in `params`.
   */
  envelope?: ModuleGroupEnvelope;
  /**
   * A tabs page's own table (a matrix a tab), drawn while it is selected. Its cells belong to this
   * page: they are not listed again in `params`.
   */
  table?: ModuleTable;
}

/**
 * Several items sharing one editor (an EQ's bands): every page's menu and toggle side by side, and the
 * selected page's parameters under them. Every parameter of the group sits in exactly one page.
 */
export interface ModuleStrip {
  pages: readonly ModuleStripPage[];
  /** The toggle's face (default hexagon). */
  toggle?: 'hexagon' | 'square';
  /**
   * Tabs instead of columns, for a few pages that are different things (an LFO and an envelope):
   * each tab is its page's toggle and title, in place of the group's caption.
   */
  tabs?: boolean;
  /** Tabs: every page keeps one shape (the line above the controls, as many control places), so nothing moves when the tab changes. */
  steady?: boolean;
  /** Tabs: 'selected' names only the selected tab, the others show their icon. */
  labels?: 'selected';
  /**
   * 'screen': the module's screen picks the page (a kit's pads): no strip, the title names the page
   * ("Pad 01") with its menus beside it. The screen selects through `onPageChange`.
   */
  select?: 'screen';
}

/** One column of a group's table: its caption and its cells' width (`fill`: every number box exactly as wide). */
export interface ModuleTableColumn {
  caption: string;
  /** px (default 48). */
  width?: number;
  fill?: boolean;
  /** A glyph over the caption (an icon in the shared icon set): a matrix's source, the same one its tab shows. */
  icon?: string;
  /**
   * The prefix of the LFO connection this column reads (a matrix's LFO source): the panel adds the
   * bank LFO plugged into that slot to the caption and the cells' hints ("LFO 1 · 1cX").
   */
  lfo?: string;
}

/**
 * A table cell that is a range: two number parameters of the group, its low and high end, drawn as a
 * number box at each end of the axis mappings' range slider in its two-point form.
 */
export interface ModuleTableRange { low: string; high: string }

/** The parameter keys a table cell names: none, one, or a range's two. */
export const cellKeys = (cell: unknown): string[] => (typeof cell === 'string' ? [cell]
  : cell && typeof cell === 'object' && typeof (cell as ModuleTableRange).low === 'string' && typeof (cell as ModuleTableRange).high === 'string'
    ? [(cell as ModuleTableRange).low, (cell as ModuleTableRange).high] : []);

/**
 * One row of a group's table: its label, the Off / On enum that switches it (an `enable` enum of the
 * group; without one the row is always on) and one cell per column: a parameter key of the group, a
 * range of two (`{ low, high }`), or null where the row has no such parameter.
 */
export interface ModuleTableRow {
  label: string;
  enable?: string;
  /** Shown only while each named enum of this module holds one of its values. */
  when?: When;
  cells: readonly (string | ModuleTableRange | null)[];
  /**
   * The row's own control: a number parameter of the module (any group) the row's amounts add to.
   * Its value shows as a quiet fill behind the label, and in a table of `inUse` rows touching it
   * while the table's group is open adds the row.
   */
  of?: string;
  /** In a table of `inUse` rows: the row is always shown (what the table opens with). */
  always?: true;
}

/**
 * Like items as a table, every row in view (an FM synth's operators). A number cell is a number box
 * (a slider with `control: 'slider'`), an enum cell a glyph menu (its group enum marked `menu`) or a
 * glyph button that steps. Every parameter it names is an ordinary one; each sits in it once.
 */
export interface ModuleTable {
  columns: readonly ModuleTableColumn[];
  rows: readonly ModuleTableRow[];
  /** Room between the rows, px; a range [min, max] grows with the drawer (the design library's ModuleRows). */
  rowGap?: number | readonly [number, number];
  /** The rows' labels as words, left-aligned in a column this wide (px); rows with no switch draw none. */
  labelWidth?: number;
  /** Each row's height, px (default 26); its cells 4 px shorter, at most 22. */
  rowHeight?: number;
  /** Space between the cells, px (default 6). */
  cellGap?: number;
  /** Rows that don't fit the drawer scroll under the column captions, which stay. */
  scroll?: boolean;
  /**
   * Only the rows in use are shown (a modulation matrix): the `always` rows, every row with a cell
   * off its 0, and the rows whose own control (`of`) was touched while the group was open. A touched
   * row left empty is gone when the module is opened again: which rows show is never stored.
   */
  inUse?: true;
}

/** A shortcut menu (definition `shortcuts`): its caption, and its options with what each sets. */
export interface ModuleShortcut {
  /** Its id for the host (a switch overlay names it); never a parameter key. */
  id: string;
  caption: string;
  options: readonly { value: string; text: string; caption: string; sets: ParamValues }[];
  /** The face when no option's values all hold. */
  custom: { text: string; caption: string };
}

export const SURFACE_EDITORS = Object.freeze(['steps', 'arpeggio', 'drums', 'latent'] as const);
export type SurfaceEditor = (typeof SURFACE_EDITORS)[number];

export interface ModuleGroup {
  id: string;
  caption: string;
  /** One choice at the top of the group. */
  enum?: ModuleGroupEnum;
  /** Several, in order (use one or the other). */
  enums?: readonly ModuleGroupEnum[];
  /** The module's primary: a live number parameter drawn first, at 88 px. One per module at most. */
  hero?: string;
  /** Its controls in one knob-wide column instead of a row. */
  stack?: boolean;
  /**
   * Its parameters in these columns, left to right, by key, each column top to bottom in its middle:
   * the order the screen beside them draws them in (the Channel's wire: Level, Pre/Post over Solo, the
   * sends). A key hidden where the slot sits is left out of its column.
   */
  columns?: readonly (readonly string[])[];
  /** Its controls in this many rows (a kit's four knobs as 2 × 2), filled row by row. */
  rows?: number;
  /** Its controls in a grid of this many columns, filled row by row (instead of `rows`). */
  cols?: number;
  /** Its enums share the caption's row, at its right. */
  inline?: boolean;
  /**
   * Its enums as a grid of this many equal columns filling the group (the design library's
   * `modeGrid`): every button and menu the same width, a hidden one freeing its cell (a Utility's switches).
   */
  modeGrid?: number;
  /** Its enums at the left and its knobs at their right (the design library's `modesBeside`): a tall grid of switches beside its knobs. */
  modesBeside?: boolean;
  /** In a drawer, its caption shows only from the Medium drawer up (the design library's `titleWhenRoom`); not on tabs. */
  titleWhenRoom?: boolean;
  /** Its parameters as pages shown as a strip, one page selected at a time. */
  strip?: ModuleStrip;
  /** Some of its parameters as a table of rows, under its enums and before its other controls. */
  table?: ModuleTable;
  /**
   * The group folds to a thin column, folded at first: controls an author reaches for less often (an
   * included player's). A folded column still shows the axis letters of its mapped controls.
   */
  fold?: boolean;
  /**
   * The group is a generator's pattern, edited on the instrument surface, never on the panel: pattern
   * parameters, and the numbers the surface edits with them (a grid's Length). It names the surface:
   * 'steps' (a step sequencer's lanes), 'arpeggio' (an arpeggiator's keys and grid), 'drums' (a drum
   * sequencer's pads; its voices, mutes and the anchors the editor writes with a beat switch),
   * 'latent' (a Latent Generator's loop, its X / Y / Z pad and Spots: it edits the other groups'
   * parameters, so the group may hold none).
   */
  surface?: SurfaceEditor;
  /**
   * The group is edited by taps on the module's own screen (an echo's mutes on its picture, a
   * picture's view, a keyboard's octave), never on the panel: pattern parameters and display choices
   * (`ui` values) only.
   * Where the screen hides (Compact), they keep their values.
   */
  onScreen?: true;
  /**
   * Four of its live number parameters drawn as an ADSR envelope (attack, decay, sustain, release, in
   * that order) with the group's other controls: above them, or beside them, and three more that
   * bend attack, decay and release (`curves`, −100 … 100 %, 0 straight: every envelope has them).
   * Or two, an AD (attack and decay), with its two curves.
   * They are ordinary parameters (each its own default, mapping and number box); they just aren't
   * knobs.
   */
  envelope?: ModuleGroupEnvelope;
  /** The group's width, px, when its contents should not set it (room kept for a hint). */
  width?: number;
  /**
   * Tabs: each page's hint or line above, with its envelope or wave, as one block centred between the
   * tab line and the knob row, the knob row held `row` px from the bottom on every page, so the graph
   * doesn't move between tabs.
   */
  center?: { row: number };
  params: readonly ModuleParam[];
}

/**
 * An envelope's stages and their bends: attack, decay, sustain, release with three curves; or an AD
 * (a rise and a fall to 0 every strike restarts), attack and decay with two. The curves are live %
 * parameters from −100 to 100, default 0 (straight), + fast at the start, − slow; the engine plays
 * them with ps_synth.lib's `curve` (`adsr` for an ADSR), the same curve the panel draws (the design
 * library's `curveShape`).
 */
export type ModuleGroupEnvelope = (
  | { stages: readonly [string, string, string, string]; curves: readonly [string, string, string] }
  | { stages: readonly [string, string]; curves: readonly [string, string] }
) & {
  place?: 'above' | 'side';
  cells?: 'inline' | 'stacked' | 'knobs';
  /** The graph's size, px (default 286 × 36). */
  width?: number;
  height?: number;
};

/**
 * How a module makes its sound (MODULE_DESIGN_STANDARD.md §4): a compiled .dsp; for an instrument
 * only, host.ts; for a generator only, a player in the note layer (no voice DSP: a pattern too large
 * for parameters, played from the transport on the audio thread); for an effect only, `engine`: gains
 * the engine wires itself, around the chain (the Channel: its sends leave the chain).
 */
export const RENDERS = Object.freeze(['faust', 'host', 'player', 'engine'] as const);
export type Render = (typeof RENDERS)[number];

/**
 * The note layer's players a `player` generator names: 'drums' (`engines/faust/drumPlayer.ts`), and
 * 'generator', a Latent Generator's decoded loop (not built yet: such a slot stays silent).
 */
export const PLAYERS = Object.freeze(['drums', 'generator'] as const);
export type Player = (typeof PLAYERS)[number];

/**
 * What an instrument plays: notes (every synth, the sampler) through its note port, or the Orbiter's
 * track (the Audio player, Granular). A `track` instrument ignores notes; a MIDI effect may only sit
 * before a `notes` one.
 */
export const INSTRUMENT_PLAYS = Object.freeze(['notes', 'track'] as const);
export type InstrumentPlays = (typeof INSTRUMENT_PLAYS)[number];

/**
 * What a module's asset is (MODULE_DESIGN_STANDARD.md §3, "Assets"): `sampleInstrument`, an instrument
 * from a sample library, `builtin:<library>/<instrument>`.
 */
export const ASSET_KINDS = Object.freeze(['sampleInstrument'] as const);
export type AssetKind = (typeof ASSET_KINDS)[number];

/**
 * Something a module plays that is no parameter: an id of content kept elsewhere (the Sampler's
 * instrument). Stored on the rack slot's `assets` by key, absent = `default`; never on an axis or a
 * toggle, never play state. A preset carries it.
 */
export interface ModuleAsset {
  key: string;
  kind: AssetKind;
  caption: string;
  /** The reference a fresh slot plays. */
  default: string;
}

interface ManifestBase {
  /** Stable forever; stored in every rack slot as moduleId. */
  id: string;
  /** Semver; stored as moduleVersion. */
  version: string;
  /** Which of a dimension's racks it goes in (the rack record's `DOMAINS`). */
  domain: Domain;
  kind: ModuleKind;
  /** The real type, always shown. */
  type: string;
  /** Optional fantasy name, shown beside the type. */
  label?: string | null;
  /** Its family, when it has one (see MODULE_CATEGORIES). */
  category?: ModuleCategory;
  /** Display order. */
  groups: readonly ModuleGroup[];
  /**
   * The scene group whose 3D effect it offers the Visual step (visual design standard), or null. An
   * audio device's only: an instrument or an effect. Always declared: null offers none.
   */
  scene: SceneGroup | null;
  /** True when its scene group reads a meter on its wet path: required then, refused otherwise. */
  wetExport?: boolean;
  /**
   * The parameter behind each place of the screen's left rail (module design laws, law 5): the number
   * at the top (the primary) and the meter at the foot (Dry/wet, or a second amount). A place left
   * out shows a reading or nothing. Interactive screens wire their gestures to these zones.
   */
  screen?: ModuleScreenPlaces;
  /** An instrument's only, and required there. */
  plays?: InstrumentPlays;
  /**
   * A notes instrument's further release times (ms parameters) besides the kit's `release`: a second
   * amp's. A note voice stays busy, and a head goes, only after the longest of them.
   */
  releases?: readonly string[];
  /**
   * A `notes` instrument's way of playing (instruments standard §3.8): `pitched` (absent), every key a
   * pitch; or `kit`, a set of sounds (pads) on fixed keys, each strike a one-shot. A kit is held to
   * `velocity` and `polyphony` only (no amp envelope, mono, legato or glide), its pads' values reach
   * its lanes through the note layer (`dsp.lanes`), and its definition says what each pad is (`kit`).
   */
  notesMode?: NotesMode;
  /**
   * A generator's or MIDI effect's only: note lanes out per lane in, when it adds notes. A number, or
   * a structural int parameter of its own plus `add` (a chord's size; an echo's repeats + 1). Absent = 1.
   */
  lanesOut?: number | { param: string; add?: number };
  /**
   * A generator's Hold: the Off / On parameter that, while on, keeps a released key's note held (the
   * note router latches it, so the module sees it as any held note). Off / bypassed, it lets go.
   */
  latch?: string;
  /** What it plays besides its parameters (an instrument from a sample library), by key. */
  assets?: readonly ModuleAsset[];
  /**
   * The bodies it is offered on (absent: every body). A body it leaves out never gets one from the
   * picker, an add or a replace; a stored rack that has one there anyway runs it bypassed (`offeredOn`).
   */
  bodies?: readonly BodyKey[];
}

/** The module is offered on `body` (its manifest's `bodies`, every body when absent). */
export const offeredOn = (manifest: Pick<ModuleManifest, 'bodies'> | null | undefined, body: BodyKey): boolean =>
  !manifest?.bodies || manifest.bodies.includes(body);

const BODY_WORDS: Readonly<Record<BodyKey, string>> = { world: 'World', moon: 'Moon', star: 'Star' };
/**
 * Why the module isn't on `body`, in words, or null when it is offered there. A Moon plays beside
 * the World (a send of it), so what a module there delays combs with the World.
 */
export function notOfferedWords(manifest: Pick<ModuleManifest, 'bodies' | 'type'> | null | undefined, body: BodyKey): string | null {
  if (!manifest || offeredOn(manifest, body)) return null;
  const why = body === 'moon' ? ': a Moon plays beside the World, and the two would comb' : '';
  return `The ${manifest.type} isn't used on a ${BODY_WORDS[body]}${why}.`;
}

/** How a `notes` instrument plays its keys (`ManifestBase.notesMode`). */
export const NOTES_MODES = Object.freeze(['pitched', 'kit'] as const);
export type NotesMode = (typeof NOTES_MODES)[number];

/** A notes instrument plays as a kit (`notesMode: 'kit'`). */
export const isKitManifest = (manifest: ModuleManifest | null | undefined): boolean =>
  manifest?.kind === 'instrument' && manifest.plays === 'notes' && manifest.notesMode === 'kit';

/** Every `notes` instrument's polyphony: how many notes enter its chain (structural, 1 … MAX_NOTE_LANES). */
export const POLYPHONY_KEY = 'polyphony';
/** The kit's amp release (ms): how long a voice lasts after its key. */
export const RELEASE_KEY = 'release';

/** Mono and Legato, Off / On: the note layer's (the allocator's), so they have no .dsp control. */
export const MONO_KEY = 'mono';
export const LEGATO_KEY = 'legato';

/**
 * What every `notes` instrument has besides its polyphony (MODULE_DESIGN_STANDARD.md, "Notes"): the
 * amplitude envelope, Velocity, and mono / legato / glide. All live. The validator refuses one without.
 */
const NOTES_KIT_RULES: Record<string, string> = {
  [MONO_KEY]: 'a live Off / On enum',
  [LEGATO_KEY]: 'a live Off / On enum',
  glide: 'a live float from 0 (off)',
  velocity: 'a live float, 0 … 100 %',
};
const NOTES_KIT: ReadonlyArray<{ key: string; type: 'float' | 'enum' }> = [
  { key: 'attack', type: 'float' },
  { key: 'decay', type: 'float' },
  { key: 'sustain', type: 'float' },
  { key: 'release', type: 'float' },
  { key: 'velocity', type: 'float' },
  { key: MONO_KEY, type: 'enum' },
  { key: LEGATO_KEY, type: 'enum' },
  { key: 'glide', type: 'float' },
];

/**
 * Where a slot sits (MODULE_DESIGN_STANDARD.md §3): derived by the engine from the rack and the
 * body's routing whenever it changes, never stored.
 */
export interface Placement {
  body: 'world' | 'moon' | 'star';
  /** `I` · `II` · `III`. */
  dimension: string;
  /** Its dimension's stage in the body's routing, 0 … stages − 1 (stages run in series). */
  stage: number;
  /** How many dimensions share that stage: 1 in series, 2–3 in parallel. */
  stageWidth: number;
}

/** The placement fields a context control can follow. */
export const PLACEMENT_FIELDS = Object.freeze(['body', 'dimension', 'stage', 'stageWidth'] as const);
export type PlacementField = (typeof PLACEMENT_FIELDS)[number];

/**
 * A context control (MODULE_DESIGN_STANDARD.md §3): a .dsp control the engine sets from the slot's
 * placement. Not a parameter: no group, panel, stored value, capability, axis, toggle or preset.
 * `values` maps the field's value (as text: `moon`, `II`, `2`) to what the control receives; a
 * value it doesn't name sends 0.
 */
export interface ModuleContextControl {
  /** Its control's label in the .dsp; never a parameter key. */
  key: string;
  from: PlacementField;
  values: Readonly<Record<string, number>>;
}

/** What a context control receives at a placement. */
export const contextValue = (control: ModuleContextControl, placement: Placement): number =>
  control.values[String(placement[control.from])] ?? 0;

/** A module whose sound is its compiled .dsp. */
export interface FaustModuleManifest extends ManifestBase {
  render: 'faust';
  /**
   * Param key → control label in the .dsp. A kit's `lanes`: the parameters that reach the .dsp only
   * through the note layer's lane writes (each pad's values, and kit values folded into them), so they
   * have no control of their own (instruments standard §3.8).
   */
  dsp: { file: string; controls: Readonly<Record<string, string>>; lanes?: readonly string[] };
  /** The controls the engine sets from where the slot sits, by placement. */
  context?: readonly ModuleContextControl[];
}

/** An instrument whose sound is its host.ts (MODULE_DESIGN_STANDARD.md §4.2): no .dsp. */
export interface HostInstrumentManifest extends ManifestBase {
  render: 'host';
  kind: 'instrument';
  dsp?: never;
}

/** A generator played by a player in the note layer (MODULE_DESIGN_STANDARD.md §4.4): no .dsp. */
export interface PlayerModuleManifest extends ManifestBase {
  render: 'player';
  kind: 'generator';
  player: Player;
  dsp?: never;
}

/**
 * An effect the engine runs itself, in Web Audio gains around the dimension's chain (§4): no .dsp. Its
 * values reach the engine like any slot's (the panel, the axes, the toggles); the engine reads them.
 */
export interface EngineModuleManifest extends ManifestBase {
  render: 'engine';
  kind: 'effect';
  dsp?: never;
}

/** What each of a screen's rail places stands for, by parameter key. */
/**
 * The screen's own controls, by parameter key or slot name (a slot several parameters share, such as
 * a time that is a note value or milliseconds, takes the one that applies). Each corner holds one
 * control: the number (top left, the primary), the meter (bottom left), and the right rail's two. A
 * crosshair over the figure moves two numbers at once.
 */
export interface ModuleScreenPlaces {
  topLeft?: string;
  topRight?: string;
  bottomLeft?: string;
  bottomRight?: string;
  /**
   * A screen without rails (its plot is the value): the corners are its captions, in the label and
   * readouts rows, every one a value dragged or keyed (a choice in steps), and any place may hold a
   * number or a choice.
   */
  rows?: boolean;
  /**
   * The top-left number is the screen's one control (the One series): its corners take that place
   * alone, so the other corners and the screen's own words stay empty.
   */
  single?: boolean;
  /** The screen's own name for a parameter where its caption alone is ambiguous there (whose Amount). */
  names?: Readonly<Record<string, string>>;
  crosshairs?: readonly {
    x: string;
    y: string;
    /** Parameters that run against the axes, a list of note values from long to short among them. */
    reverse?: readonly string[];
    /**
     * An axis's own Off / On switch (the LFO's, under its amount): a double-click on that axis's
     * triangle flips it, and the axis draws dimmed while it is off.
     */
    toggle?: { x?: string; y?: string };
    /** Shown only while these choices hold, as a parameter's `when` (Tape and Stretch draw their own). */
    when?: When;
  }[];
  /**
   * Corners that can be played for a moment, by parameter: a drag stays where it is let go, but with Shift
   * held as it is let go (on a phone, tap then drag) it glides back, as an effect strip does.
   */
  momentary?: readonly string[];
}

export type ModuleManifest = FaustModuleManifest | HostInstrumentManifest | PlayerModuleManifest | EngineModuleManifest;

/** Receives a parameter's new value, by manifest key. */
export type ParamSink = (key: string, value: number) => void;
/** A screen can also write a choice (an EQ point switching its band on or off). */
export type ScreenParamSink = (key: string, value: number | string) => void;
/** Several values a screen sets in one edit (a captured chord): one commit, one undo step, one room update. */
export type ScreenParamsSink = (values: Readonly<Record<string, number | string>>) => void;

/** How a Latent Generator's model stands (its SPEC §8). */
export type LatentState = 'loading' | 'ready' | 'offline' | 'missing' | 'unsupported';

/** A Latent Generator's drum hit: step, lane, velocity 1 … 127, and its timing (−0.5 … 0.5 of a step; 0 when absent). */
export type LatentHit = readonly [step: number, lane: number, velocity: number, offset?: number];
/** A Latent Generator's melody note: step, length in steps, MIDI key, and its velocity (1 … 127; 100 when absent). */
export type LatentNote = readonly [step: number, length: number, key: number, velocity?: number];

/** What a Latent Generator plays: its loop (drum hits or notes) and its model's state. */
export interface LatentReading {
  state: LatentState;
  /** Null: nothing decoded. */
  loop: { kind: 'drums'; hits: readonly LatentHit[] } | { kind: 'melody'; notes: readonly LatentNote[] } | null;
  /** The loop's window in 16ths: 32 (2 bars) when absent, 64 for a voices model's 4 bars. */
  steps?: number;
  /** Steps a note starting or ending on the 16th before a beat moves (a voices model's lines); none: straight. */
  swing?: number;
  /** A voices model's voices, every one in the model's order, and where each plays (its screen draws them all). */
  voices?: readonly LatentVoiceReading[];
  /** A voices model's shared onsets in its Length (`voiceGrid`): its playhead walks them under a clock. */
  grid?: readonly number[];
}

/** A voice of a voices model, as its generator's reading shows it. */
export interface LatentVoiceReading {
  id: string;
  /** Its name ("Bass": its role). */
  name: string;
  /** What it plays: drum hits, chords or a line. */
  kind: 'drums' | 'chords' | 'line';
  /** The numeral of the dimension it plays in (`II`), or null: Off. */
  to: string | null;
  /** Its loop, keyed, at the generator's knobs (drums by lane; chords and a line as notes). */
  loop: LatentReading['loop'];
}

/**
 * What a panel shows but doesn't own: the voice's transport as the module's unit hears it. Only a
 * running instrument gets one; every field may be missing.
 */
export interface PanelContext {
  /** The body the slot sits on (its placement, §3): a screen can say what changes there (a Moon). */
  body?: Placement['body'];
  /**
   * The Moon's dimensions that are on (`I` · `II` · `III`), where a World dimension's sends go: [] with no
   * Moon. Absent where nothing says (a host without the rack).
   */
  moonDimensions?: readonly string[];
  /**
   * The bodies' glyphs as the host draws them everywhere (the stage's rail): a screen that names a
   * body shows its glyph, never one of its own. Absent where nothing gives them: the screen names it.
   */
  glyphs?: Readonly<Partial<Record<'world' | 'moon' | 'star', unknown>>>;
  /** The voice follows a tempo (warp on, a clock to follow). */
  following?: boolean;
  /** The transport's tempo (BPM), or null before one is known. */
  tempo?: number | null;
  /** The transport's meter, a bar of n / d beats: what an effect's screen counts bars by (a synced sway). */
  meter?: { n: number; d: number };
  /** The audio context's sample rate (a window counted in samples, as an echo's). */
  sampleRate?: number;
  /**
   * How late the voice's track plays a touch to its speed or pitch, in ms: the time stretch's, 0 on a
   * stream or a plain buffer. Absent where nothing plays a track.
   */
  trackLatencyMs?: number;
  /** The tonality the Orbiter plays in now (Deck.tonality): what a module that follows it reads. */
  tonality?: Tonality;
  /** The other dimensions a generator's Rate can follow (its clock), as the host lists them. */
  clockSources?: readonly ClockSource[];
  /**
   * The notes reaching this slot, display only (a MIDI effect's screen): the key and how far it has
   * got since it began, 0 … 1 of the screen's settle time. The last one is the newest.
   */
  notesIn?: readonly NoteTap[];
  /**
   * Every message at this slot, newest first, for a definition with `readsMessages`: the notes that
   * reach it (their source, when a message at the head started them) with the controllers, bend and
   * pressure that came in. Display only.
   */
  events?: readonly MessageTap[];
  /**
   * The bend (−1 … 1) and mod wheel (0 … 1) the dimension plays with, and whether the sustain pedal
   * (CC 64) is down, for a definition with `readsMessages`.
   */
  expression?: { bend: number; mod: number; sustain?: boolean };
  /**
   * The notes leaving this slot, as `notesIn` (the program's tap after it): a screen compares the two
   * note by note to show what the module did with a note it decides on its own (a random move).
   */
  notesOut?: readonly NoteTap[];
  /**
   * The notes before them, newest first: `ago` 1 is the one before the newest; `fade` 1 … 0 as it
   * ages off the screen (absent = 1).
   */
  history?: readonly { k: number; ago: number; fade?: number }[];
  /**
   * A Latent Generator's screen: the loop it plays now and how its model stands (SPEC §8). Display
   * only. Absent, the screen draws its fixture loop, ready (no decoder yet).
   */
  latent?: LatentReading;
  /**
   * A Latent Generator's Spots, for its screen's corner tiles: each place stored (X, Y, Z, −100 … 100 %)
   * or null, and a tap on one, as the surface's strip takes it (`pickSpot`): with Store waiting or Ctrl
   * held it keeps `here` and returns null; otherwise it returns the place to go back to (the screen
   * writes X, Y and Z), or null for an empty one.
   */
  spots?: {
    at: readonly ({ x: number; y: number; z: number } | null)[];
    onPick: (index: number, here: { x: number; y: number; z: number }) => { x: number; y: number; z: number } | null;
  };
  /** A generator's screen: the voice's beat (counted from beat 0), whether it runs, and the meter. */
  transport?: {
    beats: number; running: boolean; bar: { n: number; d: number }; launchGridBars?: number;
    /** Clocked by another dimension: the unit's last hit (the step, the beat it struck on, the span in beats). */
    clock?: { count: number; beat: number; span: number } | null;
  };
  /**
   * A step sequencer's screen: the slot's stored patterns (null: none yet, the one in its values is
   * pattern 1), which of its two modes its surface shows (the screen follows it), and whether Shift is
   * on (it flips what a tap on a pattern does).
   */
  patterns?: {
    view: 'notes' | 'patterns';
    content: StepPatterns | null;
    shift: boolean;
    /** A tap on pattern n, made by the slot's editor when one is mounted (it knows Store waits for a pad). False: none is, the screen picks itself. */
    onPick?: (n: number) => boolean;
    /** Ctrl or ⌘ held on the press, as on the surface's pads: a tap on a pattern keeps what plays in it, and launches nothing. */
    store?: () => boolean;
    /** Writes the slot's set of patterns, for a screen that stores with no editor mounted to do it. */
    onStore?: (patterns: StepPatterns) => void;
    /** Shows the other of the two modes, as the surface's switch does (the screen's own swap). */
    onView?: (view: 'notes' | 'patterns') => void;
  };
  /** The room's seed (0 alone): a generator's chance and Random draws come from it, as in its unit. */
  room?: number;
  /**
   * A notes instrument's newest note, while it sounds: seconds since it began, and since when it was
   * let go (null while held). Display only (an envelope's dot, a screen that swells with the note).
   */
  note?: { t: number; off: number | null; key?: number } | null;
  /**
   * Every note still sounding, oldest first, the newest last: as `note`, one each, with its velocity
   * 0 … 1. Display only (a sampler's screen draws a thread per voice).
   */
  voices?: readonly { t: number; off: number | null; key: number; vel?: number }[];
  /** The mod wheel's position, 0 … 1, display only. */
  wheel?: number;
  /** The slot's place in its chain (the composer's SLOT): the other half of a generator's seed. */
  slot?: number;
  /** The lowest key held on the note head, or null: it transposes a step sequencer's pattern. */
  lowestHeld?: number | null;
  /**
   * The notes held on the note head, in the order they came (an arpeggiator plays them): each key,
   * velocity 0 … 127, and whether Hold keeps it after its key was released.
   */
  held?: readonly { key: number; vel: number; latched?: boolean }[];
  /** The device the screen is drawn on: a phone draws fewer keys (Chord's two octaves). */
  device?: 'phone' | 'desktop';
  /**
   * A note module's lanes (MIDI standard §2), display only: the instrument's Voices, the multiplier of
   * the note modules before it, and `was`, the Voices before lane fitting lowered them for this module.
   */
  lanes?: { voices: number; upstream: number; was?: number };
  /**
   * The Orbiter's LFO bank, for a module that reads it (a `bank:` control, a screen drawing its LFO):
   * the nine LFOs' definitions, the rate each runs at now (Hz), the rate ins this World offers and its
   * bodies' rates. Absent where nothing says (a harness): every LFO reads its default.
   */
  lfoBank?: PanelLfoBank;
}

/** The Orbiter's LFO bank as a module's panel and screen read it (`PanelContext.lfoBank`). */
export interface PanelLfoBank {
  lfos: Readonly<Record<LfoId, LfoValues>>;
  rateHz: Readonly<Record<LfoId, number>>;
  rateIns: readonly LfoRateIn[];
  bodyRates: BodyRates;
  /**
   * Where the slot reads from: how many dimensions exist (the body with the most; only their LFOs are on offer) and the
   * slot's own dimension, 1 … 3 (a connection stored on a dimension that doesn't exist reads its
   * place's LFO meanwhile: `sections.ts` `connectionLfo`). Absent: all three, dimension I.
   */
  dimensions?: number;
  place?: number;
}

/** One pad of a kit as the note layer plays it (`DefinitionBase.kit`). */
export interface KitPad {
  /** The MIDI key that strikes it. */
  key: number;
  /** What the strike writes into its lane, by the .dsp's lane control (`<name><lane>`, tagged `ps_notes:lane`). */
  lanes: Readonly<Record<string, number>>;
  /** Seconds a strike keeps its lane busy (its whole ring). */
  busy: number;
  /** 0: none; 1 … : a strike fades every other pad of its group (closed hat cuts open hat). */
  choke: number;
  /**
   * How a strike's tune (semitones, a Drum Sequencer's Tunings) moves the pad's pitch: which of its
   * lane values follow it. Absent: the pad has no pitch (pure noise) and plays untuned.
   */
  pitch?: KitPadPitch;
}

/** The lane values of a pad that move with its pitch, by what they hold. */
export interface KitPadPitch {
  /** Lanes holding a key or semitones: the tune is added. */
  keys?: readonly string[];
  /** Lanes holding Hz or a rate: multiplied by 2^(tune / 12). */
  rates?: readonly string[];
  /**
   * Resonators, each three lanes: `lane` holds `amp · cos(angle)`, the angle (radians a sample) turning
   * with the pitch; `gain` holds `level` and `ring` holds `decay` while it rings. One turned too near
   * Nyquist is left out (all three read 0), and one left out at the pad's own pitch comes back when a
   * tune turns it within reach.
   */
  turns?: readonly { lane: string; amp: number; angle: number; gain: string; level: number; ring: string; decay: number }[];
}

/** One section of a kit body's mode: its parameters by key, the large knob leading it, their size. */
export interface KitBodySection {
  id: string;
  title?: string;
  /** A module glyph's name (`lp`, `noise` …). */
  glyph?: string;
  /** A large knob leading the section. */
  hero?: string;
  keys: readonly string[];
  tier?: 'large' | 'medium' | 'small';
  rows?: number;
  /** An enum drawn as one cell that steps on each tap (a pad's choke group). */
  step?: string;
}

/**
 * The page a kit's screen keeps its picked pad in (`pages[KIT_PAD_PAGE]`, 0-based): the host keeps it,
 * so the screen's taps and the body's Sound mode show one pad.
 */
export const KIT_PAD_PAGE = 'pad';
/** How long a pad tapped on a kit's screen holds its note, seconds (a kit plays it to its end anyway). */
export const KIT_AUDITION_SECONDS = 0.1;

/**
 * A kit's body (`DefinitionBase.kitBody`): the Kit mode's sections (keys of the module), the Sound
 * mode's (a pad's keys without its number: `tune` reads `tune01` for pad 1), and what each pad shows.
 */
export interface KitBody {
  pads: number;
  kit: readonly KitBodySection[];
  sound: readonly KitBodySection[];
  /** A pad's key, 1-based pad. */
  key: (pad: number) => number;
  /** A pad's name at these values, and its default (what an emptied name goes back to). */
  name: (values: ParamValues, pad: number) => string;
  defaultName: (pad: number) => string;
  /** A name's most characters (its text parameter's `maxLength`). */
  nameLength: number;
  /** How lit a pad is `seconds` after its strike, 0 … 1 (its amp envelope). */
  lit: (values: ParamValues, pad: number, seconds: number) => number;
}

/** A note as a MIDI effect's screen sees it arrive. */
export interface NoteTap {
  /** The key, as it reaches the slot. */
  k: number;
  /** Its velocity, 1 … 127. */
  v: number;
  /** 0 as it begins … 1 once the screen has shown where it lands. */
  age: number;
  /** Seconds since it began (an echo's screen follows its repeats in time). */
  t: number;
  /** Seconds since its key went up; absent while held. Display only. */
  rel?: number;
}

/**
 * One MIDI message at a slot, display only (a MIDI Monitor's Log): `age` is seconds since it came in.
 * on / off carry `k` (and `v`, 1 … 127); cc its number and `value` 0 … 127; bend `value` −1 … 1;
 * touch `value` 0 … 127, with `k` for a key's own pressure. `src` says where it came from.
 */
export interface MessageTap {
  age: number;
  kind: 'on' | 'off' | 'cc' | 'bend' | 'touch';
  k?: number;
  v?: number;
  cc?: number;
  value?: number;
  ch?: number;
  src?: { kind: 'device' | 'keys' | 'capability' | 'room' | 'module' | 'clip'; name?: string };
}

/**
 * A note through a MIDI effect's main-thread mirror: its key and velocity (1 … 127). The velocity is
 * null when unknown (a key named on its own): a mirror that acts on velocity then lets it pass, so a
 * Gate never names every key silent.
 */
export interface RoutedNote {
  key: number;
  vel: number | null;
}

/** What a `keys` control's one octave shows (the definition's `keys`). */
export interface KeysView {
  /** The scale: its root's pitch class and its mask of semitones above the root. */
  root: number;
  mask: number;
  /** A tap flips a note of the mask (the root never). */
  editable: boolean;
  /** Pitch classes sounding now, outlined. */
  held?: readonly number[];
}

/** A value's reading, from the value, the module's other values and the panel's context. */
export type ParamReader = (value: number, values: ParamValues, context: PanelContext) => string;

/**
 * A value on a `symlog` curve's scale: linear within the knee, logarithmic beyond, signed. The knob
 * (the design library's `knee` taper), the cross monitor and a picture all place a value by it.
 */
export const symlogOf = (v: number, knee: number): number => Math.sign(v) * Math.log1p(Math.abs(v) / knee);

/** One grain a running instrument is sounding, as the time-stretch engine reported its birth. */
export interface GrainReading {
  /** Where in the track it starts reading, and how long it lasts (seconds of the track). */
  positionSec: number;
  durationSec: number;
  /** Its pan, −1 … 1. */
  pan: number;
  /** Its playback rate (1 = as recorded). */
  pitch: number;
  reversed: boolean;
  /** When it was born, on the audio clock. */
  bornSec: number;
}

/** The voice's track as an instrument reads it, while audio runs in the edit runtime. */
export interface TrackReading {
  durationSec: number;
  playheadSec: number;
  /** Where the grains read now (the last grain born); null before one is. */
  pointerSec: number | null;
  /** The audio clock now, for how far each grain has got. */
  nowSec: number;
  grains: readonly GrainReading[];
}

/** A zoomed part of the track: where it starts and how much of it shows, both 0 … 1 of the track. */
export interface TrackWindow {
  from: number;
  span: number;
}

/** The voice's track for a screen that draws it (see DefinitionBase `track`). */
export interface TrackView {
  /** The timeline's peaks, 0 … 1 across the whole track, or null before its waveform is loaded. */
  wave: readonly number[] | null;
  /** Only while a voice plays. */
  reading: TrackReading | null;
  /** The part of the track the screen shows (the whole track when null), kept by the host: view only. */
  window?: TrackWindow | null;
  /** Given the stored window, the next one: several wheel steps between renders all count. */
  onWindow?: (next: (stored: TrackWindow | null) => TrackWindow | null) => void;
}

export interface ModuleScreenOptions {
  bypassed?: boolean;
  /**
   * One object per panel for as long as it lives (its memo): the key for what a picture carries from
   * frame to frame. The context is rebuilt when the tempo changes, so it can't be that key.
   */
  owner?: object;
  /** The voice's transport, for a running instrument (see PanelContext). */
  context?: PanelContext;
  /** What the running unit can't play right now, by parameter (an instrument's locks). */
  locks?: InstrumentLocks;
  /** How a number reads and how a parameter is named, as its knob says it (the module's own formats and captions): for a screen's own handles. */
  format?: (param: NumberParam, value: number) => string;
  caption?: (param: ModuleParam) => string;
  onParamChange?: ScreenParamSink;
  onParamCommit?: ScreenParamSink;
  onParamsCommit?: ScreenParamsSink;
  /** The selected page of each strip group, by group id. */
  pages?: Readonly<Record<string, number>>;
  /** Selects a strip group's page from the screen (a point picks its band). */
  onPageChange?: (groupId: string, index: number) => void;
  /** Plays a key on the instrument, briefly (a kit's pad tapped on its screen); velocity 0 … 1. Absent where nothing can sound. */
  onAudition?: (key: number, velocity: number) => void;
  /** The axis driving each parameter, and the part of its travel. */
  mappings?: Readonly<Record<string, { axis: string; range?: [number, number] }>>;
  /** The switches an axis toggle holds, by key: theirs, so the screen draws them as readings, not presses. */
  switches?: Readonly<Record<string, string>>;
  /** A voice is playing: what a running unit reports (its spectrum, its readings) is live. */
  playing?: boolean;
  /**
   * The output spectrum, dB per bin, evenly spaced on the log-frequency grid from 20 Hz to 20 kHz,
   * while audio runs in the edit runtime. Never in the play runtime.
   */
  spectrum?: readonly number[] | null;
  /** The definition's `readings`, by label, while audio runs in the edit runtime. */
  readings?: Readonly<Record<string, number>> | null;
  /** The voice's track and the grains the unit sounds, for a definition with `track` (edit runtime only). */
  track?: TrackView | null;
  /** What the module's asset is doing on this device (a Sampler's instrument: loading, its zones). */
  asset?: AssetView | null;
}

/** A module's asset as a screen draws it: where its load is, and once in, the instrument and each zone's peaks. */
export interface AssetView {
  load: InstrumentLoad | null;
  held: InstrumentHeld | null;
  /** In a room: while this device loads, the room plays on. */
  inRoom?: boolean;
}

interface DefinitionBase {
  id: string;
  version: string;
  kind: ModuleKind;
  /**
   * Required from v2 on: stored params of an older major → this one's, with any key renames. `scales`
   * names, by new key, the factor a value took on the way (semitones into a share of a full scale):
   * a mapping that follows its parameter has its range scaled the same.
   */
  migrate?: (params: ParamValues, fromVersion: string) => { params: ParamValues; renames?: Record<string, string>; scales?: Record<string, number> };
  authoring?: { deprecated?: boolean; legacyLabel?: string };
  /** The panel screen's props for a set of stored values (screen.ts); missing keys read as defaults. */
  screen?(values: ParamValues, options?: ModuleScreenOptions): ModulePanelScreen;
  /**
   * Parameters that read their own way (a cutoff from a position), by key. The module's other values
   * and the panel's context come along, for a reading that follows a switch or the tempo.
   */
  formats?: Readonly<Record<string, ParamReader>>;
  /** Its screen or readings follow the tempo and the meter (a synced rate): the panel's context carries them. */
  readsTempo?: boolean;
  /** A MIDI effect whose screen reads the notes it lets out (the tap after it): the context carries `notesOut`. */
  readsNotesOut?: boolean;
  /** The word shown after a parameter's caption (which filter a position opens, a tempo), by key. */
  sides?: Readonly<Record<string, ParamReader>>;
  /**
   * A MIDI effect's own arithmetic on the main thread (its .dsp's, pinned to it by a test): the note an
   * incoming note plays as (its key and velocity), or null when it is dropped. Display only: a later
   * module's screen sees the notes this one lets out. A mirror never schedules notes: an echo's
   * repeats exist only in time, and the tap after it shows them.
   */
  routeNote?: (values: ParamValues, context: PanelContext, note: RoutedNote) => RoutedNote | null;
  /**
   * A `notes` instrument's keys at these values: pitches, or a kit of named sounds (instruments
   * standard §4). Absent: pitched, every key. What every surface names a note by.
   */
  keymap?: (values: ParamValues, context: PanelContext, assets: Readonly<Record<string, string>>) => Keymap;
  /**
   * A kit's pads at these values (`notesMode: 'kit'`, required there): each sounding pad's key, the
   * values the note layer writes into the lane that strikes it (by lane control), how long the strike
   * keeps that lane busy, and its choke group. A key that is no pad here never reaches a lane. The
   * running context's sample rate comes along, so the values can be coefficients ready to use.
   */
  kit?: (values: ParamValues, context: { sampleRate: number }) => readonly KitPad[];
  /**
   * A kit drawn by its own body in place of groups and screen (its pads on the left, Kit and Sound
   * modes): which parameters each section shows, and what the pads read. A kit only.
   */
  kitBody?: KitBody;
  /** Its screen is a picture (the screen's `scene`) in place of plots. */
  picture?: boolean;
  /**
   * A MIDI effect whose screen draws notes past their key-up (Note Length's lengths): its `notesIn`
   * keeps the notes still held and those let go in the last few seconds, each with `rel`.
   */
  notesReleased?: boolean;
  /**
   * A MIDI effect whose screen lists the messages that reach it (the MIDI Monitor): its context gets
   * `events` and `expression`. Only such a module keeps the record, so a rack without one pays nothing.
   */
  readsMessages?: boolean;
  /** What a `keys` control shows at these values, by key. */
  keys?: Readonly<Record<string, (values: ParamValues, context: PanelContext) => KeysView>>;
  /** One short line under a group's choices while it returns text (what a choice does at rest), by group id. */
  hints?: Readonly<Record<string, (values: ParamValues, context: PanelContext) => string>>;
  /**
   * A tabs page's waveform (an LFO's cycles), by page id: its path in a box `width` × `height` px, and
   * the mark riding it while a note plays (`note`, as the screen's). Drawn like an envelope, in place
   * of one.
   */
  waves?: Readonly<Record<string, (values: ParamValues, context: PanelContext, width: number, height: number, note: { t: number; off: number | null } | null) => { d: string; mark?: string }>>;
  /**
   * Where the value a table's range drives stands now, by the range's low key: a tick on its slider
   * (the note a voice plays, the velocity it gives), with a word over it. Null: none.
   */
  liveRanges?: Readonly<Record<string, (values: ParamValues, context: PanelContext) => { value: number; text?: string } | null>>;
  /**
   * What the module plays on the instrument's own controls (the mod wheel and pressure, 0 … 1) from its
   * values, its `host` parameters among them: handed to the note router (the one owner of a dimension's
   * wheels) whenever it changes. Null: nothing (a section that is off costs nothing), and the controls go
   * back to rest once when it turns null, or when the module is bypassed.
   */
  expression?: (values: ParamValues) => { mod: number; pressure: number } | null;
  /** A group's light after its title, lit while it holds (a Range that just dropped a note), by group id. */
  flashes?: Readonly<Record<string, (values: ParamValues, context: PanelContext) => boolean>>;
  /**
   * More values set with a choice, by the enum's key: choosing a Scale's User copies the scale shown
   * into its mask. Called with the new option and the values before it.
   */
  alsoSets?: Readonly<Record<string, (value: string, values: ParamValues) => ParamValues>>;
  /**
   * Where a parameter shows, by key: false hides it (and its button) in that context, as a `when` does
   * for values. The Channel's sends show only for the Moon's dimensions that are on.
   */
  placed?: Readonly<Record<string, (context: PanelContext) => boolean>>;
  /** The panel's name where the slot sits, in place of the manifest's type (the Channel: "World channel", "Moon channel"). */
  named?: (context: PanelContext) => string;
  /** A group's title that follows where the slot sits ("Level and sends", or "Level" with no Moon), by group id. */
  titles?: Readonly<Record<string, (context: PanelContext) => string>>;
  /** A caption that follows the other values (Speed becomes Speed & pitch), by key. */
  captions?: Readonly<Record<string, (values: ParamValues, context: PanelContext) => string>>;
  /**
   * Values a new slot is written with, from the rack it joins (`kit`: its instrument plays a kit): what
   * must be explicit in the rack from the start, as a library reference a release pins.
   */
  startValues?: (rack: { kit: boolean }) => ParamValues;
  /** A rule every value sent from the panel lands on (semitone ratios), by key. */
  snaps?: Readonly<Record<string, (value: number, values: ParamValues) => number>>;
  /**
   * While it holds, the parameter steps in whole units on a stepped knob and reads the value the unit
   * plays (Pitch with Quantize on), by key. The stored value is left as it is.
   */
  quantized?: Readonly<Record<string, (values: ParamValues) => boolean>>;
  /**
   * How late it plays its input, in ms, with these values: what it adds to its body's path (the
   * Dimensions tab's latency line, its title's hint). Absent = none: most units work sample by sample.
   */
  latency?: (values: ParamValues, body: 'world' | 'moon' | 'star', context: PanelContext) => number;
  /** Its panel's buttons are borderless: no outline at rest, the accent fill when on. */
  flat?: boolean;
  /** Its panel's width in px when more than its controls need (the room goes to the screen). */
  width?: number;
  /** Its controls share each group's free width evenly and sit in its vertical middle. */
  spread?: boolean;
  /**
   * Its groups grow with the drawer: from the Medium drawer up `row` menus move to the line above; an
   * envelope and a table's `rowGap` range take the rest of the room. Knobs keep their sizes.
   */
  grow?: boolean;
  /**
   * Editor shortcuts, by group id: a menu at the head of the group whose pick sets several
   * parameters at once (an Analog Synth's Routing sets its balances), one undo step. Never a
   * parameter: it shows the option whose values all hold, or Custom when none does.
   */
  shortcuts?: Readonly<Record<string, ModuleShortcut>>;
  /**
   * What a group reads in its title row while the drawer hides the screen (a compressor's gain
   * reduction), by group id: made from the unit's readings while audio runs, null when there is none.
   */
  groupReadings?: Readonly<Record<string, (readings: Readonly<Record<string, number>>, values: ParamValues) => ModulePanelReading | null>>;
  /**
   * Its screen draws the module's output spectrum at these frequencies (Hz, ascending), while audio
   * runs in the edit runtime: the host probes the slot's output and passes the reading on.
   */
  spectrumFrequencies?: readonly number[];
  /**
   * Its screen draws the voice's whole track (a still waveform), the playhead and the grains the
   * running unit sounds: the host passes them on as `track` (edit runtime only).
   */
  track?: boolean;
  /**
   * A MIDI effect that captures a held chord (Chord's Capture): while `armed` (its `param`, a `ui`
   * enum, on where it shows), the host follows the keys held live and, on the first release, commits
   * what `take` makes of the most held at once, in one step (`take` switches the param off). A host
   * that follows no held notes hides `param`'s switch.
   */
  capture?: {
    param: string;
    armed: (values: ParamValues) => boolean;
    take: (values: ParamValues, keys: readonly number[]) => Record<string, number | string>;
  };
}

/** A module whose sound is its compiled .dsp (MODULE_DESIGN_STANDARD.md §4.1). */
export interface FaustModuleDefinition extends DefinitionBase {
  manifest: FaustModuleManifest;
  dsp: FaustArtifact;
  host?: never;
  /**
   * Values its .dsp reports while it runs (bargraph labels, e.g. where a modulated cutoff is now):
   * the host reads them in the edit runtime and passes them to the screen as `readings`.
   */
  readings?: readonly string[];
}

/** An instrument whose sound is its host.ts (MODULE_DESIGN_STANDARD.md §4.2). */
export interface HostInstrumentDefinition extends DefinitionBase {
  kind: 'instrument';
  manifest: HostInstrumentManifest;
  host: HostInstrumentFactory;
  dsp?: never;
}

/** A generator played by a player in the note layer. */
export interface PlayerModuleDefinition extends DefinitionBase {
  kind: 'generator';
  manifest: PlayerModuleManifest;
  dsp?: never;
  host?: never;
}

/** An effect the engine wires itself (`render: 'engine'`). */
export interface EngineModuleDefinition extends DefinitionBase {
  kind: 'effect';
  manifest: EngineModuleManifest;
  dsp?: never;
  host?: never;
}

export type ModuleDefinition = FaustModuleDefinition | HostInstrumentDefinition | PlayerModuleDefinition | EngineModuleDefinition;

/** A definition the FAUST engine can run: an effect today, a FAUST instrument later. */
export const isFaustDefinition = (definition: ModuleDefinition): definition is FaustModuleDefinition =>
  definition.manifest.render === 'faust';

/** An effect the engine wires itself (the Channel). */
export const isEngineDefinition = (definition: ModuleDefinition | null | undefined): definition is EngineModuleDefinition =>
  definition?.manifest.render === 'engine';

/** A Drum Sequencer: a generator the note layer's drum player plays, drawn by its editor. */
export type DrumsPlayerDefinition = PlayerModuleDefinition & { manifest: PlayerModuleManifest & { player: 'drums' } };

/**
 * A generator the note layer's drum player plays (a Drum Sequencer). Another player (a Latent
 * Generator's) draws its own screen and is no drum kit, so it isn't one.
 */
export const isDrumsPlayerDefinition = (definition: ModuleDefinition): definition is DrumsPlayerDefinition =>
  definition.manifest.render === 'player' && definition.manifest.player === 'drums';

/** It has a screen a monitor can show: its definition draws one, or it is a player (its editor's). */
export const hasScreen = (definition: ModuleDefinition): boolean => !!definition.screen || isDrumsPlayerDefinition(definition);

/** It makes sound, so the Visual step gives it a device module: an instrument or an effect. */
export const isAudioDevice = (kind: ModuleKind): boolean => kind === 'instrument' || kind === 'effect';

export interface ModuleIssue {
  code: string;
  path: string;
  message: string;
}

type DeepReadonly<T> = T extends (...args: never[]) => unknown ? T
  : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

/**
 * A manifest as it ships: deeply frozen, so nothing at runtime can edit what the registry validated.
 * Pass the literal checked with `satisfies ModuleManifest`, so a misspelled or mistyped field fails tsc.
 */
export function freezeManifest<const M extends ModuleManifest>(manifest: M): DeepReadonly<M> {
  // Already-frozen parts (a shared section) are walked too: freezing an object leaves its children as they were.
  const freeze = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return;
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  };
  freeze(manifest);
  return manifest as DeepReadonly<M>;
}

/** The parameter keys of a manifest that may not have passed validation. */
const keysOf = (manifest: unknown): Set<string> => new Set(
  ((manifest as Loose | null)?.groups ?? []).flatMap((group: Loose | null) => (Array.isArray(group?.params) ? group.params : []))
    .map((param: Loose | null) => param?.key),
);

/** Untrusted input, as the validators read it: every field is checked before it is used. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted input; each field is checked before use
type Loose = Record<string, any>;
export type Report = (code: string, path: string, message: string) => void;

export const MODULE_ERRORS = Object.freeze({
  SHAPE: 'SHAPE',
  ID: 'ID',
  VERSION: 'VERSION',
  KIND: 'KIND',
  DOMAIN: 'DOMAIN',
  PARAM_KEY: 'PARAM_KEY',
  PARAM_DUPLICATE: 'PARAM_DUPLICATE',
  PARAM_TYPE: 'PARAM_TYPE',
  PARAM_RANGE: 'PARAM_RANGE',
  PARAM_DEFAULT: 'PARAM_DEFAULT',
  PARAM_REACTIVITY: 'PARAM_REACTIVITY',
  PARAM_CURVE: 'PARAM_CURVE',
  ENUM: 'ENUM',
  DSP: 'DSP',
  DSP_BINDING: 'DSP_BINDING',
  RENDER: 'RENDER',
  PLAYS: 'PLAYS',
  LANES: 'LANES',
  NOTES_KIT: 'NOTES_KIT',
  DEFINITION_MISMATCH: 'DEFINITION_MISMATCH',
  MIGRATE: 'MIGRATE',
  SCENE: 'SCENE',
  CONTEXT: 'CONTEXT',
});

const ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][A-Za-z0-9-]*)+$/;
/** A module id: a dotted lowercase name, e.g. ps.filter. */
export const isModuleId = (id: unknown): id is string => isString(id) && ID_PATTERN.test(id);
// A param key is also the control's label inside the .dsp, so it stays a plain identifier.
const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const DSP_FILE_PATTERN = /^[A-Za-z0-9_.-]+\.dsp$/;

export function parseVersion(version: unknown): { major: number; minor: number; patch: number } | null {
  const match = typeof version === 'string' ? SEMVER_PATTERN.exec(version) : null;
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/** -1, 0 or 1. Both versions must parse. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) throw new Error(`[module schema] cannot compare ${a} with ${b}`);
  for (const part of ['major', 'minor', 'patch'] as const) {
    if (va[part] !== vb[part]) return va[part] < vb[part] ? -1 : 1;
  }
  return 0;
}

/** Every parameter, in display order, with the group it sits in. */
export function listParams(manifest: ModuleManifest | null | undefined): Array<{ group: ModuleGroup; param: ModuleParam }> {
  return (manifest?.groups ?? []).flatMap((group) => (group.params ?? []).map((param) => ({ group, param })));
}

export function findParam(manifest: ModuleManifest | null | undefined, key: string): ModuleParam | null {
  return listParams(manifest).find(({ param }) => param.key === key)?.param ?? null;
}

/** A group's choices, in order: its `enums`, or its single `enum`. */
export function groupEnums(group: ModuleGroup | null | undefined): readonly ModuleGroupEnum[] {
  if (Array.isArray(group?.enums)) return group.enums;
  return group?.enum ? [group.enum] : [];
}

/** The options of an 'enum' parameter: those of the group enum that names it. */
export function enumOptions(manifest: ModuleManifest | null | undefined, key: string): readonly ModuleEnumOption[] {
  for (const group of manifest?.groups ?? []) {
    const found = groupEnums(group).find((e) => e?.param === key);
    if (found) return found.options ?? [];
  }
  return [];
}

/** A primary: a number parameter a hand sets (live, or structural and locked while playing). */
function isHero(param: Loose | null | undefined): boolean {
  return !!param && (param.type === 'float' || param.type === 'int') && !param.pattern && !param.ui && !param.monitor;
}

/** An axis can drive it: live and continuous or stepped. An enum is never axis-mapped. */
export function isMappable(param: ModuleParam | null | undefined): param is NumberParam {
  return param?.reactivity === 'live' && !param.pattern && !param.ui && !param.monitor && param.mappable !== false && (param.type === 'float' || param.type === 'int');
}

/**
 * What a module does with notes at these stored values (validateRack's `resolveNotes`): a `notes`
 * instrument's polyphony, or a generator's or MIDI effect's lanes out per lane in. Undefined for the rest.
 */
export function slotNotes(manifest: ModuleManifest, params: ParamValues = {}): SlotNotes | undefined {
  // A stored value is read as the module would play it: a whole number within the parameter's range
  // (a preset or an older version may hold anything), so the budget and the compile see one number.
  const wholeAt = (key: string): number | null => {
    const param = findParam(manifest, key);
    if (!isNumberParam(param)) return null;
    const stored = params[key];
    const value = typeof stored === 'number' && Number.isFinite(stored) ? stored : param.default;
    return Math.round(Math.min(param.max, Math.max(param.min, value)));
  };
  if (manifest.kind === 'instrument') {
    const polyphony = manifest.plays === 'notes' ? wholeAt(POLYPHONY_KEY) : null;
    if (polyphony === null) return undefined;
    // Program constants only where there are some, so every other instrument's shape stays as it was.
    const constants = programConstants(manifest, params);
    // Copies per note voice count against the voice budget: the polyphony played is the lower cap.
    const copies = voiceCopies(manifest, constants);
    const played = Math.max(1, Math.min(polyphony, Math.floor(MAX_NOTE_LANES / copies)));
    return Object.keys(constants).length
      ? { kind: 'instrument', polyphony: played, constants, ...(copies > 1 ? { copies } : {}) }
      : { kind: 'instrument', polyphony: Math.max(1, polyphony) };
  }
  if (manifest.kind !== 'generator' && manifest.kind !== 'midi') return undefined;
  const { lanesOut = 1 } = manifest;
  const lanes = typeof lanesOut === 'number' ? lanesOut : (wholeAt(lanesOut.param) ?? 1) + (lanesOut.add ?? 0);
  // An optional section compiled in or out (Axis Notes' Random) is a program constant, as an instrument's unison is.
  const constants = programConstants(manifest, params);
  return { kind: manifest.kind, lanesPerLane: Math.max(1, lanes), ...(Object.keys(constants).length ? { constants } : {}) };
}

/**
 * A toggle can flip it (§6.1): a live choice of exactly two options, off then on. A structural switch
 * rebuilds the voice, so it can't be flipped while playing; a menu of more options (a filter type)
 * has no single "on".
 */
export function isToggleable(manifest: ModuleManifest | null | undefined, param: ModuleParam | null | undefined): param is EnumParam {
  return param?.type === 'enum' && param.reactivity === 'live' && !param.pattern && !param.ui && !param.monitor && enumOptions(manifest, param.key).length === 2;
}

/**
 * A two-state switch's values, `[off, on]`: a toggleable parameter's two options in order, or the
 * module's bypass (`MODULE_BYPASS`: 0 in the chain, 1 bypassed). Null for anything else.
 */
export function switchValues(manifest: ModuleManifest | null | undefined, key: string): readonly [ParamValue, ParamValue] | null {
  if (key === MODULE_BYPASS) return manifest ? [0, 1] : null;
  const param = findParam(manifest, key);
  if (!isToggleable(manifest, param)) return null;
  const [off, on] = enumOptions(manifest, key);
  return [off.value, on.value];
}

/**
 * Where a new axis mapping starts (§3): the parameter's `mapping` (with the option `optionOf` reads
 * for its `byOption` enum laid over it), else min → default → max, linear both sides.
 */
export function mappingDefaults(
  param: NumberParam,
  optionOf?: (key: string) => ParamValue | undefined,
): { min: number; equilibrium: number; max: number; curveLow: Curve; curveHigh: Curve } {
  const { byOption, ...base } = param.mapping ?? {};
  const option = byOption && optionOf?.(byOption.param);
  const s: MappingShapeSuggestion = { ...base, ...(byOption && typeof option === 'string' ? byOption.options[option] : undefined) };
  return {
    min: s.min ?? param.min,
    equilibrium: s.equilibrium ?? param.default,
    max: s.max ?? param.max,
    curveLow: s.curveLow ?? DEFAULT_CURVE,
    curveHigh: s.curveHigh ?? DEFAULT_CURVE,
  };
}

const isString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isOptionalString = (value: unknown): value is string | null | undefined => value === undefined || value === null || typeof value === 'string';

/** Checks any value; a manifest that passes is a sound ModuleManifest. */
export function validateManifest(input: unknown): { ok: boolean; errors: ModuleIssue[] } {
  const errors: ModuleIssue[] = [];
  const report: Report = (code, path, message) => errors.push({ code, path, message });

  if (!input || typeof input !== 'object') {
    report(MODULE_ERRORS.SHAPE, '', 'a manifest is an object');
    return { ok: false, errors };
  }
  const manifest = input as Loose;
  if (!isString(manifest.id) || !ID_PATTERN.test(manifest.id)) {
    report(MODULE_ERRORS.ID, 'id', 'id is a dotted lowercase name, e.g. ps.filter');
  }
  if (!parseVersion(manifest.version)) report(MODULE_ERRORS.VERSION, 'version', 'version is semver x.y.z');
  if (!isOneOf(DOMAINS, manifest.domain)) {
    report(MODULE_ERRORS.DOMAIN, 'domain', `domain is one of ${DOMAINS.join(' | ')}`);
  } else if (manifest.domain !== 'sound') {
    // Kinds and the .dsp below are a sound module's; a scene module has its own format.
    report(MODULE_ERRORS.DOMAIN, 'domain', 'a visual module validates as a scene module (src/visual/modules/schema.ts)');
  }
  if (!isOneOf(MODULE_KINDS, manifest.kind)) {
    report(MODULE_ERRORS.KIND, 'kind', `kind is one of ${MODULE_KINDS.join(' | ')}`);
  }
  if (manifest.kind === 'instrument' ? !isOneOf(INSTRUMENT_PLAYS, manifest.plays) : manifest.plays !== undefined) {
    report(MODULE_ERRORS.PLAYS, 'plays', `an instrument plays one of ${INSTRUMENT_PLAYS.join(' | ')}; no other kind has plays`);
  }
  if (!isString(manifest.type)) report(MODULE_ERRORS.SHAPE, 'type', 'type (the real type) is required');
  if (!isOptionalString(manifest.label)) report(MODULE_ERRORS.SHAPE, 'label', 'label is a string or null');
  if (manifest.category !== undefined && !isOneOf(MODULE_CATEGORIES, manifest.category)) {
    report(MODULE_ERRORS.SHAPE, 'category', `category is one of ${MODULE_CATEGORIES.join(' | ')}`);
  }
  // Bodies (§3): a non-empty list of known bodies, each once.
  if (manifest.bodies !== undefined) {
    const bodies = manifest.bodies as unknown;
    if (!Array.isArray(bodies) || bodies.length === 0 || !bodies.every((body) => isOneOf(BODY_KEYS, body)) || new Set(bodies).size !== bodies.length) {
      report(MODULE_ERRORS.SHAPE, 'bodies', `bodies lists the bodies it is offered on, each once: ${BODY_KEYS.join(' | ')}`);
    }
  }
  // Assets (§3): an instrument's only, each key once, none a parameter's.
  if (manifest.assets !== undefined) {
    const assets = Array.isArray(manifest.assets) ? manifest.assets as Loose[] : null;
    if (!assets || manifest.kind !== 'instrument') report(MODULE_ERRORS.SHAPE, 'assets', 'assets is a list, on an instrument only');
    const paramKeys = new Set(Array.isArray(manifest.groups) ? (manifest.groups as Loose[]).flatMap((group) => (Array.isArray(group?.params) ? group.params.map((param: Loose) => param?.key) : [])) : []);
    const seen = new Set<string>();
    (assets ?? []).forEach((asset, i) => {
      if (!isString(asset?.key) || !isOneOf(ASSET_KINDS, asset.kind) || !isString(asset.caption) || !isString(asset.default)) {
        report(MODULE_ERRORS.SHAPE, `assets[${i}]`, `an asset has a key, a kind (${ASSET_KINDS.join(' | ')}), a caption and a default reference`);
      } else if (seen.has(asset.key) || paramKeys.has(asset.key)) {
        report(MODULE_ERRORS.SHAPE, `assets[${i}].key`, 'an asset key is its own: not another asset\'s, not a parameter\'s');
      }
      if (isString(asset?.key)) seen.add(asset.key);
    });
  }
  validateScene(manifest, report);

  const keys = new Set<string>();
  const groupIds = new Set<string>();
  if (!Array.isArray(manifest.groups) || manifest.groups.length === 0) {
    report(MODULE_ERRORS.SHAPE, 'groups', 'a module has at least one group');
  } else {
    manifest.groups.forEach((group: unknown, groupIndex: number) => {
      validateGroup(group, `groups[${groupIndex}]`, { keys, groupIds }, report);
    });
    // One primary per module: the 88 px knob, the value its screen's number shows.
    const heroes = (manifest.groups as Loose[]).flatMap((group) => [group?.hero, ...(group?.strip?.pages ?? []).map((page: Loose) => page?.hero)]);
    if (heroes.filter((hero) => hero !== undefined).length > 1) {
      report(MODULE_ERRORS.SHAPE, 'groups', 'a module has one hero at most');
    }
    // The module's number parameters: what the screen's places and a table row's own control name.
    const numbers = new Set((manifest.groups as Loose[]).flatMap((group) => (Array.isArray(group?.params) ? group.params : []))
      .filter((param: Loose | null) => param && (param.type === 'float' || param.type === 'int')).map((param: Loose) => param.key));
    // The screen's places name the module's parameters or slots: the left rail's number, its foot a
    // number (the meter) or a choice (a list), the right rail's any parameter, a crosshair's two numbers.
    const places = (manifest as Loose).screen;
    if (places !== undefined) {
      const params = (manifest.groups as Loose[]).flatMap((group) => (Array.isArray(group?.params) ? group.params : [])).filter(Boolean) as Loose[];
      const slotNumbers = new Set(params.filter((param) => param.slot && (param.type === 'float' || param.type === 'int')).map((param) => param.slot));
      const isNumber = (name: unknown) => typeof name === 'string' && (numbers.has(name) || slotNumbers.has(name));
      // A right place holds a number (a ladder) or a choice (a switch or a list): nothing else draws.
      const enums = new Set(params.filter((param) => param.type === 'enum').map((param) => param.key));
      const isAny = (name: unknown) => isNumber(name) || (typeof name === 'string' && enums.has(name));
      // A crosshair axis's switch: an enum whose two options are off then on.
      const isOffOn = (name: unknown) => {
        const pair = typeof name === 'string' && enums.has(name) ? switchValues(manifest as ModuleManifest, name) : null;
        return !!pair && String(pair[0]) === 'off' && String(pair[1]) === 'on';
      };
      const ok = !!places && typeof places === 'object' && !Array.isArray(places)
        && Object.entries(places).every(([place, name]) => {
          if (place === 'rows') return typeof name === 'boolean';
          // The one control alone: a top-left number, and no other place, rows or crosshair.
          if (place === 'single') return typeof name === 'boolean' && (!name || (isNumber(places.topLeft) && !places.topRight && !places.bottomLeft && !places.bottomRight && !places.rows && !places.crosshairs?.length));
          if (place === 'names') return !!name && typeof name === 'object' && Object.entries(name).every(([k, v]) => (numbers.has(k) || enums.has(k)) && typeof v === 'string');
          // The left rail's number may be a numbered choice (FM's Algorithm), stepped as a number; its foot a
          // number (the meter) or a choice (a list).
          if (place === 'topLeft') return places.rows === true ? isAny(name) : isAny(name) && !isOffOn(name);
          if (place === 'bottomLeft') return isAny(name);
          if (place === 'topRight' || place === 'bottomRight') return isAny(name);
          if (place === 'crosshairs') return Array.isArray(name) && name.every((pair: Loose) => pair && isNumber(pair.x) && isNumber(pair.y) && (pair.reverse === undefined || (Array.isArray(pair.reverse) && pair.reverse.every((key: unknown) => numbers.has(key as string))))
            && (pair.toggle === undefined || (!!pair.toggle && typeof pair.toggle === 'object' && !Array.isArray(pair.toggle)
              && Object.entries(pair.toggle).every(([axis, key]) => (axis === 'x' || axis === 'y') && isOffOn(key))))
            && (pair.when === undefined || ([pair.when].flat().length > 0 && [pair.when].flat().every((rule: unknown) => !!rule && typeof rule === 'object' && !Array.isArray(rule)
              && Object.keys(rule).length > 0 && Object.entries(rule).every(([key, options]) => namesOptions(manifest as ModuleManifest, key, options) === null)))));
          // A momentary one is a number in one of the corners.
          if (place === 'momentary') return Array.isArray(name) && name.every((key: unknown) => numbers.has(key as string) && ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'].some((corner) => places[corner] === key));
          return false;
        });
      if (!ok) report(MODULE_ERRORS.SHAPE, 'screen', 'screen is { topLeft?, topRight?, bottomLeft?, bottomRight?, rows?, single?, crosshairs?, momentary? }: single is a top-left number alone; a crosshair\'s x and y name number parameters (or slots); the top left a number or a numbered choice; the other places (any place with rows) a number or a choice; a crosshair\'s toggle { x?, y? } an off / on enum and its when enum options; momentary numbers in its corners');
    }
    // A table row's own control (`of`) is a number parameter of the module, in any group.
    (manifest.groups as Loose[]).forEach((group, groupIndex) => {
      const tables: [Loose, string][] = [
        ...(group?.table ? [[group.table, `groups[${groupIndex}].table`] as [Loose, string]] : []),
        ...(Array.isArray(group?.strip?.pages) ? group.strip.pages : []).flatMap((page: Loose | null, pageIndex: number) => (page?.table ? [[page.table, `groups[${groupIndex}].strip.pages[${pageIndex}].table`] as [Loose, string]] : [])),
      ];
      tables.forEach(([table, at]) => (Array.isArray(table.rows) ? table.rows : []).forEach((row: Loose | null, rowIndex: number) => {
        if (isString(row?.of) && !numbers.has(row.of)) report(MODULE_ERRORS.SHAPE, `${at}.rows[${rowIndex}].of`, `${row.of} is not a number parameter of this module`);
      }));
    });
    // Page ids name pages for the definition's hints, beside group ids: each names one thing.
    const named = new Set((manifest.groups as Loose[]).map((group) => group?.id));
    (manifest.groups as Loose[]).forEach((group, groupIndex) => (group?.strip?.pages ?? []).forEach((page: Loose, pageIndex: number) => {
      if (page?.id === undefined) return;
      if (named.has(page.id)) report(MODULE_ERRORS.SHAPE, `groups[${groupIndex}].strip.pages[${pageIndex}].id`, `page id ${page.id} is used already (a group or another page)`);
      named.add(page.id);
    }));
  }

  if (errors.length === 0) {
    validateNotes(manifest as ModuleManifest, report);
    validateNotApplicable(manifest as ModuleManifest, report);
    validateFollows(manifest as ModuleManifest, report);
    validateLatch(manifest as ModuleManifest, report);
    validateMappingOptions(manifest as ModuleManifest, report);
    validateSlots(manifest as ModuleManifest, report);
  }
  if (!isOneOf(RENDERS, manifest.render)) {
    report(MODULE_ERRORS.RENDER, 'render', `render is one of ${RENDERS.join(' | ')}`);
  } else if (manifest.render === 'faust') {
    validateDspShape(manifest.dsp, keys, uncontrolledParams(manifest as ModuleManifest), report);
    validateContext(manifest.context, keys, report);
  } else if (manifest.render === 'player') {
    // A player is a generator's only: the note layer plays its pattern, so it has no .dsp.
    if (manifest.kind !== 'generator') report(MODULE_ERRORS.RENDER, 'render', "render 'player' is for generators only");
    if (!isOneOf(PLAYERS, manifest.player)) report(MODULE_ERRORS.RENDER, 'player', `player is one of ${PLAYERS.join(' | ')}`);
    if (manifest.dsp !== undefined) report(MODULE_ERRORS.RENDER, 'dsp', 'a player-rendered module has no dsp');
    if (manifest.lanesOut !== undefined) report(MODULE_ERRORS.LANES, 'lanesOut', 'a player strikes into the head: it adds no lanes');
  } else if (manifest.render === 'engine') {
    // The engine's own gains, around a dimension's chain: an effect's only, with no .dsp.
    if (manifest.kind !== 'effect') report(MODULE_ERRORS.RENDER, 'render', "render 'engine' is for effects only");
    if (manifest.dsp !== undefined) report(MODULE_ERRORS.RENDER, 'dsp', 'an engine-rendered module has no dsp');
  } else {
    // A host renderer is an instrument's only (§4.2): it has no .dsp to bind.
    if (manifest.kind !== 'instrument') report(MODULE_ERRORS.RENDER, 'render', "render 'host' is for instruments only");
    if (manifest.dsp !== undefined) report(MODULE_ERRORS.RENDER, 'dsp', "a host-rendered module has no dsp");
  }
  if (manifest.render !== 'faust' && manifest.context !== undefined) {
    report(MODULE_ERRORS.CONTEXT, 'context', 'context controls are .dsp controls: a faust module\'s only');
  }
  return { ok: errors.length === 0, errors };
}

/** Context controls: each its own .dsp label (never a parameter key), following a placement field. */
function validateContext(context: unknown, keys: Set<string>, report: Report): void {
  if (context === undefined) return;
  if (!Array.isArray(context)) {
    report(MODULE_ERRORS.CONTEXT, 'context', 'context is a list of { key, from, values }');
    return;
  }
  const seen = new Set<string>();
  context.forEach((control: Loose, i: number) => {
    const path = `context[${i}]`;
    if (!isString(control?.key) || !KEY_PATTERN.test(control.key)) report(MODULE_ERRORS.CONTEXT, `${path}.key`, 'a context key is a plain identifier: its .dsp label');
    else if (keys.has(control.key)) report(MODULE_ERRORS.CONTEXT, `${path}.key`, `${control.key} is a parameter: a context control is never one`);
    else if (seen.has(control.key)) report(MODULE_ERRORS.CONTEXT, `${path}.key`, `${control.key} is declared twice`);
    if (isString(control?.key)) seen.add(control.key);
    if (!isOneOf(PLACEMENT_FIELDS, control?.from)) report(MODULE_ERRORS.CONTEXT, `${path}.from`, `from is one of ${PLACEMENT_FIELDS.join(' | ')}`);
    const values = control?.values;
    if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.values(values).every((v) => typeof v === 'number' && Number.isFinite(v))) {
      report(MODULE_ERRORS.CONTEXT, `${path}.values`, 'values maps a placement value to a number');
    }
  });
}

/**
 * The scene a sound module offers (visual design standard): one of the scene groups, on an audio
 * device only; `wetExport` exactly when the group reads a meter on the wet path.
 */
function validateScene(manifest: Loose, report: Report): void {
  const { scene, wetExport } = manifest;
  if (wetExport !== undefined && typeof wetExport !== 'boolean') {
    report(MODULE_ERRORS.SHAPE, 'wetExport', 'wetExport is a boolean');
    return;
  }
  if (scene === undefined) {
    report(MODULE_ERRORS.SCENE, 'scene', 'scene is declared: a scene group, or null');
    return;
  }
  if (scene === null) {
    if (wetExport) report(MODULE_ERRORS.SCENE, 'wetExport', 'wetExport is for a scene that reads a meter');
    return;
  }
  if (!isOneOf(SCENE_GROUPS, scene)) {
    report(MODULE_ERRORS.SCENE, 'scene', `scene is one of ${SCENE_GROUPS.join(' | ')}, or null`);
    return;
  }
  if (!isAudioDevice(manifest.kind)) {
    report(MODULE_ERRORS.SCENE, 'scene', 'only an instrument or an effect offers a scene: it needs a sound to show');
  }
  if (SCENE_GROUP_SPECS[scene].own) {
    report(MODULE_ERRORS.SCENE, 'scene', `no sound module suggests the ${scene}: the author adds it`);
  }
  if ((SCENE_GROUP_SPECS[scene].meter !== null) !== (wetExport === true)) {
    report(MODULE_ERRORS.SCENE, 'wetExport', (SCENE_GROUP_SPECS[scene].meter !== null)
      ? `the ${scene} scene reads a meter on the wet path: wetExport is true`
      : `the ${scene} scene reads no meter: wetExport is false or absent`);
  }
}

/**
 * A `notes` instrument has its polyphony (a structural int within 1 … MAX_NOTE_LANES); a generator or
 * MIDI effect that adds notes names how many lanes it puts out per lane in. Nothing else has either.
 */
function validateNotes(manifest: ModuleManifest, report: Report): void {
  const polyphony = findParam(manifest, POLYPHONY_KEY);
  if (manifest.kind === 'instrument' && manifest.plays === 'notes') {
    const ok = polyphony?.type === 'int' && polyphony.reactivity === 'structural'
      && polyphony.min >= 1 && polyphony.max <= MAX_NOTE_LANES;
    if (!ok) report(MODULE_ERRORS.LANES, POLYPHONY_KEY, `a notes instrument has ${POLYPHONY_KEY}: a structural int within 1 … ${MAX_NOTE_LANES}`);
    const kit = manifest.notesMode === 'kit';
    for (const { key, type } of NOTES_KIT) {
      // A kit's envelopes are its pads' own, one-shot: of the notes kit it keeps Velocity.
      if (kit && key !== 'velocity') continue;
      const param = findParam(manifest, key);
      const ok = param?.type === type && param.reactivity === 'live'
        && (type === 'float' || enumOptions(manifest, key).length === 2)
        && (key !== 'glide' || (param.type === 'float' && param.min === 0))
        && (key !== 'velocity' || (param.type === 'float' && param.min === 0 && param.max === 100 && param.unit === '%'));
      if (!ok) report(MODULE_ERRORS.NOTES_KIT, key, `a notes instrument has ${key}: ${NOTES_KIT_RULES[key] ?? `a live ${type}`}`);
    }
  }
  const releases = manifest.releases as unknown;
  if (releases !== undefined && !(manifest.kind === 'instrument' && manifest.plays === 'notes' && Array.isArray(releases)
    && releases.every((key) => { const p = findParam(manifest, String(key)); return p?.type === 'float' && p.reactivity === 'live' && p.unit === 'ms'; }))) {
    report(MODULE_ERRORS.NOTES_KIT, 'releases', 'releases names live ms parameters of a notes instrument');
  }
  const mode = manifest.notesMode as unknown;
  if (mode !== undefined && (!isOneOf(NOTES_MODES, mode) || manifest.kind !== 'instrument' || manifest.plays !== 'notes')) {
    report(MODULE_ERRORS.NOTES_KIT, 'notesMode', `notesMode is one of ${NOTES_MODES.join(' | ')}, on a notes instrument only`);
  }
  const lanes = (manifest as { dsp?: { lanes?: unknown } }).dsp?.lanes;
  if (mode === 'kit' || lanes !== undefined) {
    const ok = mode === 'kit' && Array.isArray(lanes) && lanes.length > 0 && lanes.every((key) => isString(key) && findParam(manifest, key)?.type !== undefined);
    if (!ok) report(MODULE_ERRORS.NOTES_KIT, 'dsp.lanes', 'a kit names the parameters its pads write into the lanes (dsp.lanes, keys of this module); nothing else has dsp.lanes');
  }
  const lanesOut = manifest.lanesOut as unknown;
  if (lanesOut === undefined) return;
  if (manifest.kind !== 'generator' && manifest.kind !== 'midi') {
    report(MODULE_ERRORS.LANES, 'lanesOut', 'only a generator or a MIDI effect puts out lanes');
    return;
  }
  if (typeof lanesOut === 'number') {
    if (!Number.isInteger(lanesOut) || lanesOut < 1) report(MODULE_ERRORS.LANES, 'lanesOut', 'lanesOut is a whole number of 1 or more');
    return;
  }
  const { param, add = 0 } = (lanesOut ?? {}) as { param?: unknown; add?: unknown };
  const named = typeof param === 'string' ? findParam(manifest, param) : null;
  if (named?.type !== 'int' || named.reactivity !== 'structural') {
    report(MODULE_ERRORS.LANES, 'lanesOut.param', 'lanesOut.param names a structural int parameter of this module');
  } else if (!Number.isInteger(add) || named.min + (add as number) < 1) {
    report(MODULE_ERRORS.LANES, 'lanesOut.add', 'lanesOut.add is a whole number that keeps at least one lane');
  }
}

/** `values` of an enum of this module: its key names an enum parameter and each value is one of its options. */
function namesOptions(manifest: ModuleManifest, key: unknown, values: unknown): 'param' | 'values' | null {
  if (typeof key !== 'string' || findParam(manifest, key)?.type !== 'enum') return 'param';
  return namesValues(enumOptions(manifest, key).map((option) => option.value), values);
}

/** A not-applicable rule's `values`: an enum's options, or a number parameter's numbers as text. */
function namesNaValues(manifest: ModuleManifest, key: unknown, values: unknown): 'param' | 'values' | null {
  const param = typeof key === 'string' ? findParam(manifest, key) : undefined;
  if (!param) return 'param';
  if (param.type === 'enum') return namesOptions(manifest, key, values);
  const ok = Array.isArray(values) && values.length > 0
    && values.every((value: unknown) => typeof value === 'string' && Number.isFinite(Number(value)) && String(Number(value)) === value);
  return ok ? null : 'values';
}

function namesValues(options: readonly string[], values: unknown): 'values' | null {
  const ok = Array.isArray(values) && values.length > 0 && values.every((value: unknown) => typeof value === 'string' && options.includes(value));
  return ok ? null : 'values';
}

/** A latch is a generator's live Off / On parameter. */
function validateLatch(manifest: ModuleManifest, report: Report): void {
  if (manifest.latch === undefined) return;
  const param = typeof manifest.latch === 'string' ? findParam(manifest, manifest.latch) : undefined;
  const offOn = param?.type === 'enum' && param.reactivity === 'live'
    && enumOptions(manifest, param.key).map((option) => option.value).join() === 'off,on';
  if (manifest.kind !== 'generator' || !offOn) report(MODULE_ERRORS.SHAPE, 'latch', "latch names a generator's live off / on parameter");
}

/** A follows rule names another enum of this module and its options; a scale's `none` is one of its own options. */
function validateFollows(manifest: ModuleManifest, report: Report): void {
  manifest.groups.forEach((group, g) => group.params.forEach((param, k) => {
    const follows = param.follows as Loose | undefined;
    if (follows === undefined) return;
    const path = `groups[${g}].params[${k}].follows`;
    const by = typeof follows?.param === 'string' && follows.param !== param.key ? findParam(manifest, follows.param) : undefined;
    if (by?.type !== 'enum') report(MODULE_ERRORS.SHAPE, path, 'follows.param names another enum of this module');
    else if (namesOptions(manifest, follows.param, follows.values)) report(MODULE_ERRORS.SHAPE, `${path}.values`, `follows.values are options of ${follows.param}`);
    const scale = follows?.tonality === 'scale';
    if (!scale && follows?.tonality !== 'root') report(MODULE_ERRORS.SHAPE, `${path}.tonality`, "follows.tonality is 'root' or 'scale'");
    if (scale && param.type !== 'enum') report(MODULE_ERRORS.SHAPE, `${path}.tonality`, 'a followed scale is an enum');
    if (!scale && param.type === 'enum') report(MODULE_ERRORS.SHAPE, `${path}.tonality`, 'a followed root is a number');
    if (follows?.none !== undefined && (!scale || namesOptions(manifest, param.key, [follows.none]))) report(MODULE_ERRORS.SHAPE, `${path}.none`, "follows.none is one of this scale's options");
    if (!isString(follows?.note)) report(MODULE_ERRORS.SHAPE, `${path}.note`, 'follows.note says why');
  }));
}

/**
 * A not-applicable rule, on a number parameter or on an enum's option, names another parameter of
 * this module (an enum, or a number) and some of its values.
 */
function validateNotApplicable(manifest: ModuleManifest, report: Report): void {
  const check = (input: unknown, path: string, own?: string): void => {
    const na = input as Loose | null;
    const bad = !na || typeof na !== 'object' ? 'param' : na.param === own ? 'param' : namesNaValues(manifest, na.param, na.values);
    if (bad === 'param') report(MODULE_ERRORS.SHAPE, path, 'na.param names another parameter of this module');
    else if (bad === 'values') report(MODULE_ERRORS.SHAPE, `${path}.values`, `na.values are options of ${na!.param}`);
    if (!isString(na?.note)) report(MODULE_ERRORS.SHAPE, `${path}.note`, 'na.note says why');
    if (na?.and !== undefined) {
      const and = na.and as unknown;
      const bad = !and || typeof and !== 'object' || Object.entries(and).some(([key, values]) => key === own || namesOptions(manifest, key, values) !== null);
      if (bad) report(MODULE_ERRORS.SHAPE, `${path}.and`, 'na.and names other enums of this module and some of their options');
    }
  };
  manifest.groups.forEach((group, g) => {
    group.params.forEach((param, k) => {
      if (!isNumberParam(param) || param.na === undefined) return;
      const path = `groups[${g}].params[${k}].na`;
      if (Array.isArray(param.na)) param.na.forEach((rule: unknown, r: number) => check(rule, `${path}[${r}]`));
      else check(param.na, path);
    });
    groupEnums(group).forEach((e, i) => e.options.forEach((option, o) => {
      if (option.na !== undefined) check(option.na, `groups[${g}].enums[${i}].options[${o}].na`, e.param);
    }));
  });
}

/** A suggestion's `byOption` names an enum of this module, and its keys are that enum's options. */
function validateMappingOptions(manifest: ModuleManifest, report: Report): void {
  manifest.groups.forEach((group, g) => {
    group.params.forEach((param, k) => {
      const byOption = isNumberParam(param) ? param.mapping?.byOption : undefined;
      if (!byOption) return;
      const path = `groups[${g}].params[${k}].mapping.byOption`;
      const bad = namesOptions(manifest, byOption.param, Object.keys(byOption.options));
      if (bad === 'param') report(MODULE_ERRORS.SHAPE, `${path}.param`, 'byOption.param names an enum parameter of this module');
      else if (bad === 'values') report(MODULE_ERRORS.SHAPE, `${path}.options`, `byOption.options are options of ${byOption.param}`);
    });
  });
}

/**
 * Parameters sharing a slot sit side by side in one group, and each one's `when` names enums of this
 * module and some of their options. A `when` without a slot hides its control and frees its place.
 */
function validateSlots(manifest: ModuleManifest, report: Report): void {
  const seen = new Map<string, string>();
  manifest.groups.forEach((group, g) => {
    groupEnums(group).forEach((groupEnum, e) => {
      const { when } = groupEnum as Loose;
      if (when === undefined) return;
      const path = `groups[${g}].${group.enums ? `enums[${e}]` : 'enum'}.when`;
      forEachRule(when, path, report, (key, values, at) => {
        if (key === groupEnum.param || namesOptions(manifest, key, values)) report(MODULE_ERRORS.SHAPE, at, `when.${key} lists options of another enum parameter`);
      });
    });
    let last: string | undefined;
    group.params.forEach((param, k) => {
      const path = `groups[${g}].params[${k}]`;
      const { slot, when } = param as Loose;
      if (slot !== undefined) {
        if (!isString(slot) || param.type === 'enum') report(MODULE_ERRORS.SHAPE, `${path}.slot`, 'slot names a place for number parameters');
        else if (seen.has(slot) && (seen.get(slot) !== group.id || last !== slot)) {
          report(MODULE_ERRORS.SHAPE, `${path}.slot`, `the parameters of slot ${slot} sit side by side in one group`);
        }
        if (isString(slot)) seen.set(slot, group.id);
      }
      last = slot;
      if (when === undefined) return;
      forEachRule(when, `${path}.when`, report, (key, values, at) => {
        if (namesOptions(manifest, key, values)) report(MODULE_ERRORS.SHAPE, at, `when.${key} lists options of an enum parameter`);
      });
    });
  });
}

/** A `when`'s conditions, one rule or a non-empty list of them, each key with its path; a bad shape reported. */
function forEachRule(when: unknown, path: string, report: Report, check: (key: string, values: unknown, at: string) => void): void {
  const rules = Array.isArray(when) ? when : [when];
  if (rules.length === 0) report(MODULE_ERRORS.SHAPE, path, 'when lists at least one condition');
  rules.forEach((rule: unknown, i) => {
    const at = Array.isArray(when) ? `${path}[${i}]` : path;
    if (!rule || typeof rule !== 'object' || Array.isArray(rule) || Object.keys(rule).length === 0) {
      report(MODULE_ERRORS.SHAPE, at, 'when maps enum keys to some of their options');
      return;
    }
    for (const [key, values] of Object.entries(rule)) check(key, values, `${at}.${key}`);
  });
}

export function validateGroup(input: unknown, path: string, seen: { keys: Set<string>; groupIds: Set<string> }, report: Report): void {
  if (!input || typeof input !== 'object') {
    report(MODULE_ERRORS.SHAPE, path, 'a group is an object');
    return;
  }
  const group = input as Loose;
  if (!isString(group.id)) report(MODULE_ERRORS.SHAPE, `${path}.id`, 'group id is required');
  else if (seen.groupIds.has(group.id)) report(MODULE_ERRORS.SHAPE, `${path}.id`, `group id ${group.id} is used twice`);
  else seen.groupIds.add(group.id);
  // A group that is only its hero knob (a one-knob module's), or only big pads (each says what it is),
  // may go untitled.
  const pads = Array.isArray(group.enums) && group.enums.length > 0 && group.enums.every((e: Loose | null) => e?.big === true)
    && Array.isArray(group.params) && group.params.length === group.enums.length;
  // A table needs no title either: its column captions and row labels say what it is.
  const untitled = group.caption === '' && ((group.hero !== undefined && Array.isArray(group.params) && group.params.length === 1) || pads || group.table !== undefined);
  if (!isString(group.caption) && !untitled) report(MODULE_ERRORS.SHAPE, `${path}.caption`, 'group caption is required');

  // A surface group may hold none: its surface edits the parameters of the module's other groups (a Latent Generator's pad).
  if (!Array.isArray(group.params) || (group.params.length === 0 && !group.surface)) {
    report(MODULE_ERRORS.SHAPE, `${path}.params`, 'a group holds at least one parameter (a surface group may hold none)');
    return;
  }
  group.params.forEach((param: unknown, index: number) => validateParam(param, `${path}.params[${index}]`, seen.keys, report));

  const enumParams: Loose[] = group.params.filter((param: Loose | null) => param?.type === 'enum');
  const hasEnum = group.enum !== undefined && group.enum !== null;
  if (hasEnum && group.enums !== undefined) {
    report(MODULE_ERRORS.ENUM, `${path}.enums`, 'a group has enum or enums, not both');
  }
  if (group.enums !== undefined && (!Array.isArray(group.enums) || group.enums.length === 0)) {
    report(MODULE_ERRORS.ENUM, `${path}.enums`, 'enums is a non-empty list');
  }
  const enums: readonly Loose[] = groupEnums(group as ModuleGroup);
  enums.forEach((e, index) => {
    validateGroupEnum(group, e, hasEnum ? `${path}.enum` : `${path}.enums[${index}]`, report);
  });
  // An enum parameter's options are those of the group enum that names it, once.
  for (const param of enumParams) {
    const named = enums.filter((e) => e?.param === param.key).length;
    if (named !== 1) {
      report(MODULE_ERRORS.ENUM, `${path}.params`, `enum parameter ${param.key} needs exactly one of its group's enums`);
    }
  }
  if (group.titleWhenRoom !== undefined && group.strip?.tabs) report(MODULE_ERRORS.SHAPE, `${path}.titleWhenRoom`, 'titleWhenRoom is for a group that has no tabs');
  for (const flag of ['stack', 'inline', 'titleWhenRoom', 'modesBeside'] as const) {
    if (group[flag] !== undefined && typeof group[flag] !== 'boolean') report(MODULE_ERRORS.SHAPE, `${path}.${flag}`, `${flag} is a boolean`);
  }
  if (group.modesBeside && (group.strip !== undefined || group.inline || group.center !== undefined || group.envelope !== undefined || groupEnums(group as ModuleGroup).length === 0)) {
    report(MODULE_ERRORS.SHAPE, `${path}.modesBeside`, 'modesBeside is for a group with enums, and no strip, envelope or centre, not inline');
  }
  // In `columns` every control is drawn at its kind's size: the 88 px primary belongs to a row.
  if (group.columns !== undefined && group.hero !== undefined) report(MODULE_ERRORS.SHAPE, `${path}.columns`, 'a group in columns has no hero');
  if (group.modeGrid !== undefined && !(Number.isInteger(group.modeGrid) && group.modeGrid >= 1 && group.strip === undefined && !group.inline)) {
    report(MODULE_ERRORS.SHAPE, `${path}.modeGrid`, 'modeGrid is a whole number of columns, 1 or more, on a group whose enums are neither inline nor a strip');
  }
  if (group.columns !== undefined) {
    const keys = new Set(group.params.map((param: Loose | null) => param?.key));
    const all = Array.isArray(group.columns) ? group.columns.flat() : [];
    const ok = group.stack === undefined && Array.isArray(group.columns) && group.columns.length > 0
      && group.columns.every((column: unknown) => Array.isArray(column) && column.length > 0)
      && all.every((key: unknown) => typeof key === 'string' && keys.has(key)) && new Set(all).size === all.length;
    if (!ok) report(MODULE_ERRORS.SHAPE, `${path}.columns`, 'columns are lists of this group\'s keys, each once, on a group that is no stack');
  }
  if (group.rows !== undefined && !(Number.isInteger(group.rows) && group.rows >= 1 && !group.stack && group.strip === undefined)) {
    report(MODULE_ERRORS.SHAPE, `${path}.rows`, 'rows is a whole number of 1 or more, on a group that is no stack or strip');
  }
  if (group.cols !== undefined && !(Number.isInteger(group.cols) && group.cols >= 1 && group.rows === undefined && !group.stack && group.strip === undefined)) {
    report(MODULE_ERRORS.SHAPE, `${path}.cols`, 'cols is a whole number of 1 or more, on a group with no rows that is no stack or strip');
  }
  if (group.hero !== undefined) {
    if (!isHero(group.params.find((param: Loose | null) => param?.key === group.hero))) {
      report(MODULE_ERRORS.SHAPE, `${path}.hero`, 'hero names a number parameter of this group');
    }
  }
  if (group.strip !== undefined) validateStrip(group, `${path}.strip`, report);
  if (group.width !== undefined && !(typeof group.width === 'number' && group.width > 0)) {
    report(MODULE_ERRORS.SHAPE, `${path}.width`, 'width is a positive number of px');
  }
  if (group.center !== undefined && !(group.strip?.tabs && typeof group.center?.row === 'number' && group.center.row >= 0)) {
    report(MODULE_ERRORS.SHAPE, `${path}.center`, 'center is { row } (px), on a tabs group');
  }
  if (group.envelope !== undefined) {
    const ok = envelopeOk(group, group.envelope) && group.strip === undefined && group.hero === undefined;
    if (!ok) report(MODULE_ERRORS.SHAPE, `${path}.envelope`, 'an envelope names four different live number parameters of this group and three curves (or an AD two and two: live %, −100 … 100, default 0), no strip or hero');
  }
  if (group.table !== undefined) validateTable(group, group.table, `${path}.table`, report);
  if (group.onScreen !== undefined) {
    // Its other values are display choices the screen's taps set (a picture's view, a keyboard's octave): `ui`, never the sound's.
    const ok = group.onScreen === true && group.surface === undefined && group.strip === undefined
      && group.hero === undefined && group.params.length > 0
      && group.params.every((param: Loose | null) => param?.pattern === true || param?.ui === true);
    if (!ok) report(MODULE_ERRORS.SHAPE, `${path}.onScreen`, 'a group edited on the screen holds pattern parameters and display choices (`ui` values) only, no strip, hero or surface');
  }
  if (group.surface !== undefined) {
    const loose = !SURFACE_EDITORS.includes(group.surface) || hasEnum || group.enums !== undefined || group.strip !== undefined || group.hero !== undefined;
    // Empty: the surface edits the other groups' parameters (see above).
    const empty = group.params.length === 0;
    if (loose || (!empty && !group.params.some((param: Loose | null) => param?.pattern === true)) || group.params.some((param: Loose | null) => param?.type === 'enum')) {
      report(MODULE_ERRORS.SHAPE, `${path}.surface`, 'a surface group names its editor, with pattern parameters (and numbers) or none, no enums, strip or hero');
    }
  }
}

/** Px sizes: a positive number, or left out. */
const sizeOk = (value: unknown) => value === undefined || (typeof value === 'number' && value > 0);

/**
 * An envelope names four different live number parameters of the group (its stages) and three
 * curves (live %, −100 … 100, default 0), or an AD's two and two, with a known place and cells.
 */
function envelopeOk(group: Loose, envelope: Loose | null | undefined): boolean {
  const stages: unknown = envelope?.stages;
  const curves: unknown = envelope?.curves;
  const live = (key: unknown) => group.params.find((param: Loose | null) => param?.key === key && (param?.type === 'float' || param?.type === 'int') && param?.reactivity === 'live');
  const bend = (key: unknown) => {
    const param = live(key);
    return !!param && param.min === -100 && param.max === 100 && param.default === 0 && param.unit === '%';
  };
  const n = Array.isArray(stages) ? stages.length : 0;
  return (n === 4 || n === 2) && new Set(stages as unknown[]).size === n && (stages as unknown[]).every(live)
    && Array.isArray(curves) && curves.length === (n === 4 ? 3 : 2) && new Set([...(stages as unknown[]), ...curves]).size === n + curves.length && curves.every(bend)
    && [undefined, 'above', 'side'].includes(envelope?.place) && [undefined, 'inline', 'stacked', 'knobs'].includes(envelope?.cells)
    && sizeOk(envelope?.width) && sizeOk(envelope?.height);
}

/**
 * A table's columns and rows: every row a cell per column, each cell a parameter of this group (or
 * null), each named once in the table; an enum cell's group enum is a menu or plain (a glyph that
 * steps), never a toggle pair; a row's switch is an `enable` enum of the group.
 */
function validateTable(group: Loose, table: Loose | null | undefined, path: string, report: Report): void {
  if (!table || typeof table !== 'object' || !Array.isArray(table.columns) || table.columns.length === 0 || !Array.isArray(table.rows) || table.rows.length === 0) {
    report(MODULE_ERRORS.SHAPE, path, 'a table has columns and rows');
    return;
  }
  // Under tabs the table is the group's, drawn on every tab under its choices, or a page's own.
  if ((group.strip !== undefined && !group.strip.tabs) || group.hero !== undefined) report(MODULE_ERRORS.SHAPE, path, 'a table group has no column strip or hero');
  if (table.inUse !== undefined && table.inUse !== true) report(MODULE_ERRORS.SHAPE, `${path}.inUse`, 'inUse is true');
  const px = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  const pxOrRange = (x: unknown) => px(x) || (Array.isArray(x) && x.length === 2 && px(x[0]) && px(x[1]) && x[0] <= x[1]);
  if (table.rowGap !== undefined && !pxOrRange(table.rowGap)) report(MODULE_ERRORS.SHAPE, `${path}.rowGap`, 'rowGap is px, or a range [min, max]');
  if (table.rowHeight !== undefined && !(px(table.rowHeight) && table.rowHeight > 4)) report(MODULE_ERRORS.SHAPE, `${path}.rowHeight`, 'rowHeight is px, above 4');
  if (table.cellGap !== undefined && !px(table.cellGap)) report(MODULE_ERRORS.SHAPE, `${path}.cellGap`, 'cellGap is px');
  if (table.labelWidth !== undefined && !(px(table.labelWidth) && table.labelWidth > 0)) report(MODULE_ERRORS.SHAPE, `${path}.labelWidth`, 'labelWidth is px');
  if (table.scroll !== undefined && typeof table.scroll !== 'boolean') report(MODULE_ERRORS.SHAPE, `${path}.scroll`, 'scroll is a boolean');
  const captions = new Set<string>();
  table.columns.forEach((column: Loose | null, index: number) => {
    if (!column || !isString(column.caption) || !sizeOk(column.width) || (column.fill !== undefined && typeof column.fill !== 'boolean') || (column.icon !== undefined && !isString(column.icon))) {
      report(MODULE_ERRORS.SHAPE, `${path}.columns[${index}]`, 'a column is { caption, width?, fill?, icon? }');
    } else if (captions.has(column.caption)) report(MODULE_ERRORS.SHAPE, `${path}.columns[${index}].caption`, `column caption ${column.caption} is used twice`);
    else captions.add(column.caption);
  });
  // What the group draws elsewhere (its envelope, its hero) can't be a cell too: one editor per parameter.
  const elsewhere = new Set<string>([...(group.envelope?.stages ?? []), ...(group.envelope?.curves ?? []), ...(group.hero ? [group.hero] : [])]);
  const byKey = new Map<string, Loose>(group.params.filter(Boolean).map((param: Loose) => [param.key, param]));
  const enums: readonly Loose[] = groupEnums(group as ModuleGroup);
  const placed = new Map<string, number>();
  const labels = new Set<string>();
  table.rows.forEach((row: Loose | null, index: number) => {
    const at = `${path}.rows[${index}]`;
    if (!row || !isString(row.label) || !Array.isArray(row.cells) || row.cells.length !== table.columns.length) {
      report(MODULE_ERRORS.SHAPE, at, 'a row is { label, enable?, cells }, a cell per column');
      return;
    }
    if (labels.has(row.label)) report(MODULE_ERRORS.SHAPE, `${at}.label`, `row label ${row.label} is used twice`);
    labels.add(row.label);
    if (row.of !== undefined && !isString(row.of)) report(MODULE_ERRORS.SHAPE, `${at}.of`, 'of names a number parameter of the module');
    if (row.always !== undefined && (row.always !== true || !table.inUse)) report(MODULE_ERRORS.SHAPE, `${at}.always`, 'always is true, in a table of inUse rows');
    // A row nothing can bring in would never show.
    if (table.inUse && !row.always && row.of === undefined && !row.cells.some((cell: unknown) => cellKeys(cell).some((key) => Number(byKey.get(key)?.default) !== 0))) {
      report(MODULE_ERRORS.SHAPE, at, 'a row of an inUse table is always shown, has a control of its own (of), or a cell that rests off 0');
    }
    if (row.enable !== undefined) {
      if (!enums.find((e) => e?.param === row.enable)?.enable) report(MODULE_ERRORS.ENUM, `${at}.enable`, 'enable names an enum of this group marked enable');
      placed.set(row.enable, (placed.get(row.enable) ?? 0) + 1);
    }
    row.cells.flatMap((cell: unknown, k: number) => (cell === null ? [] : (cellKeys(cell).length ? cellKeys(cell) : [cell]).map((key) => [key, k] as const))).forEach(([key, k]: readonly [unknown, number]) => {
      const param = typeof key === 'string' ? byKey.get(key) : undefined;
      if (!param) report(MODULE_ERRORS.SHAPE, `${at}.cells[${k}]`, 'a cell names a parameter of this group, or null');
      // A cell is always there: no rule hides it, no place is shared.
      else if (param.when !== undefined || param.slot !== undefined) report(MODULE_ERRORS.SHAPE, `${at}.cells[${k}]`, `${key} has a when or a slot: a table cell is always shown`);
      else if (elsewhere.has(param.key)) report(MODULE_ERRORS.SHAPE, `${at}.cells[${k}]`, `${key} is drawn by the group's envelope or hero already`);
      else if (param.type === 'enum' && enums.find((e) => e?.param === key)?.toggle) report(MODULE_ERRORS.ENUM, `${at}.cells[${k}]`, `${key} is a toggle: a cell draws a menu or a glyph that steps`);
      if (typeof key === 'string') placed.set(key, (placed.get(key) ?? 0) + 1);
    });
  });
  for (const [key, count] of placed) {
    if (count !== 1) report(MODULE_ERRORS.SHAPE, path, `${key} sits in the table once`);
  }
}

/** A strip's pages name this group's parameters, each exactly once: its menu, its toggle and its knobs. */
function validateStrip(group: Loose, path: string, report: Report): void {
  const { strip } = group;
  // A tabs strip may have one tab: the group's title drawn as a tab, so every group's title line is one height.
  if (!strip || typeof strip !== 'object' || !Array.isArray(strip.pages) || strip.pages.length < (strip.tabs ? 1 : 2)) {
    report(MODULE_ERRORS.SHAPE, path, 'a strip has at least two pages (tabs: one)');
    return;
  }
  if (strip.toggle !== undefined && strip.toggle !== 'hexagon' && strip.toggle !== 'square') {
    report(MODULE_ERRORS.SHAPE, `${path}.toggle`, "strip.toggle is 'hexagon' or 'square'");
  }
  if (strip.tabs !== undefined && typeof strip.tabs !== 'boolean') report(MODULE_ERRORS.SHAPE, `${path}.tabs`, 'strip.tabs is a boolean');
  if (strip.steady !== undefined && (strip.steady !== true || !strip.tabs)) report(MODULE_ERRORS.SHAPE, `${path}.steady`, 'strip.steady is true, on tabs');
  if (strip.labels !== undefined && (strip.labels !== 'selected' || !strip.tabs)) report(MODULE_ERRORS.SHAPE, `${path}.labels`, "strip.labels is 'selected', on tabs");
  if (strip.select !== undefined && (strip.select !== 'screen' || strip.tabs)) report(MODULE_ERRORS.SHAPE, `${path}.select`, "strip.select is 'screen', not on tabs");
  // An `above` menu is a tabs page's: in a column strip there is no line for it.
  for (const e of groupEnums(group as ModuleGroup) as readonly Loose[]) {
    if (e?.above && !strip.tabs) report(MODULE_ERRORS.ENUM, path, `${e.param} is above, which only a tabs strip draws`);
    if (e?.row && !strip.tabs) report(MODULE_ERRORS.ENUM, path, `${e.param} is in the row, which a column strip doesn't draw`);
  }
  if (group.hero !== undefined) report(MODULE_ERRORS.SHAPE, path, 'a strip group has no hero');
  const byKey = new Map<string, Loose>(group.params.filter(Boolean).map((param: Loose) => [param.key, param]));
  const enums: readonly Loose[] = groupEnums(group as ModuleGroup);
  // The group's table (under tabs) places its cells and switches: no page names them again.
  const tableKeys = (table: Loose | null | undefined): string[] => (Array.isArray(table?.rows)
    ? table.rows.flatMap((row: Loose | null) => [...(row?.enable ? [row.enable] : []), ...(Array.isArray(row?.cells) ? row.cells.flatMap(cellKeys) : [])])
      .filter((key: unknown): key is string => typeof key === 'string')
    : []);
  const placed = new Map<string, number>(tableKeys(group.table).map((key) => [key, 1] as [string, number]));
  const titles = new Set<string>();
  strip.pages.forEach((page: Loose | null, index: number) => {
    const at = `${path}.pages[${index}]`;
    if (!page || typeof page !== 'object' || !isString(page.title) || !Array.isArray(page.params)) {
      report(MODULE_ERRORS.SHAPE, at, 'a page is { title, menu?, enable?, params }');
      return;
    }
    if (titles.has(page.title)) report(MODULE_ERRORS.SHAPE, `${at}.title`, `page title ${page.title} is used twice`);
    if (page.icon !== undefined && !isString(page.icon)) report(MODULE_ERRORS.SHAPE, `${at}.icon`, 'a page icon is an icon name');
    if (page.cols !== undefined && !(Number.isInteger(page.cols) && page.cols >= 1)) report(MODULE_ERRORS.SHAPE, `${at}.cols`, 'page cols is a whole number of 1 or more');
    if (page.compact !== undefined) {
      // A manifest is checked as it comes: anything may stand where the object should.
      const compact: { under?: unknown; cols?: unknown; beside?: unknown } | null = typeof page.compact === 'object' ? page.compact : null;
      const whole = typeof compact?.cols === 'number' && Number.isInteger(compact.cols) && compact.cols >= 1;
      const height = typeof compact?.under === 'number' && Number.isFinite(compact.under) && compact.under > 0;
      if (!whole || !height || (compact?.beside !== undefined && typeof compact.beside !== 'boolean')) {
        report(MODULE_ERRORS.SHAPE, `${at}.compact`, 'page compact is { under: a drawer height in px, cols: a whole number of 1 or more, beside?: true or false }');
      }
    }
    titles.add(page.title);
    if (page.table !== undefined) {
      if (!strip.tabs) report(MODULE_ERRORS.SHAPE, `${at}.table`, 'a page table is a tabs page\'s');
      else {
        validateTable(group, page.table, `${at}.table`, report);
        for (const key of tableKeys(page.table)) placed.set(key, (placed.get(key) ?? 0) + 1);
      }
    }
    if (page.envelope !== undefined) {
      if (!strip.tabs || !envelopeOk(group, page.envelope)) {
        report(MODULE_ERRORS.SHAPE, `${at}.envelope`, "a page's envelope is a tabs page's, four live stages of this group and three curves (or an AD two and two)");
      } else {
        for (const key of [...page.envelope.stages, ...page.envelope.curves]) placed.set(key, (placed.get(key) ?? 0) + 1);
      }
    }
    for (const role of ['menu', 'enable'] as const) {
      if (page[role] === undefined) continue;
      const e = enums.find((item) => item?.param === page[role]);
      // A tabs page's line above takes buttons too.
      if (!e || !(e[role] || (role === 'menu' && e.above))) report(MODULE_ERRORS.ENUM, `${at}.${role}`, `${role} names an enum of this group marked ${role}`);
      placed.set(page[role], (placed.get(page[role]) ?? 0) + 1);
    }
    if (page.menus !== undefined && !Array.isArray(page.menus)) report(MODULE_ERRORS.SHAPE, `${at}.menus`, 'menus is a list of enum keys');
    // A `bank:` control of a connection this group declares: the shared LFO's, never a slot parameter.
    const ownBank = (key: unknown, fields: readonly string[]) => {
      const bank = parseBankKey(key);
      return !!bank && fields.includes(bank.field) && byKey.get(bankInputKey(bank.prefix))?.type === 'enum';
    };
    (Array.isArray(page.menus) ? page.menus : []).forEach((key: unknown, k: number) => {
      if (parseBankKey(key)) {
        if (!strip.tabs || !ownBank(key, ['rateIn'])) report(MODULE_ERRORS.ENUM, `${at}.menus[${k}]`, 'a bank menu is a tabs page\'s bank:<prefix>.rateIn, of a connection of this group');
        return;
      }
      const e = enums.find((item) => item?.param === key);
      // A tabs page's menus may sit on the line above or in the controls row too, and its plain buttons in the tab row.
      if (!(e?.menu || (strip.tabs && e && !e.enable && !e.toggle))) report(MODULE_ERRORS.ENUM, `${at}.menus[${k}]`, 'menus name enums of this group marked menu (on tabs any but a toggle)');
      if (typeof key === 'string') placed.set(key, (placed.get(key) ?? 0) + 1);
    });
    if (page.id !== undefined && !(isString(page.id) && KEY_PATTERN.test(page.id))) report(MODULE_ERRORS.SHAPE, `${at}.id`, 'a page id is a plain identifier');
    page.params.forEach((key: unknown, k: number) => {
      if (parseBankKey(key)) {
        if (!ownBank(key, ['rate', 'shape', 'depth'])) report(MODULE_ERRORS.SHAPE, `${at}.params[${k}]`, 'a bank control is bank:<prefix>.rate, .shape or .depth, of a connection of this group');
        return;
      }
      const param = typeof key === 'string' ? byKey.get(key) : undefined;
      if (!param || param.type === 'enum') report(MODULE_ERRORS.SHAPE, `${at}.params[${k}]`, 'params name number parameters of this group');
      if (typeof key === 'string') placed.set(key, (placed.get(key) ?? 0) + 1);
    });
    if (page.hero !== undefined && !(page.params.includes(page.hero) && isHero(byKey.get(page.hero)))) {
      report(MODULE_ERRORS.SHAPE, `${at}.hero`, 'a page\'s hero is one of its number parameters');
    }
  });
  for (const [key, param] of byKey) {
    // A text value is never a page's control (a Rate's clock reads through Rate).
    if (param.type === 'text') continue;
    if (placed.get(key) !== 1) report(MODULE_ERRORS.SHAPE, path, `${key} sits in exactly one page`);
  }
}

function validateGroupEnum(group: Loose, groupEnum: Loose | null | undefined, path: string, report: Report): void {
  const { param: key, options } = groupEnum ?? {};
  const target = group.params.find((param: Loose | null) => param?.key === key);
  if (!target || target.type !== 'enum') {
    report(MODULE_ERRORS.ENUM, `${path}.param`, `enum.param must name an 'enum' parameter of this group`);
  }
  if (!Array.isArray(options) || options.length < 2) {
    report(MODULE_ERRORS.ENUM, `${path}.options`, 'an enum offers at least two options');
    return;
  }
  const values = new Set<string>();
  options.forEach((option: Loose | null, index: number) => {
    const optionPath = `${path}.options[${index}]`;
    if (!isString(option?.value) || values.has(option.value)) {
      report(MODULE_ERRORS.ENUM, `${optionPath}.value`, 'option values are unique, non-empty strings');
    } else {
      values.add(option.value);
    }
    if (!isString(option?.icon) && !isString(option?.text)) {
      report(MODULE_ERRORS.ENUM, `${optionPath}.icon`, 'an option shows an icon, a text, or both');
    }
    if (!isString(option?.caption)) report(MODULE_ERRORS.ENUM, `${optionPath}.caption`, 'option caption is required');
  });
  if (target?.type === 'enum' && !values.has(target.default)) {
    report(MODULE_ERRORS.PARAM_DEFAULT, `${path}.param`, `${key}'s default must be one of its options`);
  }
  // A program constant: a structural enum whose every option names a whole number of 1 or more.
  const program: Loose = target?.program;
  if (program !== undefined && (target.reactivity !== 'structural' || !program || typeof program !== 'object'
    || !(isString(program.constant) && /^[A-Z][A-Z0-9_]*$/.test(program.constant))
    || [...values].some((value) => !(Number.isInteger(program.values?.[value]) && program.values[value] >= 1)))) {
    report(MODULE_ERRORS.ENUM, `${path}.param`, `${key}'s program is a structural enum's { constant, values }: a whole number of 1 or more per option`);
  }
  if (groupEnum?.toggle !== undefined && (typeof groupEnum.toggle !== 'boolean' || (groupEnum.toggle && options.length !== 2))) {
    report(MODULE_ERRORS.ENUM, `${path}.toggle`, 'a toggle flips between exactly two options');
  }
  if (groupEnum?.menu !== undefined && (typeof groupEnum.menu !== 'boolean' || (groupEnum.menu && groupEnum.toggle))) {
    report(MODULE_ERRORS.ENUM, `${path}.menu`, 'menu is a boolean, and a menu is not a toggle');
  }
  if (groupEnum?.above !== undefined && (typeof groupEnum.above !== 'boolean' || (groupEnum.above && groupEnum.toggle))) {
    report(MODULE_ERRORS.ENUM, `${path}.above`, 'above is a boolean, on a menu or buttons');
  }
  if (groupEnum?.row !== undefined && (groupEnum.row !== true || !groupEnum.menu || groupEnum.above)) {
    report(MODULE_ERRORS.ENUM, `${path}.row`, 'row is true, on a menu that is not above');
  }
  if (groupEnum?.big !== undefined && (groupEnum.big !== true || !groupEnum.toggle)) {
    report(MODULE_ERRORS.ENUM, `${path}.big`, 'big is true, on a two-option toggle');
  }
  if (groupEnum?.enable !== undefined && (typeof groupEnum.enable !== 'boolean'
    || (groupEnum.enable && !(groupEnum.toggle && values.has('off') && values.has('on'))))) {
    report(MODULE_ERRORS.ENUM, `${path}.enable`, "an enable is a toggle between 'off' and 'on'");
  }
  if (groupEnum?.cols !== undefined && !(Number.isInteger(groupEnum.cols) && groupEnum.cols >= 1 && !groupEnum.menu && !groupEnum.toggle)) {
    report(MODULE_ERRORS.ENUM, `${path}.cols`, 'cols is a whole number of button columns, not on a menu or a toggle');
  }
  if (groupEnum?.maxRows !== undefined && !(Number.isInteger(groupEnum.maxRows) && groupEnum.maxRows >= 1 && groupEnum.menu)) {
    report(MODULE_ERRORS.ENUM, `${path}.maxRows`, "maxRows is a whole number of a menu's rows");
  }
}

const KNOB_ORIGINS = Object.freeze(['start', 'center'] as const);

function validateKnob(knob: unknown, path: string, report: Report): void {
  if (typeof knob !== 'object' || knob === null) {
    report(MODULE_ERRORS.SHAPE, path, 'knob is { origin?, originValue?, sweep?, detent?, marks? }');
    return;
  }
  const { origin, originValue, sweep, detent, marks } = knob as Loose;
  if (marks !== undefined && !(Array.isArray(marks) && marks.every((mark) => Number.isFinite(mark)))) {
    report(MODULE_ERRORS.SHAPE, `${path}.marks`, 'knob.marks is a list of numbers');
  }
  if (origin !== undefined && !isOneOf(KNOB_ORIGINS, origin)) {
    report(MODULE_ERRORS.SHAPE, `${path}.origin`, "knob.origin is 'start' or 'center'");
  }
  if (originValue !== undefined && !(Number.isFinite(originValue) && origin === 'center')) {
    report(MODULE_ERRORS.SHAPE, `${path}.originValue`, "knob.originValue is a number, with origin 'center'");
  }
  if (sweep !== undefined && !(typeof sweep === 'number' && sweep > 0 && sweep <= 360)) {
    report(MODULE_ERRORS.SHAPE, `${path}.sweep`, 'knob.sweep is degrees in (0, 360]');
  }
  if (detent !== undefined && !(typeof detent === 'number' && detent >= 0 && detent < 0.5)) {
    report(MODULE_ERRORS.SHAPE, `${path}.detent`, 'knob.detent is a fraction of the travel, 0 to 0.5');
  }
}

function validateParam(input: unknown, path: string, keys: Set<string>, report: Report): void {
  if (!input || typeof input !== 'object') {
    report(MODULE_ERRORS.SHAPE, path, 'a parameter is an object');
    return;
  }
  const param = input as Loose;
  if (!isString(param.key) || !KEY_PATTERN.test(param.key)) {
    report(MODULE_ERRORS.PARAM_KEY, `${path}.key`, 'key is a plain identifier (it is also the .dsp control label)');
  } else if (param.key === MODULE_BYPASS) {
    report(MODULE_ERRORS.PARAM_KEY, `${path}.key`, `${MODULE_BYPASS} names a module's own bypass, never a parameter`);
  } else if (keys.has(param.key)) {
    report(MODULE_ERRORS.PARAM_DUPLICATE, `${path}.key`, `key ${param.key} is used twice`);
  } else {
    keys.add(param.key);
  }
  if (!isString(param.caption)) report(MODULE_ERRORS.SHAPE, `${path}.caption`, 'caption is required');
  if (!isOptionalString(param.unit)) report(MODULE_ERRORS.SHAPE, `${path}.unit`, 'unit is a string or null');
  if (!isOptionalString(param.display)) report(MODULE_ERRORS.SHAPE, `${path}.display`, 'display is a formatter id or null');
  if (param.description !== undefined && typeof param.description !== 'string') {
    report(MODULE_ERRORS.SHAPE, `${path}.description`, 'description is a string');
  }
  if (!isOneOf(REACTIVITIES, param.reactivity)) {
    report(MODULE_ERRORS.PARAM_REACTIVITY, `${path}.reactivity`, "reactivity is 'live' or 'structural'");
  }
  if (param.pattern !== undefined && (param.pattern !== true || param.reactivity !== 'live' || param.mapping !== undefined)) {
    report(MODULE_ERRORS.PARAM_REACTIVITY, `${path}.pattern`, 'pattern is true on a live parameter, and a pattern parameter suggests no mapping');
  }
  if (param.mappable !== undefined && (param.mappable !== false || param.reactivity !== 'live' || param.mapping !== undefined)) {
    report(MODULE_ERRORS.PARAM_REACTIVITY, `${path}.mappable`, 'mappable is false on a live parameter, which then suggests no mapping');
  }
  if (param.host !== undefined && (param.host !== true || param.reactivity !== 'live' || param.pattern !== undefined || param.ui !== undefined || param.monitor !== undefined)) {
    report(MODULE_ERRORS.PARAM_REACTIVITY, `${path}.host`, 'host is true on a live parameter, never a pattern, ui or monitor one');
  }
  if (param.monitor !== undefined && (param.monitor !== true || param.reactivity !== 'live' || param.mapping !== undefined || param.pattern !== undefined || param.ui !== undefined || param.follows !== undefined)) {
    report(MODULE_ERRORS.PARAM_REACTIVITY, `${path}.monitor`, 'monitor is true on a live parameter, never a pattern, ui or following one, which then suggests no mapping');
  }
  if (!isOneOf(PARAM_TYPES, param.type)) {
    report(MODULE_ERRORS.PARAM_TYPE, `${path}.type`, `type is one of ${PARAM_TYPES.join(' | ')}`);
    return;
  }
  if (param.control !== undefined) {
    if (param.type === 'enum') report(MODULE_ERRORS.PARAM_TYPE, `${path}.control`, 'an enum is drawn as its group\'s buttons');
    else if (!isOneOf(CONTROL_KINDS, param.control)) {
      report(MODULE_ERRORS.SHAPE, `${path}.control`, `control is one of ${CONTROL_KINDS.join(' | ')}`);
    } else if (param.control === 'keys' && !(param.type === 'int' && param.min === 0 && param.max === 4095)) {
      report(MODULE_ERRORS.PARAM_TYPE, `${path}.control`, 'a keys control is an int 12-bit mask, 0 … 4095');
    }
  }
  if (param.knob !== undefined) {
    if (param.type === 'enum') report(MODULE_ERRORS.PARAM_TYPE, `${path}.knob`, 'an enum has no knob');
    else validateKnob(param.knob, `${path}.knob`, report);
  }
  if (param.type === 'text') {
    for (const field of ['min', 'max', 'step', 'curve', 'mapping', 'control', 'knob']) {
      if (param[field] !== undefined) report(MODULE_ERRORS.PARAM_TYPE, `${path}.${field}`, `a text has no ${field}`);
    }
    if (param.reactivity !== 'live') report(MODULE_ERRORS.PARAM_REACTIVITY, `${path}.reactivity`, 'a text is live');
    // Never on an axis or a toggle, never a pattern, and sent to no unit: a text has none of these.
    for (const field of ['pattern', 'ui', 'mappable']) {
      if (param[field] !== undefined) report(MODULE_ERRORS.PARAM_TYPE, `${path}.${field}`, `a text has no ${field}`);
    }
    const okLength = Number.isInteger(param.maxLength) && param.maxLength >= 1 && param.maxLength <= TEXT_MAX_LENGTH;
    if (!okLength) report(MODULE_ERRORS.PARAM_RANGE, `${path}.maxLength`, `maxLength is a whole number 1 … ${TEXT_MAX_LENGTH}`);
    if (typeof param.default !== 'string' || (okLength && param.default.length > param.maxLength)) {
      report(MODULE_ERRORS.PARAM_DEFAULT, `${path}.default`, 'a text\'s default is a string within maxLength');
    }
    return;
  }
  if (param.type === 'enum') {
    // Range fields mean nothing on an enum; refuse them rather than ignore them.
    for (const field of ['min', 'max', 'step', 'curve', 'mapping']) {
      if (param[field] !== undefined) report(MODULE_ERRORS.PARAM_TYPE, `${path}.${field}`, `an enum has no ${field}`);
    }
    // The default is checked against the group enum's options (validateGroupEnum).
    return;
  }
  validateNumericParam(param, path, report);
  // A program constant: a structural int of 1 or more.
  const program: Loose = param.program;
  if (program !== undefined && (param.type !== 'int' || param.reactivity !== 'structural' || !(param.min >= 1) || !program
    || typeof program !== 'object' || !(isString(program.constant) && /^[A-Z][A-Z0-9_]*$/.test(program.constant))
    || (program.perVoice !== undefined && typeof program.perVoice !== 'boolean'))) {
    report(MODULE_ERRORS.PARAM_TYPE, `${path}.program`, `${param.key}'s program is a structural int's { constant, perVoice? }, min 1 or more`);
  }
}

function validateNumericParam(param: Loose, path: string, report: Report): void {
  const { min, max, step, precision } = param;
  const whole = param.type === 'int';
  const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && (!whole || Number.isInteger(value));
  const kind = whole ? 'a whole number' : 'a finite number';

  if (!isNumber(min) || !isNumber(max) || min >= max) {
    report(MODULE_ERRORS.PARAM_RANGE, path, `min and max are each ${kind}, min < max`);
  }
  if (!isNumber(param.default)) {
    report(MODULE_ERRORS.PARAM_DEFAULT, `${path}.default`, `default is ${kind}`);
  } else if (isNumber(min) && isNumber(max) && (param.default < min || param.default > max)) {
    report(MODULE_ERRORS.PARAM_DEFAULT, `${path}.default`, 'default lies between min and max');
  }
  if (step !== undefined && (!isNumber(step) || step <= 0)) {
    report(MODULE_ERRORS.PARAM_RANGE, `${path}.step`, `step is ${kind} above 0`);
  }
  if (precision !== undefined && (!Number.isInteger(precision) || precision < 0)) {
    report(MODULE_ERRORS.SHAPE, `${path}.precision`, 'precision is a whole number of decimals');
  }
  const curve = param.curve ?? DEFAULT_CURVE;
  if (!isOneOf(PARAM_CURVES, curve)) {
    report(MODULE_ERRORS.PARAM_CURVE, `${path}.curve`, `curve is one of ${PARAM_CURVES.join(' | ')}`);
  } else if (curve === 'symlog') {
    if (!isNumber(param.knee) || param.knee <= 0) report(MODULE_ERRORS.PARAM_CURVE, `${path}.knee`, 'a \'symlog\' curve needs a knee above 0');
  } else if (curve !== 'lin' && isNumber(min) && min <= 0) {
    report(MODULE_ERRORS.PARAM_CURVE, `${path}.curve`, `a '${curve}' curve needs min > 0`);
  }
  if (param.knee !== undefined && curve !== 'symlog') report(MODULE_ERRORS.PARAM_CURVE, `${path}.knee`, 'only a \'symlog\' curve has a knee');
  if (param.mapping !== undefined) validateMappingSuggestion(param.mapping, path, isNumber(min) && isNumber(max) ? [min, max] : null, report);
}

function validateMappingSuggestion(mapping: unknown, path: string, range: [number, number] | null, report: Report): void {
  const at = `${path}.mapping`;
  if (!validateMappingShape(mapping, at, range, report)) return;
  const { byOption } = mapping as Loose;
  if (byOption === undefined) return;
  if (!byOption || typeof byOption !== 'object' || !isString(byOption.param) || !byOption.options || typeof byOption.options !== 'object') {
    report(MODULE_ERRORS.SHAPE, `${at}.byOption`, 'byOption is { param, options: { [option]: { min?, equilibrium?, max?, curveLow?, curveHigh? } } }');
    return;
  }
  for (const [option, shape] of Object.entries(byOption.options as Loose)) {
    validateMappingShape(shape, `${at}.byOption.options.${option}`, range, report);
  }
}

function validateMappingShape(mapping: unknown, at: string, range: [number, number] | null, report: Report): boolean {
  if (typeof mapping !== 'object' || mapping === null) {
    report(MODULE_ERRORS.SHAPE, at, 'a mapping suggestion is { min?, equilibrium?, max?, curveLow?, curveHigh? }');
    return false;
  }
  const m = mapping as Loose;
  for (const field of ['min', 'equilibrium', 'max']) {
    const value = m[field];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) report(MODULE_ERRORS.PARAM_RANGE, `${at}.${field}`, `mapping.${field} is a finite number`);
    else if (range && (value < range[0] || value > range[1])) report(MODULE_ERRORS.PARAM_RANGE, `${at}.${field}`, `mapping.${field} lies between min and max`);
  }
  for (const field of ['curveLow', 'curveHigh']) {
    if (m[field] !== undefined && !isOneOf(CURVES, m[field])) report(MODULE_ERRORS.PARAM_CURVE, `${at}.${field}`, `mapping.${field} is one of ${CURVES.join(' | ')}`);
  }
  return true;
}

/**
 * The parameters that shape the compiled program rather than set a control in it: a notes
 * instrument's polyphony and a note module's `lanesOut` parameter (the lanes the composer writes).
 */
/** The release times (ms keys) a notes instrument's voices last after their key: the kit's, and any more. */
export const releaseKeys = (manifest: ModuleManifest): string[] => [RELEASE_KEY, ...(manifest.releases ?? [])];

export function compiledShape(manifest: ModuleManifest): Set<string> {
  const shape = new Set<string>();
  if (manifest.kind === 'instrument' && manifest.plays === 'notes') shape.add(POLYPHONY_KEY);
  if (manifest.lanesOut && typeof manifest.lanesOut === 'object' && isString(manifest.lanesOut.param)) shape.add(manifest.lanesOut.param);
  for (const { param } of listParams(manifest)) if ((param.type === 'enum' || isNumberParam(param)) && param.program) shape.add(param.key);
  return shape;
}

/** How many copies of itself each note voice runs (its `perVoice` program constants' product, 1 without). */
export function voiceCopies(manifest: ModuleManifest, constants: Readonly<Record<string, number>>): number {
  let copies = 1;
  for (const { param } of listParams(manifest)) {
    if (isNumberParam(param) && param.program?.perVoice) copies *= Math.max(1, constants[param.program.constant] ?? 1);
  }
  return copies;
}

/**
 * A notes instrument's program constants at these stored values (each `program` enum's number), and
 * at its defaults: the ones the committed .dsp declares.
 */
export function programConstants(manifest: ModuleManifest, params: ParamValues = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { param } of listParams(manifest)) {
    const stored = params[param.key];
    if (param.type === 'enum' && param.program) {
      const value = typeof stored === 'string' && stored in param.program.values ? stored : param.default;
      out[param.program.constant] = param.program.values[value];
    } else if (isNumberParam(param) && param.program) {
      // A whole number within the parameter's range, as the module plays it.
      const value = typeof stored === 'number' && Number.isFinite(stored) ? stored : param.default;
      out[param.program.constant] = Math.round(Math.min(param.max, Math.max(param.min, value)));
    }
  }
  return out;
}

/**
 * The parameters with no .dsp control: those that shape the program, a notes instrument's Mono
 * and Legato, which the note layer reads, the panel's own `ui` values and the host's `host` ones.
 */
export function uncontrolledParams(manifest: ModuleManifest): Set<string> {
  const keys = compiledShape(manifest);
  // A ui value, a host's value and a text are the panel's, the host's and the definition's: no .dsp control.
  for (const { param } of listParams(manifest)) if (param.ui || param.host || param.type === 'text') keys.add(param.key);
  if (manifest.kind === 'instrument' && manifest.plays === 'notes') [MONO_KEY, LEGATO_KEY].forEach((key) => keys.add(key));
  // A kit's pad values reach the .dsp as lane writes, never as controls of their own.
  if (manifest.render === 'faust') manifest.dsp?.lanes?.forEach((key) => keys.add(key));
  return keys;
}

function validateDspShape(dsp: Loose | null | undefined, keys: Set<string>, shape: Set<string>, report: Report): void {
  if (!dsp || typeof dsp !== 'object') {
    report(MODULE_ERRORS.DSP, 'dsp', 'dsp { file, controls } is required');
    return;
  }
  if (!isString(dsp.file) || !DSP_FILE_PATTERN.test(dsp.file)) {
    report(MODULE_ERRORS.DSP, 'dsp.file', 'dsp.file is a .dsp file name');
  }
  const controls: Loose | null = dsp.controls && typeof dsp.controls === 'object' ? dsp.controls : null;
  if (!controls) {
    report(MODULE_ERRORS.DSP, 'dsp.controls', 'dsp.controls maps every param key to its .dsp label');
    return;
  }
  for (const key of keys) {
    if (!shape.has(key) && !isString(controls[key])) report(MODULE_ERRORS.DSP, `dsp.controls.${key}`, `no .dsp control for ${key}`);
  }
  for (const [key, label] of Object.entries(controls)) {
    if (!keys.has(key)) report(MODULE_ERRORS.DSP, `dsp.controls.${key}`, `${key} is not a parameter`);
    // The compiler adds the per-slot group prefix; a manifest never carries a compiled path.
    if (typeof label === 'string' && label.includes('/')) {
      report(MODULE_ERRORS.DSP, `dsp.controls.${key}`, 'a control is its label, never a compiled path');
    }
  }
}

/**
 * The whole module: its manifest, the definition around it (§9), and its renderer against the
 * manifest (§10): the compiled `.dsp`, or a host instrument's factory. Checks any value; a definition that passes is a sound ModuleDefinition.
 */
export function validateDefinition(input: unknown): { ok: boolean; errors: ModuleIssue[] } {
  if (!input || typeof input !== 'object') {
    return { ok: false, errors: [{ code: MODULE_ERRORS.SHAPE, path: '', message: 'a definition is an object' }] };
  }
  const definition = input as Loose;
  const { manifest } = definition;
  const { errors } = validateManifest(manifest);
  const report: Report = (code, path, message) => errors.push({ code, path, message });

  for (const field of ['id', 'version', 'kind'] as const) {
    if (definition[field] !== manifest?.[field]) {
      report(MODULE_ERRORS.DEFINITION_MISMATCH, field, `definition.${field} differs from the manifest's`);
    }
  }

  const major = parseVersion(manifest?.version)?.major;
  if (major !== undefined && major > 1 && typeof definition.migrate !== 'function') {
    report(MODULE_ERRORS.MIGRATE, 'migrate', `v${major} needs a migrate() from the previous major`);
  }
  if (major === 1 && definition.migrate !== undefined) {
    report(MODULE_ERRORS.MIGRATE, 'migrate', 'a v1 has nothing to migrate from');
  }
  const { authoring } = definition;
  if (authoring !== undefined && (typeof authoring !== 'object' || authoring === null
    || (authoring.deprecated !== undefined && typeof authoring.deprecated !== 'boolean')
    || !isOptionalString(authoring.legacyLabel))) {
    report(MODULE_ERRORS.SHAPE, 'authoring', 'authoring is { deprecated?: boolean, legacyLabel?: string }');
  }

  if (definition.screen !== undefined && typeof definition.screen !== 'function') {
    report(MODULE_ERRORS.SHAPE, 'screen', 'screen is a function from parameter values to screen props');
  }
  // How a parameter reads, and the word after its caption: a function per parameter key.
  for (const field of ['formats', 'sides', 'placed'] as const) {
    const map = definition[field];
    if (map === undefined) continue;
    const ok = map !== null && typeof map === 'object'
      && Object.entries(map).every(([key, fn]) => typeof fn === 'function' && keysOf(manifest).has(key));
    if (!ok) report(MODULE_ERRORS.SHAPE, field, `${field} maps parameter keys of this module to functions`);
  }
  const { readings } = definition;
  if (readings !== undefined && !(Array.isArray(readings) && readings.length > 0 && readings.every(isString))) {
    report(MODULE_ERRORS.SHAPE, 'readings', 'readings is a list of .dsp bargraph labels');
  }
  const { width, groupReadings } = definition;
  if (width !== undefined && !(Number.isFinite(width) && width > 0)) {
    report(MODULE_ERRORS.SHAPE, 'width', 'width is a number of px');
  }
  const { spread } = definition;
  if (spread !== undefined && typeof spread !== 'boolean') report(MODULE_ERRORS.SHAPE, 'spread', 'spread is a boolean');
  if (definition.grow !== undefined && typeof definition.grow !== 'boolean') report(MODULE_ERRORS.SHAPE, 'grow', 'grow is a boolean');
  const { shortcuts } = definition;
  if (shortcuts !== undefined) {
    const groupIds = new Set(manifest.groups.map((group: Loose) => group?.id));
    const keys = keysOf(manifest);
    const fits = (key: string, value: unknown) => {
      const param = findParam(manifest, key);
      return !!param && paramFits(manifest, param, value);
    };
    const ok = shortcuts !== null && typeof shortcuts === 'object' && Object.entries(shortcuts as Record<string, Loose>).every(([groupId, shortcut]) => (
      groupIds.has(groupId) && shortcut && isString(shortcut.id) && !keys.has(shortcut.id) && isString(shortcut.caption)
      && isString(shortcut.custom?.text) && isString(shortcut.custom?.caption)
      && Array.isArray(shortcut.options) && shortcut.options.length >= 2
      && shortcut.options.every((option: Loose) => option && isString(option.value) && option.value !== 'custom' && isString(option.text) && isString(option.caption)
        && option.sets && typeof option.sets === 'object' && Object.keys(option.sets).length > 0
        && Object.entries(option.sets).every(([key, value]) => fits(key, value)))
      && new Set(shortcut.options.map((option: Loose) => option.value)).size === shortcut.options.length
    ));
    if (!ok) report(MODULE_ERRORS.SHAPE, 'shortcuts', "shortcuts maps group ids to { id, caption, options: [{ value, text, caption, sets }], custom }: sets name this module's parameters, within their ranges");
  }
  if (groupReadings !== undefined) {
    const groupIds = new Set(manifest.groups.map((group: Loose) => group?.id));
    const ok = groupReadings !== null && typeof groupReadings === 'object'
      && Object.entries(groupReadings).every(([id, fn]) => typeof fn === 'function' && groupIds.has(id));
    if (!ok) report(MODULE_ERRORS.SHAPE, 'groupReadings', 'groupReadings maps group ids of this module to functions');
    if (readings === undefined) report(MODULE_ERRORS.SHAPE, 'groupReadings', 'groupReadings read the definition\'s readings');
  }
  const freqs = definition.spectrumFrequencies;
  if (freqs !== undefined && !(Array.isArray(freqs) && freqs.length > 1
    && freqs.every((f: unknown, i: number) => typeof f === 'number' && f > 0 && (i === 0 || f > freqs[i - 1])))) {
    report(MODULE_ERRORS.SHAPE, 'spectrumFrequencies', 'spectrumFrequencies is an ascending list of frequencies in Hz');
  }
  // A MIDI effect mirrors its .dsp's key arithmetic on the main thread: screens and key names follow it.
  if (manifest?.kind === 'midi' && typeof definition.routeNote !== 'function') {
    report(MODULE_ERRORS.SHAPE, 'routeNote', "a MIDI effect has routeNote, its .dsp's key arithmetic");
  }
  // What a note is called: only an instrument that plays notes has keys to name.
  if (definition.keymap !== undefined && (typeof definition.keymap !== 'function' || manifest?.kind !== 'instrument' || manifest?.plays !== 'notes')) {
    report(MODULE_ERRORS.SHAPE, 'keymap', 'keymap is a function, on a notes instrument only');
  }
  if (definition.kitBody !== undefined && (!isKitManifest(manifest) || typeof definition.kitBody !== 'object' || !Number.isInteger(definition.kitBody.pads))) {
    report(MODULE_ERRORS.SHAPE, 'kitBody', 'kitBody is a kit\'s, with its pads, sections and readers');
  }
  // What each pad is: a kit's, and required there.
  if (isKitManifest(manifest) ? typeof definition.kit !== 'function' : definition.kit !== undefined) {
    report(MODULE_ERRORS.SHAPE, 'kit', 'kit is a function, on a kit (notesMode \'kit\') only, and required there');
  }
  if (manifest?.render === 'host') {
    const { host } = definition;
    if (!host || typeof host !== 'object' || typeof host.requirement !== 'function' || typeof host.createUnit !== 'function') {
      report(MODULE_ERRORS.RENDER, 'host', 'host is the instrument factory { requirement, createUnit }');
    }
    if (definition.dsp !== undefined) report(MODULE_ERRORS.RENDER, 'dsp', 'a host-rendered module has no compiled artifact');
    if (definition.readings !== undefined) report(MODULE_ERRORS.RENDER, 'readings', 'readings are .dsp bargraphs');
    return { ok: errors.length === 0, errors };
  }
  if (definition.host !== undefined) report(MODULE_ERRORS.RENDER, 'host', "only render 'host' has a host");
  if (manifest?.render === 'player' || manifest?.render === 'engine') {
    if (definition.dsp !== undefined) report(MODULE_ERRORS.RENDER, 'dsp', `a ${manifest.render}-rendered module has no compiled artifact`);
    if (definition.readings !== undefined) report(MODULE_ERRORS.RENDER, 'readings', 'readings are .dsp bargraphs');
    return { ok: errors.length === 0, errors };
  }

  if (!definition.dsp) {
    report(MODULE_ERRORS.DSP_BINDING, 'dsp', 'the compiled artifact is missing (npm run faust:build)');
  } else if (errors.length === 0) {
    // Only a sound manifest can be compared with its .dsp.
    for (const issue of validateDspBinding(manifest, definition.dsp)) {
      report(MODULE_ERRORS.DSP_BINDING, issue.path, issue.message);
    }
    const reported = bargraphLabels(definition.dsp.dspMeta?.ui);
    for (const label of Array.isArray(definition.readings) ? definition.readings : []) {
      if (!reported.has(label)) report(MODULE_ERRORS.DSP_BINDING, 'readings', `the .dsp reports no bargraph labelled "${label}"`);
    }
  }
  return { ok: errors.length === 0, errors };
}
