// An Orbiter made on the old engine, as a rack record: its last release's session (schema 1, one deck
// of three dimensions, one old effect per axis) converted into the modules, mappings and look the
// rack carries now, with the Moon and Star a new Orbiter starts with. Pure; see legacyEffects.ts for
// the old effects and what each becomes. It won't sound the same: each axis keeps what it moved, on
// the new module's own ranges, and the report says what each Orbiter kept and dropped.

import {
  AXIS_KEYS, DIMENSION_IDS, LOOK_COLORS, MAX_VISUAL_RACK_LENGTH, RACK_SCHEMA_VERSION, RING_SLOT, AUDIO_PLAYER_SLOT, WORLD_DIMENSION_KEYS,
  type AxisKey, type Curve, type DimensionId, type LookColor, type LookFont,
} from './constants';
import { LEGACY_EFFECTS, LEGACY_EFFECT_ALIASES, LEGACY_GRANULAR, LEGACY_TEMPO_EFFECT, legacyTempoPreset } from './legacyEffects';
import { normalizeRack } from './normalize';
import { finite, isPlainObject, type Json } from './guards';
import type { AxisMapping, LookPanel, ParamValues, RackLook, RackRecord, VisualSlot } from './types';


/** The schema the old engine saved. */
export const LEGACY_SESSION_SCHEMA_VERSION = 1;

/** A mapping's shape: `min → equilibrium → max`, a curve each side. */
export interface MappingShape { min: number; equilibrium: number; max: number; curveLow: Curve; curveHigh: Curve }

/** What the converter asks of the module catalogue (the caller's, so this folder imports none). */
export interface LegacyCatalog {
  /** The version a new slot of this module gets. */
  version(moduleId: string): string | null;
  /** A number parameter's range and default, or null for one it doesn't have. */
  param(moduleId: string, key: string): { min: number; max: number; default: number } | null;
  /** Where a new axis mapping of this parameter starts, given the slot's values (its options). */
  suggest(moduleId: string, key: string, params: ParamValues): MappingShape | null;
  /** The parameters an axis may map, in the module's order, among those shown at the slot's values. */
  mappable(moduleId: string, params: ParamValues): string[];
  /**
   * The visual module a sound module suggests (the Studio's Auto visuals), or null: `embedded` for one
   * that draws its instrument (the Grain disk), `react` its designed React.
   */
  visualFor(moduleId: string): { moduleId: string; version: string | null; embedded: boolean; react?: number } | null;
  /** Where a new axis mapping of a visual module's knob starts. */
  visualSuggest(moduleId: string, key: string): MappingShape | null;
}

/** What became of one old axis. */
export interface LegacyAxisReport {
  /** Where it was on the old deck. */
  dimension: DimensionId;
  axis: AxisKey;
  /** The old effect and preset (`tone.chorus/deep`), or null for an empty axis. */
  from: string | null;
  /** The new module it drives, or null when nothing carried over. */
  to: string | null;
  /** The new parameters it drives. */
  mapped: string[];
  /** Old parameters with no counterpart, or the whole effect when it has none. */
  dropped: string[];
  /** Approximate matches, values clamped, axes moved to another dimension. */
  notes: string[];
}

/** A knob the old Orbiter left empty, given to its dimension's Ring (the sound is untouched). */
export interface LegacyFilledKnob {
  dimension: DimensionId;
  axis: AxisKey;
  /** The sound module it moves, one of the dimension's own. */
  module: string;
  /** The parameter it moves. */
  parameter: string;
}

export interface LegacyReport {
  axes: LegacyAxisReport[];
  /** Knobs left empty by the old Orbiter, now driving another parameter: a release needs every knob driving something. */
  filled: LegacyFilledKnob[];
  /** World dimensions switched off because nothing was left for them. */
  off: DimensionId[];
}

export interface LegacyConversion {
  record: RackRecord;
  report: LegacyReport;
}

/** Is this an old-engine session (the shape the converter reads)? */
export function isLegacySession(session: unknown): session is Json {
  return isPlainObject(session) && session.schemaVersion === LEGACY_SESSION_SCHEMA_VERSION && isPlainObject(session.stacks);
}

/** The deck the old engine played: the picked stack, else the first. */
function legacyDeck(session: Json): Json | null {
  const stacks = session.stacks as Json;
  const pick = isPlainObject(session.selection) ? session.selection.activeStackId : undefined;
  const id = typeof pick === 'string' && isPlainObject(stacks[pick]) ? pick : Object.keys(stacks)[0];
  const deck = id === undefined ? null : stacks[id];
  return isPlainObject(deck) && isPlainObject(deck.dimensions) ? deck.dimensions : null;
}

interface OldModule { effectId: string; presetId: string; range: { min: number; equilibrium: number; max: number } }

/** The modules an axis held after its first (the old engine played one; the report lists the rest). */
function extraModules(axis: unknown): string[] {
  const modules = isPlainObject(axis) && Array.isArray(axis.modules) ? axis.modules.slice(1) : [];
  return modules.flatMap((module) => (isPlainObject(module) && typeof module.effectId === 'string' ? [`${module.effectId}/${String(module.moduleId)}`] : []));
}

/** The range the old engine gave a module stored without one. */
const OLD_DEFAULT_RANGE = Object.freeze({ min: -100, max: 100 });

/**
 * An axis's module as stored, or null for an empty one. Its range as the old engine read it: a
 * missing end is the default range's, the rest is `equilibrium`, else `init`, else the middle.
 */
function oldModule(axis: unknown): OldModule | null {
  const module = isPlainObject(axis) && Array.isArray(axis.modules) ? axis.modules[0] : null;
  if (!isPlainObject(module) || typeof module.effectId !== 'string' || typeof module.moduleId !== 'string') return null;
  const range = isPlainObject(module.range) ? module.range : {};
  const min = finite(range.min) ? range.min : OLD_DEFAULT_RANGE.min;
  const max = finite(range.max) ? range.max : OLD_DEFAULT_RANGE.max;
  const rest = [range.equilibrium, range.init].find(finite);
  return { effectId: LEGACY_EFFECT_ALIASES[module.effectId] ?? module.effectId, presetId: module.moduleId, range: { min, equilibrium: rest ?? (min + max) / 2, max } };
}

/** An old effect that becomes a module of its own dimension (not the head's tempo or grains). */
const ownModule = (old: OldModule | null) => Boolean(old && LEGACY_EFFECTS[old.effectId]?.presets[old.presetId]);

type Slot = { slotId: string; moduleId: string; moduleVersion: string | null; params: ParamValues };

/** The Ring's widest swing (×). */
const RING_MAX_AMPLITUDE = 10;

/** A visual module's Amount (every one has it). */
const AMOUNT = 'amount';

/**
 * The Ring an old dimension drew: its own colour, swing and size (`ringAmplitudeMultiplier`,
 * `ringRadiusMultiplier`, ×, the new Ring's scale), or null when it was off. A colour it doesn't have
 * is the look's.
 */
function oldRing(design: unknown, fallbackColor: string | undefined): ParamValues | null {
  const source = isPlainObject(design) ? design : {};
  if (source.ringEnabled === false) return null;
  const clamp = (value: unknown, max: number) => (finite(value) ? Math.min(max, Math.max(0, value)) : 1);
  const color = typeof source.ringColor === 'string' && source.ringColor.trim() ? source.ringColor.trim() : fallbackColor;
  return { amplitude: clamp(source.ringAmplitudeMultiplier, RING_MAX_AMPLITUDE), radius: clamp(source.ringRadiusMultiplier, 5), ...(color ? { color } : {}) };
}

/**
 * Convert an old-engine session. `look`: the look it showed (`lookFromLegacy` of the release, as the
 * Studio reads an Orbiter with no rack). Returns null for anything that is not an old session.
 */
export function convertLegacySession(session: unknown, look: LegacyLook, catalog: LegacyCatalog): LegacyConversion | null {
  if (!isLegacySession(session)) return null;
  const deck = legacyDeck(session);
  if (!deck) return null;
  const report: LegacyReport = { axes: [], filled: [], off: [] };
  const oldAxes = DIMENSION_IDS.map((_, d) => {
    const dimension = deck[WORLD_DIMENSION_KEYS[d]];
    const axes = isPlainObject(dimension) && isPlainObject(dimension.axes) ? dimension.axes : {};
    return AXIS_KEYS.map((axis) => axes[axis]);
  });
  const olds = oldAxes.map((axes) => axes.map(oldModule));

  // Where each old dimension's modules go: World I stays (it holds the head); an old dimension left
  // with no module of its own (its axes empty, dropped or folded onto World I) gives its place to the
  // next, so no dimension in the middle stands idle. The rest are switched off.
  const used = DIMENSION_IDS.map((_, d) => d === 0 || olds[d].some(ownModule));
  const place = used.map((_, d) => used.slice(0, d + 1).filter(Boolean).length - 1);
  const count = used.filter(Boolean).length;
  for (let d = count; d < DIMENSION_IDS.length; d += 1) report.off.push(DIMENSION_IDS[d]);

  const fit = (moduleId: string, key: string, value: number, notes: string[]): number => {
    const param = catalog.param(moduleId, key);
    const clamped = param ? Math.min(param.max, Math.max(param.min, value)) : value;
    if (param && Math.abs(clamped - value) > 1e-9 * Math.max(1, Math.abs(value))) {
      const note = `${key} clamped to ${param.min} … ${param.max}`;
      if (!notes.includes(note)) notes.push(note);
    }
    return Math.round(clamped * 1000) / 1000;
  };
  const mapping = (module: string, parameter: string, shape: MappingShape): AxisMapping => ({ module, parameter, ...shape });
  const lin = (min: number, equilibrium: number, max: number): MappingShape => ({ min, equilibrium, max, curveLow: 'lin', curveHigh: 'lin' });

  // World I's head: the audio player, or Granular when the old granular engine ran on the track.
  const granular = olds.flat().some((module) => module?.effectId === LEGACY_GRANULAR.effectId);
  const headId = 'world.I.sound.1';
  const head: Slot = granular
    ? { slotId: headId, moduleId: LEGACY_GRANULAR.moduleId, moduleVersion: catalog.version(LEGACY_GRANULAR.moduleId), params: {} }
    : { slotId: headId, ...AUDIO_PLAYER_SLOT, params: {} };
  const slots: Slot[][] = DIMENSION_IDS.map((_, d) => (d === 0 ? [head] : []));
  const axes: Record<AxisKey, AxisMapping[]>[] = DIMENSION_IDS.map(() => ({ x: [], y: [], z: [] }));
  /** A head mapping, unless another axis already drives that parameter (an axis claims it once). */
  const headMapping = (axis: AxisKey, key: string, shape: MappingShape): boolean => {
    if (AXIS_KEYS.some((other) => axes[0][other].some((m) => m.module === headId && m.parameter === key))) return false;
    axes[0][axis].push(mapping(headId, key, shape));
    return true;
  };

  DIMENSION_IDS.forEach((id, d) => AXIS_KEYS.forEach((axis, a) => {
    const old = olds[d][a];
    const entry: LegacyAxisReport = { dimension: id, axis, from: old && `${old.effectId}/${old.presetId}`, to: null, mapped: [], dropped: extraModules(oldAxes[d][a]), notes: [] };
    report.axes.push(entry);
    if (!old) return;

    // Tempo & Pitch: the head's Speed (or Pitch) on this axis of World I, on its old range.
    if (old.effectId === LEGACY_TEMPO_EFFECT) {
      const preset = legacyTempoPreset(old.presetId);
      if (!preset || id !== 'I') { entry.dropped.push(`${old.effectId}/${old.presetId}`); return; }
      const [min, equilibrium, max] = [old.range.min, old.range.equilibrium, old.range.max].map((v) => fit(head.moduleId, preset.key, preset.value(v), entry.notes));
      head.params.stretch = preset.stretch;
      head.params[preset.key] = equilibrium;
      if (min !== equilibrium || max !== equilibrium) {
        if (headMapping(axis, preset.key, lin(min, equilibrium, max))) entry.mapped.push(preset.key);
        else entry.dropped.push(`${preset.key} (another axis drives it)`);
      }
      if (preset.approximate) entry.notes.push('approximate');
      entry.to = head.moduleId;
      return;
    }

    // Granular: an aspect of World I's Granular, on World I's axis of the same letter. Its Mix stays
    // at the instrument's default (grains are heard whatever the aspect), and the first aspect's axis
    // also moves it from none to all of them.
    if (old.effectId === LEGACY_GRANULAR.effectId) {
      const key = LEGACY_GRANULAR.presets[old.presetId];
      if (!key) { entry.dropped.push(`${old.effectId}/${old.presetId}`); return; }
      if (id !== 'I') entry.notes.push(`folded onto World I ${axis.toUpperCase()}`);
      entry.to = head.moduleId;
      const mix = catalog.param(head.moduleId, 'mix');
      if (mix && !('mix' in head.params)) {
        head.params.mix = mix.default;
        if (headMapping(axis, 'mix', lin(mix.min, mix.default, mix.max))) entry.mapped.push('mix');
      }
      const shape = catalog.suggest(head.moduleId, key, head.params);
      if (shape && headMapping(axis, key, shape)) {
        head.params[key] = shape.equilibrium;
        entry.mapped.push(key);
      } else {
        entry.dropped.push(`${key} (${shape ? 'another axis drives it' : 'no such parameter'})`);
      }
      return;
    }

    const effect = LEGACY_EFFECTS[old.effectId];
    const preset = effect?.presets[old.presetId];
    if (!effect || !preset) { entry.dropped.push(`${old.effectId}/${old.presetId}`); return; }
    const to = place[d];
    const target = DIMENSION_IDS[to];
    if (to !== d) entry.notes.push(`moved to World ${target}`);
    const slotId = `world.${target}.sound.${slots[to].length + 1}`;
    const params: ParamValues = {};
    for (const [key, value] of Object.entries(effect.statics(preset.fixed ?? {}))) {
      params[key] = typeof value === 'number' ? fit(effect.moduleId, key, value, entry.notes) : value;
    }
    for (const param of preset.moves) {
      const key = effect.params[param];
      const shape = key ? catalog.suggest(effect.moduleId, key, params) : null;
      if (!key || !shape) { entry.dropped.push(param); continue; }
      params[key] = shape.equilibrium;
      axes[to][axis].push(mapping(slotId, key, shape));
      entry.mapped.push(key);
    }
    if (effect.approximate) entry.notes.push('approximate');
    slots[to].push({ slotId, moduleId: effect.moduleId, moduleVersion: catalog.version(effect.moduleId), params });
    entry.to = effect.moduleId;
  }));

  // A release needs every knob of a dimension that is on driving something. A knob the old Orbiter left
  // empty (or whose effect carried nothing over) takes a parameter of its dimension's own modules that no
  // axis drives yet, in rack order, on its designed mapping. The head comes last (it moves the whole
  // track). Never a visual knob: it would move nothing you hear. A knob nothing is left for stays empty,
  // and the release gate holds it back. Before the visual side, so the Ring follows the knobs it fills.
  for (let d = 0; d < count; d += 1) {
    const id = DIMENSION_IDS[d];
    const taken = new Set(AXIS_KEYS.flatMap((axis) => axes[d][axis].map((m) => `${m.module}|${m.parameter}`)));
    const queue = (slot: Slot) => ({ slot, keys: catalog.mappable(slot.moduleId, slot.params).filter((key) => !taken.has(`${slot.slotId}|${key}`)) });
    const queues = [...slots[d].filter((slot) => slot.slotId !== headId), ...slots[d].filter((slot) => slot.slotId === headId)].map(queue);
    // Its designed mapping as the module suggests it, the module set to its centre (as every old axis
    // carried over is); none when the mapping can't move it.
    const next = () => {
      for (const { slot, keys } of queues) {
        while (keys.length) {
          const key = keys.shift()!;
          const shape = catalog.suggest(slot.moduleId, key, slot.params);
          if (!shape || (shape.min === shape.equilibrium && shape.max === shape.equilibrium)) continue;
          return { slot, key, shape };
        }
      }
      return null;
    };
    for (const axis of AXIS_KEYS) {
      if (axes[d][axis].length) continue;
      const pick = next();
      if (!pick) continue;
      pick.slot.params[pick.key] = pick.shape.equilibrium;
      axes[d][axis].push(mapping(pick.slot.slotId, pick.key, pick.shape));
      report.filled.push({ dimension: id, axis, module: pick.slot.moduleId, parameter: pick.key });
    }
  }

  // The visual side, as the Studio builds it: each dimension's Ring as the old dimension whose modules
  // it now holds drew it, reacting to the World's sound, its Amplitude on the dimension's first axis
  // that drives sound; then each sound module's suggested visual module (Auto visuals: a crusher's Lo-fi,
  // Granular's Grain disk; the backfill's catalogue leaves out Reverb's Blur), its Amount on the axis
  // that drives that module, at 0 at rest.
  const visuals: VisualSlot[][] = DIMENSION_IDS.map((id, d) => {
    // A dimension switched off has nothing to show.
    if (d >= count) return [];
    const old = deck[WORLD_DIMENSION_KEYS[place.indexOf(d)]];
    const rack: VisualSlot[] = [];
    const nextId = () => `world.${id}.visual.${rack.length + 1}`;
    const firstAxis = (module?: string) => AXIS_KEYS.find((axis) => axes[d][axis].some((m) => module === undefined || m.module === module));
    const ring = oldRing(isPlainObject(old) ? old.design : null, look.ringColor);
    if (ring) {
      const slot: VisualSlot = { slotId: nextId(), ...RING_SLOT, on: true, params: ring, input: 'world' };
      rack.push(slot);
      const axis = firstAxis();
      const shape = catalog.visualSuggest(RING_SLOT.moduleId, 'amplitude');
      const amplitude = Number(ring.amplitude);
      if (axis && shape) {
        // Its designed sweep, scaled from the swing it rests at: a wide old swing still has room to grow.
        const max = Math.min(RING_MAX_AMPLITUDE, Math.max(shape.max, (amplitude * shape.max) / (shape.equilibrium || 1)));
        axes[d][axis].push(mapping(slot.slotId, 'amplitude', { ...shape, equilibrium: amplitude, max }));
      }
    }
    for (const sound of slots[d]) {
      const suggested = catalog.visualFor(sound.moduleId);
      if (!suggested) continue;
      if (!suggested.embedded && rack.filter((v) => v.link === undefined).length >= MAX_VISUAL_RACK_LENGTH) continue;
      const slot: VisualSlot = {
        slotId: nextId(), moduleId: suggested.moduleId, moduleVersion: suggested.version, on: true, params: {}, suggestedBy: sound.slotId,
        ...(suggested.embedded ? { link: sound.slotId } : { input: 'world' as const, ...(suggested.react ? { react: suggested.react } : {}) }),
      };
      rack.push(slot);
      // Like its sound, nothing shows at rest: half its designed reach one way, all of it the other.
      const axis = firstAxis(sound.slotId);
      const shape = catalog.visualSuggest(suggested.moduleId, AMOUNT);
      if (axis && shape) {
        slot.params[AMOUNT] = 0;
        axes[d][axis].push(mapping(slot.slotId, AMOUNT, lin(shape.max / 2, 0, shape.max)));
      }
    }
    return rack;
  });

  const world = DIMENSION_IDS.map((id, d) => ({
    id,
    enabled: d < count,
    sound: { rack: slots[d] },
    visual: { rack: visuals[d] },
    axes: Object.fromEntries(AXIS_KEYS.map((axis) => [axis, { mappings: axes[d][axis] }])),
  }));

  const record = normalizeRack({
    schemaVersion: RACK_SCHEMA_VERSION,
    look: { panel: look.panel },
    bodies: {
      // The old dimensions ran in series: I → II → III.
      world: { dimensions: world, routing: { stages: world.filter((d) => d.enabled).map((d) => [d.id]) } },
      // The World alone, as a new Orbiter starts: the author adds a Moon or a Star.
      moon: null,
      star: null,
    },
  });
  return record && { record, report };
}

// ---------------------------------------------------------------------------------------------
// The look an old-engine Orbiter showed
// ---------------------------------------------------------------------------------------------

/**
 * The look as an Orbiter showed it before the record carried one: the classic editor's design (its
 * stacks, `legacyStacksDesign`) when there is one, else the release's `orbiterColors` (color1/2/3) and
 * `orbiterDesign` (its body font).
 */
export interface LegacyLookSources {
  design?: Json | null;
  orbiterColors?: Json | null;
  orbiterDesign?: Json | null;
}

/** What a theme sets, for telling the look's own values from the ones that follow the theme. */
export interface LegacyLookThemes {
  /** A theme's colours and fonts (font ids); null asks for the default theme. Undefined: unknown id. */
  theme(id: string | null): { colors: Partial<Record<LookColor, string>>; fonts: Partial<Record<LookFont, string>> } | undefined;
  /** The font catalog id of a CSS font family, if one matches. */
  fontId(family: string): string | undefined;
}

/** The Orbiter's title face before looks had fonts: the I / II / III numerals were always Orbit. */
export const LEGACY_TITLE_FONT = 'orbit';

/** The look an old-engine Orbiter showed: its Panel, and the colour its Ring drew in. */
export type LegacyLook = RackLook & { ringColor?: string };

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** `#ABC`, `#aabbcc` and ` #AABBCC ` are one colour. */
function sameColor(a: string, b: string | undefined): boolean {
  if (!b) return false;
  const canon = (value: string) => {
    const v = value.trim().toLowerCase();
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v);
    return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : v;
  };
  return canon(a) === canon(b);
}

/**
 * The look an old-engine Orbiter showed, stored as a look. The theme id is kept when there is
 * one; a colour or font is stored as the look's own only where it differs from that theme (all of
 * them, without `themes` or a theme). The title font was Orbit whatever the theme said, so it is
 * stored when the theme's (or the default theme's) differs. `ringColor`: the second colour, for a
 * dimension whose design names no Ring colour of its own (see `oldRing`).
 */
export function lookFromLegacy(sources: LegacyLookSources, themes?: LegacyLookThemes): LegacyLook {
  const design = isPlainObject(sources.design) ? sources.design : null;
  const colors = isPlainObject(sources.orbiterColors) ? sources.orbiterColors : {};
  const meta = design ?? (isPlainObject(sources.orbiterDesign) ? sources.orbiterDesign : {});
  const theme = design ? text(design.themeId) : null;
  const given: Record<LookColor, string | null> = design
    ? { primary: text(design.colorPrimary), secondary: text(design.colorSecondary), highlight: text(design.colorC) }
    : { primary: text(colors.color1), secondary: text(colors.color2), highlight: text(colors.color3) };
  const family = text(meta.fontFamily);
  const body = text(meta.fontId) ?? (family ? themes?.fontId(family) ?? null : null);
  // Only a theme the record named was followed; without one every value it had was its own.
  const named = theme ? themes?.theme(theme) : undefined;
  const panel: LookPanel = { theme, colors: {}, fonts: {} };
  for (const key of LOOK_COLORS) {
    const value = given[key];
    if (value && !sameColor(value, named?.colors[key])) panel.colors[key] = value;
  }
  if (body && body !== named?.fonts.body) panel.fonts.body = body;
  if ((theme ? named : themes?.theme(null))?.fonts.title !== LEGACY_TITLE_FONT) panel.fonts.title = LEGACY_TITLE_FONT;
  // The World's ring drew in the Orbiter's second colour whenever it had one: it keeps it as its own.
  const ringColor = given.secondary;
  return { panel, ...(ringColor ? { ringColor } : {}) };
}

/**
 * The classic editor's design: its picked stack (else the first), and in it the picked dimension
 * (else World I, else the first) — the one the Orbiter applied.
 */
export function legacyStacksDesign(stacks: unknown, selection: unknown = null): Json | null {
  if (!isPlainObject(stacks)) return null;
  const pick = isPlainObject(selection) ? selection : {};
  const stackIds = Object.keys(stacks);
  const stackId = typeof pick.activeStackId === 'string' && isPlainObject(stacks[pick.activeStackId]) ? pick.activeStackId : stackIds[0];
  const stack = stackId === undefined ? null : stacks[stackId];
  const dimensions = isPlainObject(stack) && isPlainObject(stack.dimensions) ? stack.dimensions : null;
  if (!dimensions) return null;
  const ids = Object.keys(dimensions);
  const dimensionId = typeof pick.activeDimensionId === 'string' && dimensions[pick.activeDimensionId]
    ? pick.activeDimensionId
    : (ids.find((id) => id === WORLD_DIMENSION_KEYS[0]) ?? ids[0]);
  const dimension = dimensionId === undefined ? null : dimensions[dimensionId];
  return isPlainObject(dimension) && isPlainObject(dimension.design) ? { ...dimension.design } : null;
}
