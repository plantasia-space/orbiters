/**
 * A player's edit of a rack slot while it plays, as it travels in a room: its shape, how a receiver
 * fits it through the module's own model, how a Drum Sequencer's beats travel as the hits that
 * changed, and what a voice holds that differs from the Orbiter every peer loaded.
 *
 * Pure: no room, no engine. The room layer (`roomSlots.ts`) sends and receives these; the engine
 * context applies them.
 */
import { enumOptions, findParam, valueFromText, type ModuleManifest } from '../audio/modules/schema';
import { DEFAULT_PATTERN } from '../audio/modules/midi-effects/drumSequencer/v1/drums';
import { DRUM_SEQUENCER_ID, normalizeDrumPattern } from '../rack/drumPattern';
import { STEP_SEQUENCER_ID, normalizeStepPatterns } from '../rack/stepPatterns';
import { normalizeAssets } from '../rack/normalize';
import { normalizeClip, type ClipLaunchState } from '../rack/clipSet';
import { CLIP_PLACES } from '../rack/constants';
import type { ClipNote, DrumHit, DrumPattern, NoteClip, SlotPattern } from '../rack/types';
import { fitLane, isAutomationAddress, type AutomationLane } from '../audio/modules/automationPlayer';

/**
 * One beat of a Drum Sequencer, changed: its length or name, the hits set (one per cell, a new hit or
 * a changed one) and the cells cleared (`[voice, step]`). Applied to any copy of the beat it gives the
 * same cells, so a peer that already has them is unchanged by it.
 */
export interface BeatPatch {
  /** 0-based: beat 1 is 0. */
  beat: number;
  bars?: 1 | 2 | 4 | 8;
  /** '' takes the name away. */
  name?: string;
  set?: DrumHit[];
  clear?: [number, number][];
}

/** A slot's values as an edit carries them. */
export type SlotValues = Record<string, number | string>;

/**
 * A slot's edit: some of its values, its pattern (a Step Sequencer's set whole, or null for none), a
 * Drum Sequencer's beats as hits, its assets, its bypass. Every field is optional; one message carries
 * any of them together.
 */
export interface SlotEdit {
  values?: SlotValues;
  pattern?: SlotPattern | null;
  beats?: BeatPatch[];
  assets?: Record<string, string>;
  bypass?: number;
  /** In a snapshot only: its beats were too many for it and come in parts; keep the ones held until they do. */
  partial?: true;
}

/** What a voice's dimension holds that its Orbiter didn't: its slots' edits, its clips by place and their launch, its automation lanes. */
export interface DimensionEdits {
  slots: Record<string, SlotEdit>;
  /** The places whose clip differs from the Orbiter's, by place (null: emptied). A place not listed is the Orbiter's. */
  clips?: Record<number, NoteClip | null>;
  /** In a snapshot only: some clips were too big for it and come as clip messages; keep the ones held until they do. */
  clipsPartial?: true;
  /** Which place plays and what waits, when that differs from the Orbiter's. Absent: as the Orbiter opens. */
  launch?: ClipLaunchState;
  /** Its automation lanes, by address (play state: an Orbiter has none, so every lane is an edit). Absent: none. */
  automation?: Record<string, AutomationLane>;
  /** In a snapshot only: some lanes were too big for it and come as lane messages; keep the ones held until they do. */
  automationPartial?: true;
}

/** A voice's edits, by dimension. A dimension listed says everything about it; one not listed, nothing. */
export type VoiceEdits = Record<string, DimensionEdits>;

/** A slot as the rack handed it, or as it runs. */
export interface SlotContent {
  moduleId: string;
  params?: SlotValues;
  pattern?: SlotPattern;
  assets?: Record<string, string>;
  bypass?: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** The same content: one object, or two that read the same. */
export const sameContent = (a: unknown, b: unknown): boolean =>
  a === b || (a != null && b != null && JSON.stringify(a) === JSON.stringify(b));

/** A value the parameter can take, or undefined when there is none to make of it (an unknown key too). */
export function fitValue(manifest: ModuleManifest | null | undefined, key: string, value: unknown): number | string | undefined {
  const param = findParam(manifest, key);
  if (!param) return undefined;
  if (param.type === 'enum') {
    if (typeof value !== 'string') return undefined;
    const options = enumOptions(manifest, key);
    return !options.length || options.some((option) => option.value === value) ? value : undefined;
  }
  if (param.type === 'text') return typeof value === 'string' ? value.slice(0, param.maxLength) : undefined;
  value = valueFromText(param, value);
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  // Clamped, and whole where the parameter is: a value off its step still plays (an anchor's beat is
  // not always on one), but out of range or fractional where whole it can trap the audio program.
  const clamped = Math.min(param.max, Math.max(param.min, value));
  return param.type === 'int' ? Math.round(clamped) : clamped;
}

/** Values fitted one by one; the ones there is nothing to make of are left out. */
export function fitValues(manifest: ModuleManifest | null | undefined, values: unknown): SlotValues {
  const out: SlotValues = {};
  if (!isObject(values)) return out;
  for (const [key, value] of Object.entries(values)) {
    const fitted = fitValue(manifest, key, value);
    if (fitted !== undefined) out[key] = fitted;
  }
  return out;
}

/** A pattern for this module, as stored, or null when it takes none (or none was given). */
function fitPattern(moduleId: string, pattern: unknown): SlotPattern | null {
  if (pattern == null) return null;
  if (moduleId === STEP_SEQUENCER_ID) return normalizeStepPatterns(pattern);
  if (moduleId === DRUM_SEQUENCER_ID) return normalizeDrumPattern(pattern);
  return null;
}

const BARS = new Set([1, 2, 4, 8]);

/** Beat patches as a receiver keeps them: in range, hits whole numbers. The pattern they make is normalized again. */
function fitBeats(beats: unknown): BeatPatch[] {
  if (!Array.isArray(beats)) return [];
  const out: BeatPatch[] = [];
  for (const raw of beats) {
    if (!isObject(raw) || !Number.isInteger(raw.beat) || (raw.beat as number) < 0 || (raw.beat as number) >= 32) continue;
    const patch: BeatPatch = { beat: raw.beat as number };
    if (BARS.has(raw.bars as number)) patch.bars = raw.bars as BeatPatch['bars'];
    if (typeof raw.name === 'string') patch.name = raw.name;
    if (Array.isArray(raw.set)) patch.set = raw.set.filter((hit): hit is DrumHit => Array.isArray(hit) && hit.length >= 2);
    if (Array.isArray(raw.clear)) {
      patch.clear = raw.clear.filter((cell): cell is [number, number] => Array.isArray(cell) && Number.isInteger(cell[0]) && Number.isInteger(cell[1]));
    }
    out.push(patch);
  }
  return out;
}

/**
 * An edit off the wire, fitted through the module's own model: values in their manifest's ranges, a
 * pattern through its normalizer, assets that can be references, a bypass of 0 … 1. Null when nothing
 * of it is left.
 */
export function fitSlotEdit(moduleId: string, manifest: ModuleManifest | null | undefined, raw: unknown): SlotEdit | null {
  if (!isObject(raw)) return null;
  const edit: SlotEdit = {};
  if ('values' in raw) {
    const values = fitValues(manifest, raw.values);
    if (Object.keys(values).length) edit.values = values;
  }
  if ('pattern' in raw && (moduleId === STEP_SEQUENCER_ID || moduleId === DRUM_SEQUENCER_ID)) edit.pattern = fitPattern(moduleId, raw.pattern);
  if ('beats' in raw && moduleId === DRUM_SEQUENCER_ID) {
    const beats = fitBeats(raw.beats);
    if (beats.length) edit.beats = beats;
  }
  if ('assets' in raw) {
    const assets = normalizeAssets(raw.assets);
    if (assets) edit.assets = assets;
  }
  if (typeof raw.bypass === 'number' && Number.isFinite(raw.bypass)) edit.bypass = Math.min(1, Math.max(0, raw.bypass));
  return Object.keys(edit).length ? edit : null;
}

/** A clip off the wire, as a clip set stores it (null: none). */
export const fitClip = (clip: unknown): NoteClip | null => normalizeClip(clip);

/** A dimension's clips off the wire, by place: the places in range, each clip fitted. */
export function fitClips(raw: unknown): Record<number, NoteClip | null> {
  const out: Record<number, NoteClip | null> = {};
  if (!isObject(raw)) return out;
  for (const [key, clip] of Object.entries(raw)) {
    const place = Number(key);
    if (Number.isInteger(place) && place >= 0 && place < CLIP_PLACES) out[place] = fitClip(clip);
  }
  return out;
}

/** The most parts a clip goes in: a clip at its note cap takes a few. */
export const MAX_CLIP_PARTS = 64;

/** One part of a clip too big for one message: its send's id, its index and how many there are. */
export interface ClipPart {
  id: string;
  i: number;
  n: number;
}

/**
 * A clip as the messages that carry it, each within `budget` bytes: the clip whole when it fits, else
 * the clip with its first notes, then the rest of its notes in order (`{ notes }`), each with its part.
 */
export function clipParts(clip: NoteClip | null, budget: number, id: string): [NoteClip | null | { notes: ClipNote[] }, ClipPart?][] {
  if (!clip || wireSize(clip) <= budget) return [[clip]];
  const { notes, ...head } = clip;
  const room = budget - wireSize(head) - 64;
  const slices: ClipNote[][] = [[]];
  let size = 0;
  for (const note of notes) {
    const bytes = wireSize(note) + 1;
    const limit = slices.length === 1 ? room : budget - 64;
    if (slices[slices.length - 1].length && size + bytes > limit) {
      slices.push([]);
      size = 0;
    }
    slices[slices.length - 1].push(note);
    size += bytes;
  }
  const n = slices.length;
  // Past what a receiver takes: nothing is sent (no clip is that big under the note cap).
  if (n > MAX_CLIP_PARTS) return [];
  return slices.map((slice, i) => [i === 0 ? { ...head, notes: slice } : { notes: slice }, { id, i, n }]);
}

/** A part off the wire, or null. */
export function fitClipPart(raw: unknown): ClipPart | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  const { i, n } = raw;
  if (!Number.isInteger(n) || !Number.isInteger(i) || (n as number) < 1 || (n as number) > MAX_CLIP_PARTS || (i as number) < 0 || (i as number) >= (n as number)) return null;
  return { id: raw.id, i: i as number, n: n as number };
}

/** A dimension's lanes off the wire, by address: the ones that are a lane for something a lane drives. */
export function fitLanes(raw: unknown): Record<string, AutomationLane> {
  const out: Record<string, AutomationLane> = {};
  if (!isObject(raw)) return out;
  for (const [address, lane] of Object.entries(raw)) {
    const fitted = isAutomationAddress(address) ? fitLane(lane) : null;
    if (fitted) out[address] = fitted;
  }
  return out;
}

const cellOf = (hit: DrumHit): number => hit[0] * 1024 + hit[1];

/** The beats as the editor shows them: a slot with none plays the default beat. */
export const drumBeatsOf = (pattern: SlotPattern | null | undefined): DrumPattern =>
  (pattern && Array.isArray((pattern as DrumPattern).beats) ? pattern as DrumPattern : DEFAULT_PATTERN);

/** What changed from `before` to `after`, beat by beat: only the hits that did. */
export function drumPatch(before: DrumPattern, after: DrumPattern): BeatPatch[] {
  const patches: BeatPatch[] = [];
  const count = Math.max(before.beats.length, after.beats.length);
  for (let beat = 0; beat < count; beat += 1) {
    const was = before.beats[beat] ?? { bars: 1 as const, hits: [] };
    const now = after.beats[beat] ?? { bars: 1 as const, hits: [] };
    const patch: BeatPatch = { beat };
    if (was.bars !== now.bars) patch.bars = now.bars;
    if ((was.name ?? '') !== (now.name ?? '')) patch.name = now.name ?? '';
    const old = new Map(was.hits.map((hit) => [cellOf(hit), hit]));
    const set: DrumHit[] = [];
    for (const hit of now.hits) {
      const prior = old.get(cellOf(hit));
      old.delete(cellOf(hit));
      if (!prior || !sameContent(prior, hit)) set.push(hit);
    }
    if (set.length) patch.set = set;
    if (old.size) patch.clear = [...old.values()].map((hit) => [hit[0], hit[1]]);
    if (Object.keys(patch).length > 1) patches.push(patch);
  }
  return patches;
}

/** The beats with the patches applied, normalized as stored. */
export function applyBeats(pattern: DrumPattern, patches: readonly BeatPatch[]): DrumPattern {
  const beats = pattern.beats.map((beat) => ({ ...beat, hits: [...beat.hits] }));
  for (const patch of patches) {
    while (beats.length <= patch.beat) beats.push({ bars: 1, hits: [] });
    const beat = beats[patch.beat];
    if (patch.bars) beat.bars = patch.bars;
    if (patch.name !== undefined) {
      if (patch.name) beat.name = patch.name;
      else delete beat.name;
    }
    const cells = new Map(beat.hits.map((hit) => [cellOf(hit), hit]));
    for (const [voice, step] of patch.clear ?? []) cells.delete(voice * 1024 + step);
    for (const hit of patch.set ?? []) cells.set(cellOf(hit), hit);
    beat.hits = [...cells.values()];
  }
  return normalizeDrumPattern({ v: 1, beats });
}

/** Bytes a value takes as JSON (what the relay counts). */
export const wireSize = (value: unknown): number => JSON.stringify(value)?.length ?? 0;

/**
 * Patches in groups that each fit `budget` bytes, in beat order. A beat larger than the budget on its
 * own goes as its hits in several parts: each part sets some of them and the first also clears.
 */
export function partsOf(patches: readonly BeatPatch[], budget: number): BeatPatch[][] {
  const parts: BeatPatch[][] = [];
  let part: BeatPatch[] = [];
  let size = 0;
  const push = (patch: BeatPatch) => {
    const bytes = wireSize(patch);
    if (part.length && size + bytes > budget) {
      parts.push(part);
      part = [];
      size = 0;
    }
    part.push(patch);
    size += bytes;
  };
  for (const patch of patches) {
    if (wireSize(patch) <= budget) {
      push(patch);
      continue;
    }
    // One beat past the budget: its hits in slices (a hit is ~25 bytes).
    const { set = [], ...head } = patch;
    const per = Math.max(1, Math.floor(budget / 32));
    push({ ...head, set: set.slice(0, per) });
    for (let i = per; i < set.length; i += per) push({ beat: patch.beat, set: set.slice(i, i + per) });
  }
  if (part.length) parts.push(part);
  return parts;
}

/**
 * What a running slot holds that the rack's didn't: the values that differ (but the ones `driven`
 * names, which every peer's axes move by themselves), its pattern (a Drum Sequencer's as the hits that
 * changed), its assets and its bypass. Null when nothing differs.
 */
export function slotEdits(rack: SlotContent, running: SlotContent, driven: (key: string) => boolean): SlotEdit | null {
  const edit: SlotEdit = {};
  const values: SlotValues = {};
  for (const [key, value] of Object.entries(running.params ?? {})) {
    if (rack.params?.[key] !== value && !driven(key)) values[key] = value;
  }
  if (Object.keys(values).length) edit.values = values;
  if (!sameContent(rack.pattern ?? null, running.pattern ?? null)) {
    if (running.moduleId === DRUM_SEQUENCER_ID) {
      const beats = drumPatch(drumBeatsOf(rack.pattern), drumBeatsOf(running.pattern));
      if (beats.length) edit.beats = beats;
    } else {
      edit.pattern = running.pattern ?? null;
    }
  }
  if (!sameContent(rack.assets ?? null, running.assets ?? null)) edit.assets = { ...running.assets };
  if ((rack.bypass ?? 0) !== (running.bypass ?? 0) && !driven('bypass')) edit.bypass = running.bypass ?? 0;
  return Object.keys(edit).length ? edit : null;
}

/**
 * What a slot should hold for an edit made on top of the rack's: the rack's content with the edit
 * over it. A value the edit doesn't name is the rack's, else the manifest's default.
 */
export function slotTarget(
  rack: SlotContent,
  edit: SlotEdit | undefined,
  manifest: ModuleManifest | null | undefined,
  keys: Iterable<string>,
): Required<Pick<SlotContent, 'params'>> & Pick<SlotContent, 'pattern' | 'assets' | 'bypass'> {
  const params: SlotValues = {};
  for (const key of keys) {
    const value = edit?.values?.[key] ?? rack.params?.[key] ?? findParam(manifest, key)?.default;
    if (value !== undefined && value !== null) params[key] = value as number | string;
  }
  let pattern: SlotPattern | undefined = rack.pattern;
  if (edit && 'pattern' in edit) pattern = edit.pattern ?? undefined;
  else if (edit?.beats) pattern = applyBeats(drumBeatsOf(rack.pattern), edit.beats);
  return {
    params,
    pattern,
    assets: edit?.assets ?? rack.assets,
    bypass: edit?.bypass ?? rack.bypass ?? 0,
  };
}
