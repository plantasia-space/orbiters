/**
 * The Drum Sequencer's arithmetic: which hits strike, when, at what key and velocity (SPEC §3, §4).
 *
 * Pure and dependency-free, in steps (sixteenths counted from beat 0): the drum player runs it on the
 * audio thread (`engines/faust/drumPlayer.ts`), the screen and the editor run it on the main thread,
 * and the tests hold the player to it. What strikes is a function of the step, the pattern, the
 * parameters and the room's seed, so every peer of a room plays the same notes.
 */
import type { Clip, DrumHit, DrumPattern, ParamValues } from '../../../../../rack/types';
import { MAX_VOICES, STEPS_PER_BAR } from '../../../../../rack/drumPattern';
import { drumDraw, euclidOnset } from '../../../../notes/timing';

export { BEAT_BARS, MAX_DRUM_HITS, MAX_VOICES, STEPS_PER_BAR, normalizeDrumPattern } from '../../../../../rack/drumPattern';

/** The strips' effects (SPEC §4.3), in their menu's order. */
export const DRUM_FX = Object.freeze(['beatRoll', 'stutter', 'skip', 'reverse', 'density', 'velocity', 'swing', 'transpose'] as const);
export type DrumFx = (typeof DRUM_FX)[number];

/** Roll rates, as steps between strikes: 1/4 · 1/8 · 1/16 · 1/32. */
export const ROLL_RATES = Object.freeze([
  { id: '1/4', steps: 4 },
  { id: '1/8', steps: 2 },
  { id: '1/16', steps: 1 },
  { id: '1/32', steps: 0.5 },
] as const);

/**
 * Each voice's default key, on General MIDI's drum keys (SPEC §8): bank A, then bank B. Which drum a
 * key is, is the instrument's to say (its keymap, `src/audio/notes/keyNames.ts`), never this list's.
 */
export const DEFAULT_NOTES: readonly number[] = Object.freeze([
  36, 38, 37, 39, 42, 46, 45, 47, 50, 51, 49, 70, 54, 76, 40, 55,
  35, 82, 83, 84, 56, 63, 60, 75, 73, 69, 85, 86, 87, 88, 89, 90,
]);

/** The plainest beat that shows every row type (SPEC §8, P7): four on the floor, backbeat, off-beat hats. */
export const DEFAULT_PATTERN: DrumPattern = Object.freeze({
  v: 1,
  beats: [{
    bars: 1,
    hits: [
      ...[0, 4, 8, 12].map((step): DrumHit => [0, step, 100, 100, 1, 0]),
      ...[4, 12].map((step): DrumHit => [1, step, 100, 100, 1, 0]),
      ...[2, 6, 10, 14].map((step): DrumHit => [4, step, 100, 100, 1, 0]),
    ],
  }],
}) as DrumPattern;

/** `note01` … `note32`. */
export const voiceKey = (field: 'note' | 'gate' | 'level' | 'mute', voice: number): string =>
  `${field}${String(voice + 1).padStart(2, '0')}`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const mod = (a: number, n: number) => ((a % n) + n) % n;
const num = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const on = (value: unknown): boolean => value === 'on' || value === true || value === 1;

/** How many hits a pattern holds. */
export const drumHitCount = (pattern: DrumPattern | null | undefined): number =>
  (pattern?.beats ?? []).reduce((sum, beat) => sum + beat.hits.length, 0);

/** The parameters the player reads, parsed from a slot's values (SPEC §8). */
export interface DrumParams {
  pads: 8 | 16;
  /** 1-based, as stored. */
  beat: number;
  beatAt: number;
  beatPrev: number;
  beatPrevAt: number;
  /**
   * Which beat plays, when the player knows better than the anchors (inside a loop the beat folds
   * back): true the current, false the one before. Absent: the anchors decide.
   */
  beatNow?: boolean;
  /** 50 … 75 (%). */
  swing: number;
  /** 0 … 100 (%). */
  human: number;
  roll: boolean;
  /** Steps between roll strikes. */
  rollSteps: number;
  /** Beat roll: the beat repeats a slice of the roll rate's length, from `beatRollAt`. */
  beatRoll: boolean;
  /** The step Beat roll was switched on at. */
  beatRollAt: number;
  fx: [DrumFxState, DrumFxState];
  notes: number[];
  gates: number[];
  /** 0 … 1. */
  levels: number[];
  mutes: boolean[];
  /**
   * The step a mute tapped with Shift takes hold on (at once, or the next bar where there is no launch
   * grid), written with it; −1: the launch grid's next boundary, as any other mute.
   */
  muteAt: number;
  /** Live Euclid: a voice's row played as a Euclid rhythm instead (nothing written), or null. */
  euclid: DrumEuclid | null;
}

/** Live Euclid (SPEC §4.4): what Apply would write, played as it moves, mutated anew every bar. */
export interface DrumEuclid {
  /** 0-based. */
  voice: number;
  /** Onsets per bar, 0 … 16. */
  hits: number;
  rotate: number;
  /** 0 … 100 (%). */
  chance: number;
  /** 0 … 1: each onset moves a step at odds 0.4 × it, an empty step gains a ghost note at 0.06 × it. */
  mutate: number;
}

export interface DrumFxState {
  type: DrumFx;
  /** 0 … 1. */
  amount: number;
  /** The step the amount rose off zero (Beat roll loops from there). */
  at: number;
}

export function drumParams(values: ParamValues): DrumParams {
  const fx = (n: 1 | 2, fallback: DrumFx): DrumFxState => {
    const type = values[`fx${n}Type`];
    return {
      type: (DRUM_FX as readonly string[]).includes(type as string) ? type as DrumFx : fallback,
      amount: clamp(num(values[`fx${n}Amount`], 0), 0, 100) / 100,
      at: Math.round(num(values[`fx${n}At`], 0)),
    };
  };
  const rate = values.rollRate;
  const rateIndex = typeof rate === 'string' ? ROLL_RATES.findIndex((r) => r.id === rate) : Math.round(num(rate, 2));
  return {
    pads: num(values.pads, 16) <= 8 ? 8 : 16,
    beat: Math.max(1, Math.round(num(values.beat, 1))),
    beatAt: Math.round(num(values.beatAt, 0)),
    beatPrev: Math.max(1, Math.round(num(values.beatPrev, 1))),
    beatPrevAt: Math.round(num(values.beatPrevAt, 0)),
    swing: clamp(num(values.swing, 50), 50, 75),
    human: clamp(num(values.human, 0), 0, 100),
    roll: on(values.roll),
    rollSteps: ROLL_RATES[clamp(rateIndex, 0, ROLL_RATES.length - 1)]?.steps ?? 1,
    beatRoll: on(values.beatRoll),
    beatRollAt: Math.round(num(values.beatRollAt, 0)),
    fx: [fx(1, 'beatRoll'), fx(2, 'density')],
    notes: Array.from({ length: MAX_VOICES }, (_, v) => clamp(Math.round(num(values[voiceKey('note', v)], DEFAULT_NOTES[v])), 0, 127)),
    gates: Array.from({ length: MAX_VOICES }, (_, v) => clamp(num(values[voiceKey('gate', v)], 1), 1, 16)),
    levels: Array.from({ length: MAX_VOICES }, (_, v) => clamp(num(values[voiceKey('level', v)], 100), 0, 100) / 100),
    mutes: Array.from({ length: MAX_VOICES }, (_, v) => on(values[voiceKey('mute', v)])),
    muteAt: Math.round(num(values.muteAt, -1)),
    euclid: on(values.euclid) ? {
      voice: clamp(Math.round(num(values.euclidVoice, 1)), 1, MAX_VOICES) - 1,
      hits: clamp(Math.round(num(values.euclidHits, 4)), 0, STEPS_PER_BAR),
      rotate: mod(Math.round(num(values.euclidRotate, 0)), STEPS_PER_BAR),
      chance: clamp(num(values.euclidChance, 100), 0, 100),
      mutate: clamp(num(values.euclidMutate, 30), 0, 100) / 100,
    } : null,
  };
}

/** Whether step `j` of a bar is an onset: `hits` spread evenly over 16, turned by `rotate`. */
const barOnset = (hits: number, rotate: number, j: number): boolean => euclidOnset(j, STEPS_PER_BAR, hits, rotate);

/** Live Euclid's hit, filled in place for the step being struck. */
const EUCLID_HIT: DrumHit = [0, 0, 0, 100, 1, 0];

/** Live Euclid's velocity before the voice's level, as a tapped step. */
const EUCLID_VELOCITY = 100;

/**
 * Live Euclid's velocity at step `j` of bar `bar` (absolute, so it mutates anew every bar), 0 for
 * none: the onsets, each moved a step at odds 0.4 × mutate when the cell is free, and ghost notes
 * (70 … 119) in empty cells at odds 0.06 × mutate. Seeded: the same on every peer.
 */
export function euclidVelocity(e: DrumEuclid, bar: number, j: number, seed: number, slot: number): number {
  if (!(e.mutate > 0)) return barOnset(e.hits, e.rotate, j) ? EUCLID_VELOCITY : 0;
  const base = (i: number) => barOnset(e.hits, e.rotate, mod(i, STEPS_PER_BAR));
  const draw = (i: number, salt: number) => drumDraw(seed, slot, e.voice, bar * STEPS_PER_BAR + mod(i, STEPS_PER_BAR), salt);
  // Where the onset at step i ends up this bar: i, or a free neighbour.
  const moved = (i: number): number => {
    if (!(draw(i, SALT.mutate) < e.mutate * 0.4)) return i;
    const to = i + (draw(i, SALT.mutateSide) < 0.5 ? -1 : 1);
    return base(to) ? i : to;
  };
  if (base(j)) return moved(j) === j ? EUCLID_VELOCITY : 0;
  // An empty cell: an onset moved in, else a ghost note.
  if ((base(j - 1) && moved(j - 1) === j) || (base(j + 1) && moved(j + 1) === j)) return EUCLID_VELOCITY;
  return draw(j, SALT.ghost) < e.mutate * 0.06 ? 70 + Math.floor(draw(j, SALT.ghostVelocity) * 50) : 0;
}

/** A beat ready to play: its length in steps and, per step, the hits of the voices the pads reach. */
interface IndexedBeat {
  length: number;
  steps: DrumHit[][];
}

/** A pattern indexed for the player: per beat, per step. Absent beats are empty, one bar. */
export interface DrumProgram {
  beats: IndexedBeat[];
}

export function drumProgram(pattern: DrumPattern, pads: 8 | 16): DrumProgram {
  const voices = 2 * pads;
  return {
    beats: pattern.beats.slice(0, voices).map((beat) => {
      const length = beat.bars * STEPS_PER_BAR;
      const steps: DrumHit[][] = Array.from({ length }, () => []);
      for (const hit of beat.hits) if (hit[0] < voices && hit[1] < length) steps[hit[1]].push(hit);
      return { length, steps };
    }),
  };
}

const EMPTY_BEAT: IndexedBeat = { length: STEPS_PER_BAR, steps: [] };

/** The beat playing at step `s` and its anchor (SPEC §3.6). */
function beatAtStep(program: DrumProgram, params: DrumParams, s: number): { beat: IndexedBeat; anchor: number; number: number } {
  const current = params.beatNow ?? s >= params.beatAt;
  const number = current ? params.beat : params.beatPrev;
  const beat = number <= 2 * params.pads ? program.beats[number - 1] ?? EMPTY_BEAT : EMPTY_BEAT;
  return { beat, anchor: current ? params.beatAt : params.beatPrevAt, number };
}

/** The step of the beat that plays at step `s`: its own, unless Beat roll or Reverse moves it (SPEC §4.3). */
export function playedStep(program: DrumProgram, params: DrumParams, s: number): { beat: number; index: number; hits: readonly DrumHit[] } {
  const { beat, anchor, number } = beatAtStep(program, params, s);
  const length = beat.length;
  let index = mod(s - anchor, length);
  // Beat roll (the Roll switch in Beats and Mutes): a slice of the roll rate's length, at least a step,
  // repeated from where it went on.
  if (params.beatRoll) {
    const slice = Math.min(length, Math.max(1, Math.round(params.rollSteps)));
    const a = mod(params.beatRollAt - anchor, length);
    index = mod(a - mod(a, slice) + mod(s - params.beatRollAt, slice), length);
  }
  for (const fx of params.fx) {
    if (!(fx.amount > 0)) continue;
    if (fx.type === 'beatRoll') {
      const slice = Math.min(length, [8, 4, 2, 1][Math.min(3, Math.floor(fx.amount * 4 - 1e-9))]);
      const a = mod(fx.at - anchor, length);
      index = mod(a - mod(a, slice) + mod(s - fx.at, slice), length);
    } else if (fx.type === 'reverse' && fx.amount > 0.02) {
      index = length - 1 - index;
    }
  }
  return { beat: number, index, hits: beat.steps[index] ?? [] };
}

/** The draws' salts: each use rolls on its own (SPEC §3.3). */
export const SALT = Object.freeze({ chance: 1, skip: 2, time: 3, velocity: 4, mutate: 5, mutateSide: 6, ghost: 7, ghostVelocity: 8 });


/** A module's slot id as the draws' number (FNV-1a), so two Drum Sequencers never roll alike. */
export function slotNumber(slotId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < slotId.length; i += 1) h = Math.imul(h ^ slotId.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * One strike: the voice, its key and velocity (1 … 127), its tune, and when and how long, in steps
 * from beat 0. The key says which sound (a kit's pad), the tune how far from its own pitch: a kit
 * plays the key's pad tuned, any other instrument plays the key moved by the tune (`tunedPitch`).
 */
export interface DrumStrike {
  voice: number;
  key: number;
  /** Semitones from the voice's own pitch (a hit recorded from Tunings), 0 for none. */
  tune: number;
  velocity: number;
  /** Absolute step position of the strike. */
  at: number;
  /** Steps. */
  length: number;
  /** The step it belongs to. */
  step: number;
}

export interface DrumContext {
  seed: number;
  slot: number;
  /** A voice is muted at step `s` (the latched mute, SPEC §3.7). Default: the parameters' mutes. */
  muted?: (voice: number, s: number) => boolean;
}

/** The earliest a step's strike lands (its offset, clamped) and the latest one ends past the step. */
const EARLIEST = -0.5;
const LATEST = 0.95;

const fxOf = (params: DrumParams, type: DrumFx): number =>
  params.fx.reduce((sum, fx) => (fx.type === type ? sum + fx.amount : sum), 0);

/**
 * The strikes step `s` makes, in strike order (SPEC §3.3 – §3.5), only those landing in [from, to):
 * a hit whose strikes all fall outside is passed over before its draws, and nothing is built for it
 * (the player asks each step about once per block, a fiftieth of a step).
 */
export function stepStrikes(
  program: DrumProgram, params: DrumParams, s: number, context: DrumContext, out: DrumStrike[] = [], from = -Infinity, to = Infinity,
): DrumStrike[] {
  const { seed, slot } = context;
  const { hits, index } = playedStep(program, params, s);
  // Live Euclid takes its voice's row: at the step played (so Beat roll and Reverse move it too).
  const e = params.euclid && params.euclid.voice < 2 * params.pads ? params.euclid : null;
  const euclidVel = e ? euclidVelocity(e, Math.floor(s / STEPS_PER_BAR), mod(index, STEPS_PER_BAR), seed, slot) : 0;
  if (!hits.length && !euclidVel) return out;
  if (e && euclidVel) {
    // One tuple reused: the audio thread allocates nothing per step.
    EUCLID_HIT[0] = e.voice; EUCLID_HIT[1] = index; EUCLID_HIT[2] = euclidVel; EUCLID_HIT[3] = e.chance;
  }
  const muted = context.muted ?? ((voice: number) => params.mutes[voice]);
  const skip = fxOf(params, 'skip');
  const density = fxOf(params, 'density');
  const velocityFx = Math.min(1, fxOf(params, 'velocity'));
  const stutterAmount = fxOf(params, 'stutter');
  const stutter = stutterAmount > 0 ? Math.min(8, 2 + Math.round(Math.min(1, stutterAmount) * 6)) : 0;
  const transpose = Math.round(Math.min(1, fxOf(params, 'transpose')) * 12);
  const swing = Math.min(75, params.swing + Math.min(1, fxOf(params, 'swing')) * 25);
  const swingShift = mod(s, 2) === 1 ? (2 * swing) / 100 - 1 : 0;
  const human = params.human / 100;
  for (let i = 0; i <= hits.length; i += 1) {
    const hit = i < hits.length ? hits[i] : euclidVel ? EUCLID_HIT : null;
    if (!hit || (e && i < hits.length && hit[0] === e.voice)) continue;
    const voice = hit[0];
    const stored = hit[2];
    if (muted(voice, s)) continue;
    // When first: a hit landing outside the span costs no draw and builds nothing (draws are pure, so
    // their order changes nothing).
    const r = stutter || hit[4];
    const drift = human > 0 ? (drumDraw(seed, slot, voice, s, SALT.time) * 2 - 1) * 0.125 * human : 0;
    const start = s + clamp(swingShift + hit[5] / 100 + drift, EARLIEST, LATEST);
    // Its last strike is at k = ⌈r⌉ − 1 (the loop below), whole r or not.
    if (start >= to || start + (Math.ceil(r) - 1) / r < from) continue;
    const chance = hit[3];
    if (chance < 100 && !(drumDraw(seed, slot, voice, s, SALT.chance) < chance / 100)) continue;
    if (skip > 0 && drumDraw(seed, slot, voice, s, SALT.skip) < skip) continue;
    if (density > 0 && stored < density * 127) continue;
    const swayVel = human > 0 ? (drumDraw(seed, slot, voice, s, SALT.velocity) * 2 - 1) * 20 * human : 0;
    const velocity = clamp(Math.round(stored * params.levels[voice] * (1 - velocityFx) + swayVel), 1, 127);
    const length = r > 1 ? Math.min(params.gates[voice], 1 / r) : params.gates[voice];
    let key = params.notes[voice] + transpose;
    while (key > 127) key -= 12;
    while (key < 0) key += 12;
    const tune = hit[6] ?? 0;
    for (let k = 0; k < r; k += 1) {
      const at = start + k / r;
      if (at >= from && at < to) out.push({ voice, key, tune, velocity, at, length, step: s });
    }
  }
  return out;
}

/**
 * Every strike landing in [from, to) (absolute steps), from steps at or after `minStep`: what the
 * player plays in a span. A step's strikes land between half a step before it and two after.
 */
export function drumStrikesBetween(
  program: DrumProgram, params: DrumParams, from: number, to: number, context: DrumContext, minStep = -Infinity,
): DrumStrike[] {
  const out: DrumStrike[] = [];
  if (!(to > from)) return out;
  const first = Math.max(Math.ceil(minStep - 1e-9), Math.floor(from - LATEST - 1));
  const last = Math.floor(to - EARLIEST);
  for (let s = first; s <= last; s += 1) {
    stepStrikes(program, params, s, context, out, from, to);
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * The launch grid's boundaries, in steps: every `bars` bars from beat 0, a triplet boundary moved to
 * the first 16th at or after it; none (0) is every step. The first boundary at or after step `n`.
 */
export function nextLaunchStep(n: number, gridBars: number, bar: { n: number; d: number } = { n: 4, d: 1 }): number {
  const target = Math.ceil(n - 1e-9);
  if (!(gridBars > 0)) return target;
  const grid = gridBars * (bar.n / bar.d) * 4;
  let k = Math.floor(target / grid + 1e-9);
  while (Math.ceil(k * grid - 1e-9) < target) k += 1;
  return Math.ceil(k * grid - 1e-9);
}

/**
 * The beat playing at step `s`, one pass of it, as a piano roll clip: every strike as it plays on that
 * pass (Chance, Human and the effects as drawn then), at its key, where it falls in the clip's loop on
 * the transport's phase (looped from beat 0, as a sent clip plays). A strike's tune stays behind: a
 * clip note has none.
 */
export function drumsClip(program: DrumProgram, params: DrumParams, s: number, context: DrumContext): Clip {
  const { beat, anchor } = beatAtStep(program, params, s);
  const length = beat.length;
  const from = anchor + Math.floor((s - anchor) / length) * length;
  const strikes = drumStrikesBetween(program, params, from, from + length, context);
  const notes = strikes.map((strike, i) => {
    const at = mod(strike.at, length);
    return { id: `drums-${i + 1}`, pitch: strike.key, start: at / 4, length: Math.min(strike.length, length - at) / 4, velocity: strike.velocity };
  }).sort((a, b) => a.start - b.start);
  return { notes, loopStart: 0, loopLength: length / 4 };
}
