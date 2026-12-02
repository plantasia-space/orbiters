// A dimension's clip set: the piano-roll clips it keeps by place, the one that plays, and a launch
// waiting for its beat. Pure: the rack, the voice, the launcher and the UI share it.

import { CLIP_PLACES, DEFAULT_CLIP_LOOP, MAX_CLIP_BEATS, MAX_CLIP_NAME } from './constants';
import type { Clip, ClipLaunch, ClipNote, ClipSet, NoteClip } from './types';
import { clampTo, finite, isNonEmptyString, isPlainObject } from './guards';

/** A launch's beat and start marker off the wire or a store, or none. */
const fitLaunch = (value: unknown): ClipLaunch | undefined =>
  isPlainObject(value) && finite(value.at) && finite(value.start) ? { at: value.at, start: clampTo(value.start, 0, MAX_CLIP_BEATS) } : undefined;

export type NoteClipSet = ClipSet<NoteClip>;

/** A new clip: no notes, the default loop. */
export const emptyClip = (): NoteClip => ({ notes: [], loopStart: DEFAULT_CLIP_LOOP.loopStart, loopLength: DEFAULT_CLIP_LOOP.loopLength });

/** The set a dimension has before anyone drew: one empty clip in place 1, playing. */
export const defaultClipSet = (): NoteClipSet => ({ v: 1, clips: [emptyClip()], playing: 0 });

/** A clip's name, trimmed to `MAX_CLIP_NAME`; undefined when there is none. */
export function clipNameOf(value: unknown): string | undefined {
  if (!isNonEmptyString(value)) return undefined;
  return [...value.trim()].slice(0, MAX_CLIP_NAME).join('');
}

/**
 * A clip as stored: notes with a usable pitch, start and length, values clamped into range, sorted by
 * start (then pitch) so the same clip always serializes the same. A clip with no notes is still a clip
 * (its place, name, loop and start). Null: not a clip at all.
 */
export function normalizeClip(clip: unknown): NoteClip | null {
  if (!isPlainObject(clip)) return null;
  const seen = new Set<string>();
  const notes: ClipNote[] = [];
  for (const raw of Array.isArray(clip.notes) ? clip.notes : []) {
    if (!isPlainObject(raw) || !finite(raw.pitch) || !finite(raw.start) || !finite(raw.length) || raw.length <= 0) continue;
    let id = isNonEmptyString(raw.id) ? raw.id.trim() : '';
    if (!id || seen.has(id)) id = `n${notes.length}`;
    while (seen.has(id)) id = `${id}_`;
    seen.add(id);
    const note: ClipNote = {
      id,
      pitch: clampTo(Math.round(raw.pitch), 0, 127),
      start: clampTo(raw.start, 0, MAX_CLIP_BEATS),
      length: clampTo(raw.length, 1 / 64, MAX_CLIP_BEATS),
      velocity: finite(raw.velocity) ? clampTo(Math.round(raw.velocity), 1, 127) : 100,
    };
    if (finite(raw.release) && Math.round(raw.release) !== 64) note.release = clampTo(Math.round(raw.release), 0, 127);
    if (finite(raw.chance) && raw.chance < 100) note.chance = clampTo(raw.chance, 0, 100);
    if (raw.muted === true) note.muted = true;
    notes.push(note);
  }
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch || (a.id < b.id ? -1 : 1));
  const loopStart = finite(clip.loopStart) ? clampTo(clip.loopStart, 0, MAX_CLIP_BEATS - 1 / 16) : DEFAULT_CLIP_LOOP.loopStart;
  const loopLength = finite(clip.loopLength) && clip.loopLength > 0 ? clampTo(clip.loopLength, 1 / 16, MAX_CLIP_BEATS - loopStart) : DEFAULT_CLIP_LOOP.loopLength;
  const out: NoteClip = { notes, loopStart, loopLength };
  const name = clipNameOf(clip.name);
  if (name) out.name = name;
  // The loop start is the default marker: stored only when it is elsewhere.
  if (finite(clip.start) && clip.start !== loopStart) out.start = clampTo(clip.start, 0, MAX_CLIP_BEATS);
  return out;
}

const place = (value: unknown, count: number): number | null =>
  finite(value) && Number.isInteger(value) && value >= 0 && value < count ? value : null;

/**
 * A clip set as stored: `CLIP_PLACES` places at most (trailing empty ones dropped), a playing place
 * that holds a clip (else none plays), and a waiting launch only with its beat. Absent or unreadable:
 * the default set.
 */
export function normalizeClipSet(value: unknown): NoteClipSet {
  if (!isPlainObject(value) || !Array.isArray(value.clips)) return defaultClipSet();
  const clips = value.clips.slice(0, CLIP_PLACES).map((clip) => normalizeClip(clip));
  while (clips.length && clips[clips.length - 1] === null) clips.pop();
  const playing = value.playing === null ? null : place(value.playing, clips.length);
  const set: NoteClipSet = { v: 1, clips, playing: playing !== null && clips[playing] ? playing : null };
  if (finite(value.at) && ('next' in value)) {
    const next = value.next === null ? null : place(value.next, clips.length);
    if (next === null ? value.next === null : clips[next]) {
      set.next = next;
      set.at = value.at;
    }
  }
  const launched = fitLaunch(value.launched);
  if (launched) set.launched = launched;
  return set;
}

/** Is this the default set (so the rack stores none)? */
export function isDefaultClipSet(set: NoteClipSet): boolean {
  if (set.clips.length !== 1 || set.playing !== 0 || 'next' in set || set.launched) return false;
  const clip = set.clips[0];
  return !!clip && !clip.notes.length && clip.name === undefined && clip.start === undefined
    && clip.loopStart === DEFAULT_CLIP_LOOP.loopStart && clip.loopLength === DEFAULT_CLIP_LOOP.loopLength;
}

/** A dimension's set as the rack holds it, the default when it holds none. */
export const clipSetOf = (sound: { clips?: NoteClipSet } | null | undefined): NoteClipSet => sound?.clips ?? defaultClipSet();

/** The clip at a place, or null (empty, or past the end). */
export const clipAt = <C>(set: ClipSet<C>, n: number | null | undefined): C | null =>
  (n === null || n === undefined ? null : set.clips[n] ?? null);

/** The clip that plays, or null (stopped). */
export const playingClip = (set: NoteClipSet): NoteClip | null => clipAt(set, set.playing);

/** Where a launch plays a clip from: its marker, else its loop start. */
export const clipStartOf = (clip: { start?: number; loopStart: number }): number => clip.start ?? clip.loopStart;

/**
 * Where a clip plays on transport beat `beats`, as its player plays it (clipPlayer's
 * `clipEventsBetween`): from its launch (beat 0 from clip beat 0 with none) straight from the launch's
 * start up to the loop's end (a start past the loop's end: up to its last note), then round the loop;
 * before the launch, round the loop on the same phase. `beat`: the clip beat; `phase`: how far round
 * the loop it is, 0 … 1 (the straight run counts down to the loop's first pass).
 */
export function clipPositionAt(
  clip: Pick<NoteClip, 'notes' | 'loopStart' | 'loopLength'>,
  launched: ClipLaunch | undefined,
  beats: number,
): { beat: number; phase: number } {
  const { at, start } = launched ?? { at: 0, start: 0 };
  const length = clip.loopLength;
  const loopEnd = clip.loopStart + length;
  let straightEnd = loopEnd;
  if (start >= loopEnd) {
    straightEnd = start;
    for (const note of clip.notes) if (!note.muted) straightEnd = Math.max(straightEnd, note.start + note.length);
  }
  // The beat the loop's first pass begins on.
  const firstPass = at + (straightEnd - start);
  const round = length > 0 ? (((beats - firstPass) % length) + length) % length : 0;
  const beat = beats >= at && beats < firstPass ? start + (beats - at) : clip.loopStart + round;
  return { beat, phase: length > 0 ? round / length : 0 };
}

/** How a place reads: its name, else "Clip 3". */
export const clipLabel = (set: NoteClipSet, n: number): string => set.clips[n]?.name ?? `Clip ${n + 1}`;

/** Notes over every place. */
export const clipSetNotes = (set: NoteClipSet): number => set.clips.reduce((sum, clip) => sum + (clip?.notes.length ?? 0), 0);

/** Where an edit of "the clip" goes when no place is named: the playing place, else the first that holds one, else place 1. */
export const editPlaceOf = (set: NoteClipSet): number => set.playing ?? Math.max(0, set.clips.findIndex(Boolean));

/**
 * A place's clip edited: what the edit leaves out of its name and start marker stays the place's.
 * `given`: the edit as its caller wrote it, before it was fitted: a name or start it names, even empty
 * or at the loop's start (which fitting drops), is the edit's (none).
 */
export function editedClip(set: NoteClipSet, n: number, clip: NoteClip, given: object = clip): NoteClip {
  const kept = set.clips[n];
  const { name = 'name' in given ? undefined : kept?.name, start = 'start' in given ? undefined : kept?.start, ...body } = clip;
  // The stored order (as `normalizeClip` writes it): the same clip always reads the same.
  return { ...body, ...(name !== undefined ? { name } : {}), ...(start !== undefined ? { start } : {}) };
}

/**
 * A generator's pattern sent to the piano roll, to go on by hand: a new clip in the first place that
 * holds nothing (no clip, or one untouched: no notes, no name, the default loop, no start marker), named, playing there (a stopped lane starts
 * it, from the transport's beat 0 phase), and a launch waiting goes. Every place full: it replaces the
 * clip that plays.
 */
export function withSentClip(set: NoteClipSet, clip: Clip, name: string): NoteClipSet {
  const untouched = (held: NoteClip) => !held.notes.length && !held.name && held.start === undefined
    && held.loopStart === DEFAULT_CLIP_LOOP.loopStart && held.loopLength === DEFAULT_CLIP_LOOP.loopLength;
  let place = set.clips.findIndex((held) => !held || untouched(held));
  if (place < 0) place = set.clips.length < CLIP_PLACES ? set.clips.length : editPlaceOf(set);
  const named = clipNameOf(name);
  const next = withoutQueued(withClipAt(set, place, { ...clip, ...(named ? { name: named } : {}) }));
  if (next.playing === place) return next;
  // A new place plays from beat 0's phase: the launch of the clip before it is not its own.
  const { launched: _launched, ...rest } = next;
  return { ...rest, playing: place };
}

/** The first empty place, or null (full). */
export function firstFreePlace(set: NoteClipSet, from = 0): number | null {
  for (let n = Math.max(0, from); n < CLIP_PLACES; n += 1) if (!set.clips[n]) return n;
  return null;
}

/** The launch waiting in a set: the place (null = a stop) and its beat; null when nothing waits. */
export function queuedClip<C>(set: ClipSet<C>): { next: number | null; at: number } | null {
  return 'next' in set && set.next !== undefined && finite(set.at) ? { next: set.next, at: set.at } : null;
}

/** A set with nothing waiting (the same object when nothing does). */
function withoutQueued<C>(set: ClipSet<C>): ClipSet<C> {
  if (!('next' in set) && !('at' in set)) return set;
  const { next: _next, at: _at, ...rest } = set;
  return rest;
}

/** The set with a place's clip replaced (null empties it). The playing place keeps playing an empty clip. */
export function withClipAt(set: NoteClipSet, n: number, clip: NoteClip | null): NoteClipSet {
  if (!(n >= 0 && n < CLIP_PLACES)) return set;
  const clips = set.clips.slice();
  while (clips.length <= n) clips.push(null);
  clips[n] = clip;
  while (clips.length && clips[clips.length - 1] === null) clips.pop();
  let out: NoteClipSet = { ...set, clips };
  // An emptied place neither plays nor waits.
  if (!clip && out.playing === n) {
    const { launched: _launched, ...rest } = out;
    out = { ...rest, playing: null };
  }
  if (!clip && queuedClip(out)?.next === n) out = withoutQueued(out);
  return out;
}

/**
 * The set with its places holding `clips` (a grid edit: clips moved, copied, removed, renamed, a
 * scene row gone). What plays goes on playing its clip: where that same clip now stands, else at its
 * own place while that still holds a clip (renamed, or pasted over, there), else it stops; a launch
 * waiting follows its clip the same way, or goes. A copy never takes the play from its original.
 * `playing`: the place that plays, said outright (an undo puts back copies, not the clips themselves).
 */
export function withClips(set: NoteClipSet, clips: readonly (NoteClip | null)[], playing?: number | null): NoteClipSet {
  const placeOf = (clip: NoteClip | null, was: number): number | null => {
    if (!clip) return null;
    const same = clips.indexOf(clip);
    if (same >= 0) return same;
    return clips[was] ? was : null;
  };
  const kept = clips.slice(0, CLIP_PLACES);
  while (kept.length && kept[kept.length - 1] === null) kept.pop();
  let out: NoteClipSet = { ...set, clips: kept };
  const plays = playing !== undefined
    ? (playing !== null && kept[playing] ? playing : null)
    : set.playing === null ? null : placeOf(playingClip(set), set.playing);
  if (plays !== set.playing) {
    const { launched: _launched, ...rest } = out;
    // A clip that moves keeps its launch (its phase); a stopped lane has none.
    out = plays === null ? { ...rest, playing: null } : { ...out, playing: plays };
  }
  const queued = queuedClip(set);
  if (queued && queued.next !== null) {
    const next = placeOf(clipAt(set, queued.next), queued.next);
    out = next === null ? withoutQueued(out) : { ...out, next };
  }
  return out;
}

/** The set with a launch named: `next` (a place, or null = stop) on beat `at`. A new tap replaces the one waiting. */
export function withLaunch<C>(set: ClipSet<C>, next: number | null, at: number): ClipSet<C> {
  if (next !== null && !clipAt(set, next)) return set;
  return { ...set, next, at };
}

/** The set with its waiting launch taken back. */
export const withoutLaunch = <C>(set: ClipSet<C>): ClipSet<C> => withoutQueued(set);

/**
 * The waiting launch made: its place plays (none for a stop), launched on its beat from its clip's start
 * marker (a stop keeps its beat too, so a room can tell it from an older launch), and nothing waits. `fromBeat`: the beat its player made it on, when that is not its `at` (on a
 * transport loop's wrap, the loop's start). The same set when nothing waits.
 */
export function madeLaunch<C extends { start?: number; loopStart: number }>(set: ClipSet<C>, fromBeat?: number): ClipSet<C> {
  const queued = queuedClip(set);
  if (!queued) return set;
  const { next: _next, at: _at, launched: _launched, ...rest } = set;
  const clip = clipAt(set, queued.next);
  const at = fromBeat ?? queued.at;
  if (!clip) return { ...rest, playing: null, launched: { at, start: 0 } };
  const launched: ClipLaunch = { at, start: clipStartOf(clip) };
  return { ...rest, playing: queued.next, launched };
}

/**
 * A set as it is stored: nothing waiting and no launch beat (both are one session's transport). A
 * switch still waiting when it is saved is not made. The same object when nothing changes.
 */
export function restingClipSet(set: NoteClipSet): NoteClipSet {
  if (!('next' in set) && !('at' in set) && !set.launched) return set;
  const { next: _next, at: _at, launched: _launched, ...rest } = set;
  return rest;
}

/**
 * Which place plays and what waits, without the clips: what a launch is, as a room sends it. `next` and
 * `at` come together or not at all.
 */
export interface ClipLaunchState {
  playing: number | null;
  next?: number | null;
  at?: number;
  launched?: ClipLaunch;
}

/** A set's launch state. */
export function launchStateOf<C>(set: ClipSet<C>): ClipLaunchState {
  const out: ClipLaunchState = { playing: set.playing };
  const queued = queuedClip(set);
  if (queued) {
    out.next = queued.next;
    out.at = queued.at;
  }
  if (set.launched) out.launched = { ...set.launched };
  return out;
}

/** A launch state off the wire: its shape, the places in range (whether they hold a clip is the set's to say). Null: none. */
export function fitLaunchState(value: unknown): ClipLaunchState | null {
  if (!isPlainObject(value)) return null;
  const inRange = (n: unknown): n is number => finite(n) && Number.isInteger(n) && n >= 0 && n < CLIP_PLACES;
  if (value.playing !== null && !inRange(value.playing)) return null;
  const out: ClipLaunchState = { playing: value.playing as number | null };
  if ((value.next === null || inRange(value.next)) && finite(value.at)) {
    out.next = value.next as number | null;
    out.at = value.at;
  }
  const launched = fitLaunch(value.launched);
  if (launched) out.launched = launched;
  return out;
}

/**
 * The set with this launch state: a place that holds no clip neither plays nor waits (a stop waits as
 * itself). The clips are the set's own objects.
 */
export function withLaunchState(set: NoteClipSet, state: ClipLaunchState): NoteClipSet {
  const { next: _next, at: _at, launched: _launched, ...rest } = set;
  const playing = state.playing !== null && set.clips[state.playing] ? state.playing : null;
  const out: NoteClipSet = { ...rest, playing };
  if (state.at !== undefined && state.next !== undefined && (state.next === null || set.clips[state.next])) {
    out.next = state.next;
    out.at = state.at;
  }
  // A launch's beat: the playing clip's, or a made stop's (with nothing playing).
  if (state.launched && (playing !== null || state.playing === null)) out.launched = { ...state.launched };
  return out;
}

/**
 * The launch state a room's snapshot names, against what this peer holds. A joiner takes it whole. A
 * peer already there hears every launch as it is made, and a snapshot can be older than the last one
 * it heard, so it keeps its own: while one of its launches waits, when the same place plays (its own
 * phase), when the launch the snapshot waits for is one it made already (the same place playing, or a
 * stop made), and when its last launch is later than the snapshot's. Only a set the snapshot can be
 * newer than is taken.
 */
export function restoredLaunch(local: NoteClipSet, wanted: ClipLaunchState, joining: boolean): ClipLaunchState {
  if (joining) return wanted;
  const mine = launchStateOf(local);
  if (queuedClip(local)) return mine;
  const later = (at: number | undefined) => !!local.launched && (at === undefined || local.launched.at >= at);
  if (wanted.at === undefined) return local.playing === wanted.playing || later(wanted.launched?.at) ? mine : wanted;
  if (local.playing === wanted.next && (wanted.next === null || local.launched)) return mine;
  return later(wanted.at) ? mine : wanted;
}

/**
 * The set with place `n` taken out and the places after it moved up one (a scene row removed): what
 * played or waited after it plays or waits at its new place. The same set when `n` plays or waits
 * there (a playing clip is not removed: launch another first).
 */
export function withoutPlace(set: NoteClipSet, n: number): NoteClipSet {
  const queued = queuedClip(set);
  if (set.playing === n || (queued && queued.next === n) || !(n >= 0 && n < CLIP_PLACES)) return set;
  if (n >= set.clips.length) return set;
  const clips = set.clips.filter((_, k) => k !== n);
  while (clips.length && clips[clips.length - 1] === null) clips.pop();
  const down = (k: number | null) => (k !== null && k > n ? k - 1 : k);
  const out: NoteClipSet = { ...set, clips, playing: down(set.playing) };
  if (queued) out.next = down(queued.next);
  return out;
}
