/**
 * Velocity on the main thread: what velocity.dsp does to one note's velocity (SPEC §3), for the plot,
 * the main-thread mirror and the tests that hold the two equal. The Random offset is the unit's (its
 * draw is from the beat each note started on, which only the unit sees); the plot shows its spread.
 */
import type { ParamValues } from '../../../../../rack/types';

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

export const MODES = Object.freeze(['clip', 'gate', 'fixed'] as const);
export type VelocityMode = (typeof MODES)[number];
export const MODE_WORDS: Readonly<Record<VelocityMode, string>> = Object.freeze({ clip: 'Clip', gate: 'Gate', fixed: 'Fixed' });

export const modeOf = (values: ParamValues): VelocityMode => (MODES as readonly string[]).includes(String(values.mode)) ? values.mode as VelocityMode : 'clip';

/** The input window, step 1. */
export function windowOf(values: ParamValues): { lo: number; hi: number } {
  const lo = clamp(Math.round(num(values.lowest, 1)), 1, 127);
  return { lo, hi: Math.min(127, lo + clamp(Math.round(num(values.range, 126)), 0, 126)) };
}

/** Nothing changes: every velocity passes as it came. */
export function isNeutral(values: ParamValues): boolean {
  const { lo, hi } = windowOf(values);
  return modeOf(values) === 'clip' && lo === 1 && hi === 127 && !num(values.drive, 0) && !num(values.compand, 0)
    && num(values.outLow, 1) === 1 && num(values.outHigh, 127) === 127 && !num(values.random, 0);
}

/**
 * Steps 1–5 for one velocity, unrounded and without Random: where it lands on the curve, or null when
 * Gate drops the note.
 */
export function curveOf(values: ParamValues, v: number): number | null {
  const { lo, hi } = windowOf(values);
  const mode = modeOf(values);
  if (mode === 'gate' && (v < lo || v > hi)) return null;
  if (mode === 'fixed') return clamp(Math.round(num(values.fixed, 100)), 1, 127);
  let x = hi > lo ? (clamp(v, lo, hi) - lo) / (hi - lo) : 1;
  const drive = num(values.drive, 0) / 100;
  const compand = num(values.compand, 0) / 100;
  if (drive !== 0) x = Math.max(x, 1e-6) ** (4 ** -drive);
  if (compand !== 0) {
    const u = 2 * x - 1;
    x = 0.5 + 0.5 * Math.sign(u) * Math.max(Math.abs(u), 1e-6) ** (4 ** -compand);
  }
  const outLow = num(values.outLow, 1);
  return outLow + (num(values.outHigh, 127) - outLow) * x;
}

/** Steps 6–7: what plays, with the note's draw as `jitter` (−1 … 1); null when dropped. */
export function velocityOut(values: ParamValues, v: number, jitter = 0): number | null {
  if (isNeutral(values)) return v;
  const y = curveOf(values, v);
  return y === null ? null : clamp(rint(y + num(values.random, 0) * jitter), 1, 127);
}
