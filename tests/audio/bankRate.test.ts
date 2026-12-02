// @vitest-environment node
/**
 * A fast LFO of the bank on a sound, the way it reaches one: a module parameter's own LFO input, the
 * LFO computed in the audio every sample (`ps_synth.lib`). Measured on the committed wasm of the Tremolo
 * (a level) and the Multimode Filter (a cutoff), LFO 1 X free at 15 Hz: the level and the cutoff follow
 * the ideal curve, at full depth, with no step. Beside it, the values path an axis carries (values at
 * the frame rate, smoothed by the module's control smoother) at the same rate: it keeps about a third
 * of the depth. That is why a fast LFO for a sound is picked in the module's own LFO input, and an axis
 * carries values (its mapped sounds move cleanly up to about 2 Hz).
 */
import { describe, it, expect } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import TREMOLO from '../../src/audio/modules/engines/faust/generated/tremolo.js';
import MULTIMODE from '../../src/audio/modules/engines/faust/generated/multimodeFilter.js';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../src/audio/modules/engines/faust/faustArtifact';

const SR = 48000;
const BLOCK = 128;
const HZ = 15;
/** LFO 1 X free at 15 Hz, a sine at full Depth, as the unit's bank controls take it. */
const FAST = { psLfoSync0: 0, psLfoHz0: HZ, psLfoShape0: 0, psLfoDepth0: 1 };

async function unit(artifact: FaustArtifact, values: Record<string, number>) {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  const address: Record<string, string> = {};
  const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) address[item.label] = item.address;
  });
  walk(artifact.dspMeta.ui);
  const module = await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64'));
  const processor = await new FaustWasm.FaustMonoDspGenerator().createOfflineProcessor(SR, BLOCK, { module, json: JSON.stringify(artifact.dspMeta) });
  for (const [label, value] of Object.entries(values)) {
    if (!address[label]) throw new Error(`no control ${label}`);
    processor!.setParamValue(address[label], value);
  }
  return { processor: processor!, address };
}

/** The 15 Hz sine (and its offset) closest to `y` sampled at `t` (seconds): its amplitude, and the worst distance from it. */
function fit(t: readonly number[], y: readonly number[]): { amplitude: number; residual: number } {
  // Least squares on [1, sin, cos]: the normal equations, 3 × 3.
  const rows = t.map((s) => [1, Math.sin(2 * Math.PI * HZ * s), Math.cos(2 * Math.PI * HZ * s)]);
  const A = [0, 1, 2].map((i) => [0, 1, 2].map((j) => rows.reduce((sum, r) => sum + r[i] * r[j], 0)));
  const b = [0, 1, 2].map((i) => rows.reduce((sum, r, n) => sum + r[i] * y[n], 0));
  // Gaussian elimination.
  for (let i = 0; i < 3; i++) {
    for (let k = i + 1; k < 3; k++) {
      const f = A[k][i] / A[i][i];
      for (let j = i; j < 3; j++) A[k][j] -= f * A[i][j];
      b[k] -= f * b[i];
    }
  }
  const x = [0, 0, 0];
  for (let i = 2; i >= 0; i--) x[i] = (b[i] - [0, 1, 2].slice(i + 1).reduce((sum, j) => sum + A[i][j] * x[j], 0)) / A[i][i];
  const residual = rows.reduce((worst, r, n) => Math.max(worst, Math.abs(r[0] * x[0] + r[1] * x[1] + r[2] * x[2] - y[n])), 0);
  return { amplitude: Math.hypot(x[1], x[2]), residual };
}

/**
 * The values path at `hz`: a sine written as values at `rate` a second (an axis's frame loop), then a
 * module's control smoother (`psmb.smoo`, pole 1 − 44.1 / SR, ≈ 23 ms). Its depth kept (0 … 1).
 */
function valuesPath(hz: number, rate: number): number {
  const pole = 1 - 44.1 / SR;
  let y = 0;
  let peak = 0;
  for (let n = 0; n < 2 * SR; n++) {
    const held = Math.sin(2 * Math.PI * hz * Math.floor((n * rate) / SR) / rate);
    y = pole * y + (1 - pole) * held;
    if (n > SR) peak = Math.max(peak, Math.abs(y));
  }
  return peak;
}

describe('a fast bank LFO on a sound, computed in the audio', () => {
  it('the Tremolo\'s level at 15 Hz: the ideal curve at full depth, no step past the sine\'s own slope', async () => {
    const { processor } = await unit(TREMOLO as FaustArtifact, { ...FAST, depth: 50, mix: 100, lfoOn: 1 });
    // A steady input: the output is the gain, 1 − ½·(1 + LFO)/2, a 0.25 swing around 0.75.
    const dc = new Float32Array(SR).fill(1);
    const [gain] = processor.render([dc, dc.slice()], SR) as Float32Array[];
    const from = SR / 2;
    const t = Array.from({ length: SR - from }, (_, i) => (from + i) / SR);
    const { amplitude, residual } = fit(t, Array.from(gain.subarray(from)));
    expect(amplitude / 0.25).toBeGreaterThan(0.999);
    expect(amplitude / 0.25).toBeLessThan(1.001);
    // Off the ideal curve by no more than the sine table's reading (2π/2048 of the swing).
    expect(residual).toBeLessThan(0.25 * (2 * Math.PI) / 2048);
    let step = 0;
    for (let i = from + 1; i < SR; i++) step = Math.max(step, Math.abs(gain[i] - gain[i - 1]));
    expect(step).toBeLessThan((2 * Math.PI * HZ * 0.25 * 1.01) / SR);
  }, 60_000);

  it('the Multimode Filter\'s cutoff at 15 Hz: one octave each way, on the ideal curve, at every block', async () => {
    const { processor, address } = await unit(MULTIMODE as FaustArtifact, { ...FAST, cutoff: 1000, lfoOn: 1, lfoAmount: 2, envEnabled: 0 });
    const silence = new Float32Array(BLOCK);
    const t: number[] = [];
    const oct: number[] = [];
    for (let start = 0; start < SR; start += BLOCK) {
      processor.render([silence, silence], BLOCK);
      // `cutoffNow`: the cutoff at the block's last sample, in hundredths of an octave above 20 Hz.
      const packed = processor.getParamValue(address.cutoffNow);
      if (start >= SR / 2) {
        t.push((start + BLOCK - 1) / SR);
        oct.push(Math.floor(packed / 1024) / 100);
      }
    }
    const { amplitude, residual } = fit(t, oct);
    expect(amplitude).toBeGreaterThan(0.99);
    expect(amplitude).toBeLessThan(1.01);
    // The reading is rounded to a hundredth of an octave.
    expect(residual).toBeLessThan(0.0075);
  }, 60_000);

  it('the values path at the same rate (an axis): a third of the depth at 15 Hz, and nothing lost up to about 2 Hz', () => {
    expect(valuesPath(15, 60)).toBeLessThan(0.45);
    expect(valuesPath(2, 60)).toBeGreaterThan(0.95);
  });
});
