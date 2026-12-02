// @vitest-environment node
/**
 * A real generator into a real synth: Ephemeris in front of Sheaf, composed as the edit runtime
 * composes a note head (`voiceProgram.ts`) and played through the committed worklet runtime with
 * nothing coming in but the transport. It must sound on its own, start and stop with the transport,
 * and the browser must be able to compile it: `predev` and `prebuild` emit the compiler, without
 * which the head never builds and the dimension keeps the synth alone, silent.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { buildVoiceProgram } from 'entangled-worlds-orbiters-shared/faust';
import { collectParamAddresses, type FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../src/audio/modules/engines/faust/musicalTime';
import { createOfflineWorklet, firstSound } from './offlineWorklet';

const SR = 48000;
/** The transport starts here: the sequencer's pattern tables are full by then. */
const START = 256;
/** 120 BPM: a sixteenth is 6 000 samples; the default pattern strikes every fourth step, half a step long. */
const STEP = 6000;

let head: FaustArtifact;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const generator = new fw.FaustMonoDspGenerator();
  const source = buildVoiceProgram({ voiceName: 'psVoice', slots: [
    { dspFileName: 'stepSequencer.dsp', notes: { kind: 'generator', lanesPerLane: 1 } },
    { dspFileName: 'subtractive.dsp', notes: { kind: 'instrument', polyphony: 8 } },
  ] });
  await generator.compile(new fw.FaustCompiler(libFaust), 'psVoice', source, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  head = {
    processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}, 300000);

const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: START, tempoBpm: 120, bar: { n: 4, d: 1 }, ...patch,
});
const loudest = (samples: Float32Array, from = 0, to = samples.length) => samples.subarray(from, to).reduce((max, s) => Math.max(max, Math.abs(s)), 0);
const blocks = (frames: number) => Math.ceil(frames / 128) * 128;

describe('Ephemeris → Sheaf', () => {
  it('sounds with the transport running and nothing coming in, from the first step', () => {
    const worklet = createOfflineWorklet(head, { sampleRate: SR });
    worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport() });
    const out = worklet.render(blocks(START + 8 * STEP))[0];
    expect(loudest(out)).toBeGreaterThan(0.01);
    const first = firstSound(out);
    expect(first).toBeGreaterThanOrEqual(START);
    expect(first).toBeLessThan(START + 128);
  }, 120000);

  it('stays silent while the transport is stopped, and falls silent after a Stop', () => {
    const stopped = createOfflineWorklet(head, { sampleRate: SR });
    stopped.post({ type: PS_TIME_MESSAGE_TYPE, message: transport({ running: false }) });
    expect(loudest(stopped.render(blocks(START + 8 * STEP))[0])).toBe(0);

    const worklet = createOfflineWorklet(head, { sampleRate: SR });
    worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport() });
    const stopAt = START + 2 * STEP;
    worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport({ epoch: 2, running: false, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.5, atFrame: stopAt }) });
    const out = worklet.render(blocks(START + 16 * STEP))[0];
    expect(loudest(out, START, stopAt)).toBeGreaterThan(0.01);
    // The release (200 ms by default) has run out well before here, and no step strikes again.
    expect(loudest(out, stopAt + SR / 2)).toBeLessThan(1e-4);
  }, 120000);
});

describe('the browser compiler a note head needs', () => {
  it('is emitted before every dev server and every build', () => {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
    expect(scripts.predev).toContain('faust-build.mjs --compiler-only');
    expect(scripts.prebuild).toContain('faust-build.mjs --compiler-only');
  });
});
