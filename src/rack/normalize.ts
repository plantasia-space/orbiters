// Rack description — normalizer. Pure; see constants.ts.
//
// normalizeRack() is LENIENT about structure and STRICT about output: whatever comes in, what comes
// out is canonical — fixed key order, sorted params, no unknown keys, no dangling references — so
// JSON.stringify(normalizeRack(x)) is a stable identity (the compiled-DSP artifact cache key hashes
// it). It is idempotent. It never invents module choices or parameter values, with one
// exception that is no choice: every World and Moon dimension's rack ends with its one Channel (added
// when missing, moved last, extras and any in the Star dropped). It never judges legality: an empty rack stays empty, a double-claimed parameter stays double-claimed.
// validateRack() says what is wrong; the edit surface refuses illegal moves before they are written.

import {
  RACK_SCHEMA_VERSION,
  BODY_KEYS,
  DIMENSION_IDS,
  AXIS_KEYS,
  CURVES,
  DEFAULT_CURVE,
  LOOK_COLORS,
  LOOK_FONTS,
  PANEL_SHOWS,
  NAME_MAX_LENGTH,
  MAX_TOGGLE_LINES,
  CHANNEL_SLOT,
  isChannel,
  STAR_MIXER_PARAMS,
  isMoonMixerParam,
  VISUAL_INPUTS,
  GRAIN_DISK_ID,
  isOneOf,
  isVisualSlotId,
  visualScope,
  LFO_IDS,
  LFO_RATE_INS,
  LFO_HZ_MIN,
  LFO_HZ_MAX,
  LFO_MAX_OCTAVES,
  LFO_BEATS_MAX_LENGTH,
  DEFAULT_LFO_DEFINITION,
  DEFAULT_LFO_OFFSET,
  PLAY_PITCH_CLASSES,
  PLAY_SCALE_ID,
  PLAY_LAUNCH_GRID_NAME,
  type DimensionId,
  type AxisKey,
  type LfoId,
} from './constants';
import type {
  AxisLfoRecord, AxisMapping, LfoDefinitionRecord, DevicePanel, DimensionLook, DimensionVisual, DomainRack, LookPanel, MoonBody, ParamValues, RackAxis, RackBody, RackDimension,
  RackLook, RackPlay, RackRecord, RackSlot, RackToggle, RackToggleLine, SlotPreset, StarBody, ToggleMapping, VisualSlot,
} from './types';
import { dimensionRefs, fixedTargetTests, isReservedTarget, type FixedTargetTests } from './targets';
import { normalizeSlotPattern } from './slotPattern';
import { isDefaultClipSet, normalizeClipSet } from './clipSet';
import { clampTo, isNonEmptyString, isPlainObject, type Json } from './guards';
import { arrangePanels, panelSlots } from './panels';

/** Does a mapping name something the dimension's axes may reach? */
type TargetTest = (mapping: AxisMapping) => boolean;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** True when the payload claims to be a record of this schema (whatever its content). */
function isCurrentRack(payload: unknown): payload is Json {
  return isPlainObject(payload) && payload.schemaVersion === RACK_SCHEMA_VERSION;
}

/**
 * Canonicalize a record of this schema. Returns null for anything else — an older schema has no reader
 * (the Orbiters made before it were converted once, see legacy.ts), and a NEWER one must never be
 * silently rewritten as this one.
 */
export function normalizeRack(payload: unknown): RackRecord | null {
  if (!isCurrentRack(payload)) return null;
  const bodies = isPlainObject(payload.bodies) ? payload.bodies : {};
  const slotIds = new SlotIdAllocator(bodies);

  const world = normalizeBody(bodies.world, slotIds, 'world', fixedTargetTests('world'), { headFirst: true });
  const moonSource = bodies.moon;
  const moon: MoonBody | null = isPlainObject(moonSource) ? normalizeBody(moonSource, slotIds, 'moon', fixedTargetTests('moon')) : null;

  // The Star's axes reach its own racks like any body, plus the mixer and the other bodies' axes.
  const targetBodies: Record<'world' | 'moon', RackBody | null> = { world, moon };
  // No Star (`null`: an Orbiter whose author never added one) stays none; one saved before the Star
  // could be left out (no field) gets an empty one.
  const starSource = isPlainObject(bodies.star) ? bodies.star : bodies.star === null ? null : {};
  const star: StarBody | null = starSource && normalizeBody(starSource, slotIds, 'star', fixedTargetTests('star', targetBodies), { headAlone: true });
  // The Main mix is the Orbiter's; a draft saved while it lived in the Star (`star.mixer`) gives its values once.
  // The Moon's values go with the Moon: a Solo left on for a Moon that is gone would silence the World.
  const legacyMixer = isPlainObject(bodies.star) && isPlainObject(bodies.star.mixer) && isPlainObject(bodies.star.mixer.params) ? bodies.star.mixer.params : {};
  const mixerSource = isPlainObject(payload.mixer) && isPlainObject(payload.mixer.params) ? payload.mixer.params : {};
  const mixerKeys = moon ? STAR_MIXER_PARAMS : STAR_MIXER_PARAMS.filter((key) => !isMoonMixerParam(key));

  const lfos = normalizeLfos(payload.lfos);
  const play = normalizePlay(payload.play);
  return {
    schemaVersion: RACK_SCHEMA_VERSION,
    look: normalizeLook(payload.look),
    ...(lfos ? { lfos } : {}),
    mixer: { params: normalizeParams({ ...legacyMixer, ...mixerSource }, mixerKeys) },
    ...(play ? { play } : {}),
    bodies: { world, moon, star },
  };
}

// ---------------------------------------------------------------------------------------------
// What the Orbiter plays in — sparse: a value its author never set is not stored
// ---------------------------------------------------------------------------------------------

/** The key, scale, tempo and launch grid as stored, each kept only when usable; null when none is. */
export function normalizePlay(play: unknown): RackPlay | null {
  if (!isPlainObject(play)) return null;
  const out: RackPlay = {};
  const { tonality, tempo, launchGrid } = play;
  if (isPlainObject(tonality) && Number.isInteger(tonality.root) && (tonality.root as number) >= 0 && (tonality.root as number) < PLAY_PITCH_CLASSES) {
    // A scale id this build may not know is kept as it was saved: whoever plays it reads one it does
    // not know as none, as for any other tonality (sync/tonality.ts).
    const scale = typeof tonality.scale === 'string' && PLAY_SCALE_ID.test(tonality.scale) ? tonality.scale : null;
    out.tonality = { root: tonality.root as number, scale };
  }
  // Any tempo: the deck plays it within the transport's range (sync/tempoRange.ts), the one owner of it.
  if (isFiniteNumber(tempo) && tempo > 0) out.tempo = tempo;
  if (typeof launchGrid === 'string' && PLAY_LAUNCH_GRID_NAME.test(launchGrid)) out.launchGrid = launchGrid;
  return Object.keys(out).length ? out : null;
}

// ---------------------------------------------------------------------------------------------
// The LFO bank — nine definitions, sparse: an LFO at its default is not stored
// ---------------------------------------------------------------------------------------------

const DEFINITION_KEYS = Object.keys(DEFAULT_LFO_DEFINITION) as (keyof LfoDefinitionRecord)[];

/** One LFO as stored: every field in range (a field missing or unusable is its default). */
function normalizeLfo(source: Json): LfoDefinitionRecord {
  const d = DEFAULT_LFO_DEFINITION;
  const beats = typeof source.beats === 'string' ? source.beats.trim() : '';
  return {
    rateIn: isOneOf(LFO_RATE_INS, source.rateIn) ? source.rateIn : d.rateIn,
    hz: isFiniteNumber(source.hz) ? Math.min(LFO_HZ_MAX, Math.max(LFO_HZ_MIN, source.hz)) : d.hz,
    beats: beats && beats.length <= LFO_BEATS_MAX_LENGTH ? beats : d.beats,
    octave: isFiniteNumber(source.octave) ? Math.min(LFO_MAX_OCTAVES, Math.max(-LFO_MAX_OCTAVES, Math.round(source.octave))) : d.octave,
    shape: isFiniteNumber(source.shape) ? clamp01(source.shape) : d.shape,
    depth: isFiniteNumber(source.depth) ? clamp01(source.depth) : d.depth,
  };
}

/** The bank, in LFO order, with only the LFOs that differ from the default; null when none does. */
function normalizeLfos(lfos: unknown): Partial<Record<LfoId, LfoDefinitionRecord>> | null {
  if (!isPlainObject(lfos)) return null;
  const out: Partial<Record<LfoId, LfoDefinitionRecord>> = {};
  for (const id of LFO_IDS) {
    const source = lfos[id];
    if (!isPlainObject(source)) continue;
    const lfo = normalizeLfo(source);
    if (DEFINITION_KEYS.some((key) => lfo[key] !== DEFAULT_LFO_DEFINITION[key])) out[id] = lfo;
  }
  return Object.keys(out).length ? out : null;
}

/** A World axis's connection to its own LFO; null when it is at rest (or not a connection at all). */
function normalizeAxisLfo(lfo: unknown): AxisLfoRecord | null {
  if (!isPlainObject(lfo)) return null;
  const offset = isFiniteNumber(lfo.offset) ? clamp01(lfo.offset) : DEFAULT_LFO_OFFSET;
  return offset === DEFAULT_LFO_OFFSET ? null : { offset };
}

// ---------------------------------------------------------------------------------------------
// Look — the Panel (theme, own colours and fonts)
// ---------------------------------------------------------------------------------------------

/** A theme, colour or font as stored: trimmed, at most 64 characters, else none. */
const lookText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() && value.trim().length <= 64 ? value.trim() : null;
function normalizePanel(panelSource: Json): LookPanel {
  const colorsSource = isPlainObject(panelSource.colors) ? panelSource.colors : {};
  const fontsSource = isPlainObject(panelSource.fonts) ? panelSource.fonts : {};
  const panel: LookPanel = { theme: lookText(panelSource.theme), colors: {}, fonts: {} };
  for (const key of LOOK_COLORS) {
    // Racks saved before the theme token was renamed store the highlight as `accentC`.
    const value = lookText(colorsSource[key] ?? (key === 'highlight' ? colorsSource.accentC : undefined));
    if (value) panel.colors[key] = value;
  }
  for (const key of LOOK_FONTS) {
    const value = lookText(fontsSource[key]);
    if (value) panel.fonts[key] = value;
  }
  return panel;
}

function normalizeLook(look: unknown): RackLook {
  const source = isPlainObject(look) ? look : {};
  return { panel: normalizePanel(isPlainObject(source.panel) ? source.panel : {}) };
}

/** A dimension's own look: its Panel when it holds one (untied); else none. */
function normalizeDimensionLook(look: unknown): DimensionLook | null {
  return isPlainObject(look) && isPlainObject(look.panel) ? { panel: normalizePanel(look.panel) } : null;
}

/**
 * A dimension's visual part: its own look when it has one, its visual rack, and its Panels, one per
 * slot of its sound rack in their own order (`arrangePanels`: a slot without one gets one, and past
 * six on the later ones go off). A visual slot's memory of a sound slot (`suggestedBy`) goes with
 * that slot; a visual slot embedded in a sound slot (`link`) goes when that slot does.
 */
function normalizeVisual(visual: unknown, sound: readonly RackSlot[], slotIds: SlotIdAllocator, scope: string, body: string, dimension: string): DimensionVisual {
  const source = isPlainObject(visual) ? visual : {};
  // Its sound slots' Panels, and the fixed surfaces it shows first (the Star I's Main mix).
  const panels = arrangePanels((Array.isArray(source.panels) ? source.panels : []).flatMap((entry): DevicePanel[] => (
    isPlainObject(entry) && isNonEmptyString(entry.slotId)
      ? [{ slotId: entry.slotId.trim(), on: entry.on !== false, show: isOneOf(PANEL_SHOWS, entry.show) ? entry.show : 'screen' }]
      : []
  )), panelSlots(body, dimension, sound));
  const soundIds = new Set(sound.map((slot) => slot.slotId));
  const soundRef = (value: unknown) => (isNonEmptyString(value) && soundIds.has(value.trim()) ? value.trim() : null);
  const rack = (Array.isArray(source.rack) ? source.rack : [])
    .map((slot): VisualSlot | null => {
      if (!isPlainObject(slot) || !isNonEmptyString(slot.moduleId)) return null;
      const react = isFiniteNumber(slot.react) ? clampTo(slot.react, 0, 100) : 0;
      const suggestedBy = soundRef(slot.suggestedBy);
      const link = soundRef(slot.link);
      return {
        slotId: slotIds.claim(slot.slotId, scope, true),
        moduleId: slot.moduleId.trim(),
        moduleVersion: isNonEmptyString(slot.moduleVersion) ? slot.moduleVersion.trim() : null,
        on: slot.on !== false,
        params: normalizeParams(slot.params),
        ...(isOneOf(VISUAL_INPUTS, slot.input) ? { input: slot.input } : {}),
        ...(react > 0 ? { react } : {}),
        ...(slot.stopped === true ? { stopped: true as const } : {}),
        ...(suggestedBy ? { suggestedBy } : {}),
        ...(link ? { link } : {}),
      };
    })
    .filter((slot): slot is VisualSlot => slot !== null);
  // A link is what makes a visual module embedded in a sound slot, and only the embedded module (the
  // Grain disk) carries one: one per sound slot. An embedded module without its instrument is none,
  // and no other module keeps a link. Every rule on "embedded" reads the slot's link alone.
  const holds = new Set<string>();
  const embedded = rack.flatMap((slot): VisualSlot[] => {
    if (slot.moduleId !== GRAIN_DISK_ID) {
      if (slot.link === undefined) return [slot];
      const { link: _none, ...rest } = slot;
      return [rest];
    }
    if (slot.link === undefined || holds.has(slot.link)) return [];
    holds.add(slot.link);
    return [slot];
  });
  const look = normalizeDimensionLook(source.look);
  return { ...(look ? { look } : {}), rack: embedded, panels, ...(source.auto === false ? { auto: false as const } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Bodies — World, Moon and Star share one shape: dimensions (sound + visual racks, axes) and routing
// ---------------------------------------------------------------------------------------------

function normalizeBody(
  body: unknown,
  slotIds: SlotIdAllocator,
  bodyKey: string,
  fixed: FixedTargetTests | null = null,
  { headFirst = false, headAlone = false }: { headFirst?: boolean; headAlone?: boolean } = {},
): RackBody {
  const source = isPlainObject(body) ? body : {};
  const rawDimensions = Array.isArray(source.dimensions) ? source.dimensions : [];
  // Dimension ids are positional: whatever the input called them, the n-th is DIMENSION_IDS[n].
  // Extra entries beyond three have nowhere to go and are dropped.
  const dimensions = rawDimensions
    .slice(0, DIMENSION_IDS.length)
    .map((dimension, index) => normalizeDimension(dimension, DIMENSION_IDS[index], slotIds, bodyKey, fixed));
  if (dimensions.length === 0) {
    dimensions.push(normalizeDimension(null, DIMENSION_IDS[0], slotIds, bodyKey, fixed));
  }
  return {
    dimensions,
    routing: normalizeRouting(source.routing, dimensions, headFirst, headAlone),
  };
}

function normalizeDimension(
  dimension: unknown,
  id: DimensionId,
  slotIds: SlotIdAllocator,
  bodyKey: string,
  fixed: FixedTargetTests | null,
): RackDimension {
  const source = isPlainObject(dimension) ? dimension : {};
  const sound = normalizeSoundRack(source.sound, slotIds, `${bodyKey}.${id}.sound`, bodyKey === 'world' || bodyKey === 'moon');
  const visual = normalizeVisual(source.visual, sound.rack, slotIds, visualScope(bodyKey, id), bodyKey, id);
  // An axis reaches only its own dimension's sound and visual modules (plus the body's fixed targets).
  const refs = dimensionRefs(sound.rack, visual.rack);
  const isTarget: TargetTest = (mapping) => refs.has(mapping.module) || Boolean(fixed?.target(mapping));
  return {
    id,
    enabled: source.enabled !== false,
    sound,
    visual,
    // Only the World's axes read the bank (a Moon's or the Star's modules may, their axes may not).
    axes: normalizeAxes(source.axes, isTarget, bodyKey === 'world'),
    // A toggle flips switches of its own dimension's racks.
    toggles: normalizeToggles(source.toggles, (mapping) => refs.has(mapping.module) || Boolean(fixed?.switch(mapping))),
    ...(source.axesFolded === true ? { axesFolded: true as const } : {}),
  };
}

/**
 * A sound rack. `channel` (the World's and the Moon's): it ends with its one Channel (the first one
 * found, with its id and values, else a new one); elsewhere (the Star's) it holds none.
 */
function normalizeSoundRack(domainRack: unknown, slotIds: SlotIdAllocator, scope: string, channel: boolean): DomainRack {
  const slots = isPlainObject(domainRack) && Array.isArray(domainRack.rack) ? domainRack.rack : [];
  const clips = isPlainObject(domainRack) && domainRack.clips !== undefined ? normalizeClipSet(domainRack.clips) : null;
  const channelSlot = (slot: unknown) => isPlainObject(slot) && isNonEmptyString(slot.moduleId) && isChannel({ moduleId: slot.moduleId.trim() });
  const own = channel ? slots.find(channelSlot) : undefined;
  const rack = slots
    .filter((slot) => !channelSlot(slot))
    .map((slot) => normalizeSlot(slot, slotIds, scope))
    .filter((slot): slot is RackSlot => slot !== null);
  if (channel) rack.push(normalizeSlot(own ?? { ...CHANNEL_SLOT, params: {} }, slotIds, scope)!);
  return { rack, ...(clips && !isDefaultClipSet(clips) ? { clips } : {}) };
}


function normalizeSlot(slot: unknown, slotIds: SlotIdAllocator, scope: string): RackSlot | null {
  if (!isPlainObject(slot) || !isNonEmptyString(slot.moduleId)) {
    return null;
  }
  return {
    slotId: slotIds.claim(slot.slotId, scope),
    moduleId: slot.moduleId.trim(),
    moduleVersion: isNonEmptyString(slot.moduleVersion) ? slot.moduleVersion.trim() : null,
    params: normalizeParams(slot.params),
    ...(slot.folded === true ? { folded: true as const } : {}),
    // A sequencer's content, by its module; absent stays absent (a default beat, a single pattern).
    ...(isPlainObject(slot.pattern) ? { pattern: normalizeSlotPattern(slot.moduleId.trim(), slot.pattern) } : {}),
    // What it plays besides its values (a Sampler's instrument); absent stays absent (the default).
    ...withAssets(slot.assets),
    ...withPreset(slot.preset),
  };
}

const PRESET_REF = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** The preset a slot was loaded from: a name at least, and both halves of where a library lists it or neither. */
function withPreset(preset: unknown): { preset?: SlotPreset } {
  if (!isPlainObject(preset) || !isNonEmptyString(preset.name)) return {};
  const name = preset.name.trim().slice(0, 80);
  const listed = typeof preset.library === 'string' && PRESET_REF.test(preset.library) && typeof preset.id === 'string' && PRESET_REF.test(preset.id);
  return { preset: listed ? { name, library: preset.library as string, id: preset.id as string } : { name } };
}

/**
 * An asset reference: a library's instrument, `builtin:<library>/<instrument>` (or a user's, later),
 * with `@<version>` when a released Orbiter's rack names the instrument its release pinned.
 */
const ASSET_REF = /^(builtin|user):[a-z0-9-]{1,64}\/[a-z0-9-]{1,64}(@\d{1,9})?$/;

/** A slot's assets, sparse and sorted; references that can't be one are dropped. */
function withAssets(assets: unknown): { assets?: Record<string, string> } {
  if (!isPlainObject(assets)) return {};
  const out: Record<string, string> = {};
  for (const key of Object.keys(assets).sort()) {
    const ref = assets[key];
    if (/^[a-zA-Z][a-zA-Z0-9]{0,31}$/.test(key) && typeof ref === 'string' && ASSET_REF.test(ref)) out[key] = ref;
  }
  return Object.keys(out).length ? { assets: out } : {};
}

/** A slot's assets as a rack stores them (the same rule, for what arrives from elsewhere), or null for none. */
export const normalizeAssets = (assets: unknown): Record<string, string> | null => withAssets(assets).assets ?? null;

/** Sparse parameter values: only what the author changed. Absent = the manifest's default. */
function normalizeParams(params: unknown, allowedKeys: readonly string[] | null = null): ParamValues {
  const out: ParamValues = {};
  if (!isPlainObject(params)) return out;
  for (const key of Object.keys(params).sort()) {
    if (allowedKeys && !allowedKeys.includes(key)) continue;
    const value = params[key];
    if ((typeof value === 'number' && Number.isFinite(value)) || typeof value === 'string' || typeof value === 'boolean') {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Routing: an ordered list of stages; each stage runs its dimensions in parallel (same input,
 * summed), stages run in series. Only ENABLED dimensions appear, each exactly once. An enabled
 * dimension the stages forgot is appended as its own last stage (that is what "enable" does) —
 * except the World's dimension I, whose only legal place is the first stage (`headFirst`). The Star's
 * dimension I runs first and alone (`headAlone`): the Main mix it shows is ahead of every Star dimension,
 * so one beside it would look as if it skipped the mix. A stage it shared keeps the others, after it.
 */
function normalizeRouting(routing: unknown, dimensions: RackDimension[], headFirst = false, headAlone = false): RackBody['routing'] {
  const enabled = dimensions.filter((dimension) => dimension.enabled).map((dimension) => dimension.id);
  const seen = new Set<DimensionId>();
  const stages: DimensionId[][] = [];
  const rawStages: unknown[] = isPlainObject(routing) && Array.isArray(routing.stages) ? routing.stages : [];
  for (const rawStage of rawStages) {
    if (!Array.isArray(rawStage)) continue;
    const stage: DimensionId[] = [];
    for (const id of rawStage) {
      if (isOneOf(enabled, id) && !seen.has(id)) {
        seen.add(id);
        stage.push(id);
      }
    }
    if (stage.length) {
      stage.sort((a, b) => DIMENSION_IDS.indexOf(a) - DIMENSION_IDS.indexOf(b));
      stages.push(stage);
    }
  }
  for (const id of enabled) {
    if (seen.has(id)) continue;
    if ((headFirst || headAlone) && id === DIMENSION_IDS[0]) stages.unshift([id]);
    else stages.push([id]);
  }
  if (headAlone && seen.has(DIMENSION_IDS[0]) && !(stages[0].length === 1 && stages[0][0] === DIMENSION_IDS[0])) {
    const rest = stages.map((stage) => stage.filter((id) => id !== DIMENSION_IDS[0])).filter((stage) => stage.length);
    return { stages: [[DIMENSION_IDS[0]], ...rest] };
  }
  return { stages };
}

// ---------------------------------------------------------------------------------------------
// Axes — x/y/z per dimension, each an ordered list of parameter mappings
// ---------------------------------------------------------------------------------------------

/** A dimension's axes; `world`: a World dimension's, whose axes keep their connection to their own LFO. */
function normalizeAxes(axes: unknown, isTarget: TargetTest, world = false): Record<AxisKey, RackAxis> {
  const source = isPlainObject(axes) ? axes : {};
  const out = {} as Record<AxisKey, RackAxis>;
  for (const key of AXIS_KEYS) {
    const axis = isPlainObject(source[key]) ? source[key] : {};
    const mappings = (Array.isArray(axis.mappings) ? axis.mappings : [])
      .map(normalizeMapping)
      .filter((mapping): mapping is AxisMapping => mapping !== null && isTarget(mapping));
    const name = normalizeName(axis.name);
    const lfo = world ? normalizeAxisLfo(axis.lfo) : null;
    out[key] = { ...(name ? { name } : {}), mappings, ...(lfo ? { lfo } : {}) };
  }
  return out;
}

/** A name as the author typed it, trimmed and cut to length; blank is no name (named automatically). */
function normalizeName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim().slice(0, NAME_MAX_LENGTH).trim();
  return trimmed || null;
}

function normalizeMapping(mapping: unknown): AxisMapping | null {
  if (!isPlainObject(mapping) || !isNonEmptyString(mapping.module) || !isNonEmptyString(mapping.parameter)) {
    return null;
  }
  const { min, equilibrium, max } = mapping;
  if (!(isFiniteNumber(min) && isFiniteNumber(equilibrium) && isFiniteNumber(max))) {
    return null;
  }
  return {
    module: mapping.module.trim(),
    parameter: mapping.parameter.trim(),
    min,
    equilibrium,
    max,
    curveLow: isOneOf(CURVES, mapping.curveLow) ? mapping.curveLow : DEFAULT_CURVE,
    curveHigh: isOneOf(CURVES, mapping.curveHigh) ? mapping.curveHigh : DEFAULT_CURVE,
    ...(isFiniteNumber(mapping.threshold) ? { threshold: clamp01(mapping.threshold) } : {}),
    ...(mapping.inverse === true ? { inverse: true as const } : {}),
    // No `monitor`: since schema 5 the device's Panel says how play shows it.
  };
}

// ---------------------------------------------------------------------------------------------
// Toggles — lines of x/y/z on/off toggles per dimension, each a list of switches it flips
// ---------------------------------------------------------------------------------------------

/** The lines given, one to `MAX_TOGGLE_LINES` of them: at least one (at rest, flipping nothing), extra ones dropped. */
function normalizeToggles(toggles: unknown, isTarget: (mapping: ToggleMapping) => boolean): RackToggleLine[] {
  const source = Array.isArray(toggles) ? toggles.slice(0, MAX_TOGGLE_LINES) : [];
  return Array.from({ length: Math.max(1, source.length) }, (_, index) => normalizeToggleLine(source[index], isTarget));
}

function normalizeToggleLine(line: unknown, isTarget: (mapping: ToggleMapping) => boolean): RackToggleLine {
  const source = isPlainObject(line) ? line : {};
  const out = {} as RackToggleLine;
  for (const key of AXIS_KEYS) {
    const toggle = isPlainObject(source[key]) ? source[key] : {};
    const mappings = (Array.isArray(toggle.mappings) ? toggle.mappings : [])
      .map(normalizeToggleMapping)
      .filter((mapping): mapping is ToggleMapping => mapping !== null && isTarget(mapping));
    const name = normalizeName(toggle.name);
    const normalized: RackToggle = { ...(name ? { name } : {}), mappings };
    out[key] = normalized;
  }
  return out;
}

function normalizeToggleMapping(mapping: unknown): ToggleMapping | null {
  if (!isPlainObject(mapping) || !isNonEmptyString(mapping.module) || !isNonEmptyString(mapping.parameter)) {
    return null;
  }
  return {
    module: mapping.module.trim(),
    parameter: mapping.parameter.trim(),
    ...(mapping.inverse === true ? { inverse: true as const } : {}),
    ...(isFiniteNumber(mapping.on) ? { on: mapping.on } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Slot ids — stable per slot, unique across the whole rack
// ---------------------------------------------------------------------------------------------

class SlotIdAllocator {
  private readonly used = new Set<string>();
  private readonly reserved = new Set<string>();

  /**
   * Explicit ids are reserved up front, so a minted id can never take an id a later slot already
   * carries (and with it that slot's mappings). The first slot to carry an id keeps it.
   */
  constructor(bodies: Json) {
    for (const bodyKey of BODY_KEYS) {
      const body = bodies[bodyKey];
      const dimensions = isPlainObject(body) ? body.dimensions : undefined;
      for (const dimension of Array.isArray(dimensions) ? dimensions.slice(0, DIMENSION_IDS.length) : []) {
        // Both racks: a minted id never takes one a later slot of either carries.
        for (const domain of ['sound', 'visual'] as const) {
          const domainRack = isPlainObject(dimension) ? dimension[domain] : undefined;
          const slots = isPlainObject(domainRack) ? domainRack.rack : undefined;
          for (const slot of Array.isArray(slots) ? slots : []) {
            if (isPlainObject(slot) && isNonEmptyString(slot.moduleId) && isNonEmptyString(slot.slotId)) {
              this.reserved.add(slot.slotId.trim());
            }
          }
        }
      }
    }
  }

  /**
   * Keep a given id when it is free; otherwise mint `<scope>.<n>` (e.g. `world.I.sound.1`). A sound
   * slot never keeps an id that reads as a fixed target (`mixer`, `world.I`) or as a visual
   * slot's (`….visual.1`), and a visual slot (`visual`) keeps only an id that reads as one, so a
   * mapping's `module` always means one thing.
   */
  claim(requested: unknown, scope: string, visual = false): string {
    const fits = (id: string) => (visual ? isVisualSlotId(id) : !isReservedTarget(id));
    if (isNonEmptyString(requested) && !this.used.has(requested.trim()) && fits(requested.trim())) {
      const id = requested.trim();
      this.used.add(id);
      return id;
    }
    let n = 1;
    while (this.used.has(`${scope}.${n}`) || this.reserved.has(`${scope}.${n}`)) n += 1;
    const id = `${scope}.${n}`;
    this.used.add(id);
    return id;
  }
}
