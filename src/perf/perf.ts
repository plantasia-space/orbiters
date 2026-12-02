/**
 * @file src/perf/perf.ts
 * @description The one measurement registry: every domain (main thread, React, observers,
 * parameters, audio, 3D, memory) counts and samples into it, and one snapshot reads them all.
 *
 * Opt-in per page load: `?perf=gate` (or `?perf=1`) turns on the cheap probes, the ones a
 * production build can carry without changing what it measures; `?perf=diag` adds the ones that
 * explain a number but perturb it (React Profiler, observer wrapping). The two are never compared
 * with each other: a snapshot names its mode.
 *
 * Built in only where `__ORBITERS_PERF__` is true (the dev server and a perf build). Hot call sites
 * elsewhere in the app guard with `PERF_BUILD &&`, a build constant, so an ordinary production
 * build drops them and this module with them. Off by default even in a perf build: the flag is read
 * once from the url, and each hook returns before it touches anything.
 */

declare const __ORBITERS_PERF__: boolean | undefined;

/** The build carries the measurement code at all. */
export const PERF_BUILD: boolean = typeof __ORBITERS_PERF__ !== 'undefined' && __ORBITERS_PERF__ === true;

export type PerfMode = 'off' | 'gate' | 'diag';

function readMode(): PerfMode {
  if (!PERF_BUILD || typeof window === 'undefined') return 'off';
  const value = new URLSearchParams(window.location.search).get('perf');
  if (value === 'diag') return 'diag';
  if (value === '1' || value === 'true' || value === 'gate') return 'gate';
  return 'off';
}

/** Resolved once: a page load measures one way from start to end. */
export const PERF_MODE: PerfMode = readMode();
export const PERF_ON = PERF_MODE !== 'off';
/** The probes that perturb what they measure. */
export const PERF_DIAG = PERF_MODE === 'diag';

/** A running series: count, sum, min, max, and every value (the runner wants p95 and max). */
interface Series {
  values: number[];
}

const counters = new Map<string, number>();
const series = new Map<string, Series>();
const handles = new Map<string, unknown>();
let since = 0;

/** Adds `n` to a counter, e.g. `params.write`, `modules.setParam`. */
export function perfCount(name: string, n = 1): void {
  if (!PERF_ON) return;
  counters.set(name, (counters.get(name) ?? 0) + n);
}

/** Adds one value to a series, e.g. a frame's duration or a commit's time, in ms. */
export function perfSample(name: string, value: number): void {
  if (!PERF_ON) return;
  let s = series.get(name);
  if (!s) series.set(name, (s = { values: [] }));
  s.values.push(value);
}

/**
 * Hands the runner something it can drive: an engine's commands, the Studio session. Scenarios
 * reach the app only through these, never through the DOM's internals.
 */
export function perfExpose(key: string, handle: unknown): () => void {
  if (!PERF_ON) return () => {};
  handles.set(key, handle);
  return () => {
    if (handles.get(key) === handle) handles.delete(key);
  };
}

export function perfHandle<T>(key: string): T | undefined {
  return handles.get(key) as T | undefined;
}

export interface SeriesSummary {
  count: number;
  sum: number;
  p50: number;
  p95: number;
  max: number;
}

export function summarize(values: readonly number[]): SeriesSummary {
  if (!values.length) return { count: 0, sum: 0, p50: 0, p95: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const sum = sorted.reduce((total, v) => total + v, 0);
  return { count: sorted.length, sum: round(sum), p50: round(at(0.5)), p95: round(at(0.95)), max: round(sorted[sorted.length - 1]) };
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Probes that read a value when a snapshot is taken (audio load, 3D stats, heap) register here. */
const readers = new Map<string, () => Record<string, unknown>>();

export function perfReader(domain: string, read: () => Record<string, unknown>): void {
  if (!PERF_ON) return;
  readers.set(domain, read);
}

export interface PerfSnapshot {
  mode: PerfMode;
  /** Wall time the counters cover, ms. */
  elapsedMs: number;
  counters: Record<string, number>;
  series: Record<string, SeriesSummary>;
  readings: Record<string, Record<string, unknown>>;
}

export function perfSnapshot(): PerfSnapshot {
  const readings: Record<string, Record<string, unknown>> = {};
  for (const [domain, read] of readers) {
    try {
      readings[domain] = read();
    } catch (error) {
      readings[domain] = { error: String(error) };
    }
  }
  return {
    mode: PERF_MODE,
    elapsedMs: round(performance.now() - since),
    counters: Object.fromEntries(counters),
    series: Object.fromEntries([...series].map(([name, s]) => [name, summarize(s.values)])),
    readings,
  };
}

const resetHooks = new Set<() => void>();

/** Probes that keep their own window (a rolling average) clear it with the registry. */
export function perfOnReset(hook: () => void): void {
  if (PERF_ON) resetHooks.add(hook);
}

/** Starts a new window: what came before (boot, setup) is not what a scenario measures. */
export function perfReset(): void {
  counters.clear();
  series.clear();
  for (const hook of resetHooks) hook();
  since = performance.now();
}

/**
 * A label for whoever wrote a value: a string source by its prefix (`LfoBank:x` → `LfoBank`),
 * an object by its own `id` when it has one. Never by class name: a production build mangles those.
 */
export function sourceLabel(source: unknown): string {
  if (typeof source === 'string') return source.split(':')[0] || 'string';
  if (source && typeof source === 'object') {
    const id = (source as { id?: unknown }).id;
    return typeof id === 'string' ? id.split(':')[0] : 'object';
  }
  return 'none';
}
