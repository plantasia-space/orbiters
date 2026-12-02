/**
 * @file src/ui/react/regions/useClipGrid.ts
 * @description The Orbiter's clips as a launch grid: a lane per World dimension that plays notes (a
 * Moon and the Star have no clips, an Audio player's dimension none yet), a row per scene. A scene is
 * place N in every lane, so launching it launches each lane's clip N together on the launch grid, and
 * an empty slot in it stops that lane, as in Ableton.
 *
 * A tap names a launch in a lane's set (`pickClip`), into the rack the Studio saves (one undo step) or
 * the running voice for the session; the launcher (`ClipLaunches`) makes it on its beat. A double click
 * opens a clip in the piano roll without launching it (an empty slot gets a clip there first).
 */
import * as React from 'react';
import type { PatternPadData, PatternPadSweep, PatternRingStep } from 'plantasia.space-design/react/module-components';

import { useEngineDims, useEngineModules, useEnginePanels, useEngineVoiceId } from '../engine/EngineContext';
import { openInPianoRoll } from './pianoRollOpen';
import { pickClip } from '../../../audio/notes/clipLauncher';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { CLIP_PLACES, WORLD_DIMENSION_KEYS } from '../../../rack/constants';
import { clipAt, clipLabel, clipPositionAt, clipNameOf, emptyClip, firstFreePlace, queuedClip, withClips, withoutPlace, type NoteClipSet } from '../../../rack/clipSet';
import type { NoteClip } from '../../../rack/types';
import { useStageSlots } from './stageSlots';
import { surfaceShift } from './surfaceShift';
import { isBusDimensionId } from '../../../audio/mainBus';
import { editingContext } from './editingContext';

/** Does a chain hold a notes instrument? */
const playsNotes = (chain: readonly { moduleId: string }[] | undefined): boolean =>
  !!chain?.some((slot) => {
    const manifest = MODULE_CATALOG.get(slot.moduleId)?.manifest;
    return manifest?.kind === 'instrument' && manifest.plays === 'notes';
  });

/** The most spokes a ring draws: a sixteenth each, up to four bars. */
const MAX_SPOKES = 64;

/** Rings by clip: a clip is replaced, never changed, so its ring is drawn once (the grid re-reads on every rack change). */
const rings = new WeakMap<NoteClip, PatternRingStep[]>();

/** One pass of a clip's loop as a ring: a spoke per sixteenth that a note starts in, longer for a higher note. */
export function clipRing(clip: NoteClip): PatternRingStep[] {
  let ring = rings.get(clip);
  if (!ring) rings.set(clip, (ring = drawRing(clip)));
  return ring;
}

function drawRing(clip: NoteClip): PatternRingStep[] {
  const count = Math.max(1, Math.min(MAX_SPOKES, Math.round(clip.loopLength * 4)));
  const per = clip.loopLength / count;
  const top = new Array<number>(count).fill(-1);
  for (const note of clip.notes) {
    if (note.muted || note.start < clip.loopStart || note.start >= clip.loopStart + clip.loopLength) continue;
    const i = Math.min(count - 1, Math.floor((note.start - clip.loopStart) / per));
    top[i] = Math.max(top[i], note.pitch);
  }
  const played = top.filter((p) => p >= 0);
  const lo = played.length ? Math.min(...played) : 0;
  const hi = played.length ? Math.max(...played) : 0;
  return top.map((p) => ({ on: p >= 0, level: p < 0 ? 0 : hi > lo ? 0.35 + (0.65 * (p - lo)) / (hi - lo) : 0.7 }));
}

/** A lane's place as a pad (an empty one stops the lane). */
export function clipPad(set: NoteClipSet, n: number): PatternPadData {
  const clip = clipAt(set, n);
  const queued = queuedClip(set);
  const state = !clip ? 'empty' : queued?.next === n ? 'queued' : set.playing === n ? 'playing' : 'idle';
  return { number: n + 1, name: clipLabel(set, n), state, steps: clip ? clipRing(clip) : [] };
}

/** The transport as the sweeps need it: running, its tempo, and how often it jumped (a loop's wrap, a seek). */
export interface ClipClock {
  running: boolean;
  beatsPerSec: number;
  jumps: number;
}
type MusicalTime = NonNullable<ReturnType<ReturnType<typeof useEngineModules>['musicalTime']>>;

/** How often the transport is read while a clip plays, ms (as the piano roll reads it). */
const CLOCK_READ_MS = 110;
/** A beat this far off where the clock should be is a jump, not drift. */
const JUMP_BEATS = 0.25;

/** The transport, read while `on` (a clip plays): a new reading only when it starts, stops, changes tempo or jumps. */
function useClipClock(modules: ReturnType<typeof useEngineModules>, on: boolean): ClipClock | null {
  const [clock, setClock] = React.useState<ClipClock | null>(null);
  React.useEffect(() => {
    if (!on) {
      setClock(null);
      return;
    }
    let last: { beats: number; at: number } | null = null;
    let jumps = 0;
    const take = () => {
      const time = modules.musicalTime();
      const now = performance.now();
      if (time?.running && last) {
        const expected = last.beats + ((now - last.at) / 1000) * time.beatsPerSec;
        if (Math.abs(time.beats - expected) > JUMP_BEATS) jumps += 1;
      }
      last = time?.running ? { beats: time.beats, at: now } : null;
      const next = time ? { running: time.running, beatsPerSec: Math.round(time.beatsPerSec * 1e4) / 1e4, jumps } : null;
      setClock((was) => (was && next && was.running === next.running && was.beatsPerSec === next.beatsPerSec && was.jumps === next.jumps ? was : next));
    };
    take();
    const timer = setInterval(take, CLOCK_READ_MS);
    return () => clearInterval(timer);
  }, [modules, on]);
  return clock;
}

/**
 * Where place `n` plays in its loop now, as its pad's sweep; null when it doesn't play. Where the
 * player is (`clipPositionAt`): a straight run from the start marker counts down to the loop's first pass.
 */
export function clipSweep(set: NoteClipSet, n: number, time: MusicalTime | null, clock: ClipClock | null): PatternPadSweep | null {
  const clip = clipAt(set, n);
  if (!clock?.running || !time || set.playing !== n || !clip || !(clip.loopLength > 0) || !(time.beatsPerSec > 0)) return null;
  const heard = time.beats - (time.outputLatencySec ?? 0) * time.beatsPerSec;
  const from = set.launched ?? { at: 0, start: 0 };
  return {
    key: [from.at, from.start, clip.loopStart, clip.loopLength, clock.beatsPerSec, clock.jumps].join('|'),
    seconds: clip.loopLength / time.beatsPerSec,
    phase: clipPositionAt(clip, set.launched, heard).phase,
  };
}

export interface ClipLane {
  dimensionId: string;
  /** "EW:I" (editingContext). */
  label: string;
  set: NoteClipSet;
}

/** A place in the grid: a lane's place. */
export interface ClipSpot {
  dimensionId: string;
  place: number;
}

/**
 * The grid's own state for the session: an Orbiter's rows added and not yet filled, its row picked
 * and its clip picked (each its own). The fold is the player's, one per place (`useClipsFolded`).
 */
interface GridSession {
  rows: number;
  selected: number | null;
  /** The clip (or empty place) picked by its name, for the edits: delete, duplicate, copy, paste. */
  picked: ClipSpot | null;
}
/**
 * One grid per Orbiter, whichever panel shows it (Jamming's, the one under the piano roll): its rows
 * and picks are this one object, so a row added in one is there in the other.
 */
const grids = new WeakMap<object, ReturnType<typeof sessionValue<GridSession>>>();
const gridOf = (rack: object) => {
  let grid = grids.get(rack);
  if (!grid) grids.set(rack, (grid = sessionValue<GridSession>({ rows: 1, selected: null, picked: null })));
  return grid;
};

/** The clip copied or cut, for the session: pasted into any lane of any Orbiter. */
let clipboard: NoteClip | null = null;

/** A value for the session that every mounted reader follows. */
function sessionValue<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (next === value) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/**
 * The Clips panel's fold, for the player over every Orbiter, one per place: Jamming's opens unfolded
 * (launching clips is what it is for); under the piano roll it opens folded, the roll and the other
 * surfaces first, a click on the roll's toolbar away.
 */
const jammingFold = sessionValue(false);
const rollFold = sessionValue(true);
const foldOf = (underRoll: boolean) => (underRoll ? rollFold : jammingFold);
export const useClipsFolded = (underRoll = false): boolean => {
  const fold = foldOf(underRoll);
  return React.useSyncExternalStore(fold.subscribe, fold.get);
};
export const setClipsFolded = (folded: boolean, underRoll = false): void => foldOf(underRoll).set(folded);

/** How tall the player made the Clips section under the piano roll, px (null: its first size). */
const underRollSize = sessionValue<number | null>(null);
export const useClipsUnderRollSize = (): number | null => React.useSyncExternalStore(underRollSize.subscribe, underRollSize.get);
export const setClipsUnderRollSize = (size: number): void => underRollSize.set(size);


export interface ClipGrid {
  lanes: ClipLane[];
  /** Scene rows: the most places any lane holds, the rows added, one at least. */
  rows: number;
  selected: number | null;
  folded: boolean;
  /** Can the picked row go (no lane plays or waits in it)? */
  canRemove: boolean;
  /** Where a lane's place plays in its loop now (its pad's sweep), null when it doesn't. */
  sweep(lane: ClipLane, place: number): PatternPadSweep | null;
  tap(lane: ClipLane, place: number): void;
  /**
   * A pad that toggles (a controller's): a place playing stops its lane on the launch grid (a second
   * press while that stop waits calls it off); anything else is a tap.
   */
  toggle(lane: ClipLane, place: number): void;
  open(lane: ClipLane, place: number): void;
  rename(lane: ClipLane, place: number, name: string): void;
  scene(row: number): void;
  /** Pick a row (again: none), launching nothing: the row − Scene removes. */
  select(row: number): void;
  stopAll(): void;
  addScene(): void;
  removeScene(): void;
  /** The place picked by its name (a clip, or an empty place to paste into), null when none. */
  picked: ClipSpot | null;
  /** Pick a place by its name, launching nothing (its row is picked too). */
  pick(lane: ClipLane, place: number): void;
  /** Move the pick by lanes (dx) and rows (dy), inside the grid. */
  movePick(dx: number, dy: number): void;
  /** The picked clip removed: its place empties (a playing one stops its lane). */
  deletePicked(): void;
  /** The picked clip copied into the next empty place below it in its lane; the copy is picked. */
  duplicatePicked(): void;
  copyPicked(): void;
  cutPicked(): void;
  /** The clip copied or cut, into the picked place (replacing what it holds). */
  pastePicked(): void;
  /** A clip dragged to another place (another lane's too), replacing what it holds; `copy` (⌥/Alt) leaves it where it was too. The target is picked. */
  move(from: ClipSpot, to: ClipSpot, copy: boolean): void;
}

/** The Studio gesture a grid action across lanes is (one undo step). */
const GRID_TURN = 'clip-grid';

/** A World dimension's name as its lane reads ("EW:I", editingContext); null for a dimension with no clips (a Moon's, the Star's). */
export const clipLaneLabel = (dimensionId: string): string | null => (isBusDimensionId(dimensionId) ? null : editingContext(dimensionId)?.text ?? null);

/** The Orbiter's clip grid; null while no World dimension plays notes. */
export function useClipGrid(): ClipGrid | null {
  const modules = useEngineModules();
  const dims = useEngineDims();
  const panels = useEnginePanels();
  const voiceId = useEngineVoiceId();
  const slots = useStageSlots();
  const [, rerender] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => modules.subscribe(rerender), [modules]);
  const store = gridOf(modules);
  const grid = React.useSyncExternalStore(store.subscribe, store.get);
  const update = React.useCallback((next: Partial<GridSession>) => store.set({ ...store.get(), ...next }), [store]);
  // Jamming's fold: under the roll the panel mounts only while its own fold is open.
  const folded = useClipsFolded();

  const chains = modules.getChains();
  const lanes: ClipLane[] = WORLD_DIMENSION_KEYS
    .filter((dimensionId) => playsNotes(chains[dimensionId]))
    .map((dimensionId) => ({ dimensionId, label: clipLaneLabel(dimensionId) ?? dimensionId, set: modules.getClips(dimensionId) }));

  const write = React.useCallback((dimensionId: string, next: NoteClipSet) => {
    if (slots?.setClips) slots.setClips(dimensionId, next, true);
    else modules.editClips(dimensionId, next);
  }, [modules, slots]);
  /** Several lanes written as one action (a scene, Stop all, a row removed): in the Studio, one undo step. */
  const writeAll = (writes: readonly (readonly [string, NoteClipSet])[]) => {
    writes.forEach(([dimensionId, next], i) => {
      if (slots?.setClips) slots.setClips(dimensionId, next, i === writes.length - 1, false, GRID_TURN);
      else modules.editClips(dimensionId, next);
    });
  };
  /**
   * A clip edit over some lanes (clips moved, copied, removed, renamed, a row gone): their places as
   * they are to hold, one undo step in play and in the Studio. A launch is no edit: `write`.
   */
  const editPlaces = (changes: ReadonlyMap<string, readonly (NoteClip | null)[]>) => {
    if (!changes.size) return;
    if (slots?.setClips) {
      const writes = [...changes].map(([dimensionId, clips]) => [dimensionId, withClips(modules.getClips(dimensionId), clips)] as const);
      writes.forEach(([dimensionId, next], i) => slots.setClips!(dimensionId, next, i === writes.length - 1, false, GRID_TURN));
    } else modules.setClipSets([...changes].map(([dimensionId, clips]) => ({ dimensionId, clips })));
  };
  /** A lane's places with some of them changed. */
  const placesWith = (dimensionId: string, put: Readonly<Record<number, NoteClip | null>>, from?: readonly (NoteClip | null)[]) => {
    const clips = [...(from ?? modules.getClips(dimensionId).clips)];
    for (const [n, clip] of Object.entries(put)) {
      while (clips.length <= Number(n)) clips.push(null);
      clips[Number(n)] = clip;
    }
    return clips;
  };
  const clock = () => {
    const time = modules.musicalTime();
    return time ? { running: time.running, beats: time.beats, bar: time.bar, launchGridBars: time.launchGridBars ?? 0 } : null;
  };
  /** A lane's launch of place `n` (null: a stop), on the grid; Shift flips it. The set to write, or null (nothing changes). */
  const launched = (lane: ClipLane, n: number | null, at = clock(), shift = surfaceShift()): readonly [string, NoteClipSet] | null => {
    const now = modules.getClips(lane.dimensionId);
    const next = pickClip(now, n !== null && clipAt(now, n) ? n : null, at, shift);
    return next !== now ? [lane.dimensionId, next] : null;
  };
  /** Each lane's launch of a row (null: stop), one clock read for all: they wait for the same beat. */
  const launchAll = (row: number | null, shift: boolean) => {
    const at = clock();
    writeAll(lanes.map((lane) => launched(lane, row, at, shift)).filter((w) => w !== null));
  };

  const transport = useClipClock(modules, lanes.some((lane) => lane.set.playing !== null));
  if (!lanes.length) return null;
  const time = transport?.running ? modules.musicalTime() : null;
  const rows = Math.min(CLIP_PLACES, Math.max(1, grid.rows, ...lanes.map((lane) => lane.set.clips.length)));
  const selected = grid.selected !== null && grid.selected < rows ? grid.selected : null;
  const canRemove = selected !== null && rows > 1 && lanes.every((lane) => {
    const queued = queuedClip(lane.set);
    return lane.set.playing !== selected && queued?.next !== selected;
  });

  // The pick, while its lane is still in the grid and its place in the rows.
  const picked = grid.picked && grid.picked.place < rows && lanes.some((lane) => lane.dimensionId === grid.picked?.dimensionId) ? grid.picked : null;
  /** The picked place's lane, its set now and its clip. */
  const atPick = () => {
    if (!picked) return null;
    const set = modules.getClips(picked.dimensionId);
    return { ...picked, set, clip: clipAt(set, picked.place) };
  };

  return {
    lanes,
    rows,
    selected,
    picked,
    pick(lane, place) {
      update({ picked: { dimensionId: lane.dimensionId, place }, selected: place });
    },
    movePick(dx, dy) {
      if (!picked) return;
      const at = lanes.findIndex((lane) => lane.dimensionId === picked.dimensionId);
      const lane = lanes[Math.max(0, Math.min(lanes.length - 1, at + dx))];
      const place = Math.max(0, Math.min(rows - 1, picked.place + dy));
      update({ picked: { dimensionId: lane.dimensionId, place }, selected: place });
    },
    deletePicked() {
      const now = atPick();
      if (!now?.clip) return;
      const opened = modules.getOpenClip(now.dimensionId) === now.place;
      editPlaces(new Map([[now.dimensionId, placesWith(now.dimensionId, { [now.place]: null })]]));
      if (opened) modules.openClip(now.dimensionId, null);
    },
    duplicatePicked() {
      const now = atPick();
      if (!now?.clip) return;
      const free = firstFreePlace(now.set, now.place + 1);
      if (free === null) return;
      editPlaces(new Map([[now.dimensionId, placesWith(now.dimensionId, { [free]: structuredClone(now.clip) })]]));
      update({ picked: { dimensionId: now.dimensionId, place: free }, selected: free, rows: Math.max(rows, free + 1) });
    },
    copyPicked() {
      const now = atPick();
      if (now?.clip) clipboard = structuredClone(now.clip);
    },
    cutPicked() {
      const now = atPick();
      if (!now?.clip) return;
      clipboard = structuredClone(now.clip);
      const opened = modules.getOpenClip(now.dimensionId) === now.place;
      editPlaces(new Map([[now.dimensionId, placesWith(now.dimensionId, { [now.place]: null })]]));
      // The roll's pick on the emptied place goes (it would else take whatever lands there next).
      if (opened) modules.openClip(now.dimensionId, null);
    },
    pastePicked() {
      const now = atPick();
      if (now && clipboard) editPlaces(new Map([[now.dimensionId, placesWith(now.dimensionId, { [now.place]: structuredClone(clipboard) })]]));
    },
    move(from, to, copy) {
      if (from.dimensionId === to.dimensionId && from.place === to.place) return;
      const clip = clipAt(modules.getClips(from.dimensionId), from.place);
      if (!clip) return;
      // Moved, the clip itself goes (so if it plays, it plays on from its new place); copied, a copy.
      const put = copy ? structuredClone(clip) : clip;
      const opened = !copy && modules.getOpenClip(from.dimensionId) === from.place;
      // The lane it lands in first, the one it leaves last: a room refusing midway leaves a copy, never a loss.
      const changes = new Map<string, (NoteClip | null)[]>();
      if (from.dimensionId === to.dimensionId) {
        changes.set(to.dimensionId, placesWith(to.dimensionId, copy ? { [to.place]: put } : { [from.place]: null, [to.place]: put }));
      } else {
        changes.set(to.dimensionId, placesWith(to.dimensionId, { [to.place]: put }));
        if (!copy) changes.set(from.dimensionId, placesWith(from.dimensionId, { [from.place]: null }));
      }
      editPlaces(changes);
      // The clip open in the roll goes where it went (moved, not copied): the roll stays on it.
      if (opened) {
        if (from.dimensionId !== to.dimensionId) modules.openClip(from.dimensionId, null);
        modules.openClip(to.dimensionId, to.place);
      }
      update({ picked: { ...to }, selected: to.place, rows: Math.max(rows, to.place + 1) });
    },
    folded,
    canRemove,
    sweep: (lane, place) => clipSweep(lane.set, place, time, transport),
    tap(lane, place) {
      update({ selected: place });
      const next = launched(lane, place);
      if (next) write(...next);
    },
    toggle(lane, place) {
      const now = modules.getClips(lane.dimensionId);
      const queued = queuedClip(now);
      // Playing, with nothing waiting: a stop. Playing, with its stop waiting: the stop is called off.
      if (now.playing === place && (!queued || queued.next === null)) {
        update({ selected: place });
        const next = launched(lane, null);
        if (next) write(...next);
        return;
      }
      this.tap(lane, place);
    },
    open(lane, place) {
      update({ selected: place });
      const now = modules.getClips(lane.dimensionId);
      if (!clipAt(now, place)) editPlaces(new Map([[lane.dimensionId, placesWith(lane.dimensionId, { [place]: emptyClip() })]]));
      openInPianoRoll({ modules, dims, panels, voiceId }, lane.dimensionId, place);
    },
    rename(lane, place, name) {
      const now = modules.getClips(lane.dimensionId);
      const clip = clipAt(now, place);
      if (!clip) return;
      const { name: _old, ...rest } = clip;
      const named = clipNameOf(name);
      editPlaces(new Map([[lane.dimensionId, placesWith(lane.dimensionId, { [place]: named ? { ...rest, name: named } : rest })]]));
    },
    scene(row) {
      update({ selected: row });
      launchAll(row, surfaceShift());
    },
    select(row) {
      update({ selected: selected === row ? null : row });
    },
    stopAll() {
      launchAll(null, false);
    },
    addScene() {
      if (rows < CLIP_PLACES) update({ rows: rows + 1, selected: rows });
    },
    removeScene() {
      if (!canRemove || selected === null) return;
      const changes = new Map<string, (NoteClip | null)[]>();
      const opened: (readonly [string, number])[] = [];
      lanes.forEach((lane) => {
        const now = modules.getClips(lane.dimensionId);
        const next = withoutPlace(now, selected);
        if (next === now) return;
        changes.set(lane.dimensionId, [...next.clips]);
        const open = modules.getOpenClip(lane.dimensionId);
        if (open !== null && open >= selected) opened.push([lane.dimensionId, open]);
      });
      editPlaces(changes);
      // The clip open in the roll moves up with its row; the row's own goes with it.
      opened.forEach(([dimensionId, open]) => modules.openClip(dimensionId, open > selected ? open - 1 : null));
      update({ rows: Math.max(1, rows - 1), selected: null, picked: null });
    },
  };
}
