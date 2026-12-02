/**
 * Which controls of a released head stay fixed while the Orbiter plays: the ones nothing in play can
 * move. They leave the node's AudioParams and travel as messages (`noteVoicesProcessor.ts`,
 * `VALUE_MESSAGE_TYPE`), because Chrome prepares every AudioParam of a worklet on every block (about
 * 0.7 µs each, changed or not, asleep or not) and a head has hundreds.
 *
 * Decided once per head from the release's own rack (the same release always decides the same), and
 * only for a head built from the release's program: the Studio, where anything can move, keeps them all.
 *
 * A control stays an AudioParam when any of these holds:
 * - an axis or a toggle of any dimension maps it (the axes are how sensors, MIDI, the LFO bank,
 *   automation and room peers reach a module parameter in play);
 * - its module's screen shows in play and can write it: a place of the screen (a corner or a
 *   crosshair), or anything at all when the screen adds handles of its own (sliders, taps, markers);
 * - its module is the generator a play surface edits (the Step Sequencer's steps, the Arpeggiator's grid);
 * - it follows the music or the room (tonality and scale, the room seed), it is expression (bend,
 *   wheel, pressure), or it is an on/off switch or the bypass.
 *
 * A fixed control can still be written in play (a room peer's edit, an undo): as a message, held to its
 * range as its AudioParam was. What this decides is only what a control costs.
 */
import type { FaustArtifact, FaustUiItem } from './faustArtifact';
import { FIXED_META } from './noteVoicesProcessor';
import type { FaustModuleDefinition } from '../../schema';
import { SURFACE_EDITORS, isNumberParam, listParams, type ModuleScreenPlaces } from '../../schema';
import { screenTakesInput } from '../../screenControls';
import type { DevicePanel, RackDimension, RackRecord } from '../../../../rack/types';
import { slotGroupId } from 'entangled-worlds-orbiters-shared/faust';

/** One placed slot of a head, in program order (its controls sit under `slotGroupId(index)`). */
export interface FixedSlot {
  slot: { slotId: string; params?: Record<string, unknown> };
  definition: FaustModuleDefinition;
}

/** Keys that follow the music: the module reads the voice's tonality, or moves with it. */
const MUSIC_KEYS = new Set(['followTonality', 'root', 'scale', 'keyTranspose']);
/** Expression the note layer writes as it plays. */
const EXPRESSION_KEYS = new Set(['bend', 'mod', 'pressure']);
/** Tags whose controls stay: the voice's tonality, the room's seed, expression. */
const KEPT_TAGS = new Set(['tonality', 'room', 'bend', 'mod', 'pressure']);
/** Tags the worklet layers own already: not AudioParams, nothing to decide. */
const LAYER_TAGS = new Set(['lane', 'panic', 'tap', 'carry', 'tune']);

const INPUT_TYPES = new Set(['hslider', 'vslider', 'nentry', 'checkbox', 'button']);

/** The dimension whose sound rack holds the slot (an id is kept for life, so it may name another). */
function dimensionOfSlot(rack: RackRecord, slotId: string): RackDimension | null {
  for (const body of Object.values(rack.bodies)) {
    const found = body?.dimensions.find((dimension) => dimension.sound?.rack?.some((slot) => slot.slotId === slotId));
    if (found) return found;
  }
  return null;
}

/** Every `slotId` → keys an axis or a toggle maps, in any body: a mapping names its slot. */
function mappedKeys(rack: RackRecord): Map<string, Set<string>> {
  const mapped = new Map<string, Set<string>>();
  const add = (module: string, parameter: string) => {
    let keys = mapped.get(module);
    if (!keys) mapped.set(module, (keys = new Set()));
    keys.add(parameter);
  };
  for (const body of Object.values(rack.bodies)) {
    for (const dimension of body?.dimensions ?? []) {
      for (const axis of Object.values(dimension.axes ?? {})) axis.mappings.forEach((m) => add(m.module, m.parameter));
      for (const line of dimension.toggles ?? []) {
        for (const toggle of Object.values(line)) toggle.mappings.forEach((m) => add(m.module, m.parameter));
      }
    }
  }
  return mapped;
}

/** Shows in play: its Panel is on (a released rack is arranged at load, so every slot has one). */
function screenShows(dimension: RackDimension | null, slotId: string): boolean {
  const panel = dimension?.visual?.panels?.find((p: DevicePanel) => p.slotId === slotId);
  return panel ? panel.on : true;
}

/**
 * The keys a module's screen can write in play, or `'all'` when its screen adds handles of its own
 * beyond the manifest's places (a step editor, a band's marker), which may write any of its parameters.
 */
export function screenWrites(definition: FaustModuleDefinition, values: Record<string, unknown> = {}): ReadonlySet<string> | 'all' {
  if (!definition.screen) return new Set();
  // The screen as play draws it: every parameter at its stored value, or its default.
  const current = { ...Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, param.default])), ...values };
  const noop = () => {};
  let own: Record<string, unknown> | null | undefined;
  try {
    own = definition.screen(current as never, {
      bypassed: false, onParamChange: noop, onParamCommit: noop, onParamsCommit: noop, onPageChange: noop, playing: true,
      context: {}, mappings: {}, switches: {}, pages: {}, locks: {}, asset: null, spectrum: null, readings: null, track: null,
      format: (_param: unknown, value: number) => String(value), caption: (param: { key?: string }) => param.key ?? '',
    } as never) as Record<string, unknown> | null | undefined;
  } catch {
    // A screen that can't be drawn without its live context: keep everything, rather than guess.
    return 'all';
  }
  if (own && screenTakesInput(own as never)) return 'all';
  const places: ModuleScreenPlaces = definition.manifest.screen ?? {};
  const names = [places.topLeft, places.topRight, places.bottomLeft, places.bottomRight, ...(places.crosshairs ?? []).flatMap((c) => [c.x, c.y])]
    .filter((name): name is string => typeof name === 'string');
  const keys = new Set<string>();
  // A place names a parameter or a slot several share (Delay's Time): every one it can resolve to.
  for (const { param } of listParams(definition.manifest)) {
    if (names.includes(param.key) || (isNumberParam(param) && param.slot && names.includes(param.slot))) keys.add(param.key);
  }
  return keys;
}

/** A generator a play surface edits: every control of it can move in play. */
const hasSurface = (definition: FaustModuleDefinition): boolean =>
  (definition.manifest.groups ?? []).some((group) => !!group.surface && (SURFACE_EDITORS as readonly string[]).includes(group.surface));

/** A module's controls by label (`dsp.controls` maps a key to its label, which may hold a group path). */
function keysByLabel(definition: FaustModuleDefinition): Map<string, string> {
  return new Map(Object.entries(definition.manifest.dsp?.controls ?? {}).map(([key, label]) => [String(label), key]));
}

function tagsOf(item: FaustUiItem): Map<string, string> {
  const tags = new Map<string, string>();
  const meta = Array.isArray(item.meta) ? (item.meta as Array<Record<string, unknown>>) : [];
  for (const entry of meta) for (const [key, value] of Object.entries(entry)) tags.set(key, String(value));
  return tags;
}

/**
 * The paths of a released head's controls that stay fixed while it plays. `ui` is the head program's
 * UI (both programs of a two-program head); `placed` its Faust slots in program order.
 */
export function fixedControls(rack: RackRecord, placed: readonly FixedSlot[], ui: readonly FaustUiItem[]): Set<string> {
  const mapped = mappedKeys(rack);
  const kept = placed.map(({ slot, definition }) => {
    const dimension = dimensionOfSlot(rack, slot.slotId);
    const all = hasSurface(definition);
    const screen = !all && screenShows(dimension, slot.slotId) ? screenWrites(definition, slot.params ?? {}) : new Set<string>();
    return { all: all || screen === 'all', screen: screen === 'all' ? new Set<string>() : screen, mapped: mapped.get(slot.slotId) ?? new Set<string>(), keys: keysByLabel(definition) };
  });
  const groups = new Map(placed.map((_, index) => [slotGroupId(index), index]));
  const fixed = new Set<string>();
  const walk = (items: readonly FaustUiItem[]) => {
    for (const item of items) {
      if (item.items) { walk(item.items); continue; }
      if (!item.address || !INPUT_TYPES.has(item.type ?? '')) continue;
      const tags = tagsOf(item);
      if (tags.has('ps_time') || tags.has('ps_lfo')) continue;
      const role = tags.get('ps_notes');
      if (role && (LAYER_TAGS.has(role) || KEPT_TAGS.has(role))) continue;
      const parts = item.address.split('/');
      // Its slot: the nearest group of the head's slots above it.
      let index: number | undefined;
      let at = parts.length - 2;
      for (; at > 0 && index === undefined; at -= 1) index = groups.get(parts[at]);
      // Not under one of the head's slots: nothing says what it is, so it stays.
      if (index === undefined) continue;
      const slot = kept[index];
      if (slot.all) continue;
      // A label its module doesn't list: what moves it can't be told, so it stays.
      // Its label: the path below its slot's group (a label may name a group of its own).
      const key = slot.keys.get(parts.slice(at + 2).join('/')) ?? null;
      if (key === null || slot.mapped.has(key) || slot.screen.has(key)) continue;
      if (MUSIC_KEYS.has(key) || EXPRESSION_KEYS.has(key) || key === 'bypass' || /On$/.test(key)) continue;
      fixed.add(item.address);
    }
  };
  walk(ui);
  return fixed;
}

/**
 * The released program with its fixed controls listed (`FIXED_META`), under a processor name of its
 * own: a processor's AudioParams are fixed when it is registered, so another list is another
 * registration. The compiled programs are the same (they are cached by their own names).
 */
export function withFixedControls(artifact: FaustArtifact, paths: ReadonlySet<string>): FaustArtifact {
  const list = [...paths].sort();
  // Two 32-bit hashes of the list (FNV-1a, two seeds) and its length: two lists never share a name in practice.
  const text = list.join('\n');
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ text.charCodeAt(i), 0x811c9dc5) >>> 0;
  }
  return {
    ...artifact,
    processorName: `${artifact.processorName}_f${list.length}_${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`,
    ...(artifact.chain ? {} : { wasmOf: artifact.wasmOf ?? artifact.processorName }),
    dspMeta: { ...artifact.dspMeta, [FIXED_META]: list } as FaustArtifact['dspMeta'],
  };
}
