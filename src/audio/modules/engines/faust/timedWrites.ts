/**
 * Values written together on a beat: a Step Sequencer's pattern switch on the launch grid.
 *
 * A unit's controls are AudioParams, and its worklet runtime applies a scheduled change on its own
 * frame, inside a block. So a set of values scheduled a little before a beat's frame is in force from
 * that beat on, on the sample, with nothing for a timer to be late for. The frame comes from the
 * transport message in force (`musicalTime.ts`), the one the worklet extrapolates from: when the plan
 * changes (a tempo, a seek, a steer of the rate), the write is planned again. Stopped, or with its
 * beat already behind (a peer that hears a switch late), the values are written at once.
 */
import type { TransportMessage } from './musicalTime';

/**
 * How far ahead of its beat a write lands, in frames. The Step Sequencer copies its steps into tables
 * one a sample, 32 samples a pass, so a pattern needs at least that; the rest is margin. Nothing reads
 * the new values in between: the step before struck long before, and held what it plays.
 */
export const LEAD_FRAMES = 96;

/**
 * The frame beat `beat` starts on under `m`, or null: stopped, or the beat is not ahead. Inside the
 * transport's loop a beat at or past its end is the wrap (the loop's start).
 *
 * `nowFrame` is where the clock stands: the message may be old, and the playhead may have wrapped its
 * loop since, so "ahead" is counted from where the playhead is now. Without it, from the message.
 */
export function frameOfBeat(m: TransportMessage, beat: number, sampleRate: number, nowFrame?: number): number | null {
  if (!m.running || !(m.beatsPerSec > 0)) return null;
  const framesPerBeat = sampleRate / m.beatsPerSec;
  let position = m.positionBeats;
  let frame = m.atFrame;
  if (nowFrame !== undefined && nowFrame > frame) {
    position += (nowFrame - frame) / framesPerBeat;
    frame = nowFrame;
  }
  const looped = m.loop && m.loop.end > m.loop.start && m.positionBeats < m.loop.end ? m.loop : null;
  if (looped && position >= looped.end) position = looped.start + ((position - looped.start) % (looped.end - looped.start));
  const target = looped && beat >= looped.end ? looped.end : beat;
  if (!(target > position)) return null;
  return frame + (target - position) * framesPerBeat;
}

/** What a write needs of an AudioParam. */
export interface TimedParam {
  setValueAtTime(value: number, time: number): unknown;
  cancelScheduledValues(time: number): unknown;
}

export type TimedWrite = readonly [param: TimedParam, value: number];

export interface TimedWrites {
  /**
   * Write `writes` from beat `atBeat` on; `done` is called once they are in force, or with false when
   * they are let go unmade (`dispose`). One set per id: a new one takes the place of the one waiting.
   */
  set(id: string, writes: readonly TimedWrite[], atBeat: number, done?: (inForce?: boolean) => void): void;
  /** Take back the set waiting under `id`. True when one was. */
  cancel(id: string): boolean;
  /** The transport's plan changed: every set waiting is planned again. */
  replan(): void;
  dispose(): void;
}

interface Waiting {
  writes: readonly TimedWrite[];
  atBeat: number;
  /** The context time its values are scheduled for; null: not scheduled yet. */
  time: number | null;
  timer: ReturnType<typeof setTimeout> | null;
  done?: (inForce?: boolean) => void;
}

export interface TimedWritesOptions {
  /** The audio clock, in seconds. */
  now(): number;
  sampleRate(): number;
  /** The transport message in force, or null (no transport: written at once). */
  message(): TransportMessage | null;
}

export function createTimedWrites({ now, sampleRate, message }: TimedWritesOptions): TimedWrites {
  const waiting = new Map<string, Waiting>();

  const unschedule = (entry: Waiting): void => {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    if (entry.time !== null && entry.time > now()) entry.writes.forEach(([param]) => param.cancelScheduledValues(entry.time!));
    entry.time = null;
  };

  const finish = (id: string, entry: Waiting): void => {
    if (entry.timer) clearTimeout(entry.timer);
    waiting.delete(id);
    entry.done?.();
  };

  /** Told once the scheduled time has passed; a timer early by a hair looks again. */
  const watch = (id: string, entry: Waiting): void => {
    const check = (): void => {
      entry.timer = null;
      if (waiting.get(id) !== entry) return;
      if (entry.time !== null && now() < entry.time) entry.timer = setTimeout(check, Math.max(1, (entry.time - now()) * 1000 + 4));
      else finish(id, entry);
    };
    entry.timer = setTimeout(check, Math.max(1, ((entry.time ?? now()) - now()) * 1000 + 4));
  };

  const plan = (id: string, entry: Waiting): void => {
    const rate = sampleRate();
    const at = now();
    // Its values are in force already: nothing to plan again.
    if (entry.time !== null && entry.time <= at) return;
    const m = message();
    const frame = m ? frameOfBeat(m, entry.atBeat, rate, at * rate) : null;
    const time = frame === null ? null : (Math.round(frame) - LEAD_FRAMES) / rate;
    if (time !== null && entry.time !== null && Math.abs(time - entry.time) * rate < 0.5) return;
    unschedule(entry);
    if (time === null || time <= at) {
      entry.writes.forEach(([param, value]) => param.setValueAtTime(value, at));
      finish(id, entry);
      return;
    }
    entry.writes.forEach(([param, value]) => param.setValueAtTime(value, time));
    entry.time = time;
    watch(id, entry);
  };

  return {
    set(id, writes, atBeat, done) {
      const before = waiting.get(id);
      if (before) unschedule(before);
      const entry: Waiting = { writes, atBeat, time: null, timer: null, done };
      waiting.set(id, entry);
      plan(id, entry);
    },
    cancel(id) {
      const entry = waiting.get(id);
      if (!entry) return false;
      unschedule(entry);
      waiting.delete(id);
      return true;
    },
    replan() {
      [...waiting].forEach(([id, entry]) => plan(id, entry));
    },
    dispose() {
      const left = [...waiting.values()];
      left.forEach(unschedule);
      waiting.clear();
      // Whoever waits hears that its write was never made, and may ask for it again elsewhere.
      left.forEach((entry) => entry.done?.(false));
    },
  };
}
