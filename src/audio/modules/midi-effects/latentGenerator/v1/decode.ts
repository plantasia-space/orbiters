/**
 * How a model's outputs become the loop the Latent Generator plays (SPEC §3.2 – §3.4), the training
 * repo's own decoding ported: a drum hit where its onset probability beats a threshold, velocity and
 * timing from 8 bins; a melody's tokens drawn with no hold after a rest, its velocity from an accent
 * profile. Pure, no model: the decoder worker runs it on the model's outputs, the tests on made-up ones.
 *
 * Every draw is seeded by the model, the quantized position and Variation, so the same spot plays the
 * same loop on every device and after a reload.
 *
 * Temperature (0 … 100 %, 50 % the tuned value) shapes both kinds:
 * - drums: up to 50 % the hits are the model's own (onset over the Density threshold), with the most
 *   likely velocity and the timing drawn in towards the grid as it goes to 0 %; above 50 % hits are
 *   drawn against the fixed per-cell field the model ships (the same field everywhere, so a loop
 *   morphs along the axes rather than re-rolling), and the velocity and timing bins are sampled;
 * - melody: the sampling temperature, 0 … 1.6 (50 % = 0.8, the tuned value; 0 % the most likely token).
 */

/** −100 … 100 % at 1/256 of the range: what the decoder and the seed both read. */
export const Z_STEPS = 128;
/** ±100 % is ±2.5 σ of the model's prior. */
export const Z_SIGMA = 2.5;

/** An axis value (−100 … 100 %) on the 1/256 grid, as an integer −128 … 128. */
export const quantizeAxis = (percent: unknown): number => {
  const unit = Math.max(-1, Math.min(1, (Number(percent) || 0) / 100));
  return Math.round(unit * Z_STEPS);
};

/** The model's input z for the quantized axes (as many as it has dimensions). */
export const latentZ = (q: readonly number[], dims: number): Float32Array =>
  Float32Array.from({ length: dims }, (_, i) => ((q[i] ?? 0) / Z_STEPS) * Z_SIGMA);

/** FNV-1a over text: the seed of a spot. */
export function seedOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A small seeded generator, uniform in [0, 1) (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A draw from `p ^ (1 / t)` (t 0: the most likely; ties to the first). `p` is read from `at`, `n` long. */
function draw(p: ArrayLike<number>, at: number, n: number, t: number, rnd: () => number, skip = -1): number {
  if (!(t > 0)) {
    let best = -1;
    let top = -Infinity;
    for (let i = 0; i < n; i += 1) if (i !== skip && p[at + i] > top) { top = p[at + i]; best = i; }
    return Math.max(0, best);
  }
  let sum = 0;
  const w = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    w[i] = i === skip ? 0 : Math.max(0, p[at + i]) ** (1 / t);
    sum += w[i];
  }
  if (!(sum > 0)) return draw(p, at, n, 0, rnd, skip);
  let r = rnd() * sum;
  for (let i = 0; i < n; i += 1) {
    r -= w[i];
    if (r < 0) return i;
  }
  return n - 1;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const GOLDEN = 0.6180339887;

/** The drums' own decoding, as a manifest entry ships it (`decoding`). */
export interface DrumsDecoding {
  onset?: { threshold?: number; variation?: string; sample?: { field?: number[][] } };
  velocity?: { bins?: number };
  offset?: { bins?: number };
}

/**
 * The field a model without one is drawn against: fixed (the same seed everywhere), so its loops morph
 * along the axes as a shipped field's do.
 */
function fallbackField(steps: number, classes: number): number[][] {
  const rnd = random(13);
  return Array.from({ length: steps }, () => Array.from({ length: classes }, () => rnd()));
}

export interface DrumsInput {
  /** [steps × classes] onset probabilities. */
  onset: ArrayLike<number>;
  /** [steps × classes × bins] bin probabilities. */
  velocity: ArrayLike<number>;
  offset: ArrayLike<number>;
  steps: number;
  classes: number;
  bins: number;
}

export interface DrumsKnobs {
  /** 0 … 100 %. */
  temperature: number;
  /** −100 … 100 %: the hit threshold, 0.5 at 0 %, 0.1 at +100 %, 0.9 at −100 %. */
  density: number;
  /** 1 … 16: another take of the same spot. */
  variation: number;
}

/** A hit: step, lane, velocity 1 … 127, timing −0.5 … 0.5 of a step. */
export type DrumHit = readonly [step: number, lane: number, velocity: number, offset: number];

export const densityThreshold = (density: number): number => {
  const d = Math.max(-1, Math.min(1, (Number(density) || 0) / 100));
  return 0.5 - 0.4 * d;
};

export function decodeDrums(input: DrumsInput, decoding: DrumsDecoding, knobs: DrumsKnobs, seed: number): DrumHit[] {
  const { steps, classes, bins } = input;
  const looseness = clamp01((Number(knobs.temperature) || 0) / 100);
  // Above 50 %: hits drawn against the field, and the bins sampled; at 100 % entirely.
  const amount = clamp01((looseness - 0.5) / 0.5);
  // Up to 50 %: the timing drawn in towards the grid (0 % plays it straight).
  const swing = clamp01(looseness / 0.5);
  const threshold = densityThreshold(knobs.density);
  const field = amount > 0 ? decoding.onset?.sample?.field ?? fallbackField(steps, classes) : null;
  const shift = (Math.max(1, Math.round(Number(knobs.variation) || 1)) - 1) * GOLDEN;
  const rnd = random(seed);
  const hits: DrumHit[] = [];
  for (let s = 0; s < steps; s += 1) {
    for (let c = 0; c < classes; c += 1) {
      const cell = s * classes + c;
      // Each cell's draws are taken whether it plays or not, so one hit never moves another's.
      const rv = rnd();
      const ro = rnd();
      let cut = threshold;
      if (field) {
        const f = (((field[s]?.[c] ?? 0.5) + shift) % 1 + 1) % 1;
        cut = (1 - amount) * threshold + amount * clamp01(f + threshold - 0.5);
      }
      if (!(input.onset[cell] > cut) && !(amount === 0 && input.onset[cell] >= cut)) continue;
      const t = amount;
      const vb = draw(input.velocity, cell * bins, bins, t, () => rv);
      const ob = draw(input.offset, cell * bins, bins, t, () => ro);
      const velocity = Math.max(1, Math.min(127, Math.round(((vb + 0.5) / bins) * 127)));
      const offset = ((ob + 0.5) / bins - 0.5) * (amount > 0 ? 1 : swing);
      hits.push([s, c, velocity, Math.round(offset * 1000) / 1000]);
    }
  }
  return hits;
}

/** The melody's own decoding, as a manifest entry ships it. */
export interface MelodyDecoding {
  temperature?: number;
  never_hold_after_rest?: boolean;
  velocity?: { accent_profile_16th?: number[] };
}

export const REST = 0;
export const HOLD = 1;

/** The melody's sampling temperature at a Temperature setting: 50 % is the model's own (0.8). */
export const melodyTemperature = (percent: number, tuned = 0.8): number => (clamp01((Number(percent) || 0) / 100) * 2) * tuned;

/** [steps × vocab] probabilities → a token per step, never a hold after a rest (or at step 0). */
export function decodeTokens(probs: ArrayLike<number>, steps: number, vocab: number, temperature: number, seed: number, holdAfterRest = false): number[] {
  const rnd = random(seed);
  const out: number[] = [];
  let prev = REST;
  for (let s = 0; s < steps; s += 1) {
    const t = draw(probs, s * vocab, vocab, temperature, rnd, !holdAfterRest && prev === REST ? HOLD : -1);
    out.push(t);
    if (t !== HOLD) prev = t;
  }
  return out;
}

/** A melody note: its step, length in steps, its token (octave, degree, alteration) and velocity. */
export type MelodyNote = readonly [step: number, length: number, token: number, velocity: number];

/** Tokens → notes: an onset lasts until the next token that isn't a hold. */
export function tokenNotes(tokens: readonly number[]): Array<[number, number, number]> {
  const notes: Array<[number, number, number]> = [];
  for (let s = 0; s < tokens.length; s += 1) {
    if (tokens[s] < 2) continue;
    let end = s + 1;
    while (end < tokens.length && tokens[end] === HOLD) end += 1;
    notes.push([s, end - s, tokens[s]]);
  }
  return notes;
}

/** A standard normal draw (Box–Muller). */
const normal = (rnd: () => number) => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());

/**
 * The accent stage (the training repo's `line_velocities`): the metric accent profile, a little more
 * for longer notes and a seeded ±4 drift. `accent` 0 … 100 %: 0 plays every note at 92.
 */
export function lineVelocities(notes: ReadonlyArray<readonly [number, number, ...unknown[]]>, profile: readonly number[], accent: number, seed: number): number[] {
  const amount = clamp01((Number(accent) || 0) / 100);
  const lo = Math.min(...profile);
  const hi = Math.max(...profile);
  const span = Math.max(hi - lo, 1e-6);
  const rnd = random(seed ^ 0x9e3779b9);
  return notes.map(([s, n]) => {
    const p = profile.length ? (profile[s % profile.length] - lo) / span - 0.5 : 0;
    const length = Math.min(n, 8) / 8 - 0.25;
    const v = 92 + amount * (34 * p + 10 * length + 4 * normal(rnd));
    return Math.max(30, Math.min(127, Math.round(v)));
  });
}

export interface MelodyKnobs {
  temperature: number;
  accent: number;
}

export function decodeMelody(probs: ArrayLike<number>, steps: number, vocab: number, decoding: MelodyDecoding, knobs: MelodyKnobs, seed: number): MelodyNote[] {
  const t = melodyTemperature(knobs.temperature, Number(decoding.temperature) || 0.8);
  const tokens = decodeTokens(probs, steps, vocab, t, seed, decoding.never_hold_after_rest === false);
  const notes = tokenNotes(tokens);
  const velocities = lineVelocities(notes, decoding.velocity?.accent_profile_16th ?? [], knobs.accent, seed);
  return notes.map(([s, len, token], i) => [s, len, token, velocities[i]] as const);
}

/** The degree templates tokens are written on: major and natural minor. */
export const MAJOR: readonly number[] = [0, 2, 4, 5, 7, 9, 11];
export const MINOR: readonly number[] = [0, 2, 3, 5, 7, 8, 10];

/** Is a scale (its 12-bit mask, bit 0 the root) minor: a minor third and no major one. */
export const isMinorMask = (mask: number): boolean => ((mask >> 3) & 1) === 1 && ((mask >> 4) & 1) === 0;

/**
 * A token's key: octave (from `base`, C3, + root; a bass line's C1), degree and alteration on the major or natural-minor
 * template, then onto the scale (the nearest scale note below) when there is one.
 */
export function tokenKey(token: number, root: number, minor: boolean, octave: number, inScale?: (key: number) => number, base = 48): number {
  const idx = token - 2;
  const oct = Math.floor(idx / 21);
  const rem = idx - oct * 21;
  const degree = Math.floor(rem / 3);
  const alteration = (rem % 3) - 1;
  const key = base + root + 12 * (oct + octave) + (minor ? MINOR : MAJOR)[degree] + alteration;
  const fitted = inScale ? inScale(key) : key;
  return Math.max(0, Math.min(127, fitted));
}
