/**
 * Axis Notes' note arithmetic on the main thread, the .dsp's mirror (SPEC §3.2, §8): each voice's
 * ranges, its notes of the tonality, and the key the Pitch input picks there, for the screen and the
 * panel's live ticks.
 */
import { DEFAULT_TONALITY, SCALE_IDS, scaleMask, type ScaleId, type Tonality } from '../../../../../sync/tonality';
import type { ParamValues } from '../../../schema';

export const MAX_VOICES = 3;
const DEFAULTS = [
  { notes: [60, 84], vel: [40, 110], len: [0.5, 4] },
  { notes: [48, 72], vel: [50, 100], len: [1, 8] },
  { notes: [72, 96], vel: [30, 90], len: [0.25, 2] },
] as const;

const num = (value: unknown, fallback: number) => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};
const isScaleId = (id: string): id is ScaleId => (SCALE_IDS as readonly string[]).includes(id);

/** The root and the scale's 12 bits the voices play in: the Orbiter's, or the module's own. */
export function tonalityOf(values: ParamValues, tonality?: Tonality | null): { root: number; mask: number } {
  if (values.followTonality !== 'off') {
    const t = tonality ?? DEFAULT_TONALITY;
    return { root: t.root, mask: scaleMask(t.scale) };
  }
  const id = String(values.scale ?? 'major');
  return { root: Math.round(num(values.root, 0)), mask: isScaleId(id) ? scaleMask(id) : 4095 };
}

/** Whether voice v plays: the first always, the others by their switch. */
export const voiceOn = (values: ParamValues, v: number): boolean => v === 0 || values[`voice${v + 1}`] === 'on';

export interface Voice {
  /** Low's degree in the scale, counted as the .dsp counts it: where its rounding starts from. */
  degree: number;
  low: number;
  high: number;
  velLow: number;
  velHigh: number;
  lenLow: number;
  lenHigh: number;
  /** The range's notes in the tonality, from Low towards High (downwards when High is below Low). */
  notes: readonly number[];
}

/** Voice v's ranges and the notes of the tonality in its range. A range with none plays its first key. */
export function voiceOf(values: ParamValues, v: number, tonality: { root: number; mask: number }): Voice {
  const d = DEFAULTS[v];
  const n = v + 1;
  const low = Math.round(num(values[`low${n}`], d.notes[0]));
  const high = Math.round(num(values[`high${n}`], d.notes[1]));
  const inScale = (k: number) => (tonality.mask >> ((((k - tonality.root) % 12) + 12) % 12)) & 1;
  const step = high >= low ? 1 : -1;
  const notes: number[] = [];
  for (let k = low; step > 0 ? k <= high : k >= high; k += step) if (inScale(k)) notes.push(k);
  // A range with no note of the scale in it plays the scale's next note past Low, as the .dsp does.
  let past = low;
  while (!notes.length && !inScale(past) && Math.abs(past - low) < 12) past += step;
  // The degree of the scale note at or below key k, from the root of octave −1 (the .dsp's `deg`).
  const degrees = Array.from({ length: 12 }, (_, b) => (tonality.mask >> b) & 1).reduce((n, bit) => n + bit, 0);
  const deg = (k: number) => {
    const r = k - tonality.root + 12;
    const below = Array.from({ length: (((r % 12) + 12) % 12) + 1 }, (_, b) => (tonality.mask >> b) & 1).reduce((n, bit) => n + bit, 0);
    return Math.floor(r / 12) * degrees + below - 1 - degrees;
  };
  return {
    degree: high >= low ? deg(low - 1) + 1 : deg(low),
    low, high, notes: notes.length ? notes : [past],
    velLow: Math.round(num(values[`velLow${n}`], d.vel[0])), velHigh: Math.round(num(values[`velHigh${n}`], d.vel[1])),
    lenLow: num(values[`lenLow${n}`], d.len[0]), lenHigh: num(values[`lenHigh${n}`], d.len[1]),
  };
}

/** Round half to even, as FAUST's `rint` does: 0.5 → 0, 1.5 → 2, 2.5 → 2. */
const rint = (x: number) => {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
};

/**
 * The note Pitch p (0 … 1) picks in a voice's range, as the .dsp picks it: the degree Low's plus
 * p · (c − 1), rounded half to even as a whole degree (so a tie breaks by where Low sits in the scale).
 */
export function keyIn(voice: Voice, p: number): number {
  const span = voice.notes.length - 1;
  const at = Math.max(0, Math.min(1, p)) * span;
  const i = Math.abs(rint(voice.degree + (voice.high >= voice.low ? at : -at)) - voice.degree);
  return voice.notes[Math.min(span, i)];
}
