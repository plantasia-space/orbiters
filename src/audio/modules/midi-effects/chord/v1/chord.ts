/**
 * Chord on the main thread: what chord.dsp makes of one note (SPEC §3), for the Keys screen, routeNote
 * and the tests that hold the two equal. Pure: a function of the values, the tonality and the note.
 */
import type { ParamValues } from '../../../../../rack/types';
import { CHROMATIC_MASK, DEFAULT_TONALITY, scaleMask, type Tonality } from '../../../../../sync/tonality';
import { degreeShift } from '../../../../notes/noteMath';
import {
  CUSTOM_NAME, DEFAULT_SET, EMPTY, FACTORY_SETS, MAX_NOTES, MIN_NOTES, OFFSET_MAX, SHAPES, cellKey, cellsOf, defaultCell, setCells, type Shape,
} from './shapes';

const num = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const mod12 = (n: number) => ((n % 12) + 12) % 12;
/** Rounding as the unit's `rint`: a half to the even neighbour. */
const rint = (x: number) => {
  const r = Math.round(x);
  return r - x === 0.5 && r % 2 !== 0 ? r - 1 : r;
};
const MAJOR = scaleMask('major');

export const notesOf = (values: ParamValues) => clamp(Math.round(num(values.notes, 3)), MIN_NOTES, MAX_NOTES);
export const shapeOf = (values: ParamValues): Shape => SHAPES[clamp(Math.round(num(values.shape, 0)), 0, SHAPES.length - 1)];
export const inKey = (values: ParamValues) => values.source === 'inKey';
/** The foot of the Strum knob (1 ms) plays as 0. */
export const strumMs = (values: ParamValues) => {
  const ms = num(values.strum, 1);
  return ms <= 1 ? 0 : ms;
};
/** "0 ms" at the knob's foot, "25 ms". */
export const strumText = (ms: number) => (ms <= 1 ? '0 ms' : `${Math.round(ms)} ms`);

/** Cell (j, c) of the set as stored: the default set's where nothing is. */
export const cellOf = (values: ParamValues, j: number, c: number) => Math.round(num(values[cellKey(j, c)], defaultCell(j, c)));
/** Chord j's offsets, low to high as stored, empties dropped. */
export const chordCells = (values: ParamValues, j: number): number[] =>
  Array.from({ length: MAX_NOTES }, (_, c) => cellOf(values, j, c)).filter((offset) => offset !== EMPTY);

/** Why a copy is silent: '' it sounds. */
export type Silence = '' | 'empty' | 'size' | 'range' | 'quiet';

export interface ChordNote {
  /** The copy (its lane: c · n + i). */
  c: number;
  /** Its key after inverting; null for an empty cell or shape step. */
  k: number | null;
  /** Its velocity, 0 when silent. */
  v: number;
  sounds: boolean;
  why: Silence;
  /** Its place among the eligible after inverting, 0 = lowest; −1 when not eligible. */
  rank: number;
  /** When it starts after the key, in seconds. */
  delay: number;
}

/** The tonality in use: always the Orbiter's (D4), the played note's major when it has no scale (§3.4). */
export function keyOf(tonality: Tonality | null | undefined) {
  const t = tonality ?? DEFAULT_TONALITY;
  return { root: mod12(t.root), mask: scaleMask(t.scale) };
}

/**
 * SPEC §3 for one note: every copy c = 0 … 5 (those past Notes marked 'size'), as chord.dsp plays it
 * at a sample rate, from its key `k` and velocity `v`.
 */
export function chordOf(values: ParamValues, tonality: Tonality | null | undefined, k: number, v: number, sampleRate = 48000): ChordNote[] {
  const { root, mask } = keyOf(tonality);
  const N = notesOf(values);
  const raw: Array<{ c: number; k: number | null; why: Silence }> = [];
  if (!inKey(values)) {
    const j = mod12(k - root);
    for (let c = 0; c < MAX_NOTES; c += 1) {
      const offset = cellOf(values, j, c);
      raw.push({ c, k: offset === EMPTY ? null : k + offset, why: offset === EMPTY ? 'empty' : c >= N ? 'size' : '' });
    }
  } else {
    const noScale = mask === CHROMATIC_MASK;
    const keyRoot = noScale ? mod12(k) : root;
    const keyMask = noScale ? MAJOR : mask;
    const { degrees } = shapeOf(values);
    for (let c = 0; c < MAX_NOTES; c += 1) {
      raw.push({ c, k: c < degrees.length ? degreeShift(keyRoot, keyMask, k, degrees[c]) : null, why: c >= degrees.length ? 'empty' : c >= N ? 'size' : '' });
    }
  }
  // §3.5: the eligible, ranked by (pitch, c); octave moves; ranked again. The range check comes last.
  const eligible = raw.filter((r) => r.why === '') as Array<{ c: number; k: number; why: Silence }>;
  const m = eligible.length;
  const p = Math.round(num(values.invert, 0));
  const rankOf = (list: Array<{ c: number; k: number }>) => new Map(list.map((r) => [r.c, list.filter((o) => o.k < r.k || (o.k === r.k && o.c < r.c)).length]));
  const before = rankOf(eligible);
  const moved = eligible.map((r) => {
    const rank = before.get(r.c)!;
    const shift = p >= 0 ? 12 * Math.floor((m - 1 - rank + p) / m) : -12 * Math.floor((rank - p) / m);
    return { c: r.c, k: r.k + shift };
  });
  const after = rankOf(moved);
  // Whole percents, as the unit takes them; its strum step in single precision (SR · 0.001f).
  const f = Math.fround;
  const tilt = Math.round(num(values.tilt, 0));
  const level = Math.round(num(values.level, 0));
  const step = f(strumMs(values) * f(sampleRate * f(0.001)));
  const down = values.strumOrder === 'down';
  return raw.map((r) => {
    const at = moved.find((o) => o.c === r.c);
    if (!at) return { c: r.c, k: r.k, v: 0, sounds: false, why: r.why || 'empty', rank: -1, delay: 0 };
    const rank = after.get(r.c)!;
    // g = top / bottom from whole numbers, one division (the unit's arithmetic, so a half rounds alike).
    const span = Math.max(1, m - 1);
    const top = 100 * span + (m > 1 ? tilt * (2 * rank - span) : 0);
    const bottom = 100 * span * (r.c ? 100 : 1);
    // The first note untilted is the played velocity as it came (the unit passes it bit-exact).
    const played = r.c === 0 && top === 100 * span;
    const vel = played ? v : clamp(rint(f(f(f(v * (r.c ? level : 1)) * top) / bottom)), 0, 127);
    const why: Silence = at.k < 0 || at.k > 127 ? 'range' : (played ? !(v > 0) : vel < 1) ? 'quiet' : '';
    const order = down ? m - 1 - rank : rank;
    return { c: r.c, k: at.k, v: why ? 0 : vel, sounds: !why, why, rank, delay: rint(f(order * step)) / sampleRate };
  });
}

//---------------------------------- the set's edits ---------------------------------------------

/** The Set knob's entries: the factory sets, the sets saved as presets (D6), then Custom. */
export function setNames(saved: readonly string[] = []): string[] {
  return [...FACTORY_SETS.map((set) => set.short), ...saved, CUSTOM_NAME];
}
export const CUSTOM = FACTORY_SETS.length;

/** What picking factory set `index` writes: its 72 cells, and the knob. Custom writes only the knob. */
export function pickSet(index: number): Record<string, number> {
  const set = FACTORY_SETS[index];
  return set ? { ...setCells(set.chords), chordSet: index } : { chordSet: CUSTOM };
}

/** The set's twelve chords as stored. */
export const chordsOf = (values: ParamValues): number[][] => Array.from({ length: 12 }, (_, j) => chordCells(values, j));

/** Which factory set the cells hold, or Custom. */
export function setIndexOf(values: ParamValues): number {
  const chords = chordsOf(values);
  const at = FACTORY_SETS.findIndex((set) => set.chords.every((chord, j) => chord.length === chords[j].length && chord.every((o, c) => o === chords[j][c])));
  return at < 0 ? CUSTOM : at;
}

/** The chord being edited on the screen (a cell of the set row), 0 … 11 above the root. */
export const editedOf = (values: ParamValues) => mod12(Math.round(num(values.editChord, 0)));

/** Chord j as six cells, after a tap on offset `offset`: added, or taken away; null when it is full (six). */
export function toggleCell(values: ParamValues, j: number, offset: number): Record<string, number> | null {
  const chord = chordCells(values, j);
  const has = chord.includes(offset);
  if (!has && chord.length >= MAX_NOTES) return null;
  const next = has ? chord.filter((o) => o !== offset) : [...chord, offset].sort((a, b) => a - b);
  return { ...Object.fromEntries(cellsOf(next).map((value, c) => [cellKey(j, c), value])), chordSet: CUSTOM };
}

/**
 * Capture (D5): the keys held become chord j, counted from the lowest (the played note's place, offset
 * 0), at most six, low to high; Capture switches off and the Set reads Custom. One commit.
 */
export function captureChord(values: ParamValues, keys: readonly number[]): Record<string, number | string> {
  const j = editedOf(values);
  const held = [...new Set(keys)].sort((a, b) => a - b);
  const low = held.length ? held[0] : 0;
  // A note past two octaves comes down by octaves into the cell's range; a note it lands on twice once.
  const offsets = [...new Set(held.map((key) => {
    let offset = key - low;
    while (offset > OFFSET_MAX) offset -= 12;
    return offset;
  }))].sort((a, b) => a - b).slice(0, MAX_NOTES);
  return { ...Object.fromEntries(cellsOf(offsets).map((value, c) => [cellKey(j, c), value])), chordSet: CUSTOM, capture: 'off' };
}

export { DEFAULT_SET };
