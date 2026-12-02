// @vitest-environment node
/**
 * The Star's main effects, rendered through their committed wasm: Compressor and Saturator.
 * Neutral is the input bit for bit, the manifests are valid and match the compiled controls, and
 * each does what its SPEC says (ps-fe/planning/audio-modules/audio-effects/{compressor,saturator}).
 */
import type { ModuleScreenSlider } from 'plantasia.space-design/react/module-components';
import { describe, it, expect, beforeAll } from 'vitest';
import type { FaustMonoDspGenerator as FaustMonoDspGeneratorClass } from '@grame/faustwasm/dist/esm/index.js';

import COMPRESSOR from '../../../src/audio/modules/engines/faust/generated/compressor.js';
import SATURATOR from '../../../src/audio/modules/engines/faust/generated/saturator.js';
import compressorModule, { COMPRESSOR_MANIFEST } from '../../../src/audio/modules/audio-effects/compressor/latest';
import saturatorModule, { SATURATOR_MANIFEST } from '../../../src/audio/modules/audio-effects/saturator/latest';
import { compressorScreen, gainDb, unpackLevels } from '../../../src/audio/modules/audio-effects/compressor/v1/screen';
import { bendWave, saturatorScreen } from '../../../src/audio/modules/audio-effects/saturator/v1/screen';
import { enumOptions, listParams, validateDefinition, type ModuleManifest } from '../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../src/audio/modules/engines/faust/faustArtifact';

const SAMPLE_RATE = 48000;
const SETTLE = SAMPLE_RATE / 2;
const MEASURE = SAMPLE_RATE / 4;
/** A split point on a 128-sample block edge: a render that ends mid-block pads it, and the next one starts a block late. */
const HALF = 128 * 187;

let FaustMonoDspGenerator: typeof FaustMonoDspGeneratorClass;
const compiled = new Map<FaustArtifact, { module: WebAssembly.Module; address: Record<string, string> }>();

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  ({ FaustMonoDspGenerator } = await import('@grame/faustwasm/dist/esm/index.js'));
  for (const artifact of [COMPRESSOR, SATURATOR] as FaustArtifact[]) {
    const address: Record<string, string> = {};
    const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
      if (item.items) walk(item.items);
      else if (item.address) address[item.label] = item.address;
    });
    walk(artifact.dspMeta.ui);
    compiled.set(artifact, { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address });
  }
});

type Params = Record<string, number | string>;

/** The value a unit is sent for a stored value: an enum's option index. */
function sent(manifest: ModuleManifest, key: string, value: number | string): number {
  if (typeof value === 'number') return value;
  return enumOptions(manifest, key).findIndex((option) => option.value === value);
}

async function processor(artifact: FaustArtifact, manifest: ModuleManifest, params: Params = {}) {
  const { module, address } = compiled.get(artifact)!;
  const unit = await new FaustMonoDspGenerator()
    .createOfflineProcessor(SAMPLE_RATE, 128, { module, json: JSON.stringify(artifact.dspMeta) });
  const defaults = Object.fromEntries(listParams(manifest).map(({ param }) => [param.key, param.default as number | string]));
  const set = (values: Params) => {
    for (const [key, value] of Object.entries(values)) {
      expect(address[key], `no compiled control for ${key}`).toBeDefined();
      unit.setParamValue(address[key], sent(manifest, key, value));
    }
  };
  set({ ...defaults, ...params });
  const read = (label: string) => unit.getParamValue(address[label]);
  return { unit, set, read };
}

async function render(artifact: FaustArtifact, manifest: ModuleManifest, input: Float32Array | [Float32Array, Float32Array], params: Params = {}) {
  const [l, r] = Array.isArray(input) ? input : [input, input];
  const { unit, read } = await processor(artifact, manifest, params);
  const out = unit.render([Float32Array.from(l), Float32Array.from(r)], l.length);
  return Object.assign(out, { read });
}

const sine = (hz: number, n: number, peak: number) => Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE));
/** A square wave: its level is the same on every sample, so a peak detector reads it steadily. */
const square = (hz: number, n: number, peak: number) => Float32Array.from({ length: n }, (_, i) => (Math.sin((2 * Math.PI * hz * (i + 0.5)) / SAMPLE_RATE) >= 0 ? peak : -peak));
function noise(n: number, peak: number, seed: number): Float32Array {
  let s = seed;
  return Float32Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return peak * ((s / 4294967296) * 2 - 1);
  });
}
/** Pink noise (Paul Kellet's filter) at −18 dBFS RMS: the loudness reference of the Saturator's spec. */
function pink(n: number, seed: number): Float32Array {
  const white = noise(n, 1, seed);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  const out = Float32Array.from(white, (x) => {
    b0 = 0.99886 * b0 + x * 0.0555179; b1 = 0.99332 * b1 + x * 0.0750759; b2 = 0.969 * b2 + x * 0.153852;
    b3 = 0.8665 * b3 + x * 0.3104856; b4 = 0.55 * b4 + x * 0.5329522; b5 = -0.7616 * b5 - x * 0.016898;
    const y = b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362;
    b6 = x * 0.115926;
    return y;
  });
  const gain = 10 ** (-18 / 20) / rms(out);
  return out.map((v) => v * gain);
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const db = (x: number) => 20 * Math.log10(x);
const mean = (x: Float32Array) => x.reduce((sum, v) => sum + v, 0) / x.length;
const maxStep = (x: Float32Array) => x.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - x[i - 1])) : m), 0);
const same = (a: Float32Array, b: Float32Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The level of harmonic k of f0 in x, relative to the fundamental (dB), by projection. */
function harmonicDb(x: Float32Array, f0: number, k: number): number {
  const at = (h: number) => {
    let re = 0;
    let im = 0;
    for (let i = 0; i < x.length; i++) {
      const w = (2 * Math.PI * h * f0 * i) / SAMPLE_RATE;
      re += x[i] * Math.cos(w);
      im += x[i] * Math.sin(w);
    }
    return Math.hypot(re, im);
  };
  return db(at(k) / at(1));
}

describe('the main effects', () => {
  it.each([
    ['Compressor', compressorModule],
    ['Saturator', saturatorModule],
  ])('%s is a valid effect in the catalog', (_, definition) => {
    expect(validateDefinition(definition).errors).toEqual([]);
    expect(MODULE_CATALOG.get(definition.id)?.kind).toBe('effect');
  });
});

describe('Compressor', () => {
  const C = (input: Float32Array | [Float32Array, Float32Array], params: Params = {}) => render(COMPRESSOR, COMPRESSOR_MANIFEST, input, params);
  /** The settled level change, dB, of a 997 Hz sine (or square) through the module, and the reading at the end. */
  async function gain(peak: number, params: Params, wave = sine) {
    const input = wave(997, SETTLE + MEASURE, peak);
    const out = await C(input, params);
    return { db: db(rms(out[0].subarray(SETTLE)) / rms(input.subarray(SETTLE))), reduction: out.read('gainReduction') };
  }

  it('is the input, bit for bit, at 1:1 with no makeup, whatever the threshold, knee and side-chain high-pass', async () => {
    const l = noise(8192, 0.9, 1);
    const r = noise(8192, 0.4, 2);
    for (const params of [{}, { threshold: -60, knee: 24, sidechainHp: 300, attack: 0.1 }, { threshold: 0, knee: 0 }] as Params[]) {
      const [left, right] = await C([l, r], { ratio: 1, makeup: 0, ...params });
      expect(same(left, l) && same(right, r)).toBe(true);
    }
  });

  it('loads as a bypass: its defaults pass the input bit for bit', async () => {
    const l = noise(8192, 0.9, 11);
    const r = noise(8192, 0.4, 12);
    const [left, right] = await C([l, r]);
    expect(same(left, l) && same(right, r)).toBe(true);
  });

  it('is the input again, bit for bit, once a reduction has released after going back to 1:1', async () => {
    const n = SAMPLE_RATE * 5;
    const l = noise(n, 0.9, 3);
    const r = noise(n, 0.9, 4);
    const { unit, set } = await processor(COMPRESSOR, COMPRESSOR_MANIFEST, { ratio: 4, threshold: -30 });
    unit.render([l.subarray(0, SAMPLE_RATE), r.subarray(0, SAMPLE_RATE)], SAMPLE_RATE);
    set({ ratio: 1 });
    const [left, right] = unit.render([l.subarray(SAMPLE_RATE), r.subarray(SAMPLE_RATE)], n - SAMPLE_RATE);
    // The last second: the 180 ms release has let go to within 1e-4 dB (about 2.1 s).
    const tail = n - 2 * SAMPLE_RATE;
    expect(same(left.subarray(tail), l.subarray(SAMPLE_RATE + tail))).toBe(true);
    expect(same(right.subarray(tail), r.subarray(SAMPLE_RATE + tail))).toBe(true);
  });

  it('is the dry input, bit for bit, at Dry/wet 0 % and Level 0 dB', async () => {
    const l = noise(8192, 0.9, 5);
    const [left] = await C(l, { mix: 0 });
    expect(same(left, l)).toBe(true);
  });

  it('leaves a signal under the threshold alone, then adds its makeup', async () => {
    expect((await gain(0.01, { threshold: -18, makeup: 0 })).db).toBeCloseTo(0, 2);
    expect((await gain(0.01, { threshold: -18, makeup: 6 })).db).toBeCloseTo(6, 1);
  });

  it('turns down what goes over the threshold, harder with a higher ratio, and reads what it applies', async () => {
    const gentle = await gain(0.5, { threshold: -24, ratio: 2, knee: 0, makeup: 0 });
    const hard = await gain(0.5, { threshold: -24, ratio: 10, knee: 0, makeup: 0 });
    expect(gentle.db).toBeLessThan(-6);
    expect(hard.db).toBeLessThan(gentle.db - 5);
    // The reading is the reduction applied (a peak detector on a sine: steady once settled).
    expect(gentle.reduction).toBeCloseTo(-gentle.db, 0);
    expect(hard.reduction).toBeCloseTo(-hard.db, 0);
  });

  it('turns down earlier and more gently with a wider knee', async () => {
    // A level right at the threshold: none with a hard knee, some with a soft one.
    const at = 10 ** (-24 / 20);
    expect((await gain(at, { threshold: -24, ratio: 4, knee: 0, makeup: 0 })).db).toBeGreaterThan(-0.2);
    expect((await gain(at, { threshold: -24, ratio: 4, knee: 18, makeup: 0 })).db).toBeLessThan(-1);
  });

  it('keeps the stereo image: both channels take the same gain', async () => {
    const l = sine(997, SETTLE + MEASURE, 0.5);
    const r = sine(997, SETTLE + MEASURE, 0.063);
    const [left, right] = await C([l, r], { threshold: -30, ratio: 8, makeup: 0 });
    const inImage = db(rms(l) / rms(r));
    const outImage = db(rms(left.subarray(SETTLE)) / rms(right.subarray(SETTLE)));
    expect(outImage).toBeCloseTo(inImage, 2);
  });

  it('compresses a 40 Hz sine with the side-chain high-pass off, and leaves it alone at 250 Hz', async () => {
    const input = sine(40, SAMPLE_RATE * 2, 10 ** (-12 / 20));
    const off = await C(input, { threshold: -18, ratio: 8, makeup: 0, sidechainHp: 20 });
    const on = await C(input, { threshold: -18, ratio: 8, makeup: 0, sidechainHp: 250 });
    const level = (out: Float32Array) => db(rms(out.subarray(SAMPLE_RATE)) / rms(input.subarray(SAMPLE_RATE)));
    expect(level(off[0])).toBeLessThan(-3);
    expect(level(on[0])).toBeCloseTo(0, 1);
    // The screen hears it too: the detector's level falls, the input's stays.
    const levelsOn = unpackLevels(on.read('levels'));
    expect(levelsOn.input - levelsOn.detector).toBeGreaterThan(20);
  });

  it('leaves the side-chain high-pass without a step in the sound', async () => {
    const input = sine(997, SAMPLE_RATE, 0.5);
    const { unit, set } = await processor(COMPRESSOR, COMPRESSOR_MANIFEST, { threshold: -24, ratio: 4 });
    const a = unit.render([input.subarray(0, HALF), input.subarray(0, HALF)], HALF);
    set({ sidechainHp: 250 });
    const b = unit.render([input.subarray(HALF), input.subarray(HALF)], SAMPLE_RATE - HALF);
    // Around the switch, no larger jump than the signal makes once it has settled again (the
    // reduction eases off over the release, so the sine grows; it never jumps).
    const around = maxStep(Float32Array.from([...a[0].subarray(HALF - 512), ...b[0].subarray(0, 512)]));
    expect(around).toBeLessThan(maxStep(b[0].subarray(SAMPLE_RATE / 2)) * 1.05);
  });

  it('keeps the dry half untouched below 100 %: Makeup acts on the compressed signal only', async () => {
    const input = noise(SAMPLE_RATE / 2, 0.8, 6);
    const [wet] = await C(input, { threshold: -30, ratio: 6, makeup: 9, mix: 100 });
    const [half] = await C(input, { threshold: -30, ratio: 6, makeup: 9, mix: 50 });
    // Settled mix: x + (wet − x)·0.5.
    const expected = Float32Array.from(input, (x, i) => x + (wet[i] - x) * 0.5);
    const tail = SETTLE / 2;
    const err = Math.max(...Array.from(half.subarray(tail), (v, i) => Math.abs(v - expected[tail + i])));
    expect(err).toBeLessThan(1e-5);
  });

  it("draws the .dsp's gain computer on its screen", async () => {
    // The static curve, settled: what the unit does to a square wave, whose level never moves.
    for (const [threshold, ratio, knee] of [[-24, 4, 6], [-30, 10, 0], [-12, 2, 18]]) {
      const level = -6;
      const { db: measured } = await gain(10 ** (level / 20), { threshold, ratio, knee, makeup: 0 }, square);
      expect(measured).toBeCloseTo(gainDb(level, threshold, ratio, knee), 1);
    }
  });

  it('draws the demo beat at rest and the readings while audio runs, the threshold its slider', () => {
    const idle = compressorScreen({ ratio: 4 }, {});
    // The Compressor's slider is fixed in scene units: a list, not one made from the frame.
    const handles = (screen: typeof idle) => (Array.isArray(screen.sliders) ? screen.sliders : []) as readonly ModuleScreenSlider[];
    expect(handles(idle).map((s) => s.id)).toEqual(['threshold']);
    expect(handles(idle)[0].at).toBeCloseTo(0.7, 5);
    expect(idle.readouts?.[1].value).toBe('');
    // Input at −8 dB (tenths above −100, packed detector · 2048 + input), 6 dB turned down.
    const readings = { gainReduction: 6, levels: 800 * 2048 + 920 };
    const live = compressorScreen({ ratio: 4 }, { playing: true, readings, owner: {} });
    expect(live.readouts?.[1].value).toBe('−6.0 dB');
    // An axis on Threshold owns it: the handle shows, but takes no drag.
    const driven = compressorScreen({}, { onParamChange: () => {}, mappings: { threshold: {} as never } });
    expect(handles(driven)[0].onChange).toBeUndefined();
  });

  it('reads the reduction in the Detector title row when there is one', () => {
    const read = compressorModule.groupReadings.detector;
    expect(read({ gainReduction: 52 })).toMatchObject({ value: 24, max: 24, text: '52.0 dB' });
    expect(read({})).toBeNull();
  });
});

describe('Saturator', () => {
  const S = (input: Float32Array | [Float32Array, Float32Array], params: Params = {}) => render(SATURATOR, SATURATOR_MANIFEST, input, params);
  const CHARACTERS = ['soft', 'warm', 'tube'] as const;

  it('loads as a bypass, and is exactly the input at Drive 0 dB whatever the rest', async () => {
    const input = noise(8192, 0.9, 13);
    const [left, right] = await S(input);
    expect(same(left, input) && same(right, input)).toBe(true);
    for (const character of CHARACTERS) {
      const [out] = await S(input, { drive: 0, tone: 500, mix: 100, character });
      expect(same(out, input)).toBe(true);
    }
  });

  it('is exactly the input at Dry/wet 0 % and Level 0 dB, whatever the rest', async () => {
    const input = noise(8192, 0.9, 7);
    for (const character of CHARACTERS) {
      const [left, right] = await S(input, { mix: 0, drive: 40, tone: 500, character });
      expect(same(left, input) && same(right, input)).toBe(true);
    }
  });

  it('adds more harmonics as the drive goes up, for each character', async () => {
    const input = sine(200, SETTLE + MEASURE, 0.5);
    for (const character of CHARACTERS) {
      const third = async (drive: number) => harmonicDb((await S(input, { drive, tone: 20000, character }))[0].subarray(SETTLE), 200, 3);
      expect(await third(24)).toBeGreaterThan((await third(3)) + 12);
    }
  });

  it('adds even harmonics on Tube only', async () => {
    const input = sine(200, SETTLE + MEASURE, 0.5);
    const second = async (character: string) => harmonicDb((await S(input, { drive: 18, tone: 20000, character }))[0].subarray(SETTLE), 200, 2);
    expect(await second('tube')).toBeGreaterThan(-40);
    expect(await second('warm')).toBeLessThan(-90);
    expect(await second('soft')).toBeLessThan(-90);
  });

  it('leaves no DC at the output, and no low cut on Soft and Warm', async () => {
    const loud = sine(100, SAMPLE_RATE * 2, 1);
    for (const character of CHARACTERS) {
      const [out] = await S(loud, { drive: 40, character });
      expect(db(Math.abs(mean(out.subarray(SAMPLE_RATE))))).toBeLessThan(-80);
    }
    // A 10 Hz sine at −20 dBFS passes Soft and Warm at Drive 1 dB (engaged) with its level.
    const low = sine(10, SAMPLE_RATE * 2, 0.1);
    for (const character of ['soft', 'warm']) {
      const [out] = await S(low, { drive: 1, tone: 20000, character });
      expect(db(rms(out.subarray(SAMPLE_RATE)) / rms(low.subarray(SAMPLE_RATE)))).toBeCloseTo(0, 0);
    }
  });

  it('starts at its values: a fresh unit is not low-passed while its Tone smoother rises', async () => {
    // 5 kHz through Drive 12 dB and Tone 8 kHz: the first 10 ms are as bright as the settled signal.
    const input = sine(5000, SAMPLE_RATE, 0.1);
    const [out] = await S(input, { drive: 12 });
    const start = rms(out.subarray(0, 480));
    const settled = rms(out.subarray(SAMPLE_RATE / 2));
    expect(Math.abs(db(start / settled))).toBeLessThan(1);
  });

  it('never drops out at full drive on a full-scale input', async () => {
    const [out] = await S(sine(100, SAMPLE_RATE, 1), { drive: 40, tone: 20000 });
    let run = 0;
    let longest = 0;
    for (const v of out.subarray(SAMPLE_RATE / 4)) {
      run = v === 0 ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
    expect(longest).toBeLessThan(2);
    expect(out.some(Number.isNaN)).toBe(false);
  });

  it('keeps the loudness across a Drive sweep on both reference inputs', async () => {
    const references = [pink(SAMPLE_RATE * 2, 8), sine(1000, SAMPLE_RATE * 2, 10 ** (-12 / 20))];
    for (const character of CHARACTERS) {
      for (const [i, input] of references.entries()) {
        for (const drive of [0, 10, 20, 30, 40]) {
          const [out] = await S(input, { drive, tone: 20000, character });
          const change = db(rms(out.subarray(SAMPLE_RATE)) / rms(input.subarray(SAMPLE_RATE)));
          // Pink noise within 1.5 dB, the sine within 3 dB (spec §4).
          expect(Math.abs(change), `${character} ${i ? 'sine' : 'pink'} at ${drive} dB`).toBeLessThan(i ? 3 : 1.5);
        }
      }
    }
  }, 30_000);

  it('switches Character while playing without a step', async () => {
    const input = sine(200, SAMPLE_RATE, 0.5);
    for (const [from, to] of [['soft', 'tube'], ['tube', 'warm'], ['warm', 'soft']]) {
      const { unit, set } = await processor(SATURATOR, SATURATOR_MANIFEST, { drive: 24, character: from });
      const a = unit.render([input.subarray(0, HALF), input.subarray(0, HALF)], HALF);
      set({ character: to });
      const b = unit.render([input.subarray(HALF), input.subarray(HALF)], SAMPLE_RATE - HALF);
      const settled = Math.max(maxStep(a[0].subarray(HALF / 2)), maxStep(b[0].subarray(HALF / 2)));
      // Around the switch, no larger jump than the settled signal makes either side of it.
      expect(maxStep(Float32Array.from([...a[0].subarray(HALF - 512), ...b[0].subarray(0, 2048)]))).toBeLessThanOrEqual(settled * 1.01);
    }
  });

  it('bends every cycle of the sine, by Character, Drive, Tone and Dry/wet', () => {
    const s = { character: 'warm' as const, drive: 24, tone: 8000, mix: 1 };
    const spread = (w: { clean: (readonly [number, number])[]; out: (readonly [number, number])[] }) =>
      w.out.reduce((sum, p, i) => sum + Math.abs(p[1] - w.clean[i][1]), 0);
    const bent = bendWave(s, -0.5, 0.5);
    // All three cycles bent alike: the first as much as the last.
    const third = (bent.out.length - 1) / 3;
    for (let i = 0; i < third; i++) expect(bent.out[i][1]).toBeCloseTo(bent.out[i + 2 * third][1], 9);
    expect(bent.out.slice(0, third).some((p, i) => Math.abs(p[1] - bent.clean[i][1]) > 0.01)).toBe(true);
    expect(spread(bent)).toBeGreaterThan(1);
    // Drive 0 dB or Dry/wet 0 %: the clean sine, as the .dsp passes the input.
    expect(spread(bendWave({ ...s, drive: 0 }, -0.5, 0.5))).toBeLessThan(1e-9);
    expect(spread(bendWave({ ...s, mix: 0 }, -0.5, 0.5))).toBeLessThan(1e-9);
    expect(spread(bendWave({ ...s, mix: 0.5 }, -0.5, 0.5))).toBeLessThan(spread(bent));
    // Tone rounds it off; each character bends it its own way.
    expect(spread(bendWave({ ...s, tone: 500 }, -0.5, 0.5))).not.toBeCloseTo(spread(bent), 2);
    expect(JSON.stringify(bendWave({ ...s, character: 'tube' }, -0.5, 0.5).out)).not.toBe(JSON.stringify(bent.out));
    expect(JSON.stringify(bendWave({ ...s, character: 'soft' }, -0.5, 0.5).out)).not.toBe(JSON.stringify(bent.out));

    const off = saturatorScreen({});
    expect(off.stateLabel).toBe('Off');
    expect(off.side).toBeUndefined();
    const screen = saturatorScreen({ character: 'tube', drive: 24, tone: 1500 });
    expect(screen.stateLabel).toBe('Odd + even harmonics');
    expect(typeof screen.scene).toBe('function');
  });
});
