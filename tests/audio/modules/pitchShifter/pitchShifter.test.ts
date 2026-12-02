// @vitest-environment node
/**
 * The Pitch shifter, rendered through its committed wasm: Pitch, Fine and Spread at 0 are the input
 * bit for bit (on a Moon too: a bypass is never a cut); each head reads at the interval's speed within 0.05 ct; an upward
 * shift doesn't fold over Nyquist; the level holds across Window and Feedback; a Window turn glides;
 * nothing clicks, grows or goes non-finite however the controls move, at any rate up to 192 kHz; no
 * call out of wasm per sample.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import PITCH_SHIFTER from '../../../../src/audio/modules/engines/faust/generated/pitchShifter.js';
import { DSP_LIBRARIES, DSP_SOURCES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import pitchShifterModule from '../../../../src/audio/modules/audio-effects/pitchShifter/latest';
import { validateDefinition } from '../../../../src/audio/modules/schema';
import { moonParams } from '../../../../src/audio/modules/sections';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { artifactWasm, type FaustArtifact, type FaustUiItem } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { loadLibFaust } from '../../libFaust';

const SR = 48000;
const BLOCK = 128;
const ARTIFACT = PITCH_SHIFTER as FaustArtifact;
const SOURCE = (DSP_SOURCES as Record<string, string>)['pitchShifter.dsp'];

let compiled: { module: WebAssembly.Module; address: Record<string, string> };
let compiler: InstanceType<typeof FaustWasm.FaustCompiler>;
let lib: Awaited<ReturnType<typeof loadLibFaust>>;

beforeAll(async () => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode ??= class {};
  const address: Record<string, string> = {};
  const walk = (items: readonly FaustUiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) address[item.label] = item.address;
  });
  walk(ARTIFACT.dspMeta.ui);
  compiled = { module: await WebAssembly.compile(Buffer.from(await artifactWasm(ARTIFACT), 'base64')), address };
  // A libfaust with our libraries beside the standard ones, as the build mounts them.
  lib = await loadLibFaust(FaustWasm);
  for (const [name, text] of Object.entries(DSP_LIBRARIES as Record<string, string>)) lib.fs().writeFile(`/usr/share/faust/${name}`, text);
  compiler = new FaustWasm.FaustCompiler(lib);
}, 60_000);

async function unit(values: Record<string, number> = {}, sampleRate = SR) {
  const { module, address } = compiled;
  const processor = await new FaustWasm.FaustMonoDspGenerator()
    .createOfflineProcessor(sampleRate, BLOCK, { module, json: JSON.stringify(ARTIFACT.dspMeta) });
  const set = (label: string, value: number) => {
    if (!address[label]) throw new Error(`no control ${label}`);
    processor.setParamValue(address[label], value);
  };
  for (const [label, value] of Object.entries(values)) set(label, value);
  return {
    set,
    render: (left: Float32Array, right: Float32Array = left) => processor.render([Float32Array.from(left), Float32Array.from(right)], left.length) as Float32Array[],
  };
}
type Unit = Awaited<ReturnType<typeof unit>>;

/**
 * The real `.dsp` with its `process` swapped for a probe: each side's first head's read delay
 * (3 + phase·W, samples) and W itself. Same definitions, same smoothing: what the heads do, read
 * directly instead of guessed from the sound.
 */
async function heads(values: Record<string, number>, sampleRate = SR) {
  const probe = SOURCE.replace(/^process\(l, r\).*$/m, 'process(l, r) = 3 + phase(0 - spread) * W, 3 + phase(spread) * W, W;');
  expect(probe).not.toBe(SOURCE);
  const generator = new FaustWasm.FaustMonoDspGenerator();
  await generator.compile(compiler, 'probe', probe, '-ftz 2');
  const processor = (await generator.createOfflineProcessor(sampleRate, BLOCK))!;
  const set = (label: string, value: number) => processor.setParamValue(`/pitchShifter/${label}`, value);
  for (const [label, value] of Object.entries(values)) set(label, value);
  return { set, render: (n: number) => processor.render([new Float32Array(n), new Float32Array(n)], n) as Float32Array[] };
}

/**
 * A head's read speed (1 − Δdelay per sample) averaged over each frame, in cents off `ratio`. A
 * jump back (the head wrapping round its window) is taken out: it adds or removes that sample's W.
 */
function speedCents(delay: Float32Array, w: Float32Array, ratio: number, frame: number, from = 0): number[] {
  const out: number[] = [];
  for (let s = from; s + frame < delay.length; s += frame) {
    let moved = 0;
    for (let i = s + 1; i <= s + frame; i++) {
      let d = delay[i] - delay[i - 1];
      if (d > w[i] / 2) d -= w[i];
      else if (d < -w[i] / 2) d += w[i];
      moved += d;
    }
    out.push(1200 * Math.log2((1 - moved / frame) / ratio));
  }
  return out;
}

const seeded = (seed: number) => {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};
const noise = (n: number, peak: number, seed = 1) => {
  const r = seeded(seed);
  return Float32Array.from({ length: n }, () => (r() * 2 - 1) * peak);
};
const rms = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const normalised = (x: Float32Array, level = 0.125) => {
  const k = level / rms(x);
  return x.map((v) => v * k);
};
/** Pink noise (Paul Kellet's filter on a seeded white noise), RMS 0.125. */
function pink(n: number, seed = 1): Float32Array {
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
  return normalised(out);
}
/** White noise through two one-pole low-passes at `hz`: a bass-heavy stand-in, RMS 0.125. */
function lowNoise(n: number, hz: number, sampleRate: number, seed = 1): Float32Array {
  const a = Math.exp((-2 * Math.PI * hz) / sampleRate);
  let y1 = 0;
  let y2 = 0;
  return normalised(noise(n, 1, seed).map((v) => (y2 = a * y2 + (1 - a) * (y1 = a * y1 + (1 - a) * v))));
}
const sine = (n: number, hz: number, peak = 0.25, sampleRate = SR) => Float32Array.from({ length: n }, (_, i) => peak * Math.sin((2 * Math.PI * hz * i) / sampleRate));
const db = (x: number) => 20 * Math.log10(x);
const allFinite = (...xs: Float32Array[]) => xs.every((x) => x.every(Number.isFinite));
/** No subnormal sample: every value is 0 or at least float32's smallest normal. */
const noDenormal = (...xs: Float32Array[]) => xs.every((x) => x.every((v) => v === 0 || Math.abs(v) >= 1.1754944e-38));
/** The largest sample-to-sample step. */
const maxStep = (x: Float32Array) => {
  let m = 0;
  for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
  return m;
};
const maxDiff = (a: Float32Array, b: Float32Array) => {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
};

/** Render `input` block by block, calling `each(t)` (0 … 1 through the input) before every block. */
function sweep(u: Unit, left: Float32Array, right: Float32Array, each: (t: number) => void): Float32Array[] {
  const outL = new Float32Array(left.length);
  const outR = new Float32Array(left.length);
  for (let start = 0; start < left.length; start += BLOCK) {
    each(start / left.length);
    const [l, r] = u.render(left.subarray(start, start + BLOCK), right.subarray(start, start + BLOCK));
    outL.set(l, start);
    outR.set(r, start);
  }
  return [outL, outR];
}

/** SPEC §3.5's corners: Pitch, Window (ms), Feedback (%). */
const CORNERS: readonly (readonly [number, number, number])[] = [
  [7, 50, 0], [-12, 50, 0], [24, 10, 0], [-24, 100, 0], [7, 50, 50], [7, 50, 90], [24, 100, 90], [-24, 10, 90], [-12, 20, 70], [12, 100, 70],
];

describe('the Pitch shifter', () => {
  it('is a valid effect in the catalog, starts at Dry/wet 100 % on a Moon and returns only the copy there once it shifts', () => {
    expect(validateDefinition(pitchShifterModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get(pitchShifterModule.id)?.kind).toBe('effect');
    expect(moonParams(pitchShifterModule.manifest)).toEqual({ mix: 100 });
    expect(pitchShifterModule.manifest.context).toEqual([{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }]);
    const pitch = pitchShifterModule.manifest.groups[0].params.find((param) => param.key === 'pitch');
    expect(pitch).toMatchObject({ type: 'int', control: 'stepped', min: -24, max: 24, default: 0, display: 'signed', knob: { origin: 'center' } });
  });

  it('makes no call out of wasm per sample', async () => {
    expect(compiler.generateAuxFiles('x', SOURCE, '-lang wast -ftz 2 -o /tmp/pitchShifter.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/pitchShifter.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60_000);

  describe('neutral', () => {
    it.each([0, 30, 50, 100])('Pitch, Fine and Spread 0 are the input, bit for bit, at Dry/wet %i %, at any Window and Feedback', async (mix) => {
      const left = pink(SR / 2, 3).map((v) => v * 6);
      const right = pink(SR / 2, 7);
      for (const [window, feedback] of [[50, 0], [10, 90], [100, 50]]) {
        const [outL, outR] = (await unit({ mix, window, feedback })).render(left, right);
        expect(outL).toEqual(left);
        expect(outR).toEqual(right);
      }
    });

    it('on a Moon (wetOnly) Pitch, Fine and Spread 0 are the input too, bit for bit: a bypass is never a cut', async () => {
      const left = pink(SR / 2, 3);
      const right = pink(SR / 2, 4);
      const [outL, outR] = (await unit({ mix: 100, wetOnly: 1, feedback: 50 })).render(left, right);
      expect(outL).toEqual(left);
      expect(outR).toEqual(right);
    });

    it('a side whose detune comes to 0 ct (Fine +10, Spread 10: the left) is its input, bit for bit; the other side shifts', async () => {
      const left = pink(SR / 2, 3);
      const right = pink(SR / 2, 4);
      const [outL, outR] = (await unit({ fine: 10, spread: 10, mix: 100, feedback: 50 })).render(left, right);
      expect(maxDiff(outL, left)).toBe(0);
      expect(maxDiff(outR, right)).toBeGreaterThan(0.01);
      // On a Moon the unit is shifting, so that side returns nothing: never the dry a second time.
      const [moonL] = (await unit({ fine: 10, spread: 10, mix: 100, wetOnly: 1 })).render(left, right);
      expect(maxDiff(moonL.subarray(SR / 10), new Float32Array(left.length - SR / 10))).toBe(0);
    });

    it('Pitch 7 → 0 mid-sound is the input again, bit for bit, once the gate has closed', async () => {
      const left = pink(SR, 3);
      const right = pink(SR, 4);
      const u = await unit({ pitch: 7, mix: 50, feedback: 40 });
      const [outL, outR] = sweep(u, left, right, (t) => u.set('pitch', t < 0.3 ? 7 : 0));
      expect(maxDiff(outL.subarray(SR / 2), left.subarray(SR / 2))).toBe(0);
      expect(maxDiff(outR.subarray(SR / 2), right.subarray(SR / 2))).toBe(0);
      // and on a Moon the dry comes back the same way
      const moon = await unit({ pitch: 7, mix: 100, wetOnly: 1 });
      const [moonL] = sweep(moon, left, right, (t) => moon.set('pitch', t < 0.3 ? 7 : 0));
      expect(maxDiff(moonL.subarray(SR / 2), left.subarray(SR / 2))).toBe(0);
    });
  });

  describe('in tune', () => {
    const FRAME = 0.02;
    it.each([
      [48000, { pitch: 7 }], [48000, { pitch: 12 }], [48000, { pitch: -12 }], [48000, { pitch: 24 }], [48000, { pitch: -24 }],
      [48000, { fine: 10 }], [48000, { fine: -10 }], [48000, { pitch: 7, fine: 10 }], [48000, { spread: 10 }],
      [96000, { pitch: 7 }], [96000, { pitch: -24 }], [96000, { fine: 10 }], [96000, { spread: 10 }],
    ])('at %i Hz, %o: each head reads at the interval\'s speed within 0.05 ct, every 20 ms', async (sampleRate, values) => {
      const probe = await heads(values, sampleRate);
      const [left, right, w] = probe.render(sampleRate * 3);
      const { pitch = 0, fine = 0, spread = 0 } = values as Record<string, number>;
      for (const [delay, cents] of [[left, -spread], [right, spread]] as const) {
        const ratio = 2 ** ((100 * pitch + fine + cents) / 1200);
        // From 50 ms: the ratio's 10 ms smoothing starts at its value, so this is margin.
        const frames = speedCents(delay, w, ratio, Math.round(FRAME * sampleRate), Math.round(0.05 * sampleRate));
        expect(Math.max(...frames.map(Math.abs)), JSON.stringify({ sampleRate, values, cents })).toBeLessThan(0.05);
      }
    }, 60_000);

    it('Spread 10 ct: the left reads 10 ct down, the right 10 ct up', async () => {
      const [left, right, w] = (await heads({ spread: 10 })).render(SR * 2);
      const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
      expect(mean(speedCents(left, w, 1, SR / 10, SR / 10))).toBeCloseTo(-10, 2);
      expect(mean(speedCents(right, w, 1, SR / 10, SR / 10))).toBeCloseTo(10, 2);
    });

    it('a Window jump 10 → 100 → 10 ms glides: each head within 0.5 st at +7 and 1.2 st at −12, and nothing clicks', async () => {
      for (const [pitch, most] of [[7, 0.5], [-12, 1.2]]) {
        const probe = await heads({ pitch, window: 10 });
        const n = SR * 12;
        const delay = new Float32Array(n);
        const w = new Float32Array(n);
        for (let start = 0; start < n; start += BLOCK) {
          const t = start / SR;
          probe.set('window', t < 4 ? 10 : t < 8 ? 100 : 10);
          const [d, , ww] = probe.render(BLOCK);
          delay.set(d, start);
          w.set(ww, start);
        }
        const frames = speedCents(delay, w, 2 ** (pitch / 12), SR / 50);
        expect(Math.max(...frames.map(Math.abs)) / 100, `pitch ${pitch}`).toBeLessThan(most);
        // It does glide: W gets there, at 0.03 samples per sample (4 320 samples: 3.0 s for the range).
        expect(w[Math.round(7.5 * SR)]).toBeCloseTo(4800, 2);
        expect(w[Math.round(11.5 * SR)]).toBeCloseTo(480, 2);
      }
      // A held tone through the jumps steps no further than it does with Window held.
      const tone = sine(SR * 9, 440, 0.25);
      const u = await unit({ pitch: 7, mix: 100, window: 10 });
      const [jumped] = sweep(u, tone, tone, (t) => u.set('window', t < 1 / 3 ? 10 : t < 2 / 3 ? 100 : 10));
      let steady = 0;
      for (const window of [10, 100]) steady = Math.max(steady, maxStep((await unit({ pitch: 7, mix: 100, window })).render(tone)[0].subarray(SR)));
      expect(maxStep(jumped.subarray(SR))).toBeLessThan(steady * 1.25);
    }, 60_000);

    it('a saved Window the host writes a block late is taken at once, not glided in from 50 ms', async () => {
      const probe = await heads({ pitch: 7 });
      probe.render(BLOCK * 2);
      probe.set('window', 10);
      const [, , w] = probe.render(BLOCK);
      expect(w[BLOCK - 1]).toBeCloseTo(480, 2);
    });

    it('held tones come out the shifted tone, median ≥ 15 dB over the rest, at +7 st / 50 ms', async () => {
      // 24 tones, log-spaced 100 Hz … 3 kHz; per 10 ms frame, the share of the output that is the shifted tone.
      const n = SR * 2;
      const F = SR / 100;
      const results: number[] = [];
      for (let k = 0; k < 24; k++) {
        const f0 = 100 * 30 ** (k / 23) * 1.0137;
        const ft = f0 * 2 ** (7 / 12);
        const [out] = (await unit({ pitch: 7, mix: 100 })).render(sine(n, f0));
        let tone = 0;
        let all = 0;
        for (let s0 = SR / 2; s0 + F <= n; s0 += F) {
          let a = 0;
          let b = 0;
          for (let i = s0; i < s0 + F; i++) {
            const w = (2 * Math.PI * ft * i) / SR;
            a += out[i] * Math.cos(w);
            b += out[i] * Math.sin(w);
            all += out[i] * out[i];
          }
          a *= 2 / F;
          b *= 2 / F;
          tone += ((a * a + b * b) / 2) * F;
        }
        results.push(Math.min(60, 10 * Math.log10(tone / Math.max(1e-20, all - tone))));
      }
      results.sort((x, y) => x - y);
      expect(results[12]).toBeGreaterThanOrEqual(15);
    }, 60_000);
  });

  describe('anti-aliasing', () => {
    it.each([0, 70])('a sine shifted past 0.6·SR comes out ≤ −35 dB, past 0.75·SR ≤ −60 dB (Feedback %i %)', async (feedback) => {
      for (const [pitch, hz] of [[24, 7200], [12, 14400], [12, 15000], [24, 10000], [12, 18000], [24, 9000]]) {
        const shifted = (hz * 2 ** (pitch / 12)) / SR;
        const input = sine(SR * 2, hz);
        const [out] = (await unit({ pitch, mix: 100, feedback })).render(input);
        const level = db(rms(out.subarray(SR / 2)) / rms(input));
        expect(level, `${hz} Hz +${pitch} st`).toBeLessThanOrEqual(shifted >= 0.75 ? -60 : -35);
      }
    }, 60_000);
  });

  describe('level', () => {
    it.each([48000, 44100])('pink and bass-heavy noise stay within ±2 dB at every corner, at %i Hz', async (sampleRate) => {
      const n = sampleRate * 8;
      for (const [name, make] of [['pink', (seed: number) => pink(n, seed)], ['low-passed 200 Hz', (seed: number) => lowNoise(n, 200, sampleRate, seed)]] as const) {
        const left = make(1);
        const right = make(2);
        for (const [pitch, window, feedback] of CORNERS) {
          const [outL, outR] = (await unit({ pitch, window, feedback, mix: 100 }, sampleRate)).render(left, right);
          const from = sampleRate * 2;
          const level = db(Math.hypot(rms(outL.subarray(from)), rms(outR.subarray(from))) / Math.hypot(rms(left.subarray(from)), rms(right.subarray(from))));
          expect(Math.abs(level), `${name} ${pitch} st / ${window} ms / ${feedback} %`).toBeLessThanOrEqual(2);
        }
      }
    }, 120_000);

    it('Fine or Spread alone hold the level over two of their window\'s cycles', async () => {
      // 10 ct at 50 ms: one cycle every 8.6 s.
      const n = SR * 18;
      const left = pink(n, 1);
      const right = pink(n, 2);
      for (const values of [{ fine: 10 }, { spread: 10 }] as Record<string, number>[]) {
        const [outL, outR] = (await unit({ ...values, mix: 100 })).render(left, right);
        const level = db(Math.hypot(rms(outL.subarray(SR)), rms(outR.subarray(SR))) / Math.hypot(rms(left.subarray(SR)), rms(right.subarray(SR))));
        expect(Math.abs(level), JSON.stringify(values)).toBeLessThanOrEqual(2);
      }
    }, 60_000);
  });

  describe('robust', () => {
    it('a Pitch sweep −24 → +24 through 0 and a Spread sweep don\'t click', async () => {
      const tone = sine(SR * 4, 220, 0.5);
      // The steepest a clean sine can step: the highest shifted tone (880 Hz) at the copy's level (×1.1) and
      // the filter's ripple.
      const clean = 0.5 * 1.1 * 1.12 * Math.sin((2 * Math.PI * 880) / SR);
      const u = await unit({ mix: 100 });
      const [pitched] = sweep(u, tone, tone, (t) => u.set('pitch', Math.round(-24 + 48 * t)));
      expect(maxStep(pitched)).toBeLessThan(clean);
      const v = await unit({ mix: 100 });
      const [left, right] = sweep(v, tone, tone, (t) => v.set('spread', 50 * Math.sin(Math.PI * t)));
      expect(Math.max(maxStep(left), maxStep(right))).toBeLessThan(clean);
    }, 60_000);

    it('at 192 kHz and Window 100 ms the window is held inside the line, and every sample is finite', async () => {
      const [, , w] = (await heads({ pitch: 7, window: 100 }, 192000)).render(BLOCK);
      expect(w[BLOCK - 1]).toBe(16384 - 6);
      const input = pink(192000 * 2, 5);
      const [l, r] = (await unit({ pitch: 7, window: 100, mix: 100, feedback: 70 }, 192000)).render(input);
      expect(allFinite(l, r)).toBe(true);
      expect(Math.abs(db(rms(l.subarray(192000)) / rms(input)))).toBeLessThanOrEqual(2);
    }, 60_000);

    it('ten minutes at Feedback 90 %, Pitch ±24, Window 10 and 100 ms: finite, and the level doesn\'t grow', async () => {
      for (const [pitch, window] of [[24, 10], [24, 100], [-24, 10], [-24, 100]]) {
        const u = await unit({ pitch, window, feedback: 90, mix: 100 });
        const minutes: number[] = [];
        for (let minute = 0; minute < 10; minute++) {
          let sum = 0;
          for (let second = 0; second < 60; second++) {
            const chunk = noise(SR, 0.5, minute * 60 + second + 1);
            const [l, r] = u.render(chunk, chunk);
            if (!allFinite(l, r)) throw new Error(`non-finite at ${pitch} st / ${window} ms, ${minute} min ${second} s`);
            sum += rms(l) ** 2;
          }
          minutes.push(Math.sqrt(sum / 60));
        }
        expect(db(minutes[9] / minutes[1]), `${pitch} st / ${window} ms`).toBeLessThan(1);
      }
    }, 300_000);

    it('stays finite, with no denormal, from a fresh unit at any defaults and while every control is swept', async () => {
      for (const values of [{}, { pitch: 7 }, { pitch: -24, feedback: 90, window: 10 }, { spread: 50, window: 100 }, { wetOnly: 1, mix: 100 }] as Record<string, number>[]) {
        const fresh = (await unit(values)).render(noise(SR / 10, 0.5, 2));
        expect(allFinite(...fresh) && noDenormal(...fresh), JSON.stringify(values)).toBe(true);
      }
      const u = await unit();
      const input = noise(SR * 6, 0.5, 3);
      const out = sweep(u, input, input, (t) => {
        u.set('pitch', Math.round(24 * Math.sin(2 * Math.PI * 3 * t)));
        u.set('fine', 50 * Math.sin(2 * Math.PI * 5 * t));
        u.set('spread', 25 + 25 * Math.sin(2 * Math.PI * 4 * t));
        u.set('window', 55 + 45 * Math.sin(2 * Math.PI * 2 * t));
        u.set('feedback', 45 + 45 * Math.sin(2 * Math.PI * 7 * t));
        u.set('mix', 50 + 50 * Math.sin(2 * Math.PI * 6 * t));
        u.set('trim', -12 + 12 * Math.sin(2 * Math.PI * 1 * t));
      });
      expect(allFinite(...out) && noDenormal(...out)).toBe(true);
      // Then back to the defaults: the input again, bit for bit (Level 0 dB is unity).
      for (const [key, value] of [['pitch', 0], ['fine', 0], ['spread', 0], ['window', 50], ['feedback', 0], ['mix', 50], ['trim', 0]] as const) u.set(key, value);
      u.render(input.subarray(0, SR));
      const tail = input.subarray(SR, SR * 2);
      expect(maxDiff(u.render(tail)[0], tail)).toBe(0);
    }, 60_000);
  });
});
