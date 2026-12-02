/**
 * What every module costs, as the module weight table (`src/audio/modules/moduleLoad.ts`) reads it:
 * core-seconds per second of audio, and as a weight relative to Filters (= 1).
 *
 * - Effects: the committed wasm rendered offline at four working points, the worst kept.
 * - Note instruments: the head the app composes for them (`headShape` → `compileVoiceArtifact`), alone,
 *   at one voice and at eight, every voice sounding (a note held on each; a kit, a pad struck on each
 *   every quarter second); a voice is the difference over the spread. The Analog and Wavetable unison
 *   copies too.
 * - Generators and MIDI effects: a head with the module in front of the Subtractive Synth against the
 *   Subtractive alone at the voices that reach it, per lane going in.
 *
 *   npm run bench:weights
 *
 * Timed in CPU time, not the wall clock: a busy machine moved wall-clock readings 3× between identical
 * runs, CPU time ~10 %. Machine-dependent in absolute terms, stable in proportion. Small units read high:
 * the harness pays one JS call per block.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KitPad } from '../src/audio/modules/schema';

(globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
const FaustWasm = await import('@grame/faustwasm/dist/esm/index.js');
const { MODULE_CATALOG } = await import('../src/audio/modules/catalog');
// The effects below are instantiated by faustwasm itself, not through our worklet runtime: give them
// the runtime's `pow` binding, or they would be measured calling out to JavaScript for every square.
const { powf } = await import('../src/audio/modules/engines/faust/powHelper');
const { FaustWasmInstantiator } = FaustWasm as unknown as { FaustWasmInstantiator: { createWasmImport(memory?: WebAssembly.Memory): { env: Record<string, unknown> } } };
const createWasmImport = FaustWasmInstantiator.createWasmImport.bind(FaustWasmInstantiator);
FaustWasmInstantiator.createWasmImport = (memory) => { const imports = createWasmImport(memory); imports.env._powf = powf; return imports; };

const SR = 48000;
const BLOCK = 128;
const SECONDS = 4;
const RUNS = 5;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The fastest run: load on the machine only ever adds time. */
const median = (xs: number[]) => Math.min(...xs);

/** CPU seconds `work` takes, per second of audio. */
function cpuSeconds(work: () => void): number {
  const start = process.cpuUsage();
  work();
  const used = process.cpuUsage(start);
  return (used.user + used.system) / 1e6 / SECONDS;
}

/** A stereo pink-ish noise stand-in for a mix. */
function noise(n: number): Float32Array {
  let s = 1;
  const b = [0, 0, 0];
  return Float32Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    const w = (s / 4294967296) * 2 - 1;
    b[0] = 0.99 * b[0] + w * 0.1; b[1] = 0.9 * b[1] + w * 0.3; b[2] = 0.5 * b[2] + w * 0.5;
    return 0.25 * (b[0] + b[1] + b[2] + w * 0.2);
  });
}

type Ui = { items?: Ui[]; address?: string; type?: string; init?: number; min?: number; max?: number };
const POINTS = ['defaults', 'mid', 'max', 'min'] as const;
type Point = (typeof POINTS)[number];

/** Every continuous control of a compiled unit: where it sits at each working point. */
function controls(items: Ui[], out: { address: string; init: number; min: number; max: number }[] = []) {
  for (const item of items) {
    if (item.items) controls(item.items, out);
    else if (item.address && item.type !== 'button' && item.min !== undefined && item.max !== undefined) {
      out.push({ address: item.address, init: item.init ?? item.min, min: item.min, max: item.max });
    }
  }
  return out;
}
const valueAt = (c: { init: number; min: number; max: number }, point: Point) => (
  point === 'defaults' ? c.init : point === 'mid' ? (c.min + c.max) / 2 : point === 'max' ? c.max : c.min);

async function cost(file: string, point: Point): Promise<{ cost: number; min: number; max: number } | null> {
  const generated = await import(path.join(root, 'src/audio/modules/engines/faust/generated', `${file}.js`));
  const { DSP_META, WASM_BASE64 } = generated as { DSP_META: { inputs: number; ui: Ui[] }; WASM_BASE64: string };
  if (!DSP_META.inputs) return null;
  const module = await WebAssembly.compile(Buffer.from(WASM_BASE64, 'base64'));
  const left = noise(SR * SECONDS);
  const frames = left.length;
  const runs: number[] = [];
  for (let run = 0; run < RUNS + 1; run += 1) {
    const processor = await new FaustWasm.FaustMonoDspGenerator()
      .createOfflineProcessor(SR, BLOCK, { module, json: JSON.stringify(DSP_META) });
    for (const control of controls(DSP_META.ui)) processor.setParamValue(control.address, valueAt(control, point));
    const inputs = DSP_META.inputs >= 2 ? [Float32Array.from(left), Float32Array.from(left)] : [Float32Array.from(left)];
    const seconds = cpuSeconds(() => processor.render(inputs, frames));
    if (run > 0) runs.push(seconds); // the first run is the warm-up
  }
  return { cost: median(runs), min: Math.min(...runs), max: Math.max(...runs) };
}

const effects = MODULE_CATALOG.list({ includeDeprecated: true })
  .filter((definition) => definition.manifest.render === 'faust' && definition.kind === 'effect');
const rows: { id: string; points: Record<Point, number>; worst: number; max: number }[] = [];
for (const definition of effects) {
  const file = (definition.manifest as { dsp: { file: string } }).dsp.file.replace(/\.dsp$/, '');
  const points = {} as Record<Point, number>;
  let spread = 0;
  for (const point of POINTS) {
    const result = await cost(file, point).catch((error: unknown) => { console.error(definition.id, String(error)); return null; });
    if (!result) break;
    points[point] = result.cost;
    spread = Math.max(spread, result.max);
  }
  if (POINTS.every((point) => point in points)) rows.push({ id: definition.id, points, worst: Math.max(...Object.values(points)), max: spread });
}
const pct = (x: number) => (x * 100).toFixed(2);
const yardstick = rows.find((row) => row.id === 'ps.filters');
if (!yardstick) throw new Error('Filters was not measured at every working point: no yardstick for the weights (see the errors above)');
const filters = yardstick.worst;
/** A cost as a weight: Filters is one. */
const weight = (x: number) => (x / filters).toFixed(1);
console.log('| Module | defaults | mid | max | min | Worst (% core) | Weight |\n| -- | -- | -- | -- | -- | -- | -- |');
for (const row of rows.sort((a, b) => a.worst - b.worst)) {
  console.log(`| ${row.id} | ${POINTS.map((point) => pct(row.points[point])).join(' | ')} | **${pct(row.worst)}** | ${weight(row.worst)} |`);
}

// Notes heads, through the app's own composition and compile, rendered by the committed worklet runtime.
const { createOfflineWorklet } = await import('../tests/audio/notes/offlineWorklet');
const { NOTE_MESSAGE_TYPE } = await import('../src/audio/modules/engines/faust/noteVoicesProcessor');
const { DSP_LIBRARIES, DSP_SOURCES } = await import('../src/audio/modules/engines/faust/generated/dsp-sources.js');
const { compileVoiceArtifact } = await import('../src/audio/modules/engines/faust/faustCompiler');
const { headShape } = await import('../src/audio/modules/engines/faust/noteHeads');
const { noteLanes } = await import('../src/audio/modules/laneBudget');
const { loadLibFaust } = await import('../tests/audio/libFaust');
const library = await loadLibFaust(FaustWasm);
for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) library.fs().writeFile(`/usr/share/faust/${name}`, text);
const loaded = { libFaust: library, compiler: new FaustWasm.FaustCompiler(library), faustwasm: FaustWasm };
const resolve = (moduleId: string) => MODULE_CATALOG.get(moduleId);
type HeadSlot = { slotId: string; moduleId: string; params: Record<string, unknown> };
const slot = (moduleId: string, params: Record<string, unknown> = {}): HeadSlot => ({ slotId: moduleId, moduleId, params });

type Ui2 = { type?: string; items?: Ui2[] };
const readsSoundfile = (ui: Ui2[]): boolean => ui.some((item) => item.type === 'soundfile' || (item.items ? readsSoundfile(item.items) : false));

/** A kit's strikes come this often, so every lane keeps sounding. */
const STRIKE_FRAMES = Math.round((0.25 * SR) / BLOCK) * BLOCK;

/** The pads a kit's lanes are struck with: one of each choke group, so no strike fades another lane. */
function strikePads(pads: readonly KitPad[]): KitPad[] {
  const groups = new Set<number>();
  return pads.filter(({ choke }) => !choke || (!groups.has(choke) && Boolean(groups.add(choke))));
}

/**
 * A head's cost, every entry lane sounding (the instrument's Voices): a note held on each, or for a kit
 * a pad struck on each every quarter second (a pad rings out and a head with no lane sounding sleeps,
 * so held keys would time a sleeping kit); only the rendering is timed, never the strikes. Each run
 * builds its node, then renders a second untimed first: CPU time counts every thread, and V8 tiers a
 * fresh wasm up on background threads, which would otherwise land in the reading and grow with the program.
 */
async function head(slots: HeadSlot[]): Promise<{ cost: number; silent: boolean }> {
  const shape = headShape(slots as never, resolve as never)!;
  const artifact = await compileVoiceArtifact({ slots: shape, sources: DSP_SOURCES as Record<string, string> }, loaded as never);
  const notes = shape[shape.length - 1].notes;
  const voices = notes?.kind === 'instrument' ? notes.polyphony : 1;
  const last = slots[slots.length - 1];
  const pads = resolve(last.moduleId)?.kit?.(last.params as never, { sampleRate: SR }) ?? [];
  const struck = strikePads(pads);
  const frames = Math.round((SR * SECONDS) / BLOCK) * BLOCK;
  const runs: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
    let strikes = 0;
    const note = (op: 'on' | 'off', id: string, pitch: number) => worklet.post({ type: NOTE_MESSAGE_TYPE, op, id, pitch, velocity: 0.8, time: 0, source: 'bench', dimension: 'I' });
    // CPU seconds per second of audio over `n` frames, counting only the renders.
    const play = (n: number): number => {
      if (!struck.length) return cpuSeconds(() => worklet.render(n));
      let used = 0;
      for (let done = 0; done < n; done += STRIKE_FRAMES) {
        for (let i = 0; i < voices; i += 1) {
          const { key } = struck[i % struck.length];
          const id = `s${strikes++}`;
          note('on', id, key);
          note('off', id, key);
        }
        used += cpuSeconds(() => worklet.render(Math.min(STRIKE_FRAMES, n - done)));
      }
      return used;
    };
    if (struck.length) worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'kit', pads });
    else for (let i = 0; i < voices; i += 1) note('on', `n${i}`, 40 + 3 * i);
    play(Math.round(SR / BLOCK) * BLOCK);
    runs.push(play(frames));
  }
  return { cost: median(runs), silent: readsSoundfile(artifact.dspMeta.ui as Ui2[]) };
}

// No sample or wavetable is loaded here: an instrument that reads one (the Sampler, the Wavetable Synth)
// runs on silent data, and its row says so: a floor for its cost, not a playing voice.
const MANY = 8;
console.log('\n| Instrument | 1 voice | 8 voices | Per voice (% core) | Fixed (% core) | Weight: fixed + per voice |\n| -- | -- | -- | -- | -- | -- |');
const instruments = MODULE_CATALOG.list({ includeDeprecated: true })
  .filter((definition) => definition.manifest.render === 'faust' && definition.kind === 'instrument' && definition.manifest.plays === 'notes');
for (const { id } of instruments) {
  try {
    const { cost: one, silent } = await head([slot(id, { polyphony: 1 })]);
    const { cost: many } = await head([slot(id, { polyphony: MANY })]);
    const voice = (many - one) / (MANY - 1);
    console.log(`| ${id}${silent ? ' (silent data)' : ''} | ${pct(one)} | ${pct(many)} | **${pct(voice)}** | ${pct(one - voice)} | ${weight(one - voice)} + ${weight(voice)} |`);
  } catch (error) {
    console.log(`| ${id} | — | — | not measured: ${String(error).slice(0, 60)} | — | — |`);
  }
}

// Unison: each copy past the first, per voice (four voices, so four copies stay in the lane budget).
console.log('\n| Instrument | Copies | 4 voices | 4 voices with the copies | Per copy a voice (% core) | Weight |\n| -- | -- | -- | -- | -- | -- |');
for (const [id, unison, copies] of [['ps.wavetable', 2, 2], ['ps.wavetable', 4, 4], ['ps.analog', '2', 2], ['ps.analog', '4', 4]] as const) {
  const { cost: plain } = await head([slot(id, { polyphony: 4 })]);
  const { cost: stacked } = await head([slot(id, { polyphony: 4, unison })]);
  const copy = (stacked - plain) / (4 * (copies - 1));
  console.log(`| ${id} | ${copies} | ${pct(plain)} | ${pct(stacked)} | **${pct(copy)}** | ${weight(copy)} |`);
}

// Generators and MIDI effects: in front of the Subtractive Synth at four voices, against the Subtractive
// alone at the lanes that reach it, per lane the module puts out (a Chord's three notes a lane in are
// three). A module whose sections compile in or out (Axis Notes' Random) is measured with them in.
const VOICES = 4;
const HEAVIEST: Record<string, Record<string, unknown>> = { 'ps.axisNotes': { randomOn: 'on' } };
console.log('\n| Note module | Head (% core) | Instrument alone | Per lane out (% core) | Weight a lane |\n| -- | -- | -- | -- | -- |');
const noteModules = MODULE_CATALOG.list({ includeDeprecated: true })
  .filter((definition) => definition.manifest.render === 'faust' && (definition.kind === 'generator' || definition.kind === 'midi'));
for (const { id } of noteModules) {
  try {
    const slots = [slot(id, HEAVIEST[id]), slot('ps.subtractive', { polyphony: VOICES })];
    const lanes = noteLanes(slots as never)!;
    const { cost: withModule } = await head(slots);
    const { cost: alone } = await head([slot('ps.subtractive', { polyphony: lanes })]);
    // Not clamped: a reading under the instrument alone is noise, and says so rather than weighing nothing.
    const lane = (withModule - alone) / lanes;
    console.log(`| ${id} | ${pct(withModule)} | ${pct(alone)} (${lanes} voices) | **${pct(lane)}**${lane <= 0 ? ' (noise: measure again)' : ''} | ${weight(lane)} |`);
  } catch (error) {
    console.log(`| ${id} | — | — | not measured: ${String(error).slice(0, 60)} | — |`);
  }
}

