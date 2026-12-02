// @vitest-environment node
/**
 * The Stereo widener, rendered through its committed wasm: neutral is bit-exact (the defaults, Dry/wet
 * 0 %, moves and back), Width 0 is L = R bit for bit, a mono input passes untouched (stays mono at its
 * level through Bass mono), the level is held
 * at every Width and correlation (and capped at +6 dB), Spread opens a mono sound to the correlation it
 * promises, Bass mono cuts the side's lows at 24 dB an octave without making anything up or moving a
 * panned part above the cut, no control
 * jumped in one block clicks, the readings report mid and side, and nothing goes non-finite. No call
 * out of wasm per sample. The filters' own responses are measured on the same source with the level
 * hold taken out (an impulse through the 0.1 s follower is not the filter). The screen follows the
 * design: the bypass, the state words, the waves only while a signal plays, the budget.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import STEREO_WIDENER from '../../../../src/audio/modules/engines/faust/generated/stereoWidener.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import stereoWidenerModule from '../../../../src/audio/modules/audio-effects/stereoWidener/latest';
import { bassText, heldReadings, imgState, dandelionScene, stereoWidenerScreen, unpack, wordOf, WAVE_LIFE } from '../../../../src/audio/modules/audio-effects/stereoWidener/v1/screen';
import { validateDefinition, type ParamValues } from '../../../../src/audio/modules/schema';
import { moonParams } from '../../../../src/audio/modules/sections';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { loadLibFaust } from '../../libFaust';

const SR = 48000;
const BLOCK = 128;
const sources = DSP_SOURCES as Record<string, string>;
const SOURCE = sources['stereoWidener.dsp'];

type Processor = { setParamValue(path: string, v: number): void; getParamValue(path: string): number; render(i: Float32Array[], n: number): Float32Array[] };
let compiled: { module: WebAssembly.Module; address: Record<string, string> };
let holdOff: { make: () => Promise<Processor>; address: Record<string, string> };

const addressesOf = (ui: readonly FaustUiItem[]): Record<string, string> => {
  const address: Record<string, string> = {};
  const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) address[item.label] = item.address;
  });
  walk(ui);
  return address;
};

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  const artifact = STEREO_WIDENER as FaustArtifact;
  compiled = { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address: addressesOf(artifact.dspMeta.ui) };
  // The same source with the level hold taken out: the filters' own responses (SPEC §3.2, §3.3).
  const variant = SOURCE.replace('g  = gain(mb, sb, db);', 'g  = 1;');
  expect(variant).not.toBe(SOURCE);
  const { compiler } = await compilerWithLibraries();
  const gen = new FaustWasm.FaustMonoDspGenerator();
  await gen.compile(compiler, 'stereoWidener', variant, '-ftz 2');
  const meta = gen.getMeta() as unknown as { ui: readonly FaustUiItem[] };
  holdOff = { make: async () => (await gen.createOfflineProcessor(SR, BLOCK)) as unknown as Processor, address: addressesOf(meta.ui) };
}, 60_000);

async function compilerWithLibraries() {
  const lib = await loadLibFaust(FaustWasm);
  for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
  return { lib, compiler: new FaustWasm.FaustCompiler(lib) };
}

async function unit(values: Readonly<Record<string, number | undefined>> = {}, hold = true) {
  const processor = hold
    ? (await new FaustWasm.FaustMonoDspGenerator()
      .createOfflineProcessor(SR, BLOCK, { module: compiled.module, json: JSON.stringify((STEREO_WIDENER as FaustArtifact).dspMeta) })) as unknown as Processor
    : await holdOff.make();
  const address = hold ? compiled.address : holdOff.address;
  // faustwasm writes an unknown path to memory offset 0: set only what the unit has.
  const set = (label: string, value: number) => {
    if (!address[label]) throw new Error(`no control ${label}`);
    processor.setParamValue(address[label], value);
  };
  for (const [label, value] of Object.entries(values)) if (value !== undefined) set(label, value);
  return {
    set,
    reading: (label: string) => processor.getParamValue(address[label]),
    render: (left: Float32Array, right: Float32Array = left) => processor.render([Float32Array.from(left), Float32Array.from(right)], left.length) as Float32Array[],
    /** Block by block, applying `events` (sample → values) at the block that holds them. */
    renderWith(left: Float32Array, right: Float32Array, events: readonly [number, Record<string, number>][] = []) {
      const out = [new Float32Array(left.length), new Float32Array(left.length)];
      for (let i = 0; i < left.length; i += BLOCK) {
        for (const [at, vals] of events) if (at >= i && at < i + BLOCK) for (const [k, v] of Object.entries(vals)) set(k, v);
        const [l, r] = this.render(left.subarray(i, i + BLOCK), right.subarray(i, i + BLOCK));
        out[0].set(l, i);
        out[1].set(r, i);
      }
      return out;
    },
  };
}

const seeded = (seed: number) => {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};
const noise = (n: number, peak = 0.25, seed = 1) => {
  const r = seeded(seed);
  return Float32Array.from({ length: n }, () => (r() * 2 - 1) * peak);
};
/** A stereo noise of correlation ρ: L = a + c·b, R = a − c·b (a, b independent). */
const corrNoise = (n: number, rho: number, seed = 3): [Float32Array, Float32Array] => {
  const a = noise(n, 0.25, seed);
  const b = noise(n, 0.25, seed + 1);
  const c = Math.sqrt((1 - rho) / (1 + rho));
  return [a.map((v, i) => v + c * b[i]), a.map((v, i) => v - c * b[i])];
};
const sine = (n: number, hz: number, amp = 0.5) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));
const sumSq = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return s;
};
const levelDb = (out: Float32Array[], ins: Float32Array[], from = SR / 2, to = out[0].length) =>
  10 * Math.log10((sumSq(out[0], from, to) + sumSq(out[1], from, to)) / (sumSq(ins[0], from, to) + sumSq(ins[1], from, to)));
const corrOf = (l: Float32Array, r: Float32Array, from = SR / 2) => {
  let lr = 0, ll = 0, rr = 0;
  for (let i = from; i < l.length; i++) { lr += l[i] * r[i]; ll += l[i] * l[i]; rr += r[i] * r[i]; }
  return lr / Math.sqrt(ll * rr);
};
const allFinite = (...xs: Float32Array[]) => xs.every((x) => x.every(Number.isFinite));
const noDenormal = (...xs: Float32Array[]) => xs.every((x) => x.every((v) => v === 0 || Math.abs(v) >= 1.1754944e-38));
const peakOf = (...xs: Float32Array[]) => xs.reduce((m, x) => x.reduce((a, v) => Math.max(a, Math.abs(v)), m), 0);
const bitExact = (a: Float32Array, b: Float32Array) => a.length === b.length && a.every((v, i) => v === b[i]);
/** The largest sample step over [from, to), either side. */
const steepest = (o: Float32Array[], from: number, to: number) => {
  let m = 0;
  for (let i = Math.max(1, from); i < to; i++) for (const c of o) m = Math.max(m, Math.abs(c[i] - c[i - 1]));
  return m;
};
/** One-pole filters, for the low-heavy wide mix and what lies above 1 kHz. */
const lowPass = (x: Float32Array, hz: number, gain = 1) => {
  const c = Math.exp((-2 * Math.PI * hz) / SR);
  let y = 0;
  return x.map((v) => (y = (1 - c) * v + c * y) * gain);
};
const highPass = (x: Float32Array, hz: number) => {
  const c = Math.exp((-2 * Math.PI * hz) / SR);
  let y = 0, px = 0;
  return x.map((v) => { y = c * (y + v - px); px = v; return y; });
};
/** The output's correlation by the model (SPEC §3.1): (Pm − w²·Ps) / (Pm + w²·Ps), Pm / Ps = (1 + ρ) / (1 − ρ). */
const corrModel = (rho: number, w: number) => { const q = (1 + rho) / (1 - rho); return (q - w * w) / (q + w * w); };

describe('the Stereo widener', () => {
  it('is a valid effect in the catalog, a position scene with no wet export and no context', () => {
    expect(validateDefinition(stereoWidenerModule).errors.map((e) => `${e.path}: ${e.message}`)).toEqual([]);
    expect(MODULE_CATALOG.get('ps.stereoWidener')?.kind).toBe('effect');
    const { manifest } = stereoWidenerModule;
    expect(manifest).toMatchObject({ type: 'Stereo widener', label: null, scene: 'position', version: '1.0.0' });
    expect('wetExport' in manifest).toBe(false);
    expect('context' in manifest).toBe(false);
    expect(moonParams(manifest)).toEqual({});
    expect(stereoWidenerModule.readings).toEqual(['imageIn', 'image', 'clock']);
    expect(SOURCE).toContain('declare version "1.0.0"');
  });

  it('Image (Width the hero, Spread, Bass mono) · Output (Dry/wet, Level), a bypass at load', () => {
    const { manifest } = stereoWidenerModule;
    expect(manifest.groups.map((group) => [group.id, group.params.map((param) => param.key)])).toEqual([
      ['image', ['width', 'spread', 'bassMono']],
      ['output', ['mix', 'trim']],
    ]);
    expect(manifest.groups[0].hero).toBe('width');
    const params = Object.fromEntries(manifest.groups.flatMap((group) => group.params).map((param) => [param.key, param]));
    expect(params.width).toMatchObject({ default: 100, min: 0, max: 200, unit: '%', knob: { marks: [100] }, mapping: { min: 40, equilibrium: 100, max: 180 } });
    expect(params.spread).toMatchObject({ default: 0, min: 0, max: 100, unit: '%', mapping: { min: 30, equilibrium: 0, max: 70 } });
    expect(params.bassMono).toMatchObject({ default: 20, min: 20, max: 500, unit: 'Hz', curve: 'exp', mapping: { min: 80, equilibrium: 20, max: 250, curveLow: 'exp', curveHigh: 'exp' } });
    expect(params.mix).toMatchObject({ default: 100 });
    for (const param of Object.values(params)) expect(param.description, param.key).toBeTruthy();
    expect([20, 120, 500].map(bassText)).toEqual(['Off', '120 Hz', '500 Hz']);
    expect(stereoWidenerModule.formats.width(150)).toBe('150 %');
  });

  it('makes no call out of wasm per sample (sqrt only as f32.sqrt)', async () => {
    const { lib, compiler } = await compilerWithLibraries();
    expect(compiler.generateAuxFiles('x', SOURCE, '-lang wast -ftz 2 -o /tmp/x.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/x.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
    expect(loop).toContain('f32.sqrt');
  }, 60_000);

  describe('neutral', () => {
    const left = noise(SR / 2, 0.9, 3);
    const right = noise(SR / 2, 0.3, 7);
    it.each([
      ['the defaults', {}],
      ['Width 100 %, Spread 0 %, Bass mono Off at Dry/wet 40 %', { mix: 40 }],
      ['Bass mono 20.3 Hz (still reads Off)', { bassMono: 20.3 }],
      ['Dry/wet 0 % at Width 200 %, Spread 100 %, Bass mono 300 Hz', { mix: 0, width: 200, spread: 100, bassMono: 300 }],
    ])('%s is exactly the input', async (_, values) => {
      const [l, r] = (await unit(values)).render(left, right);
      expect(bitExact(l, left)).toBe(true);
      expect(bitExact(r, right)).toBe(true);
    });

    it.each([
      ['Width 180 %, Spread 60 %, Bass mono 200 Hz and back', { width: 180, spread: 60, bassMono: 200 }, { width: 100, spread: 0, bassMono: 20 }],
      ['Level −6 dB and back', { trim: -6 }, { trim: 0 }],
    ])('%s: the input again, bit for bit, once settled', async (_, there, back) => {
      const u = await unit();
      u.render(left, right);
      for (const [k, v] of Object.entries(there)) u.set(k, v);
      u.render(left, right);
      for (const [k, v] of Object.entries(back)) u.set(k, v);
      u.render(left, right);
      const [l, r] = u.render(left, right);
      expect(bitExact(l, left)).toBe(true);
      expect(bitExact(r, right)).toBe(true);
    });

    it('Width 0 % is mono: L = R bit for bit, at any Spread and Bass mono', async () => {
      for (const values of [{ width: 0 }, { width: 0, spread: 100, bassMono: 300 }]) {
        const [l, r] = (await unit(values)).render(left, right);
        expect(bitExact(l, r)).toBe(true);
      }
    });

    it('a mono input passes untouched at any Width (Spread 0); with Bass mono it stays mono at its level', async () => {
      for (const values of [{ width: 0 }, { width: 50 }, { width: 150 }, { width: 200 }]) {
        const [l, r] = (await unit(values)).render(left);
        expect(bitExact(l, left)).toBe(true);
        expect(bitExact(r, left)).toBe(true);
      }
      // Bass mono's crossover is an all-pass on the mid: the phase turns near the cut, the level doesn't.
      const x = noise(SR * 2, 0.5, 23);
      const [l, r] = (await unit({ width: 200, bassMono: 300 })).render(x);
      expect(bitExact(l, r)).toBe(true);
      expect(Math.abs(levelDb([l, r], [x, x]))).toBeLessThan(0.05);
    });
  });

  describe('the level held', () => {
    const N = SR * 2;
    it.each([0.9, 0.5, 0, -0.3])('ρ %s: within ±0.1 dB at Width 0, 50, 150, 200 %, the correlation as the model says', async (rho) => {
      const ins = corrNoise(N, rho);
      for (const width of [0, 50, 150, 200]) {
        const out = (await unit({ width })).render(...ins);
        expect(Math.abs(levelDb(out, ins)), `Width ${width}`).toBeLessThan(0.1);
        expect(Math.abs(corrOf(out[0], out[1]) - corrModel(rho, width / 100)), `Width ${width}`).toBeLessThan(0.02);
      }
    });

    it('Spread opens a mono input to correlation (1 − k²) / (1 + k²) at the same level', async () => {
      const x = noise(N, 0.5, 5);
      for (const spread of [50, 100]) {
        const out = (await unit({ spread })).render(x);
        const k = spread / 100;
        expect(Math.abs(corrOf(out[0], out[1]) - (1 - k * k) / (1 + k * k)), `Spread ${spread}`).toBeLessThan(0.02);
        expect(Math.abs(levelDb(out, [x, x])), `Spread ${spread}`).toBeLessThan(0.1);
      }
    });

    it('steady: ±0.15 dB per 50 ms (ρ 0.5, Width 200 %); mono → wide settles within 0.5 dB by 0.3 s', async () => {
      const H = SR / 20;
      const steady = corrNoise(N, 0.5);
      const o = (await unit({ width: 200 })).render(...steady);
      for (let i = SR; i + H <= N; i += H) expect(Math.abs(levelDb(o, steady, i, i + H))).toBeLessThan(0.15);
      const mono = noise(N, 0.25, 9);
      const [a, b] = corrNoise(N, 0, 11);
      const ins: Float32Array[] = [mono.map((v, i) => (i < SR ? v : a[i])), mono.map((v, i) => (i < SR ? v : b[i]))];
      const out = (await unit({ width: 200 })).render(ins[0], ins[1]);
      for (let i = SR + 0.3 * SR; i + H <= N; i += H) expect(Math.abs(levelDb(out, ins, i, i + H))).toBeLessThan(0.5);
    });

    it('capped at +6 dB: nearly opposite sides at Width 0 come out −17 dB; a burst of pure side never spikes', async () => {
      const ins = corrNoise(N, -0.99);
      expect(Math.abs(levelDb((await unit({ width: 0 })).render(...ins), ins) + 17)).toBeLessThan(0.5);
      expect(Math.abs(levelDb((await unit({ width: 50 })).render(...ins), ins))).toBeLessThan(0.1);
      // Silence, a burst of pure side, then a stereo mix.
      const side = noise(N, 0.25, 13);
      const [a, b] = corrNoise(N, 0.5, 15);
      const l = side.map((v, i) => (i < SR / 4 ? 0 : i < SR / 2 ? v : a[i]));
      const r = side.map((v, i) => (i < SR / 4 ? 0 : i < SR / 2 ? -v : b[i]));
      const peak = peakOf(l, r);
      for (const values of [{ width: 0 }, { width: 50 }, { width: 200 }, { width: 50, spread: 100 }]) {
        const out = (await unit(values)).render(l, r);
        expect(peakOf(...out), JSON.stringify(values)).toBeLessThanOrEqual(2 * peak);
      }
    });

    it('Bass mono makes nothing up: above 1 kHz within ±0.2 dB of the input', async () => {
      const [a, b] = corrNoise(N, 0, 17);
      const ins = [lowPass(a, 150, 6).map((v, i) => v + 0.25 * a[i]), lowPass(b, 150, 6).map((v, i) => v + 0.25 * b[i])];
      const out = (await unit({ bassMono: 300 })).render(ins[0], ins[1]);
      expect(levelDb(out, ins)).toBeLessThan(-0.5);
      expect(Math.abs(levelDb(out.map((x) => highPass(x, 1000)), ins.map((x) => highPass(x, 1000))))).toBeLessThan(0.2);
    });
  });

  describe('the filters (the level hold taken out)', () => {
    it('Bass mono: SPEC §3.3\'s table within ±0.5 dB, and a panned part stays panned above the cut', async () => {
      const table: Record<number, number[]> = {
        // The side left by the Linkwitz-Riley crossover: −6 dB at the cut, 24 dB an octave under it.
        80: [-34.2, -12.4, -1.6, -0.1, 0.0, 0.0],
        120: [-48.2, -24.6, -6.0, -0.5, 0.0, 0.0],
        200: [-65.9, -41.9, -18.8, -3.4, -0.3, 0.0],
      };
      const N = SR * 2;
      const z = new Float32Array(N);
      for (const [cut, row] of Object.entries(table)) {
        for (const [j, hz] of [30, 60, 120, 240, 480, 1000].entries()) {
          const x = sine(N, hz);
          const out = (await unit({ bassMono: Number(cut) }, false)).render(x, z);
          let a = 0, b = 0, c = 0;
          for (let i = SR; i < N; i++) {
            const ph = (2 * Math.PI * hz * i) / SR;
            const s = (out[0][i] - out[1][i]) / 2;
            a += s * Math.sin(ph); b += s * Math.cos(ph); c += (x[i] / 2) * Math.sin(ph);
          }
          expect(Math.abs(20 * Math.log10(Math.hypot(a, b) / Math.abs(c)) - row[j]), `${cut} Hz cut at ${hz} Hz`).toBeLessThan(0.5);
        }
      }
      // A hard-left part an octave and two above a 250 Hz cut stays on the left: the mid turns with the
      // side (a high-pass on the side alone put it at about 0.78 / 0.63).
      for (const hz of [500, 1000]) {
        const out = (await unit({ bassMono: 250 }, false)).render(sine(N, hz), z);
        const right = 10 * Math.log10(sumSq(out[1], SR) / sumSq(out[0], SR));
        expect(right, `${hz} Hz`).toBeLessThan(hz === 500 ? -20 : -30);
      }
    });

    it('Spread 100 %: one side\'s third-octave colour ≤ 6 dB worst', async () => {
      const FFTN = 1 << 15;
      const x = new Float32Array(FFTN);
      x[256] = 1;
      const [l] = (await unit({ spread: 100 }, false)).render(x);
      // A plain DFT per band centre bin range would be slow: one radix-2 FFT.
      const re = Float64Array.from(l);
      const im = new Float64Array(FFTN);
      for (let i = 1, j = 0; i < FFTN; i++) {
        let bit = FFTN >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
      }
      for (let len = 2; len <= FFTN; len <<= 1) {
        const ang = (-2 * Math.PI) / len;
        for (let i = 0; i < FFTN; i += len) {
          for (let k = 0; k < len / 2; k++) {
            const c = Math.cos(ang * k), s = Math.sin(ang * k);
            const vr = re[i + k + len / 2] * c - im[i + k + len / 2] * s, vi = re[i + k + len / 2] * s + im[i + k + len / 2] * c;
            const ur = re[i + k], ui = im[i + k];
            re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
          }
        }
      }
      let worst = 0;
      for (let fc = 50; fc <= 16000; fc *= 2 ** (1 / 3)) {
        const lo = Math.round((fc * 2 ** (-1 / 6) * FFTN) / SR);
        const hi = Math.round((fc * 2 ** (1 / 6) * FFTN) / SR);
        let e = 0;
        for (let k = lo; k <= hi; k++) e += re[k] * re[k] + im[k] * im[k];
        worst = Math.max(worst, Math.abs(10 * Math.log10(e / (hi - lo + 1))));
      }
      expect(worst).toBeLessThan(6);
    });
  });

  it('no control jumped in one block clicks: within 1.1× the steady steepness', async () => {
    const N = SR * 4;
    const x = sine(N, 300);
    const z = new Float32Array(N);
    const jumps: [string, Record<string, number>, Record<string, number>][] = [
      ['Width 100 → 200', { width: 100 }, { width: 200 }],
      ['Width 200 → 0', { width: 200 }, { width: 0 }],
      ['Width 0 → 200', { width: 0 }, { width: 200 }],
      ['Width 200 → 100 (back to the bypass)', { width: 200 }, { width: 100 }],
      ['Width 0 → 100 (back to the bypass)', { width: 0 }, { width: 100 }],
      ['Spread 0 → 100', {}, { spread: 100 }],
      ['Spread 100 → 0', { spread: 100 }, { spread: 0 }],
      ['Bass mono Off → 500', {}, { bassMono: 500 }],
      ['Bass mono 500 → Off', { bassMono: 500 }, { bassMono: 20 }],
      ['Dry/wet 0 → 100 at Width 200', { width: 200, mix: 0 }, { mix: 100 }],
    ];
    for (const [name, a, b] of jumps) {
      const out = (await unit(a)).renderWith(x, z, [[2 * SR + 37, b]]);
      const ratio = steepest(out, 2 * SR - BLOCK, 3 * SR) / Math.max(steepest(out, SR, 2 * SR - BLOCK), steepest(out, 3 * SR, N));
      expect(ratio, name).toBeLessThanOrEqual(1.1);
    }
  });

  it('reads mid and side: a mono input has no side, a hard-left sine as much side as mid', async () => {
    const u = await unit({ width: 150, spread: 0 });
    u.render(noise(SR / 2, 0.5, 19));
    expect(unpack(u.reading('image')).side).toBe(0);
    expect(unpack(u.reading('imageIn')).side).toBe(0);
    expect(unpack(u.reading('image')).mid).toBeGreaterThan(0);
    const v = await unit();
    const x = sine(SR / 2, 300);
    v.render(x, new Float32Array(x.length));
    for (const label of ['imageIn', 'image']) {
      const { mid, side } = unpack(v.reading(label));
      expect(mid, label).toBe(side);
      expect(mid, label).toBe(5);
    }
  });

  it('never goes non-finite: a fresh unit without denormals, its states flushed to 0 after sound (within 3 s), every control at random', async () => {
    for (const values of [{}, { width: 200, spread: 100, bassMono: 500 }, { width: 0, bassMono: 20 }, { width: 50, spread: 30, bassMono: 80 }]) {
      const u = await unit(values);
      const out = u.render(noise(SR / 10, 0.5, 2), noise(SR / 10, 0.5, 4));
      expect(allFinite(...out) && noDenormal(...out), JSON.stringify(values)).toBe(true);
      // Silence after sound: the filters' and followers' states flush (-ftz 2) and the output is 0.
      const tail = u.render(new Float32Array(SR * 6));
      expect(allFinite(...tail)).toBe(true);
      // Under −600 dB after a second (Bass mono's crossover rings down to the flush threshold), 0 after three.
      expect(peakOf(...tail.map((x) => x.subarray(SR))), JSON.stringify(values)).toBeLessThan(1e-30);
      expect(tail.every((x) => x.subarray(3 * SR).every((v) => v === 0)), JSON.stringify(values)).toBe(true);
    }
    const u = await unit();
    const r = seeded(21);
    const l = noise(SR * 2, 0.5, 6);
    const rr = noise(SR * 2, 0.5, 8);
    for (let start = 0; start < l.length; start += BLOCK) {
      u.set('width', r() * 200); u.set('spread', r() * 100); u.set('bassMono', 20 + r() * 480);
      u.set('mix', r() * 100); u.set('trim', -24 + r() * 36);
      expect(allFinite(...u.render(l.subarray(start, start + BLOCK), rr.subarray(start, start + BLOCK)))).toBe(true);
    }
  });

  describe('the screen', () => {
    const scene = (values: ParamValues, readings: Record<string, number> | null = null, t: number | null = null, half = 0.83) =>
      dandelionScene(imgState(values, readings, t), half) as readonly Record<string, unknown>[];
    /** The waves: 15-point accent arcs. */
    const waves = (items: readonly Record<string, unknown>[]) => items.filter((x) => Array.isArray(x.pts) && (x.pts as unknown[]).length === 15 && x.ink === 'accent');
    const stereo = { imageIn: 10 * 32 + 6, image: 10 * 32 + 9 };

    it('the bypass: As is · 100 %, all muted, no waves even while a signal plays', () => {
      const screen = stereoWidenerScreen({});
      expect(screen.state).toBe('neutral');
      expect(screen.stateLabel).toBe('As is · 100 %');
      expect(screen.readouts?.map((r) => r.value)).toEqual(['100 %', 'in phase +0.50']);
      expect(waves(scene({}, stereo, 1.3))).toEqual([]);
      expect(scene({}, stereo, 1.3).every((x) => x.ink === 'muted' || x.ink === 'none')).toBe(true);
    });

    it('waves only while a signal plays: none at rest, none on silence', () => {
      const values = { width: 150 };
      expect(waves(scene(values))).toEqual([]);
      expect(waves(scene(values, { imageIn: 0, image: 0 }, 1.3))).toEqual([]);
      const live = waves(scene(values, stereo, 1.3));
      expect(live.length).toBeGreaterThan(0);
      expect(live.length).toBeLessThanOrEqual(Math.ceil(WAVE_LIFE / 0.8));
    });

    it('the state words and the readouts', () => {
      expect(wordOf(imgState({ width: 150 }))).toBe('Wide');
      expect(wordOf(imgState({ width: 50 }))).toBe('Narrow');
      expect(wordOf(imgState({ width: 97 }))).toBe('Narrow');
      expect(wordOf(imgState({ bassMono: 200 }))).toBe('Narrow');
      expect(wordOf(imgState({ width: 30, spread: 5 }))).toBe('Narrow');
      expect(wordOf(imgState({ bassMono: 20.3 }))).toBe('As is · 100 %');
      // A quiet stereo source whose side rounds to 0 is not taken for mono.
      expect(wordOf(imgState({ width: 150 }, { imageIn: 2 * 32, image: 2 * 32 }, 1))).toBe('Wide');
      expect(wordOf(imgState({ width: 0 }))).toBe('Mono');
      expect(wordOf(imgState({ width: 200, spread: 100 }))).toBe('Phasey');
      // A mono source (the input's side 0) with nothing to open it.
      expect(wordOf(imgState({ width: 150 }, { imageIn: 12 * 32, image: 12 * 32 }, 1))).toBe('Mono in · try Spread');
      expect(wordOf(imgState({ width: 150, spread: 50 }, { imageIn: 12 * 32, image: 12 * 32 + 6 }, 1))).toBe('Wide');
      const screen = stereoWidenerScreen({ width: 150, spread: 50, bassMono: 120 });
      expect(screen.readouts?.[0].value).toBe('150 % · Spread 50 %');
      expect(screen.readouts?.[1].value).toMatch(/^(in|out of) phase [+−]\d\.\d\d · mono under 120 Hz$/);
      // While it sounds, the correlation is the output's own: mid 10, side 10 → 0.00.
      expect(readoutLine(stereoWidenerScreen({ width: 150 }, { playing: true, readings: { imageIn: 10 * 32 + 6, image: 10 * 32 + 10 } }))).toBe('in phase 0.00');
    });

    it('eases the readings per panel and holds them through a quiet moment, so the seeds and waves don\'t jump', () => {
      const panel = {};
      const values = { width: 150 };
      // A steady stereo source: side / mid = 0.5.
      const first = imgState(values, { imageIn: 10 * 32 + 5, image: 10 * 32 + 7 }, 10, panel);
      // A note's release: the side rounds to 0 for one frame, then the source is quiet (mid 2).
      const blip = imgState(values, { imageIn: 6 * 32, image: 6 * 32 }, 10.03, panel);
      const gap = imgState(values, { imageIn: 2 * 32, image: 2 * 32 }, 10.06, panel);
      for (const s of [blip, gap]) {
        for (const [i, q] of s.pos.entries()) expect(Math.abs(q - first.pos[i]), `band ${i}`).toBeLessThan(0.15 * Math.abs(first.pos[i]) + 0.02);
        expect(s.live).toBe(true);
        expect(wordOf(s)).toBe('Wide');
      }
      // Silence: the waves run on briefly, then stop; a long pause starts again from the readings.
      expect(imgState(values, { imageIn: 0, image: 0 }, 10.5, panel).live).toBe(true);
      expect(imgState(values, { imageIn: 0, image: 0 }, 11.2, panel).live).toBe(false);
      // A truly mono source settles on exactly mono and says so.
      const mono = {};
      let s = imgState(values, { imageIn: 12 * 32, image: 12 * 32 }, 0, mono);
      for (let t = 0.03; t < 4; t += 0.03) s = imgState(values, { imageIn: 12 * 32, image: 12 * 32 }, t, mono);
      expect(wordOf(s)).toBe('Mono in · try Spread');
      // Without a panel, the readings as they are.
      expect(heldReadings(undefined, 0.3, 0.5, true, 1)).toEqual({ ratio: 0.3, corr: 0.5, heard: true });
    });

    it('Bass mono moves the leaf up the stem; Width the numeral', () => {
      const leafY = (values: ParamValues) => {
        const leaf = scene(values).find((x) => x.close === true) as { pts: [number, number][] };
        return leaf.pts[0][1];
      };
      expect(leafY({})).toBeLessThan(leafY({ bassMono: 120 }));
      expect(leafY({ bassMono: 120 })).toBeLessThan(leafY({ bassMono: 500 }));
    });

    it('stays within the budget (≤ 12 paths, ≤ 120 items) at its busiest, at every panel size', () => {
      const cases: ParamValues[] = [{ width: 150, bassMono: 120, spread: 100 }, { width: 200, spread: 100, bassMono: 500 }, {}, { width: 0 }];
      for (const values of cases) {
        for (const half of [0.6, 0.83, 1.05, 1.6]) {
          for (const t of [0.4, 1.3, 2.9]) {
            const items = scene(values, stereo, t, half);
            const paths = new Set(items.map((x) => JSON.stringify([x.ink, x.fill, x.w, x.op, x.fillOp, x.dash]))).size;
            expect(paths).toBeLessThanOrEqual(12);
            expect(items.length).toBeLessThanOrEqual(120);
          }
        }
      }
    });
  });
});

const readoutLine = (screen: ReturnType<typeof stereoWidenerScreen>) => screen.readouts?.[1].value;
