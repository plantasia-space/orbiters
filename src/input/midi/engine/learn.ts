/**
 * @file src/input/midi/engine/learn.ts
 * @description Which control a learn gesture meant, at the finest resolution the control really sends.
 *
 * A key or pad is learned the moment it is pressed. A knob or fader is watched for a short window
 * (`LEARN_WINDOW_MS`) from its first message, because its resolution only shows over several messages:
 *
 * - An NRPN reading in the window → that NRPN parameter.
 * - Repeated coarse/fine pairs (CC n, then CC n+32 within `PAIR_GAP_MS`, at least `MIN_PAIRS` times)
 *   → a 14-bit pair on CC n. One pair is not enough: two independent knobs on n and n+32 could make
 *   one by chance, never a run of them landing together.
 * - Anything else → the 7-bit CC that moved first. If it sent steps rather than positions, it is an
 *   endless encoder, and how it counts them is read off the values (`encodingOf`).
 *
 * Pure: the caller owns the timer and hands the time of each message in.
 */
import type { MidiBinding, MidiControlEvent, RelativeEncoding } from './binding';

export const LEARN_WINDOW_MS = 350;
/** How long a slow knob may take to show whether it is an encoder (see `wantsMore`). */
export const LEARN_WINDOW_SLOW_MS = 1500;
const MIN_ENCODER_MESSAGES = 3;
const PAIR_GAP_MS = 4;
const MIN_PAIRS = 3;

interface Seen {
  event: MidiControlEvent;
  time: number;
}

export class MidiLearnCapture {
  #seen: Seen[] = [];

  /** Whether a knob has started moving (the window is open). */
  get started(): boolean {
    return this.#seen.length > 0;
  }

  /**
   * Take one message's events. Returns the binding at once for a key; null while a knob's window is
   * open (call `decide` when it closes).
   */
  push(events: readonly MidiControlEvent[], time: number): MidiBinding | null {
    for (const event of events) {
      if (event.type === 'note') {
        // A release says nothing about which key is meant next.
        if (!event.velocity) return null;
        return { channel: event.channel, cc: event.number, type: 'note' };
      }
      if (event.type === 'cc' || event.type === 'nrpn') this.#seen.push({ event, time });
    }
    return null;
  }

  /** The control the window saw, and a fresh capture. Null when nothing moved. */
  decide(): MidiBinding | null {
    const seen = this.#seen;
    this.#seen = [];
    const nrpn = seen.find((s) => s.event.type === 'nrpn');
    if (nrpn) return { channel: nrpn.event.channel, cc: nrpn.event.number, type: 'nrpn' };
    const pair = pairedCoarse(seen);
    if (pair) return { ...pair, type: 'cc14' };
    const first = seen[0]?.event;
    if (!first) return null;
    const values = seen.filter((s) => s.event.channel === first.channel && s.event.number === first.number).map((s) => s.event.midiValue);
    const encoding = encodingOf(values);
    return encoding ? { channel: first.channel, cc: first.number, type: 'cc', encoding } : { channel: first.channel, cc: first.number, type: 'cc' };
  }

  reset(): void {
    this.#seen = [];
  }

  /**
   * Whether the window should stay open longer: a knob turned slowly sent too few messages to tell an
   * encoder from a fader, and what it did send could be encoder steps.
   */
  wantsMore(): boolean {
    const ccs = this.#seen.filter((s) => s.event.type === 'cc');
    if (!ccs.length || ccs.length >= MIN_ENCODER_MESSAGES || ccs.length !== this.#seen.length) return false;
    const { channel, number } = ccs[0].event;
    return ccs.every((s) => s.event.channel === channel && s.event.number === number && isStepValue(s.event.midiValue));
  }
}

/** The coarse CC that arrived paired with its fine half often enough, if one did. */
function pairedCoarse(seen: readonly Seen[]): { channel: number; cc: number } | null {
  const counts = new Map<string, number>();
  // Each fine half pairs with one coarse half only: several coarse moves never share one fine half.
  const used = new Set<Seen>();
  for (let i = 0; i < seen.length; i += 1) {
    const coarse = seen[i];
    if (coarse.event.number >= 32) continue;
    const fine = seen.slice(i + 1).find((s) => !used.has(s) && s.event.channel === coarse.event.channel && s.event.number === coarse.event.number + 32);
    if (!fine || fine.time - coarse.time > PAIR_GAP_MS) continue;
    used.add(fine);
    const key = `${coarse.event.channel}:${coarse.event.number}`;
    const count = (counts.get(key) ?? 0) + 1;
    if (count >= MIN_PAIRS) return { channel: coarse.event.channel, cc: coarse.event.number };
    counts.set(key, count);
  }
  return null;
}

const between = (value: number, low: number, high: number) => value >= low && value <= high;
/** A value an encoder sends for a small step, in any of the three ways of counting. */
const isStepValue = (v: number) => between(v, 1, 15) || between(v, 113, 127) || (between(v, 49, 79) && v !== 64);

/**
 * How an endless encoder counts, from the values one control sent, or null when it sent positions.
 *
 * A knob that sends positions sends one only when it moves to a new one, so it never repeats itself
 * (a few repeats at an end stop at most), and it can send 0. An encoder turned one way sends the same
 * small step again and again, and never 0 ("no step"). Its values then say how it counts: steps near 0
 * and near 127 are two's complement, steps around 64 are offset, steps near 0 and just above 64 are
 * sign-bit. A turn one way only is ambiguous between two of them (1, 1, 1 is two's complement or sign
 * bit; 65, 65, 65 offset or sign bit): the more common reading wins, and `relativeSteps` reads a
 * small step of the other way as a small step, so a wrong guess never turns into a jump.
 *
 * Nothing but 127 is a fader held at its top end stop as much as an encoder turned down: it stays a
 * fader. (A two's-complement encoder learned turning up is read right.)
 */
export function encodingOf(values: readonly number[]): RelativeEncoding | null {
  if (values.length < MIN_ENCODER_MESSAGES || values.includes(0) || values.every((v) => v === 127)) return null;
  let repeats = 0;
  for (let i = 1; i < values.length; i += 1) if (values[i] === values[i - 1]) repeats += 1;
  if (repeats * 2 < values.length) return null;
  const up = (v: number) => between(v, 1, 15);
  if (values.every((v) => up(v) || between(v, 113, 127))) return 'twos';
  if (values.every((v) => between(v, 49, 79) && v !== 64)) return 'offset';
  if (values.every((v) => up(v) || between(v, 65, 79))) return 'sign';
  return null;
}
