/**
 * @file perf/run.ts
 * @description The perf runner: opens the app in its own Chrome, puts it in each scenario's state,
 * and records what `window.__orbitersPerf` measured over several windows, at 1× and 4× CPU. The
 * results are a JSON file (every window kept) and a markdown table, under `perf/results/<machine>/`.
 *
 *   npm run perf:build            a production build that carries `?perf=` (dist-perf/)
 *   npm run perf:serve            serve it on http://localhost:5184
 *   npm run perf -- [options]
 *
 * Options:
 *   --url <base>        where the app is served (default http://localhost:5184)
 *   --mode gate|diag    gate = cheap probes, the comparable baseline; diag = React Profiler and
 *                       observer counts too (build with `perf:build:profiling`). Never compare across.
 *   --cpu 1,4           CPU throttling rates to run each scenario at
 *   --windows <n>       measured windows per scenario and rate (default 5), after one warm-up
 *   --seconds <n>       length of a window (default 4)
 *   --only <a,b>        run only scenarios whose name starts with one of these
 *   --label <name>      a word for the file name (default: the commit)
 *   --headful           show the browser
 *
 * One page load per scenario and rate, then warm-up + windows in it: the boot is not what is
 * measured. A result names the commit, the mode, Chrome's version, the viewport and the sample rate,
 * and a file is never overwritten.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Page, launchChrome } from './cdp';
import { SCENARIOS, type Scenario } from './scenarios';
import { summarizeScenario, markdownReport, type ScenarioResult, type RunResult, type Snapshot } from './report';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function arg(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith('--') ? value : fallback;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

function machine(): string {
  const cpu = os.cpus()[0]?.model ?? 'cpu';
  return `${os.platform()}-${os.arch()}-${cpu}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');
}

const PHONE = { width: 390, height: 844, deviceScaleFactor: 3, mobile: true };

async function runScenario(page: Page, base: string, mode: string, scenario: Scenario, cpu: number, windows: number, seconds: number): Promise<ScenarioResult> {
  const url = new URL(scenario.path, base);
  url.searchParams.set('perf', mode);
  await page.cpu(1);
  await page.navigate(url.toString());
  await page.evaluate(`(async () => { for (let i = 0; i < 400 && !window.__orbitersPerf; i++) await new Promise(r => setTimeout(r, 50)); if (!window.__orbitersPerf) throw new Error('no __orbitersPerf: is this a perf build?'); })()`);
  const step = (name: string, options: Record<string, unknown> = {}) =>
    page.evaluate(`window.__orbitersPerf.scenario(${JSON.stringify(name)}, ${JSON.stringify(options)})`);
  await step('ready');
  const setup = scenario.setup ? await scenario.setup(step) : null;
  await page.cpu(cpu);
  const snapshots: Snapshot[] = [];
  for (let i = 0; i <= windows; i += 1) {
    await page.evaluate('window.__orbitersPerf.reset()');
    await scenario.act({ page, step, seconds });
    const snapshot = await page.evaluate<Snapshot>('window.__orbitersPerf.snapshot()');
    // The first window warms the page up (JIT, caches, first paints of the new state).
    if (i > 0) snapshots.push(snapshot);
  }
  await page.cpu(1);
  return { scenario: scenario.name, cpu, setup, windows: snapshots, summary: summarizeScenario(snapshots) };
}

async function main() {
  const base = arg('url', 'http://localhost:5184');
  const mode = arg('mode', 'gate');
  if (mode !== 'gate' && mode !== 'diag') throw new Error('--mode is gate or diag');
  const rates = arg('cpu', '1,4').split(',').map(Number);
  const windows = Number(arg('windows', '5'));
  const seconds = Number(arg('seconds', '4'));
  const only = arg('only', '').split(',').filter(Boolean);
  const commit = git('rev-parse', '--short', 'HEAD');
  // What is measured: the app and the harness, not the results the harness writes.
  const dirty = git('status', '--porcelain', '--', 'src', 'perf', 'vite.config.ts', 'package.json', ':!perf/results').length > 0;
  const label = arg('label', `${commit}${dirty ? '-dirty' : ''}`);
  const dir = path.join(ROOT, 'perf', 'results', machine());
  const file = path.join(dir, `${label}.${mode}`);
  // Before spending twenty minutes: a result is never overwritten.
  if (fs.existsSync(`${file}.json`)) throw new Error(`[perf] ${path.relative(ROOT, file)}.json exists: results are never overwritten (pass another --label)`);

  const scenarios = SCENARIOS.filter((s) => !only.length || only.some((prefix) => s.name.startsWith(prefix)));
  const browser = await launchChrome({ headful: flag('headful') });
  const results: ScenarioResult[] = [];
  let audio: unknown = null;
  try {
    const page = await Page.open(browser);
    await page.viewport(PHONE);
    for (const scenario of scenarios) {
      for (const cpu of rates) {
        const started = Date.now();
        process.stdout.write(`[perf] ${scenario.name} @${cpu}x … `);
        try {
          const result = await runScenario(page, base, mode, scenario, cpu, windows, seconds);
          results.push(result);
          audio ??= result.windows[0]?.readings.audio ?? null;
          console.log(`${((Date.now() - started) / 1000).toFixed(0)}s`);
        } catch (error) {
          console.log('FAILED');
          console.error(`  ${String(error)}`);
          results.push({ scenario: scenario.name, cpu, setup: null, windows: [], summary: null, error: String(error) });
        }
      }
    }
    page.close();
  } finally {
    await browser.close();
  }

  const run: RunResult = {
    date: new Date().toISOString(),
    commit,
    dirty,
    mode,
    url: base,
    chrome: browser.version,
    machine: machine(),
    viewport: PHONE,
    windows,
    seconds,
    audio,
    results,
  };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${file}.json`, `${JSON.stringify(run, null, 2)}\n`);
  fs.writeFileSync(`${file}.md`, markdownReport(run));
  console.log(`[perf] wrote ${path.relative(ROOT, file)}.json and .md`);
  if (results.some((r) => r.error)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
