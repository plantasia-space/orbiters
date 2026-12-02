// @vitest-environment node
/**
 * The sampler spike: a sample reaching a notes instrument in the FAUST worklet, played from a note at
 * audio rate. Two ways the audio gets into the DSP, both through FAUST's `soundfile`:
 *
 * - A, faustwasm's loader: the decoded sample rides in `processorOptions.factory.soundfiles` and the
 *   runtime copies it into wasm memory while it builds the node;
 * - B, our loader: the node is built with nothing (faustwasm's default empty soundfile), and the
 *   sample is posted on the port afterwards, written into wasm memory, and the DSP's soundfile pointer
 *   moved to it. A sample change needs no new node.
 *
 * The sample is a synthetic 440 Hz sine whose root key is 69, so pitch is read off zero crossings.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../libFaust';
import { DSP_SOURCES, DSP_LIBRARIES } from '../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE, type NoteOp } from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import noteTest from '../../../src/audio/modules/engines/faust/generated/noteTest.js';
import { createOfflineWorklet, type OfflineWorklet, type SampleData } from './offlineWorklet';

const SR = 48000;
const URL_ID = 'spike.wav';

/** One sampler voice per lane: a rising gate restarts the read, the key sets the speed. */
const SAMPLER = `import("stdfaust.lib");
nt = library("ps_notes.lib");
N = 8;
ROOT = 69;
smp = soundfile("sample[url:{'${URL_ID}'}]", 1);
len = 0, 0 : smp : _, !, !;
rate = 0, 0 : smp : !, _, !;
read(i) = 0, int(i) : smp : !, !, _;
release = hslider("release", 50, 1, 5000, 1) / 1000;
voice(g, k, v) = (s0 + (s1 - s0) * fr) * env * (v / 127) * playing
with {
  trig = (g > g') | ((g > 0) & (v != v'));
  // The speed: the key against the root, as a ratio of two table reads (no pow per sample).
  speed = nt.hzf(k) / nt.hzf(ROOT) * rate / ma.SR;
  pos = (+(speed) : *(1 - trig)) ~ _ : -(speed);
  i0 = floor(pos);
  fr = pos - i0;
  s0 = read(i0);
  s1 = read(i0 + 1);
  playing = pos < (len - 1);
  env = en.asr(0.001, 1, release, g);
};
play(n) = par(i, n, voice) :> _ <: _, _;
process = nt.entry(N) : play(N);`;

let sampler: FaustArtifact;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(new fw.FaustCompiler(libFaust), 'samplerSpike', SAMPLER, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  sampler = {
    processorName: factory.shaKey, dspName: 'samplerSpike', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}, 120000);

/** A sine at 440 Hz, `seconds` long, mono, at `rate`. */
function sine(seconds: number, rate = SR): SampleData {
  const data = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < data.length; i += 1) data[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate);
  return { sampleRate: rate, audioBuffer: [data] };
}

const blocks = (frames: number) => Math.ceil(frames / 128) * 128;
const note = (worklet: OfflineWorklet, op: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...op });
const on = (worklet: OfflineWorklet, id: string, pitch: number, frame: number) => note(worklet, {
  op: 'on', id, pitch, velocity: 1, time: frame / SR, source: 'keys', dimension: 'I',
});

function hzOver(samples: Float32Array, from: number, to: number): number {
  const found: number[] = [];
  for (let i = Math.max(1, from); i < to; i += 1) {
    const [a, b] = [samples[i - 1], samples[i]];
    if (a < 0 && b >= 0) found.push(i - 1 + a / (a - b));
  }
  return ((found.length - 1) * SR) / (found[found.length - 1] - found[0]);
}
const peak = (samples: Float32Array, from: number, to: number) => samples.slice(from, to).reduce((max, s) => Math.max(max, Math.abs(s)), 0);
const hz = (key: number) => 440 * 2 ** ((key - 69) / 12);

/** Faust's processor internals the B loader reaches (the runtime's own field names). */
interface SoundfileItem { url: string; index: number; basePtr: number }
interface MonoDsp {
  fInstance: { memory: WebAssembly.Memory };
  fDSP: number;
  fSoundfiles: SoundfileItem[];
  fFirstCall: boolean;
}

/**
 * B: write `data` into the DSP's memory as a one-part soundfile (no padding parts), and point the
 * DSP at it. FAUST reads `fBuffers[chan]`, and `fLength`, `fSR`, `fOffset` at the part index; only
 * part 0 is ever read here, but the three tables keep their 256 cells so any part reads in bounds.
 */
function postSample(worklet: OfflineWorklet, data: SampleData): { grewBytes: number; ms: number } {
  const dsp = (worklet.processor as unknown as { fDSPCode: MonoDsp }).fDSPCode;
  const memory = dsp.fInstance.memory;
  const before = memory.buffer.byteLength;
  const t0 = performance.now();
  const PARTS = 256;
  const MAX_CHAN = 64;
  const frames = data.audioBuffer[0].length;
  const channels = data.audioBuffer.length;
  const bytes = 16 + MAX_CHAN * 4 + 3 * PARTS * 4 + channels * frames * 4;
  // Placed at the end of what exists: a real loader would keep its own free list.
  const base = memory.buffer.byteLength;
  memory.grow(Math.ceil(bytes / 65536));
  const heap32 = new Int32Array(memory.buffer);
  const heapF = new Float32Array(memory.buffer);
  const ptr = base;
  const buffers = ptr + 16;
  const lengths = buffers + MAX_CHAN * 4;
  const rates = lengths + PARTS * 4;
  const offsets = rates + PARTS * 4;
  const audio = offsets + PARTS * 4;
  heap32[ptr >> 2] = buffers;
  heap32[(ptr + 4) >> 2] = lengths;
  heap32[(ptr + 8) >> 2] = rates;
  heap32[(ptr + 12) >> 2] = offsets;
  for (let c = 0; c < MAX_CHAN; c += 1) heap32[(buffers >> 2) + c] = audio + (c % channels) * frames * 4;
  for (let p = 0; p < PARTS; p += 1) {
    heap32[(lengths >> 2) + p] = frames;
    heap32[(rates >> 2) + p] = data.sampleRate;
    heap32[(offsets >> 2) + p] = 0;
  }
  data.audioBuffer.forEach((channel, c) => heapF.set(channel, (audio >> 2) + c * frames));
  const item = dsp.fSoundfiles.find((s) => s.url.includes(URL_ID))!;
  heap32[(dsp.fDSP + item.index) >> 2] = ptr;
  // faustwasm's own hook: the grow detached its views of the memory; it rebuilds them on the next block.
  dsp.fFirstCall = true;
  return { grewBytes: memory.buffer.byteLength - before, ms: performance.now() - t0 };
}

const memoryOf = (worklet: OfflineWorklet) => (worklet.processor as unknown as { fDSPCode: MonoDsp }).fDSPCode.fInstance.memory.buffer.byteLength;

describe('sampler spike: a sample in a notes instrument', () => {
  it('A: plays the sample from a note, at the key\'s pitch', () => {
    const worklet = createOfflineWorklet(sampler, { sampleRate: SR, soundfiles: { [URL_ID]: sine(1) } });
    on(worklet, 'a', 69, 0);
    on(worklet, 'b', 81, 0);
    const [left] = worklet.render(blocks(SR / 4));
    // Two voices of 0.5 each, an octave apart: their sum peaks well above one alone.
    expect(peak(left, 0, 4800)).toBeGreaterThan(0.7);
  });

  it('A: one voice an octave and a fifth up reads at the ratio', () => {
    for (const key of [57, 69, 76, 81]) {
      const worklet = createOfflineWorklet(sampler, { sampleRate: SR, soundfiles: { [URL_ID]: sine(1) } });
      on(worklet, 'a', key, 0);
      const [left] = worklet.render(blocks(SR / 4));
      expect(hzOver(left, 480, 9600)).toBeCloseTo(hz(key), 0);
    }
  });

  it('A: a sample at another rate plays at its pitch (44.1 kHz into 48 kHz)', () => {
    const worklet = createOfflineWorklet(sampler, { sampleRate: SR, soundfiles: { [URL_ID]: sine(1, 44100) } });
    on(worklet, 'a', 69, 0);
    const [left] = worklet.render(blocks(SR / 4));
    expect(hzOver(left, 480, 9600)).toBeCloseTo(440, 0);
  });

  it('A: stops at the end of the sample while the key is held', () => {
    const worklet = createOfflineWorklet(sampler, { sampleRate: SR, soundfiles: { [URL_ID]: sine(0.1) } });
    on(worklet, 'a', 69, 0);
    const [left] = worklet.render(blocks(SR / 2));
    expect(peak(left, 0, 4000)).toBeGreaterThan(0.4);
    expect(peak(left, 5000, SR / 2)).toBe(0);
  });

  it('B: silent once the loader has put its own silence in (faustwasm never clears an empty soundfile)', () => {
    const worklet = createOfflineWorklet(sampler, { sampleRate: SR });
    postSample(worklet, { sampleRate: SR, audioBuffer: [new Float32Array(1)] });
    on(worklet, 'a', 69, 0);
    const [silent] = worklet.render(blocks(4800));
    expect(peak(silent, 0, 4800)).toBe(0);
  });

  it('B: keeps its sample through every lifecycle call faustwasm takes on the port', () => {
    for (const type of ['init', 'instanceInit', 'instanceClear', 'instanceConstants', 'instanceResetUserInterface']) {
      const worklet = createOfflineWorklet(sampler, { sampleRate: SR });
      postSample(worklet, sine(1));
      worklet.render(blocks(128));
      worklet.post({ type });
      on(worklet, 'a', 76, worklet.currentFrame);
      const [left] = worklet.render(blocks(SR / 4));
      expect(peak(left, 0, 4800), type).toBeGreaterThan(0.4);
      expect(hzOver(left, 480, 9600), type).toBeCloseTo(hz(76), 0);
    }
  });

  it('B: a sample posted after the node is built plays the same', () => {
    const worklet = createOfflineWorklet(sampler, { sampleRate: SR });
    postSample(worklet, { sampleRate: SR, audioBuffer: [new Float32Array(1)] });
    worklet.render(blocks(4800));
    postSample(worklet, sine(1));
    on(worklet, 'b', 76, worklet.currentFrame);
    const [left] = worklet.render(blocks(SR / 4));
    expect(peak(left, 0, 4800)).toBeGreaterThan(0.4);
    expect(hzOver(left, 480, 9600)).toBeCloseTo(hz(76), 0);
  });

  it('B: swaps the sample in a running node (a 44.1 kHz one after a 48 kHz one)', () => {
    const worklet = createOfflineWorklet(sampler, { sampleRate: SR });
    postSample(worklet, sine(1));
    on(worklet, 'a', 69, 0);
    worklet.render(blocks(4800));
    // A voice reading across the swap jumps to the new sample at the same frame: the loader releases
    // every note first (a real Sampler fades them), so here the old note ends before the swap.
    note(worklet, { op: 'allOff', time: worklet.currentFrame / SR });
    worklet.render(blocks(SR / 4));
    postSample(worklet, sine(1, 44100));
    on(worklet, 'b', 81, worklet.currentFrame);
    const [left] = worklet.render(blocks(SR / 4));
    expect(hzOver(left, 480, 9600)).toBeCloseTo(880, 0);
  });

  it('measures memory and load time for each path', () => {
    const rows: string[] = [];
    for (const seconds of [1, 10, 30]) {
      const data = sine(seconds);
      const sampleBytes = data.audioBuffer[0].length * 4;

      const t0 = performance.now();
      const a = createOfflineWorklet(sampler, { sampleRate: SR, soundfiles: { [URL_ID]: data } });
      const aMs = performance.now() - t0;
      const aMem = memoryOf(a);

      const t1 = performance.now();
      const b = createOfflineWorklet(sampler, { sampleRate: SR });
      const bBuildMs = performance.now() - t1;
      const bEmpty = memoryOf(b);
      const { ms: bPostMs } = postSample(b, data);
      const bMem = memoryOf(b);

      rows.push(`${seconds}s mono 48k (${(sampleBytes / 1e6).toFixed(2)} MB): `
        + `A build ${aMs.toFixed(1)} ms, wasm ${(aMem / 1e6).toFixed(2)} MB | `
        + `B build ${bBuildMs.toFixed(1)} ms + post ${bPostMs.toFixed(1)} ms, wasm empty ${(bEmpty / 1e6).toFixed(2)} → ${(bMem / 1e6).toFixed(2)} MB`);

      for (const worklet of [a, b]) {
        on(worklet, 'x', 69, worklet.currentFrame);
        const [left] = worklet.render(blocks(4800));
        expect(peak(left, 0, 4800)).toBeGreaterThan(0.4);
      }
    }
    console.info(`[sampler spike] memory and load\n${rows.join('\n')}`);
  });

  it('measures the cost per note voice against the test instrument (8 lanes, all held)', () => {
    const SECONDS = 10;
    const cost = (build: () => OfflineWorklet) => {
      const runs: number[] = [];
      for (let pass = 0; pass < 5; pass += 1) {
        const worklet = build();
        for (let k = 0; k < 8; k += 1) on(worklet, `k${k}`, 60 + k, 0);
        const before = process.cpuUsage();
        worklet.render(blocks(SR * SECONDS));
        const used = process.cpuUsage(before);
        runs.push(((used.user + used.system) / 1e6 / SECONDS) * 100);
      }
      runs.sort((a, b) => a - b);
      return { median: runs[2], min: runs[0], max: runs[4] };
    };
    const samplerCost = cost(() => createOfflineWorklet(sampler, { sampleRate: SR, soundfiles: { [URL_ID]: sine(30) } }));
    const testCost = cost(() => createOfflineWorklet(noteTest as FaustArtifact, { sampleRate: SR }));
    const line = (name: string, c: { median: number; min: number; max: number }) =>
      `${name}: ${c.median.toFixed(2)} % of a core (${c.min.toFixed(2)} … ${c.max.toFixed(2)}), ${(c.median / 8).toFixed(2)} %/voice`;
    console.info(`[sampler spike] cost, Node CPU time, 8 voices sounding\n${line('sampler', samplerCost)}\n${line('noteTest', testCost)}`);
    expect(samplerCost.median).toBeGreaterThan(0);
  }, 120000);
});
