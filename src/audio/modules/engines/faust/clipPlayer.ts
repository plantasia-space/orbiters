/**
 * The piano roll's clip, played on the audio thread: inside the note layer of a notes instrument
 * (`noteVoicesProcessor.ts`), from the transport the anchor layer hears (`musicalTime.ts`).
 *
 * The clip is input, like a key: its notes enter the instrument's note port, so every MIDI effect in
 * front of it still applies. Each block, the player maps the block's beats into the clip (its loop
 * plays up to the end, then repeats from its start) and strikes the notes whose starts fall inside,
 * each on its own frame; their offs land on theirs. What sounds is a function of the beat and the
 * clip, so every peer of a room plays the same notes, and a seek or a resume needs no stored place.
 *
 * Runs inside the AudioWorkletGlobalScope: it imports only the transport helpers, which are pure.
 */
import { TransportRuns, runFrame, runningLoop, type TransportMessage } from './musicalTime';

/** One note as the player needs it. */
export interface ClipProgramNote {
  id: string;
  pitch: number;
  /** Beats from the clip start. */
  start: number;
  /** Beats. */
  length: number;
  /** 0 … 1. */
  velocity: number;
  /** 0 … 1; 1 plays every pass with no draw. */
  chance: number;
}

/** A clip, ready to play: notes sorted by start, muted ones left out. */
export interface ClipProgram {
  notes: ClipProgramNote[];
  loopStart: number;
  loopLength: number;
  /** Loop on (the host's switch): off, the clip plays once from beat 0 and then stays silent. */
  looping: boolean;
  /** The room's seed: every peer draws the same chances (0 alone). */
  seed: number;
  /** The head dimension the notes play in (the note ledger records it). */
  dimension: string;
  /**
   * A voices model's shared onsets (its steps): under a clock every dimension it sends to counts hits on
   * these, a step with no note here a rest, so its voices stay together. Absent: the clip's own onsets.
   */
  grid?: readonly number[];
  /**
   * Where the clip stands against the transport: on beat `beat` it plays from clip beat `start`, up to the
   * loop's end (the clip's end for a start past it), then repeats its loop. Before `beat` (a seek back, a
   * transport loop's wrap) it plays its loop on the same phase. Absent: clip beat 0 on beat 0.
   */
  origin?: { beat: number; start: number };
}

/** A note that starts inside a span: how far into the span (beats), on which pass, for how long. */
export interface ClipEvent {
  note: ClipProgramNote;
  offset: number;
  pass: number;
  length: number;
}

/**
 * The message a notes unit sends with its clip (`null`: no clip). With `swap`, the clip waits for beat
 * `at` and takes over there (a launch; null: a stop), and the worklet answers with its ticket once it has
 * (`CLIP_SWAP_MESSAGE_TYPE`); without, it replaces the clip in force at once, and a swap waiting stays.
 * `cancel` takes back the swap waiting.
 */
export const CLIP_MESSAGE_TYPE = 'ps-clip';
export type ClipMessage =
  | { type: typeof CLIP_MESSAGE_TYPE; clip: ClipProgram | null; swap?: { at: number; ticket: number } }
  | { type: typeof CLIP_MESSAGE_TYPE; cancel: true };

/**
 * The worklet's answer: the swaps now in force, by ticket, each with the beat its clip plays from (its
 * `at`, or the transport loop's start for one made on the wrap).
 */
export const CLIP_SWAP_MESSAGE_TYPE = 'ps-clip-swapped';
export interface ClipSwapMessage {
  type: typeof CLIP_SWAP_MESSAGE_TYPE;
  made: Array<[ticket: number, beat: number]>;
}

/** The source clip notes sound from: one release ends them all. */
export const CLIP_SOURCE = 'clip';

/**
 * A Latent Generator's loop, played as a clip is (a loop of notes from beat 0) by a second player of
 * its own source: the piano roll's clip waits while the generator plays, and neither ends the other's
 * notes. `null`: nothing to play (none, or the generator Idle).
 */
export const LATENT_MESSAGE_TYPE = 'ps-latent';
export const LATENT_SOURCE = 'latent';
export interface LatentMessage {
  type: typeof LATENT_MESSAGE_TYPE;
  clip: ClipProgram | null;
}

/**
 * A note-layer player's notes as the worklet strikes them (the clip's, the Drum Sequencer's), posted
 * back to the main thread for the screens and meters (display only: the audio never waits on it).
 * `time` is the context's time it sounds; `source` the player's, so a release ends only its notes.
 */
export const CLIP_NOTES_MESSAGE_TYPE = 'ps-clip-notes';
export type ClipNoteEvent =
  | { op: 'on'; time: number; id: string; pitch: number; velocity: number }
  | { op: 'off'; time: number; id: string }
  | { op: 'release'; time: number };
export interface ClipNotesMessage {
  type: typeof CLIP_NOTES_MESSAGE_TYPE;
  /** The player's note source (the clip's when absent). */
  source?: string;
  notes: ClipNoteEvent[];
}

/** A note's draw on a pass, in [0, 1): FNV-1a over (id, pass), mixed with the seed. Same on every peer. */
export function clipDraw(seed: number, id: string, pass: number): number {
  let h = 0x811c9dc5 ^ (seed >>> 0);
  const text = `${id}|${pass}`;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

/** Does the note play on this pass? 100 % always, with no draw. */
export const clipPlays = (clip: ClipProgram, note: ClipProgramNote, pass: number): boolean =>
  note.chance >= 1 || (note.chance > 0 && clipDraw(clip.seed, note.id, pass) < note.chance);

/**
 * Beats this close below an edge count as on it. A span's clip beats come from transport beats by a
 * subtraction that rounds, so a note exactly on a loop's end could land a hair inside the span that ends
 * there and play. Every span's two edges move by the same amount, so spans that meet still share their
 * edge: no note is lost or struck twice.
 */
const EDGE = 1e-9;

/** Notes whose starts fall in clip beats [from, to), with `offset` = the transport beats to reach them. */
function startsIn(clip: ClipProgram, from: number, to: number, base: number, pass: number, cutAt: number | null, out: ClipEvent[]): void {
  const { notes } = clip;
  const first = from - EDGE;
  const last = to - EDGE;
  // First note at or after `first` (notes are sorted by start).
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].start < first) lo = mid + 1; else hi = mid;
  }
  for (let i = lo; i < notes.length && notes[i].start < last; i++) {
    const note = notes[i];
    if (!clipPlays(clip, note, pass)) continue;
    const length = cutAt == null ? note.length : Math.min(note.length, cutAt - note.start);
    if (length > 0) out.push({ note, offset: base + (note.start - from), pass, length });
  }
}

/** Where a clip's last note ends (its loop's end at the least). */
function clipEnd(clip: ClipProgram): number {
  let end = clip.loopStart + clip.loopLength;
  for (const note of clip.notes) end = Math.max(end, note.start + note.length);
  return end;
}

/**
 * The loop's passes over transport beats [b, end): pass 1 begins on `t0` at the loop's start, every pass
 * one loop long (passes before `t0` count down from 0). `from`: the span's first beat, that offsets count from.
 */
function loopPasses(clip: ClipProgram, b: number, end: number, t0: number, from: number, out: ClipEvent[]): void {
  const loopEnd = clip.loopStart + clip.loopLength;
  while (b < end) {
    const pass = 1 + Math.floor((b - t0 + EDGE) / clip.loopLength);
    const passStart = t0 + (pass - 1) * clip.loopLength;
    const passEnd = Math.min(end, passStart + clip.loopLength);
    startsIn(clip, clip.loopStart + (b - passStart), clip.loopStart + (passEnd - passStart), b - from, pass, loopEnd, out);
    b = passEnd;
  }
}

/**
 * The notes that start while the transport moves from beat `from` to `to` (to > from, no transport
 * wrap inside). From its origin the clip plays straight from its start up to the loop's end (a start
 * past the loop's end: up to its last note), then the loop repeats; before its origin, the loop plays on
 * the same phase. A note longer than the loop ends at the loop's end, so nothing hangs over a wrap.
 * Nothing plays before beat 0.
 */
export function clipEventsBetween(clip: ClipProgram, from: number, to: number): ClipEvent[] {
  const out: ClipEvent[] = [];
  if (!(to > from) || !clip.notes.length) return out;
  const at = clip.origin?.beat ?? 0;
  const start = clip.origin?.start ?? 0;
  const lo = Math.max(0, from);
  if (!clip.looping || !(clip.loopLength > 0)) {
    // Once, from its start on its origin, and then silent.
    const b0 = Math.max(lo, at);
    if (b0 < to) startsIn(clip, start + (b0 - at), start + (to - at), b0 - from, 0, null, out);
    return out;
  }
  const loopEnd = clip.loopStart + clip.loopLength;
  const straightEnd = start < loopEnd ? loopEnd : Math.max(start, clipEnd(clip));
  // The beat the loop's first pass begins on.
  const t0 = at + (straightEnd - start);
  const s0 = Math.max(lo, at);
  const s1 = Math.min(to, t0);
  if (s0 < s1) startsIn(clip, start + (s0 - at), start + (s1 - at), s0 - from, 0, straightEnd, out);
  loopPasses(clip, lo, Math.min(to, at), t0, from, out);
  loopPasses(clip, Math.max(lo, t0), to, t0, from, out);
  return out;
}

/** What the player asks the note layer to do, on a frame. */
export type ClipOp =
  | { op: 'on'; frame: number; id: string; pitch: number; velocity: number; beat: number }
  | { op: 'off'; frame: number; id: string }
  | { op: 'release'; frame: number };

/** How far behind its beat a swap still strikes what it missed (a launch "now" reaches the worklet a little late). */
const CATCH_UP_BEATS = 0.5;

/** A clip waiting for its beat: null for a stop. */
interface Swap {
  clip: ClipProgram | null;
  at: number;
  ticket: number;
}

/**
 * The worklet's side: the transport in force, the ones still due, the clip, a clip waiting for its beat,
 * and each block's notes.
 */
export class ClipPlayer {
  /** `source`: whose notes these are (the piano roll's clip, a Latent Generator's loop). */
  constructor(private readonly source: string = CLIP_SOURCE) {}

  private readonly runs = new TransportRuns();
  private clip: ClipProgram | null = null;
  private pending: Swap | null = null;
  /** The swaps made since the last read: ticket and origin beat. */
  private swapped: Array<[number, number]> = [];
  private struck = 0;

  /** The transport in force (a clock reads its epoch, meter and loop). */
  get transport(): TransportMessage | null {
    return this.runs.transport;
  }

  /** The clip in force (null: none, or one with no notes). */
  get current(): ClipProgram | null {
    return this.clip;
  }

  /** The transport loop's pass a frame of the last block played (`TransportRuns.passAt`). */
  passAt(frame: number, beat?: number): { epoch: number; pass: number } {
    return this.runs.passAt(frame, beat);
  }

  /** The head dimension of the clip in force ('' with none). */
  get dimension(): string {
    return this.clip?.dimension ?? this.pending?.clip?.dimension ?? '';
  }

  /** The clip in force, replaced at once (an edit): a swap waiting stays. */
  setClip(clip: ClipProgram | null, frame: number): ClipOp[] {
    this.clip = clip && clip.notes.length ? clip : null;
    // What sounds keeps sounding to its off; a removed clip ends what it played.
    return clip ? [] : [{ op: 'release', frame }];
  }

  /**
   * `clip` takes over on beat `at` (null: a stop, which releases the clip's notes there). It replaces a
   * swap waiting. Made at once when the beat is behind, the transport is stopped, or it seeks or stops
   * while waiting; at or past the transport loop's end, on the wrap.
   */
  swapClip(clip: ClipProgram | null, at: number, ticket: number): void {
    this.pending = { clip, at, ticket };
  }

  /** The swap waiting, taken back. */
  cancelSwap(): void {
    this.pending = null;
  }

  /** The swaps made since the last call: ticket and the beat the clip plays from. */
  takeSwapped(): Array<[number, number]> {
    if (!this.swapped.length) return this.swapped;
    const out = this.swapped;
    this.swapped = [];
    return out;
  }

  receive(message: TransportMessage): void {
    this.runs.receive(message);
  }

  /** `wrapTo`: made on a transport loop's wrap, the clip starts on that beat (the loop's start). */
  private makeSwap(frame: number, ops: ClipOp[], wrapTo?: number): void {
    const swap = this.pending!;
    this.pending = null;
    // A switch keeps the old clip's notes to their offs; a stop releases them on its beat.
    if (!swap.clip) ops.push({ op: 'release', frame });
    let clip = swap.clip;
    // Its beat is past the loop's end, which the transport never reaches again: it starts where the loop does.
    if (clip && wrapTo !== undefined) clip = { ...clip, origin: { beat: wrapTo, start: clip.origin?.start ?? 0 } };
    this.clip = clip && clip.notes.length ? clip : null;
    this.swapped.push([swap.ticket, wrapTo ?? swap.at]);
  }

  /** The clip's notes over one straight run. */
  private play(a: number, b: number, beatA: number, beatB: number, framesPerBeat: number, ops: ClipOp[]): void {
    const clip = this.clip;
    if (!clip) return;
    for (const event of clipEventsBetween(clip, beatA, beatB)) {
      const frame = runFrame(a, b, event.offset, framesPerBeat);
      const id = `${this.source}:${event.note.id}:${event.pass}:${(this.struck++).toString(36)}`;
      ops.push({ op: 'on', frame, id, pitch: event.note.pitch, velocity: event.note.velocity, beat: beatA + event.offset });
      ops.push({ op: 'off', frame: frame + Math.max(1, Math.round(event.length * framesPerBeat)), id });
    }
  }

  /** The ops for block [start, start + length), in no particular order (the caller sorts by frame). */
  block(start: number, length: number, sampleRate: number): ClipOp[] {
    const ops: ClipOp[] = [];
    this.runs.block(start, length, sampleRate, (m, a, b, beatA, beatB, wrapped) => {
      const framesPerBeat = sampleRate / m.beatsPerSec;
      const swap = this.pending;
      if (swap) {
        const loop = runningLoop(m);
        const onWrap = wrapped && !!loop && swap.at >= loop.end - EDGE;
        // Behind already (a launch "now", a peer that hears it late), or past the loop's end and this run
        // begins on the wrap.
        if (swap.at <= beatA + EDGE || onWrap) {
          this.makeSwap(a, ops, onWrap ? loop!.start : undefined);
          // A little behind: what it would have struck since its beat, struck at once.
          const behind = beatA - swap.at;
          if (!onWrap && behind > EDGE && behind <= CATCH_UP_BEATS) this.play(a, a, swap.at, beatA, framesPerBeat, ops);
        } else if (swap.at < beatB) {
          // The run splits on the beat: the old clip before it, the new one from it.
          const split = runFrame(a, b, swap.at - beatA, framesPerBeat);
          this.play(a, split, beatA, swap.at, framesPerBeat, ops);
          this.makeSwap(split, ops);
          this.play(split, b, swap.at, beatB, framesPerBeat, ops);
          return;
        }
      }
      this.play(a, b, beatA, beatB, framesPerBeat, ops);
    }, (was, next, frame) => {
      const jump = !!was && was.running && (!next.running || next.epoch !== was.epoch);
      // A stop, a pause or a jump ends every clip note: the beat moved, so what was sounding is stale.
      if (jump) ops.push({ op: 'release', frame });
      // A swap waiting through a stop or a seek is made at once.
      if (jump && this.pending) this.makeSwap(frame, ops, loopStartIfUnreached(this.pending.at, next));
    });
    // Stopped (or no transport yet): nothing to wait for.
    if (this.pending && !this.runs.transport?.running) this.makeSwap(start, ops, loopStartIfUnreached(this.pending.at, this.runs.transport));
    return ops;
  }
}

/**
 * A swap made early (a stop, a seek) whose beat lies at or past the transport loop's end, which the
 * transport never reaches: it starts where the loop does, as one made on the wrap. Else none.
 */
function loopStartIfUnreached(at: number, m: TransportMessage | null | undefined): number | undefined {
  const loop = m?.loop;
  return loop && loop.end > loop.start && at >= loop.end - EDGE ? loop.start : undefined;
}

/** A stored clip (the rack's) as the player wants it: velocities and chances 0 … 1, muted notes out. */
export function clipProgram(
  clip: { notes: ReadonlyArray<{ id: string; pitch: number; start: number; length: number; velocity: number; chance?: number; muted?: boolean }>; loopStart: number; loopLength: number },
  { looping = true, seed = 0, dimension = '', origin }: { looping?: boolean; seed?: number; dimension?: string; origin?: { beat: number; start: number } } = {},
): ClipProgram {
  return {
    ...(origin && (origin.beat !== 0 || origin.start !== 0) ? { origin: { beat: origin.beat, start: origin.start } } : {}),
    notes: clip.notes
      .filter((n) => !n.muted)
      .map((n) => ({ id: n.id, pitch: n.pitch, start: n.start, length: n.length, velocity: Math.max(0, Math.min(1, n.velocity / 127)), chance: Math.max(0, Math.min(1, (n.chance ?? 100) / 100)) }))
      .sort((a, b) => a.start - b.start),
    loopStart: clip.loopStart,
    loopLength: clip.loopLength,
    looping,
    seed,
    dimension,
  };
}
