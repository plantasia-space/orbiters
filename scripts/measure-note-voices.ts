/**
 * What note voices cost: the test instrument at polyphony 1, 8 and 16, every lane held, rendered
 * through the committed worklet runtime and the note layer — the audio thread's own path, minus the
 * browser. Prints the share of real time one head dimension takes, and three.
 *
 *   npx tsx scripts/measure-note-voices.ts
 *
 * Run it on the machine the budget is set on (the 2016 MacBook Pro). A browser adds its own audio
 * thread overhead on top; `renderCapacity` in the harness measures that.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BLOCK, createOfflineWorklet } from '../tests/audio/notes/offlineWorklet';
import { NOTE_MESSAGE_TYPE } from '../src/audio/modules/engines/faust/noteVoicesProcessor';
import type { FaustArtifact } from '../src/audio/modules/engines/faust/faustArtifact';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DSP = path.join(root, 'src/audio/modules/instruments/noteTest/v1/noteTest.dsp');
const SAMPLE_RATE = 48000;
const SECONDS = 10;
const RUNS = 5;

(globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = class {};
const faustwasm = await import('@grame/faustwasm/dist/esm/index.js');
const { instantiateFaustModuleFromFile, LibFaust, FaustCompiler, FaustMonoDspGenerator } = faustwasm;
const compiler = new FaustCompiler(new LibFaust(await instantiateFaustModuleFromFile(
  path.join(root, 'node_modules/@grame/faustwasm/libfaust-wasm/libfaust-wasm.js'),
)));

async function compile(polyphony: number): Promise<FaustArtifact> {
  const source = readFileSync(DSP, 'utf8').replace(/^N = \d+;$/m, `N = ${polyphony};`);
  const generator = new FaustMonoDspGenerator();
  await generator.compile(compiler, 'noteTest', source, '-ftz 2');
  const { factory } = generator as unknown as { factory: { shaKey: string; json: string; code: Uint8Array } };
  return {
    processorName: factory.shaKey,
    dspName: 'noteTest',
    dspMeta: JSON.parse(factory.json),
    paramAddresses: [],
    wasmBase64: Buffer.from(factory.code).toString('base64'),
    sampleSize: 4,
  };
}

/** Seconds of CPU per second of audio, the fastest of a few runs, every lane held. */
function measure(artifact: FaustArtifact, polyphony: number): number {
  let best = Infinity;
  for (let run = 0; run < RUNS; run += 1) {
    const worklet = createOfflineWorklet(artifact, { sampleRate: SAMPLE_RATE });
    for (let i = 0; i < polyphony; i += 1) {
      worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'on', id: `n${i}`, pitch: 40 + 3 * i, velocity: 0.8, time: 0, source: 'bench', dimension: 'I' });
    }
    const frames = Math.round((SAMPLE_RATE * SECONDS) / BLOCK) * BLOCK;
    const start = performance.now();
    worklet.render(frames);
    best = Math.min(best, (performance.now() - start) / 1000 / (frames / SAMPLE_RATE));
  }
  return best;
}

const pct = (share: number) => `${(share * 100).toFixed(2)} %`;
console.log(`polyphony | 1 dimension | 3 dimensions   (${SECONDS} s at ${SAMPLE_RATE} Hz, best of ${RUNS})`);
for (const polyphony of [1, 8, 16]) {
  const share = measure(await compile(polyphony), polyphony);
  console.log(`${String(polyphony).padStart(9)} | ${pct(share).padStart(11)} | ${pct(3 * share).padStart(12)}`);
}
