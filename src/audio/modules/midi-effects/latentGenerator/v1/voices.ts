/**
 * A voices model's loops (Clock SPEC §10): one model, one point, every voice its style gives (drums,
 * chords, bass, melody …), decoded once. Each voice is decoded as its one-voice kind is (`decode.ts`):
 * drums through the onset field, chords one per beat with repeats held, lines the split draw (rest /
 * hold / note at the rhythm temperature, which note at the pitch temperature, never a hold after a rest).
 *
 * Lines that see the previous note: the model is a step function the worker runs once per 16th, each
 * line's drawn token fed back as the next run's `prev` and the graph's `state_out` as its `state`. The
 * loop here is the training repo's `line_decode`, pure: the worker hands it a function that runs one step.
 *
 * Pure, no model: the decoder worker runs it on the model's outputs, the tests on made-up ones.
 */
import {
  HOLD, MAJOR, MINOR, REST, decodeDrums, lineVelocities, melodyTemperature, random, tokenNotes, type DrumHit, type DrumsDecoding, type DrumsKnobs, type MelodyNote,
} from './decode';

export type VoiceKind = 'drums' | 'chords' | 'line';

/** One voice of a voices model, as the manifest lists it (in the model's order: its first is the default). */
export interface VoiceSpec {
  id: string;
  role?: string;
  kind: VoiceKind;
  steps: number;
  /** The voice's roles → the model's tensor names (`{onset, velocity, offset}` / `{probs}`). */
  outputs: Record<string, string>;
  classes?: Array<{ name: string; gmPitch: number }>;
  vocab?: { size: number; rest?: number; hold?: number; qualities?: Record<string, number[]> };
  /** Lines: the key token 2 names before the octave, degree and alteration (bass C1, melody C3). */
  baseMidi?: number;
}

/** A chord or a line's own decoding, as the manifest ships it under the voice's id. */
export interface LineDecoding {
  temperature?: number;
  pitch_temperature?: number;
  never_hold_after_rest?: boolean;
  merge_repeats?: boolean;
  velocity?: { accent_profile_16th?: number[] };
}

/** How a step-function model runs (the manifest's `decoding.step_function`). */
export interface StepFunction {
  runs_per_window?: number;
  step?: { input?: string };
  prev?: { input?: string; order?: string[]; start_tokens?: Record<string, number> };
  state?: { input?: string; output?: string };
}

/** The tensor names a step-function run reads and writes. */
export function stepNames(fn: StepFunction | undefined) {
  return {
    step: fn?.step?.input ?? 'step',
    prev: fn?.prev?.input ?? 'prev',
    state: fn?.state?.input ?? 'state',
    stateOut: fn?.state?.output ?? 'state_out',
  };
}

/** A chord: the beat's step, its length in steps, its token, and its velocity. */
export type ChordNote = readonly [step: number, length: number, token: number, velocity: number];

/**
 * What the model gave for one voice at a point, before the knobs that need no model run: the drums'
 * fields (Density, Temperature and Variation draw from them), the chords' and lines' drawn tokens
 * (Accent sets their velocities). The worker sends this; the page makes the loops from it.
 */
export type VoiceDraw =
  | { kind: 'drums'; onset: Float32Array; velocity: Float32Array; offset: Float32Array; steps: number; classes: number; bins: number }
  | { kind: 'chords'; tokens: number[]; stepsPerBeat: number }
  | { kind: 'line'; tokens: number[] };

/** What one voice decoded to, before keys. */
export type VoiceLoop =
  | { kind: 'drums'; hits: DrumHit[] }
  | { kind: 'chords'; chords: ChordNote[] }
  | { kind: 'line'; notes: MelodyNote[] };

/**
 * One draw from `p ^ (1 / t)` after scaling by the largest (so a low temperature never underflows),
 * as numpy's `rng.choice` reads it. `p` is read from `at`, `n` long.
 */
function scaledDraw(p: ArrayLike<number>, at: number, n: number, t: number, rnd: () => number): number {
  let top = 0;
  for (let i = 0; i < n; i += 1) top = Math.max(top, p[at + i]);
  if (!(top > 0)) return 0;
  const w = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    w[i] = Math.max(0, p[at + i] / top) ** (1 / t);
    sum += w[i];
  }
  let r = rnd() * sum;
  for (let i = 0; i < n; i += 1) {
    r -= w[i];
    if (r < 0) return i;
  }
  return n - 1;
}

/**
 * One step of a line or a chord (the training repo's `melodic.draw_step`): probabilities → a token.
 * `last` is the last token that isn't a hold (REST at the start), so a hold never follows a rest.
 * Temperature 0: the most likely (ties to the first). With a pitch temperature: rest / hold / note
 * at `temperature`, then which note at `pitch`.
 */
export function drawStep(probs: ArrayLike<number>, at: number, vocab: number, last: number, temperature: number, pitch: number | null, rnd: () => number): number {
  const p = Float64Array.from({ length: vocab }, (_, i) => Math.max(0, Number(probs[at + i]) || 0));
  if (last === REST) p[HOLD] = 0;
  if (temperature > 0 && pitch !== null) {
    let notes = 0;
    for (let i = 2; i < vocab; i += 1) notes += p[i];
    const event = scaledDraw([p[REST], p[HOLD], notes], 0, 3, temperature, rnd);
    if (event < 2) return event === 0 ? REST : HOLD;
    if (!(pitch > 0)) return 2 + argmax(p, 2, vocab - 2);
    return 2 + scaledDraw(p, 2, vocab - 2, pitch, rnd);
  }
  if (temperature > 0) return scaledDraw(p, 0, vocab, temperature, rnd);
  return argmax(p, 0, vocab);
}

function argmax(p: ArrayLike<number>, at: number, n: number): number {
  let best = 0;
  for (let i = 1; i < n; i += 1) if (p[at + i] > p[at + best]) best = i;
  return best;
}

/** A voice's temperatures at a Temperature setting (50 % = the tuned ones, 0 % the most likely). */
export function voiceTemperatures(decoding: LineDecoding, percent: number): { rhythm: number; pitch: number | null } {
  const rhythm = melodyTemperature(percent, Number(decoding.temperature) || 0.8);
  const tuned = Number(decoding.pitch_temperature);
  return { rhythm, pitch: Number.isFinite(tuned) && tuned > 0 ? melodyTemperature(percent, tuned) : null };
}

/** [steps × vocab] → a token per step, each step drawn alone (a one-shot line, or the chords). */
export function drawTokens(probs: ArrayLike<number>, steps: number, vocab: number, decoding: LineDecoding, percent: number, seed: number): number[] {
  const { rhythm, pitch } = voiceTemperatures(decoding, percent);
  const rnd = random(seed);
  const out: number[] = [];
  let last = REST;
  for (let s = 0; s < steps; s += 1) {
    const t = drawStep(probs, s * vocab, vocab, decoding.never_hold_after_rest === false ? -1 : last, rhythm, pitch, rnd);
    out.push(t);
    if (t !== HOLD) last = t;
  }
  return out;
}

/** Chords are drawn beat by beat, so one can come again on the next beat: that is the chord held. */
export function mergeRepeats(tokens: readonly number[]): number[] {
  const out = [...tokens];
  let prev: number | null = null;
  for (let i = 0; i < out.length; i += 1) {
    const t = out[i];
    if (t >= 2) {
      if (t === prev) out[i] = HOLD;
      prev = t;
    } else if (t === REST) prev = null;
  }
  return out;
}

/** One step of a step-function model: the lines' next-token probabilities, in `prev`'s order. */
export type RunStep = (step: number, prev: readonly number[]) => Promise<ArrayLike<number>[]>;

/**
 * Every line of a step-function model over the window, drawn step by step and fed back (the training
 * repo's `line_decode`): the drawn token (a hold too) is the next step's `prev`; the start token first.
 * Each line draws from its own seed, so one line's draws never move another's.
 */
export async function stepLines(
  run: RunStep, lines: ReadonlyArray<{ id: string; vocab: number; start: number; decoding: LineDecoding; seed: number }>,
  steps: number, percent: number,
): Promise<number[][]> {
  const draws = lines.map((line) => ({ ...voiceTemperatures(line.decoding, percent), rnd: random(line.seed), holdAfterRest: line.decoding.never_hold_after_rest === false }));
  const tokens = lines.map(() => [] as number[]);
  const last = lines.map(() => REST);
  let prev = lines.map((line) => line.start);
  for (let s = 0; s < steps; s += 1) {
    const probs = await run(s, prev);
    prev = lines.map((line, i) => {
      const { rhythm, pitch, rnd, holdAfterRest } = draws[i];
      const t = drawStep(probs[i], 0, line.vocab, holdAfterRest ? -1 : last[i], rhythm, pitch, rnd);
      tokens[i].push(t);
      if (t !== HOLD) last[i] = t;
      return t;
    });
  }
  return tokens;
}

/** A line's tokens as notes, with their accents. */
export function lineLoop(tokens: readonly number[], decoding: LineDecoding, accent: number, seed: number): MelodyNote[] {
  const notes = tokenNotes(tokens);
  const velocities = lineVelocities(notes, decoding.velocity?.accent_profile_16th ?? [], accent, seed);
  return notes.map(([s, len, token], i) => [s, len, token, velocities[i]] as const);
}

/** The chords' beat tokens as chords on the 16th grid: a chord lasts until the next that isn't held. */
export function chordLoop(tokens: readonly number[], stepsPerBeat: number, decoding: LineDecoding, accent: number, seed: number): ChordNote[] {
  const held = decoding.merge_repeats === false ? [...tokens] : mergeRepeats(tokens);
  const notes = tokenNotes(held);
  const velocities = lineVelocities(notes, [], accent, seed);
  return notes.map(([beat, beats, token], i) => [beat * stepsPerBeat, beats * stepsPerBeat, token, velocities[i]] as const);
}

/** The voices' own seeds: the spot's, then the voice (so each voice draws on its own). */
export const voiceSeed = (seed: number, voice: string): number => {
  let h = seed >>> 0;
  for (let i = 0; i < voice.length; i += 1) h = Math.imul(h ^ voice.charCodeAt(i), 0x01000193) >>> 0;
  return h >>> 0;
};

/** Every voice's loop from what the model gave, at these knobs: no model run (Accent, Density). */
export function voiceLoops(
  drawn: Readonly<Record<string, VoiceDraw>>, decoding: Readonly<Record<string, unknown>>,
  knobs: DrumsKnobs & { accent: number }, seed: number,
): Record<string, VoiceLoop> {
  const loops: Record<string, VoiceLoop> = {};
  for (const [id, draw] of Object.entries(drawn)) {
    const own = (decoding[id] ?? {}) as LineDecoding & DrumsDecoding;
    const voice = voiceSeed(seed, id);
    if (draw.kind === 'drums') loops[id] = { kind: 'drums', hits: decodeDrums(draw, own, knobs, voice) };
    else if (draw.kind === 'chords') loops[id] = { kind: 'chords', chords: chordLoop(draw.tokens, draw.stepsPerBeat, own, knobs.accent, voice) };
    else loops[id] = { kind: 'line', notes: lineLoop(draw.tokens, own, knobs.accent, voice) };
  }
  return loops;
}
/** The chord vocabulary's qualities, in its order, when the manifest leaves them out. */
export const QUALITIES: ReadonlyArray<readonly [string, readonly number[]]> = [
  ['maj', [0, 4, 7]], ['min', [0, 3, 7]], ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['sus4', [0, 5, 7]],
  ['7', [0, 4, 7, 10]], ['maj7', [0, 4, 7, 11]], ['min7', [0, 3, 7, 10]], ['hdim7', [0, 3, 6, 10]], ['dim7', [0, 3, 6, 9]],
];
/** The chords voice's register: its root in C3 … B3, the tones above it (a held pad, close voicing). */
export const CHORD_BASE = 48;

/**
 * A chord token's keys: the root's degree and alteration on the major or natural-minor template from
 * the key's root, placed in C3 … B3 (moved by octaves), the quality's intervals above it.
 * `token − 2 = (degree · 3 + alteration + 1) · qualities + quality`.
 */
export function chordKeys(token: number, root: number, minor: boolean, octave: number, qualities: ReadonlyArray<readonly [string, readonly number[]]> = QUALITIES): number[] {
  const n = qualities.length;
  const idx = token - 2;
  if (idx < 0 || !n) return [];
  const rootIndex = Math.floor(idx / n);
  const quality = qualities[idx % n]?.[1] ?? [0, 4, 7];
  const degree = Math.floor(rootIndex / 3);
  const alteration = (rootIndex % 3) - 1;
  const pc = ((root + (minor ? MINOR : MAJOR)[degree % 7] + alteration) % 12 + 12) % 12;
  const base = CHORD_BASE + pc + 12 * octave;
  return quality.map((i) => Math.max(0, Math.min(127, base + i)));
}

/** The qualities as the manifest names them (its object's order), or the vocabulary's own. */
export const qualitiesOf = (voice: Pick<VoiceSpec, 'vocab'> | undefined): ReadonlyArray<readonly [string, readonly number[]]> => {
  const named = voice?.vocab?.qualities;
  return named && Object.keys(named).length ? Object.entries(named) : QUALITIES;
};
