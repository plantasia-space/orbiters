/**
 * Chord's shapes and factory sets (SPEC §3.3, §3.4, §4): one source for the unit (the generated
 * `ps_chords.lib`: the shape table and each cell's default), the presets, the panel's Set knob and the
 * main-thread mirror. `tests/audio/modules/midiEffects/chord.test.ts` fails when the lib and this file
 * disagree, and rewrites the lib with `UPDATE_CHORDS_LIB=1`.
 */
import { scaleMask } from '../../../../../sync/tonality';
import { degreeShift } from '../../../../notes/noteMath';

/** A chord has at most six notes; Notes picks how many lanes each played note takes (2 … 6). */
export const MAX_NOTES = 6;
export const MIN_NOTES = 2;
/** An empty cell (SPEC §3.3): the schema has no nullable cell, so −25, shown as "–". */
export const EMPTY = -25;
/** A cell's offsets, in semitones from the played key. */
export const OFFSET_MIN = -24;
export const OFFSET_MAX = 24;

export interface Shape {
  id: string;
  name: string;
  /** Degree steps of the scale above the played note, low to high (a triad is 0 2 4). */
  degrees: readonly number[];
}

/** SPEC §3.4: what In key builds on each played note, by index (the `shape` parameter). */
export const SHAPES: readonly Shape[] = Object.freeze([
  { id: 'triad', name: 'Triad', degrees: [0, 2, 4] },
  { id: 'seventh', name: 'Seventh', degrees: [0, 2, 4, 6] },
  { id: 'ninth', name: 'Ninth', degrees: [0, 2, 4, 6, 8] },
  { id: 'sixth', name: 'Sixth', degrees: [0, 2, 4, 5] },
  { id: 'add9', name: 'Add 9', degrees: [0, 2, 4, 8] },
  { id: 'sus2', name: 'Sus 2', degrees: [0, 1, 4] },
  { id: 'sus4', name: 'Sus 4', degrees: [0, 3, 4] },
  { id: 'shell', name: 'Shell', degrees: [0, 2, 6] },
  { id: 'fifths', name: 'Fifths', degrees: [0, 4] },
  { id: 'power', name: 'Power', degrees: [0, 4, 7] },
  { id: 'octaves', name: 'Octaves', degrees: [0, 7, 14] },
  { id: 'quartal', name: 'Quartal', degrees: [0, 3, 6, 9] },
].map((shape) => Object.freeze({ ...shape, degrees: Object.freeze(shape.degrees) })));

/** Twelve chords, chord j for the note j semitones above the tonality's root, each its offsets low to high. */
export type ChordSet = readonly (readonly number[])[];

const MAJOR = scaleMask('major');
const MINOR = scaleMask('minor');
const inMask = (mask: number, j: number) => ((mask >> j) & 1) === 1;

/**
 * A set built on a key (the tonality's root as C): on each note of `mask`, the chord its degree steps
 * make (`degreesOn` may vary them by note); on the five others a diminished chord on the note itself,
 * which resolves up a semitone with the played note at the bottom (Bruna's D7).
 */
function onKey(mask: number, degreesOn: (j: number) => readonly number[], diminished: readonly number[]): ChordSet {
  return Array.from({ length: 12 }, (_, j) => (inMask(mask, j)
    ? degreesOn(j).map((d) => degreeShift(0, mask, j, d) - j)
    : [...diminished]));
}
const every = (offsets: readonly number[]): ChordSet => Array.from({ length: 12 }, () => [...offsets]);

export interface FactorySet {
  id: string;
  name: string;
  /** On the Set knob, where long names don't fit. */
  short: string;
  chords: ChordSet;
}

/**
 * Our factory sets (SPEC §3.3), voiced here, none copied: the played note at the bottom of every chord.
 * Their order is the Set knob's.
 */
export const FACTORY_SETS: readonly FactorySet[] = Object.freeze([
  { id: 'diatonicTriads', name: 'Diatonic triads', short: 'Triads', chords: onKey(MAJOR, () => [0, 2, 4], [0, 3, 6]) },
  // Spread: root, 7th, then the 3rd and 5th an octave up (at three notes, a shell).
  { id: 'diatonicSevenths', name: 'Diatonic sevenths', short: 'Sevenths', chords: onKey(MAJOR, () => [0, 6, 9, 11], [0, 9, 15, 18]) },
  // Root, 5th, 7th, 9th, 3rd up; the 11th for the 9th where the 9th is a flat one (iii, vii).
  { id: 'neoSoulNinths', name: 'Neo-soul ninths', short: 'Ninths', chords: onKey(MAJOR, (j) => (j === 4 || j === 11 ? [0, 4, 6, 9, 10] : [0, 4, 6, 8, 9]), [0, 6, 9, 15]) },
  // Natural minor triads with the octave, and a major V (the harmonic minor's) to lead home.
  { id: 'minorPop', name: 'Minor pop', short: 'Minor pop', chords: onKey(MINOR, () => [0, 2, 4, 7], [0, 3, 6]).map((chord, j) => (j === 7 ? [0, 4, 7, 12] : chord)) },
  // Minor 9 on every note: Notes 4 plays the minor 7, Notes 5 the minor 9.
  { id: 'houseStabs', name: 'House stabs', short: 'House', chords: every([0, 3, 7, 10, 14]) },
  { id: 'gospel', name: 'Gospel', short: 'Gospel', chords: gospel() },
  // Stacked fifths: two notes a power chord, three an open sus 2.
  { id: 'openFifths', name: 'Open fifths', short: 'Fifths', chords: every([0, 7, 14, 21]) },
  { id: 'quartal', name: 'Quartal', short: 'Quartal', chords: onKey(MAJOR, () => [0, 3, 6, 9, 12], [0, 3, 6, 9]) },
].map((set) => Object.freeze({ ...set, chords: Object.freeze(set.chords.map((chord) => Object.freeze([...chord]))) })));

/** Major ninths and sixes, a dominant 13, passing diminished sevenths between. */
function gospel(): ChordSet {
  const byNote: Record<number, number[]> = {
    0: [0, 4, 7, 11, 14], 2: [0, 3, 7, 10, 14], 4: [0, 3, 7, 10], 5: [0, 4, 9, 14],
    7: [0, 10, 16, 21], 9: [0, 3, 7, 10, 14], 11: [0, 3, 6, 10],
  };
  return Array.from({ length: 12 }, (_, j) => byNote[j] ?? [0, 3, 6, 9]);
}

export const DEFAULT_SET = FACTORY_SETS[0];
/** The Set knob's last position: what an edit on the keys leaves. Saved sets sit between (D6). */
export const CUSTOM_NAME = 'Custom';

export const cellKey = (j: number, c: number) => `set${j}n${c}`;
/** Chord j's six cells, empties after its notes. */
export const cellsOf = (chord: readonly number[]): number[] =>
  Array.from({ length: MAX_NOTES }, (_, c) => (c < chord.length ? chord[c] : EMPTY));
/** The 72 cells of a set, as values. */
export function setCells(set: ChordSet): Record<string, number> {
  const out: Record<string, number> = {};
  set.forEach((chord, j) => cellsOf(chord).forEach((value, c) => { out[cellKey(j, c)] = value; }));
  return out;
}
/** A cell's default: the default set's. */
export const defaultCell = (j: number, c: number) => cellsOf(DEFAULT_SET.chords[j])[c];

/** `lib/ps_chords.lib`, written from this file (the shape table, the cells with their defaults). */
export function chordsLibSource(): string {
  const steps = Array.from({ length: MAX_NOTES }, (_, c) =>
    `  (${c}, s) => (${SHAPES.map((shape) => (c < shape.degrees.length ? shape.degrees[c] : -1)).join(', ')}) : ba.selectn(SHAPES, s);`).join('\n');
  const cells = Array.from({ length: 12 }, (_, j) => Array.from({ length: MAX_NOTES }, (_, c) =>
    `  (${j}, ${c}) => nentry("${cellKey(j, c)}", ${defaultCell(j, c)}, ${EMPTY}, ${OFFSET_MAX}, 1);`).join('\n')).join('\n');
  const names = SHAPES.map((shape, i) => `//   ${String(i).padStart(2)} ${shape.name.padEnd(8)} ${shape.degrees.join(' ')}`).join('\n');
  return `//################################## ps_chords.lib ########################################
// GENERATED from src/audio/modules/midi-effects/chord/v1/shapes.ts (chordsLibSource).
// Do not edit: change shapes.ts, then run UPDATE_CHORDS_LIB=1 npx vitest run tests/audio/modules/midiEffects/chord.test.ts
//
// Chord's shapes (In key), as degree steps above the played note, by index:
${names}
//
// step(c, s): step c of shape s, −1 past the shape's notes.
// cell(j, c): the set's offset c of chord j (the note j semitones above the root), in semitones from
// the played key, ${EMPTY} = empty; its default is the ${DEFAULT_SET.name} set's.
//##########################################################################################

declare name "ps_chords";
declare version "1.0.0";
declare author "Plantasia Space";

ba = library("basics.lib");

SHAPES = ${SHAPES.length};
EMPTY = ${EMPTY};

step = case {
${steps}
};

cell = case {
${cells}
};
`;
}
