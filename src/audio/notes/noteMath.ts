// The note arithmetic of ps_notes.lib, for what the main thread shows: where a note a Scale or Pitch
// module receives lands, without asking the unit. Pure. `tests/audio/modules/scalePitch.test.ts` renders
// the compiled modules and holds these to them, note for note.

import { maskIntervals } from '../../sync/tonality';

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** Is key t in the scale (root, mask)? */
export const inScale = (root: number, mask: number, t: number): boolean => ((mask >> mod12(t - root)) & 1) === 1;

/** A key folded into the MIDI range 0 … 127 by whole octaves. */
export function foldMidi(key: number): number {
  let k = key;
  while (k < 0) k += 12;
  while (k > 127) k -= 12;
  return k;
}

export type SnapDirection = 'nearest' | 'down' | 'up' | 'block';

/**
 * Scale §3.2: a key out of the scale moves to the nearest scale note (a tie goes down), the one below,
 * the one above; `block` leaves it and says so. Never leaves 0 … 127.
 */
export function snap(direction: SnapDirection, root: number, mask: number, t: number): { key: number; moved: number; blocked: boolean } {
  if (inScale(root, mask, t)) return { key: t, moved: 0, blocked: false };
  if (direction === 'block') return { key: t, moved: 0, blocked: true };
  let down: number | null = null;
  let up: number | null = null;
  for (let d = 1; d < 12; d += 1) {
    if (down === null && t - d >= 0 && inScale(root, mask, t - d)) down = t - d;
    if (up === null && t + d <= 127 && inScale(root, mask, t + d)) up = t + d;
  }
  const key = direction === 'down' ? (down ?? up) : direction === 'up' ? (up ?? down)
    : down === null ? up : up === null ? down : t - down <= up - t ? down : up;
  return { key: key ?? t, moved: (key ?? t) - t, blocked: false };
}

/** Pitch §4: key k moved by d degrees of the scale (root, mask); a key outside keeps its offset. */
export function degreeShift(root: number, mask: number, k: number, d: number): number {
  const intervals = maskIntervals(mask | 1);
  const n = intervals.length;
  const r = mod12(k - root);
  let i = 0;
  for (let j = 0; j < n; j += 1) if (intervals[j] <= r) i = j;
  const j = i + d;
  const octave = Math.floor(j / n);
  return k - r + 12 * octave + intervals[j - octave * n] + (r - intervals[i]);
}

export type RangeMode = 'block' | 'fold' | 'limit';
export type Fitted = { key: number; how: 'in' | 'fold' | 'limit' | 'block'; blocked: boolean };

/** Pitch §3.2: a key outside lo … hi is dropped, folded by octaves (the nearer edge when none fits) or pinned. */
export function fit(mode: RangeMode, lo: number, hi: number, x: number): Fitted {
  if (x >= lo && x <= hi) return { key: x, how: 'in', blocked: false };
  if (mode === 'block') return { key: Math.max(0, Math.min(127, x)), how: 'block', blocked: true };
  const edge = x < lo ? lo : hi;
  if (mode === 'limit') return { key: edge, how: 'limit', blocked: false };
  let n = x;
  while (n < lo) n += 12;
  while (n > hi) n -= 12;
  return n < lo ? { key: edge, how: 'limit', blocked: false } : { key: n, how: 'fold', blocked: false };
}

//---------------------------------- the seed (ps_notes.lib) --------------------------------
export { roomDraw, roomSeed } from './timing';
