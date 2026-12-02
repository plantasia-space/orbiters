/**
 * Note Length on the main thread: what noteLength.dsp makes of each note (SPEC §3), for the Lengths
 * screen and the tests that hold the two equal. Pure: a function of the values, the tempo and the notes.
 */
import type { ParamValues } from '../../../../../rack/types';
import { DEFAULT_NOTE_VALUE, noteValueAt } from '../../../../notes/timing';

export const DEFAULT_RATE = DEFAULT_NOTE_VALUE;

const num = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};

/** Decay's top reads ∞ (SPEC §4): the played velocity. noteLength.dsp's DECAY_MAX. */
export const DECAY_MAX = 10;
/** No note the module makes lasts longer (SPEC §3.1), s. */
export const CAP_S = 60;

/** Rounding as the unit's `rint`: a half to the even neighbour. */
const rint = (x: number) => {
  const r = Math.round(x);
  return r - x === 0.5 && r % 2 !== 0 ? r - 1 : r;
};

/** "250 ms", "1.2 s". */
export const secText = (s: number) => (s < 1 ? `${Math.round(s * 1000)} ms` : `${s.toFixed(s < 10 ? 2 : 1).replace(/0$/, '')} s`);
export const msText = (ms: number) => secText(ms / 1000);
export const decayText = (s: number) => (s >= DECAY_MAX ? '∞' : secText(s));

export type LengthMode = 'played' | 'time' | 'sync';

export interface Settings {
  bpm: number;
  mode: LengthMode;
  trigger: 'down' | 'up';
  /** Latch acts: on, under Key down. */
  latch: boolean;
  /** Gate as a factor (1 = 100 %). */
  gate: number;
  /** Key scale as a factor, −1 … +1. */
  keyScale: number;
  /** Seconds, Infinity at the top. */
  decay: number;
}

/** The settings as the unit reads them. */
export function settingsOf(values: ParamValues, tempo?: number | null): Settings {
  const mode = values.length === 'time' || values.length === 'sync' ? values.length : 'played';
  const trigger = values.trigger === 'up' ? 'up' : 'down';
  const decay = num(values.decay, DECAY_MAX);
  return {
    bpm: Math.max(1, num(tempo, 120)),
    mode,
    trigger,
    latch: values.latch === 'on' && trigger === 'down',
    gate: num(values.gate, 100) / 100,
    keyScale: num(values.keyScale, 0) / 100,
    decay: decay >= DECAY_MAX ? Infinity : decay,
  };
}

/** Key scale's factor K = 2^(keyScale · (60 − key) / 24) (SPEC §3.1). */
export const keyFactor = (keyScale: number, key: number) => 2 ** ((keyScale * (60 - key)) / 24);

/** A fixed length (Time or Sync) in seconds, Gate and Key scale applied, capped; null in Played. */
export function fixedSec(values: ParamValues, key: number, tempo?: number | null, gate?: number): number | null {
  const s = settingsOf(values, tempo);
  if (s.mode === 'played') return null;
  const share = gate ?? s.gate;
  const rate = noteValueAt(values.rate, DEFAULT_RATE);
  const base = s.mode === 'sync' ? ((rate.n / rate.d) * 60) / s.bpm : num(values.timeMs, 250) / 1000;
  return Math.min(CAP_S, base * share * keyFactor(s.keyScale, key));
}

/** At these values every note passes bit-exact (SPEC §3.5): Gate under 100 % with Played acts as 100 %. */
export function isNeutral(values: ParamValues): boolean {
  const s = settingsOf(values);
  return s.mode === 'played' && s.gate <= 1 && s.trigger === 'down' && !s.latch;
}

/** A note in, seconds: `off` null while held. */
export interface NoteIn { k: number; v: number; on: number; off: number | null }

/**
 * A note out: `start` null waits for its key-up (Key up); `end` null is still open (held, latched).
 * `why`: '' sounds · 'quiet' too quiet after Decay (Key up) · 'wait' not struck yet.
 */
export interface NoteOut { start: number | null; end: number | null; v: number; why: '' | 'quiet' | 'wait' }

/** Key up's velocity: v × max(0, 1 − held / decay), whole; under 1 is silence. */
export function keyUpVelocity(v: number, heldSec: number, decay: number): number {
  return decay === Infinity ? v : v * Math.max(0, 1 - heldSec / decay);
}

/**
 * SPEC §3 for a phrase: each note in → the note out. Latch (§3.4): a note holds until the first later
 * note struck with no key down.
 */
export function lengths(values: ParamValues, notes: readonly NoteIn[], tempo?: number | null): NoteOut[] {
  const s = settingsOf(values, tempo);
  const sorted = [...notes].sort((a, b) => a.on - b.on);
  // The onsets that start a new chord: no earlier key still down.
  const fresh = sorted.filter((n, i) => sorted.slice(0, i).every((m) => m.off !== null && m.off <= n.on)).map((n) => n.on);
  return notes.map((n): NoteOut => {
    const held = n.off === null ? null : n.off - n.on;
    if (s.trigger === 'up') {
      if (held === null || n.off === null) return { start: null, end: null, v: n.v, why: 'wait' };
      const v = keyUpVelocity(n.v, held, s.decay);
      if (v < 1) return { start: n.off, end: n.off, v: 0, why: 'quiet' };
      const len = s.mode === 'played' ? Math.min(CAP_S, held * s.gate) : fixedSec(values, n.k, tempo)!;
      return { start: n.off, end: n.off + len, v: s.decay === Infinity ? v : Math.min(127, rint(v)), why: '' };
    }
    if (s.latch) {
      const next = fresh.find((t) => t > n.on);
      return { start: n.on, end: next === undefined ? null : next, v: n.v, why: '' };
    }
    if (s.mode === 'played') {
      return { start: n.on, end: held === null ? null : n.on + held + Math.min(CAP_S, held * Math.max(0, s.gate - 1)), v: n.v, why: '' };
    }
    return { start: n.on, end: n.on + fixedSec(values, n.k, tempo)!, v: n.v, why: '' };
  });
}
