/**
 * What the Frequency shifter's tests share: an offline unit from the committed wasm, test signals and
 * the measurements (a single-bin level, the largest step).
 */
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import type { FaustArtifact, FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';

export const SR = 48000;
export const BLOCK = 128;

/** A unit factory for a compiled artifact: set controls by label, render stereo blocks. */
export async function unitOf(module: WebAssembly.Module, artifact: FaustArtifact) {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  const address: Record<string, string> = {};
  const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) address[item.label] = item.address;
  });
  walk(artifact.dspMeta.ui);
  return async (values: Record<string, number> = {}, sampleRate = SR) => {
    const processor = await new FaustWasm.FaustMonoDspGenerator()
      .createOfflineProcessor(sampleRate, BLOCK, { module, json: JSON.stringify(artifact.dspMeta) });
    // faustwasm writes an unknown path to memory offset 0: only set what the unit has.
    const set = (label: string, value: number) => {
      if (!address[label]) throw new Error(`no control ${label}`);
      processor.setParamValue(address[label], value);
    };
    for (const [label, value] of Object.entries(values)) set(label, value);
    return {
      set,
      reading: (label: string) => processor.getParamValue(address[label]),
      render: (left: Float32Array, right: Float32Array = left) => processor.render([Float32Array.from(left), Float32Array.from(right)], left.length) as Float32Array[],
    };
  };
}
export type Unit = Awaited<ReturnType<Awaited<ReturnType<typeof unitOf>>>>;

export const seeded = (seed: number) => {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};
export const noise = (n: number, peak: number, seed = 1) => {
  const r = seeded(seed);
  return Float32Array.from({ length: n }, () => (r() * 2 - 1) * peak);
};
export const rms = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
export const db = (x: number) => 20 * Math.log10(x + 1e-20);
/** Pink noise (Paul Kellet's filter on a seeded white noise) at an RMS level, dBFS: a stand-in mix. */
export function pink(n: number, rmsDb: number, seed = 1): Float32Array {
  const white = seeded(seed);
  const b = [0, 0, 0, 0, 0, 0, 0];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const w = white() * 2 - 1;
    b[0] = 0.99886 * b[0] + w * 0.0555179; b[1] = 0.99332 * b[1] + w * 0.0750759; b[2] = 0.969 * b[2] + w * 0.153852;
    b[3] = 0.8665 * b[3] + w * 0.3104856; b[4] = 0.55 * b[4] + w * 0.5329522; b[5] = -0.7616 * b[5] - w * 0.016898;
    out[i] = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362;
    b[6] = w * 0.115926;
  }
  const k = 10 ** (rmsDb / 20) / rms(out);
  return out.map((v) => v * k);
}
export const sine = (n: number, hz: number, peak = 0.5, sampleRate = SR) =>
  Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / sampleRate));

/** One frequency's complex amplitude in x from sample `from`; `offset` is x's first sample's time, in samples. */
export function binAt(x: Float32Array, f: number, sampleRate: number, from: number, offset = 0): [number, number] {
  let re = 0;
  let im = 0;
  const n = x.length - from;
  for (let i = from; i < x.length; i++) {
    const w = (2 * Math.PI * f * (i + offset)) / sampleRate;
    re += x[i] * Math.cos(w);
    im += x[i] * Math.sin(w);
  }
  return [(2 * re) / n, (2 * im) / n];
}
/** One frequency's peak level in x from sample `from`. */
export const bin = (x: Float32Array, f: number, sampleRate: number, from: number) => Math.hypot(...binAt(x, f, sampleRate, from));

export const allFinite = (...xs: Float32Array[]) => xs.every((x) => x.every(Number.isFinite));
/** No subnormal sample: every value is 0 or at least float32's smallest normal. */
export const noDenormal = (...xs: Float32Array[]) => xs.every((x) => x.every((v) => v === 0 || Math.abs(v) >= 1.1754944e-38));
/** The largest sample-to-sample step. */
export const maxStep = (x: Float32Array) => {
  let m = 0;
  for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
  return m;
};

/** Render `input` block by block, calling `each(t)` (0 … 1) before every block. */
export function sweep(u: Unit, input: Float32Array, each: (t: number) => void): Float32Array[] {
  const outL = new Float32Array(input.length);
  const outR = new Float32Array(input.length);
  for (let start = 0; start < input.length; start += BLOCK) {
    each(start / input.length);
    const [l, r] = u.render(input.subarray(start, start + BLOCK));
    outL.set(l, start);
    outR.set(r, start);
  }
  return [outL, outR];
}
