/**
 * Random's moves on the main thread: random.dsp's list (SPEC §3.1) and where a move takes a key (§3,
 * steps 5–6), for the Dream screen and the tests. It never draws: which notes move, and by which
 * move, is the unit's (it draws from the beat each note started on); the screen reads that from the taps.
 */
import type { ParamValues } from '../../../../../rack/types';
import { DEFAULT_TONALITY, scaleMask, type Tonality } from '../../../../../sync/tonality';
import { degreeShift, foldMidi } from '../../../../notes/noteMath';

const num = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Moves follow the Orbiter's tonality (degrees), or not (semitones). */
export const following = (values: ParamValues): boolean => values.followTonality === 'on';

/** The interval of one move, in the unit of the switch. */
export const intervalOf = (values: ParamValues): number =>
  following(values) ? clamp(Math.round(num(values.degrees, 7)), 1, 14) : clamp(Math.round(num(values.semitones, 12)), 1, 24);

/** The moves m, in the walk's order: + is 1 … N, − is −1 … −N, ± is +1, −1, +2, −2 … */
export function movesOf(values: ParamValues): number[] {
  const n = clamp(Math.round(num(values.choices, 1)), 1, 24);
  const sign = String(values.sign ?? 'both');
  const moves: number[] = [];
  for (let i = 1; i <= n; i += 1) {
    if (sign === 'up') moves.push(i);
    else if (sign === 'down') moves.push(-i);
    else moves.push(i, -i);
  }
  return moves;
}

/** Where m intervals take key k, folded into 0 … 127 by whole octaves. */
export function moveKey(values: ParamValues, tonality: Tonality | null | undefined, k: number, m: number): number {
  if (!following(values)) return foldMidi(k + m * intervalOf(values));
  const t = tonality ?? DEFAULT_TONALITY;
  return foldMidi(degreeShift(t.root, scaleMask(t.scale), k, m * intervalOf(values)));
}
