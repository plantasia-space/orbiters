/**
 * @file src/ui/react/studio/rack/stageRack.ts
 * @description What the Studio stage reads from the rack record: which bodies there are to pick,
 * a dimension's sound rack, its visual rack, and its axes. Pure — no React, no engine.
 *
 * The voice plays the rack's three bodies (RackVoiceSync): the World's dimensions, then the Moon and
 * the Star in its main bus. The rack is saved with the Orbiter (orbiterRecord.ts); one with no rack
 * of its own yet starts from `startingRack` (its audio player plays its track, as play does), a
 * new one from `newOrbiterRack`.
 */
import { mixerSwitchKey, type MixSwitchKind, type MixSwitchState } from '../../../../audio/mixSwitches';
import { clipSetOf, isDefaultClipSet, type NoteClipSet } from '../../../../rack/clipSet';
import {
  AXIS_KEYS,
  BODY_KEYS,
  DEFAULT_LFO_DEFINITION,
  DEFAULT_LFO_OFFSET,
  LFO_IDS,
  WORLD_DIMENSION_KEYS,
  DIMENSION_IDS,
  MAX_VISUAL_RACK_LENGTH,
  RACK_SCHEMA_VERSION,
  AUDIO_PLAYER_SLOT,
  arrangePanels,
  panelSlots,
  dimensionSlots,
  isChannel,
  normalizeRack,
  normalizePlay,
  visualScope,
} from '../../../../rack';
import type {
  AxisKey, AxisLfoRecord, AxisMapping, BodyKey, DevicePanel, DimensionId, DimensionVisual, DomainRack, LfoDefinitionRecord, LfoId, RackAxis, RackLook, RackSlot, RackToggle,
  RackMixer, RackPlay, RackToggleLine, StarMixerParam, ToggleMapping, VisualSlot,
} from '../../../../rack';
import { NO_MAPPINGS, mappingId, type AxisMappings } from '../../../../audio/modules/axisMapping';
import { listClaims, listToggleClaims } from '../../../../rack/claims';
import { claimKeyOf } from '../../../../rack/targets';
import type { RackBody as RecordBody } from '../../../../rack/types';
import { NO_VOICE_AXES, type VoiceAxes } from '../../../../audio/modules/axisNames';
import { drivenControls } from '../../../../audio/modules/drivenControls';
import { isUnusedDimension } from '../../../../rack/bodies';
import { mixerValues, type MixerValues } from '../../../../audio/mainBus';
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { SCENE_CATALOG } from '../../../../visual/scene/catalog';
import type { SceneModuleDefinition } from '../../../../visual/scene/types';
import type { LfoBankRecord } from '../../../../input/lfoBank';

export type { AxisKey, BodyKey, DimensionId } from '../../../../rack';
/** A module in a rack is the record's own slot. */
export type { RackSlot } from '../../../../rack';
/** An axis and its mappings are the rack's own: one shape from the record to the driver. */
export type { AxisMapping, RackAxis } from '../../../../rack';
/** A toggle and what it flips are the rack's own too. */
export type { RackToggle, RackToggleLine, ToggleMapping } from '../../../../rack';
/** A dimension: its sound rack, its visual rack, and the axes and toggles that drive them. */
export interface RackDimension {
  id: DimensionId;
  enabled: boolean;
  sound: DomainRack;
  visual: DimensionVisual;
  axes: Record<AxisKey, RackAxis>;
  /** Its lines of on/off toggles under the knobs (one today). */
  toggles: RackToggleLine[];
  /** Its axes module folded in the drawer. */
  axesFolded?: true;
}
export interface RackBody {
  dimensions: RackDimension[];
  routing: { stages: DimensionId[][] };
}
export interface Rack {
  schemaVersion: typeof RACK_SCHEMA_VERSION;
  look: RackLook;
  /** The LFO bank: only the LFOs changed from their default. */
  lfos?: Partial<Record<LfoId, LfoDefinitionRecord>>;
  /** The Main mix: the Orbiter's, with or without a Star. */
  mixer: RackMixer;
  /** The Orbiter's own key, scale, tempo and launch grid: only those set. */
  play?: RackPlay;
  bodies: { world: RackBody; moon: RackBody | null; star: RackBody | null };
}

/** What is picked on the stage: a body, and per body the dimension and axis last picked in it. */
export interface StageSelection {
  body: BodyKey;
  dimension: Record<BodyKey, DimensionId>;
  axis: Record<BodyKey, AxisKey>;
}

export const BODIES = BODY_KEYS as readonly BodyKey[];
export const DIMENSIONS = DIMENSION_IDS as readonly DimensionId[];
export const AXES = AXIS_KEYS as readonly AxisKey[];


/** The Main mix as it runs: the stored values (sparse) over the defaults. */
export function mixerOf(rack: Rack | null | undefined): MixerValues {
  return mixerValues(rack?.mixer?.params);
}

/** The rack with these Main mix values stored over its own. */
export function withMixer<R extends Rack>(rack: R, params: Partial<Record<StarMixerParam, number | string>>): R {
  return { ...rack, mixer: { params: { ...rack.mixer?.params, ...params } } };
}

/**
 * Every Solo (or Mute) of the rack's mix: each World and Moon dimension's Channel, then each body's in the
 * Main mix (the Moon's only while there is a Moon).
 */
export function rackSwitches(rack: Rack | null | undefined, kind: MixSwitchKind): MixSwitchState[] {
  const mixer = mixerOf(rack);
  return (['world', 'moon'] as const).flatMap((body) => [
    ...DIMENSIONS.flatMap((dimension) => {
      const channel = rackOf(rack, body, dimension).find(isChannel);
      return channel ? [{ body, dimension, on: channel.params?.[kind] === 'on' }] : [];
    }),
    ...(body === 'world' || !rack || rack.bodies.moon ? [{ body, on: mixer[mixerSwitchKey(body, kind)] === 'on' }] : []),
  ]);
}

/**
 * The Moon's dimensions that are on, I · II · III: each takes a send from every World dimension,
 * whatever stage it runs in. [] with no Moon (the routing holds only the dimensions switched on).
 */
export function moonDimensionsOf(rack: Rack | null | undefined): DimensionId[] {
  const routed = new Set<string>(rack?.bodies.moon?.routing.stages.flat() ?? []);
  return DIMENSIONS.filter((id) => routed.has(id));
}

export const DEFAULT_STAGE_SELECTION: StageSelection = Object.freeze({
  body: 'world',
  dimension: Object.freeze({ world: 'I', moon: 'I', star: 'I' }),
  axis: Object.freeze({ world: 'x', moon: 'x', star: 'x' }),
}) as StageSelection;

/** A body of the rack; the Moon is null while the Orbiter has none. */
export function bodyOf(rack: Rack | null | undefined, body: BodyKey): RackBody | null {
  return rack?.bodies?.[body] ?? null;
}

/** A dimension that exists and is enabled. */
export function dimensionOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId): RackDimension | null {
  const dimension = bodyOf(rack, body)?.dimensions.find((d) => d.id === id);
  return dimension?.enabled ? dimension : null;
}

export function axisOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId, axis: AxisKey): RackAxis | null {
  return dimensionOf(rack, body, id)?.axes[axis] ?? null;
}

/**
 * A dimension's mappings, per axis, as the drawer and the driver read them. Kept on any dimension
 * the body has, on or off (an off dimension keeps them for when it comes back).
 */
export function axisMappingsOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId): AxisMappings {
  const dimension = bodyOf(rack, body)?.dimensions.find((d) => d.id === id);
  if (!dimension) return NO_MAPPINGS;
  const { axes } = dimension;
  return { x: axes.x.mappings, y: axes.y.mappings, z: axes.z.mappings };
}

/**
 * The Star dimension other than `except` that already drives one of the Star's fixed targets: a World or
 * Moon axis (`world.I`, `x`) or a Main mix parameter (`mixer`, `worldLevel`), by one of its axes or
 * toggles. Each takes one Star mapping, whatever Star dimension holds it (rack/claims.ts). Null while
 * none does.
 */
export function starHolderOf(rack: Rack | null | undefined, except: DimensionId, ref: string, axis: string): { dimension: DimensionId; axis: AxisKey; by: 'axis' | 'toggle' } | null {
  const star = bodyOf(rack, 'star') as unknown as RecordBody | null;
  // The rack's own claims and key: what its doubleClaim refusal counts.
  const key = claimKeyOf({ dimensionId: except, module: ref, parameter: axis });
  const held = (claim: { dimensionId: DimensionId; module: string; parameter: string }) => claim.dimensionId !== except && claimKeyOf(claim) === key;
  const byAxis = listClaims(star).find(held);
  if (byAxis) return { dimension: byAxis.dimensionId, axis: byAxis.axis, by: 'axis' };
  const byToggle = listToggleClaims(star).find(held);
  return byToggle ? { dimension: byToggle.dimensionId, axis: byToggle.axis, by: 'toggle' } : null;
}

/**
 * The rack with a dimension's mappings replaced (a new record; the rest shared). An axis whose
 * mappings did not change keeps its own array, so whoever compares by identity sees nothing new. An
 * axis that loses its last mapping loses its name too: it is named after what it drives again.
 */
export function withAxisMappings(rack: Rack, body: BodyKey, id: DimensionId, mappings: AxisMappings): Rack {
  const target = bodyOf(rack, body);
  if (!target) return rack;
  const same = (a: readonly AxisMapping[], b: readonly AxisMapping[]) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const dimensions = target.dimensions.map((d) => {
    if (d.id !== id) return d;
    const axes = { ...d.axes };
    for (const axis of AXIS_KEYS) {
      if (same(d.axes[axis].mappings, mappings[axis])) continue;
      const { name: _name, ...unnamed } = d.axes[axis];
      axes[axis] = { ...(mappings[axis].length ? d.axes[axis] : unnamed), mappings: [...mappings[axis]] };
    }
    return { ...d, axes };
  });
  return { ...rack, bodies: { ...rack.bodies, [body]: { ...target, dimensions } } };
}

/** A dimension's Panels, in the order play shows them. */
export function panelsOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId): readonly DevicePanel[] {
  return bodyOf(rack, body)?.dimensions.find((d) => d.id === id)?.visual.panels ?? [];
}

/** How play shows a sound module of a dimension: its Panel, or null for a slot it does not hold. */
export function devicePanelOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId, slotId: string): DevicePanel | null {
  return panelsOf(rack, body, id).find((panel) => panel.slotId === slotId) ?? null;
}

/** The record with a dimension's Panels replaced, as they are (the caller keeps them whole); the rest shared. */
export function withPanels(rack: Rack, body: BodyKey, id: DimensionId, panels: DevicePanel[]): Rack {
  const target = bodyOf(rack, body);
  if (!target) return rack;
  const dimensions = target.dimensions.map((d) => (d.id === id ? { ...d, visual: { ...d.visual, panels } } : d));
  return { ...rack, bodies: { ...rack.bodies, [body]: { ...target, dimensions } } };
}

/**
 * The visual module a slot's sound module suggests: its manifest's scene group, as the first module this
 * build has for it. Null when it suggests none, makes no sound, or no module renders its group yet.
 */
export function suggestedVisual(slot: Pick<RackSlot, 'moduleId' | 'moduleVersion'>): SceneModuleDefinition | null {
  return SCENE_CATALOG.forGroup(MODULE_CATALOG.resolveScene(slot.moduleId, slot.moduleVersion));
}

/** A dimension's visual rack, on or off (an off dimension keeps its modules for when it comes back). */
export function visualRackOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId): readonly VisualSlot[] {
  return bodyOf(rack, body)?.dimensions.find((d) => d.id === id)?.visual.rack ?? NO_VISUAL_SLOTS;
}
const NO_VISUAL_SLOTS: readonly VisualSlot[] = Object.freeze([]);

/**
 * An embedded visual module: one that draws its instrument's own events (the Grain disk to its
 * Granular). Its slot carries the `link` to that instrument's sound slot, and that link is the one
 * thing that says embedded (the record keeps it true: `normalizeVisual`). It is part of that
 * instrument's card, comes and goes with it, and is never added on its own. The other two kinds are
 * the author's: a module added from the picker, and one a sound module's suggestion brought (Auto
 * visuals), which is independent once it is there.
 */
export const isEmbeddedVisual = (slot: Pick<VisualSlot, 'link'>): boolean => slot.link !== undefined;

/** The visual module embedded in a sound slot: the dimension's visual slot linked to it, or null. */
export function embeddedVisualOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId, slotId: string): VisualSlot | null {
  return visualRackOf(rack, body, id).find((slot) => slot.link === slotId) ?? null;
}

/** The visual modules of a dimension that stand on their own: its visual rack without the embedded ones. */
export const ownVisualSlots = (slots: readonly VisualSlot[]): VisualSlot[] => slots.filter((slot) => !isEmbeddedVisual(slot));

/** Whether a dimension's visual rack is full: three modules of its own (an embedded one takes no place). */
export const visualRackFull = (rack: Rack | null | undefined, body: BodyKey, id: DimensionId): boolean =>
  ownVisualSlots(visualRackOf(rack, body, id)).length >= MAX_VISUAL_RACK_LENGTH;

/**
 * The record with a dimension's visual rack, and optionally its axis and toggle mappings, replaced in
 * one new record (the rest shared): a visual rack edit and the mappings it takes along are one change.
 */
export function withVisualRack(
  rack: Rack,
  body: BodyKey,
  id: DimensionId,
  slots: readonly VisualSlot[],
  mappings?: AxisMappings,
  toggles?: readonly ToggleMappings[],
): Rack {
  const target = bodyOf(rack, body);
  if (!target) return rack;
  const dimensions = target.dimensions.map((d) => (d.id === id ? { ...d, visual: { ...d.visual, rack: [...slots] } } : d));
  let next: Rack = { ...rack, bodies: { ...rack.bodies, [body]: { ...target, dimensions } } };
  if (mappings) next = withAxisMappings(next, body, id, mappings);
  toggles?.forEach((line, index) => {
    for (const axis of AXIS_KEYS) next = withToggle(next, body, id, index, axis, { mappings: [...line[axis]] });
  });
  return next;
}

/**
 * A visual slot id no slot of the record carries: `<body>.<dimension>.visual.<n>`, as the record mints
 * them. A mapping still naming a module that has left keeps its id taken, as a sound slot's.
 */
export function newVisualSlotId(rack: Rack, body: BodyKey, id: DimensionId): string {
  const used = new Set(BODIES.flatMap((b) => bodyOf(rack, b)?.dimensions.flatMap((d) => [
    ...d.visual.rack.map((slot) => slot.slotId),
    ...AXES.flatMap((axis) => d.axes[axis]?.mappings.map((m) => m.module) ?? []),
    ...(d.toggles ?? []).flatMap((line) => AXES.flatMap((axis) => line[axis]?.mappings.map((m) => m.module) ?? [])),
  ]) ?? []));
  const scope = visualScope(body, id);
  let n = 1;
  while (used.has(`${scope}.${n}`)) n += 1;
  return `${scope}.${n}`;
}

/** Whether a dimension's Auto visuals is on (true unless switched off). */
export function autoVisualsOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId): boolean {
  return bodyOf(rack, body)?.dimensions.find((d) => d.id === id)?.visual.auto !== false;
}

/** The record with a dimension's Auto visuals on or off; stored only when off. */
export function withAutoVisuals(rack: Rack, body: BodyKey, id: DimensionId, auto: boolean): Rack {
  const target = bodyOf(rack, body);
  if (!target) return rack;
  const dimensions = target.dimensions.map((d) => {
    if (d.id !== id) return d;
    const { auto: _was, ...visual } = d.visual;
    return { ...d, visual: auto ? visual : { ...visual, auto: false as const } };
  });
  return { ...rack, bodies: { ...rack.bodies, [body]: { ...target, dimensions } } };
}

/** A dimension's sound rack, on or off (an off dimension keeps its modules for when it comes back). */
export function rackOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId): readonly RackSlot[] {
  return bodyOf(rack, body)?.dimensions.find((d) => d.id === id)?.sound.rack ?? [];
}

/**
 * The record with a dimension's sound rack, and optionally its axis and toggle mappings, replaced in
 * one new record (the rest shared): a rack edit and the mappings it takes along are one change. A
 * module that comes gets its Panel (`arrangePanels`), one that takes another's slot keeps that Panel,
 * and one that leaves takes its Panel and its embedded visual module along; a visual module it only suggested forgets it and stays.
 */
export function withRack(
  rack: Rack,
  body: BodyKey,
  id: DimensionId,
  slots: readonly RackSlot[],
  mappings?: AxisMappings,
  toggles?: readonly ToggleMappings[],
): Rack {
  const target = bodyOf(rack, body);
  if (!target) return rack;
  const dimensions = target.dimensions.map((d) => {
    if (d.id !== id) return d;
    // A slot that left leaves its Panel behind; a new one gets its own; one that now holds another
    // module keeps its Panel, its place in play with it.
    const was = new Map(d.sound.rack.map((slot) => [slot.slotId, slot.moduleId]));
    const kept = new Set(slots.filter((slot) => (was.get(slot.slotId) ?? slot.moduleId) === slot.moduleId).map((slot) => slot.slotId));
    const there = new Set(panelSlots(body, id, slots).map((slot) => slot.slotId));
    const staying = d.visual.panels.every((panel) => there.has(panel.slotId)) ? d.visual.panels : d.visual.panels.filter((panel) => there.has(panel.slotId));
    const panels = arrangePanels(staying, panelSlots(body, id, slots));
    // A visual module embedded in a sound slot that left goes with it; one it only suggested stays, and forgets it.
    const leaves = (slot: VisualSlot) => slot.link !== undefined && !kept.has(slot.link);
    const forgets = (slot: VisualSlot) => slot.suggestedBy !== undefined && !kept.has(slot.suggestedBy);
    const visualRack = d.visual.rack.some((slot) => leaves(slot) || forgets(slot))
      ? d.visual.rack.filter((slot) => !leaves(slot)).map((slot) => {
        if (!forgets(slot)) return slot;
        const { suggestedBy: _gone, ...rest } = slot;
        return rest;
      })
      : d.visual.rack;
    const changed = panels !== d.visual.panels || visualRack !== d.visual.rack;
    return { ...d, sound: { ...d.sound, rack: [...slots] }, ...(changed ? { visual: { ...d.visual, rack: visualRack, panels } } : {}) };
  });
  let next: Rack = { ...rack, bodies: { ...rack.bodies, [body]: { ...target, dimensions } } };
  if (mappings) next = withAxisMappings(next, body, id, mappings);
  toggles?.forEach((line, index) => {
    for (const axis of AXIS_KEYS) next = withToggle(next, body, id, index, axis, { mappings: [...line[axis]] });
  });
  return next;
}

/** A dimension's clip set (the default one when it holds none). */
export function clipsOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId): NoteClipSet {
  return clipSetOf(bodyOf(rack, body)?.dimensions.find((d) => d.id === id)?.sound);
}

/** The record with a dimension's clip set replaced (the default set is stored as none); the rest shared. */
export function withClips(rack: Rack, body: BodyKey, id: DimensionId, clips: NoteClipSet): Rack {
  const target = bodyOf(rack, body);
  if (!target) return rack;
  const dimensions = target.dimensions.map((d) => {
    if (d.id !== id) return d;
    const { clips: _old, ...sound } = d.sound;
    return { ...d, sound: isDefaultClipSet(clips) ? sound : { ...sound, clips } };
  });
  return { ...rack, bodies: { ...rack.bodies, [body]: { ...target, dimensions } } };
}

/** What each toggle of a line flips, per axis. */
export type ToggleMappings = Readonly<Record<AxisKey, readonly ToggleMapping[]>>;

const NO_TOGGLE_MAPPINGS: ToggleMappings = Object.freeze({ x: [], y: [], z: [] });

/** A dimension's toggle lines, on or off (an off dimension keeps them for when it comes back). */
export function toggleLinesOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId): readonly RackToggleLine[] {
  return bodyOf(rack, body)?.dimensions.find((d) => d.id === id)?.toggles ?? [];
}

/** What each toggle of one of a dimension's lines flips (nothing for a line it lacks). */
export function toggleMappingsOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId, line = 0): ToggleMappings {
  const toggles = toggleLinesOf(rack, body, id)[line];
  return toggles ? { x: toggles.x.mappings, y: toggles.y.mappings, z: toggles.z.mappings } : NO_TOGGLE_MAPPINGS;
}

/**
 * The rack with one toggle changed (a new record; the rest shared): `name` null clears it, so the
 * toggle is named after what it flips again.
 */
export function withToggle(
  rack: Rack,
  body: BodyKey,
  id: DimensionId,
  line: number,
  axis: AxisKey,
  change: { name?: string | null; mappings?: ToggleMapping[] },
): Rack {
  const target = bodyOf(rack, body);
  const current = toggleLinesOf(rack, body, id)[line]?.[axis];
  if (!target || !current) return rack;
  const { name: _name, ...rest } = current;
  // A toggle that loses its last switch loses its name too, as an axis does.
  const emptied = !!change.mappings && !change.mappings.length && current.mappings.length > 0;
  const name = change.name === undefined ? (emptied ? undefined : current.name) : change.name || undefined;
  const toggle: RackToggle = {
    ...rest,
    ...(name ? { name } : {}),
    ...(change.mappings ? { mappings: change.mappings } : {}),
  };
  const dimensions = target.dimensions.map((d) => {
    if (d.id !== id) return d;
    const toggles = d.toggles.map((l, i) => (i === line ? { ...l, [axis]: toggle } : l));
    return { ...d, toggles };
  });
  return { ...rack, bodies: { ...rack.bodies, [body]: { ...target, dimensions } } };
}

/** The rack with an axis renamed (a new record; the rest shared): null clears the name (named automatically). */
export function withAxisName(rack: Rack, body: BodyKey, id: DimensionId, axis: AxisKey, name: string | null): Rack {
  const target = bodyOf(rack, body);
  if (!target) return rack;
  const dimensions = target.dimensions.map((d) => {
    if (d.id !== id) return d;
    const { name: _drop, ...rest } = d.axes[axis];
    return { ...d, axes: { ...d.axes, [axis]: name ? { ...rest, name } : rest } };
  });
  return { ...rack, bodies: { ...rack.bodies, [body]: { ...target, dimensions } } };
}

/** A change to what the Orbiter plays in: each field given replaces it, null clears it. */
export type PlayChange = { [K in keyof RackPlay]?: RackPlay[K] | null };

/** The rack with its key, scale, tempo or launch grid changed (a new record): only set values are stored. */
export function withPlay(rack: Rack, change: PlayChange): Rack {
  const merged: Record<string, unknown> = { ...rack.play };
  for (const key of ['tonality', 'tempo', 'launchGrid'] as const) {
    if (!(key in change)) continue;
    if (change[key] == null) delete merged[key];
    else merged[key] = change[key];
  }
  const play = normalizePlay(merged);
  const { play: _old, ...record } = rack;
  return play ? { ...record, play } : record;
}

/** One LFO of the bank as the rack holds it: its default when the rack does not store it. */
export function lfoOf(rack: Rack | null | undefined, id: LfoId): LfoDefinitionRecord {
  return rack?.lfos?.[id] ?? { ...DEFAULT_LFO_DEFINITION };
}

/** The rack with one LFO of the bank set (a new record): an LFO back at its default is not stored. */
export function withLfo(rack: Rack, id: LfoId, definition: LfoDefinitionRecord): Rack {
  const keys = Object.keys(DEFAULT_LFO_DEFINITION) as (keyof LfoDefinitionRecord)[];
  const isDefault = keys.every((key) => definition[key] === DEFAULT_LFO_DEFINITION[key]);
  const { [id]: _was, ...rest } = rack.lfos ?? {};
  const lfos = isDefault ? rest : { ...rest, [id]: { ...definition } };
  const { lfos: _old, ...record } = rack;
  return Object.keys(lfos).length ? { ...record, lfos } : record;
}

/**
 * How many dimensions the Orbiter has, for its LFOs (`lfosOf`): those switched on in its body with the
 * most (World, Moon, Star). A Moon of three on a World of one has three. Null without a rack: all.
 */
export function lfoDimensionsOf(rack: Rack | null | undefined): number | null {
  if (!rack) return null;
  return Math.max(1, ...BODIES.map((body) => bodyOf(rack, body)?.dimensions.filter((d) => d.enabled).length ?? 0));
}

/** The rack's LFO bank as the voice loads it: every LFO, and each World axis's connection by voice dimension. */
export function lfoBankOf(rack: Rack | null | undefined): LfoBankRecord {
  const lfos = Object.fromEntries(LFO_IDS.map((id) => [id, lfoOf(rack, id)])) as LfoBankRecord['lfos'];
  const axes = Object.fromEntries(DIMENSIONS.map((id, i) => [
    WORLD_DIMENSION_KEYS[i],
    Object.fromEntries(AXES.map((axis) => [axis, axisLfoOf(rack, id, axis)])),
  ])) as LfoBankRecord['axes'];
  return { lfos, axes };
}

/** A World axis's connection to its own LFO: at rest when the rack stores none. */
export function axisLfoOf(rack: Rack | null | undefined, id: DimensionId, axis: AxisKey): AxisLfoRecord {
  return bodyOf(rack, 'world')?.dimensions.find((d) => d.id === id)?.axes[axis]?.lfo ?? { offset: DEFAULT_LFO_OFFSET };
}

/** The rack with a World axis's connection set (a new record): at rest it is not stored. */
export function withAxisLfo(rack: Rack, id: DimensionId, axis: AxisKey, lfo: AxisLfoRecord): Rack {
  const target = bodyOf(rack, 'world');
  if (!target) return rack;
  const rests = lfo.offset === DEFAULT_LFO_OFFSET;
  const dimensions = target.dimensions.map((d) => {
    if (d.id !== id) return d;
    const { lfo: _was, ...rest } = d.axes[axis];
    return { ...d, axes: { ...d.axes, [axis]: rests ? rest : { ...rest, lfo: { offset: lfo.offset } } } };
  });
  return { ...rack, bodies: { ...rack.bodies, world: { ...target, dimensions } } };
}

/**
 * One mapping of a body's dimension, as a key (the session's muted mappings are these): a parameter
 * belongs to one axis of the body at most, so the key names it whichever axis holds it.
 */
export function mappingKey({ body, dimension, module, parameter }: { body: BodyKey; dimension: DimensionId; module: string; parameter: string }): string {
  return `${body}.${dimension}\u0000${module.trim()}\u0000${parameter.trim()}`;
}

/**
 * What a voice is handed of one of a body's dimensions: its mappings, the ones the session muted, its
 * toggle lines and the names the author gave (see VoiceAxes).
 */
export function voiceAxesOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId, muted: readonly string[]): VoiceAxes {
  const dimension = bodyOf(rack, body)?.dimensions.find((d) => d.id === id);
  if (!dimension) return NO_VOICE_AXES;
  const mappings = axisMappingsOf(rack, body, id);
  const names = (of: (axis: AxisKey) => string | undefined) =>
    Object.fromEntries(AXIS_KEYS.flatMap((axis) => (of(axis) ? [[axis, of(axis)!]] : [])));
  return {
    mappings,
    muted: AXIS_KEYS.flatMap((axis) => mappings[axis])
      .filter((m) => muted.includes(mappingKey({ body, dimension: id, module: m.module, parameter: m.parameter })))
      .map((m) => mappingId(m.module, m.parameter)),
    toggles: dimension.toggles.map((_, line) => toggleMappingsOf(rack, body, id, line)),
    names: names((axis) => dimension.axes[axis].name),
    toggleNames: dimension.toggles.map((line) => names((axis) => line[axis].name)),
    panels: dimension.visual.panels,
  };
}

/** A knob that drives nothing in a dimension a release checks. */
export interface UnmappedKnob {
  body: BodyKey;
  dimensionId: DimensionId;
  axis: AxisKey;
}

/**
 * The knobs that hold a release back, because they drive nothing (`drivenControls`): body by body,
 * dimension by dimension. Only dimensions that are on count. A Moon or Star dimension with nothing in
 * it (no sound module but its Channel, no visual module, no knob or toggle mapped) is left out: the
 * Orbiter goes without it.
 * Toggles never hold a release back; play hides one that drives nothing.
 */
export function listUnmappedKnobs(rack: Rack | null | undefined): UnmappedKnob[] {
  return BODIES.flatMap((body) => (bodyOf(rack, body)?.dimensions ?? []).filter((d) => d.enabled).flatMap((d) => {
    const driven = drivenControls(voiceAxesOf(rack, body, d.id, []));
    if (!driven || (body !== 'world' && isUnusedDimension(d))) return [];
    return AXES.filter((axis) => !driven.knobs[axis]).map((axis) => ({ body, dimensionId: d.id, axis }));
  }));
}

/** The axes module's name where a module is expected (never a slot id: those are `<body>.<dimension>.sound.<n>`). */
export const AXES_MODULE = 'axes';

/** Whether a module (a slot id, or AXES_MODULE) of a dimension is folded in the drawer. */
export function isFolded(rack: Rack | null | undefined, body: BodyKey, id: DimensionId, module: string): boolean {
  const dimension = bodyOf(rack, body)?.dimensions.find((d) => d.id === id);
  if (!dimension) return false;
  return module === AXES_MODULE ? !!dimension.axesFolded : !!dimensionSlots(dimension).find((slot) => slot.slotId === module)?.folded;
}

/** The rack with one module of a dimension folded or opened (a new record; the rest shared). */
export function withFolded(rack: Rack, body: BodyKey, id: DimensionId, module: string, folded: boolean): Rack {
  const target = bodyOf(rack, body);
  if (!target) return rack;
  // Open is the absence of the flag, so an Orbiter that never folds stores nothing new.
  const flag = <T extends object>(on: T, key: 'folded' | 'axesFolded'): T => {
    const { [key]: _drop, ...rest } = on as T & Record<string, unknown>;
    return (folded ? { ...rest, [key]: true } : rest) as T;
  };
  const dimensions = target.dimensions.map((d) => {
    if (d.id !== id) return d;
    if (module === AXES_MODULE) return flag(d, 'axesFolded');
    return { ...d, sound: { ...d.sound, rack: d.sound.rack.map((slot) => (slot.slotId === module ? flag(slot, 'folded') : slot)) } };
  });
  return { ...rack, bodies: { ...rack.bodies, [body]: { ...target, dimensions } } };
}

/**
 * A slot id no slot of the record carries: `<body>.<dimension>.sound.<n>`, as the record mints them. A
 * slot keeps its id for life (moved, replaced), so what names it (a mapping) keeps naming it.
 */
export function newSlotId(rack: Rack, body: BodyKey, id: DimensionId): string {
  // A mapping still naming a module that has left keeps its id taken: a new module must not inherit it.
  const used = new Set(BODIES.flatMap((b) => bodyOf(rack, b)?.dimensions.flatMap((d) => [
    ...dimensionSlots(d).map((slot) => slot.slotId),
    ...AXES.flatMap((axis) => d.axes[axis]?.mappings.map((m) => m.module) ?? []),
    ...(d.toggles ?? []).flatMap((line) => AXES.flatMap((axis) => line[axis]?.mappings.map((m) => m.module) ?? [])),
  ]) ?? []));
  let n = 1;
  while (used.has(`${body}.${id}.sound.${n}`)) n += 1;
  return `${body}.${id}.sound.${n}`;
}

/**
 * The starting rack: the World alone, its I holding a track player at its defaults, II and III off. The
 * author adds a Moon or a Star when there is something for it to do. An Orbiter with a track and no
 * rack starts from it; a new one from `newOrbiterRack`; the old engine's converter (src/rack/legacy.ts)
 * builds the World alone too.
 */
export function startingRack(): Rack {
  return normalizeRack({
    schemaVersion: RACK_SCHEMA_VERSION,
    bodies: {
      world: {
        dimensions: [
          { id: 'I', sound: { rack: [{ slotId: 'world.I.sound.1', ...AUDIO_PLAYER_SLOT }] } },
          { id: 'II', enabled: false },
          { id: 'III', enabled: false },
        ],
      },
      // The World alone: the author adds a Moon or a Star when there is something for it to do.
      moon: null,
      star: null,
    },
  }) as Rack;
}

/**
 * The rack a just-created Orbiter starts from: the starting rack with nothing in the World's I, so the
 * author picks what goes in the chain. Silent until a source is added (no instrument, nothing loads).
 */
export function newOrbiterRack(): Rack {
  const start = startingRack();
  // Empty but for its Channel, which every World rack keeps.
  return withRack(start, 'world', 'I', rackOf(start, 'world', 'I').filter(isChannel));
}
