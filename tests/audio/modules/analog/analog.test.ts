// @vitest-environment node
/**
 * The Analog Synth, rendered through its committed artifact: what the spec promises of the voice
 * (§4): the plainest voice, the On switches, Osc 2's modes, the filters and their types, the loops,
 * routing and the shortcuts, unison as a program constant, rooms and headroom; then the module, the
 * panel and the Patch screen, the harness pass and the first presets.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { bankMessage, freeLfo, type BankDefinitions } from '../lfoBankFixture';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import type { ModuleScreenSceneItem, ModuleScreenSlider, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import analogArtifact from '../../../../src/audio/modules/engines/faust/generated/analog.js';
import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE, type NoteOp } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { buildVoiceProgram, voiceCacheKey } from 'entangled-worlds-orbiters-shared/faust';
import analogModule, { ANALOG_MANIFEST, ROUTING, UNISON_COST } from '../../../../src/audio/modules/instruments/analog/latest';
import { analogScreen, loopedAdsr, PATCH_GROUP, TABS } from '../../../../src/audio/modules/instruments/analog/v3/screen';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { createPanelMemo, modulePanelProps } from '../../../../src/audio/modules/panel';
import { isNumberParam, compiledShape, enumOptions, listParams, releaseKeys, slotNotes, validateDefinition, validateManifest } from '../../../../src/audio/modules/schema';
import { loadLibFaust } from '../../libFaust';
import { figureBox } from '../../../../src/audio/modules/screenKit';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';

const SR = 48000;
const M = ANALOG_MANIFEST;
const ROOT = '/analog';
const blocks = (frames: number) => Math.ceil(frames / 128) * 128;
const hz = (key: number) => 440 * 2 ** ((key - 69) / 12);
const DEFAULTS = Object.fromEntries(listParams(M).map(({ param }) => [param.key, param.default])) as Record<string, number | string>;

/** An enum is written as its option index, as the edit runtime does. */
const encode = (key: string, value: number | string): number => {
  const options = enumOptions(M, key);
  return options.length ? options.findIndex((option) => option.value === value) : Number(value);
};

/** The choices built in or out: each set of them is a program of its own. */
const CHOICES = ['o2Mode', 'loop', 'a2Loop', 'f1Loop', 'f2Loop', 'f1Type', 'f2Type'];
/** The choices these values make away from the defaults, as a key: '' plays the committed artifact. */
const choicesOf = (values: Record<string, number | string>) => JSON.stringify(Object.fromEntries(
  CHOICES.filter((key) => values[key] !== undefined && values[key] !== DEFAULTS[key]).map((key) => [key, values[key]]),
)).replace(/^\{\}$/, '');
/** Every set of choices the tests below play, each compiled once for the file. */
const CHOICE_SETS: Record<string, string>[] = [
  { o2Mode: 'ring' }, { o2Mode: 'am' }, { o2Mode: 'sync' },
  { f1Type: 'hp' }, { f1Type: 'bp' }, { f1Type: 'notch' }, { f1Type: 'formant' }, { f2Type: 'hp' }, { f2Type: 'bp' },
  { loop: 'adr' }, { loop: 'adrr' }, { f1Loop: 'adr' },
  // A build that reads the fewest controls: every one must still be bound.
  { f2Type: 'formant' },
];
const PROGRAMS = new Map<string, FaustArtifact>();
beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  for (const [i, values] of CHOICE_SETS.entries()) {
    const name = `c${i}`;
    const source = buildVoiceProgram({ voiceName: name, slots: [{ dspFileName: 'analog.dsp', notes: slotNotes(M, values) }] });
    const generator = new fw.FaustMonoDspGenerator();
    await generator.compile(new fw.FaustCompiler(libFaust), name, source, '-I / -ftz 2');
    const factory = generator.factory!;
    const dspMeta = JSON.parse(factory.json);
    PROGRAMS.set(choicesOf(values), built(values, { processorName: factory.shaKey, dspName: name, dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui), wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4 }));
  }
}, 600000);

/** A compiled program, recorded with the choices it was built with. */
function built(values: Record<string, number | string>, artifact: FaustArtifact): FaustArtifact {
  BUILT_WITH.set(artifact, choicesOf(values));
  return artifact;
}

/** The program these values play: the committed artifact at the default choices, else the one built with theirs. */
function programFor(values: Record<string, number | string>): [FaustArtifact, string] {
  const key = choicesOf(values);
  if (!key) return [analogArtifact as FaustArtifact, ROOT];
  const program = PROGRAMS.get(key);
  if (!program) throw new Error(`no program compiled for the choices ${key}: add them to CHOICE_SETS`);
  return [program, `/${program.dspName}/s0`];
}

/** The committed artifact's controls. */
const COMMITTED = new Set(collectParamAddresses((analogArtifact as FaustArtifact).dspMeta.ui));
/** The choices each compiled program was built with. */
const BUILT_WITH = new WeakMap<FaustArtifact, string>();

/** Each worklet's root and controls, for `set`. */
const units = new WeakMap<OfflineWorklet, { root: string; addresses: Set<string> }>();

/** The synth with these values set, from an artifact (the one its choices build, or one given). */
function synth(values: Record<string, number | string> = {}, program?: FaustArtifact, at?: string, bank: BankDefinitions = {}): OfflineWorklet {
  const [artifact, root] = program ? [program, at ?? ROOT] : programFor(values);
  // A program given is played with the choices it was built with, never others silently.
  if (program) expect(BUILT_WITH.get(program) ?? '').toBe(choicesOf(values));
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  // The Orbiter's LFO bank, as the voice's feed sends it.
  worklet.post(bankMessage(bank));
  const addresses = new Set(collectParamAddresses(artifact.dspMeta.ui));
  units.set(worklet, { root, addresses });
  Object.entries(values).forEach(([key, value]) => {
    // A choice built in or out is the program's, never a control.
    if (CHOICES.includes(key)) return;
    const path = `${root}/${key}`;
    // Only the unit's own controls: an unknown path writes memory offset 0 (the faust-performance notebook).
    if (!addresses.has(path)) throw new Error(`no control ${path}`);
    worklet.post({ type: 'param', data: { path, value: encode(key, value) }, frame: 0 });
  });
  worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'mode' });
  return worklet;
}
const set = (worklet: OfflineWorklet, key: string, value: number | string, frame = 0) => {
  const { root, addresses } = units.get(worklet)!;
  const path = `${root}/${key}`;
  if (!addresses.has(path)) throw new Error(`no control ${path}`);
  worklet.post({ type: 'param', data: { path, value: encode(key, value) }, frame });
};
const note = (worklet: OfflineWorklet, op: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...op });
const on = (worklet: OfflineWorklet, id: string, pitch: number, frame = 0, velocity = 1) => note(worklet, {
  op: 'on', id, pitch, velocity, time: frame / SR, source: 'keys', dimension: 'I',
});
const off = (worklet: OfflineWorklet, id: string, frame: number) => note(worklet, { op: 'off', id, time: frame / SR });

/** One held note, the left and right from `from` for `n` frames. */
function playLR(values: Record<string, number | string>, key = 69, n = 8192, from = 9600): [Float32Array, Float32Array] {
  const worklet = synth(values);
  on(worklet, 'a', key);
  const [left, right] = worklet.render(blocks(from + n));
  return [left.slice(from, from + n), right.slice(from, from + n)];
}
const play = (values: Record<string, number | string>, key = 69, n = 8192, from = 9600) => playLR(values, key, n, from)[0];

const peak = (x: Float32Array, a = 0, b = x.length) => x.subarray(a, b).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rms = (x: ArrayLike<number>, a = 0, b = x.length) => {
  let sum = 0;
  for (let i = a; i < b; i += 1) sum += x[i] * x[i];
  return Math.sqrt(sum / Math.max(1, b - a));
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
        const [c, sn] = [Math.cos(w * k), Math.sin(w * k)];
        const [ar, ai] = [re[i + k + len / 2], im[i + k + len / 2]];
        const tr = ar * c - ai * sn;
        const ti = ar * sn + ai * c;
        re[i + k + len / 2] = re[i + k] - tr; im[i + k + len / 2] = im[i + k] - ti;
        re[i + k] += tr; im[i + k] += ti;
      }
    }
  }
  return Float64Array.from({ length: n / 2 }, (_, k) => Math.hypot(re[k], im[k]));
}
/** The loudest bin away from every harmonic of `f` (aliases), dB against the loudest harmonic. */
function aliasFloor(x: Float32Array, f: number): number {
  const mags = spectrum(x);
  const bin = SR / x.length;
  let fundamental = 0;
  for (let h = 1; h * f < SR / 2; h += 1) {
    const k = Math.round((h * f) / bin);
    fundamental = Math.max(fundamental, mags[k - 1], mags[k], mags[k + 1]);
  }
  let worst = 0;
  for (let k = 4; k < mags.length; k += 1) {
    const h = (k * bin) / f;
    if (Math.abs(h - Math.round(h)) * f < 6 * bin) continue;
    worst = Math.max(worst, mags[k]);
  }
  return db(worst, fundamental);
}
/** The loudest of `fs` against the loudest of `gs`, dB. */
const strongest = (x: Float32Array, fs: number[]) => Math.max(...fs.map((f) => at(x, f)));

describe('the Analog Synth: the plainest voice (spec §2, §3 "neutral")', () => {
  it('loads as one band-limited saw at the key: its harmonics fall as 1 / n, both sides alike', () => {
    const [left, right] = playLR({});
    const f = hz(69);
    const h1 = at(left, f);
    expect(h1).toBeGreaterThan(100);
    // A saw: the second harmonic 6 dB down, the third 9.5, the fifth 14.
    expect(db(at(left, 2 * f), h1)).toBeCloseTo(-6.02, 0);
    expect(db(at(left, 3 * f), h1)).toBeCloseTo(-9.54, 0);
    expect(db(at(left, 5 * f), h1)).toBeCloseTo(-13.98, 0);
    // Nothing between the harmonics: no second oscillator, no noise.
    expect(db(at(left, 1.5 * f), h1)).toBeLessThan(-60);
    expect(Array.from(left).every((v, i) => v === right[i])).toBe(true);
  });

  it('feeds path 2 with nothing at the defaults: a balance moved to Filter 2 sounds the same through its open low-pass', () => {
    const one = play({});
    const two = play({ o1Balance: 100 });
    expect(db(rms(two), rms(one))).toBeCloseTo(0, 1);
    // Path 2's own amp at −60 dB silences that.
    expect(rms(play({ o1Balance: 100, amp2Level: -60 }))).toBeLessThan(rms(one) * 0.01);
  });
});

describe('the Analog Synth: the On switches (spec v1.3 §3.1 – 3.3)', () => {
  it('starts with Osc 2 and noise off, ready: switching each on is heard at once', () => {
    const base = play({ o2Detune: 30 });
    const withOsc2 = play({ o2On: 'on', o2Detune: 30 });
    // Two saws 30 ct apart beat: energy beside the key that one saw doesn't have.
    expect(db(at(withOsc2, hz(69) * 2 ** (30 / 1200)), at(base, hz(69) * 2 ** (30 / 1200)))).toBeGreaterThan(10);
    const noisy = play({ noiseOn: 'on' });
    expect(db(at(noisy, hz(69) * 1.5), at(base, hz(69) * 1.5))).toBeGreaterThan(20);
  });

  it('switches a source on and off without a click, and keeps its level for when it comes back', () => {
    const worklet = synth({ o2Detune: 30, o1Level: 0 });
    on(worklet, 'a', 57);
    set(worklet, 'o2On', 'on', 9600);
    set(worklet, 'o2On', 'off', 19200);
    const [left] = worklet.render(blocks(28800));
    const ownStep = maxStep(left, 9700, 19100);
    // The switch's 5 ms glide: no step at either edge beyond the saw's own.
    expect(maxStep(left, 9500, 9800)).toBeLessThanOrEqual(ownStep * 1.05);
    expect(maxStep(left, 19100, 19500)).toBeLessThanOrEqual(ownStep * 1.05);
    expect(rms(left, 9700, 19100)).toBeGreaterThan(0.05);
    expect(rms(left, 21000, 28800)).toBeLessThan(1e-4);
  });

  it('keeps Osc 1 driving the ring with Osc 1 switched off (the bell)', () => {
    const ring = { o1On: 'off', o2On: 'on', o2Mode: 'ring', o1Shape: 'sine', o2Shape: 'sine', o2Semi: 7 };
    const x = play(ring, 57);
    const f1 = hz(57);
    const f2 = hz(64);
    expect(db(strongest(x, [f2 - f1, f2 + f1]), rms(x) * x.length / 4)).toBeGreaterThan(-20);
    expect(rms(x)).toBeGreaterThan(0.02);
  });
});

describe('the Analog Synth: Osc 2\'s modes (spec §4.4)', () => {
  const sines = { o1Shape: 'sine', o2Shape: 'sine', o2On: 'on' };
  it('Ring multiplies the oscillators: the sum and the difference, neither carrier', () => {
    const x = play({ ...sines, o1Level: 0, o2Mode: 'ring', o2Semi: 7 }, 57);
    const [f1, f2] = [hz(57), hz(64)];
    const products = strongest(x, [f2 - f1, f2 + f1]);
    expect(db(at(x, f1), products)).toBeLessThan(-40);
    expect(db(at(x, f2), products)).toBeLessThan(-40);
  });

  it('AM keeps Osc 1 and adds sidebands at half', () => {
    const x = play({ ...sines, o1Level: 0, o2Mode: 'am', o2Semi: 7 }, 57);
    const [f1, f2] = [hz(57), hz(64)];
    expect(db(at(x, f2 + f1), at(x, f1))).toBeCloseTo(db(0.25, 0.5), 0);
    expect(db(at(x, f2 - f1), at(x, f1))).toBeCloseTo(db(0.25, 0.5), 0);
  });

  it('Sync plays at Osc 1\'s pitch, and Sync sweeps the timbre', () => {
    const base = { o2On: 'on', o1Level: 0, o2Mode: 'sync' };
    const f = hz(57);
    // Ratios that aren't whole numbers: a whole ratio's synced wave is the free one.
    const lo = play({ ...base, o2Sync: 0.5 }, 57);
    const hi = play({ ...base, o2Sync: 1.5 }, 57);
    // Harmonics of Osc 1 only: nothing between them.
    expect(db(at(hi, 1.5 * f), at(hi, f))).toBeLessThan(-40);
    // A higher Sync moves the energy up: the fourth harmonic against the first.
    expect(db(at(hi, 4 * f), at(hi, f))).toBeGreaterThan(db(at(lo, 4 * f), at(lo, f)) + 6);
  });

  it('band-limits the reset: a synced saw aliases no worse than a plain saw at the pitch its edges run at', () => {
    // Sync 1.5 oct over C6: Osc 2's edges run 18 semitones up. Without the reset's correction the
    // synced saw measured −26.6 dB here (2026-10-08), with it −32.3: as clean as the saw itself.
    const plainAtSlave = aliasFloor(play({}, 102, 8192), hz(102));
    const synced = aliasFloor(play({ o2On: 'on', o1Level: 0, o2Mode: 'sync', o2Sync: 1.5 }, 84, 8192), hz(84));
    console.info('[analog] alias floor, plain saw at Osc 2\'s pitch / synced saw over C6 (dB):', plainAtSlave.toFixed(1), synced.toFixed(1));
    expect(synced).toBeLessThan(plainAtSlave + 3);
  });

});

describe('the Analog Synth: the filters (spec §4.5)', () => {
  const at1k = { f1Cutoff: 1000 };
  it('LP at 1 kHz takes the 4 kHz harmonic down, 24 dB further than 12', () => {
    const open = play({}, 57);
    const lp24 = play(at1k, 57);
    const lp12 = play({ ...at1k, f1Slope: '12' }, 57);
    const f = hz(57) * 16;
    const drop24 = db(at(lp24, f), at(open, f));
    const drop12 = db(at(lp12, f), at(open, f));
    expect(drop12).toBeLessThan(-15);
    expect(drop24).toBeLessThan(drop12 - 15);
  });

  it('HP, BP and Notch shape around the cutoff as their names say', () => {
    const open = play({}, 45);
    const f0 = hz(45);
    const hp = play({ ...at1k, f1Type: 'hp' }, 45);
    expect(db(at(hp, f0), at(open, f0))).toBeLessThan(-30);
    const bp = play({ ...at1k, f1Type: 'bp' }, 45);
    const near = Math.round(1000 / f0) * f0;
    expect(db(at(bp, near), at(open, near))).toBeGreaterThan(db(at(bp, f0), at(open, f0)) + 20);
    const notch = play({ ...at1k, f1Type: 'notch', f1Resonance: 50 }, 45);
    expect(db(at(notch, near), at(open, near))).toBeLessThan(-10);
  });

  it('peaks alike at 12 and 24 dB: the resonant peak within 3 dB of each other', () => {
    const f = hz(45);
    const near = Math.round(1000 / f) * f;
    const peak24 = at(play({ ...at1k, f1Resonance: 90 }, 45), near);
    const peak12 = at(play({ ...at1k, f1Resonance: 90, f1Slope: '12' }, 45), near);
    expect(Math.abs(db(peak24, peak12))).toBeLessThan(3);
  });

  it('Drive 0 leaves the input untouched; Drive up adds harmonics', () => {
    const clean = play({ o1Shape: 'sine', f1Cutoff: 20000 }, 57);
    const driven = play({ o1Shape: 'sine', f1Drive: 100 }, 57);
    const f = hz(57);
    expect(db(at(clean, 3 * f), at(clean, f))).toBeLessThan(-60);
    expect(db(at(driven, 3 * f), at(driven, f))).toBeGreaterThan(-30);
  });

  it('Vowel puts its peaks at the vowel\'s formants: A and I differ, the cutoff moves them (Open 4)', () => {
    const f0 = hz(45);
    const near = (target: number) => Math.round(target / f0) * f0;
    const vowelA = play({ f1Type: 'formant', f1Vowel: 0 }, 45);
    const vowelI = play({ f1Type: 'formant', f1Vowel: 50 }, 45);
    // A's F1 is 800 Hz, I's 270: A carries more at 800 than I does, I more at 270.
    expect(db(at(vowelA, near(800)), at(vowelI, near(800)))).toBeGreaterThan(6);
    expect(db(at(vowelI, near(270)), at(vowelA, near(270)))).toBeGreaterThan(6);
    const levels = Object.fromEntries([20000, 2500, 300].map((cut) => [cut, +db(rms(play({ f1Type: 'formant', f1Cutoff: cut }, 45)), rms(play({}, 45))).toFixed(1)]));
    console.info('[analog] Vowel A level against the open saw at cutoff 20 kHz / 2.5 kHz / 300 Hz (dB):', JSON.stringify(levels));
  });

  it('Follow puts Filter 2 on Filter 1\'s cutoff plus Offset', () => {
    const viaF2 = { o1Balance: 100, f1Cutoff: 500 };
    const following = play({ ...viaF2, f2Follow: 'on' }, 45);
    const own = play(viaF2, 45);
    const f = hz(45) * 20;
    expect(db(at(following, f), at(own, f))).toBeLessThan(-20);
  });

  it('feeds Filter 2 from Filter 1 in series: Serial plays both filters with Amp 1 muted', () => {
    const serial = play({ ...ROUTING.options.find((o) => o.value === 'serial')!.sets, f1Cutoff: 2000, f2Type: 'hp', f2Cutoff: 800 }, 45);
    const f0 = hz(45);
    // The low-pass took the top, the high-pass the bottom.
    expect(db(at(serial, f0), at(serial, Math.round(1200 / f0) * f0))).toBeLessThan(-10);
    expect(db(at(serial, f0 * 80), at(serial, Math.round(1200 / f0) * f0))).toBeLessThan(-10);
  });
});

describe('the Analog Synth: looping envelopes (spec §4.8)', () => {
  it('Off is the kit\'s envelope; AD-R repeats attack and decay while held; ADR-R falls to 0 between', () => {
    const shape = { attack: 20, decay: 80, sustain: 30, release: 60 };
    const envelope = (loop: string) => {
      const worklet = synth({ ...shape, loop, o1Shape: 'sine' });
      // Struck once the levels have settled from the program's start.
      on(worklet, 'a', 69, 9600);
      off(worklet, 'a', 9600 + 24000);
      const [left] = worklet.render(blocks(9600 + 36000));
      // The envelope: the level each 5 ms from the strike.
      return Array.from({ length: Math.floor((left.length - 9600) / 240) }, (_, i) => rms(left, 9600 + i * 240, 9600 + (i + 1) * 240));
    };
    const off0 = envelope('off');
    const adr = envelope('adr');
    const adrr = envelope('adrr');
    const top = Math.max(...off0);
    // Off: held at the sustain from the end of the decay to the key up.
    expect(off0[60] / top).toBeCloseTo(0.3, 1);
    // AD-R: back to full every 100 ms while held, never under the sustain.
    expect(Math.max(...adr.slice(40, 60)) / top).toBeGreaterThan(0.9);
    expect(Math.min(...adr.slice(10, 90)) / top).toBeGreaterThan(0.25);
    // ADR-R: every 160 ms down to silence and up again.
    expect(Math.min(...adrr.slice(30, 60)) / top).toBeLessThan(0.08);
    expect(Math.max(...adrr.slice(60, 90)) / top).toBeGreaterThan(0.9);
    // Every loop ends after the key is let go.
    for (const e of [off0, adr, adrr]) expect(e[e.length - 1] / top).toBeLessThan(0.01);
  });

  it('draws the same loops on the screen as the engine plays (screen.ts loopedAdsr)', () => {
    expect(loopedAdsr(20, 80, 30, 60, 'off', 0.5, null)).toBeCloseTo(0.3, 6);
    expect(loopedAdsr(20, 80, 30, 60, 'adr', 0.11, null)).toBeGreaterThan(0.6);
    expect(loopedAdsr(20, 80, 30, 60, 'adrr', 0.155, null)).toBeLessThan(0.1);
  });
});

describe('the Analog Synth: the editor-only choices, built in or out (spec §4.10)', () => {
  it('reaches the composer as constants, 1 … n in the options\' order, never as controls', () => {
    const constants = { MODE2: 1, LOOP_A1: 1, LOOP_A2: 1, LOOP_F1: 1, LOOP_F2: 1, TYPE1: 1, TYPE2: 1 };
    expect(slotNotes(M, {})).toEqual({ kind: 'instrument', polyphony: 6, constants: { ...constants, U: 1 } });
    expect(slotNotes(M, { o2Mode: 'am', f2Type: 'formant', a2Loop: 'adrr' })).toMatchObject({ constants: { MODE2: 4, TYPE2: 5, LOOP_A2: 3 } });
    // A release's recipe takes at most eight constants a module: the waves stay live.
    expect(Object.keys(slotNotes(M, {})!.constants ?? {}).length).toBeLessThanOrEqual(8);
    expect(M.dsp.controls.o1Shape).toBe('o1Shape');
    for (const key of CHOICES) {
      expect(M.dsp.controls[key], key).toBeUndefined();
      const keys = enumOptions(M, key).map(({ value }) => voiceCacheKey([{ dspFileName: 'analog.dsp', notes: slotNotes(M, { [key]: value }) }]));
      expect(new Set(keys).size, key).toBe(keys.length);
    }
  });

  it('keeps every control in every build, the ones its options leave unread too', () => {
    for (const [key, program] of PROGRAMS) {
      const addresses = new Set(program.paramAddresses);
      for (const control of Object.keys(M.dsp.controls)) expect(addresses.has(`/${program.dspName}/s0/${control}`), `${key} ${control}`).toBe(true);
    }
  });
});

describe('the Analog Synth: unison, a constant of the program (spec §4.9)', () => {
  let unison2: FaustArtifact;
  beforeAll(async () => {
    const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
    const libFaust = await loadLibFaust(fw);
    Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
    Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
    const notes = slotNotes(M, { unison: '2' });
    const source = buildVoiceProgram({ voiceName: 'uni', slots: [{ dspFileName: 'analog.dsp', notes }] });
    const generator = new fw.FaustMonoDspGenerator();
    await generator.compile(new fw.FaustCompiler(libFaust), 'uni', source, '-I / -ftz 2');
    const factory = generator.factory!;
    const dspMeta = JSON.parse(factory.json);
    unison2 = built({}, { processorName: factory.shaKey, dspName: 'uni', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui), wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4 });
  }, 120000);

  it('reaches the composer as U and the cache key, never as a control', () => {
    expect(compiledShape(M).has('unison')).toBe(true);
    expect(M.dsp.controls.unison).toBeUndefined();
    expect(slotNotes(M, {})).toMatchObject({ kind: 'instrument', polyphony: 6, constants: { U: 1 } });
    expect(slotNotes(M, { unison: '4' })).toMatchObject({ kind: 'instrument', polyphony: 6, constants: { U: 4 } });
    const program = buildVoiceProgram({ voiceName: 'v', slots: [{ dspFileName: 'analog.dsp', notes: slotNotes(M, { unison: '4' }) }] });
    expect(program).toMatch(/\[SLOT = 0;[^\]]* U = 4;[^\]]*\]\.play\(6\)/);
    const key = (unison: string) => voiceCacheKey([{ dspFileName: 'analog.dsp', notes: slotNotes(M, { unison }) }]);
    expect(key('2')).not.toBe(key('off'));
    // Other instruments keep their shape exactly: no constants.
    expect(slotNotes(MODULE_CATALOG.get('ps.subtractive')!.manifest, {})).toEqual({ kind: 'instrument', polyphony: 6 });
  });

  it('stacks two detuned sets at Unison 2: as loud as one, spread by Spread', () => {
    const one = play({ o1Shape: 'sine' }, 81, 16384);
    const worklet = synth({ uniDetune: 50, o1Shape: 'sine' }, unison2, '/uni/s0');
    on(worklet, 'a', 81);
    const [left] = worklet.render(blocks(9600 + 16384));
    const two = left.slice(9600, 9600 + 16384);
    expect(db(rms(two), rms(one))).toBeGreaterThan(-3);
    expect(db(rms(two), rms(one))).toBeLessThan(3);
    // Two sines ± 25 ct around the key: their energy there, none at the key itself.
    const f = hz(81);
    expect(db(at(two, f * 2 ** (25 / 1200)), at(two, f))).toBeGreaterThan(6);
  });

  it('says what a stack costs on the Voice tab while Unison is on', () => {
    const page = (values: Record<string, string>) => modulePanelProps(analogModule, values).groups.find((g) => g.id === PATCH_GROUP)!.pages!.find((p) => p.title === 'Voice')!;
    expect(page({}).hint).toBeUndefined();
    expect(page({ unison: '4' }).hint).toBe(`Unison 4: about ${UNISON_COST['4']} × the CPU of a voice. Fewer voices or Mono keep it light.`);
  });
});

describe('the Analog Synth: rooms and drift (spec §4.2, §6)', () => {
  it('renders the same samples twice, drift and all: the strike\'s draw comes from the room\'s seed', () => {
    const a = play({ drift: 30 }, 57);
    const b = play({ drift: 30 }, 57);
    expect(Array.from(a).every((v, i) => v === b[i])).toBe(true);
  });

  it('puts the two oscillators apart with Drift: they beat', () => {
    const steady = play({ o2On: 'on' }, 57, 16384);
    const drifting = play({ o2On: 'on', drift: 40 }, 57, 16384);
    const f = hz(57);
    expect(db(at(drifting, f), at(steady, f))).toBeLessThan(-1);
  });
});

describe('the Analog Synth: headroom (spec §4.6)', () => {
  it('states the peak of an eight-note chord, both paths at full', () => {
    const worklet = synth({ o2On: 'on', o2Balance: 100, noiseOn: 'on', o2Detune: 7 });
    [48, 52, 55, 59, 62, 65, 69, 72].forEach((key, i) => on(worklet, `n${i}`, key));
    const [left] = worklet.render(blocks(SR));
    const p = peak(left);
    console.info('[analog] eight-note chord peak, both paths:', p.toFixed(2), `(${db(p, 1).toFixed(1)} dBFS)`);
    expect(left.every(Number.isFinite)).toBe(true);
    expect(p).toBeLessThan(3);
  });
});

describe('the Analog Synth: the review\'s fixes', () => {
  it('counts Amp 2\'s release for the allocator and the head, as long as the longer one', () => {
    expect(releaseKeys(M)).toEqual(['release', 'a2Release']);
    expect(releaseKeys(MODULE_CATALOG.get('ps.subtractive')!.manifest)).toEqual(['release']);
  });

  it('is silent at −60 dB: Serial mutes Amp 1, it doesn\'t leak', () => {
    const muted = play({ amp1Level: -60 });
    expect(peak(muted)).toBe(0);
  });

  it('reads the neutral state only for the true default: Osc 1 a saw, switched on, into a low-pass', () => {
    const state = (values: Record<string, string>) => analogScreen({ ...DEFAULTS, ...values }).state;
    expect(state({})).toBe('neutral');
    for (const values of [{ o1Shape: 'sine' }, { o1On: 'off' }, { f1Type: 'hp' }] as Record<string, string>[]) expect(state(values)).toBe('engaged');
  });
});

describe('the Analog Synth: the module', () => {
  it('is a valid notes instrument in the catalogue, with every parameter bound but the allocator\'s and the program\'s', () => {
    expect(validateManifest(M).errors).toEqual([]);
    expect(validateDefinition(analogModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.analog')?.manifest.plays).toBe('notes');
    for (const { param } of listParams(M)) {
      if (['polyphony', 'mono', 'legato', 'unison', ...CHOICES].includes(param.key)) expect(M.dsp.controls[param.key]).toBeUndefined();
      else expect(COMMITTED.has(`${ROOT}/${param.key}`), param.key).toBe(true);
    }
  });

  it('has neutral defaults: one saw, Osc 2 and noise off at 100 % and 50 %, every amount 0, both filters open LPs', () => {
    expect([DEFAULTS.o1On, DEFAULTS.o2On, DEFAULTS.noiseOn, DEFAULTS.o2Level, DEFAULTS.noiseLevel]).toEqual(['on', 'off', 'off', 100, 50]);
    expect([DEFAULTS.o1Shape, DEFAULTS.o2Mode, DEFAULTS.f1Type, DEFAULTS.f2Type, DEFAULTS.f1Cutoff, DEFAULTS.f2Cutoff]).toEqual(['saw', 'free', 'lp', 'lp', 20000, 20000]);
    for (const key of ['o1Balance', 'o2Balance', 'noiseBalance', 'f1ToF2', 'o1Sub', 'f1Env', 'f2Env', 'f1Drive', 'f2Drive', 'drift', 'm_velocity_env1', 'glide', 'o2Sync', 'm_lfo1_pitch', 'm_lfo2_cutoff2']) {
      expect(DEFAULTS[key], key).toBe(0);
    }
    expect([DEFAULTS.unison, DEFAULTS.loop, DEFAULTS.f1Loop, DEFAULTS.polyphony]).toEqual(['off', 'off', 'off', 6]);
  });

  it('refuses a program constant on a live enum, and a shortcut that sets an unknown parameter', () => {
    const groups = M.groups.map((g) => ({ ...g, params: g.params.map((p) => (p.key === 'unison' ? { ...p, reactivity: 'live' } : p)) }));
    expect(validateManifest({ ...M, groups } as unknown as typeof M).errors.map((e) => e.message).join(' | ')).toContain('program is a structural enum');
    const bad = { ...analogModule, shortcuts: { sources: { ...ROUTING, options: [...ROUTING.options, { value: 'x', text: 'X', caption: 'X', sets: { nope: 1 } }] } } };
    expect(validateDefinition(bad).errors.map((e) => e.path)).toContain('shortcuts');
  });
});

describe('the Analog Synth: the panel (GUI turn 8)', () => {
  const props = modulePanelProps(analogModule, {}, { onParamChange: () => {}, onParamCommit: () => {} });
  const group = (id: string) => props.groups.find((g) => g.id === id)!;

  it('draws the sources as a table, Routing first then Osc 2\'s mode, with the Patch at the left', () => {
    expect('screenWidth' in props).toBe(false);
    expect(props).toMatchObject({ screenSide: 'left', picture: true, spread: true, grow: true });
    const sources = group('sources');
    expect(sources.title).toBe('');
    const modes = (Array.isArray(sources.modes) ? sources.modes : [sources.modes]).map((m) => m!.id);
    expect(modes).toEqual(['routing', 'o2Mode']);
    const table = sources.table!;
    expect(table.columns.map((c) => [c.caption, c.width, c.fill])).toEqual(['Wave', 'Octave', 'Semi', 'Fine', 'Level', 'Tone', 'Sync', 'To filter'].map((c) => [c, 74, true]));
    expect(table.rowGap).toEqual([7, 23]);
    expect(table.rows.map((r) => [r.label, r.enable?.id ?? null])).toEqual([['1', 'o1On'], ['S', null], ['2', 'o2On'], ['N', 'noiseOn']]);
    expect(table.rows[0].cells.map((c) => c.kind)).toEqual(['cycle', 'box', 'box', 'box', 'box', 'box', 'none', 'box']);
    expect(table.rows[1].cells.map((c) => c.kind)).toEqual(['none', 'none', 'none', 'none', 'box', 'none', 'none', 'none']);
    expect(sources.controls).toEqual([]);
  });

  it('puts the rest in eight tabs, the filter and amp menus in the knob row, each with its envelope on top', () => {
    const patch = group('patch');
    expect(patch.tabs).toBe(true);
    // One width on every tab: the module sets it, the panel keeps it.
    expect(patch.width).toBe(696);
    // The two LFO tabs: the slot, then the bank LFO plugged into it (1cX, 1cY in dimension I); the screen's taps keep their places.
    expect(patch.pages!.map((p) => p.title)).toEqual(TABS.map((tab) => ({ 'LFO 1': 'LFO 1 · 1cX', 'LFO 2': 'LFO 2 · 1cY' } as Record<string, string>)[tab] ?? tab));
    const filter2 = patch.pages![1];
    expect((filter2.modes as unknown as { id?: string; row?: boolean }[]).map((m) => [m.id, m.row])).toEqual([['f2Type', true], ['f2Slope', true], ['f2Follow', true], ['f2Loop', true]]);
    expect(filter2.envelope).toMatchObject({ place: 'above', cells: 'inline', width: 340, height: 26 });
    expect(filter2.controls.map((c) => [c.id, c.kind])).toEqual([['f2Cutoff', undefined], ['f2Resonance', undefined], ['f2Env', undefined], ['f2Drive', undefined]]);
    expect(patch.pages![2].envelope?.stages.map((c) => c.id)).toEqual(['attack', 'decay', 'sustain', 'release']);
    const voice = patch.pages![7];
    expect((voice.modes as unknown as { id?: string }[]).map((m) => m.id)).toEqual(['unison', 'mono', 'legato']);
  });

  it('shows Routing\'s pick, Custom once a balance moves by hand, and sets every balance in one batch', () => {
    const routing = (values: Record<string, number | string>, commits: Record<string, unknown>[] = []) => {
      const p = modulePanelProps(analogModule, values, { onParamsCommit: (batch) => { commits.push(batch); } });
      const modes = p.groups.find((g) => g.id === 'sources')!.modes as unknown as { id?: string; value: string; options: { value: string; disabled?: boolean }[]; onValueChange?: (v: string) => void }[];
      return modes[0];
    };
    expect(routing({}).value).toBe('single');
    expect(routing(ROUTING.options[1].sets as Record<string, number>).value).toBe('parallel');
    const custom = routing({ o1Balance: 30 });
    expect(custom.value).toBe('custom');
    expect(custom.options.find((o) => o.value === 'custom')?.disabled).toBe(true);
    const commits: Record<string, unknown>[] = [];
    routing({}, commits).onValueChange?.('serial');
    expect(commits).toEqual([{ o1Balance: 0, o2Balance: 0, noiseBalance: 0, f1ToF2: 100, amp1Level: -60 }]);
  });

  it('reads balances F1 · F2, pans C / L / R and the vowels by name', () => {
    const cells = group('sources').table!.rows[0].cells;
    const toFilter = cells[7];
    expect(toFilter.kind === 'box' && [0, 40, 100].map((v) => toFilter.control.format?.(v))).toEqual(['F1', '60 · 40', 'F2']);
    const amp1 = group('patch').pages![2].controls.find((c) => c.id === 'amp1Pan')!;
    expect([0, -40, 25].map((v) => amp1.format?.(v))).toEqual(['C', 'L 40', 'R 25']);
    const vowel = modulePanelProps(analogModule, { f1Type: 'formant' }).groups.find((g) => g.id === 'patch')!.pages![0].controls.find((c) => c.id === 'f1Vowel')!;
    expect([0, 25, 37].map((v) => vowel.format?.(v))).toEqual(['A', 'E', 'E→I']);
  });
});

describe('the Analog Synth: the Patch screen', () => {
  const frame = { half: 0.62, unit: 240 };
  const screenOf = (values: Record<string, number | string>, page = 0, onPageChange?: (g: string, i: number) => void) => {
    const screen = analogScreen({ ...DEFAULTS, ...values }, { pages: { [PATCH_GROUP]: page }, onPageChange });
    const scene = (typeof screen.scene === 'function' ? screen.scene(frame) : screen.scene ?? []) as ModuleScreenSceneItem[];
    const taps = (typeof screen.taps === 'function' ? screen.taps(frame) : screen.taps ?? []) as readonly ModuleScreenTap[];
    return { screen, scene, taps };
  };

  it('reads one saw, open, at the defaults, and the mode and paths once something moves', () => {
    expect(screenOf({}).screen.stateLabel).toBe('One saw, open');
    expect(screenOf({}).screen.state).toBe('neutral');
    expect(screenOf({ o2On: 'on', o2Mode: 'ring', o2Balance: 100 }).screen.stateLabel).toBe('Ring · two paths');
  });

  it('outlines the open tab\'s block and opens a tab with a tap on its block (the output a plain tap)', () => {
    const outline = (page: number) => screenOf({}, page).scene.find((item) => item.rect && item.ink === 'accent' && item.w === 1.4)!.rect!;
    expect(outline(0)).not.toEqual(outline(1));
    const opened: [string, number][] = [];
    const { taps, screen } = screenOf({}, 0, (g, i) => opened.push([g, i]));
    expect(taps.map((t) => t.label)).toEqual(['Open Voice']);
    const sliders = (screen.sliders as (f: typeof frame) => ModuleScreenSlider[])(frame);
    sliders.find((s) => s.id === 'Amp 2')!.onTap!();
    sliders.find((s) => s.id === 'Osc 2')!.onTap!();
    expect(opened).toEqual([[PATCH_GROUP, 3], [PATCH_GROUP, 4]]);
    expect(screenOf({}).taps).toEqual([]);
  });

  it('makes each block a handle: up or down its first value, sideways its second, a source\'s double tap its switch', () => {
    const writes: [string, number | string][] = [];
    const commits: Record<string, number | string>[] = [];
    const sinks = { onParamCommit: (k: string, v: number | string) => writes.push([k, v]), onParamsCommit: (v: Record<string, number | string>) => commits.push(v) };
    const slidersOf = (values: Record<string, number | string>, extra = {}, f = frame) => (analogScreen(values, { ...sinks, ...extra }).sliders as (fr: typeof f) => ModuleScreenSlider[])(f);
    const sliders = slidersOf({ ...DEFAULTS });
    expect(sliders.map((s) => s.id)).toEqual(['Osc 1', 'Osc 2', 'Noise', 'Filter 1', 'Filter 2', 'Amp 1', 'Amp 2', 'LFO 1', 'LFO 2']);
    expect(sliders.filter((s) => s.across).length).toBe(7);
    // An LFO names the bank LFO in its slot.
    expect(sliders[7].label).toBe('LFO 1 · 1cX');
    const osc2 = sliders.find((s) => s.id === 'Osc 2')!;
    osc2.onCommitBoth!(osc2.at, 1, { along: false, across: true });
    expect(commits.at(-1)).toEqual({ o2Balance: 100 });
    // A drag writes live as it goes: at its end the screen already shows the moved value, and the
    // commit still carries it (and only it).
    const live = slidersOf({ ...DEFAULTS, o2Balance: 100 }).find((s) => s.id === 'Osc 2')!;
    live.onCommitBoth!(live.at, live.across!.at, { along: false, across: true });
    expect(commits.at(-1)).toEqual({ o2Balance: 100 });
    // A value stored off its steps, untouched by the gesture, is left as it is.
    const odd = slidersOf({ ...DEFAULTS, o2Balance: 33.4 }).find((s) => s.id === 'Osc 2')!;
    odd.onCommitBoth!(1, odd.across!.at, { along: true, across: false });
    expect(commits.at(-1)).toEqual({ o2Level: 100 });
    // The block reads as its knobs do.
    const worded = (analogScreen({ ...DEFAULTS, o2Balance: 30 }, { format: (p, v) => `<${p.key} ${v}>`, caption: () => 'To' }).sliders as (fr: typeof frame) => ModuleScreenSlider[])(frame);
    expect(worded.find((s) => s.id === 'Osc 2')!.value).toBe('To <o2Level 100> · To <o2Balance 30>');
    // A switch missing from the values reads as its default (off): the first double tap turns it on.
    slidersOf({}).find((s) => s.id === 'Osc 2')!.onDoubleTap!();
    expect(writes.at(-1)).toEqual(['o2On', 'on']);
    expect(sliders.filter((s) => s.doubleTapHint === 'on or off').map((s) => s.id)).toEqual(['Osc 1', 'Osc 2', 'Noise']);
    // Any other block's double tap puts what moved back to its defaults.
    slidersOf({ ...DEFAULTS, f1Env: 2 }).find((s) => s.id === 'Filter 1')!.onDoubleTap!();
    expect(commits.at(-1)).toEqual({ f1Env: 0 });
    // A value an axis drives is the axis's: a sideways drag commits only the other, and only if it moved.
    const mapped = slidersOf({ ...DEFAULTS }, { mappings: { o2Level: { axis: 'x' } } }).find((s) => s.id === 'Osc 2')!;
    commits.length = 0;
    mapped.onCommitBoth!(0, mapped.across!.at, { along: true, across: false });
    expect(commits).toEqual([]);
    // No crosshair: the corners and the bench are the whole control.
    expect('crosshairs' in (M.screen ?? {})).toBe(false);
  });

  it('keeps the blocks\' targets apart, out of both rails and off the output\'s tap, at every drawer size', () => {
    // Compact (a 64 px plot, unit 58) across its widths, Medium and Full.
    for (const f of [{ half: 1.3, unit: 58 }, { half: 1.6, unit: 58 }, { half: 2.2, unit: 58 }, { half: 1.4, unit: 78 }, frame]) {
      const screen = analogScreen({ ...DEFAULTS }, { onParamCommit: () => {}, onPageChange: () => {} });
      const areas = (screen.sliders as (fr: typeof f) => ModuleScreenSlider[])(f).map((s) => s.area!);
      const voice = (screen.taps as (fr: typeof f) => ModuleScreenTap[])(f)[0];
      const vr = (voice.r ?? 10) / f.unit;
      const { left, right } = figureBox(f.half, f.unit);
      areas.forEach((a, i) => {
        expect(a[0], `${i} rail at ${f.half}/${f.unit}`).toBeGreaterThanOrEqual(left - 1e-9);
        expect(a[2], `${i} right rail at ${f.half}/${f.unit}`).toBeLessThanOrEqual(right + 1e-9);
        expect(a[2] <= voice.c[0] - vr || a[0] >= voice.c[0] + vr || a[3] <= voice.c[1] - vr || a[1] >= voice.c[1] + vr, `${i} voice at ${f.half}/${f.unit}`).toBe(true);
        areas.forEach((b, j) => {
          if (j <= i) return;
          expect(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], `${i} ${j} at ${f.half}/${f.unit}`).toBe(true);
        });
      });
    }
  });

  it('draws a wire as strong as its balance', () => {
    const wires = (values: Record<string, number>) => screenOf(values).scene.filter((item) => item.curve && item.pts?.length === 3 && item.ink === 'accent');
    expect(wires({}).length).toBe(1);
    expect(wires({ o1Balance: 50 }).length).toBe(2);
  });
});

describe('the Analog Synth: the harness (MODULE_DESIGN_STANDARD.md §11.6)', () => {
  // Both paths working, so every parameter has something to change.
  const base = { o2On: 'on', noiseOn: 'on', noiseLevel: 20, o2Balance: 60, f1ToF2: 30, f1Cutoff: 3000, f1Resonance: 40, f2Cutoff: 2000, f1Env: 1, f2Env: 1, f1Sustain: 50, f2Sustain: 50, m_lfo1_cutoff1: 10, m_lfo2_pitch2: 2, o1Sub: 30, drift: 10 };
  const live = listParams(M).map(({ param }) => param).filter((p) => p.reactivity === 'live' && isNumberParam(p) && M.dsp.controls[p.key]);
  const steps: Record<string, number> = {};

  it.each(live.map((p) => [p.key, p] as const))('sweeps %s end to end while a note holds: finite, bounded', (key, p) => {
    if (!isNumberParam(p)) return;
    const worklet = synth(base);
    on(worklet, 'a', 57);
    const writes = 300;
    for (let i = 0; i <= writes; i += 1) {
      const u = i <= writes / 2 ? (2 * i) / writes : 2 - (2 * i) / writes;
      const value = p.curve === 'exp' ? p.min * (p.max / p.min) ** u : p.min + (p.max - p.min) * u;
      set(worklet, key, p.type === 'int' ? Math.round(value) : value, 9600 + i * 128);
    }
    const [left] = worklet.render(blocks(9600 + writes * 128 + 4800));
    expect(left.every(Number.isFinite)).toBe(true);
    expect(peak(left)).toBeLessThan(3);
    steps[key] = maxStep(left, 9600, left.length) / maxStep(left, 4800, 9600);
  });

  const switches = listParams(M).map(({ param }) => param).filter((p) => p.type === 'enum' && M.dsp.controls[p.key]).map((p) => p.key);
  it.each(switches.map((key) => [key] as const))('flips every option of %s while a note holds: finite, bounded', (key) => {
    const options = enumOptions(M, key);
    const worklet = synth(base);
    on(worklet, 'a', 57);
    options.forEach((option, i) => set(worklet, key, option.value, 9600 + i * 2400));
    options.forEach((_, i) => set(worklet, key, options[(i + 1) % options.length].value, 9600 + (options.length + i) * 2400));
    const [left] = worklet.render(blocks(9600 + 2 * options.length * 2400 + 2400));
    expect(left.every(Number.isFinite)).toBe(true);
    expect(peak(left)).toBeLessThan(3);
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
    console.info('[analog] harness, steepest step ÷ the note\'s own:', JSON.stringify(Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, +v.toFixed(2)]))));
    expect(Object.keys(steps).length).toBeGreaterThan(100);
  });
});

describe('the Analog Synth: the first presets (spec §8)', () => {
  const PRESETS: Record<string, Record<string, number | string>> = {
    'Sync lead': { o2On: 'on', o2Mode: 'sync', o2Sync: 1.4, o2Level: 80, f1Cutoff: 3000, f1Env: 2, glide: 50 },
    'Ring bell': { o2On: 'on', o1Shape: 'sine', o1Level: 0, o2Mode: 'ring', o2Shape: 'sine', o2Semi: 6, o2Detune: 14, decay: 1800, sustain: 0, release: 2000 },
    'Two-path pad': { o2On: 'on', o2Shape: 'pulse', o2Width: 30, o2Detune: 7, o2Level: 90, ...ROUTING.options[1].sets, f1Cutoff: 1200, f2Type: 'bp', f2Cutoff: 900, m_lfo2_cutoff2: 20, attack: 400, a2Attack: 900, amp1Pan: -40, amp2Pan: 40 },
    'Serial acid': { ...ROUTING.options[3].sets, f1Slope: '12', f1Cutoff: 600, f1Resonance: 60, f1Env: 3, f1Decay: 250, f2Type: 'hp', f2Cutoff: 150, glide: 60 },
    'AM organ': { o1Shape: 'sine', o2On: 'on', o2Shape: 'sine', o2Mode: 'am', o2Octave: 1, m_lfo1_amp1: 8 },
    Choir: { o2On: 'on', o2Shape: 'pulse', o2Width: 40, o2Level: 80, f1Type: 'formant', f1Vowel: 25, m_lfo1_cutoff1: 6, attack: 300, drift: 10 },
    'Loop pluck': { f1Cutoff: 800, f1Env: 3, f1Attack: 5, f1Decay: 180, f1Loop: 'adr' },
  };

  it.each(Object.entries(PRESETS))('%s plays: finite, heard, under the chord ceiling', (_, values) => {
    const worklet = synth(values);
    [48, 55, 64].forEach((key, i) => on(worklet, `n${i}`, key));
    const [left] = worklet.render(blocks(SR));
    expect(left.every(Number.isFinite)).toBe(true);
    expect(rms(left, SR / 2, SR)).toBeGreaterThan(0.01);
    expect(peak(left)).toBeLessThan(2);
  });
});

describe("the Analog Synth: v1 → v2, the wheel's destination becomes its amount", () => {
  it('keeps the sound of a stored destination and amount, and a mapping follows the amount', () => {
    // The wheel held both LFOs back: each LFO's Amount at 0, the wheel bringing each in.
    const lfo = analogModule.migrate({ modDest: 'lfo', modAmount: 100 });
    expect(lfo.params).toEqual({ m_wheel_vibrato: 0, lfo1Amount: 0, m_wheel_lfo1: 100, lfo2Amount: 0, m_wheel_lfo2: 100 });
    expect(lfo.renames.modAmount).toBe('m_wheel_lfo1');
    expect(analogModule.migrate({ modAmount: 30 }).params).toEqual({ m_wheel_vibrato: 30 });
  });
});

describe('the Analog Synth: the matrix', () => {
  const engine = (values: Record<string, number | string>, controls: Record<string, number>, bank: BankDefinitions = {}) => {
    const worklet = synth(values, undefined, undefined, bank);
    Object.entries(controls).forEach(([name, value]) => set(worklet, name, value));
    // The controls are smoothed: let them land before the note.
    worklet.render(blocks(SR / 2));
    return worklet;
  };
  /** A held A3 with these values and controls of the engine: the left side from 0.2 s on. */
  const held = (values: Record<string, number | string>, controls: Record<string, number> = {}, velocity = 1, n = 16384, bank: BankDefinitions = {}) => {
    const worklet = engine({ m_wheel_vibrato: 0, ...values }, controls, bank);
    const from = worklet.currentFrame;
    on(worklet, 'a', 57, from, velocity);
    return worklet.render(blocks(9600 + n))[0].slice(9600, 9600 + n);
  };
  const pitchOf = (x: Float32Array) => {
    const at: number[] = [];
    for (let i = 1; i < x.length; i += 1) if (x[i - 1] > 0 && x[i] <= 0) at.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]));
    return ((at.length - 1) * SR) / (at[at.length - 1] - at[0]);
  };
  const cents = (x: Float32Array) => 1200 * Math.log2(pitchOf(x) / hz(57));
  const near = (a: Float32Array, b: Float32Array) => rms(a.map((v, i) => v - b[i])) / rms(b);
  const SINE = { o1Shape: 'sine' };

  it('bends two semitones before anyone sets it: the bend\'s cell on Pitch rests there', () => {
    // The engine sends the bend in semitones over its ±2.
    expect(cents(held(SINE, { bend: 2 }))).toBeCloseTo(200, 0);
    expect(cents(held(SINE, { bend: -2 }))).toBeCloseTo(-200, 0);
    expect(cents(held({ ...SINE, m_bend_pitch: 100 }, { bend: 2 }))).toBeCloseTo(1200, 0);
    expect(cents(held({ ...SINE, m_bend_pitch: 0 }, { bend: 2 }))).toBeCloseTo(0, 0);
    expect(DEFAULTS.m_bend_pitch).toBeCloseTo(100 / 6, 4);
  });

  it('moves both oscillators with Pitch, and Osc 2 alone with Pitch 2', () => {
    const osc2 = { o1Shape: 'sine', o1On: 'off', o2On: 'on', o2Shape: 'sine' };
    expect(cents(held({ ...SINE, m_pressure_pitch: 50 }, { pressure: 1 }))).toBeCloseTo(600, 0);
    expect(cents(held({ ...osc2, m_pressure_pitch: 50 }, { pressure: 1 }))).toBeCloseTo(600, 0);
    expect(cents(held({ ...SINE, m_pressure_pitch2: 50 }, { pressure: 1 }))).toBeCloseTo(0, 0);
    expect(cents(held({ ...osc2, m_pressure_pitch2: 50 }, { pressure: 1 }))).toBeCloseTo(600, 0);
  });

  it('adds to each half\'s own control as its knob would: Tone, Cutoff, Resonance, the envelope\'s amount, the noise', () => {
    const wheel = { mod: 1 };
    const pulse = { o1Shape: 'pulse' };
    expect(near(held({ ...pulse, o1Width: 50, m_wheel_tone1: -20 }, wheel), held({ ...pulse, o1Width: 30 }, wheel))).toBeLessThan(1e-3);
    // Two octaves from 500 Hz is 2 kHz.
    expect(near(held({ f1Cutoff: 500, m_wheel_cutoff1: 40 }, wheel), held({ f1Cutoff: 2000 }, wheel))).toBeLessThan(1e-3);
    expect(near(held({ f1Cutoff: 800, f1Resonance: 20, m_wheel_res1: 50 }, wheel), held({ f1Cutoff: 800, f1Resonance: 70 }, wheel))).toBeLessThan(1e-3);
    expect(near(held({ f1Cutoff: 300, f1Sustain: 100, f1Env: 1, m_wheel_env1: 40 }, wheel), held({ f1Cutoff: 300, f1Sustain: 100, f1Env: 3 }, wheel))).toBeLessThan(1e-3);
    // Filter 2 has its own rows: path 2 fed by Osc 1.
    const two = { o1Balance: 100 };
    expect(near(held({ ...two, f2Cutoff: 500, m_wheel_cutoff2: 40 }, wheel), held({ ...two, f2Cutoff: 2000 }, wheel))).toBeLessThan(1e-3);
    expect(near(held({ ...two, f2Cutoff: 500, m_wheel_cutoff1: 40 }, wheel), held({ ...two, f2Cutoff: 500 }, wheel))).toBeLessThan(1e-3);
  });

  it('moves an amp, and the note\'s level over both', () => {
    const wheel = { mod: 1 };
    const full = rms(held({}, wheel));
    expect(rms(held({ m_wheel_amp1: -100 }, wheel))).toBeLessThan(1e-4);
    expect(rms(held({ m_wheel_amp1: 100 }, wheel))).toBeCloseTo(2 * full, 2);
    // Amp 2 is not in the default sound's way.
    expect(rms(held({ m_wheel_amp2: -100 }, wheel))).toBeCloseTo(full, 3);
    expect(rms(held({ m_wheel_level: -50 }, wheel))).toBeCloseTo(0.5 * full, 2);
    // A note's own sources: Vel → Level, whatever Velocity says.
    expect(rms(held({ velocity: 0, m_velocity_level: -100 }, {}, 0.5))).toBeCloseTo(full * (1 - 64 / 127), 2);
  });

  it('LFO 1\'s Amount at 0 with Mod → LFO 1 at 100 %: no LFO at rest, the full LFO with the wheel up', () => {
    const swing = (wheel: number) => {
      const x = held({ lfo1Amount: 0, m_wheel_lfo1: 100, m_lfo1_amp1: 50 }, { mod: wheel }, 1, SR, freeLfo(4));
      const windows = Array.from({ length: 20 }, (_, i) => rms(x, i * 2400, (i + 1) * 2400));
      return Math.max(...windows) / Math.min(...windows);
    };
    expect(swing(0)).toBeLessThan(1.02);
    // 1 ± 0.5: three to one.
    expect(swing(1)).toBeGreaterThan(2.5);
  });

  it('opens short on both tabs; a row comes in with an amount or from its knob', () => {
    const memo = createPanelMemo();
    const build = (values: Record<string, number | string> = {}) => modulePanelProps(analogModule, values, { memo, onParamChange: () => {} });
    const matrixOf = (p: ReturnType<typeof build>) => p.groups.find((g) => g.id === 'matrix')!;
    const rows = (p: ReturnType<typeof build>, tab: number) => matrixOf(p).pages![tab].table!.rows.map((row) => row.label);
    expect(matrixOf(build()).pages!.map((p) => p.title)).toEqual(['Modulation', 'MIDI']);
    expect(matrixOf(build()).pages![0].table!.columns.map((c) => c.caption)).toEqual(['LFO 1 · 1cX', 'LFO 2 · 1cY']);
    expect(rows(build(), 0)).toEqual(['Pitch', 'Tone 1', 'Cut 1']);
    expect(rows(build(), 1)).toEqual(['Pitch', 'Tone 1', 'Cut 1', 'Vibrato']);
    expect(rows(build({ m_lfo2_tone2: 20 }), 0)).toEqual(['Pitch', 'Tone 1', 'Cut 1', 'Tone 2']);
    expect(rows(build({ m_velocity_env1: 30, m_wheel_lfo2: 40 }), 1)).toEqual(['Pitch', 'Tone 1', 'Cut 1', 'Env 1', 'Vibrato', 'LFO 2']);
    matrixOf(build()).onOpenChange!(true);
    const patch = build().groups.find((g) => g.id === 'patch')!;
    patch.pages![1].controls.find((c) => c.id === 'f2Cutoff')!.onValueChange!(900);
    expect(rows(build({ f2Cutoff: 900 }), 1)).toContain('Cut 2');
  });
});

describe('the Analog Synth: older racks into the matrix', () => {
  it('turns a v2 rack\'s wheel, LFO, Key and Env < Vel amounts into cells', () => {
    const { params, renames, scales } = analogModule.migrate({
      f1Cutoff: 800, f1Env: 2, f2Env: -1, modVibrato: 20, modCutoff: 50, modLfo: 30, lfo1Pitch: 1.2, lfo2Pitch: 0.6, lfo1Width: 25, lfo2Width: 10,
      lfo1Cutoff: 2, lfo2Cutoff: 1, f1Key: 100, f2Key: 50, envVel: 40, lfo1Level: 60, amp1Level: -3, lfo2Level: 100, amp2Level: -60,
    });
    expect(params).toEqual({
      f1Cutoff: 800, m_wheel_vibrato: 20,
      // The wheel opened both filters, 4 octaves at 100 %.
      m_wheel_cutoff1: expect.closeTo(40, 9), m_wheel_cutoff2: expect.closeTo(40, 9),
      lfo1Amount: 70, m_wheel_lfo1: 30, lfo2Amount: 70, m_wheel_lfo2: 30,
      // LFO 1 moved Osc 1 alone: Pitch moves both, Pitch 2 takes it back from Osc 2.
      m_lfo1_pitch: expect.closeTo(10, 9), m_lfo1_pitch2: expect.closeTo(-10, 9), m_lfo2_pitch2: expect.closeTo(5, 9),
      m_lfo1_tone1: 25, m_lfo2_tone2: 10, m_lfo1_cutoff1: expect.closeTo(40, 9), m_lfo2_cutoff2: expect.closeTo(20, 9),
      m_key_cutoff1: 100, m_key_cutoff2: 50,
      // Env < Vel 40 %: each envelope keeps 60 % for every note, the velocity adds the rest.
      f1Env: expect.closeTo(1.2, 9), m_velocity_env1: expect.closeTo(16, 9), f2Env: expect.closeTo(-0.6, 9), m_velocity_env2: expect.closeTo(-8, 9),
      // A tremolo of 60 %: down to 40 % at the LFO's lowest, full at its highest.
      m_lfo1_amp1: expect.closeTo(600 / 14, 9), amp1Level: expect.closeTo(-3 + 20 * Math.log10(0.7), 9),
      // An amp that is off stays off.
      m_lfo2_amp2: 100, amp2Level: -60,
    });
    expect(renames).toMatchObject({ modCutoff: 'm_wheel_cutoff1', lfo2Pitch: 'm_lfo2_pitch2', f1Key: 'm_key_cutoff1', envVel: 'm_velocity_env1', lfo1Level: 'm_lfo1_amp1', modLfo: 'm_wheel_lfo1' });
    expect(scales.m_lfo1_cutoff1).toBeCloseTo(20, 9);
    // A followed mapping rests where the stored value is.
    expect(60 * scales.m_lfo1_amp1).toBeCloseTo(600 / 14, 9);
    expect(40 * scales.m_velocity_env1).toBeCloseTo(16, 9);
  });

  it('leaves what was never touched at the new defaults', () => {
    expect(analogModule.migrate({ f1Cutoff: 800 }).params).toEqual({ f1Cutoff: 800 });
    expect(analogModule.migrate({ lfo1Pitch: 0, modCutoff: 0, envVel: 0, lfo1Level: 0 }).params).toEqual({});
  });

  it('keeps a tremolo\'s and Env < Vel\'s sound', () => {
    const play1 = (values: Record<string, number | string>, velocity = 1) => {
      const worklet = synth({ m_wheel_vibrato: 0, ...values }, undefined, undefined, freeLfo(4));
      on(worklet, 'a', 57, 0, velocity);
      return worklet.render(blocks(SR + 9600))[0];
    };
    // The tremolo: the loudest 50 ms is the full note, the quietest 40 % of it.
    const moved = play1(analogModule.migrate({ lfo1Level: 60 }).params as Record<string, number | string>);
    const plain = play1({});
    // 10 ms windows: short against the 4 Hz swing, wherever its trough falls.
    const windows = (x: Float32Array) => Array.from({ length: 100 }, (_, i) => rms(x, 9600 + i * 480, 9600 + (i + 1) * 480));
    const full = Math.max(...windows(plain));
    expect(Math.max(...windows(moved)) / full).toBeCloseTo(1, 1);
    expect(Math.min(...windows(moved)) / full).toBeCloseTo(0.4, 1);
    // Env < Vel 50 % on a 4-octave envelope: a half-velocity note opens 3 octaves (2 + 2 · ½).
    const old = analogModule.migrate({ f1Cutoff: 300, f1Sustain: 100, f1Env: 4, envVel: 50, velocity: 0 }).params as Record<string, number | string>;
    const same = { f1Cutoff: 300, f1Sustain: 100, f1Env: 3, velocity: 0 };
    const [a, b] = [play1(old, 0.5), play1(same, 0.5)];
    expect(rms(a.map((v, i) => v - b[i]), 24000, 48000) / rms(b, 24000, 48000)).toBeLessThan(1e-3);
  });
});
