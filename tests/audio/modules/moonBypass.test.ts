// @vitest-environment node
/**
 * The effects with a `wetOnly` context control whose engaged side still holds the dry (the One
 * Reverb, Echo, Chorus, Flanger and Phaser, and the Waveshaper) on a
 * Moon, through their committed wasm: a bypass is never a cut. At Amount 0 the dry passes, the dry
 * leaves gradually over Amount's first 5 % as the effect comes in (not at a hard switch), moving the
 * slot between the World and a Moon inside that ramp doesn't move the sound, and going back to 0 from
 * an engaged Moon returns the dry. The per-effect files test the wet side of the send mode. The Pitch
 * shifter has no Amount (its gate is a 20 ms switch): its Moon bypass is in its own file. The Vibrato
 * holds no dry once engaged and carries no placement control: its neutral tests are its Moon's.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import ONE_REVERB from '../../../src/audio/modules/engines/faust/generated/oneReverb.js';
import ONE_ECHO from '../../../src/audio/modules/engines/faust/generated/oneEcho.js';
import ONE_CHORUS from '../../../src/audio/modules/engines/faust/generated/oneChorus.js';
import ONE_FLANGER from '../../../src/audio/modules/engines/faust/generated/oneFlanger.js';
import ONE_PHASER from '../../../src/audio/modules/engines/faust/generated/onePhaser.js';
import WAVESHAPER from '../../../src/audio/modules/engines/faust/generated/waveshaper.js';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../src/audio/modules/engines/faust/faustArtifact';

const SR = 48000;
const BLOCK = 128;

/** The unit, its artifact, and the sides its Amount has (the One effects are bipolar). */
const UNITS: ReadonlyArray<readonly [string, FaustArtifact, readonly number[]]> = [
  ['One Reverb', ONE_REVERB as FaustArtifact, [1, -1]],
  ['One Echo', ONE_ECHO as FaustArtifact, [1, -1]],
  ['One Chorus', ONE_CHORUS as FaustArtifact, [1, -1]],
  ['One Flanger', ONE_FLANGER as FaustArtifact, [1, -1]],
  ['One Phaser', ONE_PHASER as FaustArtifact, [1, -1]],
  ['Waveshaper', WAVESHAPER as FaustArtifact, [1]],
];

const compiled = new Map<FaustArtifact, { module: WebAssembly.Module; address: Record<string, string> }>();

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  for (const [, artifact] of UNITS) {
    const address: Record<string, string> = {};
    const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
      if (item.items) walk(item.items);
      else if (item.address) address[item.label] = item.address;
    });
    walk(artifact.dspMeta.ui);
    compiled.set(artifact, { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address });
  }
});

async function unit(artifact: FaustArtifact, values: Record<string, number> = {}) {
  const { module, address } = compiled.get(artifact)!;
  const processor = await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(SR, BLOCK, { module, json: JSON.stringify(artifact.dspMeta) });
  const set = (label: string, value: number) => processor.setParamValue(address[label], value);
  for (const [label, value] of Object.entries(values)) set(label, value);
  return {
    set,
    render: (left: Float32Array, right: Float32Array = left) =>
      (processor.render([Float32Array.from(left), Float32Array.from(right)], left.length) as Float32Array[])[0],
  };
}

const noise = (n: number, amp: number, seed = 1): Float32Array => {
  let s = seed;
  return Float32Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 4294967296 - 0.5) * 2 * amp;
  });
};
const sine = (hz: number, n: number, amp: number): Float32Array =>
  Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));
const rms = (x: Float32Array, from = 0): number => {
  let sum = 0;
  for (let i = from; i < x.length; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / (x.length - from));
};
const peak = (x: Float32Array, from = 0, to = x.length): number => {
  let p = 0;
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(x[i]));
  return p;
};
const db = (ratio: number): number => 20 * Math.log10(ratio);

/** How much of the dry the Moon takes out: rms(World − Moon) over the input's, settled. 0 … ~1. */
async function dryRemoved(artifact: FaustArtifact, amount: number): Promise<number> {
  const x = noise(SR, 0.3, 7);
  const world = await unit(artifact, { amount, wetOnly: 0 });
  const moon = await unit(artifact, { amount, wetOnly: 1 });
  const w = world.render(x);
  const m = moon.render(x);
  const diff = Float32Array.from(w, (v, i) => v - m[i]);
  return rms(diff, SR / 2) / rms(x, SR / 2);
}

describe.each(UNITS)('%s on a Moon', (_, artifact, sides) => {
  it('passes the input bit for bit at Amount 0', async () => {
    const x = noise(SR / 2, 0.3, 3);
    const u = await unit(artifact, { amount: 0, wetOnly: 1 });
    u.render(noise(SR / 10, 0.3, 9));
    expect(u.render(x)).toEqual(x);
  });

  it('takes the dry out gradually over the first 5 % of Amount, not at a switch', async () => {
    for (const sign of sides) {
      const taken: number[] = [];
      for (const pct of [0, 0.5, 1, 2, 3, 5, 8]) taken.push(await dryRemoved(artifact, sign * pct));
      expect(taken[0], `${sign * 0}`).toBeLessThan(1e-6);
      // Never going back, and on the way: a touch leaves most of the dry, the ramp is not a step.
      for (let i = 1; i < taken.length; i++) expect(taken[i], `side ${sign} step ${i}`).toBeGreaterThanOrEqual(taken[i - 1] - 0.02);
      expect(taken[2], `side ${sign} at 1 %`).toBeGreaterThan(0.08);
      expect(taken[2], `side ${sign} at 1 %`).toBeLessThan(0.7);
      expect(taken[3], `side ${sign} at 2 %`).toBeGreaterThan(taken[1]);
      // Once the effect is in, the dry is gone.
      expect(taken[6], `side ${sign} at 8 %`).toBeGreaterThan(0.85);
    }
  }, 120_000);

  it.each([[0, 1], [1, 0]])('moving the slot (wetOnly %i → %i) inside the ramp at a touch of Amount does not move the bass', async (from, to) => {
    const tone = sine(50, SR, 0.5);
    const u = await unit(artifact, { amount: 0.5, wetOnly: from });
    const before = u.render(tone);
    u.set('wetOnly', to);
    const after = u.render(tone);
    const w = Math.floor(SR * 0.02);
    const settled = after.subarray(after.length - SR / 10);
    // The two ends differ by the dry the Moon has taken out (a touch of it); what must not happen is
    // anything beyond them: the first 20 ms after the move near the settled level, and no overshoot.
    const jump = Math.abs(db(rms(after.subarray(0, w)) / rms(settled)));
    expect(jump, `${from} → ${to}`).toBeLessThan(1);
    const ceiling = Math.max(peak(before, before.length - SR / 10), peak(settled)) * 1.1;
    expect(peak(after, 0, SR / 10), `${from} → ${to}`).toBeLessThan(ceiling);
  }, 60_000);

  it('returns the dry when Amount goes back to 0 from an engaged Moon', async () => {
    const u = await unit(artifact, { amount: 60, wetOnly: 1 });
    u.render(noise(SR, 0.3, 5));
    u.set('amount', 0);
    const x = noise(SR * 2, 0.3, 6);
    const out = u.render(x);
    const tail = SR / 4;
    expect(Math.max(...Float32Array.from(out.subarray(out.length - tail), (v, i) => Math.abs(v - x[x.length - tail + i])))).toBeLessThan(1e-6);
  }, 60_000);
});
