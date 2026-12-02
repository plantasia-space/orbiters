// @vitest-environment node
/**
 * Musical time on the audio thread, end to end: `ps_time.lib` compiled by libfaust, run by the
 * committed worklet runtime (with our layer in it) in a stub AudioWorklet scope, anchored by the
 * transport messages the main thread sends. What is asserted is what a module hears, per sample.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../../libFaust';

import FAUST_WORKLET_RUNTIME from '../../../../../src/audio/modules/engines/faust/generated/_runtime.js';
import { DSP_LIBRARIES } from '../../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { artifactWasm, buildFaustDataSource, type FaustArtifact, type FaustDspMeta } from '../../../../../src/audio/modules/engines/faust/faustArtifact';
import {
  MusicalTimeState, WRAP_BEATS, barLength, beatsAt, loopWrapFrames, PS_TIME_MESSAGE_TYPE, PS_TIME_OPTION,
  type TransportMessage,
} from '../../../../../src/audio/modules/engines/faust/musicalTime';
import { psTimeControls } from '../../../../../src/audio/modules/engines/faust/musicalTimeProcessor';
import faustTestTimeModule from '../../../../../src/audio/modules/audio-effects/faustTestTime/latest';
import { validateDefinition } from '../../../../../src/audio/modules/schema';

// The test runs in node, which has Buffer; only this is declared.

// The project carries no node types: node's modules are loaded untyped, and only what is used is described.
const load = (id: string): Promise<any> => import(/* @vite-ignore */ id); // eslint-disable-line @typescript-eslint/no-explicit-any

const SR = 48000;
const BLOCK = 128;

const message = (over: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 0, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: { n: 4, d: 1 }, ...over,
});

describe('the anchor arithmetic', () => {
  it('computes every position from its message, never by adding', () => {
    const m = message({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 10, atFrame: 1000 });
    expect(beatsAt(m, 1000 + SR, SR)).toBe(12);
    expect(beatsAt({ ...m, running: false }, 1000 + SR, SR)).toBe(10);
  });

  it('wraps a loop on the first frame at or past its end, and folds the position into it', () => {
    const m = message({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.5, loop: { start: 0, end: 1 } });
    // 0.5 beats at 2 beats/s = 12000 frames to the end; the loop is 24000 frames long.
    expect(loopWrapFrames(m, 0, 60000, SR)).toEqual([12000, 36000]);
    expect(beatsAt(m, 12000, SR)).toBe(0);
    expect(beatsAt(m, 12001, SR)).toBeCloseTo(1 / 24000, 12);
  });

  it('leaves a loop alone once the position is past its end (a seek out of it)', () => {
    expect(loopWrapFrames(message({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 3, loop: { start: 0, end: 1 } }), 0, 60000, SR)).toEqual([]);
  });

  it('anchors every block, and again on the frame a timed message lands', () => {
    const state = new MusicalTimeState();
    state.receive(message());
    state.receive(message({ atFrame: 200, running: false, secondsOrigin: 0, sharedSeconds: false, positionBeats: 5, epoch: 1 }));
    expect(state.block(0, BLOCK, SR).map((a) => a.frame)).toEqual([0]);
    const second = state.block(128, BLOCK, SR);
    expect(second.map((a) => [a.frame, a.running, a.whole, a.epoch])).toEqual([[128, 1, 0, 0], [200, 0, 5, 1]]);
    expect(state.block(256, BLOCK, SR).map((a) => [a.frame, a.whole])).toEqual([[256, 5]]);
  });

  it('lets a newer message replace what was still due after its frame', () => {
    const state = new MusicalTimeState();
    state.receive(message({ atFrame: 500, secondsOrigin: 0, sharedSeconds: false, positionBeats: 7 }));
    state.receive(message({ atFrame: 300, secondsOrigin: 0, sharedSeconds: false, positionBeats: 3, running: false }));
    const frames = [0, 128, 256, 384, 512].flatMap((start) => state.block(start, BLOCK, SR));
    expect(frames.map((a) => [a.frame, a.whole])).toEqual([[300, 3], [384, 3], [512, 3]]);
  });

  it('reduces a meter to a bar in beats', () => {
    expect(barLength(4, 4)).toEqual({ n: 4, d: 1 });
    expect(barLength(6, 8)).toEqual({ n: 3, d: 1 });
    expect(barLength(7, 8)).toEqual({ n: 7, d: 2 });
    expect(barLength(3, 32)).toEqual({ n: 3, d: 8 });
  });
});

describe('the committed runtime', () => {
  it('was built from the layer sources as they are now', async () => {
    const [{ buildSync }, { createHash }, { readFileSync }, path] = await Promise.all(
      ['esbuild', 'node:crypto', 'node:fs', 'node:path'].map(load),
    );
    const root = process.cwd();
    const { metafile } = buildSync({
      entryPoints: [path.join(root, 'src/audio/modules/engines/faust/workletLayer.ts')],
      bundle: true, write: false, metafile: true, absWorkingDir: root, platform: 'neutral', format: 'iife',
    });
    const hash = createHash('sha256');
    Object.keys(metafile.inputs).sort().forEach((input: string) => hash.update(readFileSync(path.resolve(root, input))));
    expect(FAUST_WORKLET_RUNTIME, 'run npm run faust:build').toContain(`sources-sha256: ${hash.digest('hex')}`);
  });

  it('registers every processor through the layer', () => {
    expect(FAUST_WORKLET_RUNTIME).toContain('registerProcessor(name, __psWorklet.wrapProcessor(Processor, dspMeta, dependencies));');
  });
});

// --- a DSP that reads ps_time.lib, run by the committed runtime -------------------------------

const PROBE = `tm = library("ps_time.lib");
process = tm.whole, tm.frac, tm.step(1, 4), tm.jump, tm.bar, tm.samples(1, 1), tm.sinceJump(131072), tm.sinceJump(500);`;
const [WHOLE, FRAC, STEP, JUMP, BAR, BEAT_SAMPLES, SINCE, SINCE_SHORT] = [0, 1, 2, 3, 4, 5, 6, 7];

let probe: FaustArtifact & { module: WebAssembly.Module };

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_LIBRARIES).forEach(([file, text]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, text));
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(new fw.FaustCompiler(libFaust), 'probe', PROBE, '-ftz 2');
  const factory = generator.factory!;
  probe = {
    processorName: factory.shaKey, dspName: 'probe', dspMeta: JSON.parse(factory.json) as FaustDspMeta,
    paramAddresses: [], wasmBase64: '', sampleSize: 4, module: await WebAssembly.compile(factory.code as Uint8Array<ArrayBuffer>),
  };
}, 60000);

type Runnable = FaustArtifact & { module: WebAssembly.Module };

interface Running {
  /** Render `blocks` blocks from frame `start` (defaults to where the last render ended); per output, per frame. */
  render(blocks: number, start?: number): Float32Array[];
  send(message: TransportMessage): void;
  /** Write a control, as a param event would. */
  set(path: string, value: number): void;
  /** The AudioParam names the processor declares. */
  params: string[];
}

/** One unit of the probe, as the browser would run it: the runtime's source evaluated in a worklet scope. */
const runProbe = (initial?: TransportMessage): Promise<Running> => runUnit(probe, initial);

/** One unit of `artifact` in a stub worklet scope; `input` feeds every input channel, per frame. */
async function runUnit(artifact: Runnable, initial?: TransportMessage, input: (frame: number) => number = () => 0): Promise<Running> {
  const vm = await load('node:vm');
  const listeners: Array<(event: { data: unknown }) => void> = [];
  const port = {
    addEventListener: (_: string, fn: (event: { data: unknown }) => void) => { listeners.push(fn); },
    start() {}, postMessage() {}, close() {},
  };
  let Registered: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const scope = {
    sampleRate: SR, currentFrame: 0, console, WebAssembly,
    AudioWorkletProcessor: class { port = port; },
    registerProcessor: (_: string, P: unknown) => { Registered = P; },
  };
  vm.createContext(scope);
  vm.runInContext(buildFaustDataSource(artifact) + FAUST_WORKLET_RUNTIME, scope);
  const node = new Registered({
    processorOptions: {
      name: artifact.processorName, factory: { module: artifact.module, json: JSON.stringify(artifact.dspMeta), poly: false },
      sampleSize: 4, ...(initial ? { [PS_TIME_OPTION]: initial } : {}),
    },
  });
  const { outputs, inputs } = artifact.dspMeta;
  let next = 0;
  return {
    params: Registered.parameterDescriptors.map((d: { name: string }) => d.name),
    send: (m) => listeners.forEach((fn) => fn({ data: { type: PS_TIME_MESSAGE_TYPE, message: m } })),
    set: (path, value) => node.setParamValue(path, value),
    render(blocks, start = next) {
      const out = Array.from({ length: outputs }, () => new Float32Array(blocks * BLOCK));
      for (let b = 0; b < blocks; b += 1) {
        scope.currentFrame = start + b * BLOCK;
        const block = Array.from({ length: outputs }, () => new Float32Array(BLOCK));
        const signal = Float32Array.from({ length: BLOCK }, (_, i) => input(scope.currentFrame + i));
        node.process([Array.from({ length: inputs }, () => signal)], [block], {});
        block.forEach((channel, c) => out[c].set(channel, b * BLOCK));
      }
      next = start + blocks * BLOCK;
      return out;
    },
  };
}

const beatOf = (out: Float32Array[], i: number): number => out[WHOLE][i] + out[FRAC][i];
const triggers = (out: Float32Array[], offset = 0): number[] => [...out[STEP].keys()].filter((i) => out[STEP][i] > 0).map((i) => i + offset);

describe('ps_time.lib under the runtime', () => {
  it('takes its controls out of the AudioParams: only the anchor layer writes them', async () => {
    expect(psTimeControls(probe.dspMeta.ui).size).toBe(8);
    expect((await runProbe()).params).toEqual([]);
  });

  it('runs on its defaults before any message: stopped at 0, 120 BPM', async () => {
    const out = (await runProbe()).render(2);
    expect(out[WHOLE][200] + out[FRAC][200]).toBe(0);
    expect(out[BEAT_SAMPLES][200]).toBeCloseTo(24000, 0);
    expect(triggers(out)).toEqual([]);
  });

  it('play from a boundary: steps on it and on every sixteenth after, to the sample', async () => {
    const out = (await runProbe(message())).render(200); // 25 600 frames
    expect(triggers(out)).toEqual([0, 6000, 12000, 18000, 24000]);
    // 120 BPM at 48 kHz: 24 000 frames to the beat.
    expect(beatOf(out, 24000)).toBeCloseTo(1, 6);
    expect(out[BAR][24000]).toBeCloseTo(0.25, 6);
  });

  it('play from inside a step: starts on the next one', async () => {
    const out = (await runProbe(message({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.1 }))).render(100);
    expect(triggers(out)).toEqual([3600, 9600]);
  });

  it('pause mid-block: holds on that sample, flags the jump, stops stepping', async () => {
    const unit = await runProbe(message());
    unit.send(message({ atFrame: 7000, running: false, secondsOrigin: 0, sharedSeconds: false, positionBeats: beatsAt(message(), 7000, SR), epoch: 1 }));
    const out = unit.render(200);
    expect(triggers(out)).toEqual([0, 6000]);
    expect([...out[JUMP].keys()].filter((i) => out[JUMP][i] > 0)).toEqual([7000]);
    expect(beatOf(out, 7000)).toBeCloseTo(7000 / 24000, 6);
    expect(beatOf(out, 25000)).toBeCloseTo(7000 / 24000, 6);
  });

  it('counts the samples since the last jump, from 0 on its sample, saturating at its max', async () => {
    const unit = await runProbe(message());
    unit.send(message({ atFrame: 7000, running: false, secondsOrigin: 0, sharedSeconds: false, positionBeats: beatsAt(message(), 7000, SR), epoch: 1 }));
    // Play again: Play raises no jump, so the count runs on.
    unit.send(message({ atFrame: 9000, secondsOrigin: 0, sharedSeconds: false, positionBeats: beatsAt(message(), 7000, SR), epoch: 1 }));
    const out = unit.render(100);
    expect(out[SINCE][0]).toBe(1);
    expect(out[SINCE][6999]).toBe(7000);
    expect(out[SINCE][7000]).toBe(0);
    expect(out[SINCE][7005]).toBe(5);
    expect(out[SINCE][12000]).toBe(5000);
    expect(out[SINCE_SHORT][6999]).toBe(500);
    expect(out[SINCE_SHORT][7400]).toBe(400);
    expect(out[SINCE_SHORT][12000]).toBe(500);
  });

  it('seek while playing: re-anchors on its sample, and steps from the next boundary there', async () => {
    const unit = await runProbe(message());
    unit.send(message({ atFrame: 1000, secondsOrigin: 0, sharedSeconds: false, positionBeats: 32.1, epoch: 1 }));
    const out = unit.render(100);
    expect(beatOf(out, 1000)).toBeCloseTo(32.1, 5);
    expect(out[JUMP][1000]).toBe(1);
    // 32.1 → 32.25 is 0.15 beats = 3600 frames.
    expect(triggers(out)).toEqual([0, 4600, 10600]);
  });

  it('loop wrap: continues from the loop start on its sample, with no jump', async () => {
    const out = (await runProbe(message({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.5, loop: { start: 0, end: 1 } }))).render(300);
    expect(beatOf(out, 11999)).toBeGreaterThan(0.99);
    expect(beatOf(out, 12000)).toBe(0);
    // 0.5 beats is a sixteenth boundary, so play steps at once.
    expect(triggers(out)).toEqual([0, 6000, 12000, 18000, 24000, 30000, 36000]);
    expect([...out[JUMP]].some((v) => v > 0)).toBe(false);
  });

  it('tempo change: the new rate from its sample, the position continuous', async () => {
    const unit = await runProbe(message());
    const at = 10000;
    unit.send(message({ atFrame: at, secondsOrigin: 0, sharedSeconds: false, positionBeats: beatsAt(message(), at, SR), beatsPerSec: 4, tempoBpm: 240 }));
    const out = unit.render(200);
    expect(beatOf(out, at) - beatOf(out, at - 1)).toBeCloseTo(2 / SR, 7);
    expect(beatOf(out, at + 1) - beatOf(out, at)).toBeCloseTo(4 / SR, 7);
    expect(out[BEAT_SAMPLES][at + 10]).toBeCloseTo(12000, 0);
    // 12 000 → next sixteenth: 10000 frames = 0.41667 beats; 0.5 is 0.0833 beats on at 4 beats/s = 1000 frames.
    expect(triggers(out).slice(0, 4)).toEqual([0, 6000, 11000, 14000]);
  });

  it('stopped, a synced delay still has its time', async () => {
    const out = (await runProbe(message({ running: false, beatsPerSec: 1.5, tempoBpm: 90 }))).render(2);
    expect(out[BEAT_SAMPLES][100]).toBeCloseTo(32000, 0);
  });
});

describe('precision: the direct form, to 0.25 samples', () => {
  /** The worst error, in samples, over `seconds` rendered from `startFrame` under `m`. */
  async function worstError(m: TransportMessage, startFrame: number, seconds: number): Promise<number> {
    const unit = await runProbe(m);
    const blocks = Math.ceil((seconds * SR) / BLOCK);
    const out = unit.render(blocks, startFrame);
    let worst = 0;
    for (let i = 0; i < blocks * BLOCK; i += 1) {
      let diff = beatOf(out, i) - beatsAt(m, startFrame + i, SR);
      diff -= Math.round(diff / WRAP_BEATS) * WRAP_BEATS; // across the wrap, 0 and WRAP are one place
      worst = Math.max(worst, Math.abs(diff) * (SR / m.beatsPerSec));
    }
    return worst;
  }

  for (const bpm of [1, 20, 120, 999]) {
    it(`holds over an hour at ${bpm} BPM`, async () => {
      const m = message({ beatsPerSec: bpm / 60, tempoBpm: bpm });
      let worst = 0;
      // A quarter second at the start of every minute of the hour, then the end of it.
      for (let minute = 0; minute <= 60; minute += 1) {
        worst = Math.max(worst, await worstError(m, Math.min(minute * 60, 3599.75) * SR, 0.25));
      }
      expect(worst).toBeLessThanOrEqual(0.25);
    }, 60000);
  }

  it('holds across the beat-index wrap', async () => {
    for (const bpm of [1, 120, 999]) {
      const bps = bpm / 60;
      // Two seconds either side of the wrap.
      const m = message({ secondsOrigin: 0, sharedSeconds: false, positionBeats: WRAP_BEATS - 2 * bps, beatsPerSec: bps, tempoBpm: bpm });
      expect(await worstError(m, 0, 4)).toBeLessThanOrEqual(0.25);
    }
  });
});

describe('the test module: a synced tremolo and a click on each step', () => {
  let unitOf: (m: TransportMessage, input: number, params: Record<string, number>) => Promise<Float32Array[]>;

  beforeAll(async () => {
    const artifact: Runnable = {
      ...faustTestTimeModule.dsp,
      module: await WebAssembly.compile(Buffer.from(await artifactWasm(faustTestTimeModule.dsp), 'base64')),
    };
    unitOf = async (m, input, params) => {
      const unit = await runUnit(artifact, m, () => input);
      Object.entries(params).forEach(([key, value]) => unit.set(`/faustTestTime/${key}`, value));
      return unit.render(400); // 51 200 frames
    };
  });

  it('is a valid module, and reads the transport', () => {
    expect(() => validateDefinition(faustTestTimeModule)).not.toThrow();
    expect(psTimeControls(faustTestTimeModule.dsp.dspMeta.ui).size).toBeGreaterThan(0);
  });

  it('dips between the beats and peaks on them, in phase with the transport', async () => {
    // Quarter notes (rate 2), full depth, the click silenced; a steady input shows the gain.
    const [left] = await unitOf(message(), 1, { rate: 2, depth: 100, click: -60 });
    // si.smoo on depth has settled by the second beat; 24 000 frames to the beat at 120 BPM.
    expect(left[24000]).toBeCloseTo(1, 2);
    expect(left[36000]).toBeCloseTo(0, 2);
    expect(left[48000]).toBeCloseTo(1, 2);
  });

  it('clicks from the step\'s own sample, never before it', async () => {
    const [left] = await unitOf(message({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.5 }), 0, { rate: 2, depth: 0, click: 0 });
    // From beat 0.5, the next quarter note is 12 000 frames away.
    const energy = (from: number, to: number) => left.subarray(from, to).reduce((sum, v) => sum + v * v, 0);
    expect(energy(11000, 12000)).toBe(0);
    expect(energy(12000, 12960)).toBeGreaterThan(1);
  });
});
