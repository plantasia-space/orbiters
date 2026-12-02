// @vitest-environment node
/**
 * The play runtime: the rack composed into one program (`component()` per slot, each in its own
 * group), compiled the way `faustCompiler.ts` compiles it, and played through the committed worklet
 * runtime. The note layer has to find the lanes under the slot's group, and a chord still lands
 * each note on its own sample.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { buildVoiceProgram } from 'entangled-worlds-orbiters-shared/faust';
import { collectParamAddresses, type FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';
import { laneAddresses, NOTE_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { BLOCK, createOfflineWorklet, firstSound } from './offlineWorklet';

const SR = 48000;
let voice: FaustArtifact;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  // As the play runtime mounts them: the modules at the root, our libraries beside the standard ones.
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const source = buildVoiceProgram({
    voiceName: 'psVoice',
    slots: [{ dspFileName: 'noteTest.dsp' }, { dspFileName: 'faustTestGain.dsp' }],
  });
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(new fw.FaustCompiler(libFaust), 'psVoice', source, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  voice = {
    processorName: factory.shaKey,
    dspName: 'psVoice',
    dspMeta,
    paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'),
    sampleSize: 4,
  };
}, 60000);

describe('notes in the play runtime (a composed voice)', () => {
  it('finds the instrument\'s lanes inside its slot group', () => {
    const lanes = laneAddresses(voice.dspMeta.ui);
    expect(lanes).toHaveLength(8);
    expect(lanes?.[0].gate).toBe('/psVoice/s0/lanes/gate0');
  });

  it('plays a chord, each note on its own sample, through the effect after it', () => {
    const frames = [700, 701, 1500];
    const render = (count: number) => {
      const worklet = createOfflineWorklet(voice, { sampleRate: SR });
      frames.slice(0, count).forEach((frame, i) => worklet.post({
        type: NOTE_MESSAGE_TYPE, op: 'on', id: `n${i}`, pitch: 55 + 5 * i, velocity: 1, time: frame / SR, source: 'keys', dimension: 'I',
      }));
      return worklet.render(24 * BLOCK)[0];
    };
    for (let count = 1; count <= frames.length; count += 1) {
      const without = render(count - 1);
      expect(firstSound(render(count).map((sample, i) => sample - without[i]))).toBe(frames[count - 1]);
    }
  });
});
