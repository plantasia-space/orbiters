// @vitest-environment node
/**
 * A released head, as play mode downloads it: two programs, the note modules and the instrument,
 * played one after the other in one processor (the shared package's `exportHead`, `frontProcessor.ts`).
 *
 * The same chain composed as ONE program (what the Studio builds in the page) is the reference:
 * the two must put out the same samples, post the same notes, and answer at the same addresses, or a
 * released Orbiter would not sound as its author approved it.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES, FAUSTWASM_VERSION } from '../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import {
  buildHeadPrograms, buildVoiceProgram, exportHead, HEAD_PROGRAM_NAME, HEAVY_FUNCTION_BYTES, largestFunction,
  type HeadExport, type HeadExportTools, type VoiceSlot,
} from 'entangled-worlds-orbiters-shared/faust';
import { chainArtifacts, collectParamAddresses, decodeWasm, type FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';
import { COMPILE_OPTIONS } from '../../../src/audio/modules/engines/faust/faustCompiler';
import { SOURCES_FINGERPRINT } from '../../../src/audio/modules/engines/faust/generated/sources-fingerprint.js';
import { HEAD_RUNTIME_VERSION } from '../../../src/audio/modules/engines/faust/headRuntime';
import { NOTE_MESSAGE_TYPE, TAP_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../src/audio/modules/engines/faust/musicalTime';
import { shrinkWasm, SHRINK_VERSION } from '../../../scripts/shrinkWasm';
import { readReleasedPrograms, releasedHead, type ReleasedPrograms } from '../../../src/audio/modules/engines/faust/releasedPrograms';
import { BLOCK, createOfflineWorklet } from './offlineWorklet';

const SR = 48000;
const START = 256;

let tools: HeadExportTools;
/** The same chain as one program, as the page composes it: the reference. */
let whole: (slots: VoiceSlot[]) => Promise<FaustArtifact>;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const compiler = new fw.FaustCompiler(libFaust);
  const compile: HeadExportTools['compile'] = async (name, source) => {
    const generator = new fw.FaustMonoDspGenerator();
    await generator.compile(compiler, name, source, COMPILE_OPTIONS);
    const factory = generator.factory!;
    return { code: factory.code, json: factory.json, shaKey: factory.shaKey };
  };
  tools = {
    compile,
    shrink: shrinkWasm,
    stamp: { runtime: HEAD_RUNTIME_VERSION, faust: FAUSTWASM_VERSION, options: COMPILE_OPTIONS, shrink: SHRINK_VERSION, sources: SOURCES_FINGERPRINT },
  };
  whole = async (slots) => {
    const factory = await compile(HEAD_PROGRAM_NAME, buildVoiceProgram({ voiceName: HEAD_PROGRAM_NAME, slots }));
    const dspMeta = JSON.parse(factory.json);
    return {
      processorName: factory.shaKey, dspName: HEAD_PROGRAM_NAME, dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
      wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
    };
  };
}, 300000);

const arpeggiator: VoiceSlot = { dspFileName: 'arpeggiator.dsp', notes: { kind: 'generator', lanesPerLane: 1 } };
const sequencer: VoiceSlot = { dspFileName: 'stepSequencer.dsp', notes: { kind: 'generator', lanesPerLane: 1 } };
const instrument = (dspFileName: string, polyphony = 8): VoiceSlot => ({ dspFileName, notes: { kind: 'instrument', polyphony } });

const transport: TransportMessage = { epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: START, tempoBpm: 120, bar: { n: 4, d: 1 } };
const played = (head: HeadExport): FaustArtifact => (head.notes ? chainArtifacts(head.notes.artifact, head.instrument.artifact) : head.instrument.artifact);
const functionBytes = (artifact: FaustArtifact) => largestFunction(decodeWasm(artifact.wasmBase64!));

/**
 * Three held keys under a running transport, with a control of each program moved mid-block: what
 * comes out, and the notes the taps reported.
 */
function perform(artifact: FaustArtifact, moves: Array<[path: string, value: number, frame: number]>) {
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport });
  // Off the block grid on purpose: a lane write has to land on its own sample in both.
  [[60, 300], [64, 1001], [67, 5003]].forEach(([pitch, frame], index) => worklet.post({
    type: NOTE_MESSAGE_TYPE, op: 'on', id: `k${index}`, pitch, velocity: 0.8, time: frame / SR, source: 'keys', dimension: 'I',
  }));
  moves.forEach(([path, value, frame]) => worklet.post({ type: 'param', data: { path, value }, frame }));
  worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', id: 'k1', time: 30011 / SR });
  const out = worklet.render(400 * BLOCK);
  const taps = (worklet.processor.port as unknown as { sent: Array<{ type?: string }> }).sent.filter((message) => message?.type === TAP_MESSAGE_TYPE);
  return { out, taps };
}

const same = (a: Float32Array, b: Float32Array) => a.length === b.length && a.every((sample, i) => sample === b[i]);
const loudest = (samples: Float32Array) => samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);

describe('a head exported as two programs', () => {
  it('plays the same samples and reports the same notes as the one program the Studio composes', async () => {
    const slots = [arpeggiator, instrument('subtractive.dsp')];
    const one = await whole(slots);
    const two = played(await exportHead(slots, tools));

    // One program to everything outside the processor: every control of both, at the same addresses.
    expect([...two.paramAddresses].sort()).toEqual([...one.paramAddresses].sort());
    expect(two.dspMeta.inputs).toBe(0);
    expect(two.dspMeta.outputs).toBe(one.dspMeta.outputs);

    // A control of the note modules and one of the instrument, each moved inside a block.
    const front = one.paramAddresses.find((address) => /\/s0\/.*rate/i.test(address));
    const back = one.paramAddresses.find((address) => /\/s1\/.*cutoff/i.test(address));
    expect(front, 'an Arpeggiator rate control').toBeTruthy();
    expect(back, 'a Subtractive cutoff control').toBeTruthy();
    const range = (artifact: FaustArtifact, path: string) => {
      const walk = (items: FaustArtifact['dspMeta']['ui']): { min?: number; max?: number } | undefined => {
        for (const item of items) {
          if (item.address === path) return item;
          const inner = item.items && walk(item.items);
          if (inner) return inner;
        }
        return undefined;
      };
      const { min = 0, max = 1 } = walk(artifact.dspMeta.ui) ?? {};
      return [min + (max - min) * 0.25, min + (max - min) * 0.7];
    };
    const moves: Array<[string, number, number]> = [
      [front!, range(one, front!)[1], 12345],
      [back!, range(one, back!)[0], 20007],
      [back!, range(one, back!)[1], 40001],
    ];

    const reference = perform(one, moves);
    const exported = perform(two, moves);
    expect(loudest(reference.out[0])).toBeGreaterThan(0.01);
    reference.out.forEach((channel, c) => expect(same(exported.out[c], channel), `channel ${c}`).toBe(true));
    expect(reference.taps.length).toBeGreaterThan(4);
    expect(exported.taps).toEqual(reference.taps);

    // The moves were heard: without them the same performance differs.
    expect(same(perform(two, []).out[0], exported.out[0])).toBe(false);
  }, 300000);

  it('keeps each program smaller than the one it replaces, under the heavy line', async () => {
    const report: string[] = [];
    for (const [label, slots] of [
      ['Arpeggiator → Subtractive 8', [arpeggiator, instrument('subtractive.dsp')]],
      ['Arpeggiator → Analog 8', [arpeggiator, instrument('analog.dsp')]],
      ['Arpeggiator → Wavetable 8', [arpeggiator, instrument('wavetable.dsp')]],
    ] as Array<[string, VoiceSlot[]]>) {
      const one = await whole(slots);
      const head = await exportHead(slots, tools);
      const unsplit = functionBytes(one);
      report.push(`${label}: one program ${unsplit} B (shrunk ${largestFunction(shrinkWasm(decodeWasm(one.wasmBase64!)))} B); notes ${head.notes!.largestFunction} B, instrument ${head.instrument.largestFunction} B`);
      expect([...played(head).paramAddresses].sort(), `${label}: addresses`).toEqual([...one.paramAddresses].sort());
      expect(head.notes!.largestFunction).toBeLessThan(unsplit);
      expect(head.instrument.largestFunction).toBeLessThan(unsplit);
      expect(head.instrument.largestFunction).toBe(functionBytes(head.instrument.artifact));
      expect(head.notes!.heavy).toBe(false);
      expect(head.instrument.heavy).toBe(head.instrument.largestFunction > HEAVY_FUNCTION_BYTES);
      expect(head.stamp.runtime).toBe(HEAD_RUNTIME_VERSION);
    }
    console.info(`[headExport] largest function per program\n  ${report.join('\n  ')}`);
  }, 600000);

  it('shares an instrument between heads, and keeps one program for an instrument alone', () => {
    const behindArp = buildHeadPrograms([arpeggiator, instrument('subtractive.dsp')]);
    const behindSequencer = buildHeadPrograms([sequencer, instrument('subtractive.dsp')]);
    // The instrument's program depends on the instrument, its lanes and its place: not on what is in front.
    expect(behindSequencer.instrument).toEqual(behindArp.instrument);
    expect(behindSequencer.notes!.key).not.toBe(behindArp.notes!.key);
    expect(buildHeadPrograms([arpeggiator, instrument('subtractive.dsp', 6)]).instrument.key).not.toBe(behindArp.instrument.key);

    const alone = buildHeadPrograms([instrument('subtractive.dsp')]);
    expect(alone.notes).toBeNull();
    expect(alone.instrument.key).not.toBe(behindArp.instrument.key);
    expect(alone.instrument.source).toBe(buildVoiceProgram({ voiceName: HEAD_PROGRAM_NAME, slots: [instrument('subtractive.dsp')] }));
  });
});

describe("a release's programs in play mode", () => {
  const address = (sources: string, key: string) => `https://programs.test/${sources}/${key}.json`;
  /** What the server filed at release, and a `fetch` over it that counts its downloads. */
  async function release(slots: VoiceSlot[]) {
    const head = await exportHead(slots, tools);
    const files = new Map<string, string>();
    for (const part of [head.notes, head.instrument]) if (part) files.set(address(head.stamp.sources, part.key), JSON.stringify(part.artifact));
    const asked: string[] = [];
    const load = (async (url: string) => {
      asked.push(url);
      const body = files.get(url);
      return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => JSON.parse(body!) };
    }) as unknown as typeof fetch;
    const programs: ReleasedPrograms = {
      runtime: head.stamp.runtime, sources: head.stamp.sources,
      heads: { I: { notes: head.notes?.key ?? null, instrument: head.instrument.key, heavy: head.instrument.heavy } },
    };
    return { head, programs, load, asked, files };
  }

  it('plays the programs the release names for this shape, as they were filed', async () => {
    const slots = [arpeggiator, instrument('subtractive.dsp')];
    const { head, programs, load, asked } = await release(slots);
    const fromRelease = await releasedHead(readReleasedPrograms(JSON.parse(JSON.stringify(programs))), slots, { address, load });
    expect(fromRelease).not.toBeNull();
    expect(asked).toHaveLength(2);
    const filed = perform(played(head), []);
    perform(fromRelease!, []).out.forEach((channel, c) => expect(same(channel, filed.out[c]), `channel ${c}`).toBe(true));
  }, 300000);

  it('builds the head here when the release has no program that fits', async () => {
    const slots = [arpeggiator, instrument('subtractive.dsp')];
    const { programs, load, asked, files } = await release(slots);
    // Another shape than the one released: nothing is downloaded.
    expect(await releasedHead(programs, [sequencer, instrument('subtractive.dsp')], { address, load })).toBeNull();
    expect(await releasedHead(programs, [arpeggiator, instrument('subtractive.dsp', 6)], { address, load })).toBeNull();
    // Built for another runtime than the app's.
    expect(await releasedHead({ ...programs, runtime: HEAD_RUNTIME_VERSION + 1 }, slots, { address, load })).toBeNull();
    expect(await releasedHead(null, slots, { address, load })).toBeNull();
    expect(asked).toEqual([]);
    // A program that did not arrive: no head from the release, and the next ask tries again.
    const other = (sources: string, key: string) => `https://elsewhere.test/${sources}/${key}.json`;
    expect(await releasedHead(programs, slots, { address: other, load })).toBeNull();
    expect(await releasedHead(programs, slots, { address: other, load })).toBeNull();
    expect(asked.filter((url) => url.startsWith('https://elsewhere.test/'))).toHaveLength(2);
    expect(files.size).toBe(2);
    // What a release carries is read strictly: anything else is no programs.
    expect(readReleasedPrograms({ runtime: 1, sources: '../x', heads: programs.heads })).toBeNull();
    expect(readReleasedPrograms({ runtime: 1, sources: 'abc', heads: { I: { instrument: 3 } } })).toBeNull();
  }, 300000);
});
