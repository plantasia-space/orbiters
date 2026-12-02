/**
 * @file src/input/lfoBankModel.ts
 * @description The LFO bank's model, pure: which nine LFOs there are, the parameters they and the
 * axes' connections to them are, what each rate in offers, the rate an LFO runs at, and what a ×½ /
 * ×2 step writes. The runtime (`lfoBank.ts`), the Cosmic LFO panel, the rooms, MIDI and the snapshots
 * all read these names from here.
 *
 * ## The model
 *
 * * **Nine LFOs**, 1cX … 3cZ (one name everywhere: `lfoName`). LFO `<n><a>` lives at axis `a` of the World's dimension n: every one
 *   of its parameters is the axis's parameter in that dimension (`y-lfo-shape` at `EW::II` is LFO 2 Y's
 *   Shape), so a room, MIDI, a snapshot and `param.set` know them as they know any per-dimension value.
 * * **An LFO** is its rate in (Hz, Beats, or a body of the World), its Hz, its Beats rate, its octave
 *   from the body's value, its Shape and its Depth: shared by every axis and module that reads it.
 * * **An axis's connection** is per axis and dimension: its on/off (the hexagon) and its Offset, the
 *   value it swings around. An axis has no input: it is its own LFO's direct mapping (dimension I's Y
 *   reads 1cY), and only a module's parameters pick an LFO.
 * * **Only the LFOs of the dimensions that exist are on offer** (`lfosOf`): the dimensions of the
 *   Orbiter's body with the most (World, Moon, Star). All bodies of one dimension: 1cX, 1cY, 1cZ; a Moon
 *   with three on a World of one: all nine (its dimension III reads 3cX). A module's input stored on a dimension that doesn't exist is kept and read as
 *   its place's LFO until that dimension exists again (`effectiveInput`, the one rule for the
 *   modules' panels and screens, and what their units hear).
 * * **The rate an LFO runs at** is derived, never stored: `rateHz`.
 */
import {
  AXIS_KEYS,
  DEFAULT_LFO_DEFINITION,
  LFO_HZ_MAX,
  LFO_HZ_MIN,
  LFO_IDS,
  LFO_MAX_OCTAVES,
  LFO_RATE_INS,
  WORLD_DIMENSION_KEYS,
  type AxisKey,
  type LfoDefinitionRecord,
  type LfoId,
  type LfoRateIn,
} from '../rack';
import { DEFAULT_LFO_RATE, LFO_RATES, foldHz, lfoRateBeats, lfoRateName, worldHz } from '../sync/lfoClock';
import type { IconName } from 'plantasia.space-design/icons';

export { LFO_IDS, LFO_RATE_INS, type LfoId, type LfoRateIn };
export const MIN_HZ = LFO_HZ_MIN;
export const MAX_HZ = LFO_HZ_MAX;

// ── identity ────────────────────────────────────────────────────────────────

/** An LFO's place in the bank, 0 … 8: the slot its random draws take, the index its input stores. */
export const lfoIndex = (id: LfoId): number => LFO_IDS.indexOf(id);

/** Where an LFO's parameters live: its axis, in its World dimension. */
export function lfoHome(id: LfoId): { axis: AxisKey; dimensionId: string } {
  return { axis: id[1] as AxisKey, dimensionId: WORLD_DIMENSION_KEYS[Number(id[0]) - 1] };
}

/** The LFO that lives at an axis of a World dimension (its own LFO); null off the World's dimensions. */
export function lfoAt(axis: string, dimensionId: string | null | undefined): LfoId | null {
  const n = dimensionId ? WORLD_DIMENSION_KEYS.indexOf(dimensionId) : -1;
  if (n < 0 || !(AXIS_KEYS as readonly string[]).includes(axis)) return null;
  return `${n + 1}${axis}` as LfoId;
}

/** Its name, the one label everywhere (hexagons, tabs, menus, hints): dimension, "c" for Cosmic, axis: `2cY`. Display only: ids stay `2y`. */
export const lfoName = (id: LfoId): string => `${id[0]}c${id[1].toUpperCase()}`;

// ── the dimensions that exist ───────────────────────────────────────────────

/**
 * How many dimensions the Orbiter has, 1 … 3: those of its body with the most (World, Moon, Star),
 * as `lfoDimensionsOf` counts them from the rack; none given (null) is all of them.
 */
export function dimensionCount(dimensions: unknown): number {
  const n = dimensions == null ? NaN : Math.round(Number(dimensions));
  return Number.isFinite(n) ? Math.max(1, Math.min(WORLD_DIMENSION_KEYS.length, n)) : WORLD_DIMENSION_KEYS.length;
}

/** The dimension an LFO lives in, 1 … 3. */
export const lfoDimension = (id: LfoId): number => Number(id[0]);

/**
 * The LFOs on offer with `dimensions` dimensions: each dimension's X Y Z. An Orbiter whose bodies all
 * have one dimension has 1cX, 1cY and 1cZ only; a Moon with three gives it all nine.
 */
export const lfosOf = (dimensions: number | undefined): LfoId[] => LFO_IDS.slice(0, 3 * dimensionCount(dimensions));

/**
 * The LFO a module's input reads, given the dimensions that exist: the one it stores while its dimension
 * exists; else its own place's (`own`: its slot's dimension's), until that
 * dimension exists again. A place past the last dimension (a body's dimension switched off while its
 * module's panel shows) reads that axis of the last one, so it always reads an LFO on offer. The
 * stored value is never rewritten.
 */
export function effectiveInput(stored: LfoId, own: LfoId, dimensions: number): LfoId {
  const count = dimensionCount(dimensions);
  if (lfoDimension(stored) <= count) return stored;
  return lfoDimension(own) <= count ? own : `${count}${own[1]}` as LfoId;
}

// ── parameters ──────────────────────────────────────────────────────────────

/** The LFO's own fields, kept at its home (axis, dimension). */
export const LFO_DEFINITION_FIELDS = Object.freeze(['rate-in', 'hz', 'beats', 'octave', 'shape', 'depth'] as const);
export type LfoDefinitionField = (typeof LFO_DEFINITION_FIELDS)[number];
/** An axis's connection, per axis and dimension. */
export const LFO_CONNECTION_FIELDS = Object.freeze(['on', 'offset'] as const);
export type LfoConnectionField = (typeof LFO_CONNECTION_FIELDS)[number];
export type LfoField = LfoDefinitionField | LfoConnectionField;

/** A bank parameter's name: `y-lfo-shape`. */
export const lfoParam = (axis: string, field: LfoField): string => `${axis}-lfo-${field}`;

const FIELDS: readonly string[] = [...LFO_DEFINITION_FIELDS, ...LFO_CONNECTION_FIELDS];
/** A bank parameter's axis and field; null for any other name. */
export function parseLfoParam(name: string): { axis: AxisKey; field: LfoField } | null {
  const axis = name[0];
  if (name.slice(1, 6) !== '-lfo-' || !(AXIS_KEYS as readonly string[]).includes(axis)) return null;
  const field = name.slice(6);
  return FIELDS.includes(field) ? { axis: axis as AxisKey, field: field as LfoField } : null;
}

export const LFO_DEFINITION_PARAMS: readonly string[] = Object.freeze(AXIS_KEYS.flatMap((axis) => LFO_DEFINITION_FIELDS.map((f) => lfoParam(axis, f))));
export const LFO_CONNECTION_PARAMS: readonly string[] = Object.freeze(AXIS_KEYS.flatMap((axis) => LFO_CONNECTION_FIELDS.map((f) => lfoParam(axis, f))));

/** How each field registers (per World dimension). The Offset is an axis value: its range is the axis's. */
export const LFO_FIELD_SPECS: Readonly<Record<LfoDefinitionField, { min: number; max: number; default: number; step: number; logarithmic?: true }>> = Object.freeze({
  'rate-in': { min: 0, max: LFO_RATE_INS.length - 1, default: LFO_RATE_INS.indexOf(DEFAULT_LFO_DEFINITION.rateIn), step: 1 },
  hz: { min: MIN_HZ, max: MAX_HZ, default: DEFAULT_LFO_DEFINITION.hz, step: 0.0001, logarithmic: true },
  beats: { min: 0, max: LFO_RATES.length - 1, default: DEFAULT_LFO_RATE, step: 1 },
  octave: { min: -LFO_MAX_OCTAVES, max: LFO_MAX_OCTAVES, default: 0, step: 1 },
  shape: { min: 0, max: 1, default: DEFAULT_LFO_DEFINITION.shape, step: 0.001 },
  depth: { min: 0, max: 1, default: DEFAULT_LFO_DEFINITION.depth, step: 0.001 },
});

// ── rate ins ────────────────────────────────────────────────────────────────

/** The World's bodies an LFO can take its rate from. */
export const PLANET_RATE_INS = Object.freeze(['minimumCosmicLfo', 'stellarLuminosityLsun', 'frequencyCpd', 'mass'] as const);
export type PlanetRateIn = (typeof PLANET_RATE_INS)[number];
export const isPlanet = (rateIn: LfoRateIn): rateIn is PlanetRateIn => (PLANET_RATE_INS as readonly string[]).includes(rateIn);

/** A rate in as the menus show it: its name (English, and its i18n key) and its glyph. */
export interface RateInEntry {
  key: LfoRateIn;
  label: string;
  i18nKey: string;
  libIcon: IconName;
}

/** Every rate in, in the menu's order: the bodies, then Hz, then Beats. The one catalog of them. */
export const RATE_IN_CATALOG: readonly RateInEntry[] = Object.freeze([
  { key: 'minimumCosmicLfo', label: 'Cosmic LFO', i18nKey: 'lfoBank.rateIns.minimumCosmicLfo', libIcon: 'cosmic-lfo' },
  { key: 'stellarLuminosityLsun', label: 'Stellar Luminosity (L☉)', i18nKey: 'lfoBank.rateIns.stellarLuminosityLsun', libIcon: 'stellar-luminosity' },
  { key: 'frequencyCpd', label: 'Frequency (CPD)', i18nKey: 'lfoBank.rateIns.frequencyCpd', libIcon: 'frequency-cpd' },
  { key: 'mass', label: 'Mass', i18nKey: 'lfoBank.rateIns.mass', libIcon: 'mass' },
  { key: 'hz', label: 'Hz', i18nKey: 'lfoBank.rateIns.hz', libIcon: 'manual-frequency' },
  // A musical note, not a clock: the rate is a note value of the tempo, not seconds.
  { key: 'beats', label: 'Beats', i18nKey: 'lfoBank.rateIns.beats', libIcon: 'track-music' },
] satisfies RateInEntry[]);

/** The World's body values, in Hz folded into the LFO's range, keyed by body: only the ones it carries. */
export type BodyRates = Readonly<Partial<Record<PlanetRateIn, number>>>;

/**
 * The rate ins an LFO can take now, in the menu's order: Hz and Beats always, a body when the World
 * carries its value. `bodyRates` null: the World has not spoken yet, so nothing is ruled out.
 */
export function rateInsOf(bodyRates: BodyRates | null): LfoRateIn[] {
  return RATE_IN_CATALOG.map((entry) => entry.key).filter((key) => !isPlanet(key) || !bodyRates || typeof bodyRates[key] === 'number');
}

const finite = (value: unknown): number | null => {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** A body's raw value folded by octaves into the LFO's range (a 0 is the lowest rate); null when none. */
const bodyHz = (raw: unknown): number | null => {
  const value = finite(raw);
  if (value === null) return null;
  return value === 0 ? MIN_HZ : foldHz(value, MIN_HZ, MAX_HZ);
};

/**
 * The bodies' rates a World payload carries (`frequencySources`, or an older `exoplanetData`), each
 * folded into the LFO's range. Nothing is invented: a value the World does not carry is not offered.
 */
export function extractBodyRates(world: unknown): BodyRates | null {
  const w = (world && typeof world === 'object' ? world : {}) as Record<string, unknown>;
  const payload = (w.frequencySources ?? w.exoplanetData ?? null) as Record<string, unknown> | null;
  if (!payload || typeof payload !== 'object') return null;
  const rates: Partial<Record<PlanetRateIn, number>> = {};
  for (const key of PLANET_RATE_INS) {
    const hz = bodyHz(payload[key]);
    if (hz !== null) rates[key] = hz;
  }
  if (!Object.keys(rates).length) {
    const current = (payload.currentExoplanet ?? {}) as Record<string, unknown>;
    const hz = bodyHz(current.minimum_cosmic_lfo ?? current.minimumCosmicLfo);
    if (hz !== null) rates.minimumCosmicLfo = hz;
  }
  return rates;
}

// ── the definition ──────────────────────────────────────────────────────────

/** An LFO as the voice holds it: its parameters' values (indices where the parameter is one). */
export interface LfoValues {
  rateIn: LfoRateIn;
  hz: number;
  /** An index in `LFO_RATES`. */
  beats: number;
  octave: number;
  shape: number;
  depth: number;
}

const DEFAULT_BEATS = Math.max(0, LFO_RATES.findIndex((rate) => rate.id === DEFAULT_LFO_DEFINITION.beats));
export const DEFAULT_LFO_VALUES: Readonly<LfoValues> = Object.freeze({
  rateIn: DEFAULT_LFO_DEFINITION.rateIn,
  hz: DEFAULT_LFO_DEFINITION.hz,
  beats: DEFAULT_BEATS,
  octave: DEFAULT_LFO_DEFINITION.octave,
  shape: DEFAULT_LFO_DEFINITION.shape,
  depth: DEFAULT_LFO_DEFINITION.depth,
});

/** The rate in a stored index names (clamped). */
export const rateInOfIndex = (value: unknown): LfoRateIn =>
  LFO_RATE_INS[Math.max(0, Math.min(LFO_RATE_INS.length - 1, Math.round(Number(value) || 0)))];

/** An LFO from the rack: a Beats name the table does not know is its default. */
export function valuesOfRecord(record: LfoDefinitionRecord): LfoValues {
  const beats = LFO_RATES.findIndex((rate) => rate.id === record.beats);
  return { rateIn: record.rateIn, hz: record.hz, beats: beats >= 0 ? beats : DEFAULT_BEATS, octave: record.octave, shape: record.shape, depth: record.depth };
}

/** An LFO as the rack stores it. */
export function recordOfValues(values: LfoValues): LfoDefinitionRecord {
  return { rateIn: values.rateIn, hz: values.hz, beats: lfoRateName(values.beats), octave: Math.round(values.octave), shape: values.shape, depth: values.depth };
}

/** Each definition field's parameter value. */
export function fieldValue(values: LfoValues, field: LfoDefinitionField): number {
  switch (field) {
    case 'rate-in': return LFO_RATE_INS.indexOf(values.rateIn);
    case 'hz': return values.hz;
    case 'beats': return values.beats;
    case 'octave': return values.octave;
    case 'shape': return values.shape;
    case 'depth': return values.depth;
  }
}

/** One field written into an LFO's values (a parameter's value as the manager hands it). */
export function withField(values: LfoValues, field: LfoDefinitionField, value: number): LfoValues {
  switch (field) {
    case 'rate-in': return { ...values, rateIn: rateInOfIndex(value) };
    case 'hz': return { ...values, hz: value };
    case 'beats': return { ...values, beats: Math.round(value) };
    case 'octave': return { ...values, octave: Math.round(value) };
    case 'shape': return { ...values, shape: value };
    case 'depth': return { ...values, depth: value };
  }
}

/** The tempo a Beats rate runs against: quarter-note BPM, and the bar's length in quarter beats. */
export interface LfoTempo {
  bpm: number;
  beatsPerBar: number;
}

const clampHz = (hz: number) => Math.min(MAX_HZ, Math.max(MIN_HZ, Number.isFinite(hz) ? hz : MIN_HZ));

/**
 * The rate an LFO runs at, Hz. Hz: its Hz. Beats: one cycle per its rate's beats at the tempo, folded
 * by octaves into range (a 1/32 too fast to run is the same note an octave down, never clamped onto a
 * rate that is no division of the bar); no tempo yet, its Hz. A body: the body's value ×2 per octave,
 * folded; a body the World does not carry, its Hz.
 */
export function rateHz(values: LfoValues, bodyRates: BodyRates | null, tempo: LfoTempo | null): number {
  if (values.rateIn === 'beats') {
    const bpm = tempo?.bpm ?? NaN;
    if (Number.isFinite(bpm) && bpm > 0) {
      const raw = bpm / 60 / lfoRateBeats(values.beats, tempo?.beatsPerBar && tempo.beatsPerBar > 0 ? tempo.beatsPerBar : 4);
      return foldHz(raw, MIN_HZ, MAX_HZ) ?? clampHz(values.hz);
    }
    return clampHz(values.hz);
  }
  if (isPlanet(values.rateIn)) {
    const body = bodyRates?.[values.rateIn];
    if (typeof body === 'number') return worldHz(body, values.octave, MIN_HZ, MAX_HZ) ?? clampHz(values.hz);
  }
  return clampHz(values.hz);
}

/**
 * The nine LFOs as the modules' DSP reads them (`ps_synth.lib`, "The Orbiter's LFO bank"), by role
 * (`'<index>.<field>'`): synced or not, the rate it runs at free, its Beats index, Shape and Depth.
 */
export function audioValuesOf(lfos: readonly LfoValues[], bodyRates: BodyRates | null): Record<string, number> {
  const out: Record<string, number> = {};
  lfos.forEach((values, i) => {
    out[`${i}.sync`] = values.rateIn === 'beats' ? 1 : 0;
    // Free, the tempo plays no part: Hz, or a body at its octave.
    out[`${i}.hz`] = rateHz(values, bodyRates, null);
    out[`${i}.beats`] = Math.max(0, Math.min(LFO_RATES.length - 1, Math.round(values.beats)));
    out[`${i}.shape`] = Math.max(0, Math.min(1, values.shape));
    out[`${i}.depth`] = Math.max(0, Math.min(1, values.depth));
  });
  return out;
}

/** The octaves a body's rate can step to from `base` without leaving the range (and ±15 at most). */
export function octaveRange(base: number): { lowest: number; highest: number } {
  if (!(base > 0)) return { lowest: 0, highest: 0 };
  return {
    lowest: Math.max(-LFO_MAX_OCTAVES, Math.min(0, Math.ceil(Math.log2(MIN_HZ / base) - 1e-9))),
    highest: Math.min(LFO_MAX_OCTAVES, Math.max(0, Math.floor(Math.log2(MAX_HZ / base) + 1e-9))),
  };
}

/**
 * What a ×½ (`step` −1) or ×2 (+1) writes: on a body the World carries, its octave, kept where the
 * rate stays in range (past an end a step would fold back onto a rate already reached); on Hz (or a
 * body the World lacks, which runs on Hz) the Hz itself, folded. A Beats rate is picked from its list:
 * nothing. Null when nothing changes.
 */
export function kickWrite(values: LfoValues, step: -1 | 1, bodyRates: BodyRates | null): { field: 'octave' | 'hz'; value: number } | null {
  if (values.rateIn === 'beats') return null;
  const body = isPlanet(values.rateIn) ? bodyRates?.[values.rateIn] : undefined;
  if (typeof body === 'number') {
    const { lowest, highest } = octaveRange(body);
    const next = Math.max(lowest, Math.min(highest, Math.round(values.octave) + step));
    return next === values.octave ? null : { field: 'octave', value: next };
  }
  const hz = foldHz(clampHz(values.hz) * 2 ** step, MIN_HZ, MAX_HZ);
  return hz === null || hz === values.hz ? null : { field: 'hz', value: hz };
}

/**
 * What picking another rate in writes, in order: to Hz, the rate heard now becomes the Hz (the LFO goes
 * on at the same speed, and the knob starts there); to a body, its octave back to the body's own value;
 * then the rate in itself.
 */
export function rateInWrites(values: LfoValues, next: LfoRateIn, heardHz: number): Array<[LfoDefinitionField, number]> {
  if (next === values.rateIn) return [];
  const writes: Array<[LfoDefinitionField, number]> = [];
  if (next === 'hz') writes.push(['hz', clampHz(heardHz)]);
  else if (isPlanet(next) && values.octave !== 0) writes.push(['octave', 0]);
  writes.push(['rate-in', LFO_RATE_INS.indexOf(next)]);
  return writes;
}

// ── hints ───────────────────────────────────────────────────────────────────

/** What each control says when asked (the panel's tooltips): written once, here. */
export const LFO_HINTS = Object.freeze({
  on: "Lets this axis's LFO move it, or hands the axis back.",
  offset: 'The value the LFO swings this axis around: the middle at the top, lower or higher to move the lower or upper values.',
  depth: "How far the LFO swings: shared by everything that reads this LFO.",
  shape: 'Sine, triangle, ramp up, square, ramp down, random, and the blends between: shared by everything that reads this LFO.',
  rateIn: "Where the LFO's rate comes from: a body of this World, Hz, or the tempo.",
  hz: "The LFO's rate in Hz, shared by everything that reads it. An axis moves its sounds up to about 2 Hz; for a faster LFO on a sound, pick it in the module's own LFO input.",
  beats: "The LFO's rate as a note value of the tempo, shared by everything that reads it.",
  octave: "The body's rate an octave slower (×½) or faster (×2).",
});
