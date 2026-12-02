// A Step Sequencer's 16 patterns as stored on its rack slot (RackSlot.pattern): what a pattern holds,
// its limits, its normalizer, and the edits made to the set. Pure and dependency-free.
//
// The slot's own values (`params`) are always the pattern that plays, as it sounds now. A pattern
// stored here is a copy: Store writes the playing values into one, a switch writes one into the
// values. So an edit not stored shows as a difference between the two, and picking the playing
// pattern again brings its stored state back.
//
// Absent, the slot has one pattern: pattern 1, stored as it plays, and fifteen empty ones.

import type { ParamValues } from './types';

/** The Step Sequencer's module id on a rack slot. */
export const STEP_SEQUENCER_ID = 'ps.stepSequencer';

export const PATTERN_COUNT = 16;
export const PATTERN_NAME_MAX = 12;
/** Steps stored in a pattern. */
export const STEP_COUNT = 32;

/** The six values of a step, as stored: `on01` … `chance32`. */
export const STEP_FIELDS = Object.freeze(['on', 'note', 'oct', 'len', 'vel', 'chance'] as const);
export type StepField = (typeof STEP_FIELDS)[number];

/** Each step value's range and step. */
export const STEP_FIELD_RANGE: Readonly<Record<StepField, { min: number; max: number; step: number }>> = Object.freeze({
  on: { min: 0, max: 1, step: 1 },
  note: { min: 0, max: 24, step: 1 },
  oct: { min: -3, max: 3, step: 1 },
  len: { min: 0.25, max: 16, step: 0.25 },
  vel: { min: 1, max: 127, step: 1 },
  chance: { min: 0, max: 100, step: 1 },
});

/** What a pattern holds besides its steps: the loop, and the four lanes' own lengths (0: the loop's). */
export const PATTERN_SHAPE: Readonly<Record<string, { min: number; max: number; default: number }>> = Object.freeze({
  start: { min: 1, max: STEP_COUNT, default: 1 },
  length: { min: 1, max: STEP_COUNT, default: 16 },
  octLength: { min: 0, max: STEP_COUNT, default: 0 },
  lenLength: { min: 0, max: STEP_COUNT, default: 0 },
  velLength: { min: 0, max: STEP_COUNT, default: 0 },
  chanceLength: { min: 0, max: STEP_COUNT, default: 0 },
});

/** Step i (0 … 31)'s key for a field: ('on', 0) → 'on01'. */
export const patternKey = (field: StepField, i: number): string => `${field}${String(i + 1).padStart(2, '0')}`;

/** A step's defaults: on at steps 1, 5, 9, 13, the root, octave 0, half a step, 100, 100 %. */
export function defaultStep(field: StepField, i: number): number {
  switch (field) {
    case 'on': return i % 4 === 0 && i < 16 ? 1 : 0;
    case 'len': return 0.5;
    case 'vel': return 100;
    case 'chance': return 100;
    default: return 0;
  }
}

interface PatternKey { key: string; min: number; max: number; step: number; default: number }

/** Every value a pattern holds, in order: the 192 step values, then its shape. 198 of them. */
export const PATTERN_KEYS: readonly PatternKey[] = Object.freeze([
  ...Array.from({ length: STEP_COUNT }, (_, i) => STEP_FIELDS.map((field) => ({ key: patternKey(field, i), ...STEP_FIELD_RANGE[field], default: defaultStep(field, i) }))).flat(),
  ...Object.entries(PATTERN_SHAPE).map(([key, range]) => ({ key, ...range, step: 1 })),
]);

/** A pattern's values, complete. */
export type PatternValues = Record<string, number>;

/** One stored pattern: its name, and the values that differ from a new module's (sparse). */
export interface StepPattern {
  /** Up to 12 characters. Absent: it reads "Pattern 7". */
  name?: string;
  values: PatternValues;
}

/** A Step Sequencer's patterns; `patterns[0]` is pattern 1. Null, or past the end: empty. */
export interface StepPatterns {
  v: 1;
  patterns: (StepPattern | null)[];
}

/** Where the module keeps which pattern plays, and the switch that waits for the launch grid. */
export const PATTERN_PARAM = 'pattern';
export const PATTERN_NEXT_PARAM = 'patternNext';
export const PATTERN_AT_PARAM = 'patternAt';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function fit(entry: PatternKey, value: unknown): number {
  const n = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return entry.default;
  return clamp(Math.round(n / entry.step) * entry.step, entry.min, entry.max);
}

/** The values of the pattern in `params` (the one that plays), complete: defaults where it holds none. */
export function patternValues(params: ParamValues | undefined): PatternValues {
  const out: PatternValues = {};
  for (const entry of PATTERN_KEYS) out[entry.key] = fit(entry, params?.[entry.key]);
  return out;
}

/** An empty pattern as it plays: every step off, the rest as a new module's. */
export const EMPTY_VALUES: Readonly<PatternValues> = Object.freeze(Object.fromEntries(
  PATTERN_KEYS.map((entry) => [entry.key, entry.key.startsWith('on') ? 0 : entry.default]),
));

/** Only what differs from a new module's values. */
function sparse(values: PatternValues): PatternValues {
  const out: PatternValues = {};
  for (const entry of PATTERN_KEYS) if (values[entry.key] !== entry.default) out[entry.key] = values[entry.key];
  return out;
}

/** A stored pattern's values, complete; an empty one's are silence. */
export function storedValues(pattern: StepPattern | null | undefined): PatternValues {
  if (!pattern) return { ...EMPTY_VALUES };
  return patternValues(pattern.values);
}

const cleanName = (name: unknown): string | undefined => {
  if (typeof name !== 'string') return undefined;
  const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, PATTERN_NAME_MAX).trim();
  return trimmed || undefined;
};

/** Patterns as stored: at most 16, values in range and sparse, names trimmed to 12 (a longer stored one is cut on load). Idempotent. */
export function normalizeStepPatterns(input: unknown): StepPatterns {
  const raw = input as { patterns?: unknown } | null;
  const list = Array.isArray(raw?.patterns) ? raw!.patterns.slice(0, PATTERN_COUNT) : [];
  const patterns = list.map((entry): StepPattern | null => {
    const p = entry as { name?: unknown; values?: unknown } | null;
    if (!p || typeof p !== 'object' || !p.values || typeof p.values !== 'object') return null;
    const name = cleanName(p.name);
    return { ...(name ? { name } : {}), values: sparse(patternValues(p.values as ParamValues)) };
  });
  // Empty ones at the end say nothing.
  while (patterns.length && patterns[patterns.length - 1] === null) patterns.pop();
  return { v: 1, patterns };
}

/** Is this slot content a Step Sequencer's patterns (and not a Drum Sequencer's beats)? */
export const isStepPatterns = (content: unknown): content is StepPatterns =>
  !!content && typeof content === 'object' && Array.isArray((content as { patterns?: unknown }).patterns);

const index = (n: unknown): number => clamp(Math.round(Number(n)) || 1, 1, PATTERN_COUNT);

/** The pattern that plays (1 … 16). */
export const playingPattern = (params: ParamValues | undefined): number => index(params?.[PATTERN_PARAM]);

/** The pattern waiting for the launch grid (1 … 16) and the beat it starts on, or null. */
export function queuedPattern(params: ParamValues | undefined): { pattern: number; at: number } | null {
  const next = Math.round(Number(params?.[PATTERN_NEXT_PARAM]) || 0);
  if (!(next >= 1 && next <= PATTERN_COUNT)) return null;
  return { pattern: next, at: Math.max(0, Number(params?.[PATTERN_AT_PARAM]) || 0) };
}

/**
 * The set with every pattern in its place: a slot that holds none yet has pattern 1, stored as it
 * plays. Every edit below starts from this, so the first one keeps what was there.
 */
export function patternsOf(content: StepPatterns | null | undefined, params: ParamValues | undefined): StepPatterns {
  if (content) return content;
  const patterns: (StepPattern | null)[] = Array.from({ length: playingPattern(params) }, () => null);
  patterns[playingPattern(params) - 1] = { values: sparse(patternValues(params)) };
  return { v: 1, patterns };
}

/** Pattern n (1 … 16) of the set, or null: empty. */
export const patternAt = (set: StepPatterns, n: number): StepPattern | null => set.patterns[n - 1] ?? null;

/** Its name as shown: its own, or "Pattern 7". */
export const patternName = (set: StepPatterns | null | undefined, n: number): string => set?.patterns[n - 1]?.name ?? `Pattern ${n}`;

function withPattern(set: StepPatterns, n: number, pattern: StepPattern | null): StepPatterns {
  const patterns = set.patterns.slice();
  while (patterns.length < n) patterns.push(null);
  patterns[n - 1] = pattern;
  while (patterns.length && patterns[patterns.length - 1] === null) patterns.pop();
  return { v: 1, patterns };
}

const sameValues = (a: PatternValues, b: PatternValues) => PATTERN_KEYS.every(({ key }) => a[key] === b[key]);

/** The playing pattern was edited since it was stored (or picked). A slot with no set yet never is. */
export function patternEdited(content: StepPatterns | null | undefined, params: ParamValues | undefined): boolean {
  if (!content) return false;
  return !sameValues(patternValues(params), storedValues(patternAt(content, playingPattern(params))));
}

/** One edit: the set afterwards, and the values to write into the slot (none: the sound stays). */
export interface PatternEdit {
  patterns: StepPatterns;
  params: ParamValues;
}

/** Store: what plays is kept in pattern `into` (the playing one's own slot when left out), its name kept. */
export function storePattern(content: StepPatterns | null | undefined, params: ParamValues | undefined, into?: number): PatternEdit {
  const set = patternsOf(content, params);
  const n = index(into ?? playingPattern(params));
  const name = patternAt(set, n)?.name;
  return { patterns: withPattern(set, n, { ...(name ? { name } : {}), values: sparse(patternValues(params)) }), params: {} };
}

/**
 * Pattern n plays from now: its stored values into the slot's, nothing waiting. Picking the playing
 * pattern brings its stored state back.
 */
export function switchPattern(content: StepPatterns | null | undefined, params: ParamValues | undefined, n: number): PatternEdit {
  const set = patternsOf(content, params);
  return { patterns: set, params: { ...storedValues(patternAt(set, index(n))), [PATTERN_PARAM]: index(n), [PATTERN_NEXT_PARAM]: 0 } };
}

/** A pattern's name (empty: none). */
export function renamePattern(content: StepPatterns | null | undefined, params: ParamValues | undefined, n: number, name: string): PatternEdit {
  const set = patternsOf(content, params);
  const next = cleanName(name);
  const was = patternAt(set, index(n));
  // An empty pattern takes a name too: it then holds silence under it.
  const values = was?.values ?? sparse({ ...EMPTY_VALUES });
  return { patterns: withPattern(set, index(n), { ...(next ? { name: next } : {}), values }), params: {} };
}

/** Pattern n replaced (Paste) or emptied (Clear: null). On the playing one, what plays follows. */
export function replacePattern(content: StepPatterns | null | undefined, params: ParamValues | undefined, n: number, pattern: StepPattern | null): PatternEdit {
  const set = patternsOf(content, params);
  const kept = pattern ? { ...(pattern.name ? { name: pattern.name } : {}), values: sparse(patternValues(pattern.values)) } : null;
  return {
    patterns: withPattern(set, index(n), kept),
    params: index(n) === playingPattern(params) ? storedValues(kept) : {},
  };
}

/**
 * A Step Sequencer's values at rest: nothing waiting. A beat of one session's transport stored with
 * an Orbiter would point into another's. (A switch still waiting when it is saved is not made.)
 */
export function restingStepParams<T extends Record<string, unknown>>(params: T): T {
  if (!(PATTERN_NEXT_PARAM in params) && !(PATTERN_AT_PARAM in params)) return params;
  const out: Record<string, unknown> = { ...params };
  delete out[PATTERN_NEXT_PARAM];
  delete out[PATTERN_AT_PARAM];
  return out as T;
}
