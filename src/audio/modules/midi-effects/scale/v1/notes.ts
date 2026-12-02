/**
 * What Scale does to one incoming key, on the main thread: scale.dsp's arithmetic (SPEC §3) through
 * `noteMath.ts`, for the Strip, Keys and the next module's screen. Pinned to the compiled unit by
 * tests/audio/modules/scalePitch.test.ts.
 */
import type { ParamValues } from '../../../../../rack/types';
import { DEFAULT_TONALITY, isScaleId, scaleMask, type Tonality } from '../../../../../sync/tonality';
import { foldMidi, snap, type SnapDirection } from '../../../../notes/noteMath';
import { pitchClassName } from '../../../../notes/noteNames';
import { DEFAULT_USER_SCALE, SCALE_NAMES, USER_SCALE } from './manifest';

const num = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};

/** A scale's name inside a phrase: common nouns lower-case ("C minor", "D Dorian"). */
const phrase = (name: string) => (/^(Major|Minor|Whole|Half|Harmonic|Melodic)/.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name);

/** "C minor", or "C, no scale". */
export function tonalityName(tonality: Tonality | null | undefined): string {
  const t = tonality ?? DEFAULT_TONALITY;
  return pitchClassName(t.root) + (t.scale ? ` ${phrase(SCALE_NAMES[t.scale])}` : ', no scale');
}

export interface ScaleInUse {
  follow: boolean;
  root: number;
  mask: number;
  /** "C minor", "D Dorian", "D User", "C, no scale". */
  name: string;
  user: boolean;
  /** Following an Orbiter with no scale: nothing moves. */
  none: boolean;
}

/** The scale the unit plays in at these values (SPEC §3, step 3). */
export function scaleInUse(values: ParamValues, tonality?: Tonality | null): ScaleInUse {
  if (values.followTonality !== 'off') {
    const t = tonality ?? DEFAULT_TONALITY;
    return { follow: true, root: t.root, mask: scaleMask(t.scale), name: tonalityName(t), user: false, none: !t.scale };
  }
  const root = Math.round(num(values.root, 0));
  const id = String(values.scale ?? 'major');
  const user = id === USER_SCALE;
  const mask = user ? (Math.round(num(values.userScale, DEFAULT_USER_SCALE)) | 1) : scaleMask(isScaleId(id) ? id : 'major');
  const name = `${pitchClassName(root)} ${user ? 'User' : phrase(SCALE_NAMES[isScaleId(id) ? id : 'major'])}`;
  return { follow: false, root, mask, name, user, none: false };
}

export interface ScaleOut {
  /** pass: outside Acts on, untouched; in: already in the scale; moved: snapped; block: dropped. */
  how: 'pass' | 'in' | 'moved' | 'block';
  /** After Transpose, before the snap. */
  t: number;
  /** The key that plays (the transposed one when blocked). */
  key: number;
  /** How far the snap moved it, semitones. */
  moved: number;
  blocked: boolean;
}

/** SPEC §3 for one incoming key. */
export function scaleOut(values: ParamValues, tonality: Tonality | null | undefined, k: number): ScaleOut {
  const lo = num(values.lowest, 0);
  const hi = Math.min(127, lo + num(values.range, 127));
  if (k < lo || k > hi) return { how: 'pass', t: k, key: k, moved: 0, blocked: false };
  const u = scaleInUse(values, tonality);
  const t = foldMidi(k + num(values.transpose, 0));
  const s = snap(String(values.direction ?? 'nearest') as SnapDirection, u.root, u.mask, t);
  return { how: s.blocked ? 'block' : s.moved ? 'moved' : 'in', t, key: s.key, moved: s.moved, blocked: s.blocked };
}
