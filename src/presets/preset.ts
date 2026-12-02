import {
  MODULE_BYPASS, RACK_SCHEMA_VERSION, RING_SLOT, isChannel, normalizeSlotPattern, normalizeRack, restingBody, restingSlotParams, restingRack,
  visualScope, type BodyKey, type SlotPattern, type RackBody, type RackRecord, type RackSlot,
} from '../rack';
import { enumOptions, findParam, type ParamValues } from '../audio/modules/schema';
import { RESOLVE_STATUS, type ModuleRegistry } from '../audio/modules/registry';
import { STEP_SEQUENCER_ID } from '../rack/stepPatterns';

export const PRESET_FORMAT = 'plantasia.orb' as const;
export const LEGACY_PRESET_FORMAT = 'plantasia.preset' as const;
export const PRESET_FORMAT_VERSION = 1 as const;
export const PRESET_FILE_EXTENSION = '.orb';

type PresetBase<K extends PresetKind> = {
  format: typeof PRESET_FORMAT;
  formatVersion: typeof PRESET_FORMAT_VERSION;
  kind: K;
  name: string;
  createdAt: string;
};

export type PresetKind = 'module' | 'body' | 'rack';
/** `pattern`: a Drum Sequencer's beats, which its parameters can't carry; `assets`: what it plays besides them (a Sampler's instrument). */
export type ModulePreset = PresetBase<'module'> & {
  module: { moduleId: string; moduleVersion: string; params: ParamValues; pattern?: SlotPattern; assets?: Record<string, string> };
};
export type BodyPreset = PresetBase<'body'> & { rackSchemaVersion: number; body: RackBody & { kind: BodyKey } };
export type RackPreset = PresetBase<'rack'> & { rackSchemaVersion: number; rack: RackRecord };
export type PlantasiaPreset = ModulePreset | BodyPreset | RackPreset;

/** A body or rack preset is read the way a saved record is: only at this build's rack schema. */
const readableSchema = (version: unknown) => version === RACK_SCHEMA_VERSION;

export class PresetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PresetError';
  }
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const date = (value: string): boolean => Number.isFinite(Date.parse(value));
const paramValue = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));

function base(value: unknown): value is Record<string, unknown> {
  return object(value)
    && (value.format === PRESET_FORMAT || value.format === LEGACY_PRESET_FORMAT)
    && value.formatVersion === PRESET_FORMAT_VERSION
    && (value.kind === 'module' || value.kind === 'body' || value.kind === 'rack')
    && text(value.name)
    && text(value.createdAt)
    && date(value.createdAt);
}

function validParams(value: unknown): value is ParamValues {
  return object(value) && Object.values(value).every(paramValue);
}

export function parsePreset(input: string | unknown): PlantasiaPreset {
  let value: unknown = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch {
      throw new PresetError('This file is not valid JSON.');
    }
  }
  if (!base(value)) throw new PresetError('This is not a Plantasia preset version 1.');
  if (value.kind === 'module') {
    const module = value.module as Record<string, unknown>;
    if (!object(module) || !text(module.moduleId) || !text(module.moduleVersion) || !validParams(module.params)
      || (module.pattern !== undefined && (!object(module.pattern) || !(Array.isArray(module.pattern.beats) || Array.isArray(module.pattern.patterns))))
      || (module.assets !== undefined && (!object(module.assets) || !Object.values(module.assets).every((ref) => typeof ref === 'string')))) {
      throw new PresetError('The module preset payload is incomplete.');
    }
  } else if (value.kind === 'body') {
    const body = value.body as Record<string, unknown>;
    if (!readableSchema(value.rackSchemaVersion)
      || !object(body)
      || !(['world', 'moon', 'star'] as const).includes(body.kind as BodyKey)
      || !Array.isArray(body.dimensions)) {
      throw new PresetError(`This body preset does not use rack schema ${RACK_SCHEMA_VERSION}.`);
    }
  } else if (!readableSchema(value.rackSchemaVersion)
    || !object(value.rack)
    || value.rack.schemaVersion !== value.rackSchemaVersion
    || !object(value.rack.bodies)) {
    throw new PresetError(`This rack preset does not use rack schema ${RACK_SCHEMA_VERSION}.`);
  }
  return { ...clone(value as PlantasiaPreset), format: PRESET_FORMAT };
}

export function serializePreset(preset: PlantasiaPreset): string {
  return `${JSON.stringify(parsePreset(preset), null, 2)}\n`;
}

export function presetFilename(preset: PlantasiaPreset): string {
  const safe = preset.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || preset.kind;
  return `${safe}.${preset.kind}${PRESET_FILE_EXTENSION}`;
}

const envelope = <K extends PresetKind>(kind: K, name: string, createdAt = new Date().toISOString()): PresetBase<K> => ({
  format: PRESET_FORMAT,
  formatVersion: PRESET_FORMAT_VERSION,
  kind,
  name: name.trim(),
  createdAt,
});

export function createModulePreset(name: string, slot: RackSlot, createdAt?: string): ModulePreset {
  if (!slot.moduleVersion) throw new PresetError(`Module ${slot.moduleId} has no version to save.`);
  return {
    ...envelope('module', name, createdAt),
    module: clone({
      moduleId: slot.moduleId, moduleVersion: slot.moduleVersion, params: restingSlotParams(slot.moduleId, slot.params),
      ...(slot.pattern ? { pattern: slot.pattern } : {}),
      ...(slot.assets ? { assets: slot.assets } : {}),
    }),
  };
}

export function createBodyPreset(name: string, bodyKind: BodyKey, body: RackBody, createdAt?: string): BodyPreset {
  return { ...envelope('body', name, createdAt), rackSchemaVersion: RACK_SCHEMA_VERSION, body: { ...clone(restingBody(body)), kind: bodyKind } };
}

export function createRackPreset(name: string, rack: RackRecord, createdAt?: string): RackPreset {
  return { ...envelope('rack', name, createdAt), rackSchemaVersion: RACK_SCHEMA_VERSION, rack: clone(restingRack(rack)) };
}

/**
 * A preset's values as the installed module reads them: keys it does not know (and monitor controls) are dropped, a value of
 * the wrong type falls back to the default (the rack is sparse), and a number is held to its range.
 */
function knownParams(params: ParamValues, manifest: Parameters<typeof findParam>[0]): ParamValues {
  const out: ParamValues = {};
  for (const [key, value] of Object.entries(params)) {
    const param = findParam(manifest, key);
    // A monitor control (an Audition) is never stored: a preset never sets one.
    if (!param || param.monitor) continue;
    if (param.type === 'enum') {
      if (enumOptions(manifest, key).some((option) => option.value === value)) out[key] = value;
    } else if (param.type === 'text') {
      if (typeof value === 'string') out[key] = value.slice(0, param.maxLength);
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = Math.min(param.max, Math.max(param.min, value));
    }
  }
  return out;
}

function upgraded(slot: RackSlot, registry: ModuleRegistry): { slot: RackSlot; renames: Record<string, string>; scales: Record<string, number> } {
  const next = registry.upgradeSlot(slot);
  if (next.status === RESOLVE_STATUS.MISSING || !next.definition || !next.moduleVersion) {
    throw new PresetError(next.reason ?? `Module ${slot.moduleId} is not available in this build.`);
  }
  // A newer module's values may mean something this build's module does not; never relabel them.
  if (next.status === RESOLVE_STATUS.NEWER) {
    throw new PresetError(`This preset needs a newer ${next.definition.manifest.type} than this version of Orbiters has.`);
  }
  return {
    slot: { ...slot, moduleVersion: next.moduleVersion, params: knownParams(restingSlotParams(slot.moduleId, next.params), next.definition.manifest) },
    renames: next.renames,
    scales: next.scales,
  };
}

/**
 * A slot with a module preset's values. The slot remembers the preset's name and, for a published
 * library's preset, where it is listed (`listed`).
 */
export function applyModulePreset(slot: RackSlot, presetInput: PlantasiaPreset, registry: ModuleRegistry, listed?: { library: string; id: string }): RackSlot {
  const preset = parsePreset(presetInput);
  if (preset.kind !== 'module') throw new PresetError('Choose a module preset.');
  if (preset.module.moduleId !== slot.moduleId) {
    throw new PresetError(`This preset is for ${preset.module.moduleId}, not ${slot.moduleId}.`);
  }
  const result = upgraded({ ...slot, moduleVersion: preset.module.moduleVersion, params: restingSlotParams(slot.moduleId, preset.module.params) }, registry).slot;
  // A preset with beats (or patterns) brings them; a Drum Sequencer's saved before presets carried them
  // keeps the slot's. A Step Sequencer's without a set is one pattern, its values: the slot's set goes.
  const pattern = preset.module.pattern
    ? normalizeSlotPattern(slot.moduleId, preset.module.pattern)
    : slot.moduleId === STEP_SEQUENCER_ID ? undefined : slot.pattern;
  // A preset's assets come with it; one saved without any plays the module's defaults.
  const assets = preset.module.assets && Object.keys(preset.module.assets).length ? { ...preset.module.assets } : undefined;
  const { assets: _slotAssets, ...values } = result;
  const loaded = { name: preset.name, ...(listed ? { library: listed.library, id: listed.id } : {}) };
  return { ...values, slotId: slot.slotId, ...(pattern ? { pattern } : {}), ...(assets ? { assets } : {}), ...(slot.folded ? { folded: true as const } : {}), preset: loaded };
}

type Mapping = { module: string; parameter: string };

const DAMAGED = 'This preset file is damaged: some of its modules could not be read.';

/** A stored body's frame: its dimensions, each an object (what they hold, normalizing reads). */
const bodyShape = (value: unknown): boolean =>
  object(value) && Array.isArray(value.dimensions) && value.dimensions.every(object);

/** Slot ids the file gives its modules, in order (repeats included). */
function storedSlotIds(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const item of value) storedSlotIds(item, out);
  else if (object(value)) {
    if (typeof value.moduleId === 'string' && typeof value.slotId === 'string') out.push(value.slotId);
    for (const [key, item] of Object.entries(value)) if (key !== 'params') storedSlotIds(item, out);
  }
  return out;
}

/**
 * How many modules a stored rack or body holds, counted on the raw file: normalizing drops what it
 * cannot read, so a lower count afterwards means the file lost modules on the way in.
 */
function moduleCount(value: unknown): number {
  if (Array.isArray(value)) return value.reduce((sum: number, item) => sum + moduleCount(item), 0);
  if (!object(value)) return 0;
  // A World dimension's Channel is the rack's shape, and its Ring was the look's: a preset from before
  // either gets one.
  return (typeof value.moduleId === 'string' && !isChannel(value) && value.moduleId !== RING_SLOT.moduleId ? 1 : 0)
    + Object.entries(value).reduce((sum, [key, item]) => sum + (key === 'params' ? 0 : moduleCount(item)), 0);
}

function updateBodyModules(body: RackBody, registry: ModuleRegistry): RackBody {
  const next = clone(body);
  for (const dimension of next.dimensions) {
    const migrations = new Map<string, { renames: Record<string, string>; scales: Record<string, number>; moduleId: string }>();
    dimension.sound.rack = dimension.sound.rack.map((slot) => {
      const result = upgraded(slot, registry);
      migrations.set(slot.slotId, { renames: result.renames, scales: result.scales, moduleId: result.slot.moduleId });
      return result.slot;
    });
    // A visual module stays as stored (the visual catalog resolves it by major), and so do its mappings.
    const rewrite = <T extends Mapping>(mapping: T): T | null => {
      const migration = migrations.get(mapping.module);
      if (!migration) return mapping;
      const parameter = migration.renames[mapping.parameter] ?? mapping.parameter;
      if (parameter !== MODULE_BYPASS && !findParam(registry.get(migration.moduleId)?.manifest, parameter)) return null;
      // The values the mapping names moved with the parameter's (an amount in semitones, now a share of its row).
      const factor = migration.scales[parameter];
      const scaled = factor === undefined ? {} : Object.fromEntries((['min', 'equilibrium', 'max', 'on'] as const)
        .flatMap((field) => { const value = (mapping as Record<string, unknown>)[field]; return typeof value === 'number' ? [[field, value * factor]] : []; }));
      return { ...mapping, parameter, ...scaled };
    };
    for (const axis of Object.values(dimension.axes)) axis.mappings = axis.mappings.map(rewrite).filter((item): item is NonNullable<typeof item> => item !== null);
    for (const line of dimension.toggles) {
      for (const toggle of Object.values(line)) toggle.mappings = toggle.mappings.map(rewrite).filter((item): item is NonNullable<typeof item> => item !== null);
    }
  }
  return next;
}

function remintBody(body: RackBody, bodyKind: BodyKey, rack: RackRecord): RackBody {
  const next = clone(body);
  const used = new Set<string>();
  for (const existing of Object.values(rack.bodies)) {
    if (!existing) continue;
    for (const dimension of existing.dimensions) for (const slot of dimension.sound.rack) used.add(slot.slotId);
  }
  for (const dimension of next.dimensions) for (const slot of [...dimension.sound.rack, ...dimension.visual.rack]) used.add(slot.slotId);
  const ids = new Map<string, string>();
  const remint = (slot: { slotId: string }, scope: string) => {
    let n = 1;
    while (used.has(`${scope}.${n}`)) n += 1;
    const fresh = `${scope}.${n}`;
    used.add(fresh);
    ids.set(slot.slotId, fresh);
    slot.slotId = fresh;
  };
  for (const dimension of next.dimensions) {
    for (const slot of dimension.sound.rack) remint(slot, `${bodyKind}.${dimension.id}.sound`);
    // Each device's Panel follows its new id, and so does what a visual module remembers of a sound slot.
    dimension.visual.panels = dimension.visual.panels.map((panel) => ({ ...panel, slotId: ids.get(panel.slotId) ?? panel.slotId }));
    for (const slot of dimension.visual.rack) {
      if (slot.suggestedBy) slot.suggestedBy = ids.get(slot.suggestedBy) ?? slot.suggestedBy;
      if (slot.link) slot.link = ids.get(slot.link) ?? slot.link;
      remint(slot, visualScope(bodyKind, dimension.id));
    }
  }
  const renamed = (module: string) => ids.get(module) ?? module;
  for (const dimension of next.dimensions) {
    for (const axis of Object.values(dimension.axes)) {
      axis.mappings = axis.mappings.map((mapping) => ({ ...mapping, module: renamed(mapping.module) }));
    }
    for (const line of dimension.toggles) {
      for (const toggle of Object.values(line)) {
        toggle.mappings = toggle.mappings.map((mapping) => ({ ...mapping, module: renamed(mapping.module) }));
      }
    }
  }
  return next;
}

export function applyBodyPreset(rack: RackRecord, bodyKind: BodyKey, presetInput: PlantasiaPreset, registry: ModuleRegistry): RackRecord {
  const preset = parsePreset(presetInput);
  if (preset.kind !== 'body') throw new PresetError('Choose a body preset.');
  if (preset.body.kind !== bodyKind) throw new PresetError(`This preset is for the ${preset.body.kind}, not the ${bodyKind}.`);
  const { kind: _kind, ...storedBody } = preset.body;
  if (!bodyShape(storedBody)) throw new PresetError(DAMAGED);
  // Mappings name their module by slot id: with a repeat, which module one means is a guess.
  const stored = storedSlotIds(storedBody);
  const repeat = stored.find((id, index) => stored.indexOf(id) !== index);
  if (repeat) throw new PresetError(`The body preset repeats slot id ${repeat}.`);
  // Read inside this record, so a Star keeps its mappings onto this Orbiter's other bodies. Canonical
  // first, so a damaged file is refused here instead of breaking the id rewrite below.
  const canonical = normalizeRack({ ...clone(rack), bodies: { ...clone(rack.bodies), [bodyKind]: clone(storedBody) } })?.bodies[bodyKind];
  if (!canonical || moduleCount(canonical) !== moduleCount(storedBody)) throw new PresetError(DAMAGED);
  const body = updateBodyModules(remintBody(canonical, bodyKind, rack), registry);
  const normalized = normalizeRack({ ...clone(rack), bodies: { ...clone(rack.bodies), [bodyKind]: body } });
  if (!normalized) throw new PresetError(DAMAGED);
  return normalized;
}

export function applyRackPreset(presetInput: PlantasiaPreset, registry: ModuleRegistry): RackRecord {
  const preset = parsePreset(presetInput);
  if (preset.kind !== 'rack') throw new PresetError('Choose a rack preset.');
  const { world, moon, star } = preset.rack.bodies as Record<string, unknown>;
  if (!bodyShape(world) || (star != null && !bodyShape(star)) || (moon != null && !bodyShape(moon))) throw new PresetError(DAMAGED);
  const normalized = normalizeRack(preset.rack);
  if (!normalized || moduleCount(normalized) !== moduleCount(preset.rack)) throw new PresetError(DAMAGED);
  const bodies = clone(normalized.bodies);
  bodies.world = updateBodyModules(bodies.world, registry);
  if (bodies.moon) bodies.moon = updateBodyModules(bodies.moon, registry);
  if (bodies.star) bodies.star = updateBodyModules(bodies.star, registry);
  const upgradedRack = normalizeRack({ ...normalized, bodies });
  if (!upgradedRack) throw new PresetError(DAMAGED);
  return upgradedRack;
}
