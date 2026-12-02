// A module's panel, from its definition alone (MODULE_DESIGN_STANDARD.md §1: the Studio renders
// every panel generically, nothing is hard-coded per module). Pure: values in, the props of the
// design library's ModulePanel out. Where the panel sits and what its power and menu do belong to
// the host, which adds them.

import { createElement, type ReactNode } from 'react';
import { Columns4, Pin, Play, Repeat, Signal, Snowflake, TrendingUp, type LucideIcon } from 'lucide-react';
import {
  isModuleGlyph, type ModulePanelControl, type ModulePanelEnvelope, type ModulePanelGroup, type ModulePanelModes, type ModulePanelPage, type ModulePanelProps,
  type ModulePanelRequirement, type ModulePanelWave, type ModuleRowsCell, type ModuleRowsTable,
  moduleRowsControls,
} from 'plantasia.space-design/react/module-components';
import { Icon } from 'plantasia.space-design/icons';
import {
  listParams, groupEnums, isNumberParam, type ModuleDefinition, type ModuleGroup, type ModuleGroupEnum, type ModuleGroupEnvelope, type ModuleKind, type ModuleParam,
  type ModuleShortcut, type ModuleTable, type ModuleTableColumn, type ModuleTableRow, type NumberParam, type PanelContext, type ParamValue, type ParamValues, type TrackView,
} from './schema';
import { screenControls } from './screenControls';
import { bankInputKey, bankKey, parseBankKey } from './schema';
import { connectionLfo, isLfoId, lfoInputDefaults, readInput, slotLfoName } from './sections';
import {
  DEFAULT_LFO_VALUES, MAX_HZ, MIN_HZ, RATE_IN_CATALOG, isPlanet, lfoName, lfosOf, octaveRange, rateInsOf, type LfoId,
} from '../../input/lfoBankModel';
import { LFO_RATES, LFO_SHAPES, LFO_SHAPE_NAMES, lfoRateName } from '../../sync/lfoClock';
import { cellKeys, notApplicable, whenHolds, type AssetView, type ModuleManifest, type ModuleScreenOptions, type ScreenParamsSink, type When } from './schema';
import type { InstrumentLocks, ParameterLock } from './instrumentHost';
import { noteName, pitchClassName } from '../notes/noteNames';
import { clockWords } from '../notes/clock';
import { noteValueAt } from '../notes/timing';
import { MAX_NOTE_LANES } from '../../rack/constants';

/**
 * Whether the design library in use draws a table's range cells (`kind: 'range'`, from 0.60): one it
 * lists both ends of. An older one gets each range as two number boxes, Low and High, so a module that
 * uses them still draws (and never takes the Studio down) until the library is published.
 */
const RANGE_CELLS = (() => {
  const end = { id: 'probe', label: '', value: 0, min: 0, max: 1 };
  try {
    return moduleRowsControls({ columns: [{ caption: '' }], rows: [{ label: '', cells: [{ kind: 'range', low: end, high: end } as unknown as ModuleRowsCell] }] }).length === 2;
  } catch {
    return false;
  }
})();

/** Manifest kinds → the panel's kind glyphs. A generator works on notes like a MIDI effect, and wears its glyph. */
const PANEL_KIND: Readonly<Record<ModuleKind, NonNullable<ModulePanelProps['kind']>>> = Object.freeze({
  effect: 'audio-effect', instrument: 'instrument', midi: 'midi-effect', generator: 'midi-effect',
});

/**
 * An instrument's header glyph says what it plays, with the icons the Studio's first question uses:
 * the track (Audio) or the keys (Notes), in the place and colour of the library's kind glyph.
 */
export const INSTRUMENT_ICON = Object.freeze({ track: 'track', notes: 'module-keys' } as const);
const instrumentIcon = (plays: 'track' | 'notes' | undefined): ReactNode => createElement(Icon, {
  name: INSTRUMENT_ICON[plays === 'notes' ? 'notes' : 'track'],
  className: 'flex-none',
  style: { width: 15, height: 10, color: 'color-mix(in oklab, var(--foreground) 58%, transparent)' },
  'aria-hidden': true,
});

/** What the panel reports: a knob's number, or a mode's option value. */
type PanelParamSink = (key: string, value: number | string) => void;

const stringOf = (value: ParamValue): string => (typeof value === 'string' ? value : '');

/** A shortcut's value while no option's values all hold. */
const CUSTOM = 'custom';

/** Stepped knobs draw a dot per whole unit up to this many (48 semitones of Pitch). */
const QUANTIZED_DOTS = 64;

/** The site's own (Lucide) icons a manifest may name, as `lucide-<name>`. */
const LUCIDE: Readonly<Record<string, LucideIcon>> = Object.freeze({
  'lucide-play': Play, 'lucide-trending-up': TrendingUp, 'lucide-signal': Signal, 'lucide-repeat': Repeat, 'lucide-pin': Pin, 'lucide-columns-4': Columns4,
  'lucide-snowflake': Snowflake,
});

/**
 * An option's icon: a module glyph the library draws itself, one of the site's Lucide icons, or the
 * name of an icon in the shared icon set (uploaded from the dashboard), drawn at a glyph's size.
 */
const iconOf = (name: string | undefined): ReactNode => {
  if (!name) return undefined;
  if (isModuleGlyph(name)) return name;
  const lucide = LUCIDE[name];
  if (lucide) return createElement(lucide, { className: 'flex-none', size: 16, strokeWidth: 1.5, 'aria-hidden': true });
  return createElement(Icon, { name, className: 'flex-none', style: GLYPH_SIZE });
};

/** A glyph's size, inline: this app has no Tailwind of its own for arbitrary sizes. */
const GLYPH_SIZE = Object.freeze({ width: 18, height: 12 });

/** What the panel's header says for an unlock the host can run. */
export interface UnlockWords {
  /** What is missing ("Streamed"). */
  reason: string;
  /** The action ("Load full track"). */
  action: string;
  /** While it runs ("Loading…"). */
  busy: string;
}

const LOAD_FULL_TRACK: UnlockWords = { reason: 'Streamed', action: 'Load full track', busy: 'Loading…' };

/**
 * A screen's edits without the switches a toggle holds: those belong to the toggle, so no gesture on
 * the screen (a band's double-tap) may change one behind it. The same sink when nothing is held.
 */
const unheld = (sink: PanelParamSink | undefined, switches: Readonly<Record<string, string>>): PanelParamSink | undefined =>
  sink && Object.keys(switches).length ? (key, value) => { if (!switches[key]) sink(key, value); } : sink;
/** The same for a screen's batched commit: the held switches leave the batch. */
const unheldAll = (sink: ScreenParamsSink | undefined, switches: Readonly<Record<string, string>>): ScreenParamsSink | undefined =>
  sink && Object.keys(switches).length ? (values) => sink(Object.fromEntries(Object.entries(values).filter(([key]) => !switches[key]))) : sink;

export interface ModulePanelOptions {
  onParamChange?: PanelParamSink;
  onParamCommit?: PanelParamSink;
  /** A screen's edit of several values at once (a chord's six cells): one commit, one undo step. */
  onParamsCommit?: ScreenParamsSink;
  bypassed?: boolean;
  /**
   * The axis driving each parameter, and the part of its travel, shown on its knob. A muted mapping
   * keeps its letter, struck through (and shows no range: it holds the parameter at rest).
   */
  mappings?: Record<string, { axis: string; range?: [number, number]; muted?: boolean }>;
  /** The toggle flipping each switch (an off / on parameter), by key: the switch locks and names it ("tX"). */
  switches?: Readonly<Record<string, string>>;
  /**
   * The selected page of each strip group, by group id (0 when missing). The host keeps it, so the
   * strip and the screen always show the same page.
   */
  pages?: Readonly<Record<string, number>>;
  onPageChange?: (groupId: string, index: number) => void;
  /** Plays a key on the instrument, briefly (see ModuleScreenOptions). */
  onAudition?: (key: number, velocity: number) => void;
  /** A voice is playing: the screen hides what only an idle unit can change. */
  playing?: boolean;
  /** The output spectrum while audio runs in the edit runtime (see ModuleScreenOptions). */
  spectrum?: readonly number[] | null;
  /** What the unit reports while audio runs in the edit runtime (see ModuleScreenOptions). */
  readings?: Readonly<Record<string, number>> | null;
  /** The voice's track and its grains, for a definition with `track` (see ModuleScreenOptions). */
  track?: TrackView | null;
  /**
   * The list a Rate menu opens, for a generator whose Rate can follow another dimension (it has a
   * `clock`): the host's, which knows the dimensions. Without it the menu shows its value and opens nothing.
   */
  rateMenu?: (values: Readonly<Record<string, ParamValue>>) => ReactNode;
  /** The panel without its screen, for a host that makes the screen apart (moduleScreenProps). */
  skipScreen?: boolean;
  /** The host follows held notes for a module that captures them: its capture switch shows. */
  captures?: boolean;
  /** The voice's transport, for a running instrument (see PanelContext). */
  context?: PanelContext;
  /**
   * A note module whose lanes out follow a parameter (an echo's Repeats): what the rest of the head
   * makes of each lane it puts out. That parameter accepts only what fits the instrument's voices.
   */
  laneShare?: number;
  /**
   * What the running unit can't play, by parameter: its control shows the padlock and keeps its
   * value, or, for a lock with a range, refuses the rest of its travel.
   */
  locks?: InstrumentLocks;
  /** Runs the unlock a lock names (load the full track); omit it and the header offers none. */
  onUnlock?: (unlock: NonNullable<ParameterLock['unlock']>) => void;
  /** The unlock is running. */
  unlocking?: boolean;
  /** The header's words for loading the full track (translated by the host). */
  unlockWords?: UnlockWords;
  /** What the module's asset is doing on this device (a Sampler's instrument), for its screen. */
  asset?: AssetView | null;
  /**
   * Kept by the host between builds (`createPanelMemo()`, once per panel): every control, switch and
   * group whose look and behaviour didn't change keeps its object, so the panel's memoized groups
   * and cells skip their render. A knob's move then redraws that knob, not the whole panel.
   */
  memo?: PanelMemo;
}

/**
 * What a panel keeps between builds. Its closures read the latest values, context and handlers
 * through it, so an older closure kept in a shared object acts exactly as a new one would.
 */
export interface PanelMemo {
  current: Record<string, ParamValue>;
  context: PanelContext;
  onParamChange?: PanelParamSink;
  onParamCommit?: PanelParamSink;
  onParamsCommit?: ScreenParamsSink;
  onPageChange?: (groupId: string, index: number) => void;
  groups: ModulePanelGroup[] | null;
  /** The definition `groups` was built from: another module (a replaced slot) starts over. */
  definition: ModuleDefinition | null;
  /** Each control's text as built: a format that reads other values changes it, not its own value. */
  texts: WeakMap<object, string>;
  /** The folding groups now open, by id (the panel keeps the fold; this hears of it). */
  opened: Set<string>;
  /**
   * The controls touched while a table of `inUse` rows was open: their rows show until the module is
   * opened again. View state, never stored.
   */
  touched: Set<string>;
}

export const createPanelMemo = (): PanelMemo => ({ current: {}, context: {}, groups: null, definition: null, texts: new WeakMap(), opened: new Set(), touched: new Set() });

/**
 * `next`, with every part equal to `prev`'s part swapped for `prev`'s (structural sharing). Two
 * closures count as equal (they read the memo); two elements when their type, key and props are; a
 * control only when its text is too.
 */
function share<T>(prev: T, next: T, texts: WeakMap<object, string>): T {
  if (Object.is(prev, next)) return prev;
  if (typeof prev === 'function' && typeof next === 'function') return prev;
  if (!prev || !next || typeof prev !== 'object' || typeof next !== 'object') return next;
  if (Array.isArray(prev) !== Array.isArray(next)) return next;
  if (Array.isArray(prev) && Array.isArray(next)) {
    if (prev.length !== next.length) return next;
    let same = true;
    const out = next.map((item, i) => {
      const kept = share(prev[i], item, texts);
      if (kept !== prev[i]) same = false;
      return kept;
    });
    return (same ? prev : out) as T;
  }
  const a = prev as Record<string, unknown>;
  const b = next as Record<string, unknown>;
  if ('$$typeof' in a || '$$typeof' in b) {
    const ea = a as { $$typeof?: unknown; type?: unknown; key?: unknown; props?: unknown };
    const eb = b as typeof ea;
    return (ea.$$typeof === eb.$$typeof && ea.type === eb.type && ea.key === eb.key && share(ea.props, eb.props, texts) === ea.props ? prev : next);
  }
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return next;
  const keys = Object.keys(b);
  // A control or a switch is never mixed with another one's: its closures name its own key.
  if (keys.length !== Object.keys(a).length || texts.get(a) !== texts.get(b) || a.id !== b.id) return next;
  let same = true;
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (!(key in a)) return next;
    const kept = share(a[key], b[key], texts);
    if (kept !== a[key]) same = false;
    out[key] = kept;
  }
  if (same) return prev;
  const text = texts.get(b);
  if (text !== undefined) texts.set(out, text);
  return out as T;
}

/** A Shape (0 … 1): its stop's name on a stop, else the two it blends. */
export const shapeName = (value: number): string => {
  const s = Math.max(0, Math.min(1, value)) * (LFO_SHAPES.length - 1);
  const near = Math.round(s);
  if (Math.abs(s - near) < 0.05) return LFO_SHAPE_NAMES[LFO_SHAPES[near]];
  return `${LFO_SHAPE_NAMES[LFO_SHAPES[Math.floor(s)]]}–${LFO_SHAPE_NAMES[LFO_SHAPES[Math.ceil(s)]]}`;
};
/** An LFO's free rate as a control reads it. */
const lfoHzText = (hz: number): string => `${hz < 0.1 ? hz.toFixed(3) : hz < 10 ? hz.toFixed(2) : hz.toFixed(1)} Hz`;
/** A body's octave as a step of its rate: ×4, ×½, ×1/8. */
const octaveText = (octave: number): string => {
  const n = Math.round(octave);
  return n >= 0 ? `×${2 ** n}` : n === -1 ? '×½' : `×1/${2 ** -n}`;
};

/** A frequency: Hz below 1 kHz, kHz above (two decimals under 10 kHz, one over). */
export const formatHz = (value: number): string =>
  (value >= 1000 ? `${(value / 1000).toFixed(value >= 10000 ? 1 : 2)} kHz` : `${Math.round(value)} Hz`);

/** Units written against the number, without a space. */
const TIGHT_UNITS = new Set(['×', 'x']);

/**
 * How a parameter reads on its ghost value: the manifest's precision and unit; a `db` or `signed`
 * display is signed, with a true minus ("+5 st").
 */
export function formatParam(param: NumberParam): (value: number) => string {
  const precision = param.precision ?? 0;
  const unit = param.unit ?? '';
  // A 0…1 amount read as a percentage.
  if (param.display === 'percent') return (value) => `${(value * 100).toFixed(precision)} %`;
  if (param.display === 'hz') return formatHz;
  if (param.display === 'note') return noteName;
  if (param.display === 'pitch-class') return pitchClassName;
  if (param.display === 'db' || param.display === 'signed') {
    return (value) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(precision)} ${unit}`.trimEnd();
  }
  if (!unit) return (value) => value.toFixed(precision);
  const gap = TIGHT_UNITS.has(unit) ? '' : ' ';
  return (value) => `${value.toFixed(precision)}${gap}${unit}`;
}

/**
 * How a parameter reads, the module's own way when it has one: with the module's values (defaults
 * for missing keys) and the panel's context, for a reading that follows a switch or the tempo.
 */
export function paramFormat(
  definition: ModuleDefinition,
  param: NumberParam,
  values?: Record<string, ParamValue> | null,
  context: PanelContext = {},
): (value: number) => string {
  const own = definition.formats?.[param.key];
  if (!own) return formatParam(param);
  const current = currentValues(definition, values);
  return (value) => own(value, current, context);
}

/** Stored values by key, every parameter present: a missing key reads as its default. */
function currentValues(definition: ModuleDefinition, values: Record<string, ParamValue> | null | undefined): Record<string, ParamValue> {
  return Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, values?.[param.key] ?? param.default]));
}

/**
 * A screen with the controls its manifest's places name (its corners and crosshairs), read and named
 * as their knobs are. A screen's own corner takes its place over the manifest's (a value only the
 * screen can read, a reading in a row), and its own crosshairs replace the manifest's.
 */
function withControls(
  definition: ModuleDefinition,
  stored: Record<string, ParamValue>,
  sinks: Parameters<typeof screenControls>[2],
  context: PanelContext,
  screen: ModulePanelProps['screen'],
  locks: InstrumentLocks = {},
): ModulePanelProps['screen'] {
  if (!screen) return screen;
  // The controls follow what plays: a locked choice reads as what it plays meanwhile.
  const values = { ...stored, ...Object.fromEntries(Object.entries(locks).flatMap(([key, lock]) => (lock.plays === undefined ? [] : [[key, lock.plays]]))) };
  const controls = screenControls(
    definition, values, { ...sinks, locks },
    (param, value) => paramFormat(definition, param, values, context)(value),
    (param) => definition.manifest.screen?.names?.[param.key] ?? knobCaption(definition, param, values, context),
  );
  if (!controls) return screen;
  const corners = controls.corners || screen.corners ? { ...controls.corners, ...screen.corners } : undefined;
  return { ...screen, ...controls, ...(corners ? { corners } : {}), ...(screen.crosshairs ? { crosshairs: screen.crosshairs } : {}) };
}

/** A parameter's name as its knob says it: the module's own caption (it may follow a switch), else its caption. */
const knobCaption = (definition: ModuleDefinition, param: ModuleParam, values: Record<string, ParamValue>, context: PanelContext): string =>
  definition.captions?.[param.key]?.(values, context) ?? param.caption;

/**
 * How the knobs read and name their parameters (the module's own formats and captions), for a screen's
 * own handles: each parameter's format made once, on first use.
 */
function knobWords(definition: ModuleDefinition, values: Record<string, ParamValue>, context: PanelContext): Pick<ModuleScreenOptions, 'format' | 'caption'> {
  const formats = new Map<string, (value: number) => string>();
  return {
    format: (param, value) => {
      let format = formats.get(param.key);
      if (!format) formats.set(param.key, (format = paramFormat(definition, param, values, context)));
      return format(value);
    },
    caption: (param) => knobCaption(definition, param, values, context),
  };
}

/** A module's name where its slot sits (the Channel: "World channel", "Moon channel"), as its panel says it. */
export const panelName = (definition: ModuleDefinition, context: PanelContext): string =>
  definition.named?.(context) ?? definition.manifest.type;

/**
 * The screen alone, for a host that redraws only the screen (a live spectrum) and keeps the rest of
 * the panel's props as they were.
 */

export function moduleScreenProps(
  definition: ModuleDefinition,
  values: Record<string, ParamValue> | null | undefined,
  options: ModulePanelOptions = {},
): ModulePanelProps['screen'] {
  const { bypassed = false, onParamChange, onParamCommit, onParamsCommit, mappings = {}, switches = {}, pages = {}, onPageChange, onAudition, playing = false, spectrum = null, readings = null, track = null, context = {}, locks = {}, asset = null, memo } = options;
  const current = currentValues(definition, values);
  const sinks = { onParamChange: unheld(onParamChange, switches), onParamCommit: unheld(onParamCommit, switches), onParamsCommit: unheldAll(onParamsCommit, switches) };
  return withControls(definition, current, { ...sinks, bypassed, mappings, switches }, context, definition.screen?.(current, {
    ...(memo ? { owner: memo } : {}), bypassed, ...sinks, pages, onPageChange, onAudition, mappings, switches, playing, spectrum, readings, track, context, locks, asset, ...knobWords(definition, current, context),
  }), locks);
}

/**
 * The groups with their title-row readings (definition `groupReadings`) while the unit reports them.
 * Only a group that reads gets a new object, so the others keep theirs and skip their render: a host
 * that redraws on every reading can call this alone, over the groups it already has.
 */
export function withGroupReadings(
  definition: ModuleDefinition,
  groups: ModulePanelGroup[],
  values: Record<string, ParamValue> | null | undefined,
  readings: Readonly<Record<string, number>> | null | undefined,
): ModulePanelGroup[] {
  const own = definition.groupReadings;
  if (!own || !readings) return groups;
  const current = currentValues(definition, values);
  return groups.map((group) => {
    const reading = own[group.id]?.(readings, current);
    return reading ? { ...group, reading } : group;
  });
}

/**
 * The most a lanes-out parameter (an echo's Repeats) may be when the rest of the head makes
 * `laneShare` of each lane it puts out (see `laneShares` in laneBudget.ts); null when it adds none.
 */
export function laneMost(lanesOut: ModuleManifest['lanesOut'], laneShare: number | null | undefined): number | null {
  if (typeof lanesOut !== 'object' || !laneShare || laneShare <= 0) return null;
  return Math.floor(MAX_NOTE_LANES / laneShare) - (lanesOut.add ?? 0);
}

/** `values` holds stored values by key; a missing key reads as its default. */
export function modulePanelProps(
  definition: ModuleDefinition,
  values: Record<string, ParamValue> | null | undefined,
  {
    onParamChange, onParamCommit, onParamsCommit, bypassed = false, mappings = {}, switches = {}, pages = {}, onPageChange, onAudition, playing = false, spectrum = null,
    readings = null, track = null, context = {}, locks = {}, onUnlock, unlocking = false, unlockWords = LOAD_FULL_TRACK, skipScreen = false, asset = null, memo,
    laneShare, captures = false, rateMenu,
  }: ModulePanelOptions = {},
): Pick<ModulePanelProps, 'name' | 'sub' | 'kind' | 'category' | 'picture' | 'screen' | 'requirement' | 'onRequirement' | 'flat' | 'width' | 'screenSide' | 'spread' | 'grow'> & { groups: ModulePanelGroup[] } {
  const { manifest } = definition;
  const valueOf = (param: ModuleParam): ParamValue => values?.[param.key] ?? param.default;
  // A knob shows the number its unit is sent (a stored '12' plays, and reads, as 12).
  const numberOf = (param: NumberParam): number => Number(valueOf(param));
  const current = currentValues(definition, values);
  const screenSinks = { onParamChange: unheld(onParamChange, switches), onParamCommit: unheld(onParamCommit, switches), onParamsCommit: unheldAll(onParamsCommit, switches) };
  // What the closures below read when they run: the memo's latest, so a kept closure is never stale.
  // Every number parameter by key, and the ones a table of `inUse` rows follows (a row's own control),
  // each with its table's group.
  const everyNumber = new Map(manifest.groups.flatMap((group) => group.params.filter(isNumberParam).map((param) => [param.key, param] as const)));
  const rowControls = new Map(manifest.groups.flatMap((group) => [group.table, ...(group.strip?.pages ?? []).map((page) => page.table)]
    .flatMap((table) => (table?.inUse ? table.rows.flatMap((row) => (row.of ? [[row.of, group.id] as const] : [])) : []))));
  const touched: ReadonlySet<string> = memo?.touched ?? new Set();
  // Touching a rowControls control while its table's group is open brings its row in.
  const heard = onParamChange && memo && rowControls.size > 0
    ? (key: string, value: number | string) => {
      const groupId = rowControls.get(key);
      if (groupId !== undefined && memo.opened.has(groupId)) memo.touched.add(key);
      onParamChange(key, value);
    }
    : onParamChange;
  const live: Pick<PanelMemo, 'current' | 'context' | 'onParamChange' | 'onParamCommit' | 'onParamsCommit' | 'onPageChange'> = Object.assign(
    memo ?? { current, context }, { current, context, onParamChange: heard, onParamCommit, onParamsCommit, onPageChange },
  );
  /** A folding group tells the memo when it opens or folds (the panel keeps the fold itself). */
  const foldOf = (group: ModuleGroup) => (group.fold ? {
    collapsible: true,
    ...(memo ? { onOpenChange: (open: boolean) => { if (open) memo.opened.add(group.id); else memo.opened.delete(group.id); } } : {}),
  } : {});
  // A module may read a parameter its own way (a cutoff from a position) and name the side it is on.
  const formatOf = (param: NumberParam): ((value: number) => string) => {
    const own = definition.formats?.[param.key];
    return own ? (value) => own(value, live.current, live.context) : formatParam(param);
  };
  /** Set by the Orbiter right now (its Follow switch is on): the rule, else null. */
  const followed = (param: ModuleParam) => (param.follows && param.follows.values.includes(String(current[param.follows.param])) ? param.follows : null);

  // Its text as built, for `share`: the same value can read differently once another value moved.
  const textOf = (built: ModulePanelControl): ModulePanelControl => {
    memo?.texts.set(built, built.format ? built.format(built.value) : '');
    return built;
  };

  // A lanes-out parameter (an echo's Repeats) accepts only what fits the instrument's voices.
  const lanesOut = manifest.lanesOut;
  const laneLimit = (param: NumberParam): Partial<ModulePanelControl> => {
    if (!laneShare || typeof lanesOut !== 'object' || lanesOut.param !== param.key) return {};
    const most = laneMost(lanesOut, laneShare) ?? param.max;
    if (most >= param.max) return {};
    const fits = Math.max(param.min, most);
    return { limit: [param.min, fits], limitNote: `${fits}${param.unit ? ` ${param.unit}` : ''} fills the instrument's ${MAX_NOTE_LANES} voices` };
  };

  // A Rate that can follow another dimension is a menu: the note values, then the dimensions (the
  // host's list). Clocked, it is lit in the module accent: the source's numeral, its lanes under it
  // (short, to fit the cell; the hint and the list name them all).
  // Only where the host gives the list: elsewhere Rate stays its stepped knob.
  const clockable = !!rateMenu && manifest.groups.some((group) => group.params.some((param) => param.key === 'clock'));
  const rateAsMenu = (noteValue: string): Partial<ModulePanelControl> => {
    const words = clockWords(current.clock, context.clockSources ?? []);
    return {
      kind: 'menu',
      menu: {
        text: words ? words.numeral : noteValue,
        sub: words ? (words.off ? 'off' : words.gate ? `${noteValue} · ${words.short}` : words.short) : noteValue,
        ...(words && !words.off ? { lit: true } : {}),
        content: rateMenu?.(current) ?? null,
      },
      ...(words ? {
        hint: (words.gate
          ? `${noteValue}, played on ${words.text}: a step plays only where a hit lands inside it; Swing waits.`
          : `Steps on ${words.text}: each hit plays the next step; Swing waits.`) + (words.off ? ` It plays on ${noteValue} until the source plays again.` : ''),
      } : {}),
    };
  };

  const control = (param: NumberParam): ModulePanelControl => {
    const quantized = !!definition.quantized?.[param.key]?.(current);
    const snap = definition.snaps?.[param.key];
    const lock = locks[param.key];
    const format = formatOf(param);
    const follows = followed(param);
    const naNote = param.na ? notApplicable(param.na, current) : null;
    return textOf({
    id: param.key,
    // Quantized, the knob steps in whole units, a dot for each.
    kind: quantized ? 'stepped' : param.control,
    label: knobCaption(definition, param, current, context),
    // What it does, for the control tooltips.
    ...(param.description ? { hint: param.description } : {}),
    value: numberOf(param),
    defaultValue: param.default,
    min: param.min,
    max: param.max,
    step: quantized ? 1 : param.step,
    precision: quantized ? 0 : param.precision,
    log: param.curve === 'exp',
    ...(param.curve === 'symlog' ? { knee: param.knee } : {}),
    origin: param.knob?.origin,
    originValue: param.knob?.originValue,
    sweep: param.knob?.sweep,
    detent: param.knob?.detent,
    ...(param.knob?.marks ? { marks: param.knob.marks } : {}),
    ...(param.knob?.rose ? { rose: true } : {}),
    ...(quantized ? { stepsMax: QUANTIZED_DOTS } : {}),
    ...(snap ? { snap: (value: number) => snap(value, live.current) } : {}),
    // A lock with a range still plays inside it; any other lock holds the value where it is.
    ...(lock?.range ? { limit: lock.range } : {}),
    ...laneLimit(param),
    ...(lock && !lock.range ? { locked: true, lockNote: lock.reason } : {}),
    mappedRange: mappings[param.key]?.muted ? null : mappings[param.key]?.range ?? null,
    tag: mappings[param.key]?.axis,
    ...(mappings[param.key]?.muted ? { tagMuted: true } : {}),
    // A driven parameter belongs to its axis: it locks, so a hand turn can't fight the axis.
    ...(mappings[param.key] ? { locked: true } : {}),
    // Changing it rebuilds the sound: it locks while a voice plays.
    ...(param.reactivity === 'structural' ? { structural: true } : {}),
    side: definition.sides?.[param.key]?.(numberOf(param), current, context) || undefined,
    // Not applicable while one of its rules holds; the value is kept.
    na: param.na ? naNote !== null : undefined,
    naNote: naNote ?? undefined,
    // Following, it shows the Orbiter's root, live, behind the padlock; the stored value waits.
    ...(follows ? { locked: true, lockNote: follows.note, ...(context.tonality ? { value: context.tonality.root } : {}) } : {}),
    // Quantized, it reads the whole unit it plays.
    format: quantized ? (value) => format(Math.round(value)) : format,
    ...(param.control === 'keys' ? { keys: definition.keys?.[param.key]?.(current, context) ?? { root: 0, mask: numberOf(param) } } : {}),
    ...(param.key === 'rate' && clockable ? rateAsMenu(noteValueAt(numberOf(param)).id) : {}),
    onValueChange: onParamChange ? (value) => live.onParamChange?.(param.key, value) : undefined,
    onValueCommit: onParamCommit ? (value) => commitWithAlso(param.key, value) : undefined,
    });
  };

  /**
   * A value let go, with what it sets too (`alsoSets`: User starts from the scale shown, a Set pick
   * writes its cells): one batch where the host takes one, so it is one undo step; else what it sets
   * goes first, value by value.
   */
  const commitWithAlso = (key: string, value: number | string, preview = false) => {
    const also = Object.entries(definition.alsoSets?.[key]?.(String(value), live.current) ?? {})
      .filter((entry): entry is [string, number | string] => typeof entry[1] === 'number' || typeof entry[1] === 'string');
    if (also.length && live.onParamsCommit) {
      live.onParamsCommit({ ...Object.fromEntries(also), [key]: value });
      return;
    }
    also.forEach(([k, v]) => {
      live.onParamChange?.(k, v);
      live.onParamCommit?.(k, v);
    });
    if (preview) live.onParamChange?.(key, value);
    live.onParamCommit?.(key, value);
  };
  /**
   * The group's number parameters as controls, a slot's parameters as one place: the ones whose
   * `when` holds (one, as a rule; a Latent Space's voices model holds both Density and Accent), or the
   * first, kept empty, when none does.
   */
  const shows = (when: When | undefined, key?: string) => whenHolds(when, current) && (key === undefined || definition.placed?.[key]?.(context) !== false);
  const controlsOf = (params: readonly NumberParam[]): ModulePanelControl[] => params.flatMap((param, i) => {
    // Hidden, a control without a slot frees its place.
    if (param.slot === undefined) return shows(param.when, param.key) ? [control(param)] : [];
    if (params[i - 1]?.slot === param.slot) return [];
    const place = params.filter((p) => p.slot === param.slot);
    const shown = place.filter((p) => shows(p.when));
    return shown.length ? shown.map(control) : [{ ...control(param), empty: true }];
  });

  /**
   * A control of the Orbiter's LFO bank (`bank:<prefix>.<field>`, `schema.ts`): the shared LFO the
   * slot's connection reads, never a slot value. Its writes go to the sink under the bank field they
   * set (`bank:<prefix>.hz`), the LFO the host finds from the slot's `<prefix>Input`.
   */
  const bankLfo = (prefix: string) => {
    const input = manifest.groups.flatMap((group) => group.params).find((param) => param.key === bankInputKey(prefix));
    return connectionLfo(current, context, prefix, (input?.default as LfoId | undefined) ?? '1x');
  };
  /** An LFO input's stored LFO and the one it reads at the slot's place (`readInput`); null for any other key. */
  const lfoInputOf = (key: string | undefined): { stored: LfoId; reads: LfoId } | null => {
    const fallback = key === undefined ? undefined : lfoInputDefaults(manifest).get(key);
    if (key === undefined || !fallback) return null;
    const value = current[key];
    const stored = isLfoId(value) ? value : fallback;
    return { stored, reads: readInput(stored, fallback, context.lfoBank) };
  };
  /**
   * A strip page's name when it is a connection to the bank: the slot (`LFO 1`, `LFO`), then the bank
   * LFO plugged into it (`LFO 1 · 1cX`). The slot and the LFO are two things, always named apart.
   */
  const lfoPageTitle = (page: { title: string; menu?: string; menus?: readonly string[] }): string | null => {
    const lfo = [page.menu, ...(page.menus ?? [])].map(lfoInputOf).find((found) => found !== null);
    return lfo ? slotLfoName(page.title, lfo.reads) : null;
  };
  // A module whose own amount reads Depth (a Tremolo's) names the LFO's one apart.
  const ownDepth = manifest.groups.some((group) => group.params.some((param) => param.caption === 'Depth'));
  const bankControl = (prefix: string, field: string): ModulePanelControl => {
    const lfo = bankLfo(prefix);
    const { values } = lfo;
    const name = lfoName(lfo.id);
    const sink = (key: string) => ({
      onValueChange: onParamChange ? (value: number) => live.onParamChange?.(key, value) : undefined,
      onValueCommit: onParamCommit ? (value: number) => live.onParamCommit?.(key, value) : undefined,
    });
    if (field === 'shape') {
      return textOf({
        id: bankKey(prefix, 'shape'), label: 'Shape', hint: `${name}'s Shape, from sine to random: shared by everything that reads ${name}.`,
        value: values.shape, defaultValue: DEFAULT_LFO_VALUES.shape, min: 0, max: 1, step: 0.001, precision: 2, format: shapeName,
        ...sink(bankKey(prefix, 'shape')),
      });
    }
    if (field === 'depth') {
      return textOf({
        id: bankKey(prefix, 'depth'), label: ownDepth ? 'LFO depth' : 'Depth', hint: `${name}'s Depth: how far it swings, for everything that reads ${name}. The ${ownDepth ? 'Depth' : 'Amount'} after it is this module's own.`,
        value: values.depth, defaultValue: DEFAULT_LFO_VALUES.depth, min: 0, max: 1, step: 0.001, precision: 0, format: (value: number) => `${Math.round(value * 100)} %`,
        ...sink(bankKey(prefix, 'depth')),
      });
    }
    // The rate, as the LFO takes it: a Beats value, a body's octave, or Hz.
    // Here the LFO runs in the audio, smooth at any rate; an axis carries it as values (clean up to
    // about 2 Hz), so a fast LFO for a sound is picked here, not through an axis.
    const hint = `${name}'s rate: shared by everything that reads ${name}. Here it runs in the audio, smooth at any rate; an axis reading it moves its sounds up to about 2 Hz.`;
    if (values.rateIn === 'beats') {
      return textOf({
        id: bankKey(prefix, 'beats'), kind: 'stepped', label: 'Rate', hint, value: values.beats, defaultValue: DEFAULT_LFO_VALUES.beats,
        min: 0, max: LFO_RATES.length - 1, step: 1, precision: 0, format: lfoRateName, ...sink(bankKey(prefix, 'beats')),
      });
    }
    const body = isPlanet(values.rateIn) ? context.lfoBank?.bodyRates[values.rateIn] : undefined;
    if (typeof body === 'number') {
      const { lowest, highest } = octaveRange(body);
      if (highest > lowest) {
        return textOf({
          id: bankKey(prefix, 'octave'), kind: 'stepped', label: 'Rate', hint: `${hint} Octaves of the body's own rate (${lfoHzText(lfo.hz)} now).`,
          value: Math.max(lowest, Math.min(highest, values.octave)), defaultValue: 0, min: lowest, max: highest, step: 1, precision: 0,
          format: octaveText, ...sink(bankKey(prefix, 'octave')),
        });
      }
    }
    return textOf({
      id: bankKey(prefix, 'hz'), label: 'Rate', hint, value: values.hz, defaultValue: DEFAULT_LFO_VALUES.hz,
      min: MIN_HZ, max: MAX_HZ, step: 0.001, precision: 3, log: true, format: lfoHzText, ...sink(bankKey(prefix, 'hz')),
    });
  };
  /** The LFO's rate in, as the bank's menu: Hz, Beats and the bodies this World carries. */
  const bankRateIn = (prefix: string): ModulePanelModes => {
    const lfo = bankLfo(prefix);
    const offered = context.lfoBank?.rateIns ?? rateInsOf(null);
    const keys = offered.includes(lfo.values.rateIn) ? offered : [...offered, lfo.values.rateIn];
    const id = bankKey(prefix, 'rate-in');
    return {
      id,
      label: 'Rate in',
      value: lfo.values.rateIn,
      menu: true,
      above: true,
      options: RATE_IN_CATALOG.filter((entry) => keys.includes(entry.key)).map((entry) => ({
        value: entry.key, label: `${lfoName(lfo.id)} rate from ${entry.label}`, icon: iconOf(entry.libIcon), text: entry.label, name: entry.label,
      })),
      onValueChange: onParamCommit ? (value: string) => live.onParamCommit?.(id, value) : undefined,
    };
  };
  /** A page's knobs in order, its bank controls among them (each run of the rest keeps its slots). */
  const pageControls = (keys: readonly string[], numbers: readonly NumberParam[], hero: string | undefined, isHero: (key: string | undefined, param: NumberParam) => boolean): ModulePanelControl[] => {
    const out: ModulePanelControl[] = [];
    let run: NumberParam[] = [];
    const flush = () => { if (run.length) out.push(...controlsOf(run)); run = []; };
    for (const key of keys) {
      const bank = parseBankKey(key);
      if (bank) {
        flush();
        out.push(bankControl(bank.prefix, bank.field));
      } else {
        run.push(...numbers.filter((p) => p.key === key && !isHero(hero, p)));
      }
    }
    flush();
    return out;
  };

  const modeOf = (group: ModuleGroup, groupEnum: ModuleGroupEnum): ModulePanelModes | null => {
    const param = group.params.find((p) => p.key === groupEnum.param);
    // A valid manifest names an enum parameter of this group.
    if (param?.type !== 'enum') return null;
    const follows = followed(param);
    // Following, it shows the Orbiter's scale (or its "no scale"), live; the stored value waits.
    const shown = follows && context.tonality ? context.tonality.scale ?? follows.none : undefined;
    // An LFO input offers only the LFOs of the dimensions that exist, and shows the one it reads: a
    // stored one whose dimension doesn't exist reads the place's own, named "1cX (3cY off)" in the list.
    const lfo = lfoInputOf(param.key);
    const offered = lfo ? new Set<string>(lfosOf(context.lfoBank?.dimensions)) : null;
    const options = offered ? groupEnum.options.filter((option) => offered.has(option.value)) : groupEnum.options;
    return {
      // The parameter it sets: how the host knows which switch an overlay sits on.
      id: param.key,
      label: param.caption,
      // A stored value that is not an option value selects nothing, as the unit plays no option for it.
      value: shown ?? lfo?.reads ?? stringOf(valueOf(param)),
      structural: param.reactivity === 'structural',
      toggle: !!groupEnum.toggle,
      // Only when set, so an existing module's props don't change.
      ...(groupEnum.enable ? { enable: true } : {}),
      ...(groupEnum.menu ? { menu: true } : {}),
      ...(groupEnum.above ? { above: true } : {}),
      ...(groupEnum.after ? { after: true } : {}),
      ...(groupEnum.row ? { row: true } : {}),
      ...(groupEnum.big ? { big: true } : {}),
      ...(groupEnum.cols ? { cols: groupEnum.cols } : {}),
      ...(groupEnum.maxRows ? { maxRows: groupEnum.maxRows } : {}),
      // A switch a toggle flips belongs to the toggle: it locks here and says which.
      ...(switches[param.key] ? { lockedBy: switches[param.key] } : {}),
      // A switch the running unit can't play keeps its value behind a padlock.
      ...(locks[param.key] ? { locked: true, lockNote: locks[param.key].reason } : {}),
      ...(follows ? { locked: true, lockNote: follows.note } : {}),
      options: options.map((option) => ({
        value: option.value, icon: iconOf(option.icon), text: option.text, label: option.caption,
        name: lfo && option.value === lfo.reads && lfo.stored !== lfo.reads ? `${lfoName(lfo.reads)} (${lfoName(lfo.stored)} off)` : option.name,
        // Can't be picked with the other choices as they are; the stored value is left alone.
        ...(option.na ? { disabled: notApplicable(option.na, current) !== null, disabledNote: option.na.note } : {}),
      })),
      onValueChange: onParamChange || onParamCommit ? (value: string) => commitWithAlso(param.key, value, true) : undefined,
    };
  };

  /** An envelope's stages and curves as the panel's envelope: the stages, the curves, how it is drawn. */
  const envelopeOf = (group: ModuleGroup, envelope: ModuleGroupEnvelope): ModulePanelEnvelope => {
    const number = (key: string) => control(group.params.find((param): param is NumberParam => param.key === key && isNumberParam(param))!);
    const s = envelope.stages.map(number);
    const c = envelope.curves.map(number);
    // An AD's two stages and two curves, or an ADSR's four and three: the validator holds them paired.
    const shape = s.length === 2
      ? { stages: [s[0], s[1]] as const, curves: [c[0], c[1]] as const }
      : { stages: [s[0], s[1], s[2], s[3]] as const, curves: [c[0], c[1], c[2]] as const };
    return {
      ...shape,
      ...(envelope.place ? { place: envelope.place } : {}),
      ...(envelope.cells ? { cells: envelope.cells } : {}),
      ...(envelope.width ? { width: envelope.width } : {}),
      ...(envelope.height ? { height: envelope.height } : {}),
      // The note it shapes, while one sounds: a dot follows it.
      ...(playing && context.note ? { note: context.note } : {}),
    };
  };

  /** The keys a group's table draws (its cells and its rows' switches): not drawn again as modes or knobs. */
  const tablesOf = (group: ModuleGroup): ModuleTable[] => [...(group.table ? [group.table] : []), ...(group.strip?.pages ?? []).flatMap((page) => (page.table ? [page.table] : []))];
  const tableKeys = (group: ModuleGroup): Set<string> => new Set(tablesOf(group)
    .flatMap((table) => table.rows.flatMap((row) => [...(row.enable ? [row.enable] : []), ...row.cells.flatMap(cellKeys)])));

  /** Where a row's own control stands, 0 … 1 of its travel (on its curve, as its knob shows it). */
  const standOf = (key: string | undefined): number | undefined => {
    const param = key === undefined ? undefined : everyNumber.get(key);
    if (!param) return undefined;
    const { min, max } = param;
    const value = Math.max(min, Math.min(max, numberOf(param)));
    if (max === min) return undefined;
    return param.curve === 'exp' && min > 0 ? Math.log(value / min) / Math.log(max / min) : (value - min) / (max - min);
  };

  /** A gap range for `count` rows: the whole range up to five rows, 4 px less of its top for each row more. */
  const closer = ([min, max]: readonly [number, number], count: number): readonly [number, number] => [min, Math.max(min, max - 4 * Math.max(0, count - 5))];

  /** A group's table as the panel's: each number a box (or a slider), each enum a glyph menu (or a glyph that steps). */
  const tableOf = (group: ModuleGroup, source: ModuleTable | undefined = group.table): ModuleRowsTable | undefined => {
    if (!source) return undefined;
    // Only the rows whose `when` holds and, in a table of `inUse` rows, that are in use: what the table
    // opens with, every row with an amount, and the rows whose own control was touched while the group was open.
    const used = (row: ModuleTableRow) => whenHolds(row.when, current) && (!source.inUse || !!row.always || (row.of !== undefined && touched.has(row.of))
      || row.cells.flatMap(cellKeys).some((key) => { const param = group.params.find((p) => p.key === key); return !!param && isNumberParam(param) && Math.abs(numberOf(param)) > 1e-9; }));
    const enumOf = (key: string) => groupEnums(group).find((e) => e.param === key);
    // An LFO slot's column (a matrix's LFO source) names the bank LFO in it: LFO 1 · 1cX.
    const captions = source.columns.map((column) => (column.lfo ? slotLfoName(column.caption, bankLfo(column.lfo).id) : column.caption));
    const cellOf = (entry: ModuleTableRow['cells'][number], ci: number): ModuleRowsCell => {
      if (entry !== null && typeof entry === 'object') {
        const low = group.params.find((p) => p.key === entry.low);
        const high = group.params.find((p) => p.key === entry.high);
        if (!low || !high || !isNumberParam(low) || !isNumberParam(high)) return { kind: 'none' };
        const live = definition.liveRanges?.[entry.low]?.(current, context) ?? null;
        return { kind: 'range', low: control(low), high: control(high), ...(live ? { live: live.value, ...(live.text ? { liveText: live.text } : {}) } : {}) };
      }
      const key = entry;
      const param = key === null ? undefined : group.params.find((p) => p.key === key);
      if (!param) return { kind: 'none' };
      if (param.type === 'enum') {
        const groupEnum = enumOf(param.key);
        const modes = groupEnum ? modeOf(group, groupEnum) : null;
        return modes ? { kind: groupEnum?.menu ? 'menu' : 'cycle', modes } : { kind: 'none' };
      }
      // A text (a name) is no cell of a table.
      if (!isNumberParam(param)) return { kind: 'none' };
      const column = source.columns[ci];
      // The cell's hint names its source as the column does (`cellParam`: "LFO 1 › Pitch: how far LFO 1, …").
      const named = column?.lfo ? (text: string) => text.replace(`${column.caption} › `, `${captions[ci]} › `).replace(`how far ${column.caption},`, `how far ${captions[ci]},`) : null;
      const base = control(param);
      const cell = named ? textOf({ ...base, label: captions[ci], ...(base.hint ? { hint: named(base.hint) } : {}) }) : base;
      if (param.control === 'amount') return { kind: 'amount', control: cell };
      return { kind: param.control === 'slider' ? 'slider' : 'box', control: cell };
    };
    // An older design library has no range cell: a column that holds one becomes two, Low and High.
    const split = (ci: number) => !RANGE_CELLS && source.rows.some((row) => row.cells[ci] !== null && typeof row.cells[ci] === 'object');
    const cellsOf = (row: ModuleTableRow): ModuleRowsCell[] => row.cells.flatMap((entry, ci) => {
      if (!split(ci)) return [cellOf(entry, ci)];
      if (entry === null || typeof entry !== 'object') return [cellOf(entry, ci), { kind: 'none' }];
      return [cellOf(entry.low, ci), cellOf(entry.high, ci)];
    });
    const columnOf = (column: ModuleTableColumn, ci: number) => ({ caption: captions[ci], ...(column.width ? { width: column.width } : {}), ...(column.fill ? { fill: true } : {}), ...(column.icon ? { icon: iconOf(column.icon) } : {}) });
    return {
      columns: source.columns.flatMap((column, ci) => (split(ci) ? [{ caption: 'Low', width: 44 }, { caption: 'High', width: 44 }] : [columnOf(column, ci)])),
      // Rows in use: the more there are, the closer they sit, so they fit before they scroll.
      ...(source.rowGap !== undefined ? { rowGap: source.inUse && typeof source.rowGap !== 'number' ? closer(source.rowGap, source.rows.filter(used).length) : source.rowGap } : {}),
      ...(source.labelWidth !== undefined ? { labelWidth: source.labelWidth } : {}),
      ...(source.rowHeight !== undefined ? { rowHeight: source.rowHeight } : {}),
      ...(source.cellGap !== undefined ? { cellGap: source.cellGap } : {}),
      ...(source.scroll ? { scroll: true } : {}),
      rows: source.rows.filter(used).map((row) => {
        const enable = row.enable ? enumOf(row.enable) : undefined;
        const set = enable ? modeOf(group, enable) : null;
        const fill = standOf(row.of);
        return { label: row.label, ...(set ? { enable: set } : {}), ...(fill !== undefined ? { fill } : {}), cells: cellsOf(row) };
      }),
    };
  };

  /**
   * A shortcut (definition `shortcuts`) as a menu: the option whose values all hold, else Custom (not
   * pickable); a pick sets them all as one batch, one undo step.
   */
  const shortcutOf = (shortcut: ModuleShortcut): ModulePanelModes => {
    const holds = (sets: ParamValues) => Object.entries(sets).every(([key, value]) => (typeof value === 'number'
      ? Math.abs(Number(current[key]) - value) < 1e-6 : String(current[key]) === String(value)));
    const picked = shortcut.options.find((option) => holds(option.sets));
    const options = shortcut.options.map((option) => ({ value: option.value, label: option.caption, text: option.text }));
    return {
      id: shortcut.id,
      label: shortcut.caption,
      value: picked?.value ?? CUSTOM,
      menu: true,
      options: picked ? options : [...options, { value: CUSTOM, label: shortcut.custom.caption, text: shortcut.custom.text, disabled: true }],
      onValueChange: onParamChange || onParamCommit || onParamsCommit ? (value: string) => {
        const sets = shortcut.options.find((option) => option.value === value)?.sets;
        if (!sets) return;
        const entries = Object.entries(sets).filter((entry): entry is [string, number | string] => typeof entry[1] === 'number' || typeof entry[1] === 'string');
        if (live.onParamsCommit) {
          live.onParamsCommit(Object.fromEntries(entries));
          return;
        }
        entries.forEach(([key, v]) => { live.onParamChange?.(key, v); live.onParamCommit?.(key, v); });
      } : undefined,
    };
  };

  /** A page's wave, drawn the size its group's envelopes are (the library sizes it to the drawer). */
  const waveOf = (path: NonNullable<ModuleDefinition['waves']>[string], group: ModuleGroup): ModulePanelWave => {
    const envelope = group.strip?.pages.find((page) => page.envelope)?.envelope ?? group.envelope;
    const note = playing && context.note ? context.note : null;
    return {
      width: envelope?.width ?? 286,
      height: envelope?.height ?? 36,
      path: (width: number, height: number) => path(live.current, live.context, width, height, note),
    };
  };

  // A group of plain controls, every one hidden by its `when` (a melody's Notes while a drums model
  // plays), is left out. A strip, a table, an envelope or a shortcut draws more than its controls: it stays.
  const allHidden = (group: ModuleGroup) => {
    if (group.strip || group.table || group.envelope || definition.shortcuts?.[group.id]) return false;
    const numbers = group.params.filter(isNumberParam);
    const enums = groupEnums(group);
    return numbers.length + enums.length > 0 && numbers.every((param) => param.when !== undefined && !shows(param.when, param.key))
      && enums.every((e) => e.when !== undefined && !shows(e.when, e.param));
  };
  // A surface group (a generator's pattern) is edited on the instrument surface, an onScreen group on
  // the module's screen: not here.
  const groups = manifest.groups.filter((group) => !group.surface && !group.onScreen && !allHidden(group)).map((group): ModulePanelGroup => {
    const numbers = group.params.filter(isNumberParam);
    // The primary, or the twin that shows in its place (a Transpose in semitones or in degrees).
    const heroOf = (key: string | undefined) => {
      const named = key ? numbers.find((param) => param.key === key) : undefined;
      return named?.slot ? numbers.find((param) => param.slot === named.slot && shows(param.when, param.key)) ?? named : named;
    };
    // The primary and its twins: drawn once, as the hero.
    const isHeroOf = (key: string | undefined, param: NumberParam) => {
      const named = key ? numbers.find((p) => p.key === key) : undefined;
      return !!named && (param === named || (!!named.slot && param.slot === named.slot));
    };
    if (group.strip) {
      const enumOf = (key: string | undefined) => groupEnums(group).find((e) => e.param === key);
      const stripPages = group.strip.pages.map((page): ModulePanelPage => ({
        // A page of a connection to the bank: its slot, then the LFO it reads (LFO 1 · 1cX).
        title: lfoPageTitle(page) ?? page.title,
        ...(page.icon ? { icon: iconOf(page.icon) } : {}),
        // A page's own menu and toggle always show; its further menus follow their `when`.
        modes: [page.menu, ...(page.menus ?? []), page.enable]
          .flatMap((key): Array<ModulePanelModes | null> => {
            const bank = parseBankKey(key);
            if (bank) return [bankRateIn(bank.prefix)];
            const groupEnum = enumOf(key);
            return groupEnum && (key === page.menu || key === page.enable || shows(groupEnum.when)) ? [modeOf(group, groupEnum)] : [];
          })
          .filter((set): set is ModulePanelModes => set !== null),
        ...(page.hero ? { hero: control(heroOf(page.hero)!) } : {}),
        controls: pageControls(page.params, numbers, page.hero, isHeroOf),
        ...(page.cols ? { cols: page.cols } : {}),
        ...(page.compact ? { compact: page.compact } : {}),
        ...(page.envelope ? { envelope: envelopeOf(group, page.envelope) } : {}),
        ...(page.table ? { table: tableOf(group, page.table) } : {}),
        ...(page.id && definition.hints?.[page.id] ? { hint: definition.hints[page.id](current, context) || undefined } : {}),
        ...(page.id && definition.waves?.[page.id] ? { wave: waveOf(definition.waves[page.id], group) } : {}),
      }));
      const table = tableOf(group);
      return {
        id: group.id,
        title: group.caption,
        controls: [],
        pages: stripPages,
        ...(group.strip.tabs ? { tabs: true } : { strip: group.strip.select === 'screen' ? 'none' as const : 'top' as const }),
        ...(group.strip.steady ? { steady: true } : {}),
        ...(group.strip.labels ? { tabLabels: group.strip.labels } : {}),
        stripToggle: group.strip.toggle,
        ...(group.titleWhenRoom ? { titleWhenRoom: true } : {}),
        // A paged group keeps one width on every page when the module sets it.
        ...(group.width ? { width: group.width } : {}),
        // Under tabs, the group's own table, on every page under the tab line.
        ...(table ? { table } : {}),
        ...(group.center ? { center: group.center } : {}),
        ...foldOf(group),
        // Controlled when the host keeps the selection; else the panel keeps its own.
        ...(onPageChange ? { page: pages[group.id] ?? 0, onPageChange: (index: number) => live.onPageChange?.(group.id, index) } : {}),
      };
    }
    const inTable = tableKeys(group);
    const shortcut = definition.shortcuts?.[group.id];
    const modes = [...(shortcut ? [shortcutOf(shortcut)] : []), ...groupEnums(group).flatMap((groupEnum) => {
      if (inTable.has(groupEnum.param) || !shows(groupEnum.when, groupEnum.param)) return [];
      // A capture switch nothing would follow (no held notes in this host) is not offered.
      if (definition.capture?.param === groupEnum.param && !captures) return [];
      const set = modeOf(group, groupEnum);
      return set ? [set] : [];
    })];
    const hero = heroOf(group.hero);
    // An envelope's stages and curves (four and three, an AD's two and two) are drawn as the envelope, not as knobs.
    const stages = group.envelope?.stages.map((key) => numbers.find((param) => param.key === key)!);
    const curves = group.envelope?.curves.map((key) => numbers.find((param) => param.key === key)!);
    const table = tableOf(group);
    const hint = definition.hints?.[group.id]?.(current, context);
    return {
      id: group.id,
      title: definition.titles?.[group.id]?.(context) ?? group.caption,
      stack: group.stack || undefined,
      ...(group.columns ? { columns: group.columns } : {}),
      ...(group.rows ? { rows: group.rows } : {}),
      ...(group.cols ? { cols: group.cols } : {}),
      modesInline: group.inline || undefined,
      ...(group.modeGrid ? { modeGrid: group.modeGrid } : {}),
      ...(group.modesBeside ? { modesBeside: true } : {}),
      ...(group.titleWhenRoom ? { titleWhenRoom: true } : {}),
      ...foldOf(group),
      // One set keeps the single-set shape, so an existing module's props don't change.
      modes: modes.length === 0 ? undefined : modes.length === 1 ? modes[0] : modes,
      hero: hero ? control(hero) : undefined,
      controls: controlsOf(numbers.filter((param) => !isHeroOf(group.hero, param) && !stages?.includes(param) && !curves?.includes(param) && !inTable.has(param.key))),
      ...(group.envelope ? { envelope: envelopeOf(group, group.envelope) } : {}),
      ...(table ? { table } : {}),
      ...(group.width ? { width: group.width } : {}),
      ...(hint ? { hint } : {}),
      ...(definition.flashes?.[group.id] ? { flash: definition.flashes[group.id](current, context) } : {}),
    };
  });

  // Unchanged parts keep their objects from the last build (see `memo`).
  function keep(built: ModulePanelGroup[]): ModulePanelGroup[] {
    if (!memo) return built;
    const kept = memo.groups && memo.definition === definition ? share(memo.groups, built, memo.texts) : built;
    memo.groups = kept;
    memo.definition = definition;
    return kept;
  }

  // The header notice: the one unlock the unit's locks name, and why (the first lock's own words).
  const unlockLock = Object.values(locks).find((lock) => lock.unlock === 'load-full-track');
  const requirement: ModulePanelRequirement | undefined = unlockLock ? {
    reason: unlockWords.reason,
    action: unlocking ? unlockWords.busy : unlockWords.action,
    detail: unlockLock.reason,
    busy: unlocking,
  } : undefined;

  return {
    name: panelName(definition, context),
    sub: manifest.label ?? undefined,
    kind: PANEL_KIND[manifest.kind],
    ...(manifest.kind === 'instrument' ? { icon: instrumentIcon(manifest.plays) } : {}),
    // Only when set, so an existing module's props don't change.
    ...(manifest.category ? { category: manifest.category } : {}),
    screen: skipScreen ? undefined : withControls(definition, current, { ...screenSinks, bypassed, mappings, switches }, context, definition.screen?.(current, {
      ...(memo ? { owner: memo } : {}), bypassed, ...screenSinks, pages, onPageChange, onAudition, mappings, switches, playing, spectrum, readings, track, context, locks, asset, ...knobWords(definition, current, context),
    }), locks),
    groups: withGroupReadings(definition, keep(groups), current, playing ? readings : null),
    ...(definition.flat ? { flat: true } : {}),
    ...(definition.picture ? { picture: true } : {}),
    ...(definition.width ? { width: definition.width } : {}),
    // One rule for every module: its screen is a column left of the groups at the drawer's full height,
    // 1.5 times as wide as it is tall (the design library's side screen).
    // A host that makes the screen apart (moduleScreenProps) still gets the column for it.
    ...(definition.screen ? { screenSide: 'left' as const } : {}),
    // A screen whose one control is its number (the One series) has its one knob in the column's middle.
    ...(definition.spread || definition.manifest.screen?.single ? { spread: true } : {}),
    ...(definition.grow ? { grow: true } : {}),
    // Only when there is one, so an existing module's props don't change.
    ...(requirement ? { requirement, onRequirement: onUnlock && unlockLock?.unlock ? () => onUnlock(unlockLock.unlock!) : undefined } : {}),
  };
}
