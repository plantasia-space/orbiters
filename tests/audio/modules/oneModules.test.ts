// @vitest-environment node
/**
 * The One modules (one-knob mix-bus effects), rendered through their committed wasm: One Compressor
 * and One Saturator. The knob is bipolar, a character per side; Amount 0 is the input bit for bit,
 * the loudness stays put across the knob, and each side does what its SPEC says. Their screens stay inside the picture budget.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type { FaustMonoDspGenerator as FaustMonoDspGeneratorClass } from '@grame/faustwasm/dist/esm/index.js';

import ONE_COMPRESSOR from '../../../src/audio/modules/engines/faust/generated/oneCompressorV2.js';
import ONE_SATURATOR from '../../../src/audio/modules/engines/faust/generated/oneSaturatorV2.js';
import oneCompressorModule from '../../../src/audio/modules/audio-effects/one/compressor/latest';
import oneSaturatorModule from '../../../src/audio/modules/audio-effects/one/saturator/latest';
import { inside as compressorInside, oneCompressorScreen } from '../../../src/audio/modules/audio-effects/one/compressor/v1/screen';
import { harmonics, oneSaturatorScreen } from '../../../src/audio/modules/audio-effects/one/saturator/v1/screen';
import { validateDefinition } from '../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../src/audio/modules/engines/faust/faustArtifact';

/** A screen's scene as items: a frame function drawn at a One panel's width. */
const sceneOf = (s: { scene?: unknown }) => (typeof s.scene === 'function' ? s.scene({ half: 1.05, unit: 115 }) : s.scene) as Record<string, unknown>[];

const SAMPLE_RATE = 48000;
const SETTLE = SAMPLE_RATE;
const MEASURE = SAMPLE_RATE / 2;

let FaustMonoDspGenerator: typeof FaustMonoDspGeneratorClass;
const compiled = new Map<FaustArtifact, { module: WebAssembly.Module; address: Record<string, string> }>();

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  ({ FaustMonoDspGenerator } = await import('@grame/faustwasm/dist/esm/index.js'));
  for (const artifact of [ONE_COMPRESSOR, ONE_SATURATOR] as FaustArtifact[]) {
    const address: Record<string, string> = {};
    const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
      if (item.items) walk(item.items);
      else if (item.address) address[item.label] = item.address;
    });
    walk(artifact.dspMeta.ui);
    compiled.set(artifact, { module: await WebAssembly.compile(Buffer.from(await artifactWasm(artifact), 'base64')), address });
  }
});

async function unit(artifact: FaustArtifact, amount: number) {
  const { module, address } = compiled.get(artifact)!;
  const processor = await new FaustMonoDspGenerator()
    .createOfflineProcessor(SAMPLE_RATE, 128, { module, json: JSON.stringify(artifact.dspMeta) });
  processor.setParamValue(address.amount, amount);
  return {
    render: (left: Float32Array, right: Float32Array = left) => processor.render([Float32Array.from(left), Float32Array.from(right)], left.length),
    set: (value: number) => processor.setParamValue(address.amount, value),
    reading: (label: string) => processor.getParamValue(address[label]),
  };
}

const sine = (hz: number, n: number, peak: number) => Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE));
/** Pink noise (Paul Kellet's filter on a seeded white noise) at an RMS level, dBFS: a stand-in mix. */
function pink(n: number, rmsDb: number, seed = 1): Float32Array {
  let state = seed;
  const white = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return (state / 4294967296) * 2 - 1;
  };
  const b = [0, 0, 0, 0, 0, 0, 0];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const w = white();
    b[0] = 0.99886 * b[0] + w * 0.0555179; b[1] = 0.99332 * b[1] + w * 0.0750759; b[2] = 0.969 * b[2] + w * 0.153852;
    b[3] = 0.8665 * b[3] + w * 0.3104856; b[4] = 0.55 * b[4] + w * 0.5329522; b[5] = -0.7616 * b[5] - w * 0.016898;
    out[i] = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362;
    b[6] = w * 0.115926;
  }
  const k = 10 ** (rmsDb / 20) / rms(out);
  return out.map((v) => v * k);
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const db = (x: number) => 20 * Math.log10(x);
const tail = (x: Float32Array) => x.subarray(SETTLE);

/** The settled loudness change, dB, of a mix through the unit at an Amount. */
async function loudness(artifact: FaustArtifact, amount: number) {
  const input = pink(SETTLE + MEASURE, -18);
  const [left] = (await unit(artifact, amount)).render(input);
  return db(rms(tail(left)) / rms(tail(input)));
}

/** The level of harmonic `k` of a `hz` sine in the output, relative to the fundamental, dB. */
function harmonicDb(out: Float32Array, hz: number, k: number) {
  const bin = (f: number) => {
    let re = 0;
    let im = 0;
    for (let i = 0; i < out.length; i++) {
      re += out[i] * Math.cos((2 * Math.PI * f * i) / SAMPLE_RATE);
      im += out[i] * Math.sin((2 * Math.PI * f * i) / SAMPLE_RATE);
    }
    return Math.hypot(re, im);
  };
  return db(bin(hz * k) / bin(hz));
}

describe('the One modules', () => {
  it.each([
    ['One Compressor', oneCompressorModule],
    ['One Saturator', oneSaturatorModule],
  ])('%s is a valid one-knob effect in the catalog', (_, definition) => {
    expect(validateDefinition(definition).errors).toEqual([]);
    expect(MODULE_CATALOG.get(definition.id)?.kind).toBe('effect');
    expect(definition.manifest.category).toBe('one');
    const params = definition.manifest.groups.flatMap((group) => group.params);
    expect(params.map((param) => param.key)).toEqual(['amount']);
    // Bipolar: 0 is the bypass and the default; the default mapping sweeps both characters.
    expect(params[0]).toMatchObject({ min: -100, max: 100, default: 0, knob: { origin: 'center' }, mapping: { min: -100, equilibrium: 0, max: 100 } });
  });

  it.each([
    ['One Compressor', ONE_COMPRESSOR],
    ['One Saturator', ONE_SATURATOR],
  ])('%s is exactly the input at 0 %%, overs included', async (_, artifact) => {
    const left = pink(SAMPLE_RATE / 4, -6, 3).map((v) => v * 4);
    const right = pink(SAMPLE_RATE / 4, -12, 7);
    const [outL, outR] = (await unit(artifact as FaustArtifact, 0)).render(left, right);
    expect(outL).toEqual(left);
    expect(outR).toEqual(right);
  });

  it.each([
    ['One Compressor', ONE_COMPRESSOR],
    ['One Saturator', ONE_SATURATOR],
  ])('%s keeps a mix within 1.5 dB of its loudness across the knob', async (_, artifact) => {
    for (const amount of [-100, -75, -50, -25, -10, 0, 10, 25, 40, 50, 60, 75, 90, 100]) {
      expect(Math.abs(await loudness(artifact as FaustArtifact, amount)), `at ${amount} %`).toBeLessThan(1.5);
    }
  });
});

describe('through the centre', () => {
  it.each([
    ['One Compressor', ONE_COMPRESSOR],
    ['One Saturator', ONE_SATURATOR],
  ])('%s switches sides without a step: a jump from +50 to −50 passes through the bypass', async (_, artifact) => {
    // Split on a 128-sample block: the offline renderer pads a partial last block, which would
    // advance the unit by silence and show a step that isn't the unit's.
    const split = 128 * 188;
    const input = sine(100, SAMPLE_RATE, 0.5);
    const u = await unit(artifact as FaustArtifact, 50);
    const [before] = u.render(input.subarray(0, split));
    u.set(-50);
    const [after] = u.render(input.subarray(split));
    const out = Float32Array.from([...before, ...after]);
    // The largest sample-to-sample step over a stretch: through the switch it stays within what
    // either side's settled sound, or the input itself (the bypass it passes through), does.
    const largestStep = (x: Float32Array, from: number, to: number) => {
      let max = 0;
      for (let i = from; i < to; i++) max = Math.max(max, Math.abs(x[i] - x[i - 1]));
      return max;
    };
    const settled = Math.max(largestStep(out, split - 4800, split), largestStep(out, out.length - 4800, out.length), largestStep(input, 1, input.length));
    expect(largestStep(out, split, split + 4800)).toBeLessThan(settled * 1.05);
  });
});

describe('One Compressor', () => {
  it('stays gentle over the first half: 2:1 at most by 50 %', () => {
    expect(compressorInside(50).ratio).toBeLessThanOrEqual(2);
    expect(compressorInside(100)).toEqual({ threshold: -28, ratio: 4 });
  });

  it('reduces more as Amount rises, and reports what it applies', async () => {
    const input = sine(997, SETTLE + MEASURE, 0.5);
    const reductions: number[] = [];
    for (const amount of [25, 50, 75, 100]) {
      const u = await unit(ONE_COMPRESSOR, amount);
      const [left] = u.render(input);
      const reading = u.reading('gainReduction');
      reductions.push(reading);
      // Past 25 % the blend is fully compressed: the level change is the make-up less the reduction.
      const { threshold, ratio } = compressorInside(amount);
      const strength = 1 - 1 / ratio;
      const d = -18 - threshold;
      const makeup = d <= -5 ? 0 : d >= 5 ? strength * d : (strength * (d + 5) ** 2) / 20;
      expect(db(rms(tail(left)) / rms(tail(input))), `at ${amount} %`).toBeCloseTo(makeup - reading, 0);
    }
    for (let i = 1; i < reductions.length; i++) expect(reductions[i]).toBeGreaterThan(reductions[i - 1]);
    // A quarter of the way, a −6 dBFS peak only just reaches the soft knee: light glue.
    expect(reductions[0]).toBeLessThan(1);
  });

  it('leaves the sub out of the detector: a 40 Hz sine is not compressed where a 1 kHz one is', async () => {
    const low = await unit(ONE_COMPRESSOR, 50);
    low.render(sine(40, SETTLE, 10 ** (-10 / 20)));
    const mid = await unit(ONE_COMPRESSOR, 50);
    mid.render(sine(1000, SETTLE, 10 ** (-10 / 20)));
    expect(low.reading('gainReduction')).toBe(0);
    expect(mid.reading('gainReduction')).toBeGreaterThan(0.5);
  });

  it('Lift (the left side) brings quiet playing up against loud, far more than Glue', async () => {
    // Plucks (an attack, a 60 ms decay, four a second): a loud bar, then one 24 dB quieter.
    const pluck = (peak: number, seed: number) => pink(SAMPLE_RATE, -12, seed).map((v, i) => v * peak * Math.exp(-(i % 12000) / SAMPLE_RATE / 0.06));
    const input = Float32Array.from([...pluck(1, 3), ...pluck(10 ** (-24 / 20), 5)]);
    // The gap between the bars, dB, after the unit (each bar's settled second half).
    const gap = async (amount: number) => {
      const [out] = (await unit(ONE_COMPRESSOR, amount)).render(input);
      return db(rms(out.subarray(SAMPLE_RATE / 2, SAMPLE_RATE)) / rms(out.subarray(SAMPLE_RATE * 1.5)));
    };
    const dry = await gap(0);
    const lift = await gap(-100);
    expect(dry).toBeCloseTo(25, 0);
    expect(lift).toBeLessThan(dry - 10);
    expect(lift).toBeLessThan(await gap(100) - 5);
    expect(await gap(-50)).toBeLessThan(dry - 6);
  });

  it('Lift lets no hit through hotter than the dry, even after silence (instant attack on the copy)', async () => {
    const silence = new Float32Array(SAMPLE_RATE / 2);
    const hit = pink(SAMPLE_RATE / 4, -12, 9).map((v, i) => v * Math.exp(-i / SAMPLE_RATE / 0.05));
    const input = Float32Array.from([...silence, ...hit]);
    const [out] = (await unit(ONE_COMPRESSOR, -100)).render(input);
    const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(db(peak(out) / peak(input))).toBeLessThan(1);
  });

  it('Lift never boosts a sub: its copy is the band its detector hears, above 90 Hz', async () => {
    const change = async (hz: number) => {
      const input = sine(hz, SETTLE + MEASURE, 10 ** (-12 / 20));
      const [out] = (await unit(ONE_COMPRESSOR, -100)).render(input);
      return db(rms(tail(out)) / rms(tail(input)));
    };
    expect(await change(30)).toBeLessThan(await change(1000) + 0.5);
    expect(await change(30)).toBeLessThan(0.5);
  });

  it('keeps the image: both channels get the same gain', async () => {
    const left = pink(SETTLE, -12, 5);
    const right = left.map((v) => v * 0.25);
    const [outL, outR] = (await unit(ONE_COMPRESSOR, 100)).render(left, right);
    for (let i = SETTLE / 2; i < SETTLE; i += 997) {
      if (Math.abs(left[i]) > 1e-3) expect(outR[i] / right[i]).toBeCloseTo(outL[i] / left[i], 4);
    }
  });
});

describe('One Saturator', () => {
  it('adds odd harmonics as Amount rises, and no DC', async () => {
    const third = async (amount: number) => {
      const [left] = (await unit(ONE_SATURATOR, amount)).render(sine(200, SETTLE + MEASURE, 0.5));
      const out = tail(left);
      expect(Math.abs(out.reduce((sum, v) => sum + v, 0) / out.length), `DC at ${amount} %`).toBeLessThan(1e-4);
      return harmonicDb(out, 200, 3);
    };
    const warm = await third(25);
    const crunch = await third(100);
    expect(crunch).toBeGreaterThan(warm + 6);
    expect(warm).toBeGreaterThan(-60);
  });

  it('Tube (the left side) keeps even harmonics on top across its side, which Warm never makes, and no DC', async () => {
    const harmonicsAt = async (amount: number) => {
      const [left] = (await unit(ONE_SATURATOR, amount)).render(sine(200, SETTLE + MEASURE, 0.5));
      const out = tail(left);
      expect(Math.abs(out.reduce((sum, v) => sum + v, 0) / out.length), `DC at ${amount}`).toBeLessThan(1e-4);
      return { second: harmonicDb(out, 200, 2), third: harmonicDb(out, 200, 3) };
    };
    expect((await harmonicsAt(50)).second).toBeLessThan(-80);
    expect((await harmonicsAt(100)).second).toBeLessThan(-80);
    // Tube stops driving at 12 dB so its 2nd harmonic stays the loudest: the sides never meet in
    // the same crunch.
    for (const amount of [-25, -50, -100]) {
      const { second, third } = await harmonicsAt(amount);
      expect(second, `at ${amount}`).toBeGreaterThan(-16);
      expect(second, `at ${amount}`).toBeGreaterThan(third + 6);
    }
  });

  it('keeps silence silent while the Tube bias glides in and out', async () => {
    const u = await unit(ONE_SATURATOR, 0);
    const silence = new Float32Array(128 * 100);
    u.set(-50);
    const [engaged] = u.render(silence);
    u.set(0);
    const [released] = u.render(silence);
    const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    // The bias never glides through the antialiased curve (its float32 rounding would show): it
    // switches inside the dead zone, so silence stays at the floating-point floor.
    expect(peak(engaged)).toBeLessThan(1e-9);
    expect(peak(released)).toBeLessThan(1e-9);
  });

  it('engages Tube on loud material without a thump: its DC step never reaches the output', async () => {
    const split = 128 * 188;
    const input = sine(100, SAMPLE_RATE, 0.5);
    for (const from of [0, 50]) {
      const u = await unit(ONE_SATURATOR, from);
      u.render(input.subarray(0, split));
      u.set(-50);
      const [after] = u.render(input.subarray(split));
      // The mean over each 20 ms window (two cycles of the tone): what is left is DC, a thump. With
      // a plain 5 Hz blocker it reached ~0.095 (a −14 dB bump under the tone); now ~0.013.
      const win = SAMPLE_RATE / 50;
      for (let i = 0; i + win <= after.length; i += win) {
        const mean = after.subarray(i, i + win).reduce((sum, v) => sum + v, 0) / win;
        expect(Math.abs(mean), `${from} → −50, window at ${i}`).toBeLessThan(0.02);
      }
    }
  });

  it('fades in: no step when Amount jumps from 0 to 25 %', async () => {
    const input = sine(100, SAMPLE_RATE, 0.5);
    const u = await unit(ONE_SATURATOR, 0);
    const [before] = u.render(input.subarray(0, SAMPLE_RATE / 2));
    u.set(25);
    const [after] = u.render(input.subarray(SAMPLE_RATE / 2));
    const out = Float32Array.from([...before, ...after]);
    const largestInputStep = input.reduce((max, v, i) => (i ? Math.max(max, Math.abs(v - input[i - 1])) : max), 0);
    const largestStep = out.reduce((max, v, i) => (i ? Math.max(max, Math.abs(v - out[i - 1])) : max), 0);
    expect(largestStep).toBeLessThan(largestInputStep * 1.5);
  });

  it('keeps a quiet signal clean: the curve adds no noise of its own at −60 dBFS', async () => {
    const input = sine(997, SETTLE + MEASURE, 0.001);
    const [left] = (await unit(ONE_SATURATOR, 50)).render(input);
    const out = tail(left);
    // What is left once the (scaled) input is taken out: at this level the curve is nearly linear.
    const ref = tail(input);
    const dot = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + v * b[i], 0);
    const k = dot(out, ref) / dot(ref, ref);
    const cos = Float32Array.from({ length: ref.length }, (_, i) => Math.cos((2 * Math.PI * 997 * (i + SETTLE)) / SAMPLE_RATE));
    const q = dot(out, cos) / dot(cos, cos);
    expect(db(rms(Float32Array.from(out, (v, i) => v - k * ref[i] - q * cos[i])))).toBeLessThan(-100);
  });

  it('draws the harmonics its curve adds: more of them as it is driven', () => {
    expect(harmonics(0)).toEqual([]);
    expect(harmonics(100).length).toBeGreaterThan(harmonics(25).length);
    // Tube's petals count the even harmonics too: more of them at the same drive.
    expect(harmonics(-25).length).toBeGreaterThan(harmonics(25).length);
  });
});

describe('v1 racks', () => {
  it.each([
    ['One Compressor', oneCompressorModule, 30],
    ['One Saturator', oneSaturatorModule, 25],
  ])('%s keeps its sound: an absent Amount becomes v1\'s default, a stored one stays', (_, definition, v1Default) => {
    expect(definition.version).toBe('2.0.0');
    expect(definition.migrate?.({}, '1.0.0').params).toEqual({ amount: v1Default });
    expect(definition.migrate?.({ amount: 60 }, '1.0.0').params).toEqual({ amount: 60 });
    expect(definition.migrate?.({ amount: 0 }, '1.0.0').params).toEqual({ amount: 0 });
  });
});

describe('the live level', () => {
  it.each([
    ['One Compressor', ONE_COMPRESSOR],
    ['One Saturator', ONE_SATURATOR],
  ])('%s reports its input level in twentieths, and nothing in silence', async (_, artifact) => {
    const loud = await unit(artifact as FaustArtifact, 50);
    loud.render(sine(200, SAMPLE_RATE / 2, 0.5));
    expect(loud.reading('level')).toBeCloseTo(0.5, 1);
    expect(Math.round(loud.reading('level') * 20)).toBeCloseTo(loud.reading('level') * 20, 4);
    const quiet = await unit(artifact as FaustArtifact, 50);
    quiet.render(new Float32Array(SAMPLE_RATE / 4));
    expect(quiet.reading('level')).toBe(0);
  });

  it('moves the pictures while a voice plays, and leaves them still without one', () => {
    const still = JSON.stringify(sceneOf(oneCompressorScreen({ amount: 50 }, { readings: { gainReduction: 0 } })));
    expect(JSON.stringify(sceneOf(oneCompressorScreen({ amount: 50 }, { readings: { gainReduction: 0, level: 0.8 } })))).not.toBe(still);
    expect(JSON.stringify(sceneOf(oneCompressorScreen({ amount: 50 }, { readings: null })))).toBe(still);
    const rest = JSON.stringify(sceneOf(oneSaturatorScreen({ amount: 60 })));
    expect(JSON.stringify(sceneOf(oneSaturatorScreen({ amount: 60 }, { readings: { level: 0.8 } })))).not.toBe(rest);
    expect(JSON.stringify(sceneOf(oneSaturatorScreen({ amount: 60 }, { readings: { level: 0.8 }, bypassed: true })))).toBe(JSON.stringify(sceneOf(oneSaturatorScreen({ amount: 60 }, { bypassed: true }))));
  });
});

describe('the One screens', () => {
  /** Paths the screen merges its scene into (one per look) and its items: the picture budget. */
  const budget = (scene: readonly Record<string, unknown>[] = []) => ({
    items: scene.length,
    paths: new Set(scene.map((item) => JSON.stringify([item.ink, item.fill, item.w, item.op, item.fillOp, item.dash]))).size,
  });

  it('stay within 12 paths and 120 items', () => {
    for (const amount of [-100, -50, 0, 25, 50, 75, 100]) {
      for (const gainReduction of [0, 2.6, 9, 24]) {
        const { items, paths } = budget(sceneOf(oneCompressorScreen({ amount }, { readings: { gainReduction, level: 1 } })));
        expect(items).toBeLessThanOrEqual(120);
        expect(paths).toBeLessThanOrEqual(12);
      }
      const { items, paths } = budget(sceneOf(oneSaturatorScreen({ amount }, { readings: { level: 1 } })));
      expect(items).toBeLessThanOrEqual(120);
      expect(paths).toBeLessThanOrEqual(12);
    }
  });

  it('name the side the unit works on', () => {
    const screen = oneCompressorScreen({ amount: 50 }, { readings: { gainReduction: 2.6 } });
    expect(screen.stateLabel).toBe('Glue');
    expect(oneCompressorScreen({ amount: 0 }).stateLabel).toBe('Off');
    const lift = oneCompressorScreen({ amount: -60 }, { readings: { gainReduction: 12 } });
    expect(lift.stateLabel).toBe('Lift');
    expect(oneSaturatorScreen({ amount: -60 }).stateLabel).toBe('Tube');
    // Its one control is the number: no readouts under the picture.
    expect(oneCompressorScreen({ amount: 40 }).readouts).toEqual([]);
  });

  it('the Press has no meter: its one control is the number, Amount', () => {
    for (const amount of [-100, -50, 0, 50, 100]) {
      const items = sceneOf(oneCompressorScreen({ amount })) as { c?: number[]; r?: number }[];
      // The screen's meter is drawn round a 1.8 px pivot at the foot of the left rail: there is none.
      expect(items.some((item) => item.c && item.r === 1.8), `at ${amount}`).toBe(false);
    }
  });

  it('the Bloom: a closed bud inside the dead zone, a tulip on Tube that grows and stays inside the picture', () => {
    expect(oneSaturatorScreen({ amount: -0.2 }).stateLabel).toBe('Off');
    expect(oneSaturatorModule.sides.amount(-0.2)).toBe('Off');
    const top = (amount: number) => Math.max(...(sceneOf(oneSaturatorScreen({ amount }, { readings: { level: 1 } })) as { pts?: number[][]; c?: number[] }[])
      .flatMap((item) => [...(item.pts ?? []), ...(item.c ? [item.c] : [])].map((p) => p[1])));
    for (const amount of [-25, -60, -100]) expect(top(amount), `at ${amount}`).toBeLessThanOrEqual(1);
    expect(top(-100)).toBeGreaterThan(top(-25));
  });

  it('empty their readouts while bypassed', () => {
    for (const screen of [oneCompressorScreen({ amount: 50 }, { bypassed: true, readings: { gainReduction: 4 } }), oneSaturatorScreen({ amount: 50 }, { bypassed: true })]) {
      expect(screen.state).toBe('bypassed');
      expect(screen.readouts?.every((r) => r.value === '')).toBe(true);
    }
  });
});
