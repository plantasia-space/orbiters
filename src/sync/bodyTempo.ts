/**
 * @file src/sync/bodyTempo.ts
 * @description A tempo from a body of the world: the reverse of the LFO's tempo-locked rate.
 *
 * One cycle of the body's rate is one bar, so BPM = 60 × Hz × 4. Only octaves are then moved
 * (×2 / ÷2), never anything else, so the tempo keeps the body's harmonic relation. Which octave:
 * the one nearest the tempo already playing, so picking a body moves the music as little as
 * possible. A bar of 1, 2 or 4 beats gives the same answer after that fold; 4 just reads naturally.
 */
import { TEMPO_MIN_BPM, TEMPO_MAX_BPM } from './tempoRange';

const BEATS_PER_CYCLE = 4;

const usable = (x: number) => Number.isFinite(x) && x > 0;

/**
 * `x` moved by whole octaves to the one nearest `near` (as-is without a usable `near`), then into
 * [lo, hi] by octaves where it fits. For positive quantities only: null when `x` is not a usable
 * number or the range holds no positive number.
 */
export function nearestOctave(x: number, near: number, lo = 0, hi = Infinity): number | null {
  if (!usable(x) || !(hi > 0)) return null;
  const floor = Math.max(lo, 0);
  let v = usable(near) ? x * 2 ** Math.round(Math.log2(near / x)) : x;
  while (v > hi && v / 2 >= floor) v /= 2;
  while (v < floor && v * 2 <= hi) v *= 2;
  return v;
}

/**
 * The tempo a body rate gives, in the octave nearest `nearBpm` (the body's own octave when there is
 * no usable reference), kept inside the transport range and [lo, hi].
 * @returns null when the rate is not a usable number.
 */
export function bodyTempo(hz: number, nearBpm: number, lo = TEMPO_MIN_BPM, hi = TEMPO_MAX_BPM): number | null {
  const bpm = nearestOctave(60 * hz * BEATS_PER_CYCLE, nearBpm, Math.max(lo, TEMPO_MIN_BPM), Math.min(hi, TEMPO_MAX_BPM));
  // One decimal: what the BPM field shows and stores.
  return bpm == null ? null : Math.round(bpm * 10) / 10;
}
