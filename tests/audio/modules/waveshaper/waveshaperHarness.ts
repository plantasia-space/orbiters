/**
 * What the Waveshaper's tests share beyond the Frequency shifter's harness: a windowed spectrum (the
 * aliasing and the decays), the worst component that is not a harmonic, a variant of a module's
 * source compiled on the spot, and the test signals the spec measured with.
 */
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { loadLibFaust } from '../../libFaust';
import { BLOCK, SR } from '../frequencyShifter/shifterHarness';

export * from '../frequencyShifter/shifterHarness';

const sources = DSP_SOURCES as Record<string, string>;
let compilerOnce: Promise<{ lib: InstanceType<typeof FaustWasm.LibFaust>; compiler: InstanceType<typeof FaustWasm.FaustCompiler> }> | null = null;
/** One libfaust per test file, with our libraries mounted. */
export function compilerWithLibraries() {
  compilerOnce ??= (async () => {
    const lib = await loadLibFaust(FaustWasm);
    for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
    return { lib, compiler: new FaustWasm.FaustCompiler(lib) };
  })();
  return compilerOnce;
}

/** A module's committed source with some parts replaced (each must be there), compiled as `name`. */
export async function compileVariant(file: string, swaps: readonly (readonly [string, string])[], name = 'variant') {
  const { compiler } = await compilerWithLibraries();
  let text = sources[file];
  for (const [from, to] of swaps) {
    if (!text.includes(from)) throw new Error(`${file} has no ${from}`);
    text = text.replace(from, to);
  }
  const generator = new FaustWasm.FaustMonoDspGenerator();
  await generator.compile(compiler, name, text, '-ftz 2');
  return generator;
}

/** An offline processor of a compiled variant: set controls by label, render stereo. */
export async function variantUnit(generator: Awaited<ReturnType<typeof compileVariant>>, values: Record<string, number> = {}, sampleRate = SR) {
  const processor = await generator.createOfflineProcessor(sampleRate, BLOCK);
  const set = (label: string, value: number) => processor.setParamValue(`/variant/${label}`, value);
  for (const [label, value] of Object.entries(values)) set(label, value);
  return {
    set,
    render: (l: Float32Array, r: Float32Array = l) => processor.render([Float32Array.from(l), Float32Array.from(r)], l.length) as Float32Array[],
  };
}

const FN = 32768;
/**
 * Amplitude per bin (a sine's peak), Blackman–Harris over `len` samples from `from`, zero-padded to
 * 32768. The bin width is `sampleRate` / 32768.
 */
export function spectrum(x: Float32Array, from: number, len = FN): Float64Array {
  const re = new Float64Array(FN);
  const im = new Float64Array(FN);
  let wsum = 0;
  for (let i = 0; i < len; i++) {
    const t = (2 * Math.PI * i) / (len - 1);
    const w = 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
    re[i] = x[from + i] * w;
    wsum += w;
  }
  for (let i = 1, j = 0; i < FN; i++) {
    let b = FN >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= FN; size <<= 1) {
    const a = (-2 * Math.PI) / size;
    const wr = Math.cos(a);
    const wi = Math.sin(a);
    for (let i = 0; i < FN; i += size) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < size / 2; k++) {
        const h = i + k + size / 2;
        const vr = re[h] * cr - im[h] * ci;
        const vi = re[h] * ci + im[h] * cr;
        re[h] = re[i + k] - vr; im[h] = im[i + k] - vi;
        re[i + k] += vr; im[i + k] += vi;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
  return Float64Array.from({ length: FN / 2 }, (_, k) => (2 * Math.hypot(re[k], im[k])) / wsum);
}
export const binHz = (sampleRate = SR) => sampleRate / FN;
/** The largest bin within `w` bins of `hz`. */
export function peakNear(sp: Float64Array, hz: number, sampleRate = SR, w = 4): number {
  const c = Math.round(hz / binHz(sampleRate));
  let m = 0;
  for (let k = Math.max(0, c - w); k <= Math.min(sp.length - 1, c + w); k++) m = Math.max(m, sp[k]);
  return m;
}
/** The largest component up to 20 kHz that is no harmonic of `f0` and no DC: the aliasing, as a peak. */
export function worstAlias(sp: Float64Array, f0: number, sampleRate = SR): number {
  const bw = binHz(sampleRate);
  const keep = new Set<number>();
  for (let k = 1; k * f0 < sampleRate / 2; k++) {
    const c = Math.round((k * f0) / bw);
    for (let d = -8; d <= 8; d++) keep.add(c + d);
  }
  for (let d = 0; d <= 8; d++) keep.add(d);
  let m = 0;
  for (let k = 0; k * bw <= 20000; k++) if (!keep.has(k)) m = Math.max(m, sp[k]);
  return m;
}
/** A frequency moved onto the spectrum's grid, so its harmonics fall on bins too. */
export const onBin = (hz: number, sampleRate = SR) => Math.round(hz / binHz(sampleRate)) * binHz(sampleRate);

export const tone = (n: number, hz: number, peak: number, sampleRate = SR, phase = 0) =>
  Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / sampleRate + phase));
/** A band-limited square: odd harmonics under 20 kHz. */
export const square = (n: number, hz: number, peak: number, sampleRate = SR) => Float32Array.from({ length: n }, (_, i) => {
  let v = 0;
  for (let k = 1; k * hz < 20000; k += 2) v += Math.sin((2 * Math.PI * k * hz * i) / sampleRate) / k;
  return (peak * v * 4) / Math.PI;
});
/** A note falling `dbPerSecond`. */
export const pluck = (n: number, hz: number, peak: number, dbPerSecond: number, sampleRate = SR) =>
  Float32Array.from({ length: n }, (_, i) => peak * 10 ** ((-dbPerSecond * i) / sampleRate / 20) * Math.sin((2 * Math.PI * hz * i) / sampleRate));
/** A drum loop stand-in: a pitch-dropping kick every 0.5 s and a noise snare between. */
export function drums(n: number, sampleRate = SR): Float32Array {
  let s = 11;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
  const beat = sampleRate / 2;
  return Float32Array.from({ length: n }, (_, i) => {
    const t = (i % beat) / sampleRate;
    const kick = 0.9 * Math.exp(-t * 12) * Math.sin(2 * Math.PI * (50 * t + 60 * (1 - Math.exp(-t * 30)) / 30));
    const u = ((i + beat / 2) % beat) / sampleRate;
    return kick + 0.5 * Math.exp(-u * 25) * rnd();
  });
}
/**
 * Pink noise as the spec's bench made it (Voss–McCartney, 8 rows) at an RMS level, dBFS: the level
 * table's peaks depend on the generator.
 */
export function vossPink(n: number, rmsDb: number, seed = 7): Float32Array {
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
  const rows = Array.from({ length: 8 }, rnd);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 8; k++) if ((i & ((1 << k) - 1)) === 0) rows[k] = rnd();
    out[i] = rows.reduce((a, b) => a + b, 0);
  }
  let e = 0;
  for (const v of out) e += v * v;
  const g = 10 ** (rmsDb / 20) / Math.sqrt(e / n);
  return out.map((v) => v * g);
}
/** The slow part of y − x (two one-poles at 20 Hz): an onset's thump, its peak. */
export function thump(y: Float32Array, x: Float32Array, sampleRate = SR): number {
  const a = Math.exp((-2 * Math.PI * 20) / sampleRate);
  let s1 = 0;
  let s2 = 0;
  let m = 0;
  for (let i = 0; i < y.length; i++) {
    s1 = (1 - a) * (y[i] - x[i]) + a * s1;
    s2 = (1 - a) * s1 + a * s2;
    m = Math.max(m, Math.abs(s2));
  }
  return m;
}
export const peakOf = (x: Float32Array, from = 0) => {
  let m = 0;
  for (let i = from; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  return m;
};
