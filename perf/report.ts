/**
 * @file perf/report.ts
 * @description Turns a scenario's windows into one summary, and a run into the markdown table that
 * goes next to its JSON. Counters become rates (per second of window); series keep the median of
 * the windows' p50 and p95, and the worst max. Every window stays in the JSON for anyone who wants
 * the spread.
 */

import type { PerfSnapshot } from '../src/perf/perf';

export type Snapshot = PerfSnapshot;

export interface Summary {
  /** Per second of window, median of the windows. */
  rates: Record<string, number>;
  /** Median of the windows' p50 / p95, worst max, and the series' own rate per second. */
  series: Record<string, { p50: number; p95: number; max: number; perSecond: number; msPerSecond: number }>;
  /** Numeric readings (`audio.underrunEvents`, `scene.calls`, `memory.usedMB` …): median and worst window. */
  readings: Record<string, { median: number; max: number }>;
}

export interface ScenarioResult {
  scenario: string;
  cpu: number;
  setup: unknown;
  windows: Snapshot[];
  summary: Summary | null;
  error?: string;
}

export interface RunResult {
  date: string;
  commit: string;
  dirty: boolean;
  mode: string;
  url: string;
  chrome: string;
  machine: string;
  viewport: Record<string, unknown>;
  windows: number;
  seconds: number;
  audio: unknown;
  results: ScenarioResult[];
}

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

export function summarizeScenario(windows: readonly Snapshot[]): Summary {
  const seconds = (w: Snapshot) => Math.max(w.elapsedMs, 1) / 1000;
  const counterNames = new Set(windows.flatMap((w) => Object.keys(w.counters)));
  const seriesNames = new Set(windows.flatMap((w) => Object.keys(w.series)));
  const rates = Object.fromEntries([...counterNames].sort().map((name) => [name, round(median(windows.map((w) => (w.counters[name] ?? 0) / seconds(w))))]));
  const series = Object.fromEntries([...seriesNames].sort().map((name) => {
    const of = (w: Snapshot) => w.series[name];
    return [name, {
      p50: round(median(windows.map((w) => of(w)?.p50 ?? 0)), 3),
      p95: round(median(windows.map((w) => of(w)?.p95 ?? 0)), 3),
      max: round(Math.max(...windows.map((w) => of(w)?.max ?? 0)), 3),
      perSecond: round(median(windows.map((w) => (of(w)?.count ?? 0) / seconds(w)))),
      msPerSecond: round(median(windows.map((w) => (of(w)?.sum ?? 0) / seconds(w)))),
    }];
  }));
  const numeric = (w: Snapshot) => Object.fromEntries(Object.entries(w.readings).flatMap(([domain, values]) =>
    Object.entries(values).filter(([, v]) => typeof v === 'number').map(([key, v]) => [`${domain}.${key}`, v as number])));
  const perWindow = windows.map(numeric);
  const readingNames = new Set(perWindow.flatMap((r) => Object.keys(r)));
  const readings = Object.fromEntries([...readingNames].sort().map((name) => {
    const values = perWindow.map((r) => r[name]).filter((v): v is number => typeof v === 'number');
    return [name, { median: round(median(values), 3), max: round(Math.max(...values), 3) }];
  }));
  return { rates, series, readings };
}

/** The share of frames over budget, in percent. */
export function droppedShare(s: Summary): number {
  const frames = s.series['frame.ms']?.perSecond ?? 0;
  return frames ? round((100 * (s.rates['frame.dropped'] ?? 0)) / frames, 1) : 0;
}

/** The columns a review reads first; everything else is in the JSON. */
const COLUMNS: { title: string; read: (s: Summary) => number | string }[] = [
  { title: 'frame p95 ms', read: (s) => s.series['frame.ms']?.p95 ?? '–' },
  { title: 'frame max ms', read: (s) => s.series['frame.ms']?.max ?? '–' },
  { title: 'fps', read: (s) => s.series['frame.ms']?.perSecond ?? '–' },
  // A share, not a rate: a faster page draws more frames, and more of them can be late.
  { title: 'dropped %', read: (s) => droppedShare(s) },
  { title: 'long tasks ms/s', read: (s) => s.series['longtask.ms']?.msPerSecond ?? 0 },
  { title: 'LoAF blocking ms/s', read: (s) => s.series['loaf.blockingMs']?.msPerSecond ?? 0 },
  { title: 'input→frame p95 ms', read: (s) => s.series['input.pointer.toFrameMs']?.p95 ?? '–' },
  { title: 'slow inputs /s', read: (s) => s.series['input.pointer.slowMs']?.perSecond ?? 0 },
  { title: 'PM writes /s', read: (s) => s.rates['params.write'] ?? 0 },
  { title: 'PM notifies /s', read: (s) => s.rates['params.notify'] ?? 0 },
  { title: 'module setParam /s', read: (s) => s.rates['modules.setParam'] ?? 0 },
  { title: 'swap p95 ms', read: (s) => s.series['modules.setChain.ms']?.p95 ?? '–' },
  { title: 'underruns (worst window)', read: (s) => s.readings['audio.underrunEvents']?.max ?? '–' },
  { title: 'audio load p95', read: (s) => s.series['audio.load.peak']?.p95 ?? '–' },
  { title: 'heap MB', read: (s) => s.readings['memory.usedMB']?.median ?? '–' },
];

/** Diagnostic columns, only filled in a `diag` run. */
const DIAG_COLUMNS: { title: string; read: (s: Summary) => number | string }[] = [
  { title: 'UI commits /s', read: (s) => s.rates['react.ui.root.commits'] ?? 0 },
  { title: 'UI render ms/s', read: (s) => s.series['react.ui.root.ms']?.msPerSecond ?? 0 },
  { title: 'dock commits /s', read: (s) => s.rates['react.studio.dock.commits'] ?? 0 },
  { title: 'panel commits /s', read: (s) => s.rates['react.module.panel.commits'] ?? 0 },
  { title: 'RO callbacks /s', read: (s) => s.rates['observer.resize.callbacks'] ?? 0 },
  { title: 'RO ms/s', read: (s) => s.series['observer.resize.ms']?.msPerSecond ?? 0 },
  { title: 'MO callbacks /s', read: (s) => s.rates['observer.mutation.callbacks'] ?? 0 },
];

export function markdownReport(run: RunResult): string {
  const columns = run.mode === 'diag' ? [...COLUMNS, ...DIAG_COLUMNS] : COLUMNS;
  const out = [
    `# Perf — ${run.commit}${run.dirty ? ' (uncommitted changes)' : ''} · ${run.mode}`,
    '',
    `${run.date} · ${run.machine} · ${run.chrome} · ${run.viewport.width}×${run.viewport.height} @${run.viewport.deviceScaleFactor}x · ` +
      `${run.windows} windows × ${run.seconds}s after a warm-up · ${run.url}`,
    '',
    `Audio: ${JSON.stringify(run.audio)}`,
    '',
    `| scenario | cpu | ${columns.map((c) => c.title).join(' | ')} |`,
    `| --- | --- | ${columns.map(() => '---').join(' | ')} |`,
  ];
  for (const result of run.results) {
    const cells = result.summary ? columns.map((c) => c.read(result.summary!)) : columns.map(() => (result.error ? 'failed' : '–'));
    out.push(`| ${result.scenario} | ${result.cpu}× | ${cells.join(' | ')} |`);
  }
  const failed = run.results.filter((r) => r.error);
  if (failed.length) {
    out.push('', '## Failed', '', ...failed.map((r) => `- ${r.scenario} @${r.cpu}×: ${r.error}`));
  }
  return `${out.join('\n')}\n`;
}
