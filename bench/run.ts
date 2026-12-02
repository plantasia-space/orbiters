#!/usr/bin/env node
/**
 * @file bench/run.ts
 * @description Runs the audio benchmark and writes its result into this folder.
 *
 *              Usage: `npm run bench:audio`
 *
 *              The measured cases need a real Web Audio implementation — the live
 *              effects do their work inside AudioWorklets, which no Node shim
 *              provides, and compiled ones will too. So this bundles
 *              `bench/browser/entry.js`, serves it over loopback, opens it in
 *              headless Chrome, and waits for the page to POST its numbers back.
 *              Nothing is installed for this: esbuild is already a dev dependency
 *              and Chrome is already on the machine.
 *
 *              Both result files — the JSON record and its readable twin — are
 *              keyed by MACHINE and never overwritten, because the numbers only
 *              mean something next to the hardware that produced them. A run on a
 *              different laptop adds files; it does not replace any. A run in which
 *              a case fails writes nothing, so a degraded record can never take the
 *              place of the baseline it was going to be compared against.
 *
 * Flags:
 *   --label <name>   name the result files (default: derived from the machine)
 *   --keep-bundle    leave the built bundle in place for debugging
 *   --headful        show the browser (useful when a case misbehaves)
 *   --js-flags <f>   V8 flags for Chrome, for a diagnosis (e.g. --no-liftoff)
 *   --shrink         pass every compiled head through the build's size step (`scripts/shrinkWasm.ts`),
 *                    as a committed artifact is: what a head would cost if the app shrank it too
 *   --phone          do not open Chrome here: serve the page over HTTPS on this network and print the
 *                    address to open on a phone; the phone's own numbers are written as
 *                    `<label>` (give one with `--label`, e.g. `--label iphone-12`)
 *   --only <regex>   run only the cases whose id matches (the floor always runs); written as
 *                    `<machine>-only`, so a partial run never replaces the machine's record
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

// Bundled into dist-perf-runner/ (beside bench/, under the repo root) before it runs.
const REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BENCH_DIR = path.join(REPO_DIR, 'bench');
const RESULTS_DIR = path.join(BENCH_DIR, 'results');
const ENTRY = path.join(BENCH_DIR, 'browser', 'entry.ts');
const BUNDLE = path.join(os.tmpdir(), `orbiters-audio-bench-${process.pid}.js`);
const COMPOSER = path.join(os.tmpdir(), `orbiters-audio-bench-composer-${process.pid}.mjs`);
const FAUST_ENGINE_DIR = path.join(REPO_DIR, 'src', 'audio', 'modules', 'engines', 'faust');

/**
 * The composed stages the compiled-voice cases play (`implementations/faustVoice.ts`), by their
 * modules' dsp names: each module alone, and the three in axis order.
 */
const COMPOSED_STAGES = [['bitcrusher'], ['compressor'], ['filters'], ['bitcrusher', 'compressor', 'filters']];

/**
 * The note heads the note-chain cases play (`browser/noteHeads.json`, the one list both sides read):
 * the notes instrument alone, and a MIDI module ahead of it, at each lane count. Composed as the
 * Studio composes them (`noteHead.ts` → `compileVoiceArtifact`), so their compile time is the one the
 * browser pays.
 */
const NOTE_HEADS = JSON.parse(fs.readFileSync(path.join(BENCH_DIR, 'browser', 'noteHeads.json'), 'utf8'));
const NOTE_HEAD_LANES = NOTE_HEADS.lanes;
/**
 * Each distinct chain once: the modules ahead, and the instrument (`noteTest` unless a row names one).
 * A module that adds lanes (`lanesOut`, by module: an echo's Repeats + 1) is named `<module>x<k>`, and
 * the instrument's polyphony is the lanes divided by them, so the lanes reaching it are the row's.
 */
const chainOf = (row: Loose) => [...row.modules.map((m: Loose) => ((row.lanesOut?.[m] ?? 1) > 1 ? `${m}x${row.lanesOut[m]}` : m)), row.instrument ?? 'noteTest'];
const ONLY = typeof arg('only') === 'string' ? new RegExp(arg('only')) : null;
// With --only, compile only the chains a matching row plays (a note case's id is `faust-voice.notes<lanes>.<row id>`).
const NOTE_HEAD_CHAINS = [...new Set(NOTE_HEADS.rows.filter((row: Loose) => !ONLY || NOTE_HEAD_LANES.some((n: number) => ONLY.test(`faust-voice.notes${n}.${row.id}`)))
  .map((row: Loose) => JSON.stringify(chainOf(row))))]
  .map((chain) => JSON.parse(chain as string));
/**
 * The LFO bank's cases (`browser/lfoBank.json`, read by both sides): probes, a stereo gain moved by 0,
 * 1 or 9 of the bank's LFOs read as an instrument reads one (`syn.bank`) or as an effect does (the
 * no-jump `syn.glide` + `syn.glideAt`), so a row against `probe0` is the cost of those LFOs alone; and
 * the effects that read the bank at a fast LFO. With --only, compiled only for a matching row.
 */
const LFO_BANK = JSON.parse(fs.readFileSync(path.join(BENCH_DIR, 'browser', 'lfoBank.json'), 'utf8'));
const lfoBankWanted = (id: string) => !ONLY || ONLY.test(`lfoBank.${id}`);
/** A probe's program: each LFO read once (LFO 1 X … 3 Z), summed into the gain. */
const lfoProbeSource = ({ form, reads }: Loose) => {
  const read = (k: Loose) => (form === 'bank' ? `syn.bank(${k})` : `(syn.glide(${k}) : \\(p, c, inc).(syn.glideAt(${k}, p, c, inc)))`);
  const sum = reads ? Array.from({ length: reads }, (_, k) => read(k)).join(' + ') : '0';
  return `syn = library("ps_synth.lib");\ng = 0.5 + 0.05 * (${sum});\nprocess(l, r) = l * g, r * g;\n`;
};
/** An instrument token: its name, and a program constant written after it (`wavetableU2`: U = 2). */
const instrumentOf = (token: Loose) => {
  const [, name, u] = /^(.*?)(?:U(\d+))?$/.exec(token)!;
  return { name, constants: u ? { U: Number(u) } : null };
};
const moduleOf = (token: Loose) => {
  const [, name, k] = /^(.*?)(?:x(\d+))?$/.exec(token)!;
  return { name, lanesPerLane: k ? Number(k) : 1 };
};
/** Instruments only the benchmark plays (`browser/<name>.dsp`): a reference voice before the real one exists. */
const BENCH_SOURCES = Object.fromEntries(['benchSynth', ...(process.env.BENCH_EXTRA ?? '').split(',').filter(Boolean)].map((name) => [`${name}.dsp`, fs.readFileSync(path.join(BENCH_DIR, 'browser', `${name}.dsp`), 'utf8')]));

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

/** How long the whole page gets before we call the run failed. */
const PHONE = Boolean(process.argv.includes('--phone'));
const SHRINK = process.argv.includes('--shrink');
// How long the run waits for the next case before giving up: a phone is slow, and a person has to open
// the page first. The clock restarts with every case, so a long run is never cut off while it advances.
const PAGE_TIMEOUT_MS = (PHONE ? 15 : 20) * 60 * 1000;

function arg(name: string, fallback: Loose = null) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : true;
}

function findChrome() {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const found = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error(
      'No Chrome or Chromium found. Set CHROME_PATH to the browser binary and run again.',
    );
  }
  return found;
}

/** The dev server's local certificate, for a phone run. */
function devCertificate() {
  const dir = path.join(REPO_DIR, '.certs');
  const key = path.join(dir, 'local.plantasia.space-key.pem');
  const cert = path.join(dir, 'local.plantasia.space.pem');
  if (!fs.existsSync(key) || !fs.existsSync(cert)) {
    throw new Error('--phone needs the dev certificate in .certs/ (see README, "Local HTTPS").');
  }
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

/** This computer's addresses on the network, where a phone on the same wifi can reach it. */
function networkAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((entry) => entry && entry.family === 'IPv4' && !entry.internal)
    .map((entry) => entry!.address);
}

function chromeVersion(binary: Loose) {
  try {
    return execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim();
  } catch (_) {
    return 'unknown';
  }
}

/** A stable, readable file name for this machine. */
function machineSlug() {
  const cpu = (os.cpus()[0]?.model || 'unknown-cpu')
    .toLowerCase()
    .replace(/\(r\)|\(tm\)|cpu|processor/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${os.platform()}-${os.arch()}-${cpu}`;
}

/**
 * Compile the composed stages here, in Node, through the app's own play-runtime compile
 * (`compileVoiceArtifact`), handed libfaust loaded here: libfaust will not load inside the
 * headless page. The page fetches the artifacts from `/faust-voices.json`.
 */
async function compileVoices() {
  const esbuild = path.join(REPO_DIR, 'node_modules', '.bin', 'esbuild');
  execFileSync(esbuild, [
    '--bundle', '--format=esm', '--platform=node', `--outfile=${COMPOSER}`, '--log-level=warning', '--loader=ts',
  ], {
    cwd: REPO_DIR,
    input: `export { compileVoiceArtifact } from ${JSON.stringify(path.join(FAUST_ENGINE_DIR, 'faustCompiler.ts'))};\n`
      + `export { DSP_SOURCES } from ${JSON.stringify(path.join(FAUST_ENGINE_DIR, 'generated', 'dsp-sources.js'))};\n`,
  });
  const { compileVoiceArtifact, DSP_SOURCES } = await import(pathToFileURL(COMPOSER).href);
  fs.rmSync(COMPOSER, { force: true });

  const faustwasm = await import('@grame/faustwasm/dist/esm/index.js');
  const libFaust = new faustwasm.LibFaust(await faustwasm.instantiateFaustModuleFromFile(
    path.join(REPO_DIR, 'node_modules', '@grame', 'faustwasm', 'libfaust-wasm', 'libfaust-wasm.js'),
  ));
  const loaded = { libFaust, compiler: new faustwasm.FaustCompiler(libFaust), faustwasm };

  const artifacts: Loose[] = [];
  for (const stage of COMPOSED_STAGES) {
    artifacts.push(await compileVoiceArtifact({
      voiceName: `bench_${stage.join('_')}`,
      slots: stage.map((dsp) => ({ dspFileName: `${dsp}.dsp` })),
      sources: DSP_SOURCES,
    }, loaded));
  }
  for (const probe of LFO_BANK.probes.filter((row: Loose) => lfoBankWanted(row.id))) {
    const file = `benchLfo_${probe.id}.dsp`;
    artifacts.push(await compileVoiceArtifact({
      voiceName: `bench_lfo_${probe.id}`,
      slots: [{ dspFileName: file }],
      sources: { ...DSP_SOURCES, [file]: lfoProbeSource(probe) },
    }, loaded));
  }
  for (const module of LFO_BANK.modules.filter((row: Loose) => lfoBankWanted(row.id))) {
    artifacts.push(await compileVoiceArtifact({
      voiceName: `bench_lfo_${module.id}`,
      slots: [{ dspFileName: `${module.id}.dsp` }],
      sources: DSP_SOURCES,
    }, loaded));
  }
  for (const lanes of NOTE_HEAD_LANES) {
    for (const chain of NOTE_HEAD_CHAINS) {
      const modules = chain.slice(0, -1).map(moduleOf);
      const added = modules.reduce((product: Loose, m: Loose) => product * m.lanesPerLane, 1);
      artifacts.push(await compileVoiceArtifact({
        voiceName: `bench_notes${lanes}_${chain.join('_')}`,
        slots: [
          ...modules.map((m: Loose) => ({ dspFileName: `${m.name}.dsp`, notes: { kind: 'generator', lanesPerLane: m.lanesPerLane } })),
          // Unison copies count against the voice budget, as the app plays them (schema `slotNotes`).
          (({ name, constants }: Loose) => ({ dspFileName: `${name}.dsp`, notes: { kind: 'instrument', polyphony: Math.min(lanes / added, Math.floor(16 / (constants?.U ?? 1))), ...(constants ? { constants } : {}) } }))(instrumentOf(chain[chain.length - 1])),
        ],
        sources: { ...DSP_SOURCES, ...BENCH_SOURCES },
      }, loaded));
    }
  }
  if (SHRINK) {
    // Bundled inside the repository, where its `binaryen` import resolves.
    const shrink = path.join(REPO_DIR, 'node_modules', '.cache', 'audio-bench', 'shrinkWasm.mjs');
    execFileSync(esbuild, [path.join(REPO_DIR, 'scripts', 'shrinkWasm.ts'), '--bundle', '--format=esm', '--platform=node', '--external:binaryen', `--outfile=${shrink}`, '--log-level=warning'], { cwd: REPO_DIR });
    const { shrinkWasm } = await import(pathToFileURL(shrink).href);
    for (const artifact of artifacts) artifact.wasmBase64 = Buffer.from(shrinkWasm(Buffer.from(artifact.wasmBase64, 'base64'))).toString('base64');
  }
  return JSON.stringify(artifacts);
}

function build() {
  const esbuild = path.join(REPO_DIR, 'node_modules', '.bin', 'esbuild');
  const flags = ['--bundle', '--format=iife', `--outfile=${BUNDLE}`, '--log-level=warning', `--define:BENCH_ONLY=${JSON.stringify(ONLY ? ONLY.source : '')}`];
  const useLocal = fs.existsSync(esbuild);
  execFileSync(
    useLocal ? esbuild : 'npx',
    useLocal ? [ENTRY, ...flags] : ['esbuild', ENTRY, ...flags],
    { cwd: REPO_DIR, stdio: 'inherit' },
  );
}

const PAGE = `<!doctype html>
<meta charset="utf-8">
<title>orbiters audio benchmark</title>
<body><p>running…</p><script src="bundle.js"></script></body>`;

// What a page may post: a whole run's results are a few hundred kB, and a run has a few hundred cases.
const MAX_BODY = 16 * 1024 * 1024;
const MAX_CASES = 10000;

function serve(voices: Loose, onCase = () => {}): Promise<Loose> {
  let deliver: Loose;
  const result = new Promise((resolve) => { deliver = resolve; });
  // The page runs one case per load and posts each here; the final load posts the rest.
  const cases: Loose[] = [];
  // Everything is served under a path only this run knows: on a phone run the server listens on the
  // whole network, and nothing else on it may post a case or end the run.
  const key = randomBytes(16).toString('hex');
  // Decode as one stream: the payload is full of em dashes, and a multi-byte sequence split across
  // two chunks would otherwise become U+FFFD and land in the committed results.
  const readBody = (req: Loose) => new Promise((resolve, reject) => {
    req.setEncoding('utf8');
    let body = '';
    req.on('data', (chunk: Loose) => {
      body += chunk;
      if (body.length > MAX_BODY) { req.destroy(); reject(new Error('the page posted too much')); }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
  const handler = (req: Loose, res: Loose) => {
    if (!req.url.startsWith(`/${key}/`)) {
      res.writeHead(404);
      res.end();
      return;
    }
    req.url = req.url.slice(key.length + 1).replace(/\?.*$/, '');
    if (req.method === 'POST' && req.url === '/case') {
      readBody(req).then((body) => {
        try {
          const { index, result } = JSON.parse(body as string);
          if (!Number.isInteger(index) || index < 0 || index >= MAX_CASES || typeof result?.id !== 'string') throw new Error('not a case');
          cases[index] = result;
          onCase();
          process.stdout.write(`  ${result.id}\n`);
          res.writeHead(204);
        } catch (error) {
          // Recorded as a failed case, so the run writes nothing rather than a record with a hole.
          cases.push({ id: 'unreadable case', error: `the page posted an unreadable case: ${(error as Error).message}` });
          res.writeHead(400);
        }
        res.end();
      }, () => {});
      return;
    }
    if (req.method === 'POST' && req.url === '/result') {
      readBody(req).then((body) => {
        res.writeHead(204);
        res.end();
        deliver(body);
      }, () => {});
      return;
    }
    if (req.url === '/faust-voices.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(voices);
      return;
    }
    // The Wavetable Synth's committed tables, for its rows.
    if (req.url === '/wavetables.f32') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(fs.readFileSync(path.join(REPO_DIR, 'src', 'audio', 'wavetables', 'wavetables.f32')));
      return;
    }
    if (req.url === '/bundle.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end(fs.readFileSync(BUNDLE));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  };
  // A phone reaches the page over the network, and a worklet needs a secure page: the dev server's
  // own certificate. Chrome here reaches it on loopback, which is secure already.
  const server = PHONE ? https.createServer(devCertificate(), handler) : http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, PHONE ? '0.0.0.0' : '127.0.0.1', () => resolve({ server, port: (server.address() as import('node:net').AddressInfo).port, key, result, cases }));
  });
}

/** Rounds for reading, without pretending to precision the samples do not have. */
const round = (value: Loose, places = 4) => Number(value.toFixed(places));

/** A working point as it reads: the values it was set to, by name. */
const describeWorkingPoint = (point: Loose) => {
  const skip = new Set(['axis', 'subject', 'effect', 'costClass']);
  const values = point.values ?? Object.fromEntries(Object.entries(point).filter(([key]) => !skip.has(key)));
  return Object.entries(values).map(([key, value]) => `${key} ${value}`).join(', ');
};

/**
 * The human-readable record for one machine. Named like its JSON for the same
 * reason: a run on other hardware must add a record, never replace one.
 */
function toMarkdown(report: Loose) {
  const { machine, browser, conditions, cases, implementations, skipped } = report;
  const out: Loose[] = [];
  const byId = new Map(cases.map((entry: Loose) => [entry.id, entry]));
  const floor: Loose = byId.get('floor');
  const floorCost = floor?.cpuPerAudioSecond?.median ?? 0;

  out.push('# Audio benchmark');
  out.push('');
  out.push(`Regenerate with \`npm run bench:audio\`. Written by the run — do not hand-edit.`);
  out.push('');
  out.push(machine.device
    ? `- **Device** — ${machine.device}, ${machine.cores} cores${machine.memoryGb ? `, ${machine.memoryGb} GB` : ''}`
    : `- **Machine** — ${machine.cpu}, ${machine.cores} cores, ${machine.memoryGb} GB, ${machine.platform} ${machine.release} (${machine.arch})`);
  out.push(`- **Browser** — ${browser.version ?? browser.userAgent}`);
  out.push(`- **Sample rate** — ${conditions.sampleRate} Hz, render quantum ${conditions.renderQuantum} frames`);
  out.push(`- **Track** — ${conditions.trackSeconds} s synthetic stereo, ${conditions.bufferingMode}`);
  out.push(`- **Per case** — ${conditions.renderSecondsPerPass} s of audio × ${conditions.passesPerCase} passes, after one discarded warm-up`);
  out.push(`- **Automation** — ${conditions.automationHz} parameter writes per second per effect, scheduled on the audio thread`);
  out.push(`- **Worst case the graph permits** — ${conditions.worstCaseSimultaneousEffects} simultaneous effects per voice (${conditions.dimensionStages.length} dimension stages × ${conditions.axesPerStage.length} axes × ${conditions.maxModulesPerAxis} module)`);
  out.push(`- **Run at** — ${report.ranAt}`);
  out.push('');
  out.push('`cost` is CPU seconds spent per second of audio produced. **1.00 means one full core, which is the underrun edge.** Lower is better.');
  out.push('');

  out.push('## Implementations');
  out.push('');
  out.push('| implementation | status | what it is |');
  out.push('| --- | --- | --- |');
  for (const implementation of implementations) {
    const status = implementation.unavailable ? `not measured — ${implementation.unavailable}` : 'measured';
    out.push(`| **${implementation.label}** | ${status} | ${implementation.note} |`);
  }
  out.push('');

  // --- the comparison, the reason this file has a shape at all ---------------
  // Keyed by subject AND variant. Two implementations of the same subject are
  // rivals; two variants of one implementation (granular at 12 and at 80 grains)
  // are not, and comparing those would produce a ratio that means nothing.
  const subjects = new Map<Loose, Loose>();
  for (const entry of cases) {
    if (entry.subject === 'floor') continue;
    const key = entry.variant ? `${entry.subject} · ${entry.variant}` : entry.subject;
    if (!subjects.has(key)) subjects.set(key, []);
    subjects.get(key).push(entry);
  }
  const contested = [...subjects].filter(([, entries]) => (
    new Set(entries.map((entry: Loose) => entry.implementation)).size > 1
  ));

  out.push('## By subject');
  out.push('');
  if (contested.length) {
    out.push('Where more than one implementation provides the same subject, they are compared');
    out.push('directly — same track, same chain, same automation, same run.');
  } else {
    out.push('Only one implementation is measured so far, so there is nothing to compare yet.');
    out.push('A second one appears in this table automatically once it provides the same subjects.');
  }
  out.push('');
  out.push('| subject | implementation | method | cost (median) | min | max | net of floor |');
  out.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const [key, entries] of subjects) {
    for (const entry of entries) {
      if (entry.error) {
        out.push(`| \`${key}\` | ${entry.implementation} | ${entry.kind} | **failed** | — | — | — |`);
        continue;
      }
      const cost = entry.cpuPerAudioSecond;
      // Only graph cases sit on top of the playback floor; a kernel has no graph
      // under it, so subtracting the floor from one would be meaningless. And the
      // floor is PER VOICE: a three-orbiter case pays it three times, so charging
      // it once would credit two voices' playback to the effects and overstate
      // their cost — in the one column a before/after comparison reads.
      const net = entry.kind === 'graph'
        ? round(cost.median - floorCost * (entry.detail?.voices ?? 1))
        : '—';
      out.push(`| \`${key}\` | ${entry.implementation} | ${entry.kind} | ${round(cost.median)} | ${round(cost.min)} | ${round(cost.max)} | ${net} |`);
    }
  }
  out.push('');
  if (floor && !floor.error) {
    out.push(`Floor (playback with no effects): **${round(floor.cpuPerAudioSecond.median)}**.`);
    out.push('');
  }

  for (const [key, entries] of contested) {
    const measured = entries.filter((entry: Loose) => !entry.error);
    if (measured.length < 2) continue;
    const kinds = new Set(measured.map((entry: Loose) => entry.kind));
    out.push(`**\`${key}\`** — `);
    if (kinds.size > 1) {
      // Refusing to divide these is the point: a kernel call and a rendered graph
      // are not the same measurement, and a ratio between them would be a lie
      // dressed as a number.
      out.push('measured by different methods (kernel vs graph), so no ratio is given — '
        + 'compare the absolute costs and read the method column.');
    } else {
      const sorted = [...measured].sort((a, b) => a.cpuPerAudioSecond.median - b.cpuPerAudioSecond.median);
      const best = sorted[0];
      const worst = sorted[sorted.length - 1];
      const ratio = worst.cpuPerAudioSecond.median / best.cpuPerAudioSecond.median;
      out.push(`${best.implementation} is ${round(ratio, 2)}× cheaper than ${worst.implementation}.`);
    }
    out.push('');
  }

  // --- every case, in full --------------------------------------------------
  out.push('## Every case');
  out.push('');
  out.push('| case | method | cost (median) | min | max | what it measures |');
  out.push('| --- | --- | --- | --- | --- | --- |');
  for (const entry of cases) {
    if (entry.error) {
      out.push(`| \`${entry.id}\` | ${entry.kind} | **failed** | — | — | ${entry.what} |`);
      continue;
    }
    const cost = entry.cpuPerAudioSecond;
    out.push(`| \`${entry.id}\` | ${entry.kind} | ${round(cost.median)} | ${round(cost.min)} | ${round(cost.max)} | ${entry.what} |`);
  }
  out.push('');

  if (skipped?.length) {
    out.push('## Not measured');
    out.push('');
    for (const entry of skipped) out.push(`- **${entry.label}** — ${entry.reason}`);
    out.push('');
  }

  out.push('Every number here is a FLOOR: offline rendering runs the real processors but leaves out');
  out.push("the OS audio callback and the main-thread work feeding the graph. See `bench/README.md`");
  out.push('for what that does and does not let you conclude.');
  out.push('');

  out.push('## Module graph per case');
  out.push('');
  for (const entry of cases) {
    if (entry.error || !entry.detail) continue;
    out.push(`### \`${entry.id}\``);
    out.push('');
    if (entry.kind === 'graph') {
      out.push(`Voices ${entry.detail.voices} · effects per voice ${entry.detail.effectsPerVoice} · automated parameters ${entry.detail.automatedParams} · output RMS ${round(entry.outputRms, 5)}`);
      out.push('');
      if (entry.detail.workingPoints?.length) {
        out.push('| axis | effect | cost class | working point |');
        out.push('| --- | --- | --- | --- |');
        for (const point of entry.detail.workingPoints) {
          out.push(`| ${point.axis} | ${point.effect} | ${point.costClass} | ${describeWorkingPoint(point)} |`);
        }
        out.push('');
      }
      out.push('```');
      out.push(entry.detail.graph.join('\n  → '));
      out.push('```');
    } else {
      out.push(`Kernel call · ${entry.detail.blocks} quanta of ${entry.detail.renderQuantum} frames · grain pool ${entry.detail.grainPool}`);
      out.push('');
      out.push('```');
      out.push(JSON.stringify(entry.detail.params, null, 2));
      out.push('```');
    }
    out.push('');
  }
  return out.join('\n');
}

async function main() {
  const chrome = PHONE ? null : findChrome();
  if (PHONE && typeof arg('label') !== 'string') throw new Error('--phone needs --label, the name of the phone (e.g. --label iphone-12).');
  // A phone's label names the phone: a run of some cases only is kept beside its whole record.
  let label = typeof arg('label') === 'string' ? `${arg('label')}${PHONE && ONLY ? '-only' : ''}` : `${machineSlug()}${ONLY ? '-only' : ''}`;
  // Shrunk heads are another program than the app compiles: their own record, never the baseline's.
  if (SHRINK) label = `${label}-shrunk`;

  process.stdout.write('compiling the composed FAUST stages…\n');
  const voices = await compileVoices();
  process.stdout.write('building the benchmark bundle…\n');
  build();

  // A phone run keeps every case it has received on disk as they come, so a run that stops half way
  // (a phone that went to sleep, a closed tab) still leaves what it measured.
  const partialPath = path.join(RESULTS_DIR, `${label}.partial.json`);
  let restartClock = () => {};
  const { server, port, key, result, cases } = await serve(voices, () => {
    restartClock();
    if (!PHONE) return;
    fs.mkdirSync(RESULTS_DIR, { recursive: true });
    fs.writeFileSync(partialPath, `${JSON.stringify(Array.from(cases).filter(Boolean), null, 1)}\n`);
  });
  const profile = PHONE ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'orbiters-bench-chrome-'));
  const chromeArgs = [
    arg('headful') ? '--new-window' : '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
    // Keep a background render from being throttled mid-measurement.
    '--disable-background-timer-throttling',
    // V8 flags for a diagnosis (`--js-flags --no-liftoff`: optimised wasm from the first block).
    ...(typeof arg('js-flags') === 'string' ? [`--js-flags=${arg('js-flags')}`] : []),
    '--disable-renderer-backgrounding',
    `--user-data-dir=${profile}`,
    `http://127.0.0.1:${port}/${key}/`,
  ];

  let browser: Loose = null;
  let browserStderr = '';
  if (PHONE) {
    process.stdout.write('\nopen this on the phone (same wifi, screen on, keep the page in front):\n');
    for (const address of networkAddresses()) process.stdout.write(`  https://${address}:${port}/${key}/\n`);
    process.stdout.write('\nthe browser will warn about the certificate: continue anyway. waiting for the phone…\n');
  } else {
    process.stdout.write(`running cases in ${chromeVersion(chrome)}…\n`);
    browser = spawn(chrome!, chromeArgs, { stdio: ['ignore', 'ignore', 'pipe'] });
    browser.stderr.on('data', (chunk: Loose) => { browserStderr += chunk; });
  }

  // Held so it can be cleared: an uncleared 10-minute timer keeps the event loop
  // alive long after the results are written, and unref'd so it could never hold
  // the process open even if clearing were missed.
  let pageTimer: Loose = null;
  const timeout = new Promise((resolve) => {
    restartClock = () => {
      clearTimeout(pageTimer);
      pageTimer = setTimeout(() => resolve({}), PAGE_TIMEOUT_MS);
      pageTimer.unref?.();
    };
    restartClock();
  });
  // A browser that dies on launch — a bad profile directory, a missing library, a
  // CHROME_PATH that is not a browser — would otherwise leave us waiting the full
  // page timeout for a page that was never going to load.
  const died = new Promise((resolve) => {
    if (!browser) return;
    browser.on('error', (error: Loose) => resolve({ reason: `chrome could not be started: ${error.message}` }));
    browser.on('exit', (code: string, signal: Loose) => {
      // A kill from our own success path resolves nothing; the race is over by then.
      if (signal === 'SIGTERM') return;
      resolve({ reason: `chrome exited early (code ${code}, signal ${signal})` });
    });
  });

  const outcome = await Promise.race([result.then((body: Loose) => ({ body })), timeout, died]);

  clearTimeout(pageTimer);
  browser?.kill();
  // The child keeps a handle on the loop until it is reaped.
  browser?.unref?.();
  // Chrome leaves a keep-alive connection behind, and `close()` alone only stops
  // NEW connections — the open one keeps the event loop alive and the command
  // never returns. Drop them so this is safe to script.
  server.closeAllConnections?.();
  server.close();
  if (arg('keep-bundle')) {
    // The name carries this process's pid, which is gone the moment it exits.
    process.stdout.write(`kept the bundle at ${BUNDLE}\n`);
  } else {
    fs.rmSync(BUNDLE, { force: true });
  }
  // The browser writes to its profile as it shuts down, so a removal here can race
  // it. The profile is a temp directory either way — never fail the run over it.
  try {
    if (profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (_) { /* the OS will reap it */ }

  if (outcome.reason) {
    process.stderr.write(`${outcome.reason}\n${browserStderr}\n`);
    process.exitCode = 1;
    return;
  }
  if (!outcome.body) {
    const received = Array.from(cases).filter(Boolean);
    if (PHONE && received.length) {
      process.stderr.write(`\nthe phone stopped reporting after ${received.length} cases. What it measured is kept in ${path.relative(REPO_DIR, partialPath)}:\n`);
      for (const entry of received as Loose[]) {
        const cost = entry.cpuPerAudioSecond?.median;
        process.stderr.write(`  ${String(entry.id).padEnd(52)} ${cost === undefined ? entry.error : round(cost).toFixed(4)}\n`);
      }
      process.exitCode = 1;
      return;
    }
    process.stderr.write(`the benchmark page never reported back.\n${browserStderr}\n`);
    process.exitCode = 1;
    return;
  }

  // A case that never reported leaves a hole: a failure, not a gap in the record.
  const reported = Array.from(cases, (entry, index) => entry ?? { id: `case ${index}`, error: 'never reported' });
  const payload = { ...JSON.parse(outcome.body), cases: reported };
  if (!payload.ok) {
    process.stderr.write(`the benchmark failed in the page:\n${payload.error}\n`);
    process.exitCode = 1;
    return;
  }

  const report: Loose = {
    ranAt: new Date().toISOString(),
    // A phone reports itself: this computer only served the page.
    machine: PHONE
      ? { device: label, cores: payload.conditions.hardwareConcurrency, memoryGb: payload.conditions.deviceMemory ?? null }
      : {
        cpu: os.cpus()[0]?.model ?? 'unknown',
        cores: os.cpus().length,
        memoryGb: Math.round(os.totalmem() / 1024 ** 3),
        platform: os.platform(),
        release: os.release(),
        arch: os.arch(),
      },
    browser: PHONE ? { userAgent: payload.conditions.userAgent } : { version: chromeVersion(chrome) },
    conditions: { ...payload.conditions, shrunkHeads: SHRINK },
    implementations: payload.implementations,
    skipped: payload.skipped,
    cases: payload.cases,
  };

  // A failed case makes a degraded record. Writing it would overwrite this
  // machine's baseline — the very number a later run is meant to be compared
  // against — so report and stop instead, leaving what is on disk intact.
  const failed = report.cases.filter((entry: Loose) => entry.error);
  if (PHONE && failed.length) {
    // A case a browser cannot build is a fact about that phone: keep the rest, name what failed. Under
    // its own name, so a run with holes never replaces a phone's complete record.
    label = `${label}-incomplete`;
    report.cases = report.cases.filter((entry: Loose) => !entry.error);
    report.failed = failed.map((entry: Loose) => ({ id: entry.id, error: String(entry.error).split('\n')[0].slice(0, 200) }));
    process.stdout.write(`\n${failed.length} case(s) could not run on this phone, left out: ${failed.map((entry: Loose) => entry.id).join(', ')}\n`);
  } else if (failed.length) {
    process.stderr.write(`\n${failed.length} case(s) failed — nothing written, `);
    process.stderr.write('the existing baseline is untouched:\n');
    for (const entry of failed) process.stderr.write(`  ${entry.id}: ${entry.error}\n`);
    process.exitCode = 1;
    return;
  }

  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const jsonPath = path.join(RESULTS_DIR, `${label}.json`);
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  const markdownPath = path.join(RESULTS_DIR, `${label}.md`);
  fs.writeFileSync(markdownPath, `${toMarkdown(report)}\n`);

  for (const entry of report.cases) {
    process.stdout.write(`  ${entry.id.padEnd(24)} ${round(entry.cpuPerAudioSecond.median).toFixed(4)} CPU-s per audio-s\n`);
  }
  for (const entry of report.skipped ?? []) {
    process.stdout.write(`  ${entry.implementation.padEnd(24)} skipped — ${entry.reason}\n`);
  }
  process.stdout.write(`\nwrote ${path.relative(REPO_DIR, jsonPath)} and ${path.relative(REPO_DIR, markdownPath)}\n`);
  // Set the code and return rather than calling process.exit: on a pipe — `| tee`,
  // or any CI capture — stdout is asynchronous, and exiting here would truncate
  // the summary that was just written. The server and browser are already torn
  // down, so there is nothing left holding the loop open.
  process.exitCode = 0;
}

main().catch((error) => {
  process.stderr.write(`${error?.stack || error}\n`);
  process.exit(1);
});
