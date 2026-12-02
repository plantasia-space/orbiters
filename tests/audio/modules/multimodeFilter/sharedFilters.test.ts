// @vitest-environment node
/**
 * The Multimode Filter after its curves and stages moved into `ps_filters.lib` renders bit
 * for bit what it rendered before: the committed artifact against the last inline source
 * (`multimodeFilter.inline-1.2.0.dsp`, kept here only for this test), compiled the same way, on the
 * same input, for every type, both models and slopes, drive and the envelope. (The LFO since reads the
 * Orbiter's bank: its cases left with the module's own LFO.)
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';
import { DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { WASM_BASE64, DSP_META } from '../../../../src/audio/modules/engines/faust/generated/multimodeFilter.js';

interface NodeFs { readFileSync(path: string, encoding: 'utf8'): string }

const SR = 48000;
const FRAMES = 128 * 160;   // ~0.43 s: the modulators and smoothers move all through it

type Processor = Awaited<ReturnType<InstanceType<typeof FaustWasm.FaustMonoDspGenerator>['createOfflineProcessor']>>;
let fw: typeof FaustWasm;
let before: { module: WebAssembly.Module; json: string };
let after: { module: WebAssembly.Module; json: string };

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  // Node's own module, loaded by name: this project's types don't include Node's.
  const fsId = 'node:fs';
  const { readFileSync } = await import(/* @vite-ignore */ fsId) as NodeFs;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const generator = new fw.FaustMonoDspGenerator();
  const source = readFileSync(`${process.cwd()}/tests/audio/modules/multimodeFilter/multimodeFilter.inline-1.2.0.dsp`, 'utf8');
  await generator.compile(new fw.FaustCompiler(libFaust), 'multimodeFilter', source, '-ftz 2');
  before = { module: await WebAssembly.compile(generator.factory!.code as Uint8Array<ArrayBuffer>), json: generator.factory!.json };
  after = { module: await WebAssembly.compile(Buffer.from(WASM_BASE64, 'base64')), json: JSON.stringify(DSP_META) };
}, 120000);

async function render(dsp: { module: WebAssembly.Module; json: string }, controls: Record<string, number>): Promise<Float32Array[]> {
  const p = await new fw.FaustMonoDspGenerator().createOfflineProcessor(SR, 128, dsp) as Processor;
  // The 1.2.0 source's defaults (350 Hz, 20 %), set on both: the defaults moved since, the math didn't.
  // Only what each unit has: a path it lacks is written to memory offset 0.
  const known = new Set(p!.getParams());
  Object.entries({ cutoff: 350, resonance: 20, ...controls }).forEach(([key, value]) => { if (known.has(`/multimodeFilter/${key}`)) p!.setParamValue(`/multimodeFilter/${key}`, value); });
  // A loud, rich input (two saws and a burst), the same for both: it drives the ladder's softClip.
  const x = Float32Array.from({ length: FRAMES }, (_, i) => 0.9 * (((i * 220 / SR) % 1) * 2 - 1) + 0.5 * (((i * 1337 / SR) % 1) * 2 - 1));
  const y = Float32Array.from(x, (v, i) => (i % 9000 < 300 ? -v : v));
  return p!.render([x, y], FRAMES);
}

const CASES: Record<string, number>[] = [
  {},
  ...[0, 1, 2, 3, 4].map((type) => ({ type, morph: 0.37, resonance: 70 })),
  { model: 1, resonance: 95, drive: 18 },
  { model: 1, slope: 1, type: 1, resonance: 60, drive: 6 },
  { model: 0, slope: 1, type: 2, resonance: 100 },
  { envEnabled: 1, envAmount: -5, cutoff: 6000, lfoPhase: 90 },
  { envEnabled: 1, envAmount: 8, envSensitivity: -40, cutoff: 60, model: 1, slope: 1, mix: 60, trim: -3 },
];

describe('ps_filters.lib: the Multimode Filter renders bit for bit the same', () => {
  it.each(CASES.map((c) => [JSON.stringify(c), c]))('%s', async (_, controls) => {
    const [a, b] = await Promise.all([render(before, controls), render(after, controls)]);
    for (const ch of [0, 1]) {
      const first = a[ch].findIndex((v, i) => !Object.is(v, b[ch][i]));
      expect(first, `channel ${ch} differs from frame ${first}`).toBe(-1);
    }
  });
});
