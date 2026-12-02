/**
 * The timing every generator and note effect shares: the note values a Rate picks from, Euclid's
 * spread, and the seeded draws. Pure and dependency-free: the note layer runs it on the audio thread,
 * the screens and surfaces on the main thread.
 */

/** A note value: n / d beats, or `bars` bars of the meter. */
export interface NoteValue { id: string; n: number; d: number; bars?: number }

/**
 * The note values, from the longest step to the shortest, so a sweep of the index only ever speeds
 * up: bars, then straight, dotted and triplet. The stored `rate` is the index; ps_time.lib's
 * `noteN` / `noteD` hold the same table for the .dsp files.
 */
export const NOTE_VALUES: readonly NoteValue[] = Object.freeze([
  { id: '8bar', n: 8, d: 1, bars: 8 },
  { id: '4bar', n: 4, d: 1, bars: 4 },
  { id: '2bar', n: 2, d: 1, bars: 2 },
  { id: '1bar', n: 1, d: 1, bars: 1 },
  { id: '1/2', n: 2, d: 1 },
  { id: '1/4D', n: 3, d: 2 },
  { id: '1/2T', n: 4, d: 3 },
  { id: '1/4', n: 1, d: 1 },
  { id: '1/8D', n: 3, d: 4 },
  { id: '1/4T', n: 2, d: 3 },
  { id: '1/8', n: 1, d: 2 },
  { id: '1/16D', n: 3, d: 8 },
  { id: '1/8T', n: 1, d: 3 },
  { id: '1/16', n: 1, d: 4 },
  { id: '1/16T', n: 1, d: 6 },
  { id: '1/32', n: 1, d: 8 },
  { id: '1/32T', n: 1, d: 12 },
]);

/** A note value's index by its id; -1 when there is none. */
export const noteValueIndex = (id: string): number => NOTE_VALUES.findIndex((value) => value.id === id);

/** The Rate pickers' grid, by feel: a row per note value, straight · dotted · triplet. Empty: no such rate. */
export const RATE_GRID: readonly (readonly [string, string, string])[] = [
  ['1/2', '', '1/2T'], ['1/4', '1/4D', '1/4T'], ['1/8', '1/8D', '1/8T'], ['1/16', '1/16D', '1/16T'], ['1/32', '', '1/32T'],
];
export const RATE_COLUMNS = ['Straight', 'Dotted', 'Triplet'] as const;

/** A Rate's default: 1/16. */
export const DEFAULT_NOTE_VALUE = noteValueIndex('1/16');

/** The note value a stored index names, rounded and kept in the table; a missing one reads `fallback`. */
export function noteValueAt(index: unknown, fallback: number = DEFAULT_NOTE_VALUE): NoteValue {
  const n = Number(index);
  const i = index === undefined || index === null || index === '' || !Number.isFinite(n) ? fallback : n;
  return NOTE_VALUES[Math.max(0, Math.min(NOTE_VALUES.length - 1, Math.round(i)))];
}

/** The shortest note value with no bars: where a Rate without bars starts. */
export const FIRST_BEAT_VALUE = noteValueIndex('1/2');

/**
 * The audio effects' synced times (Delay, Frequency Shifter, One · Echo): the note values from 1/2
 * without 1/2T, in their .dsp's order. Their stored index is into this list.
 */
export const EFFECT_RATES: readonly NoteValue[] = Object.freeze(NOTE_VALUES.filter((value, i) => i >= FIRST_BEAT_VALUE && value.id !== '1/2T'));

//---------------------------------- Euclid ------------------------------------------------
const mod = (a: number, n: number) => ((a % n) + n) % n;

/**
 * Euclid: position p (0 … length − 1) of a loop is an onset when it is one of `hits` spread as
 * evenly as they go, turned later by `rotate`. The design library's `euclidRhythm`, one step at a
 * time, as the .dsp works it.
 */
export function euclidOnset(p: number, length: number, hits: number, rotate: number): boolean {
  const steps = Math.max(1, Math.round(length));
  const j = mod(Math.round(p) - Math.round(rotate), steps);
  return hits > 0 && (j * Math.round(hits)) % steps < hits;
}

//---------------------------------- the draws ---------------------------------------------
// Two streams, kept apart: each one's numbers are what a pattern already plays.

// ps_notes.lib's `hash`, in the same 32-bit integer arithmetic: arithmetic shifts, wrapping products.
function hash(x: number): number {
  const h0 = x | 0;
  const h1 = Math.imul(h0 ^ (h0 >> 16), 73244475);
  const h2 = Math.imul(h1 ^ (h1 >> 16), 73244475);
  return h2 ^ (h2 >> 16);
}

/** `nt.seed(slot, step)`: a whole number from (room, slot, step), the same on every peer. */
export const roomSeed = (room: number, slot: number, step: number): number => hash((hash((hash(room) + slot) | 0) + Math.trunc(step)) | 0);

/** `nt.draw(slot, step)`: [0, 1) from (room, slot, step), the same on every peer. The .dsp generators' draw. */
export const roomDraw = (room: number, slot: number, step: number): number => (roomSeed(room, slot, step) & 65535) / 65536;

/** The Drum Sequencer's draw in [0, 1): FNV-1a over (slot, voice, step, salt), mixed with the room's seed. Same on every peer. */
export function drumDraw(seed: number, slot: number, voice: number, step: number, salt: number): number {
  let h = (0x811c9dc5 ^ (seed >>> 0)) >>> 0;
  h = Math.imul(h ^ (slot & 0xffff), 0x01000193);
  h = Math.imul(h ^ (slot >>> 16), 0x01000193);
  h = Math.imul(h ^ voice, 0x01000193);
  h = Math.imul(h ^ (step & 0xffff), 0x01000193);
  h = Math.imul(h ^ ((step >>> 16) & 0xffff), 0x01000193);
  h = Math.imul(h ^ salt, 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

/** A clocked module's step now, from the clock's last reading: its count, and how far into the span to the next hit; null when not clocked. */
export function clockedStepNow(transport: { beats: number; clock?: { count: number; beat: number; span: number } | null } | null | undefined): { s: number; u: number } | null {
  const clock = transport?.clock;
  return clock && clock.span > 0 ? { s: clock.count, u: Math.max(0, Math.min(1, (transport!.beats - clock.beat) / clock.span)) } : null;
}
