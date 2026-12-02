/**
 * The Arpeggiator on the main thread: what arpeggiator.dsp plays on a step (SPEC §3), for its screen,
 * its surface and the tests that hold the two equal. Pure: a step's notes are a function of the step,
 * the held set, the parameters, the tonality and the room's seed, as in the DSP.
 *
 * The held set is lanes, as the note layer delivers them: the DSP plays a step on the lane that holds
 * the note it picked, and a chord on every held lane.
 */
import type { Clip, ClipNote, ParamValues } from '../../../../../rack/types';
import { DEFAULT_TONALITY, scaleMask, type Tonality } from '../../../../../sync/tonality';
import { degreeShift, foldMidi, roomSeed } from '../../../../notes/noteMath';
import { DEFAULT_NOTE_VALUE, noteValueAt, clockedStepNow } from '../../../../notes/timing';

/** Rate: the shared note values from 1/2 (`notes/timing`); the stored value is the index. */
export const DEFAULT_RATE = DEFAULT_NOTE_VALUE;

/** §3.2, in the spec's order: the .dsp's `order` index. */
export const ORDERS = Object.freeze([
  'up', 'down', 'upDown', 'upAndDown', 'outsideIn', 'insideOut', 'pinky', 'thumb', 'threes', 'pairs', 'random', 'shuffle', 'chord',
] as const);
export type ArpOrder = (typeof ORDERS)[number];
export const ORDER_LABELS: Readonly<Record<ArpOrder, string>> = Object.freeze({
  up: 'Up', down: 'Down', upDown: 'Up-down', upAndDown: 'Up & down', outsideIn: 'Outside-in', insideOut: 'Inside-out',
  pinky: 'Pinky', thumb: 'Thumb', threes: 'Threes', pairs: 'Pairs', random: 'Random', shuffle: 'Shuffle', chord: 'Chord',
});

export const SHIFT_MODES = Object.freeze(['semitones', 'degrees', 'inversions'] as const);
export type ShiftMode = (typeof SHIFT_MODES)[number];

/** Restart every: the origin the event count starts from, in beats or bars of the meter (0 = Off). */
export const RESTARTS = Object.freeze([
  { id: 'off', beats: 0, bars: 0, label: 'Off' },
  { id: 'beat', beats: 1, bars: 0, label: '1 beat' },
  { id: 'bar', beats: 0, bars: 1, label: '1 bar' },
  { id: '2bars', beats: 0, bars: 2, label: '2 bars' },
  { id: '4bars', beats: 0, bars: 4, label: '4 bars' },
  { id: '8bars', beats: 0, bars: 8, label: '8 bars' },
] as const);
export type Restart = (typeof RESTARTS)[number]['id'];

/** Repeats at its top reads ∞: the figure never rests. */
export const REPEATS_INFINITE = 17;
/** Grid steps. */
export const GRID_STEPS = 16;
export const GRID_FIELDS = Object.freeze(['on', 'lvl', 'len', 'chord'] as const);
export type GridField = (typeof GRID_FIELDS)[number];
/** Step i (0 … 15)'s key for a field: ('on', 0) → 'on01'. */
export const gridKey = (field: GridField, i: number): string => `${field}${String(i + 1).padStart(2, '0')}`;
/** Its control in the .dsp: 'on1' … 'chord16'. */
export const gridLabel = (field: GridField, i: number): string => `${field}${i + 1}`;

/** The draws' streams on the slot (the .dsp's salts): Random's pick, Shuffle's order, velocity Random. */
export const RANDOM_SALT = 0;
export const SHUFFLE_SALT = 131072;
export const VELOCITY_SALT = 196608;

/**
 * The .dsp's draws: one number (0 … 32767) a step from (room, slot, i), and each rank x its own from
 * it, number · A(x) mod 65521 (a prime), A(x) a fixed odd number per rank (affine when the rank is a
 * signal in the .dsp, as velocity's is).
 */
const PRIME = 65521;
const RANK_FACTORS = [56703, 4815, 55185, 24521, 38047, 53071, 51387, 35639, 54405, 42601, 12185, 36397, 48997, 61091, 16601, 2035];
const draw15 = (room: number, slot: number, i: number) => roomSeed(room, slot, i) & 32767;
const affine = (x: number) => (x * 9973 + 4099) % PRIME;

/** The meter as the transport sends it: a bar is n / d beats. */
export interface Bar { n: number; d: number }
const FOUR_FOUR: Bar = { n: 4, d: 1 };

function num(value: unknown, fallback: number): number {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
}
const mod = (a: number, n: number) => ((a % n) + n) % n;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const pick = <T extends string>(list: readonly T[], value: unknown, fallback: T): T => (list.includes(value as T) ? value as T : fallback);

/** A grid step's defaults: on, 100 %, 100 %, no chord. */
export const defaultGridStep = (field: GridField): number => (field === 'chord' ? 0 : field === 'on' ? 1 : 100);

/** Grid step i as stored. */
export function gridStep(values: ParamValues, i: number): { on: boolean; lvl: number; len: number; chord: boolean } {
  const value = (field: GridField) => num(values[gridKey(field, i)], defaultGridStep(field));
  return { on: value('on') > 0, lvl: clamp(value('lvl'), 0, 100), len: clamp(value('len'), 0, 100), chord: value('chord') > 0 };
}
export const gridLength = (values: ParamValues) => clamp(Math.round(num(values.gridLength, GRID_STEPS)), 1, GRID_STEPS);

/** The order's cycle length for c held notes (§3.2). */
export function cycleLength(order: ArpOrder, c: number): number {
  if (c <= 1 || order === 'chord') return 1;
  switch (order) {
    case 'upDown': case 'pinky': case 'thumb': return 2 * c - 2;
    case 'upAndDown': return 2 * c;
    case 'threes': return c < 3 ? c : 3 * (c - 2);
    default: return c;
  }
}

/**
 * The rank (0 = lowest) that sounds at position q of the cycle (§3.2). `random` is Random's draw
 * (0 … 32767); `numbers` are Shuffle's, one per rank.
 */
export function targetRank(order: ArpOrder, q: number, c: number, random: number, numbers: readonly number[]): number {
  if (c <= 1) return 0;
  switch (order) {
    case 'down': return c - 1 - q;
    case 'upDown': return q < c ? q : 2 * c - 2 - q;
    case 'upAndDown': return q < c ? q : 2 * c - 1 - q;
    case 'outsideIn': return q % 2 === 0 ? c - 1 - q / 2 : (q - 1) / 2;
    case 'insideOut': { const m = Math.floor(c / 2); return q % 2 === 0 ? m + q / 2 : m - 1 - (q - 1) / 2; }
    case 'pinky': return q % 2 === 0 ? q / 2 : c - 1;
    case 'thumb': return q % 2 === 0 ? 0 : (q + 1) / 2;
    case 'threes': return c < 3 ? q : Math.floor(q / 3) + (q % 3);
    case 'pairs': { const x = q ^ 1; return x < c ? x : q; }
    case 'random': return Math.min(c - 1, Math.floor((random / 32768) * c));
    // The rank whose draw is q-th smallest (a tie goes to the lower rank).
    case 'shuffle': return numbers.findIndex((d, a) => numbers.filter((x, b) => x < d || (x === d && b < a)).length === q);
    default: return q;
  }
}

/** One held lane: its index, key and velocity (0 … 127). */
export interface HeldLane { lane: number; key: number; vel: number }

/** Ranks by key, a tie by velocity (louder first), then by lane (§7): the same on every peer. */
export function rankHeld(held: readonly HeldLane[]): HeldLane[] {
  return [...held].sort((a, b) => a.key - b.key || b.vel - a.vel || a.lane - b.lane);
}

/** What the DSP needs beyond the parameters: all of it shared by every peer. */
export interface ArpContext {
  held: readonly HeldLane[];
  tonality?: Tonality | null;
  /** The room's seed (notesRoom.ts), 0 alone. */
  room?: number;
  /** The module's place in the rack, as the composer passes it. */
  slot?: number;
  bar?: Bar;
}

export interface ArpNote {
  lane: number;
  key: number;
  vel: number;
  /** How long it sounds, in steps (Gate × the grid step's length). */
  length: number;
  /** Its rank in the held set. */
  rank: number;
}

export interface ArpEvent {
  s: number;
  /** Steps since the restart origin. */
  d: number;
  /** The grid step (0 … Length − 1; d mod 16 with the Grid off). */
  g: number;
  rest: boolean;
  why: '' | 'grid' | 'repeats' | 'empty';
  /** Event index since the origin (−1 on a grid rest). */
  e: number;
  /** Repeat number in the figure: 0 = the played pitch. */
  r: number;
  /** Position in the order's cycle, and the cycle's length. */
  pos: number;
  L: number;
  figure: number;
  chord: boolean;
  /** When it starts inside its step (Swing), 0 … ½. */
  onset: number;
  notes: ArpNote[];
}

/** The restart's length as n / d beats (0 / 1 for Off). */
function restartFraction(values: ParamValues, bar: Bar): { n: number; d: number } {
  const r = RESTARTS.find((x) => x.id === values.restart) ?? RESTARTS[0];
  if (r.beats) return { n: r.beats, d: 1 };
  if (r.bars) return { n: r.bars * bar.n, d: bar.d };
  return { n: 0, d: 1 };
}

/** Steps since the restart origin at step s: whole numbers only, as the .dsp counts them. */
export function stepsSinceRestart(values: ParamValues, s: number, bar: Bar = FOUR_FOUR): number {
  const { n, d } = restartFraction(values, bar);
  if (!n) return s;
  const rate = noteValueAt(values.rate);
  // The step's start is s · rate.n / rate.d beats; the origin is the first step at or after the
  // restart's last boundary.
  const r = mod(s * rate.n * d, rate.d * n);
  return Math.floor(r / (rate.n * d));
}

/** What plays on step s (§3): the DSP's arithmetic, step for step. */
export function arpEvent(values: ParamValues, s: number, context: ArpContext): ArpEvent {
  const bar = context.bar ?? FOUR_FOUR;
  const room = context.room ?? 0;
  const slot = context.slot ?? 0;
  const held = rankHeld(context.held);
  const c = held.length;
  const order = pick(ORDERS, values.order, 'up');
  const L = cycleLength(order, c);
  const restarts = restartFraction(values, bar).n > 0;
  const d = stepsSinceRestart(values, s, bar);
  const grid = values.grid === 'on';
  const gl = gridLength(values);
  const onset = s % 2 === 1 ? clamp(num(values.swing, 0), 0, 100) / 200 : 0;
  const base: ArpEvent = { s, d, g: 0, rest: true, why: '', e: -1, r: 0, pos: 0, L, figure: 0, chord: false, onset, notes: [] };

  let g: number;
  let e: number;
  if (grid) {
    g = d % gl;
    base.g = g;
    const active = Array.from({ length: gl }, (_, i) => gridStep(values, i).on);
    const count = active.filter(Boolean).length;
    if (!count || !active[g]) return { ...base, why: 'grid' };
    e = Math.floor(d / gl) * count + active.slice(0, g).filter(Boolean).length;
  } else {
    g = d % GRID_STEPS;
    base.g = g;
    e = d;
  }
  if (!c) return { ...base, why: 'empty', e };

  const steps = clamp(Math.round(num(values.steps, 0)), 0, 8);
  const figureLength = (steps + 1) * L;
  const figure = Math.floor(e / figureLength);
  const r = Math.floor((e % figureLength) / L);
  const pos = e % L;
  const repeats = clamp(Math.round(num(values.repeats, REPEATS_INFINITE)), 1, REPEATS_INFINITE);
  if (restarts && repeats < REPEATS_INFINITE && figure >= repeats) return { ...base, why: 'repeats', e, r, pos, figure };

  const step = grid ? gridStep(values, g) : { on: true, lvl: 100, len: 100, chord: false };
  const chord = order === 'chord' || step.chord;
  const shuffle = draw15(room, slot + SHUFFLE_SALT, Math.floor(e / L));
  const numbers = Array.from({ length: c }, (_, x) => (shuffle * RANK_FACTORS[x]) % PRIME);
  const t = targetRank(order, pos, c, draw15(room, slot + RANDOM_SALT, e), numbers);

  const mode = pick(SHIFT_MODES, values.shiftMode, 'semitones');
  const inversions = mode === 'inversions' ? r : 0;
  const tonality = context.tonality ?? DEFAULT_TONALITY;
  const mask = scaleMask(tonality.scale);
  const amount = clamp(num(values.velAmount, 100), 0, 100) / 100;
  const fixed = clamp(num(values.velFixed, 100), 1, 127);
  const crescendo = restarts ? num(values.crescendo, 0) * figure : 0;
  const random = clamp(num(values.velRandom, 0), 0, 100) / 100;
  const length = (clamp(num(values.gate, 50), 1, 150) / 100) * (step.len / 100);

  const notes: ArpNote[] = [];
  held.forEach((h, b) => {
    // Inversions: rank b plays the note of rank a lifted by its octaves, so each inversion is again
    // in pitch order (§3.3). Otherwise a = b.
    const a = mod(b - inversions, c);
    if (!chord && a !== t) return;
    const lift = (a + inversions - b) / c;
    const key = mode === 'inversions' ? h.key + 12 * lift
      : mode === 'degrees' ? degreeShift(tonality.root, mask, h.key, r * Math.round(num(values.distanceDeg, 7)))
        : h.key + r * Math.round(num(values.distance, 12));
    const u = ((draw15(room, slot + VELOCITY_SALT, e) * affine(a)) % PRIME) / PRIME;
    const v = (fixed + (h.vel - fixed) * amount + crescendo + random * 63 * (2 * u - 1)) * step.lvl / 100;
    notes.push({ lane: h.lane, key: foldMidi(key), vel: clamp(Math.floor(v + 0.5), 1, 127), length, rank: b });
  });
  return { ...base, rest: false, e, r, pos, figure, chord, notes };
}

/** The step a beat position falls in (counted from beat 0) and how far into it (0 … 1). */
export function stepAtBeats(beats: number, rate: unknown): { s: number; u: number } {
  const { n, d } = noteValueAt(rate);
  const x = (Math.max(0, beats) * d) / n;
  const s = Math.floor(x + 1e-9);
  return { s, u: Math.max(0, x - s) };
}

/**
 * The step playing now: the unit's last hit while another dimension clocks it (its count is the step,
 * the span to the next hit its length), else the step the beat falls in.
 */
export function stepNow(
  transport: { beats: number; clock?: { count: number; beat: number; span: number } | null } | null | undefined, rate: unknown,
): { s: number; u: number } {
  return clockedStepNow(transport) ?? stepAtBeats(transport?.beats ?? 0, rate);
}

/**
 * One pass of the grid (16 steps with the Grid off) over the keys held now, as a piano roll clip: the
 * pass that holds step `s`, each step as it plays then, where it falls in the clip's loop on the
 * transport's phase (looped from beat 0, as a sent clip plays). Null with no key held: it plays nothing.
 */
export function arpClip(values: ParamValues, s: number, context: ArpContext): Clip | null {
  if (!context.held.length) return null;
  const length = values.grid === 'on' ? gridLength(values) : GRID_STEPS;
  const from = s - arpEvent(values, s, context).g;
  const { n, d } = noteValueAt(values.rate);
  const step = n / d;
  const notes: ClipNote[] = [];
  for (let i = 0; i < length; i += 1) {
    const ev = arpEvent(values, from + i, context);
    if (ev.rest) continue;
    const at = mod(from + i, length) + ev.onset;
    for (const note of ev.notes) {
      const steps = Math.min(note.length, length - at);
      if (steps > 0) notes.push({ id: `arp-${notes.length + 1}`, pitch: note.key, start: at * step, length: steps * step, velocity: note.vel });
    }
  }
  notes.sort((a, b) => a.start - b.start);
  return { notes, loopStart: 0, loopLength: length * step };
}
