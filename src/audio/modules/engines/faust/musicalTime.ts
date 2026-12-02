/**
 * Musical time on the audio thread: the anchor layer's arithmetic.
 *
 * Three layers, each doing what it is good at:
 *
 * | Layer | Runs | Owns |
 * | -- | -- | -- |
 * | the plan | main thread | play, pause, stop, position, loop, tempo: the Deck and the transport. Unchanged. |
 * | **the anchor** | the worklet, per block, 64-bit | "at sample k of this block: beat b, rate r", from `currentFrame` |
 * | the run | FAUST, per sample, `lib/ps_time.lib` | phasors, step triggers, the running gate |
 *
 * The main thread sends a {@link TransportMessage} only when something changes. The worklet keeps
 * the latest (and any still due), and at every block asks {@link MusicalTimeState.block} what to
 * write: one anchor on the block's first frame, one on the frame a timed message lands, one on
 * each frame a loop wraps. The runtime renders up to each of those frames before applying it, so
 * every anchor lands on its sample.
 *
 * Nothing here is accumulated: every anchor is computed from its message, in doubles, as
 * `position + (frame − atFrame) × rate`. The DSP gets the beat index (exact) and the fraction of
 * that beat, and counts at most one block from there (`ps_time.lib`, "Precision").
 *
 * Pure and dependency-free: the same file is bundled into the worklet runtime by
 * `scripts/faust-build.mjs`, and imported on the main thread.
 */

/** The beat index wraps here: 2^11 · 3^2 · 5 · 7, a whole number of every common bar (`ps_time.lib`). */
export const WRAP_BEATS = 645120;

/**
 * The free LFOs' seconds wrap here: 2^18 s, about 73 hours. A free LFO jumps once at the wrap, on every
 * peer alike (`ps_time.lib`, "The free LFOs' seconds").
 */
export const WRAP_SECONDS = 262144;

/** The key a `ps_time.lib` control carries in its metadata (`[ps_time:<role>]`). */
export const PS_TIME_META_KEY = 'ps_time';

/** The port message that carries a transport message to a unit. */
export const PS_TIME_MESSAGE_TYPE = 'ps-time';

/** The processorOptions field a new unit reads its first transport message from. */
export const PS_TIME_OPTION = 'psTime';

/**
 * The Orbiter's LFO bank on the audio thread (`ps_synth.lib`, "The Orbiter's LFO bank"): the key its
 * controls carry (`[ps_lfo:<index>.<field>]`), the port message that carries the nine definitions,
 * and the processorOptions field a new unit reads them from. Values by role (`'4.hz'`).
 */
export const PS_LFO_META_KEY = 'ps_lfo';
export const PS_LFO_MESSAGE_TYPE = 'ps-lfo';
export const PS_LFO_OPTION = 'psLfo';
export type LfoBankValues = Readonly<Record<string, number>>;

export const isLfoBankValues = (value: unknown): value is LfoBankValues =>
  !!value && typeof value === 'object' && Object.values(value).every((v) => typeof v === 'number' && Number.isFinite(v));

/** A bar's length in beats, as the fraction n / d that `ps_time.lib` counts in (d ≤ 8). */
export interface BarLength {
  n: number;
  d: number;
}

/**
 * The transport as the audio thread hears it, one message per change.
 *
 * From `atFrame` on, the position is `positionBeats`, advancing at `beatsPerSec` while `running`.
 * A loop wraps it from `loop.end` back to `loop.start` once it has reached the loop.
 */
export interface TransportMessage {
  /** Rises on every discontinuity (seek, pause, stop): the DSP tells a jump from a drift by it. */
  epoch: number;
  running: boolean;
  /** Beats at `atFrame`, on the voice's grid (Deck.clock). */
  positionBeats: number;
  /** Beats per second at the tempo, while stopped too. */
  beatsPerSec: number;
  /** In beats, on the same grid. */
  loop: { start: number; end: number } | null;
  /** The context frame the message is true from. */
  atFrame: number;
  tempoBpm: number;
  bar: BarLength;
  /** The Orbiter's launch grid in bars (0: none): a Drum Sequencer's mutes switch on it. */
  launchGridBars?: number;
  /**
   * The context frame (fractional) at which the free LFOs' clock reads 0 s. It runs at one second a
   * second, stopped or not. Alone, the frame the transport last started or jumped, so a free LFO starts
   * over then; in a room, where the room's session clock reads 0, so every peer counts the same seconds.
   */
  secondsOrigin: number;
  /** The seconds are the room's: a free LFO is pulled onto their phase (`ps_synth.lib`, "Rooms"). */
  sharedSeconds: boolean;
}

/** One write of the anchor controls, on an absolute context frame. */
export interface Anchor {
  frame: number;
  /** Beat index, 0 … WRAP_BEATS − 1. */
  whole: number;
  /** Position inside that beat, 0 … 1. */
  frac: number;
  /** Beats per sample. */
  rate: number;
  running: 0 | 1;
  epoch: number;
  barN: number;
  barD: number;
  /** The free LFOs' seconds: whole (0 … WRAP_SECONDS − 1) and the part of one. */
  secWhole: number;
  secFrac: number;
  shared: 0 | 1;
}

const EPOCH_MOD = 1048576;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** A meter's bar, in beats (quarter notes), reduced: 4/4 → 4/1, 6/8 → 3/1, 7/8 → 7/2. */
export function barLength(numerator: number, denominator: number): BarLength {
  const num = Number.isInteger(numerator) && numerator > 0 ? numerator : 4;
  const den = Number.isInteger(denominator) && denominator > 0 ? denominator : 4;
  const n = num * 4;
  const g = gcd(n, den);
  return { n: n / g, d: den / g };
}

/** Is this a message the anchor layer can run from? Anything else is dropped at the port. */
export function isTransportMessage(value: unknown): value is TransportMessage {
  const m = value as Partial<TransportMessage> | null;
  return !!m
    && Number.isFinite(m.epoch)
    && typeof m.running === 'boolean'
    && Number.isFinite(m.positionBeats)
    && Number.isFinite(m.beatsPerSec) && (m.beatsPerSec as number) >= 0
    && Number.isFinite(m.atFrame)
    && Number.isFinite(m.secondsOrigin)
    && typeof m.sharedSeconds === 'boolean'
    && (m.loop === null || (!!m.loop && Number.isFinite(m.loop.start) && Number.isFinite(m.loop.end)))
    && !!m.bar && Number.isInteger(m.bar.n) && Number.isInteger(m.bar.d) && m.bar.n > 0 && m.bar.d > 0;
}

/**
 * The loop that owns `m`'s position while it runs: set, playing, and the position not left past its end.
 * The one guard every reading of the loop uses.
 */
export function runningLoop(m: TransportMessage | null): { start: number; end: number } | null {
  const loop = m?.running && m.beatsPerSec > 0 ? m.loop : null;
  return loop && loop.end > loop.start && m!.positionBeats < loop.end ? loop : null;
}

/** The beat `m` stands on at `frame`, not folded by its loop. */
const rawBeatsAt = (m: TransportMessage, frame: number, sampleRate: number): number =>
  m.positionBeats + ((frame - m.atFrame) * m.beatsPerSec) / sampleRate;

/**
 * A raw beat folded into `loop`: which pass it plays (-1 before the loop's end; it grows by one at each wrap)
 * and the beat there. The one fold every reading of the loop uses (`beatsAt`, the wrap frames, the runs).
 * The pass is the division's alone, so it never goes back as the beat goes on; the beat is held inside the
 * pass it names (the subtraction can round a hair outside it), so the frame a pass begins on reads its start.
 */
function foldBeat(raw: number, loop: { start: number; end: number }): { pass: number; beat: number } {
  if (raw < loop.end) return { pass: -1, beat: raw };
  const length = loop.end - loop.start;
  const pass = Math.floor((raw - loop.start) / length);
  const beat = loop.start + (raw - loop.start - pass * length);
  return { pass, beat: beat < loop.start ? loop.start : beat < loop.end ? beat : loop.end - length * 1e-12 };
}

/** The beat at `frame` under `m`, in doubles, with its loop folded in. */
export function beatsAt(m: TransportMessage, frame: number, sampleRate: number): number {
  if (!m.running) return m.positionBeats;
  const raw = rawBeatsAt(m, frame, sampleRate);
  const loop = runningLoop(m);
  return loop ? foldBeat(raw, loop).beat : raw;
}

/** `frame` is a wrap of `m`'s loop: the fold's pass there is past the one at the frame before. */
export function isLoopWrap(m: TransportMessage, frame: number, sampleRate: number): boolean {
  const loop = runningLoop(m);
  return !!loop && foldBeat(rawBeatsAt(m, frame, sampleRate), loop).pass > foldBeat(rawBeatsAt(m, frame - 1, sampleRate), loop).pass;
}

/**
 * The frames in [from, to) on which `m`'s loop wraps: the first frame of each new pass of the fold, found by
 * the fold itself (`isLoopWrap`), so a wrap the beats see is one here, on the same frame. A wrap anchors the
 * DSP back at the loop start on that sample. A loop of a frame or less wraps on every frame: none is cut.
 */
export function loopWrapFrames(m: TransportMessage, from: number, to: number, sampleRate: number): number[] {
  const loop = runningLoop(m);
  if (!loop) return [];
  const framesPerBeat = sampleRate / m.beatsPerSec;
  const period = (loop.end - loop.start) * framesPerBeat;
  if (!(period > 1)) return [];
  const frames: number[] = [];
  // The k-th crossing is near atFrame + (end − position + k · length) · framesPerBeat, and begins pass k + 1:
  // settled by the fold, whose pass only grows.
  const first = (loop.end - m.positionBeats) * framesPerBeat + m.atFrame;
  const passAt = (frame: number) => foldBeat(rawBeatsAt(m, frame, sampleRate), loop).pass;
  for (let k = Math.max(0, Math.floor((from - first) / period) - 1); ; k += 1) {
    let frame = Math.ceil(first + k * period);
    if (frame - 2 >= to) break;
    while (passAt(frame - 1) > k) frame -= 1;
    while (passAt(frame) <= k) frame += 1;
    if (frame >= to) break;
    if (frame >= from && frames[frames.length - 1] !== frame) frames.push(frame);
  }
  return frames;
}

/** The anchor `m` puts on `frame`. */
export function anchorAt(m: TransportMessage, frame: number, sampleRate: number): Anchor {
  const beats = beatsAt(m, frame, sampleRate);
  const floor = Math.floor(beats);
  // Never before 0: a room's clock estimate may put its first moments a hair before its start.
  const wrapped = Math.max(0, (frame - m.secondsOrigin) / sampleRate) % WRAP_SECONDS;
  const secWhole = Math.floor(wrapped);
  return {
    frame,
    whole: ((floor % WRAP_BEATS) + WRAP_BEATS) % WRAP_BEATS,
    frac: beats - floor,
    rate: m.beatsPerSec / sampleRate,
    running: m.running ? 1 : 0,
    epoch: ((Math.trunc(m.epoch) % EPOCH_MOD) + EPOCH_MOD) % EPOCH_MOD,
    barN: m.bar.n,
    barD: m.bar.d,
    secWhole,
    secFrac: wrapped - secWhole,
    shared: m.sharedSeconds ? 1 : 0,
  };
}

/**
 * The worklet's side: the message in force, the ones still due, and the anchors each block needs.
 * One per unit; every unit handed the same messages computes the same anchors.
 */
export class MusicalTimeState {
  private current: TransportMessage | null = null;
  /** Messages timed after the block being rendered, by frame. */
  private pending: TransportMessage[] = [];

  /** Take a message: in force now if its frame has come, else from its frame. */
  receive(message: TransportMessage): void {
    // A newer message about the same moment or earlier replaces what was still due after it.
    this.pending = this.pending.filter((m) => m.atFrame < message.atFrame);
    this.pending.push(message);
  }

  /** True once a message has arrived: before it, the DSP runs on its defaults (stopped, 120 BPM). */
  get started(): boolean {
    return this.current !== null || this.pending.length > 0;
  }

  /** The anchors for the block [start, start + length), in frame order. */
  block(start: number, length: number, sampleRate: number): Anchor[] {
    const end = start + length;
    // Everything due by the block's first frame is in force from it; the latest wins.
    while (this.pending.length && this.pending[0].atFrame <= start) {
      this.current = this.pending.shift() as TransportMessage;
    }
    const anchors: Anchor[] = [];
    let from = start;
    let message = this.current;
    while (from < end) {
      const next = this.pending.length && this.pending[0].atFrame < end ? this.pending[0] : null;
      const until = next ? next.atFrame : end;
      if (message) {
        anchors.push(anchorAt(message, from, sampleRate));
        for (const frame of loopWrapFrames(message, from + 1, until, sampleRate)) {
          anchors.push(anchorAt(message, frame, sampleRate));
        }
      }
      if (!next) break;
      this.pending.shift();
      message = next;
      this.current = next;
      from = next.atFrame;
    }
    return anchors;
  }
}

/** A straight run of frames [a, b) and the beats [beatA, beatB) it plays; `wrapped`: it starts on a wrap. */
export interface TransportRun { a: number; b: number; beatA: number; beatB: number; wrapped: boolean }

/**
 * The straight runs `m` plays in frames [from, to), cut at its loop's wraps, each with its beats exactly as the
 * loop folds them: a run that ends on a wrap ends at the loop's end, one that starts on a wrap (a wrap on
 * `from` too, or `startsWrapped`) starts at its start, and every other end is the folded beat at its frame, so
 * one block ends exactly where the next begins. The one reading of a run's edges, for every note-layer player.
 */
export function transportRuns(m: TransportMessage, from: number, to: number, sampleRate: number, startsWrapped = false): TransportRun[] {
  if (!m.running || !(m.beatsPerSec > 0) || to <= from) return [];
  const loop = runningLoop(m);
  const wraps = loop ? loopWrapFrames(m, from, to, sampleRate) : [];
  const cuts = [from, ...wraps.filter((frame) => frame > from), to];
  const runs: TransportRun[] = [];
  for (let i = 0; i < cuts.length - 1; i += 1) {
    const a = cuts[i];
    const b = cuts[i + 1];
    if (b <= a) continue;
    const wrapped = !!loop && (i > 0 || wraps[0] === from || startsWrapped);
    const beatA = wrapped ? loop!.start : beatsAt(m, a, sampleRate);
    const beatB = loop && isLoopWrap(m, b, sampleRate) ? loop.end : beatsAt(m, b, sampleRate);
    runs.push({ a, b, beatA, beatB: Math.max(beatA, beatB), wrapped });
  }
  return runs;
}

/** The furthest a takeover's beat may stand from where the one before stopped and still carry on from it. */
const STEER_BEATS = 0.5;
/** Beats this small are rounding: nothing to leave out. */
const EXACT_BEATS = 1e-9;

/**
 * Where the runs of `message` stopped, on `frame`: the last beat they played, and whether that was the loop's
 * end (a wrap is next).
 */
interface Stop { message: TransportMessage; frame: number; beat: number; atWrap: boolean }

/** A note `beats` into a run that begins on frame `a` and ends on `b`: never after `b` (a run of no frames places all on `a`). */
export const runFrame = (a: number, b: number, beats: number, framesPerBeat: number): number => Math.min(b, a + Math.round(beats * framesPerBeat));

const sameLoop = (a: TransportMessage, b: TransportMessage): boolean =>
  (a.loop?.start ?? null) === (b.loop?.start ?? null) && (a.loop?.end ?? null) === (b.loop?.end ?? null);

/**
 * Where a message taking over on `frame` stands against where the one before stopped: `gap` beats ahead
 * (behind when below 0), `from` the beat it stopped on (its loop's start when it stopped on the loop's end:
 * `wrapped`). Where it stopped is what the runs played up to that frame (`stop`: a steer still settling, or
 * messages taken over on one frame, included); without them (the player slept), where `was` stands there. Only for the
 * same run of the transport (the same epoch, still playing, the same loop, both in it or both out) and a gap a
 * steer makes; else null: a jump, played as the new message says.
 */
function takeover(stop: Stop | null, was: TransportMessage | null, next: TransportMessage, frame: number, sampleRate: number): { gap: number; from: number; wrapped: boolean } | null {
  if (!was?.running || !next.running || was.epoch !== next.epoch || !(was.beatsPerSec > 0) || !(next.beatsPerSec > 0)) return null;
  if (!sameLoop(was, next)) return null;
  const loop = runningLoop(next);
  if (!!runningLoop(was) !== !!loop) return null;
  const played = stop && stop.frame === frame && stop.message.epoch === next.epoch && sameLoop(stop.message, next) ? stop : null;
  const wrapped = !!loop && (played ? played.atWrap : isLoopWrap(was, frame, sampleRate));
  const from = wrapped ? loop!.start : played ? played.beat : beatsAt(was, frame, sampleRate);
  const at = loop && isLoopWrap(next, frame, sampleRate) ? loop.start : beatsAt(next, frame, sampleRate);
  // One in the loop and the other before its start: a jump.
  if (loop && (from >= loop.start) !== (at >= loop.start)) return null;
  let gap = at - from;
  // Inside the loop, the shorter way round: a message still before the wrap the one before already took is behind.
  if (loop && from >= loop.start) {
    const length = loop.end - loop.start;
    gap -= Math.round(gap / length) * length;
  }
  return Math.abs(gap) <= STEER_BEATS ? { gap, from, wrapped } : null;
}

/**
 * The transport messages a note-layer player hears, each adopted on its own frame: per block, the
 * straight runs of beats it plays (a loop's wrap cuts a run), and each adoption, so a player can end
 * what it played on a stop or a jump. Every note-layer player (the clip's, the Drum Sequencer's, a clock's
 * Step Sequencer) plays through it, and places a note no later than its run's last frame.
 *
 * A message of the same run of the transport (a steer, a tempo change, a refresh) carries on where the runs
 * stopped, so no beat is played twice or skipped: standing ahead, the beats between play at once (runs of no
 * frames on its first frame); behind, the beats already played are left out of its runs.
 */
export class TransportRuns {
  private current: TransportMessage | null = null;
  private pending: TransportMessage[] = [];
  /** A takeover's gap still to settle: beats to play at once (above 0) or to leave out (below 0). */
  private owed: { gap: number; from: number; wrapped: boolean } | null = null;
  /** Where the runs stopped. */
  private stop: Stop | null = null;
  /** The loop's passes in this epoch: one more at each wrap, two at a jump within it; from 0 in a new epoch. */
  private passes = 0;
  /** The last block's runs: the frame each begins on, the pass it plays, its beats, and the epoch. */
  private marks: Array<[number, number, number, number, number]> = [];

  /** The message in force. */
  get transport(): TransportMessage | null {
    return this.current;
  }

  receive(message: TransportMessage): void {
    this.pending = this.pending.filter((m) => m.atFrame < message.atFrame);
    this.pending.push(message);
  }

  /**
   * The pass of the transport's loop a note of the last block played, and the epoch it played in, by its frame
   * and its beat: the run holding the beat on that frame (runs of no frames share one), else the latest run
   * before it holding the beat (a note placed on the next run's first frame), else the last run begun by then.
   * The pass grows by one at each wrap.
   */
  passAt(frame: number, beat?: number): { epoch: number; pass: number } {
    let last: { epoch: number; pass: number } = { epoch: this.current?.epoch ?? 0, pass: this.passes };
    let holding: { epoch: number; pass: number } | null = null;
    let onFrame: { epoch: number; pass: number } | null = null;
    for (const [at, pass, beatA, beatB, epoch] of this.marks) {
      if (at > frame) break;
      last = { epoch, pass };
      if (beat === undefined || !(beat >= beatA - EXACT_BEATS && beat < beatB)) continue;
      if (at === frame) onFrame = { epoch, pass };
      else holding = { epoch, pass };
    }
    return onFrame ?? holding ?? last;
  }

  /**
   * Block [start, start + length): `adopt(was, next, frame)` as each message takes over, `run(m, a, b,
   * beatA, beatB, wrapped)` for each straight run frames [a, b) while the transport runs.
   */
  block(
    start: number, length: number, sampleRate: number,
    run: (m: TransportMessage, a: number, b: number, beatA: number, beatB: number, wrapped: boolean) => void,
    adopt?: (was: TransportMessage | null, next: TransportMessage, frame: number) => void,
  ): void {
    const end = start + length;
    this.marks = [];
    // A block that does not follow on from the last (the player slept): a skip still owed is stale.
    if (this.stop?.frame !== start) this.owed = null;
    const take = (next: TransportMessage, frame: number) => {
      const was = this.current;
      adopt?.(was, next, frame);
      const owed = takeover(this.stop, was, next, frame, sampleRate);
      this.owed = owed;
      // A jump within the epoch plays its beats in new passes (two on: past a hit counted for the next pass),
      // so nothing it plays again is taken for what was counted before it; a new epoch starts from 0.
      if (!owed) this.passes = was && was.epoch === next.epoch && next.running ? this.passes + 2 : 0;
      // Where it carries on from is where the runs stand now (measured from `was` when the player slept).
      if (owed) this.stop = { message: next, frame, beat: owed.from, atWrap: owed.wrapped };
      this.current = next;
    };
    while (this.pending.length && this.pending[0].atFrame <= start) take(this.pending.shift()!, start);
    let from = start;
    for (;;) {
      const next = this.pending.length && this.pending[0].atFrame < end ? this.pending[0] : null;
      const until = next ? next.atFrame : end;
      const m = this.current;
      if (m) {
        const loop = runningLoop(m);
        const skipping = !!this.owed && this.owed.gap < 0;
        for (const r of this.runs(m, from, until, sampleRate)) {
          if (r.wrapped) this.passes += 1;
          this.marks.push([r.a, this.passes, r.beatA, r.beatB, m.epoch]);
          this.stop = { message: m, frame: until, beat: r.beatB, atWrap: !!loop && r.beatB >= loop.end };
          run(m, r.a, r.b, r.beatA, r.beatB, r.wrapped);
        }
        // Frames whose beats were all left out (a steer behind) played nothing new: the stop moves on with them.
        if (skipping && this.stop) this.stop = { ...this.stop, message: m, frame: until };
      }
      if (!next) break;
      this.pending.shift();
      take(next, next.atFrame);
      from = next.atFrame;
    }
  }

  /** `m`'s runs in frames [from, to), with what a takeover still owes settled on them. */
  private runs(m: TransportMessage, from: number, to: number, sampleRate: number): TransportRun[] {
    const owed = this.owed;
    if (!owed) return transportRuns(m, from, to, sampleRate);
    // Exactly where the runs stopped: on from there (from the loop's start when they stopped on its end).
    if (owed.gap === 0) {
      this.owed = null;
      return transportRuns(m, from, to, sampleRate, owed.wrapped);
    }
    const runs = transportRuns(m, from, to, sampleRate);
    if (owed.gap > 0) {
      // Ahead: the beats between, at once, on the first frame (through the loop's wrap if they cross it).
      this.owed = null;
      const loop = runningLoop(m);
      const reach = owed.from + owed.gap;
      const catchUp: TransportRun[] = loop && reach > loop.end + EXACT_BEATS
        ? [{ a: from, b: from, beatA: owed.from, beatB: loop.end, wrapped: owed.wrapped }, { a: from, b: from, beatA: loop.start, beatB: loop.start + (reach - loop.end), wrapped: true }]
        : [{ a: from, b: from, beatA: owed.from, beatB: loop ? Math.min(reach, loop.end) : reach, wrapped: owed.wrapped }];
      return [...catchUp, ...runs];
    }
    // Behind: leave out the beats already played, run by run (a wrap among them was played already: no new pass,
    // unless the runs stopped on it).
    const framesPerBeat = sampleRate / m.beatsPerSec;
    let skip = -owed.gap;
    const out: TransportRun[] = [];
    for (const r of runs) {
      // Nothing left to leave out but rounding, or the wrap the one before stopped on, still to play: here it is.
      if (skip <= EXACT_BEATS || (r.wrapped && owed.wrapped)) {
        skip = 0;
        out.push(r);
        continue;
      }
      const beats = r.beatB - r.beatA;
      const a = r.a + Math.round(skip * framesPerBeat);
      if (beats <= skip || a >= r.b) {
        skip -= beats;
        continue;
      }
      out.push({ a, b: r.b, beatA: r.beatA + skip, beatB: r.beatB, wrapped: false });
      skip = 0;
    }
    this.owed = skip > EXACT_BEATS ? { ...owed, gap: -skip } : null;
    return out;
  }
}
