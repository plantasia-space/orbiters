/**
 * Ephemeris on the main thread: what stepSequencer.dsp plays on a step (SPEC §3, §4), for its screen,
 * its surface and the tests that hold the two equal. Pure: a step's note is a function of the step,
 * the parameters, the tonality, the room's seed and the lowest held key, as in the DSP.
 */
import type { Clip, ClipNote, ParamValues } from '../../../../../rack/types';
import { DEFAULT_TONALITY, isScaleId, maskIntervals, scaleMask, CHROMATIC_MASK, type Tonality } from '../../../../../sync/tonality';
import { foldMidi } from '../../../../notes/noteMath';
import { DEFAULT_NOTE_VALUE, euclidOnset, noteValueAt, roomDraw, clockedStepNow } from '../../../../notes/timing';

import { STEP_COUNT, STEP_FIELDS, STEP_FIELD_RANGE, defaultStep, patternKey, type StepField } from '../../../../../rack/stepPatterns';

export { STEP_COUNT, STEP_FIELDS, defaultStep, patternKey, type StepField };

/** Rate: the shared note values (`notes/timing`), bars included; the stored value is the index. */
export const DEFAULT_RATE = DEFAULT_NOTE_VALUE;

/** The meter as the transport sends it: a bar is n / d beats. */
export interface Bar { n: number; d: number }
const FOUR_FOUR: Bar = { n: 4, d: 1 };

/** A step of this rate as n / d beats. */
export function stepFraction(rate: number, bar: Bar = FOUR_FOUR): { n: number; d: number } {
  const r = noteValueAt(rate);
  return r.bars ? { n: r.bars * bar.n, d: bar.d } : { n: r.n, d: r.d };
}

/** The step a beat position falls in (s, counted from beat 0) and how far into it (0 … 1). */
export function stepAtBeats(beats: number, rate: number, bar: Bar = FOUR_FOUR): { s: number; u: number } {
  const { n, d } = stepFraction(rate, bar);
  const x = (Math.max(0, beats) * d) / n;
  const s = Math.floor(x + 1e-9);
  return { s, u: Math.max(0, x - s) };
}

/**
 * The step playing now and how far into it: the unit's last hit while another dimension clocks it (its
 * count is the step, the span to the next hit its length), else the step the beat falls in.
 */
export function stepNow(
  transport: { beats: number; bar?: Bar; clock?: { count: number; beat: number; span: number } | null } | null | undefined, rate: number,
): { s: number; u: number } {
  return clockedStepNow(transport) ?? stepAtBeats(transport?.beats ?? 0, rate, transport?.bar);
}

export const DIRECTIONS = Object.freeze(['forward', 'backward', 'pingpong', 'random'] as const);
export type Direction = (typeof DIRECTIONS)[number];

/** The five lanes: the pattern key each stores and the length that loops it. */
export const LANES = Object.freeze([
  { id: 'pitch', key: 'note', length: 'length' },
  { id: 'oct', key: 'oct', length: 'octLength' },
  { id: 'len', key: 'len', length: 'lenLength' },
  { id: 'vel', key: 'vel', length: 'velLength' },
  { id: 'chance', key: 'chance', length: 'chanceLength' },
] as const);
export type LaneId = (typeof LANES)[number]['id'];

/** Step i (0 … 31)'s control in the .dsp for a field: 'on1' … 'chance32'. */
export const patternLabel = (field: StepField, i: number): string => `${field}${i + 1}`;

const num = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : n;
};
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Step i's stored value. */
export const stepValue = (values: ParamValues, field: StepField, i: number): number =>
  num(values[patternKey(field, i)], defaultStep(field, i));

/** A lane's length: its own, or the loop's while it is 0 (Loop). */
export function laneLength(values: ParamValues, lane: LaneId): number {
  const loop = Math.max(1, Math.round(num(values.length, 16)));
  const own = LANES.find((l) => l.id === lane)!.length;
  if (own === 'length') return loop;
  const v = Math.round(num(values[own], 0));
  return v > 0 ? v : loop;
}

/** `nt.draw(slot, step)`: the room's draw (ps_notes.lib), shared by every note module's model. */
export { roomDraw };
/** The .dsp's salt: Random direction draws from its own stream on the slot. */
export const DIRECTION_SALT = 65536;

/** §3.1: a lane's position at step s, l steps long. `draw` is the step's direction draw. */
export function lanePosition(direction: Direction, s: number, l: number, draw: number): number {
  const fwd = mod(s, l);
  switch (direction) {
    case 'backward': return l - 1 - fwd;
    case 'pingpong': {
      if (l <= 1) return 0;
      const q = mod(s, 2 * l - 2);
      return q < l ? q : 2 * l - 2 - q;
    }
    case 'random': return Math.min(l - 1, Math.floor(draw * l));
    default: return fwd;
  }
}

//---------------------------------- Euclid ------------------------------------------------
/** The module's Euclid as it stands: on, its hits and its turn. */
export function euclidOf(values: ParamValues): { on: boolean; hits: number; rotate: number } {
  return { on: values.euclid === 'on', hits: Math.round(num(values.euclidHits, 4)), rotate: Math.round(num(values.euclidRotate, 0)) };
}

/** The On row Euclid plays over the loop as it is now: what Apply writes, step by stored step. */
export function euclidRow(values: ParamValues): boolean[] {
  const start = Math.round(num(values.start, 1)) - 1;
  const length = laneLength(values, 'pitch');
  const { hits, rotate } = euclidOf(values);
  const row = new Array<boolean>(STEP_COUNT).fill(false);
  for (let p = 0; p < length; p += 1) row[mod(start + p, STEP_COUNT)] = euclidOnset(p, length, hits, rotate);
  return row;
}

/** What Euclid can be written into: which steps play, or any lane. */
export type EuclidTarget = 'on' | LaneId;

/**
 * The two values Euclid writes into a lane: its hits take the lane's highest value over its loop, the
 * steps between them its lowest. A flat lane has only one, so its field says the other: the hits a
 * fifth up (Pitch), an octave up (Octave), twice as long (Length); the steps between at 60 % of the
 * velocity, or half the chance.
 */
export function euclidValues(values: ParamValues, lane: LaneId): { low: number; high: number } {
  const field = LANES.find((l) => l.id === lane)!.key;
  const start = Math.round(num(values.start, 1)) - 1;
  const length = laneLength(values, lane);
  const held = Array.from({ length }, (_, p) => stepValue(values, field, mod(start + p, STEP_COUNT)));
  const low = Math.min(...held);
  const high = Math.max(...held);
  if (low !== high) return { low, high };
  switch (field) {
    case 'note': return low + 7 <= 24 ? { low, high: low + 7 } : { low: low - 7, high: low };
    case 'oct': return low < 3 ? { low, high: low + 1 } : { low: low - 1, high: low };
    case 'len': return low < 16 ? { low, high: Math.min(16, low * 2) } : { low: 8, high: 16 };
    case 'vel': return { low: Math.max(1, Math.round(high * 0.6)), high };
    default: return { low: Math.round(high / 2), high };
  }
}

/**
 * The shapes Euclid writes into a lane, in the order its button walks them: the hits climb, fall,
 * climb and fall, or all take the high value (plain accents).
 */
export const EUCLID_SHAPES = ['rise', 'fall', 'arch', 'flat'] as const;
export type EuclidShape = (typeof EUCLID_SHAPES)[number];

/**
 * How high hit `j` of `k` stands, 0 (the lane's low value) … 1 (its high one). With steps between the
 * hits those hold the low value, so the hits start a level above it; without, the hits span it all.
 */
function euclidLevel(shape: EuclidShape, j: number, k: number, rests: boolean): number {
  const rise = (i: number) => (rests ? (i + 1) / k : k === 1 ? 1 : i / (k - 1));
  if (shape === 'flat') return 1;
  if (shape === 'rise') return rise(j);
  if (shape === 'fall') return rise(k - 1 - j);
  const tri = (i: number) => (rests ? 1 - Math.abs((2 * (i + 1)) / (k + 1) - 1) : k === 1 ? 1 : 1 - Math.abs((2 * i) / (k - 1) - 1));
  const peak = Math.max(...Array.from({ length: k }, (_, i) => tri(i)));
  return peak > 0 ? tri(j) / peak : 1;
}

/** One shape written into a lane over its loop: a value per position. */
function euclidLane(values: ParamValues, lane: LaneId, shape: EuclidShape): number[] {
  const field = LANES.find((l) => l.id === lane)!.key;
  const { step } = STEP_FIELD_RANGE[field];
  const { hits, rotate } = euclidOf(values);
  const length = laneLength(values, lane);
  const { low, high } = euclidValues(values, lane);
  const plays = Array.from({ length }, (_, p) => euclidOnset(p, length, hits, rotate));
  const k = plays.filter(Boolean).length;
  let j = 0;
  return plays.map((hit) => {
    if (!hit) return low;
    const level = euclidLevel(shape, j, k, k < length);
    j += 1;
    return low + Math.round(((high - low) * level) / step) * step;
  });
}

/**
 * The shape a lane's Euclid button writes next: the one after the shape the lane holds now, the first
 * for a lane that holds none. Shapes that would leave the lane as it is are passed over (two hits
 * climb and fall the same way).
 */
export function euclidShape(values: ParamValues, lane: LaneId): EuclidShape {
  const field = LANES.find((l) => l.id === lane)!.key;
  const start = Math.round(num(values.start, 1)) - 1;
  const length = laneLength(values, lane);
  const held = Array.from({ length }, (_, p) => stepValue(values, field, mod(start + p, STEP_COUNT)));
  const same = (shape: EuclidShape) => euclidLane(values, lane, shape).every((v, p) => v === held[p]);
  const now = EUCLID_SHAPES.map(same).lastIndexOf(true);
  for (let n = 1; n <= EUCLID_SHAPES.length; n += 1) {
    const next = EUCLID_SHAPES[(now + n) % EUCLID_SHAPES.length];
    if (!same(next)) return next;
  }
  return EUCLID_SHAPES[0];
}

/**
 * Euclid's rhythm written into a row, over that row's own loop: `hits` onsets spread as evenly as
 * they go over its length, turned later by `rotate`. Steps outside the loop, and every other row,
 * stay as they are.
 *
 * - Into `on`: which steps play, and Euclid (live) off: the written row plays what it played.
 * - Into a lane: the rhythm says where, the shape how much. The steps between the hits hold the
 *   lane's low value; the hits take levels between it and the high one (`euclidValues`), climbing
 *   from hit to hit at first. Written again, the next shape (`euclidShape`): falling, climbing and
 *   falling, then every hit at the high value.
 */
export function applyEuclid(values: ParamValues, target: EuclidTarget = 'on', shape?: EuclidShape): ParamValues {
  const start = Math.round(num(values.start, 1)) - 1;
  if (target === 'on') {
    const changes: ParamValues = { euclid: 'off' };
    const { hits, rotate } = euclidOf(values);
    const length = laneLength(values, 'pitch');
    for (let p = 0; p < length; p += 1) changes[patternKey('on', mod(start + p, STEP_COUNT))] = euclidOnset(p, length, hits, rotate) ? 1 : 0;
    return changes;
  }
  const field = LANES.find((l) => l.id === target)!.key;
  const changes: ParamValues = {};
  euclidLane(values, target, shape ?? euclidShape(values, target)).forEach((value, p) => {
    changes[patternKey(field, mod(start + p, STEP_COUNT))] = value;
  });
  return changes;
}

//---------------------------------- the tonality (§4) --------------------------------------
/** The scale menu: no scale, then the Orbiter's scales in their order (the .dsp's index − 1). */
export const NO_SCALE = 'none';

/** The root and scale the pattern plays in. */
export function tonalityInUse(values: ParamValues, tonality?: Tonality | null): { root: number; mask: number; follow: boolean } {
  if (values.followTonality !== 'off') {
    const t = tonality ?? DEFAULT_TONALITY;
    return { root: t.root, mask: scaleMask(t.scale), follow: true };
  }
  const scale = values.scale;
  return { root: mod(Math.round(num(values.root, 0)), 12), mask: isScaleId(scale) ? scaleMask(scale) : CHROMATIC_MASK, follow: false };
}

/** The degree of the scale note at or below r semitones above the root (with no scale, r). */
function degreeOf(mask: number, r: number): number {
  const intervals = maskIntervals(mask | 1);
  const m = mod(r, 12);
  return Math.floor(r / 12) * intervals.length + intervals.filter((i) => i <= m).length - 1;
}
/** A degree above the root's octave of 60, back to a key. */
function keyOf(root: number, mask: number, degree: number): number {
  const intervals = maskIntervals(mask | 1);
  const octave = Math.floor(degree / intervals.length);
  return 60 + root + 12 * octave + intervals[degree - octave * intervals.length];
}

//---------------------------------- a step ------------------------------------------------
/** What the DSP needs beyond the parameters: all of it shared by every peer. */
export interface StepContext {
  tonality?: Tonality | null;
  /** The room's seed (notesRoom.ts), 0 alone. */
  room?: number;
  /** The module's place in the rack, as the composer passes it. */
  slot?: number;
  /** The lowest key held on the Orbiter, or null. */
  lowestHeld?: number | null;
  /** The transport runs (the keys transpose only then). */
  running?: boolean;
}

export interface StepEvent {
  s: number;
  /** Each lane's position in its loop, and the stored step (0 … 31) it reads. */
  position: Record<LaneId, number>;
  stored: Record<LaneId, number>;
  /** The step is on: its stored On, or Euclid's while that plays in its place. */
  on: boolean;
  chance: number;
  /** It passed its chance. */
  rolled: boolean;
  plays: boolean;
  key: number;
  vel: number;
  /** Its length in steps, Gate applied. */
  length: number;
}

/** Whether the pitch lane's position `p` (stored step `stored`) is on: Euclid's rhythm while it is on, else the On row. */
function onAt(values: ParamValues, p: number, stored: number): boolean {
  const euclid = euclidOf(values);
  return euclid.on ? euclidOnset(p, laneLength(values, 'pitch'), euclid.hits, euclid.rotate) : stepValue(values, 'on', stored) > 0;
}

/** Whether step s is on (before its Chance): `stepEvent(…).on`, without the rest of the step. */
export function stepIsOn(values: ParamValues, s: number, context: StepContext = {}): boolean {
  const direction = (DIRECTIONS as readonly string[]).includes(String(values.direction)) ? values.direction as Direction : 'forward';
  const length = laneLength(values, 'pitch');
  const p = lanePosition(direction, s, length, roomDraw(context.room ?? 0, (context.slot ?? 0) + DIRECTION_SALT, s));
  return onAt(values, p, mod(Math.round(num(values.start, 1)) - 1 + p, STEP_COUNT));
}

/** What plays on step s (§3): the DSP's arithmetic, step for step. */
export function stepEvent(values: ParamValues, s: number, context: StepContext = {}): StepEvent {
  const direction = (DIRECTIONS as readonly string[]).includes(String(values.direction)) ? values.direction as Direction : 'forward';
  const start = Math.round(num(values.start, 1)) - 1;
  const room = context.room ?? 0;
  const slot = context.slot ?? 0;
  const draw = roomDraw(room, slot + DIRECTION_SALT, s);
  const position = {} as Record<LaneId, number>;
  const stored = {} as Record<LaneId, number>;
  LANES.forEach(({ id }) => {
    position[id] = lanePosition(direction, s, laneLength(values, id), draw);
    stored[id] = mod(start + position[id], STEP_COUNT);
  });
  const on = onAt(values, position.pitch, stored.pitch);
  const chance = stepValue(values, 'chance', stored.chance);
  const rolled = chance >= 100 || (chance > 0 && roomDraw(room, slot, s) * 100 < chance);

  const { root, mask } = tonalityInUse(values, context.tonality);
  const degrees = maskIntervals(mask | 1).length;
  const low = context.lowestHeld;
  const steering = !!context.running && values.keyTranspose !== 'off' && low !== null && low !== undefined;
  const keys = steering ? degreeOf(mask, low - root) - degreeOf(mask, 60 - root) : 0;
  const degree = degreeOf(mask, stepValue(values, 'note', stored.pitch))
    + degrees * (stepValue(values, 'oct', stored.oct) + Math.round(num(values.octaveShift, 0))) + keys;

  return {
    s, position, stored, on, chance, rolled, plays: on && rolled,
    key: foldMidi(keyOf(root, mask, degree)),
    vel: stepValue(values, 'vel', stored.vel),
    length: stepValue(values, 'len', stored.len) * num(values.gate, 100) / 100,
  };
}

//---------------------------------- to the piano roll ------------------------------------
/**
 * One pass of the Loop as a piano roll clip, on the transport's phase (a pass starts on a multiple of
 * its length from beat 0): the pass that holds step `s`, each step as it plays on that pass (its Chance
 * and a random Direction as drawn then, every second step late by Swing as the .dsp plays it), its notes
 * held inside the loop. Pingpong's pass is there and back (2 · Length − 2 steps).
 */
export function stepsClip(values: ParamValues, s: number, context: StepContext = {}, bar: Bar = FOUR_FOUR): Clip {
  const loop = laneLength(values, 'pitch');
  const length = values.direction === 'pingpong' && loop > 1 ? 2 * loop - 2 : loop;
  const { n, d } = stepFraction(Number(values.rate), bar);
  const step = n / d;
  const from = Math.floor(Math.max(0, s) / length) * length;
  const swing = Math.max(0, Math.min(100, Number(values.swing) || 0)) / 200;
  const notes: ClipNote[] = [];
  for (let i = 0; i < length; i += 1) {
    const ev = stepEvent(values, from + i, context);
    const at = i + ((from + i) % 2 === 1 ? swing : 0);
    const steps = Math.min(ev.length, length - at);
    if (!ev.plays || !(steps > 0)) continue;
    notes.push({ id: `steps-${i + 1}`, pitch: ev.key, start: at * step, length: steps * step, velocity: Math.max(1, Math.min(127, Math.round(ev.vel))) });
  }
  return { notes, loopStart: 0, loopLength: length * step };
}
