/**
 * Note Echo on the main thread: what noteEcho.dsp makes of one note (SPEC §3), for the Bounce screen
 * and the tests that hold the two equal. Pure: a function of the values, the tempo and the note.
 */
import type { ParamValues } from '../../../../../rack/types';
import { noteValueAt, noteValueIndex } from '../../../../notes/timing';

const num = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Rounding as the unit's `rint`: a half to the even neighbour. */
const rint = (x: number) => {
  const r = Math.round(x);
  return r - x === 0.5 && r % 2 !== 0 ? r - 1 : r;
};

export const MAX_REPEATS = 15;
/** The echo window, in samples per input lane: noteEcho.dsp's `W` (SPEC §3.2, §8). */
export const WINDOW = 131072;
export const DEFAULT_RATE = noteValueIndex('1/8D');
/** The Delay knob's foot: the unit reads it as 0 ms, every repeat at once (SPEC §4). */
export const ZERO_MS = 1;

export const muteKey = (c: number) => `mute${c}`;
export const isMuted = (values: ParamValues, c: number) => num(values[muteKey(c)], 0) >= 0.5;
export const repeatsOf = (values: ParamValues) => clamp(Math.round(num(values.repeats, 1)), 1, MAX_REPEATS);
export const rateOf = (values: ParamValues) => noteValueAt(values.rate, DEFAULT_RATE);

/** "0 ms" at the knob's foot, "250 ms", "1.0 s". */
export const msText = (ms: number) => (ms <= ZERO_MS ? '0 ms' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

export interface Delay {
  sync: boolean;
  bpm: number;
  /** The delay in beats and in seconds, at the tempo. */
  beats: number;
  sec: number;
  /** "1/8D" or "250 ms". */
  label: string;
}

/** The delay at a tempo (BPM; 120 before one is known). */
export function delayOf(values: ParamValues, tempo?: number | null): Delay {
  const bpm = Math.max(1, num(tempo, 120));
  const sync = values.sync !== 'off';
  if (sync) {
    const rate = rateOf(values);
    const beats = rate.n / rate.d;
    return { sync, bpm, beats, sec: (beats * 60) / bpm, label: rate.id };
  }
  const raw = num(values.timeMs, 250);
  const sec = raw <= ZERO_MS ? 0 : raw / 1000;
  return { sync, bpm, beats: (sec * bpm) / 60, sec, label: msText(raw) };
}

/** Why a copy is silent: '' it sounds. */
export type Silence = '' | 'input' | 'mute' | 'window' | 'range' | 'quiet';

export interface Copy {
  /** 0 the dry note, 1 … R the repeats. */
  c: number;
  /** When it starts after the dry note, in seconds and beats. */
  t: number;
  beats: number;
  k: number;
  /** Its velocity, 0 when silent. */
  v: number;
  /** The velocity it would have without its mute or window, at least 1 (a ghost's arc). */
  ghost: number;
  sounds: boolean;
  why: Silence;
}

/**
 * SPEC §3.3: every copy of one note, c = 0 … R, each judged alone. `sampleRate` places the echo
 * window (the unit's W samples).
 */
export function echoes(values: ParamValues, k: number, v: number, tempo?: number | null, sampleRate = 48000): Copy[] {
  const R = repeatsOf(values);
  const d = delayOf(values, tempo);
  const level = num(values.level, 0) / 100;
  const feedback = num(values.feedback, 100) / 100;
  const pitch = Math.round(num(values.pitch, 0));
  const dryMuted = values.input === 'mute';
  const windowSec = (WINDOW - 1) / sampleRate;
  const out: Copy[] = [{ c: 0, t: 0, beats: 0, k, v: dryMuted ? 0 : v, ghost: v, sounds: !dryMuted, why: dryMuted ? 'input' : '' }];
  // feedback^(c − 1), a running product as the unit unrolls it.
  let gain = 1;
  for (let c = 1; c <= R; c += 1) {
    const key = k + c * pitch;
    // The unit packs the velocity as a whole number.
    const raw = clamp(rint(v), 0, 127) * level * gain;
    gain *= feedback;
    const why: Silence = isMuted(values, c) ? 'mute' : c * d.sec > windowSec ? 'window' : key < 0 || key > 127 ? 'range' : raw < 1 ? 'quiet' : '';
    const vel = Math.min(127, rint(raw));
    out.push({ c, t: c * d.sec, beats: c * d.beats, k: key, v: why ? 0 : vel, ghost: Math.max(1, vel), sounds: !why, why });
  }
  return out;
}
