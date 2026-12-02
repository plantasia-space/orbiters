// @vitest-environment node
/**
 * `nt.hz`: a key's frequency from a table filled when the unit starts, so an instrument fed by a
 * generator (lanes that change per sample) does no `pow` per sample. It must give exactly what the
 * equal-tempered formula gives, and clamp keys outside the MIDI range to its ends.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../libFaust';
import { DSP_SOURCES, DSP_LIBRARIES } from '../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';
import { createOfflineWorklet } from './offlineWorklet';

const KEYS = [0, 21, 60, 69, 108, 127, -5, 200];
let artifact: FaustArtifact;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(new fw.FaustCompiler(libFaust), 'hz', `import("stdfaust.lib"); nt = library("ps_notes.lib");
process = ${KEYS.map((k) => `nt.hz(${k})`).join(', ')};`, '-I /');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  artifact = {
    processorName: factory.shaKey, dspName: 'hz', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}, 120000);

const equalTempered = (k: number) => 440 * 2 ** ((k - 69) / 12);

describe('nt.hz', () => {
  it('gives the equal-tempered frequency of every key, and clamps outside 0 … 127', () => {
    const out = createOfflineWorklet(artifact).render(128);
    KEYS.forEach((k, i) => {
      const expected = equalTempered(Math.max(0, Math.min(127, k)));
      expect(out[i][0], `key ${k}`).toBeCloseTo(expected, expected > 1000 ? 1 : 3);
      expect(out[i][127], `key ${k}, later`).toBe(out[i][0]);
    });
  });
});
