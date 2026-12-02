/**
 * What Pitch does to one incoming key, on the main thread: pitch.dsp's arithmetic (SPEC §3–4)
 * through `noteMath.ts`, for the Stairs, the Range light and the next module's screen. Pinned to the
 * compiled unit by tests/audio/modules/scalePitch.test.ts.
 */
import type { ParamValues } from '../../../../../rack/types';
import { CHROMATIC_MASK, DEFAULT_TONALITY, scaleMask, type Tonality } from '../../../../../sync/tonality';
import { degreeShift, fit, type Fitted, type RangeMode } from '../../../../notes/noteMath';

const num = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};

export interface PitchOut extends Fitted {
  /** The key after the shift, before the range. */
  shifted: number;
  lo: number;
  hi: number;
  /** The shift, in the unit of the switch. */
  shift: number;
  degrees: boolean;
  /** The scale degrees move along: the Orbiter's tonality (chromatic from C in semitones). */
  root: number;
  mask: number;
}

/** SPEC §3 for one incoming key. */
export function pitchOut(values: ParamValues, tonality: Tonality | null | undefined, k: number): PitchOut {
  const t = tonality ?? DEFAULT_TONALITY;
  const degrees = values.unit === 'degrees';
  const root = degrees ? t.root : 0;
  const mask = degrees ? scaleMask(t.scale) : CHROMATIC_MASK;
  const shift = Math.round(degrees ? num(values.degrees, 0) : num(values.semitones, 0));
  const shifted = degrees ? degreeShift(root, mask, k, shift) : k + shift;
  const lo = num(values.lowest, 0);
  const hi = Math.min(127, lo + num(values.range, 127));
  return { ...fit(String(values.rangeMode ?? 'fold') as RangeMode, lo, hi, shifted), shifted, lo, hi, shift, degrees, root, mask };
}
