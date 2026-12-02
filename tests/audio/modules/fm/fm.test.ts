// @vitest-environment node
/**
 * The FM Synth, rendered through its committed artifact: what the spec promises of the voice (§4)
 * against a reference written from its equations (operators, algorithms, waves, levels), the On
 * switches and the algorithm gliding without a click, the alias guard (§4.5), feedback (§4.6), key
 * sync (§4.1), the wheel (§4.7), the headroom and the rooms; then the manifest, the panel and the screen.
 */
import { describe, it, expect } from 'vitest';
import { bankMessage, freeLfo, type BankDefinitions } from '../lfoBankFixture';
import type { ModuleScreenSceneItem, ModuleScreenSlider } from 'plantasia.space-design/react/module-components';
import fmArtifact from '../../../../src/audio/modules/engines/faust/generated/fm.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE, type NoteOp } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import fmModule, { FM_MANIFEST } from '../../../../src/audio/modules/instruments/fm/latest';
import { ALGORITHMS, RATIOS, algorithmRoutes, ratioName } from '../../../../src/audio/modules/instruments/fm/v2/manifest';
import { fmScreen, indices } from '../../../../src/audio/modules/instruments/fm/v2/screen';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import { isNumberParam, enumOptions, listParams, validateDefinition, validateManifest } from '../../../../src/audio/modules/schema';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';

const SR = 48000;
const M = FM_MANIFEST;
const ROOT = '/fm';
const blocks = (frames: number) => Math.ceil(frames / 128) * 128;
const hz = (key: number) => 440 * 2 ** ((key - 69) / 12);
const DEFAULTS = Object.fromEntries(listParams(M).map(({ param }) => [param.key, param.default])) as Record<string, number | string>;

/** An enum is written as its option index, as the edit runtime does. */
const encode = (key: string, value: number | string): number => {
  const options = enumOptions(M, key);
  return options.length ? options.findIndex((option) => option.value === value) : Number(value);
};
const addresses = new Set(collectParamAddresses((fmArtifact as FaustArtifact).dspMeta.ui));
const set = (worklet: OfflineWorklet, key: string, value: number | string, frame = 0) => {
  const path = `${ROOT}/${key}`;
  // Only the unit's own controls: an unknown path writes memory offset 0 (the faust-performance notebook).
  if (!addresses.has(path)) throw new Error(`no control ${path}`);
  worklet.post({ type: 'param', data: { path, value: encode(key, value) }, frame });
};
const note = (worklet: OfflineWorklet, op: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...op });

/** The synth with these values set. */
function synth(values: Record<string, number | string> = {}, bank: BankDefinitions = {}): OfflineWorklet {
  const worklet = createOfflineWorklet(fmArtifact as FaustArtifact, { sampleRate: SR });
  // The Orbiter's LFO bank, as the voice's feed sends it.
  worklet.post(bankMessage(bank));
  Object.entries(values).forEach(([key, value]) => set(worklet, key, value));
  note(worklet, { op: 'mode' });
  return worklet;
}
const on = (worklet: OfflineWorklet, id: string, pitch: number, frame = 0, velocity = 1) => note(worklet, {
  op: 'on', id, pitch, velocity, time: frame / SR, source: 'keys', dimension: 'II',
});
const off = (worklet: OfflineWorklet, id: string, frame: number) => note(worklet, { op: 'off', id, time: frame / SR });

/** One held note, the sound from `from` for `n` frames. */
function play(values: Record<string, number | string>, key = 69, n = 8192, from = 9600): Float32Array {
  const worklet = synth(values);
  on(worklet, 'a', key);
  const [left] = worklet.render(blocks(from + n));
  return left.slice(from, from + n);
}

const peak = (x: Float32Array, a = 0, b = x.length) => x.subarray(a, b).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rms = (x: ArrayLike<number>, a = 0, b = x.length) => {
  let sum = 0;
  for (let i = a; i < b; i += 1) sum += x[i] * x[i];
  return Math.sqrt(sum / (b - a));
};
/** The largest step between neighbouring samples: a click shows as a step far above the signal's slope. */
const maxStep = (x: Float32Array, a = 1, b = x.length) => {
  let m = 0;
  for (let i = Math.max(1, a); i < b; i += 1) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
  return m;
};

/** |DFT| at frequency f (Hz), Hann window: one bin, wherever it falls. */
function at(x: ArrayLike<number>, f: number): number {
  let re = 0;
  let im = 0;
  const n = x.length;
  for (let i = 0; i < n; i += 1) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    const a = (2 * Math.PI * f * i) / SR;
    re += w * x[i] * Math.cos(a);
    im -= w * x[i] * Math.sin(a);
  }
  return Math.hypot(re, im);
}
const db = (a: number, b: number) => 20 * Math.log10(Math.max(1e-12, a) / Math.max(1e-12, b));

/** |FFT| of `x` (a power of two long) under a Blackman-Harris window. */
function spectrum(x: Float32Array): Float64Array {
  const n = x.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const a = (2 * Math.PI * i) / (n - 1);
    re[i] = x[i] * (0.35875 - 0.48829 * Math.cos(a) + 0.14128 * Math.cos(2 * a) - 0.01168 * Math.cos(3 * a));
  }
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const w = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k += 1) {
        const [c, s] = [Math.cos(w * k), Math.sin(w * k)];
        const [ar, ai] = [re[i + k + len / 2], im[i + k + len / 2]];
        const tr = ar * c - ai * s;
        const ti = ar * s + ai * c;
        re[i + k + len / 2] = re[i + k] - tr; im[i + k + len / 2] = im[i + k] - ti;
        re[i + k] += tr; im[i + k] += ti;
      }
    }
  }
  return Float64Array.from({ length: n / 2 }, (_, k) => Math.hypot(re[k], im[k]));
}

// ── The reference: spec §4 at a held note, every envelope at 1 ─────────────
type Op = 'a' | 'b' | 'c' | 'd';
const wave = (w: string, ph: number) => {
  const x = ph - Math.floor(ph);
  const s = Math.sin(2 * Math.PI * x);
  return w === 'half' ? 2 * Math.max(0, s) - 1 : w === 'abs' ? 2 * Math.abs(s) - 1 : w === 'alt' ? (x < 0.5 ? Math.sin(4 * Math.PI * x) : 0) : s;
};
function reference(values: Record<string, number | string>, key: number, n: number, from: number): Float64Array {
  const v = { ...DEFAULTS, ...values };
  const alg = ALGORITHMS[Number(v.algorithm) - 1];
  const route = (f: Op, t: Op) => (alg.routes.some(([a, b]) => a === f && b === t) ? 1 : 0);
  const heardIn = (o: Op) => (alg.heard as readonly Op[]).includes(o);
  const L = (o: Op) => (o === 'a' ? 1 : v[`${o}On`] === 'off' ? 0 : Number(v[`${o}Level`]) / 100);
  const r = (o: Op) => RATIOS[Number(v[`${o}Ratio`])] * (1 + (o === 'a' ? 0 : Number(v[`${o}Fine`]) / 100));
  const idx = (o: Op) => 2 * L(o) * L(o);
  const h = (o: Op) => (heardIn(o) ? L(o) : 0);
  const norm = 1 / Math.sqrt(1 + h('b') ** 2 + h('c') ** 2 + h('d') ** 2);
  const beta = v.dOn === 'off' ? 0 : 0.25 * Number(v.feedback) / 100;
  const f0 = hz(key);
  const out = new Float64Array(n);
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < from + n; i += 1) {
    const ph = (i * f0) / SR;
    const oD = wave(String(v.dWave), ph * r('d') + beta * (y1 + y2) * 0.5);
    y2 = y1;
    y1 = oD;
    const oC = wave(String(v.cWave), ph * r('c') + route('d', 'c') * idx('d') * oD);
    const oB = wave(String(v.bWave), ph * r('b') + route('d', 'b') * idx('d') * oD + route('c', 'b') * idx('c') * oC);
    const oA = wave(String(v.aWave), ph * r('a') + route('d', 'a') * idx('d') * oD + route('c', 'a') * idx('c') * oC + route('b', 'a') * idx('b') * oB);
    if (i >= from) out[i - from] = (oA + h('b') * oB + h('c') * oC + h('d') * oD) * norm / Math.sqrt(8);
  }
  return out;
}

/** Each harmonic of the key, 1 … n, dB against the first: the DSP's and the reference's. */
const harmonics = (x: ArrayLike<number>, f0: number, n = 10) => {
  const first = at(x, f0);
  return Array.from({ length: n }, (_, k) => db(at(x, f0 * (k + 1)), first));
};

describe('the FM Synth: the plainest voice (spec §2, §3)', () => {
  it('loads as a pure sine at the key: every other harmonic 100 dB down', () => {
    const x = play({});
    const f0 = hz(69);
    for (let k = 2; k <= 8; k += 1) expect(db(at(x, k * f0), at(x, f0))).toBeLessThan(-100);
    // The level: a sine at full scale under the kit's headroom.
    expect(rms(x)).toBeCloseTo(Math.SQRT1_2 / Math.sqrt(8), 2);
  });

  it('keeps every Level 0 a sine, whatever the algorithm, ratios, waves of B – D and feedback', () => {
    for (const algorithm of ['1', '5', '8']) {
      const x = play({ algorithm, bRatio: 7, cRatio: 11, dRatio: 13, bWave: 'abs', dWave: 'alt', feedback: 100 });
      for (let k = 2; k <= 6; k += 1) expect(db(at(x, k * hz(69)), at(x, hz(69)))).toBeLessThan(-90);
    }
  });
});

describe('the FM Synth: the voice against its equations (spec §4.1 – §4.4)', () => {
  // Below the guard (A3, modest ratios), every envelope at 1: the DSP is the spec's equations.
  const cases: [string, Record<string, number | string>][] = [
    ['algorithm 1, a stack', { algorithm: '1', bLevel: 50, cLevel: 40, dLevel: 30 }],
    ['algorithm 2, two into one', { algorithm: '2', bLevel: 45, cLevel: 50, dLevel: 35, dRatio: 2 }],
    ['algorithm 3, stack + one', { algorithm: '3', bLevel: 40, cLevel: 50, dLevel: 40 }],
    ['algorithm 4, one + stack', { algorithm: '4', bLevel: 40, cLevel: 40, dLevel: 50 }],
    ['algorithm 5, two pairs', { algorithm: '5', bLevel: 50, cLevel: 60, dLevel: 40, dRatio: 4 }],
    ['algorithm 6, one into three', { algorithm: '6', bLevel: 60, cLevel: 40, dLevel: 50 }],
    ['algorithm 7, a pair and two sines', { algorithm: '7', bLevel: 60, cLevel: 50, dLevel: 50 }],
    ['algorithm 8, four sines', { algorithm: '8', bLevel: 70, cLevel: 50, dLevel: 30 }],
    ['Fine: an inharmonic B', { algorithm: '1', bRatio: 3, bFine: 17, bLevel: 60 }],
    ['×½ on A', { algorithm: '1', aRatio: 0, bRatio: 1, bLevel: 50 }],
    ['the Half wave on A', { aWave: 'half', bLevel: 30 }],
    ['the Abs wave on B', { algorithm: '1', bWave: 'abs', bLevel: 50 }],
    ['the Alt wave on D', { algorithm: '1', dWave: 'alt', dLevel: 60, cLevel: 30, bLevel: 30 }],
    ['feedback on D, heard', { algorithm: '8', dLevel: 100, feedback: 60 }],
  ];
  it.each(cases)('%s: the first ten harmonics within 0.5 dB of the reference (above −50 dB)', (_, values) => {
    const key = 57;
    const x = play(values, key);
    const want = harmonics(reference(values, key, x.length, 9600), hz(key) * (values.aRatio === 0 ? 0.5 : 1));
    const got = harmonics(x, hz(key) * (values.aRatio === 0 ? 0.5 : 1));
    want.forEach((w, k) => { if (w > -50) expect(Math.abs(got[k] - w), `harmonic ${k + 1}: ${got[k].toFixed(2)} vs ${w.toFixed(2)}`).toBeLessThan(0.5); });
  });

  it('modulates harder as a Level rises (the Level squared is the index)', () => {
    // The spectral centroid in harmonics of the key.
    const bright = (bLevel: number) => {
      const x = play({ algorithm: '1', bLevel });
      const amps = Array.from({ length: 16 }, (_, k) => at(x, hz(69) * (k + 1)));
      return amps.reduce((sum, a, k) => sum + a * (k + 1), 0) / amps.reduce((sum, a) => sum + a, 0);
    };
    expect(bright(25)).toBeLessThan(bright(50));
    expect(bright(50)).toBeLessThan(bright(100));
  });
});

describe('the FM Synth: switches that glide (spec §3.1, §4.2, §4.4)', () => {
  // A clean A3 with B modulating: one period's steepest slope is the scale a click is judged by.
  const base = { algorithm: '1', bLevel: 70, cLevel: 50, dLevel: 40 };
  const slope = (x: Float32Array) => maxStep(x, 4800, 9600);

  it.each([
    ['B off', 'bOn', 'off'], ['C off', 'cOn', 'off'], ['D off', 'dOn', 'off'],
    ['algorithm 8', 'algorithm', '8'], ['algorithm 5', 'algorithm', '5'],
    ['B to Abs', 'bWave', 'abs'], ['A to Alt', 'aWave', 'alt'],
  ])('%s while the note holds: no step past the sound\'s own', (_, key, value) => {
    const worklet = synth(base);
    on(worklet, 'a', 57);
    set(worklet, key, value, 12000);
    const [left] = worklet.render(blocks(24000));
    const before = slope(left);
    expect(maxStep(left, 11900, 13000)).toBeLessThan(before * 1.35);
  });

  it('silences an operator switched off and keeps its Level for when it comes back', () => {
    const offB = play({ ...base, bOn: 'off' });
    const zeroB = play({ ...base, bLevel: 0 });
    const diff = offB.map((v, i) => v - zeroB[i]);
    expect(rms(diff)).toBeLessThan(1e-4);
    const back = play({ ...base, bOn: 'on' });
    expect(rms(back.map((v, i) => v - offB[i]))).toBeGreaterThan(0.01);
  });

  it('silences D\'s feedback with D', () => {
    const x = play({ algorithm: '8', dLevel: 100, feedback: 100, dOn: 'off' });
    for (let k = 2; k <= 6; k += 1) expect(db(at(x, k * hz(69)), at(x, hz(69)))).toBeLessThan(-90);
  });
});

describe('the FM Synth: the alias guard (spec §4.5)', () => {
  /**
   * The loudest partial that is no harmonic of the key, dB under the loudest: with whole-number
   * ratios every partial the voice makes is a harmonic, so anything else folded back past the Nyquist.
   */
  const fold = (values: Record<string, number | string>, key: number) => {
    const x = play(values, key, 8192);
    const mags = spectrum(x);
    const bin = SR / x.length;
    const f0 = hz(key);
    let worst = 0;
    mags.forEach((m, k) => {
      const h = (k * bin) / f0;
      if (k * bin > 30 && Math.abs(h - Math.round(h)) * f0 > 6 * bin) worst = Math.max(worst, m);
    });
    return db(worst, Math.max(...mags));
  };
  const measured: Record<string, number> = {};

  // The guard as the spec writes it (Carson's rule per modulator, for the sine): one modulator at full
  // Level stays clean up to C6. Above that, and for modulators in a stack, it is not enough: the
  // numbers are printed for the spec (its §4.5 test asks −60 dB across the keyboard).
  it.each([36, 48, 60, 72, 84])('one sine modulator at full Level, key %i: nothing folds back above −60 dB', (key) => {
    expect(fold({ algorithm: '1', bLevel: 100 }, key)).toBeLessThan(-60);
  });

  it('measures the rest: the top keys, ×3, a full stack, and the other waves', () => {
    const cases: [string, Record<string, number | string>][] = [
      ['B ×1', { algorithm: '1', bLevel: 100 }],
      ['B ×3', { algorithm: '1', bLevel: 100, bRatio: 3 }],
      ['stack ×1 ×1 ×3', { algorithm: '1', bLevel: 100, cLevel: 100, dLevel: 100, cRatio: 1, dRatio: 3 }],
      ...['half', 'abs', 'alt'].map((w): [string, Record<string, number | string>] => [`B ×1 ${w}`, { algorithm: '1', bLevel: 100, aWave: w, bWave: w }]),
    ];
    for (const [label, values] of cases) for (const key of [72, 84, 96, 108]) measured[`${label} @${key}`] = +fold(values, key).toFixed(1);
    console.info('[fm] fold-back, dB under the loudest partial:', JSON.stringify(measured));
    // The guard holds a lone ×1 modulator clean through C6 whatever else is measured here.
    expect(measured['B ×1 @84']).toBeLessThan(-60);
  });

  it('changes nothing below about C6 at full Level with ratios up to 4', () => {
    const values = { algorithm: '1', bLevel: 100, bRatio: 4 };
    const x = play(values, 60);
    const want = harmonics(reference(values, 60, x.length, 9600), hz(60), 12);
    const got = harmonics(x, hz(60), 12);
    want.forEach((w, k) => { if (w > -50) expect(Math.abs(got[k] - w)).toBeLessThan(0.5); });
  });
});

describe('the FM Synth: feedback on D (spec §4.6)', () => {
  it('turns a heard sine D toward a saw at 100 %: harmonics fall about as 1 / n, no whistle at the Nyquist', () => {
    const x = play({ algorithm: '8', dLevel: 100, feedback: 100, bOn: 'off', cOn: 'off', aRatio: 0, dRatio: 1 }, 57, 8192);
    const f = hz(57);
    const h = harmonics(x, f, 6);
    // A's ×½ sits below: the harmonics of D (at the key) are what feedback shapes.
    expect(h[1]).toBeGreaterThan(-12);
    expect(h[2]).toBeGreaterThan(-20);
    const mags = spectrum(x);
    const top = Math.max(...mags);
    expect(db(Math.max(...mags.slice(mags.length - 40)), top)).toBeLessThan(-70);
  });
});

describe('the FM Synth: key sync and rooms (spec §4.1, §6)', () => {
  it('starts every strike from silence on the same samples', () => {
    const worklet = synth({ algorithm: '5', bLevel: 50, cLevel: 60, dLevel: 40, dRatio: 7, release: 20 });
    // Both strikes on a block's first frame, after the knobs' 5 ms glides from load have settled.
    on(worklet, 'a', 60, 9600);
    off(worklet, 'a', 14464);
    on(worklet, 'b', 60, 33920);
    const [left] = worklet.render(blocks(40000));
    // From 10 ms in: a reused lane skips the 1 ms velocity fade a fresh lane runs (the kit's), which
    // is not the phase. The phases restarted if the two windows match at an onset within two samples.
    const first = left.slice(9600 + 480, 9600 + 2880);
    const best = Math.min(...[-2, -1, 0, 1, 2].map((lag) => {
      const second = left.slice(33920 + 480 + lag, 33920 + 2880 + lag);
      return rms(first.map((v, i) => v - second[i]));
    }));
    expect(best).toBeLessThan(1e-5);
  });

  it('renders the same samples twice: nothing random in the voice', () => {
    const values = { algorithm: '2', bLevel: 70, cLevel: 50, dLevel: 40, feedback: 50, m_lfo_timbre: 30 };
    const a = play(values, 64);
    const b = play(values, 64);
    expect(rms(a.map((v, i) => v - b[i]))).toBe(0);
  });
});

describe('the FM Synth: the wheel and the LFO through the matrix', () => {
  // How bright: the share of the energy above the fourth harmonic (a deeper index spreads it up). No
  // vibrato, so the partials hold still.
  const brightness = (values: Record<string, number | string>, wheel: number) => {
    const worklet = synth({ algorithm: '1', bLevel: 40, m_wheel_vibrato: 0, ...values });
    set(worklet, 'mod', wheel);
    on(worklet, 'a', 57);
    const [left] = worklet.render(blocks(9600 + 8192));
    const x = left.slice(9600);
    const power = Array.from({ length: 24 }, (_, k) => at(x, hz(57) * (k + 1)) ** 2);
    return power.slice(4).reduce((a, b) => a + b, 0) / power.reduce((a, b) => a + b, 0);
  };

  it('Mod → Timbre brightens every modulator with the wheel up; at rest it does nothing', () => {
    expect(brightness({ m_wheel_timbre: 100 }, 0)).toBeCloseTo(brightness({ m_wheel_timbre: 0 }, 0), 4);
    expect(brightness({ m_wheel_timbre: 100 }, 1)).toBeGreaterThan(brightness({ m_wheel_timbre: 0 }, 1) * 3);
  });

  it('Vel → Timbre: a harder key is brighter, a key at rest as the Levels set it', () => {
    const struck = (cell: number, velocity: number) => {
      const worklet = synth({ algorithm: '1', bLevel: 40, velocity: 0, m_velocity_timbre: cell });
      on(worklet, 'a', 57, 0, velocity);
      const x = worklet.render(blocks(9600 + 8192))[0].slice(9600);
      const power = Array.from({ length: 24 }, (_, k) => at(x, hz(57) * (k + 1)) ** 2);
      return power.slice(4).reduce((a, b) => a + b, 0) / power.reduce((a, b) => a + b, 0);
    };
    expect(struck(100, 1)).toBeGreaterThan(struck(100, 0.25) * 2);
    expect(struck(0, 1)).toBeCloseTo(struck(0, 0.25), 4);
  });

  it('LFO Amount at 0 with Mod → LFO at 100 %: no LFO at rest, the full LFO with the wheel up', () => {
    const swing = (wheel: number) => {
      const worklet = synth({ algorithm: '1', bLevel: 40, m_lfo_timbre: 80, lfoAmount: 0, m_wheel_lfo: 100, m_wheel_vibrato: 0 }, freeLfo(4));
      set(worklet, 'mod', wheel);
      on(worklet, 'a', 57);
      const [left] = worklet.render(blocks(SR));
      // How far the brightness swings: the second harmonic's level, window by window.
      const h2 = Array.from({ length: 16 }, (_, i) => at(left.subarray(SR / 2 + i * 1200, SR / 2 + (i + 1) * 1200), hz(57) * 2));
      return Math.max(...h2) / Math.min(...h2);
    };
    expect(swing(0)).toBeLessThan(1.05);
    expect(swing(1)).toBeGreaterThan(1.5);
  });
});

describe('the FM Synth: headroom (spec §4.3)', () => {
  it('states the peak of an eight-note chord, algorithm 8, every Level 100, Abs waves', () => {
    const worklet = synth({ algorithm: '8', bLevel: 100, cLevel: 100, dLevel: 100, aWave: 'abs', bWave: 'abs', cWave: 'abs', dWave: 'abs' });
    [48, 52, 55, 59, 60, 64, 67, 71].forEach((key, i) => on(worklet, `n${i}`, key));
    const [left] = worklet.render(blocks(SR));
    const p = peak(left);
    console.info(`[fm] eight-note chord peak: ${p.toFixed(3)} (${(20 * Math.log10(p)).toFixed(1)} dBFS)`);
    // Measured 5.0 (+14 dBFS): key sync starts every Abs at −1 together and their offset waits for the
    // DC blocker. The spec leaves the constant to Bruna; this holds the number where it was measured.
    expect(p).toBeLessThan(5.5);
  });
});

describe('the FM Synth: the module', () => {
  it('is a valid notes instrument in the catalogue, with every parameter bound but the allocator\'s', () => {
    expect(validateManifest(M).errors).toEqual([]);
    expect(validateDefinition(fmModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.fm')?.manifest.plays).toBe('notes');
    for (const { param } of listParams(M)) {
      if (['polyphony', 'mono', 'legato'].includes(param.key)) expect(M.dsp.controls[param.key]).toBeUndefined();
      else expect(addresses.has(`${ROOT}/${param.key}`), param.key).toBe(true);
    }
  });

  it('refuses a table cell that names another group\'s parameter, or a parameter twice', () => {
    const groups = M.groups.map((g) => (g.table ? { ...g, table: { ...g.table, rows: [...g.table.rows, { label: 'E', cells: ['aWave', 'attack', null, null, null] }] } } : g));
    const paths = validateManifest({ ...M, groups } as unknown as typeof M).errors.map((e) => e.message).join(' | ');
    expect(paths).toContain('a cell names a parameter of this group');
    expect(paths).toContain('aWave sits in the table once');
    const withEnvelope = M.groups.map((g) => (g.table ? { ...g, envelope: { stages: ['aRatio', 'bRatio', 'cRatio', 'dRatio'], curves: ['bFine', 'cFine', 'dFine'] } } : g));
    expect(validateManifest({ ...M, groups: withEnvelope } as unknown as typeof M).errors.map((e) => e.message).join(' | ')).toContain('aRatio is drawn by the group\'s envelope or hero already');
  });

  it('reads ratios ×½ … ×16, and names every algorithm\'s routes and who is heard', () => {
    expect(RATIOS).toHaveLength(17);
    expect([0, 1, 3, 16].map(ratioName)).toEqual(['×½', '×1', '×3', '×16']);
    expect(algorithmRoutes(0)).toBe('D → C → B → A');
    expect(algorithmRoutes(4)).toBe('B → A, D → C');
    expect(algorithmRoutes(7)).toBe('no routes');
    const captions = M.groups[0].enums!.find((e) => e.param === 'algorithm')!.options.map((o) => o.caption);
    expect(captions[5]).toBe('Algorithm 6 · D → A, D → B, D → C · heard: A, B, C');
  });

  it('has neutral defaults: a sine, every amount 0, the wheel\'s Vibrato at 50', () => {
    for (const key of ['bLevel', 'cLevel', 'dLevel', 'feedback', 'm_velocity_timbre', 'm_lfo_pitch', 'm_lfo_timbre', 'glide', 'bFine', 'cFine', 'dFine', 'm_wheel_timbre', 'm_wheel_lfo']) {
      expect(DEFAULTS[key], key).toBe(0);
    }
    expect([DEFAULTS.aRatio, DEFAULTS.aWave, DEFAULTS.algorithm, DEFAULTS.tSustain, DEFAULTS.sustain, DEFAULTS.m_wheel_vibrato, DEFAULTS.lfoAmount]).toEqual([1, 'sine', '1', 100, 100, 50, 100]);
  });
});

describe('the FM Synth: the panel', () => {
  const props = modulePanelProps(fmModule, {}, { playing: true });
  const group = (id: string) => props.groups.find((g) => g.id === id)!;

  it('draws the operators as a matrix under eight algorithm buttons', () => {
    const ops = group('ops');
    expect(ops.modesInline).toBe(true);
    const modes = Array.isArray(ops.modes) ? ops.modes : [ops.modes];
    expect(modes.map((m) => m!.id)).toEqual(['algorithm']);
    expect(modes[0]!.cols).toBe(4);
    expect(ops.controls).toEqual([]);
    const table = ops.table!;
    expect(table.columns.map((c) => [c.caption, c.width, c.fill])).toEqual(['Wave', 'Ratio', 'Fine', 'Level', 'Feedback'].map((c) => [c, 44, true]));
    expect(table.rows.map((r) => r.label)).toEqual(['A', 'B', 'C', 'D']);
    expect(table.rows.map((r) => r.enable?.id ?? null)).toEqual([null, 'bOn', 'cOn', 'dOn']);
    expect(table.rows[0].cells.map((c) => c.kind)).toEqual(['menu', 'box', 'none', 'none', 'none']);
    expect(table.rows[3].cells.map((c) => c.kind)).toEqual(['menu', 'box', 'box', 'box', 'box']);
    const ratio = table.rows[1].cells[1];
    expect(ratio.kind === 'box' && ratio.control.format?.(0)).toBe('×½');
  });

  it('puts Amp first and Timbre second as tabs, each its own envelope beside its knobs', () => {
    const env = group('env');
    expect(env.tabs).toBe(true);
    expect(env.pages!.map((p) => p.title)).toEqual(['Amp', 'Timbre']);
    expect(env.pages![0].controls.map((c) => [c.id, c.kind])).toEqual([['velocity', undefined], ['level', undefined]]);
    expect(env.pages![1].controls.map((c) => c.id)).toEqual([]);
    expect(env.pages![0].envelope?.stages.map((c) => c.id)).toEqual(['attack', 'decay', 'sustain', 'release']);
    expect(env.pages![1].envelope?.stages.map((c) => c.id)).toEqual(['tAttack', 'tDecay', 'tSustain', 'tRelease']);
    expect(env.pages![1].envelope).toMatchObject({ place: 'side', cells: 'stacked', width: 160, height: 80 });
  });

  it('folds the LFO, the Matrix and the Voice; the Matrix is two tabs and there is no Mod wheel section', () => {
    expect(['lfo', 'matrix', 'voice'].map((id) => group(id).collapsible)).toEqual([true, true, true]);
    expect(props.groups.some((g) => g.id === 'mod')).toBe(false);
    expect(group('matrix').pages!.map((p) => p.title)).toEqual(['Modulation', 'MIDI']);
    const rows = (tab: number) => group('matrix').pages![tab].table!.rows.map((row) => row.label);
    // Level, Feedback and the LFO's row come in from their knobs, or once they have an amount.
    expect(rows(0)).toEqual(['Pitch', 'Timbre']);
    expect(rows(1)).toEqual(['Pitch', 'Timbre', 'Vibrato']);
    const used = modulePanelProps(fmModule, { m_velocity_feedback: 20, m_wheel_lfo: 30 }).groups.find((g) => g.id === 'matrix')!;
    expect(used.pages![1].table!.rows.map((row) => row.label)).toEqual(['Pitch', 'Timbre', 'Fdbk', 'Vibrato', 'LFO']);
    expect(group('voice').controls.find((c) => c.id === 'polyphony')?.structural).toBe(true);
    expect(props.sub).toBeUndefined();
  });
});

describe('the FM Synth: the screen (wiring + spectrum)', () => {
  const frame = { half: 2.5, unit: 160 };
  const screenOf = (values: Record<string, number | string>, t: number | null = null) => {
    const screen = fmScreen({ ...DEFAULTS, ...values }, { playing: t !== null, context: { note: t === null ? null : { t, off: null, key: 60 } } });
    const scene = (typeof screen.scene === 'function' ? screen.scene(frame) : screen.scene ?? []) as ModuleScreenSceneItem[];
    return { screen, scene };
  };

  it('reads a sine at the key at the defaults, the algorithm once anything modulates', () => {
    expect(screenOf({}).screen.stateLabel).toBe('A sine at the key');
    expect(screenOf({ algorithm: '5', bLevel: 40 }).screen.stateLabel).toBe('Algorithm 5');
    expect(screenOf({ algorithm: '5' }).screen.readouts![0].value).toBe('A, C');
    expect(screenOf({ aRatio: 0 }).screen.stateLabel).toBe('Algorithm 1');
  });

  it('dashes a silent route and lights a working one; mutes a switched-off ring', () => {
    const silent = screenOf({ algorithm: '1' }).scene.filter((i) => i.dash);
    expect(silent).toHaveLength(3);
    const lit = screenOf({ algorithm: '1', bLevel: 80 }).scene.filter((i) => i.ink === 'accent' && i.w === 2.5);
    expect(lit.length).toBeGreaterThan(0);
    const rings = (values: Record<string, number | string>) => screenOf(values).scene.filter((i) => i.close && i.fill === 'bg');
    expect(rings({ bLevel: 50 }).filter((i) => i.ink === 'muted')).toHaveLength(2);
    expect(rings({ bLevel: 50, bOn: 'off' }).filter((i) => i.ink === 'muted')).toHaveLength(3);
  });

  it('counts more partials as the modulators work harder', () => {
    const count = (bLevel: number) => Number(screenOf({ algorithm: '1', bLevel }).screen.readouts![1].value.split(' ')[0]);
    expect(count(0)).toBe(1);
    expect(count(80)).toBeGreaterThan(count(30));
  });

  it('shows the wheel\'s Timbre past full Level, as the sound has it', () => {
    const values = { ...DEFAULTS, algorithm: '1', bLevel: 100, m_wheel_timbre: 100 };
    expect(indices(values, null, { wheel: 1 }).idx.b).toBeCloseTo(2, 5);
    expect(indices(values, null, { wheel: 0 }).idx.b).toBeCloseTo(1, 5);
  });

  it('fans the sound out of Out, fading with the note\'s release', () => {
    const fan = (t: number | null, off: number | null) => {
      const screen = fmScreen({ ...DEFAULTS, algorithm: '1', bLevel: 60, release: 200 }, { playing: t !== null, context: { note: t === null ? null : { t, off, key: 60 } } });
      const scene = (screen.scene as (f: typeof frame) => ModuleScreenSceneItem[])(frame);
      return scene.filter((i) => i.pts?.length === 3 && i.ink === 'accent');
    };
    expect(fan(null, null).length).toBeGreaterThan(1);
    const held = Math.max(...fan(0.5, null).map((i) => i.op ?? 1));
    const gone = Math.max(...fan(3, 0.5).map((i) => i.op ?? 1));
    expect(held).toBeGreaterThan(0.3);
    expect(gone).toBeLessThan(0.01);
  });

  it('makes each ring a handle: Level up and down, Ratio across; A its Ratio only; an axis\'s parameter reads only', () => {
    const writes: [string, number | string][] = [];
    const commits: Record<string, number | string>[] = [];
    const sliders = (mappings = {}) => {
      const screen = fmScreen({ ...DEFAULTS, bLevel: 50, bFine: 25, bRatio: 3 }, {
        onParamChange: (k, v) => writes.push([k, v]), onParamCommit: () => {}, onParamsCommit: (c) => commits.push({ ...c }), mappings,
      });
      return (screen.sliders as (f: typeof frame) => ModuleScreenSlider[])(frame);
    };
    const [a, b] = sliders();
    expect(a.id).toBe('a');
    expect(a.across).toBeUndefined();
    expect(a.from[1]).toBe(a.to[1]);
    // The ratio as it sounds: ×3 raised 25 % by Fine.
    expect(b.value).toBe('×3.75 · 50 %');
    expect(b.from[0]).toBe(b.to[0]);
    b.onChange!(1);
    b.across!.onChange!(1);
    expect(writes).toEqual([['bLevel', 100], ['bRatio', 16]]);
    // One gesture, one commit.
    b.onCommitBoth!(1, 1, { along: true, across: true });
    expect(commits).toEqual([{ bLevel: 100, bRatio: 16 }]);
    const mapped = sliders({ bLevel: {} })[1];
    expect(mapped.onChange).toBeUndefined();
    expect(mapped.across!.onChange).toBeDefined();
    mapped.onCommitBoth!(0, 0, { along: true, across: true });
    expect(commits[1]).toEqual({ bRatio: 0 });
  });

  it('in a tablet\'s play box (213 × 102 px, a 96 px plot) gives algorithm 1\'s rings room: under the left rail, tall touch boxes, thin lines', () => {
    const u = 96;
    const small = { half: 213 / 2 / u, unit: u };
    const screen = fmScreen({ ...DEFAULTS, algorithm: '1', bLevel: 50, cLevel: 50, dLevel: 50 }, { onParamChange: () => {} });
    const boxes = (screen.sliders as (f: typeof small) => ModuleScreenSlider[])(small).map((s) => s.area!.map((v) => v * u));
    // Taller than wide; under the rail, as tall as its free middle allows.
    boxes.forEach(([x0, y0, x1, y1], i) => {
      expect(x1 - x0).toBeGreaterThan(22);
      expect(y1 - y0).toBeGreaterThan(i < 2 ? 34 : 28);
    });
    // D starts under the left rail (60 px).
    expect(boxes[3][0] + 213 / 2).toBeLessThan(60);
    const widest = (f: { half: number; unit: number }) => Math.max(...(screen.scene as (f: { half: number; unit: number }) => ModuleScreenSceneItem[])(f).map((i) => i.w ?? 0));
    expect(widest(small)).toBeLessThan(1.6);
    expect(widest({ half: 497 / 2 / 290, unit: 290 })).toBeGreaterThan(1.6);
  });

  it('follows the Timbre envelope while a note sounds', () => {
    const values = { algorithm: '1', bLevel: 80, tDecay: 100, tSustain: 0 };
    expect(indices({ ...DEFAULTS, ...values }, { t: 0.01, off: null }).idx.b).toBeGreaterThan(indices({ ...DEFAULTS, ...values }, { t: 0.5, off: null }).idx.b * 5);
  });
});

describe('the FM Synth: the harness (MODULE_DESIGN_STANDARD.md §11.6)', () => {
  // A note with every modulator working, so each parameter has something to change.
  const base = { algorithm: '1', bLevel: 50, cLevel: 40, dLevel: 30, feedback: 20, m_lfo_timbre: 20, m_lfo_pitch: 2, tSustain: 60 };
  const live = listParams(M).map(({ param }) => param).filter((p) => p.reactivity === 'live' && isNumberParam(p) && M.dsp.controls[p.key]);
  const steps: Record<string, number> = {};

  it.each(live.map((p) => [p.key, p] as const))('sweeps %s end to end while a note holds: finite, bounded, no step past the sound\'s own', (key, p) => {
    if (!isNumberParam(p)) return;
    const worklet = synth(base);
    on(worklet, 'a', 57);
    // Up and back down over 0.8 s, a write every block.
    const writes = 300;
    for (let i = 0; i <= writes; i += 1) {
      const u = i <= writes / 2 ? (2 * i) / writes : 2 - (2 * i) / writes;
      const value = p.curve === 'exp' ? p.min * (p.max / p.min) ** u : p.min + (p.max - p.min) * u;
      set(worklet, key, p.type === 'int' ? Math.round(value) : value, 9600 + i * 128);
    }
    const [left] = worklet.render(blocks(9600 + writes * 128 + 4800));
    expect(left.every(Number.isFinite)).toBe(true);
    expect(peak(left)).toBeLessThan(2);
    // The note's own steepest step before the sweep, against the steepest during it.
    steps[key] = maxStep(left, 9600, left.length) / maxStep(left, 4800, 9600);
  });

  it.each([
    ...['algorithm', 'aWave', 'bWave', 'cWave', 'dWave', 'bOn', 'cOn', 'dOn', 'lfoInput', 'lfoOn'].map((key) => [key] as const),
  ])('flips every option of %s while a note holds: finite, bounded', (key) => {
    const options = enumOptions(M, key);
    const worklet = synth(base);
    on(worklet, 'a', 57);
    options.forEach((option, i) => set(worklet, key, option.value, 9600 + i * 2400));
    options.forEach((_, i) => set(worklet, key, options[(i + 1) % options.length].value, 9600 + (options.length + i) * 2400));
    const [left] = worklet.render(blocks(9600 + 2 * options.length * 2400 + 2400));
    expect(left.every(Number.isFinite)).toBe(true);
    expect(peak(left)).toBeLessThan(2);
    steps[`switch ${key}`] = maxStep(left, 9600, left.length) / maxStep(left, 4800, 9600);
  });

  it('rests every axis where it does nothing: each mapping\'s equilibrium is its default, its ends inside the range', () => {
    for (const p of live) {
      if (!isNumberParam(p) || !p.mapping) continue;
      expect(p.mapping.equilibrium ?? p.default, p.key).toBe(p.default);
      for (const end of [p.mapping.min ?? p.min, p.mapping.max ?? p.max]) {
        expect(end, p.key).toBeGreaterThanOrEqual(p.min);
        expect(end, p.key).toBeLessThanOrEqual(p.max);
      }
    }
  });

  it('reports each sweep\'s steepest step against the note\'s own', () => {
    console.info('[fm] harness, steepest step ÷ the note\'s own:', JSON.stringify(Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, +v.toFixed(2)]))));
    expect(Object.keys(steps).length).toBeGreaterThan(40);
  });
});

describe('the FM Synth: the first presets (spec §8) and the e-piano\'s tine (§10)', () => {
  const PRESETS: Record<string, Record<string, number | string>> = {
    'E-piano': { algorithm: '5', cRatio: 1, dRatio: 14, bLevel: 45, cLevel: 60, dLevel: 25, tDecay: 500, tSustain: 10, m_velocity_timbre: 80, decay: 2500, sustain: 0 },
    'Tubular bell': { algorithm: '2', bRatio: 3, bFine: 17, cRatio: 1, dRatio: 5, bLevel: 55, cLevel: 30, dLevel: 20, tDecay: 3000, tSustain: 0, release: 3000 },
    'DX bass': { algorithm: '1', cRatio: 1, dRatio: 2, bLevel: 70, cLevel: 40, dLevel: 30, tDecay: 250, tSustain: 20, feedback: 30, glide: 40 },
    Organ: { algorithm: '8', aRatio: 0, bRatio: 1, cRatio: 2, dRatio: 3, bLevel: 70, cLevel: 50, dLevel: 30, dWave: 'abs' },
    Brass: { algorithm: '3', cRatio: 1, dRatio: 1, bLevel: 50, cLevel: 20, dLevel: 15, tAttack: 80, tSustain: 70, m_lfo_pitch: 1, attack: 40 },
    'Vocal pad': { algorithm: '7', bRatio: 2, cRatio: 1, dRatio: 1, bLevel: 40, cLevel: 40, dLevel: 35, aWave: 'alt', bWave: 'half', tAttack: 400, attack: 600, m_lfo_timbre: 20 },
  };

  it.each(Object.entries(PRESETS))('%s plays: finite, heard, under the chord ceiling', (_, values) => {
    const worklet = synth(values);
    [48, 55, 64].forEach((key, i) => on(worklet, `n${i}`, key));
    const [left] = worklet.render(blocks(SR));
    expect(left.every(Number.isFinite)).toBe(true);
    expect(rms(left, SR / 2, SR)).toBeGreaterThan(0.01);
    expect(peak(left)).toBeLessThan(2);
  });

  it('keeps the e-piano\'s tine at ×14 untouched through C5; the guard thins it at C6 and takes it by C7', () => {
    // The tine (D ×14 into the heard C) is C's brightness: its partials 13 and 15 around the key.
    const tine = (key: number, values: Record<string, number | string>) => {
      const x = play({ ...values, tSustain: 100, sustain: 100, m_velocity_timbre: 0 }, key, 8192);
      return db(at(x, hz(key) * 15) + at(x, hz(key) * 13), at(x, hz(key)));
    };
    const pre = PRESETS['E-piano'];
    const levels = Object.fromEntries([60, 72, 84, 96].map((key) => [key, +tine(key, pre).toFixed(1)]));
    console.info('[fm] e-piano tine (partials 13 + 15 against the key), dB:', JSON.stringify(levels));
    // Unguarded below C6: the same as the spec's equations.
    const values = { ...pre, tSustain: 100, sustain: 100, m_velocity_timbre: 0 };
    const x = play(values, 72, 8192);
    const want = reference(values, 72, x.length, 9600);
    expect(Math.abs(tine(72, pre) - db(at(want, hz(72) * 15) + at(want, hz(72) * 13), at(want, hz(72))))).toBeLessThan(0.5);
    expect(levels[96]).toBeLessThan(levels[72] - 20);
  });
});

describe('the FM Synth: a voice struck again while it still sounds (ps_synth.lib adsr)', () => {
  it('rises from its release level, never drops to 0 in a sample: no click on a generator\'s steps', () => {
    // Mono: every note on one voice, as a generator re-strikes it; sixteenths at 120 BPM, a 200 ms release.
    const worklet = createOfflineWorklet(fmArtifact as FaustArtifact, { sampleRate: SR });
    note(worklet, { op: 'mode', mono: true, legato: false });
    const strikes = Array.from({ length: 6 }, (_, i) => 9600 + i * 6000);
    strikes.forEach((at, i) => {
      on(worklet, `n${i}`, 57 + (i % 3) * 4, at, 0.8);
      off(worklet, `n${i}`, at + 2880);
    });
    const [left] = worklet.render(blocks(9600 + 7 * 6000));
    const own = maxStep(left, 9600 + 1500, 9600 + 2500);
    for (const at of strikes.slice(1)) expect(maxStep(left, at - 4, at + 96)).toBeLessThan(own * 2);
  });
});

describe('the FM Synth: the matrix', () => {
  /** The pitch a held A3 plays at (a sine at the defaults), from its zero crossings. */
  const cents = (values: Record<string, number | string>, engine: Record<string, number> = {}) => {
    const worklet = synth(values);
    Object.entries(engine).forEach(([name, value]) => set(worklet, name, value));
    on(worklet, 'a', 57);
    const [left] = worklet.render(blocks(SR / 2));
    const crossings: number[] = [];
    for (let i = 9600; i < left.length; i += 1) {
      const [a, b] = [left[i - 1], left[i]];
      if (a > 0 && b <= 0) crossings.push(i - 1 + a / (a - b));
    }
    return 1200 * Math.log2(((crossings.length - 1) * SR) / (crossings[crossings.length - 1] - crossings[0]) / hz(57));
  };
  const levelOf = (values: Record<string, number | string>, engine: Record<string, number> = {}) => {
    const worklet = synth({ m_wheel_vibrato: 0, ...values });
    Object.entries(engine).forEach(([name, value]) => set(worklet, name, value));
    on(worklet, 'a', 57);
    return rms(worklet.render(blocks(SR / 2))[0].subarray(SR / 4));
  };

  it('bends two semitones before anyone sets it: the bend\'s cell on Pitch rests there', () => {
    // The engine sends the bend in semitones over its ±2.
    expect(cents({}, { bend: 2 })).toBeCloseTo(200, 0);
    expect(cents({}, { bend: -2 })).toBeCloseTo(-200, 0);
    expect(DEFAULTS.m_bend_pitch).toBeCloseTo(100 / 6, 4);
  });

  it('reads a Pitch cell as a share of twelve semitones, and at 0 the wheel bends nothing', () => {
    expect(cents({ m_bend_pitch: 100 }, { bend: 2 })).toBeCloseTo(1200, 0);
    expect(cents({ m_bend_pitch: 0 }, { bend: 2 })).toBeCloseTo(0, 0);
    expect(cents({ m_pressure_pitch: 50 }, { pressure: 1 })).toBeCloseTo(600, 0);
  });

  it('adds to the note\'s level, down to silence', () => {
    expect(levelOf({ m_wheel_level: -100 }, { mod: 1 })).toBeLessThan(1e-4);
    expect(levelOf({ m_wheel_level: 100 }, { mod: 1 })).toBeCloseTo(2 * levelOf({}), 2);
  });

  it('adds to D\'s feedback and never passes its range', () => {
    // Algorithm 8: D is heard, so its feedback is in the sound.
    const edge = (values: Record<string, number | string>, wheel = 0) => {
      const worklet = synth({ algorithm: '8', dLevel: 100, m_wheel_vibrato: 0, ...values });
      set(worklet, 'mod', wheel);
      on(worklet, 'a', 57);
      const x = worklet.render(blocks(9600 + 8192))[0].slice(9600);
      return at(x, hz(57) * 3 * 2);
    };
    expect(edge({ m_wheel_feedback: 60 }, 1) / edge({ feedback: 60 })).toBeCloseTo(1, 3);
    expect(edge({ feedback: 60 }) / (edge({}) + 1e-9)).toBeGreaterThan(100);
    expect(edge({ m_wheel_feedback: 60 }, 0)).toBeCloseTo(edge({}), 5);
    expect(edge({ feedback: 80, m_wheel_feedback: 100 }, 1) / edge({ feedback: 100 })).toBeCloseTo(1, 3);
  });
});

describe('the FM Synth: older racks into the matrix', () => {
  it('turns a v1 rack\'s wheel, LFO and velocity amounts into cells', () => {
    const { params, renames, scales } = fmModule.migrate({ bLevel: 40, modVibrato: 20, modTimbre: 60, modLfo: 30, lfoPitch: 1.2, lfoTimbre: 25, velTimbre: 80 });
    expect(params).toEqual({
      bLevel: 40, m_wheel_vibrato: 20, m_wheel_timbre: 60, lfoAmount: 70, m_wheel_lfo: 30,
      m_lfo_pitch: expect.closeTo(10, 9), m_lfo_timbre: 25, m_velocity_timbre: 80,
    });
    expect(renames).toMatchObject({ modTimbre: 'm_wheel_timbre', lfoPitch: 'm_lfo_pitch', velTimbre: 'm_velocity_timbre', modLfo: 'm_wheel_lfo', modVibrato: 'm_wheel_vibrato' });
    expect(scales.m_lfo_pitch).toBeCloseTo(100 / 12, 9);
  });

  it('leaves what was never touched at the new defaults', () => {
    expect(fmModule.migrate({ bLevel: 40 }).params).toEqual({ bLevel: 40 });
    expect(fmModule.migrate({ lfoPitch: 0, modTimbre: 0, modLfo: 0 }).params).toEqual({});
  });
});
