// @vitest-environment node
/**
 * The Subtractive Synth, rendered through its committed artifact (and, where a test needs another
 * shape, compiled here from the same source): what the spec promises of the oscillator (§4.1), the
 * mix law and headroom (§4.2), pitch and cutoff (§4.3), the mod wheel (§4.5) and the noise between
 * room peers (§6); then the manifest, the panel and the screen.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { bankMessage, freeLfo, panelBank as panelOf, type BankDefinitions } from '../lfoBankFixture';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import type { ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import { loadLibFaust } from '../../libFaust';
import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import subtractiveArtifact from '../../../../src/audio/modules/engines/faust/generated/subtractive.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE, type NoteOp } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import subtractiveModule, { SUBTRACTIVE_MANIFEST } from '../../../../src/audio/modules/instruments/subtractive/latest';
import { LFO_RATES } from '../../../../src/sync/lfoClock';
import { adsrLevel } from '../../../../src/audio/modules/instruments/synthEnvelope';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { createPanelMemo, modulePanelProps } from '../../../../src/audio/modules/panel';
import { enumOptions, listParams, validateDefinition, validateManifest } from '../../../../src/audio/modules/schema';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';

const SR = 48000;
const M = SUBTRACTIVE_MANIFEST;
const blocks = (frames: number) => Math.ceil(frames / 128) * 128;
const hz = (key: number) => 440 * 2 ** ((key - 69) / 12);

let fw: typeof FaustWasm;
let compiler: InstanceType<typeof FaustWasm.FaustCompiler>;

/** An artifact compiled here from `source` (the library and the module's .dsp are mounted). */
async function compile(name: string, source: string): Promise<FaustArtifact> {
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(compiler, name, source, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  return {
    processorName: factory.shaKey, dspName: name, dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}

beforeAll(async () => {
  fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  compiler = new fw.FaustCompiler(libFaust);
}, 120000);

/** An enum is written as its option index, as the edit runtime does. */
const encode = (key: string, value: number | string): number => {
  const options = enumOptions(M, key);
  return options.length ? options.findIndex((option) => option.value === value) : Number(value);
};

const note = (worklet: OfflineWorklet, op: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...op });

/** The synth (or another artifact of it) with these values set. */
function synth(values: Record<string, number | string> = {}, artifact: FaustArtifact = subtractiveArtifact as FaustArtifact, root = '/subtractive', bank: BankDefinitions = {}): OfflineWorklet {
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  // The Orbiter's LFO bank, as the voice's feed sends it.
  worklet.post(bankMessage(bank));
  Object.entries(values).forEach(([key, value]) => worklet.post({ type: 'param', data: { path: `${root}/${key}`, value: encode(key, value) }, frame: 0 }));
  note(worklet, { op: 'mode' });
  return worklet;
}
const on = (worklet: OfflineWorklet, id: string, pitch: number, frame = 0, velocity = 1) => note(worklet, {
  op: 'on', id, pitch, velocity, time: frame / SR, source: 'keys', dimension: 'II',
});

const peak = (x: Float32Array, from = 0, to = x.length) => x.subarray(from, to).reduce((max, v) => Math.max(max, Math.abs(v)), 0);
const rms = (x: Float32Array, from = 0, to = x.length) => Math.sqrt(x.subarray(from, to).reduce((sum, v) => sum + v * v, 0) / (to - from));

/** |FFT| of `x` under a Blackman-Harris window, n a power of two. */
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

/** The loudest bin below `top` Hz that is no harmonic of f0 (an alias), dB relative to the fundamental. */
function worstAlias(x: Float32Array, f0: number, top = SR / 2): number {
  const mags = spectrum(x);
  const n = x.length;
  const bin = SR / n;
  const fundamental = Math.max(...mags.slice(Math.floor(f0 / bin) - 3, Math.ceil(f0 / bin) + 4));
  let worst = 0;
  mags.forEach((m, k) => {
    const f = k * bin;
    const h = f / f0;
    // The window's main lobe is about ±4 bins wide around a harmonic; DC and the sub-audio edge out.
    if (f < 30 || f > top || Math.abs(h - Math.round(h)) * f0 < 5 * bin) return;
    worst = Math.max(worst, m);
  });
  return 20 * Math.log10(worst / fundamental);
}

/**
 * The measured ceilings, dB under the fundamental, with a little margin: the numbers this voice holds
 * to. Measured: 1 kHz −36.5 (the 10 % pulse) … −46.6, 4 kHz −34.4 … −37.0. The ladder's saturation
 * adds aliases of its own in-band, so the 16 kHz cut changes nothing here.
 */
const ALIAS_1K = -35;
const ALIAS_4K = -33;

describe('the Subtractive Synth: the oscillator (spec §4.1)', () => {
  const N = 8192;
  const START = 4800;

  it.each([[0, 83], [50, 83], [100, 83], [0, 107], [50, 107], [100, 107]])('Wave %i at key %i: aliases under the fundamental below 16 kHz, no DC', (wave, key) => {
    const worklet = synth({ wave });
    on(worklet, 'a', key);
    const [left] = worklet.render(blocks(START + N));
    const x = left.slice(START, START + N);
    // What the two-sample polyBLEP leaves below 16 kHz (the ladder, open at 20 kHz, takes a little
    // more off the top). A four-sample residual reaches about −60 dB here, for about 0.7 % of a core
    // more per note voice: over the budget, so not taken (spec §4.1 asked −60 dB).
    expect(worstAlias(x, hz(key), 16000)).toBeLessThan(key === 83 ? ALIAS_1K : ALIAS_4K);
    // Over whole periods: part of a narrow pulse's period would read as an offset that isn't there.
    const whole = Math.floor(Math.floor((N * hz(key)) / SR) * (SR / hz(key)));
    const mean = x.subarray(0, whole).reduce((sum, v) => sum + v, 0) / whole;
    expect(Math.abs(mean)).toBeLessThan(0.002);
  });

  it('plays the key: a saw crossing zero once a period, at the pitch', () => {
    const worklet = synth();
    on(worklet, 'a', 69);
    const [left] = worklet.render(blocks(SR / 2));
    const crossings: number[] = [];
    for (let i = 4800; i < left.length; i += 1) {
      const [a, b] = [left[i - 1], left[i]];
      // The saw falls through zero at its wrap: one falling crossing a period.
      if (a > 0 && b <= 0) crossings.push(i - 1 + a / (a - b));
    }
    const measured = ((crossings.length - 1) * SR) / (crossings[crossings.length - 1] - crossings[0]);
    expect(measured).toBeCloseTo(440, 0);
  });
});

describe('the Subtractive Synth: mix law and headroom (spec §4.2)', () => {
  it('sounds a lone note at one level whatever the polyphony', async () => {
    const levels: number[] = [];
    for (const n of [1, 8, 16]) {
      const artifact = await compile('sp', `nt = library("ps_notes.lib"); process = nt.entry(${n}) : library("subtractive.dsp")[SLOT = 0;].play(${n});`);
      const worklet = synth({}, artifact, '/sp');
      on(worklet, 'a', 60);
      const [left] = worklet.render(blocks(SR / 2));
      levels.push(rms(left, SR / 4, SR / 2));
    }
    expect(levels[1] / levels[0]).toBeCloseTo(1, 3);
    expect(levels[2] / levels[0]).toBeCloseTo(1, 3);
  }, 120000);

  // The spec asked for an eight-note chord under 0 dBFS, or for the test to say by how much. It is
  // over: eight saws at the kit's per-voice headroom (1 / √8) reach about +4 dB even with the filter
  // open, and full resonance adds up to 2 dB. The master limiter (−1 dB) takes it; lowering the
  // constant would lower every lone note with it, so that stays a decision, not a quiet change.
  it.each([
    [{}, 1.7],
    [{ resonance: 100, sub: 100, cutoff: 800 }, 2.1],
    [{ resonance: 100, cutoff: 3000 }, 2.1],
  ])('an eight-note chord at %o peaks under %f (over 0 dBFS: see above)', (values, ceiling) => {
    const worklet = synth(values);
    [48, 52, 55, 59, 60, 64, 67, 71].forEach((key, i) => on(worklet, `n${i}`, key));
    const [left] = worklet.render(blocks(SR));
    expect(peak(left)).toBeLessThan(ceiling);
  });
});

describe('the Subtractive Synth: the filter (spec §4.3)', () => {
  const level = (values: Record<string, number | string>, key = 57) => {
    const worklet = synth({ wave: 50, ...values });
    on(worklet, 'a', key);
    const [left] = worklet.render(blocks(SR / 2));
    return rms(left, SR / 4, SR / 2);
  };

  it('is open at the default cutoff, and takes away more as the cutoff falls', () => {
    const open = level({});
    expect(level({ cutoff: 2000 })).toBeLessThan(open);
    expect(level({ cutoff: 300 })).toBeLessThan(level({ cutoff: 2000 }) * 0.8);
  });

  it('lets the envelope open a closed filter on the strike, then close', () => {
    const worklet = synth({ wave: 50, cutoff: 100, envAmount: 5, fAttack: 1, fDecay: 150, fSustain: 0 });
    on(worklet, 'a', 57);
    const [left] = worklet.render(blocks(SR / 2));
    expect(rms(left, 480, 2880)).toBeGreaterThan(rms(left, SR / 4, SR / 2) * 2);
  });

  it('follows the key with Key at 100 %: an octave up keeps the same share of its harmonics', () => {
    const ratio = (keyTrack: number) => level({ cutoff: 600, m_key_cutoff: keyTrack }, 69) / level({ cutoff: 600, m_key_cutoff: keyTrack }, 57);
    expect(ratio(100)).toBeGreaterThan(ratio(0));
  });
});

describe('the Subtractive Synth: the ladder\'s G table in ps_filters.lib', () => {
  // The table lived in subtractive.dsp until the Analog Drum Synth needed it too: moving it into the
  // library changes nothing the synth plays, sample for sample.
  it('renders bit for bit as the table it had inline', async () => {
    const inline = `G_SIZE = 1024;
X_TOP = 0.45 * ma.PI;
gWave = tan(xw) / (1 + tan(xw)) with { xw = float(ba.time) * X_TOP / (G_SIZE - 1); };
gOf(hz) = fi2.lerpTable(G_SIZE, gWave, hz * ((G_SIZE - 1) * ma.PI / X_TOP / ma.SR));
solve =`;
    const source = DSP_SOURCES['subtractive.dsp'];
    expect(source).toContain('fi2.ladderGOf');
    const before = await compile('subtractive', source.replace('solve =', inline).replace(': fi2.ladderGOf;', ': gOf;'));
    const play = (artifact?: FaustArtifact) => {
      const worklet = synth({ wave: 60, cutoff: 400, resonance: 70, envAmount: 4, fDecay: 120, fSustain: 20 }, artifact);
      [45, 57, 64, 76].forEach((key, i) => on(worklet, `n${key}`, key, i * 1000));
      return worklet.render(blocks(SR / 4));
    };
    const [want] = play(before);
    const [got] = play();
    expect(peak(got)).toBeGreaterThan(0.01);
    expect(got).toEqual(want);
  }, 120000);
});

describe('the Subtractive Synth: envelope curves (ps_synth.lib adsr)', () => {
  // A440, two periods around a quarter of the stage: the level there is curveShape(c, 0.25).
  const around = (x: Float32Array, at: number) => rms(x, Math.round(at * SR - SR / 440), Math.round(at * SR + SR / 440));
  const attackAt = (attackCurve: number) => {
    const worklet = synth({ attack: 400, sustain: 100, attackCurve });
    on(worklet, 'a', 69);
    const [left] = worklet.render(blocks(SR * 0.2));
    return around(left, 0.1);
  };
  const releaseAt = (releaseCurve: number) => {
    const worklet = synth({ attack: 1, sustain: 100, release: 400, releaseCurve });
    on(worklet, 'a', 69);
    note(worklet, { op: 'off', id: 'a', time: 0.2 });
    const [left] = worklet.render(blocks(SR * 0.4));
    return around(left, 0.3);
  };

  it('bends the attack: + fast at the start, − slow, 0 straight', () => {
    const straight = attackAt(0);
    // curveShape at a quarter: +1 → 0.75, 0 → 0.25, −1 → (1 − √0.75)² ≈ 0.018.
    expect(attackAt(100) / straight).toBeGreaterThan(2.5);
    expect(attackAt(100) / straight).toBeLessThan(3.5);
    expect(attackAt(-100) / straight).toBeGreaterThan(0.04);
    expect(attackAt(-100) / straight).toBeLessThan(0.11);
  });

  it('bends the release from the level it starts at: + falls fast, − holds', () => {
    const straight = releaseAt(0);
    // 1 − curveShape at a quarter: +1 → 0.25, 0 → 0.75, −1 → 0.9375.
    expect(releaseAt(100) / straight).toBeGreaterThan(0.25);
    expect(releaseAt(100) / straight).toBeLessThan(0.42);
    expect(releaseAt(-100) / straight).toBeGreaterThan(1.15);
    expect(releaseAt(-100) / straight).toBeLessThan(1.35);
  });
});

describe('the Subtractive Synth: a voice struck again while it still sounds (ps_synth.lib adsr)', () => {
  it('rises from its release level: the level just after the strike is never far under the one just before', () => {
    const worklet = synth({ release: 400 });
    note(worklet, { op: 'mode', mono: true, legato: false });
    const strikes = Array.from({ length: 5 }, (_, i) => 9600 + i * 6000);
    strikes.forEach((at, i) => {
      on(worklet, `n${i}`, 57, at, 0.8);
      note(worklet, { op: 'off', id: `n${i}`, time: (at + 2880) / SR });
    });
    const [left] = worklet.render(blocks(9600 + 6 * 6000));
    // A period of the saw (A3) either side of each strike: the level carries on, it doesn't fall to 0.
    const period = Math.round(SR / hz(57));
    for (const at of strikes.slice(1)) expect(rms(left, at, at + period)).toBeGreaterThan(rms(left, at - period, at) * 0.7);
  });
});

describe('the Subtractive Synth: the mod wheel through the matrix', () => {
  const swing = (values: Record<string, number | string>, wheel: number) => {
    // LFO 1 X of the bank free on the cutoff, 4 Hz: how far the level swings over half a second.
    const worklet = synth({ wave: 50, cutoff: 500, m_lfo_cutoff: 60, ...values }, undefined, undefined, freeLfo(4));
    worklet.post({ type: 'param', data: { path: '/subtractive/mod', value: wheel }, frame: 0 });
    on(worklet, 'a', 57);
    const [left] = worklet.render(blocks(SR));
    const windows = Array.from({ length: 20 }, (_, i) => rms(left, SR / 2 + i * 1200, SR / 2 + (i + 1) * 1200));
    return Math.max(...windows) / Math.min(...windows);
  };

  it('LFO Amount at 0 with Mod → LFO at 100 %: no LFO at rest, the full LFO with the wheel up', () => {
    expect(swing({ lfoAmount: 0, m_wheel_lfo: 100 }, 0)).toBeLessThan(1.05);
    expect(swing({ lfoAmount: 0, m_wheel_lfo: 100 }, 1)).toBeGreaterThan(1.5);
  });

  it('LFO Amount at 100 %, the default: the LFO plays as set, the wheel at rest', () => {
    expect(swing({}, 0)).toBeGreaterThan(1.5);
  });
});

describe('the Subtractive Synth: the matrix', () => {
  /** The pitch a held A3 plays at, from its saw's zero crossings, with these controls of the engine set. */
  const pitchOf = (values: Record<string, number | string>, engine: Record<string, number> = {}, key = 57) => {
    const worklet = synth(values);
    Object.entries(engine).forEach(([name, value]) => worklet.post({ type: 'param', data: { path: `/subtractive/${name}`, value }, frame: 0 }));
    on(worklet, 'a', key);
    const [left] = worklet.render(blocks(SR / 2));
    const crossings: number[] = [];
    for (let i = 9600; i < left.length; i += 1) {
      const [a, b] = [left[i - 1], left[i]];
      if (a > 0 && b <= 0) crossings.push(i - 1 + a / (a - b));
    }
    return ((crossings.length - 1) * SR) / (crossings[crossings.length - 1] - crossings[0]);
  };
  const cents = (f: number, key = 57) => 1200 * Math.log2(f / hz(key));
  const levelOf = (values: Record<string, number | string>, engine: Record<string, number> = {}, velocity = 1) => {
    const worklet = synth({ wave: 50, ...values });
    Object.entries(engine).forEach(([name, value]) => worklet.post({ type: 'param', data: { path: `/subtractive/${name}`, value }, frame: 0 }));
    on(worklet, 'a', 57, 0, velocity);
    const [left] = worklet.render(blocks(SR / 2));
    return rms(left, SR / 4, SR / 2);
  };

  it('bends two semitones before anyone sets it: the bend\'s cell on Pitch rests there', () => {
    // The engine sends the bend in semitones over its ±2.
    expect(cents(pitchOf({}, { bend: 2 }))).toBeCloseTo(200, 0);
    expect(cents(pitchOf({}, { bend: -2 }))).toBeCloseTo(-200, 0);
    expect(M.groups.find((g) => g.id === 'matrix')?.params.find((p) => p.key === 'm_bend_pitch')?.default).toBeCloseTo(100 / 6, 4);
  });

  it('reads a Pitch cell as a share of twelve semitones, and at 0 the wheel bends nothing', () => {
    expect(cents(pitchOf({ m_bend_pitch: 100 }, { bend: 2 }))).toBeCloseTo(1200, 0);
    expect(cents(pitchOf({ m_bend_pitch: 0 }, { bend: 2 }))).toBeCloseTo(0, 0);
    // (The wheel's own vibrato off, so the pitch stands still.)
    expect(cents(pitchOf({ m_bend_pitch: 0, m_wheel_pitch: 50, m_wheel_vibrato: 0 }, { mod: 1 }))).toBeCloseTo(600, 0);
  });

  it('carries the keyboard\'s pressure: Press → Cutoff opens the filter as it is pressed', () => {
    const closed = levelOf({ cutoff: 300, m_pressure_cutoff: 60 });
    expect(levelOf({ cutoff: 300, m_pressure_cutoff: 60 }, { pressure: 1 })).toBeGreaterThan(closed * 1.5);
    // Three octaves from 300 Hz is the cutoff at 2.4 kHz.
    expect(levelOf({ cutoff: 300, m_pressure_cutoff: 60 }, { pressure: 1 })).toBeCloseTo(levelOf({ cutoff: 2400 }), 2);
  });

  it('adds to a target and never passes its range: Level down to silence, Wave to its ends', () => {
    const still = { m_wheel_vibrato: 0 };
    expect(levelOf({ ...still, m_wheel_level: -100 }, { mod: 1 })).toBeLessThan(1e-4);
    expect(levelOf({ ...still, m_wheel_level: 100 }, { mod: 1 })).toBeCloseTo(2 * levelOf({}), 2);
    expect(levelOf({ ...still, wave: 100, m_wheel_wave: 100 }, { mod: 1 })).toBeCloseTo(levelOf({ wave: 100 }), 4);
  });

  it('gives each note its own sources: a softer note opens the filter less with Vel → Cutoff', () => {
    const ratio = (cell: number) => levelOf({ cutoff: 300, velocity: 0, m_velocity_cutoff: cell }, {}, 1) / levelOf({ cutoff: 300, velocity: 0, m_velocity_cutoff: cell }, {}, 0.25);
    expect(ratio(0)).toBeCloseTo(1, 2);
    expect(ratio(60)).toBeGreaterThan(1.3);
  });

  it('draws Random once a note, the same on every render, different from one key to the next', () => {
    const drawn = (key: number) => cents(pitchOf({ m_random_pitch: 10 }, {}, key), key);
    // ±10 % of twelve semitones is at most 120 cents either way.
    expect(Math.abs(drawn(57))).toBeLessThanOrEqual(121);
    expect(drawn(57)).toBeCloseTo(drawn(57), 6);
    expect(Math.abs(drawn(57) - drawn(60))).toBeGreaterThan(1);
  });

  it('brings a vibrato in with the wheel at the Vibrato cell\'s 50 %, and none at 0', () => {
    const wobble = (values: Record<string, number | string>, wheel: number) => {
      const worklet = synth(values);
      worklet.post({ type: 'param', data: { path: '/subtractive/mod', value: wheel }, frame: 0 });
      on(worklet, 'a', 69);
      const [left] = worklet.render(blocks(SR));
      const periods: number[] = [];
      let last = -1;
      for (let i = 9600; i < left.length; i += 1) {
        const [a, b] = [left[i - 1], left[i]];
        if (a > 0 && b <= 0) { const at = i - 1 + a / (a - b); if (last >= 0) periods.push(at - last); last = at; }
      }
      return 1200 * Math.log2(Math.max(...periods) / Math.min(...periods));
    };
    // Half a semitone either way at the wheel's full travel: about a semitone from end to end.
    expect(wobble({}, 1)).toBeGreaterThan(80);
    expect(wobble({}, 1)).toBeLessThan(110);
    expect(wobble({}, 0)).toBeLessThan(2);
    expect(wobble({ m_wheel_vibrato: 0 }, 1)).toBeLessThan(2);
  });
});

describe('the Subtractive Synth: older racks into the matrix', () => {
  it('turns a v2 rack\'s wheel, LFO and Key amounts into cells with the same sound', () => {
    const { params, renames, scales } = subtractiveModule.migrate({
      cutoff: 800, modVibrato: 20, modCutoff: 50, modWave: 40, modLfo: 30, lfoPitch: 1.2, lfoCutoff: 2, lfoWave: 25, keyTrack: 100,
    });
    expect(params.cutoff).toBe(800);
    expect(params.m_wheel_vibrato).toBe(20);
    // The wheel at full opened the filter 4 octaves at 100 %: 2 octaves is 40 % of the row's 5.
    expect(params.m_wheel_cutoff).toBeCloseTo(40, 9);
    // Wave's was half its travel at 100 %.
    expect(params.m_wheel_wave).toBeCloseTo(20, 9);
    // The LFO held back 30 % at rest, the wheel bringing it in: (1 − a) + a · wheel.
    expect(params.lfoAmount).toBe(70);
    expect(params.m_wheel_lfo).toBe(30);
    expect(params.m_lfo_pitch).toBeCloseTo(10, 9);
    expect(params.m_lfo_cutoff).toBeCloseTo(40, 9);
    expect(params.m_lfo_wave).toBe(25);
    expect(params.m_key_cutoff).toBe(100);
    for (const gone of ['modVibrato', 'modCutoff', 'modWave', 'modLfo', 'lfoPitch', 'lfoCutoff', 'lfoWave', 'keyTrack']) expect(params).not.toHaveProperty(gone);
    // A mapping follows its control into the matrix, its range in the cell's %.
    expect(renames).toMatchObject({ modCutoff: 'm_wheel_cutoff', lfoPitch: 'm_lfo_pitch', keyTrack: 'm_key_cutoff', modLfo: 'm_wheel_lfo', modVibrato: 'm_wheel_vibrato' });
    expect(scales.m_lfo_pitch).toBeCloseTo(100 / 12, 9);
    expect(scales.m_wheel_cutoff).toBeCloseTo(0.8, 9);
  });

  it('leaves what was never touched at the new defaults: the same sound', () => {
    expect(subtractiveModule.migrate({ cutoff: 800 }).params).toEqual({ cutoff: 800 });
    expect(subtractiveModule.migrate({ lfoPitch: 0, modCutoff: 0 }).params).toEqual({});
  });

  it('brings a v1 rack through both steps: the wheel\'s one destination becomes its cell', () => {
    const { params, renames } = subtractiveModule.migrate({ cutoff: 800, modDest: 'cutoff', modAmount: 80 });
    expect(params).toEqual({ cutoff: 800, m_wheel_vibrato: 0, m_wheel_cutoff: 64 });
    expect(renames.modAmount).toBe('m_wheel_cutoff');
    expect(subtractiveModule.migrate({ modDest: 'lfo' }).params).toEqual({ m_wheel_vibrato: 0, lfoAmount: 50, m_wheel_lfo: 50 });
  });
});

describe('the Subtractive Synth: noise between voices (spec §6)', () => {
  it('gives each note voice its own noise: two voices\' noises are uncorrelated', async () => {
    const artifact = await compile('nz', 's = library("subtractive.dsp"); process = s.voiceNoise(0), s.voiceNoise(1);');
    const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
    const [a, b] = worklet.render(blocks(SR));
    const dot = a.reduce((sum, v, i) => sum + v * b[i], 0);
    const correlation = dot / Math.sqrt(a.reduce((s, v) => s + v * v, 0) * b.reduce((s, v) => s + v * v, 0));
    expect(Math.abs(correlation)).toBeLessThan(0.02);
    expect(rms(a)).toBeGreaterThan(0.4);
  }, 120000);
});

describe('the Subtractive Synth: the module', () => {
  it('is a valid notes instrument in the catalogue, with every parameter bound but the allocator\'s', () => {
    expect(validateManifest(M).errors).toEqual([]);
    // Every envelope has its curves: one without is refused.
    const groups = M.groups.map((g) => (g.envelope ? { ...g, envelope: { stages: g.envelope.stages } } : g));
    expect(validateManifest({ ...M, groups } as unknown as typeof M).errors.map((e) => e.path)).toContain('groups[1].envelope');
    expect(validateDefinition(subtractiveModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.subtractive')?.manifest.plays).toBe('notes');
    const addresses = new Set(collectParamAddresses(subtractiveArtifact.dspMeta.ui));
    for (const { param } of listParams(M)) {
      const bound = ['polyphony', 'mono', 'legato'].includes(param.key) ? false : `/subtractive/${param.key}`;
      if (bound) expect(addresses.has(bound), param.key).toBe(true);
      else expect(M.dsp.controls[param.key]).toBeUndefined();
    }
  });

  it('reads the Orbiter\'s LFO bank: its place\'s X, on; the bank\'s Beats table is fifteen rates', () => {
    expect(LFO_RATES).toHaveLength(15);
    expect(LFO_RATES[6].id).toBe('1/4');
    const lfo = M.groups.find((g) => g.id === 'lfo')!;
    expect(lfo.params.map((p) => [p.key, p.default])).toEqual([['lfoInput', '1x'], ['lfoOn', 'on'], ['lfoAmount', 100]]);
  });

  it('draws both envelopes as envelopes, the matrix as two tabs, the voice count locked while playing', () => {
    const props = modulePanelProps(subtractiveModule, {}, { playing: true });
    const group = (id: string) => props.groups.find((g) => g.id === id)!;
    expect(group('filter').envelope?.stages.map((c) => c.id)).toEqual(['fAttack', 'fDecay', 'fSustain', 'fRelease']);
    expect(group('filter').controls.map((c) => c.id)).toEqual(['cutoff', 'resonance', 'envAmount']);
    expect(group('amp').envelope?.stages.map((c) => c.id)).toEqual(['attack', 'decay', 'sustain', 'release']);
    expect(group('amp').controls.map((c) => c.id)).toEqual(['velocity', 'level']);
    expect(group('filter').envelope?.curves?.map((c) => c.id)).toEqual(['fAttackCurve', 'fDecayCurve', 'fReleaseCurve']);
    expect(group('amp').envelope?.curves?.map((c) => c.id)).toEqual(['attackCurve', 'decayCurve', 'releaseCurve']);
    // No Mod wheel section: the wheel is a column of the matrix. The LFO has its Amount.
    expect(props.groups.map((g) => g.id)).toEqual(['osc', 'filter', 'amp', 'lfo', 'matrix', 'voice']);
    expect(group('lfo').pages![0].controls.map((c) => c.id)).toEqual(['bank:lfo.hz', 'bank:lfo.shape', 'bank:lfo.depth', 'lfoAmount']);
    const matrix = group('matrix');
    expect(matrix.collapsible).toBe(true);
    expect(matrix.pages?.map((page) => page.title)).toEqual(['Modulation', 'MIDI']);
    const [modulation, midi] = matrix.pages!.map((page) => page.table!);
    expect(modulation.columns.map((column) => column.caption)).toEqual(['LFO · 1cX']);
    expect(midi.columns.map((column) => column.caption)).toEqual(['Vel', 'Key', 'PB', 'Press', 'Mod', 'Rand']);
    // Every tab is as wide as the MIDI tab: one column takes the six cells' room.
    expect(modulation.columns[0].width).toBe(250);
    expect(midi.columns.every((column) => column.width === 40)).toBe(true);
    expect(group('voice').controls.find((c) => c.id === 'polyphony')?.structural).toBe(true);
    // The header shows the real type only: no working label under it.
    expect(props.sub).toBeUndefined();
    // The LFO's rate as it takes it: Hz by default (the Cosmic LFO's body before the World speaks), Beats as a stepped rate.
    const beats = { lfoBank: { ...panelOf(), lfos: { ...panelOf().lfos, '1x': { ...panelOf().lfos['1x'], rateIn: 'beats' as const } } } };
    expect(modulePanelProps(subtractiveModule, {}, { context: beats }).groups.find((g) => g.id === 'lfo')!.pages![0].controls[0]).toMatchObject({ id: 'bank:lfo.beats', kind: 'stepped' });
  });
});

describe('the Subtractive Synth: the matrix on the panel', () => {
  const memo = createPanelMemo();
  const build = (values: Record<string, number | string> = {}) => modulePanelProps(subtractiveModule, values, { memo, onParamChange: () => {} });
  const matrixOf = (props: ReturnType<typeof build>) => props.groups.find((g) => g.id === 'matrix')!;
  const rows = (props: ReturnType<typeof build>, tab: number) => matrixOf(props).pages![tab].table!.rows.map((row) => row.label);
  const touch = (props: ReturnType<typeof build>, group: string, id: string, value: number) => {
    const found = props.groups.find((g) => g.id === group)!;
    [...found.controls, ...(found.pages ?? []).flatMap((page) => page.controls)].find((c) => c.id === id)!.onValueChange!(value);
  };

  it('opens with a few rows, and shows every row that has an amount', () => {
    expect(rows(build(), 0)).toEqual(['Pitch', 'Wave', 'Cutoff']);
    // Both tabs open with the same three; the wheel's vibrato rests at 50 %, so its row is in use from the start.
    expect(rows(build(), 1)).toEqual(['Pitch', 'Wave', 'Cutoff', 'Vibrato']);
    expect(rows(build({ m_velocity_resonance: 30 }), 1)).toEqual(['Pitch', 'Wave', 'Cutoff', 'Res', 'Vibrato']);
    expect(rows(build({ m_wheel_vibrato: 0, m_wheel_lfo: 40 }), 1)).toEqual(['Pitch', 'Wave', 'Cutoff', 'LFO']);
  });

  it('brings a row in when its control is touched while the Matrix is open, on both tabs, until the module is opened again', () => {
    // Folded: touching a control adds nothing.
    touch(build(), 'filter', 'resonance', 40);
    expect(rows(build({ resonance: 40 }), 1)).not.toContain('Res');
    matrixOf(build()).onOpenChange!(true);
    touch(build(), 'filter', 'resonance', 45);
    expect(rows(build({ resonance: 45 }), 1)).toContain('Res');
    expect(rows(build({ resonance: 45 }), 0)).toContain('Res');
    // A control outside the set list brings nothing.
    touch(build(), 'filter', 'envAmount', 2);
    expect(rows(build({ envAmount: 2 }), 1)).toEqual(['Pitch', 'Wave', 'Cutoff', 'Res', 'Vibrato']);
    // Level and the LFO's row come in the same way, from their knobs.
    touch(build(), 'amp', 'level', -3);
    touch(build(), 'lfo', 'lfoAmount', 80);
    expect(rows(build({ level: -3, lfoAmount: 80 }), 1)).toEqual(['Pitch', 'Wave', 'Cutoff', 'Level', 'Res', 'Vibrato', 'LFO']);
    // Which rows show is the panel's own, never a stored value: a fresh panel starts over.
    const fresh = modulePanelProps(subtractiveModule, { resonance: 45 }, { memo: createPanelMemo(), onParamChange: () => {} });
    expect(rows(fresh, 1)).not.toContain('Res');
  });

  it('fills a row\'s label as far as its own control stands, on the control\'s own travel', () => {
    const table = matrixOf(build({ wave: 50, cutoff: 2000, lfoAmount: 25, m_wheel_lfo: 10 })).pages![1].table!;
    const fill = (label: string) => table.rows.find((row) => row.label === label)!.fill;
    expect(fill('Wave')).toBeCloseTo(0.5, 9);
    // The cutoff's knob travels in octaves: 2 kHz is two thirds of the way from 20 Hz to 20 kHz.
    expect(fill('Cutoff')).toBeCloseTo(2 / 3, 9);
    expect(fill('LFO')).toBeCloseTo(0.25, 9);
    // Pitch has no control of its own.
    expect(fill('Pitch')).toBeUndefined();
  });

  it('leaves the cells an LFO row cannot have empty: one value for the instrument takes no per-note source', () => {
    const lfo = matrixOf(build({ m_wheel_lfo: 10 })).pages![1].table!.rows.find((row) => row.label === 'LFO')!;
    expect(lfo.cells.map((cell) => cell.kind)).toEqual(['none', 'none', 'amount', 'amount', 'amount', 'none']);
  });
});

describe('the Sheaf screen', () => {
  const frame: ModuleScreenSceneFrame = { half: 2, unit: 100 };
  const sceneOf = (values: Record<string, number | string>, playing = false, t = 0, key?: number) => {
    const screen = subtractiveModule.screen({ ...Object.fromEntries(listParams(M).map(({ param }) => [param.key, param.default])), ...values }, {
      playing, context: { note: playing ? { t, off: null, key } : null },
    });
    const scene = typeof screen.scene === 'function' ? screen.scene(frame) : screen.scene ?? [];
    return { screen, scene: scene as ModuleScreenSceneItem[] };
  };
  const tieX = (scene: ModuleScreenSceneItem[]) => scene.find((item) => item.ink === 'accent' && item.pts?.length === 2)!.pts![0][0] + 0.022;

  it('reads open at the defaults, low-pass once the cutoff comes down', () => {
    expect(sceneOf({}).screen.stateLabel).toBe('Open · nothing taken away');
    expect(sceneOf({ cutoff: 800 }).screen.stateLabel).toBe('Low-pass · 24 dB/oct');
  });

  it('ties the lines at the cutoff, and fades them past it', () => {
    const { scene } = sceneOf({ cutoff: 632 });
    // 632 Hz is half way along 20 Hz … 20 kHz (log): the middle of the plot.
    expect(tieX(scene)).toBeCloseTo(0, 1);
    const lines = scene.filter((item) => item.fade);
    expect(lines).toHaveLength(12);
    expect(lines[0].fade![0]).toBeCloseTo(tieX(scene), 5);
  });

  it('throws the tie with the filter envelope while a note sounds', () => {
    const rest = tieX(sceneOf({ cutoff: 200, envAmount: 3 }).scene);
    const struck = tieX(sceneOf({ cutoff: 200, envAmount: 3, fAttack: 1, fDecay: 1000 }, true, 0.01).scene);
    expect(struck).toBeGreaterThan(rest + 0.5);
  });

  it('draws the cutoff where Key tracking puts it, and is not open while anything can close it', () => {
    // Key at 100 %: C2 plays two octaves below C3, so the cutoff sits two octaves down.
    const c3 = tieX(sceneOf({ cutoff: 2000, m_key_cutoff: 100 }, true, 0.5, 60).scene);
    const c2 = tieX(sceneOf({ cutoff: 2000, m_key_cutoff: 100 }, true, 0.5, 36).scene);
    // The plot spans 20 Hz … 20 kHz (ten octaves) over its width, 2 · half less the margins.
    expect(c3 - c2).toBeCloseTo((2 * (2 * frame.half - 0.16)) / Math.log2(1000), 5);
    expect(sceneOf({ m_key_cutoff: 100 }, true, 0.5, 36).screen.stateLabel).toBe('Low-pass · 24 dB/oct');
    expect(sceneOf({ m_lfo_cutoff: 20 }).screen.stateLabel).toBe('Low-pass · 24 dB/oct');
    expect(sceneOf({ m_key_cutoff: 100 }, true, 0.5, 72).screen.stateLabel).toBe('Open · nothing taken away');
  });

  it('follows the ADSR it draws', () => {
    expect(adsrLevel(10, 100, 50, 200, 0.005, null)).toBeCloseTo(0.5, 5);
    expect(adsrLevel(10, 100, 50, 200, 1, null)).toBeCloseTo(0.5, 5);
    expect(adsrLevel(10, 100, 50, 200, 1.1, 1)).toBeCloseTo(0.25, 5);
    expect(adsrLevel(10, 100, 50, 200, 1.3, 1)).toBe(0);
    // With its curves, as the engine plays them: a quarter of the attack, then of the release.
    expect(adsrLevel(400, 100, 100, 400, 0.1, null, [100, 0, 0])).toBeCloseTo(0.75, 5);
    expect(adsrLevel(400, 100, 100, 400, 0.1, null, [-100, 0, 0])).toBeCloseTo((1 - Math.sqrt(0.75)) ** 2, 5);
    expect(adsrLevel(1, 100, 100, 400, 1.1, 1, [0, 0, 100])).toBeCloseTo(0.25, 5);
  });
});
