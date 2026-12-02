/**
 * @file src/input/playSnapshot.ts
 * @description A snapshot of how an Orbiter is being played: where every axis stands, which toggles
 * are on, which LFO each axis reads and whether its output is on, and the nine LFOs of the bank, in
 * every dimension of all three bodies.
 * Capturing reads them from the voice's ParameterManager; recalling writes them back through it, as
 * one more source beside the hand, MIDI, the LFO, a sensor and a Star axis, so the voice's drivers,
 * the screens and a room follow a recall the way they follow any other move. The bank's LFOs and the
 * axes' Offsets are the Orbiter's too: a recall changes them as a hand would.
 *
 * Play state only: nothing here reads or writes the rack. A snapshot holds raw parameter values
 * (an axis in degrees, a speed in Hz) keyed by the ParameterManager's dimension ids.
 *
 * A recall either jumps or glides. A jump is a deliberate act and lands at once. A glide
 * is a modulation: the switches and the stepped values (an LFO's input, its rate in, its Beats rate,
 * its octave) land at once, the continuous values travel over the glide time, and any of them another
 * source moves on the way is given up to that source (the rest keep going).
 *
 * One limit, the room's and not the snapshot's: a room publishes the World's parameters of the
 * active dimension only, so a recall reaches the other players for that dimension and for the Moon
 * and the Star, not for the World's others.
 */
import { AXIS_KEYS } from '../rack';
import { TOGGLE_PARAMS, isToggleOn } from '../audio/modules/toggleDriver';
import { LFO_ON_PARAMS, lfoOnParam, sensorEnableParam } from './enableParams';
import { lfoParam } from './lfoBankModel';
import { getPriority } from '../config/Constants';
import { declareGeneratorSource } from './source/InputRouter';

export const SNAPSHOT_VERSION = 1 as const;
/** How many slots a player keeps snapshots of an Orbiter in: one per key of the number row. */
export const SNAPSHOT_SLOT_COUNT = 10;

/** The number a slot shows, as on the number row: 1 … 9, then 0 for the tenth. */
export const slotNumber = (slot: number): number => (slot + 1) % 10;
/** The slot a number-row digit stands for: 1 … 9 the first nine, 0 the tenth. */
export const slotOfDigit = (digit: number): number => (digit + 9) % 10;

/** Raw parameter values by dimension id, then by parameter name. */
export interface PlaySnapshot {
  version: typeof SNAPSHOT_VERSION;
  dims: Record<string, Record<string, number>>;
}

/**
 * Who a recall writes as: a jump, the switches of a glide and its landing. Over every source a
 * player moves, and under the two that must land everywhere alike: a load's reset and a room's
 * remote write. A value one of those wrote in the same instant stays theirs.
 */
export const SNAPSHOT_SOURCE = 'snapshot';
const JUMP_PRIORITY = getPriority('snapshot');
/**
 * Who a glide travels as: a stream of absolute values and nobody's hand, so a room thins it and
 * keeps it out of its hand-edit bookkeeping. Below every other source, so any of them takes a value.
 */
const GLIDE_SOURCE = 'snapshot-glide';
const GLIDE_PRIORITY = getPriority(GLIDE_SOURCE);
declareGeneratorSource(GLIDE_SOURCE);

/** The longest glide, in ms. */
export const MAX_GLIDE_MS = 60_000;
/** A glide writes as often as a room publishes a moving value. A timer, so it travels in a hidden tab too. */
const GLIDE_FRAME_MS = 33;

/** What lands at once, glide or not: the switches, and the LFO bank's stepped values. */
const SWITCHES: readonly string[] = Object.freeze([
  ...TOGGLE_PARAMS,
  ...LFO_ON_PARAMS,
  ...(['rate-in', 'beats', 'octave'] as const).flatMap((field) => AXIS_KEYS.map((axis) => lfoParam(axis, field))),
]);
/** The LFO bank's continuous values: an LFO's Hz, Shape and Depth, an axis's Offset. */
const LFO_KNOBS: readonly string[] = Object.freeze(
  (['hz', 'shape', 'depth', 'offset'] as const).flatMap((field) => AXIS_KEYS.map((axis) => lfoParam(axis, field))),
);
const CONTINUOUS: readonly string[] = Object.freeze([...AXIS_KEYS, ...LFO_KNOBS]);
/** Every parameter a snapshot holds: the switches first, as a recall writes them. */
export const SNAPSHOT_PARAMS: readonly string[] = Object.freeze([...SWITCHES, ...CONTINUOUS]);
const KNOWN: ReadonlySet<string> = new Set(SNAPSHOT_PARAMS);
const SWITCH: ReadonlySet<string> = new Set(SWITCHES);
const AXIS: ReadonlySet<string> = new Set(AXIS_KEYS);

interface WriteOptions { updateIntent: 'live' | 'commit' }

/** The slice of ParameterManager a snapshot reads and writes. */
export interface SnapshotParams {
  getDimensionIds(name: string): string[] | null;
  getDimensionValue(name: string, dimensionId?: string | null): number | null | undefined;
  /** False when the write was refused. */
  setDimensionValue(name: string, dimensionId: string, value: number, source: unknown, priority: number, options: WriteOptions): unknown;
  getParameter?(name: string): { scale?: string; activeDimensionId?: string | null } | null | undefined;
  /** The room's gate: whether this source may write the parameter in the dimension. */
  writeAllowed?(name: string, source: unknown, dimensionId?: string | null): boolean;
  isParameterLocked?(name: string): boolean;
  isParameterDimensionLocked?(name: string, dimensionId: string): boolean;
}

/** Where every snapshot parameter stands now, in every dimension it has. */
export function capturePlayState(pm: SnapshotParams): PlaySnapshot {
  const dims: PlaySnapshot['dims'] = {};
  for (const name of SNAPSHOT_PARAMS) {
    const ids = pm.getDimensionIds(name);
    if (!ids) continue;
    for (const id of ids) {
      const value = pm.getDimensionValue(name, id);
      if (typeof value === 'number' && Number.isFinite(value)) (dims[id] ??= {})[name] = value;
    }
  }
  return { version: SNAPSHOT_VERSION, dims };
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** A snapshot from outside (storage, the assistant) as one this version reads: unknown parameters and non-numbers dropped. Null when it is not a snapshot. */
export function normalizeSnapshot(value: unknown): PlaySnapshot | null {
  if (!isRecord(value) || value.version !== SNAPSHOT_VERSION || !isRecord(value.dims)) return null;
  // Built from entries: a dimension id is the caller's word, and must never be read off an object.
  const dims: Array<[string, Record<string, number>]> = [];
  for (const [id, values] of Object.entries(value.dims)) {
    if (!isRecord(values)) continue;
    const kept = Object.entries(values).filter((entry): entry is [string, number] =>
      KNOWN.has(entry[0]) && typeof entry[1] === 'number' && Number.isFinite(entry[1]));
    if (kept.length) dims.push([id, Object.fromEntries(kept)]);
  }
  return { version: SNAPSHOT_VERSION, dims: Object.fromEntries(dims) };
}

interface Target { name: string; dimensionId: string; from: number; to: number }

/**
 * What a recall will write: every value of the snapshot the voice still has a place for and does
 * not already stand at (a recall of where the voice is writes, and publishes, nothing). An axis a
 * sensor is driving is left to the sensor, and one whose LFO output the recall leaves on is left to
 * the LFO: either would take it straight back.
 */
function targetsOf(pm: SnapshotParams, snapshot: PlaySnapshot): Target[] {
  const targets: Target[] = [];
  for (const name of SNAPSHOT_PARAMS) {
    const ids = pm.getDimensionIds(name);
    if (!ids || pm.isParameterLocked?.(name)) continue;
    for (const dimensionId of ids) {
      const target = targetOf(pm, snapshot, name, dimensionId);
      if (target) targets.push(target);
    }
  }
  return targets;
}

/** What a recall would write of one value; null when it would leave it (already there, locked, or driven). */
function targetOf(pm: SnapshotParams, snapshot: PlaySnapshot, name: string, dimensionId: string): Target | null {
  const to = Object.hasOwn(snapshot.dims, dimensionId) ? snapshot.dims[dimensionId][name] : undefined;
  const from = pm.getDimensionValue(name, dimensionId);
  if (to === undefined || typeof from !== 'number' || from === to) return null;
  if (pm.isParameterDimensionLocked?.(name, dimensionId)) return null;
  if (AXIS.has(name) && axisIsDriven(pm, snapshot, name, dimensionId)) return null;
  return { name, dimensionId, from, to };
}

/**
 * Whether the voice has left a (normalized) snapshot at one value: a recall of it would write that
 * value again. For a watcher told one value moved: one value read, not the whole snapshot.
 */
export function leftAt(pm: SnapshotParams, snapshot: PlaySnapshot, name: string, dimensionId: string): boolean {
  if (!KNOWN.has(name) || pm.isParameterLocked?.(name)) return false;
  return targetOf(pm, snapshot, name, dimensionId) !== null;
}

function axisIsDriven(pm: SnapshotParams, snapshot: PlaySnapshot, axis: string, dimensionId: string): boolean {
  const on = (name: string, recalled: boolean): boolean => {
    if (!pm.getDimensionIds(name)?.includes(dimensionId)) return false;
    const saved = recalled && Object.hasOwn(snapshot.dims, dimensionId) ? snapshot.dims[dimensionId][name] : undefined;
    return isToggleOn(saved ?? pm.getDimensionValue(name, dimensionId));
  };
  return on(sensorEnableParam(axis), false) || on(lfoOnParam(axis), true);
}

export type RecallRefusal = 'notASnapshot' | 'notAllowed';
/** `written` landed at once, `gliding` are on their way, `refused` were taken in the same instant by a load's reset or a room's write, and stay theirs. */
export type RecallResult =
  | { ok: true; written: number; gliding: number; refused: number }
  | { ok: false; reason: RecallRefusal };

export interface RecallOptions {
  /** 0 (or left out) jumps. */
  glideMs?: number;
  /** The caller's word for what is recalled (a slot), kept with the glide and read back by `glideTag`. */
  tag?: unknown;
}

/** One glide per voice: a new recall, or `stopGlide`, ends the one under way where it stands. */
const glides = new WeakMap<object, { stop: () => void; tag: unknown }>();
/** Who hears a voice's glide start and end. */
const glideListeners = new WeakMap<object, Set<() => void>>();
const glideChanged = (pm: SnapshotParams) => glideListeners.get(pm)?.forEach((listener) => listener());

/** Hear the voice's glides start and end (`isGliding` says which). Returns the unsubscribe. */
export function onGlideChange(pm: SnapshotParams, listener: () => void): () => void {
  let listeners = glideListeners.get(pm);
  if (!listeners) glideListeners.set(pm, (listeners = new Set()));
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** End the voice's glide where it stands. True when one was under way. */
export function stopGlide(pm: SnapshotParams): boolean {
  const glide = glides.get(pm);
  glide?.stop();
  return Boolean(glide);
}

export const isGliding = (pm: SnapshotParams): boolean => glides.has(pm);
/** The tag the recall under way was given; undefined when none is gliding. */
export const glideTag = (pm: SnapshotParams): unknown => glides.get(pm)?.tag;

/** Whether a recall of this snapshot would write nothing: the voice stands where it would leave it. */
export function standsAt(pm: SnapshotParams, value: unknown): boolean {
  const snapshot = normalizeSnapshot(value);
  return snapshot !== null && targetsOf(pm, snapshot).length === 0;
}

/**
 * Put the voice where the snapshot says. All or nothing against the room's gate: a recall the
 * player may not make in full is refused before it writes anything, so nobody hears half of one.
 */
export function recallPlayState(pm: SnapshotParams, value: unknown, options: RecallOptions = {}): RecallResult {
  const snapshot = normalizeSnapshot(value);
  if (!snapshot) return { ok: false, reason: 'notASnapshot' };
  const targets = targetsOf(pm, snapshot);
  const glideMs = Math.min(MAX_GLIDE_MS, Math.max(0, options.glideMs ?? 0));
  const glidesValue = (target: Target) => glideMs > 0 && !SWITCH.has(target.name);
  // Checked for every source a value is written with: a gliding value travels as the glide and
  // lands as the recall.
  const allowed = (t: Target) => pm.writeAllowed!(t.name, SNAPSHOT_SOURCE, t.dimensionId)
    && (!glidesValue(t) || pm.writeAllowed!(t.name, GLIDE_SOURCE, t.dimensionId));
  if (pm.writeAllowed && !targets.every(allowed)) return { ok: false, reason: 'notAllowed' };
  stopGlide(pm);

  const commit: WriteOptions = { updateIntent: 'commit' };
  const moving: Target[] = [];
  let written = 0;
  for (const target of targets) {
    if (glidesValue(target)) moving.push(target);
    else if (pm.setDimensionValue(target.name, target.dimensionId, target.to, SNAPSHOT_SOURCE, JUMP_PRIORITY, commit) !== false) written += 1;
  }
  if (moving.length) glide(pm, moving, glideMs, options.tag);
  return { ok: true, written, gliding: moving.length, refused: targets.length - moving.length - written };
}

interface Travel extends Target {
  /** A speed travels by ratio, so the glide sounds even from slow to fast. */
  byRatio: boolean;
  /** Where the parameter stood after this glide's last write; anything else there is another source's. */
  last: number;
}

function glide(pm: SnapshotParams, targets: Target[], glideMs: number, tag: unknown): void {
  const logarithmic = new Map<string, boolean>();
  let travels: Travel[] = targets.map((target) => {
    if (!logarithmic.has(target.name)) logarithmic.set(target.name, pm.getParameter?.(target.name)?.scale === 'logarithmic');
    return { ...target, byRatio: logarithmic.get(target.name)! && target.from > 0 && target.to > 0, last: target.from };
  });

  const start = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (glides.get(pm)?.stop !== stop) return;
    glides.delete(pm);
    glideChanged(pm);
  };

  const step = () => {
    const t = Math.min(1, (Date.now() - start) / glideMs);
    const still: Travel[] = [];
    for (const travel of travels) {
      // Moved since this glide last wrote it: a hand, MIDI, a Star axis, a load. It is theirs now.
      if (pm.getDimensionValue(travel.name, travel.dimensionId) !== travel.last) continue;
      if (t >= 1) {
        // The landing is the recall's own word, like a jump: nothing else moved the value on the way.
        pm.setDimensionValue(travel.name, travel.dimensionId, travel.to, SNAPSHOT_SOURCE, JUMP_PRIORITY, { updateIntent: 'commit' });
        continue;
      }
      const value = travel.byRatio ? travel.from * (travel.to / travel.from) ** t : travel.from + (travel.to - travel.from) * t;
      // A frame refused (another source wrote in the same instant, maybe just before the recall)
      // keeps its place: the next frame tries again, and a value another source moved is caught
      // above by having moved.
      if (pm.setDimensionValue(travel.name, travel.dimensionId, value, GLIDE_SOURCE, GLIDE_PRIORITY, { updateIntent: 'live' }) === false) {
        still.push(travel);
        continue;
      }
      const landed = pm.getDimensionValue(travel.name, travel.dimensionId);
      if (typeof landed !== 'number') continue;
      travel.last = landed;
      still.push(travel);
    }
    travels = still;
    if (travels.length) schedule();
    else stop();
  };
  // The last frame falls on the glide's end, not a frame past it.
  const schedule = () => { timer = setTimeout(step, Math.min(GLIDE_FRAME_MS, Math.max(0, start + glideMs - Date.now()))); };

  glides.set(pm, { stop, tag });
  glideChanged(pm);
  schedule();
}
