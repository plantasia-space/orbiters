/**
 * @file perf/compare.ts
 * @description Before and after, from two runner results: `npm run perf:compare -- <before.json> <after.json>`.
 * Prints the review columns for every scenario both runs have, with the change. Refuses two runs of
 * different modes: a `diag` run carries the Profiler's cost and is never compared with a `gate` one.
 */
import fs from 'node:fs';
import { droppedShare, type RunResult, type Summary } from './report';

const PICKS: { title: string; read: (s: Summary) => number | undefined }[] = [
  { title: 'frame p95 ms', read: (s) => s.series['frame.ms']?.p95 },
  { title: 'fps', read: (s) => s.series['frame.ms']?.perSecond },
  { title: 'dropped %', read: (s) => droppedShare(s) },
  { title: 'long tasks ms/s', read: (s) => s.series['longtask.ms']?.msPerSecond ?? 0 },
  { title: 'LoAF blocking ms/s', read: (s) => s.series['loaf.blockingMs']?.msPerSecond ?? 0 },
  { title: 'input→frame p95 ms', read: (s) => s.series['input.pointer.toFrameMs']?.p95 },
  { title: 'slow inputs /s', read: (s) => s.series['input.pointer.slowMs']?.perSecond ?? 0 },
  { title: 'PM notifies /s', read: (s) => s.rates['params.notify'] ?? 0 },
  { title: 'module setParam /s', read: (s) => s.rates['modules.setParam'] ?? 0 },
  { title: 'underruns (worst window)', read: (s) => s.readings['audio.underrunEvents']?.max },
  { title: 'audio load p95', read: (s) => s.series['audio.load.peak']?.p95 },
  { title: 'UI commits /s', read: (s) => s.rates['react.ui.root.commits'] },
  { title: 'UI render ms/s', read: (s) => s.series['react.ui.root.ms']?.msPerSecond },
];

const [beforePath, afterPath] = process.argv.slice(2);
if (!beforePath || !afterPath) {
  console.error('usage: npm run perf:compare -- <before.json> <after.json>');
  process.exit(1);
}
const before = JSON.parse(fs.readFileSync(beforePath, 'utf8')) as RunResult;
const after = JSON.parse(fs.readFileSync(afterPath, 'utf8')) as RunResult;
if (before.mode !== after.mode) {
  console.error(`[perf] ${before.mode} vs ${after.mode}: runs of different modes are not comparable`);
  process.exit(1);
}

const cell = (a: number | undefined, b: number | undefined) => {
  if (a == null || b == null) return '–';
  const change = a === 0 ? (b === 0 ? '' : ' (new)') : ` (${b >= a ? '+' : ''}${Math.round(((b - a) / a) * 100)}%)`;
  return `${a} → ${b}${change}`;
};

const out = [
  `# Perf ${before.commit} → ${after.commit} · ${after.mode}`,
  '',
  `| scenario | cpu | ${PICKS.map((p) => p.title).join(' | ')} |`,
  `| --- | --- | ${PICKS.map(() => '---').join(' | ')} |`,
];
for (const b of before.results) {
  const a = after.results.find((r) => r.scenario === b.scenario && r.cpu === b.cpu);
  if (!a?.summary || !b.summary) continue;
  out.push(`| ${b.scenario} | ${b.cpu}× | ${PICKS.map((p) => cell(p.read(b.summary!), p.read(a.summary!))).join(' | ')} |`);
}
console.log(out.join('\n'));
