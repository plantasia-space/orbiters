// @vitest-environment node
/**
 * The Wavetable Synth, rendered through its committed artifact and the samples layer with the
 * committed tables: what the spec promises of the voice (§4): silence until the tables land, the
 * plainest voice (a sine at the key), every table, the four effects (each built in or out: FM, Warp
 * and Fold bit-exact at 0), the On switches, the sub, the filter, the grid's sums and clamps, unison as a program constant
 * and its voice budget, rooms; then the module, its presets and its screen.
 */
import { readFileSync } from 'node:fs';
import { bankMessage, freeLfo, panelBank, type BankDefinitions } from '../lfoBankFixture';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeAll, vi } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import wavetableArtifact from '../../../../src/audio/modules/engines/faust/generated/wavetable.js';
import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE, type NoteOp } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { SAMPLES_OPTION, SAMPLES_READY_TYPE, type SamplesReady } from '../../../../src/audio/modules/engines/faust/samplesProcessor';
import { buildVoiceProgram, voiceCacheKey } from 'entangled-worlds-orbiters-shared/faust';
import wavetableModule, { WAVETABLE_MANIFEST } from '../../../../src/audio/modules/instruments/wavetable/latest';
import { SOURCES, TARGETS, cellKey } from '../../../../src/audio/modules/instruments/wavetable/v2/manifest';
import { gridNow, wavetableScreen } from '../../../../src/audio/modules/instruments/wavetable/v2/screen';
import type { ModuleScreenSlider, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import { figureBox } from '../../../../src/audio/modules/screenKit';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import { compiledShape, enumOptions, isNumberParam, listParams, slotNotes, validateDefinition, validateManifest } from '../../../../src/audio/modules/schema';
import { WAVETABLE_FLOATS, wavetablesMessage } from '../../../../src/audio/wavetables/load';
import { WAVETABLE_KEYS } from '../../../../src/audio/wavetables/recipes';
import { loadLibFaust } from '../../libFaust';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';

// Whole notes rendered many times over: slow on a busy machine.
vi.setConfig({ testTimeout: 60000 });

const SR = 48000;
const M = WAVETABLE_MANIFEST;
const ROOT = '/wavetable';
const blocks = (frames: number) => Math.ceil(frames / 128) * 128;
const hz = (key: number) => 440 * 2 ** ((key - 69) / 12);
const DEFAULTS = Object.fromEntries(listParams(M).map(({ param }) => [param.key, param.default])) as Record<string, number | string>;
const here = path.dirname(fileURLToPath(import.meta.url));
const TABLES = (() => {
  const bytes = readFileSync(path.resolve(here, '../../../../src/audio/wavetables/wavetables.f32'));
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
})();

/** The spec's §8 sounds, as module presets would hold them (the design page's sound picker). */
export const SOUNDS: Readonly<Record<string, Record<string, number | string>>> = {
  'PPG sweep': { table1: 'resonant', pos1: 10, m_modEnv_pos1: 70, mDecay: 1500 },
  'Vowel pad': { osc2On: 'on', table1: 'vowels', table2: 'choir', pos2: 40, detune2: 7, gain2: 70, cutoff: 6000, m_lfo1_pos1: 60, unison: 2, unisonMode: 'position', attack: 600 },
  'Growl bass': { osc2On: 'on', table1: 'sawSquare', pos1: 30, fx1: 'warp', fxAmt1: 40, table2: 'sineSaw', semi2: -12, gain2: 60, cutoff: 400, envAmount: 3, resonance: 40, mono: 'on', legato: 'on', glide: 40, m_wheel_fx1: 60 },
  'Glass keys': { table1: 'glass', fx1: 'fm', fxAmt1: 25, table2: 'metal', semi2: 12, m_velocity_fx1: 50, decay: 1200, sustain: 0 },
  'Supersaw lead': { osc2On: 'on', subOn: 'on', subGain: 50, table1: 'sineSaw', pos1: 100, table2: 'sineSaw', pos2: 100, detune2: 12, gain2: 80, cutoff: 8000, unison: 4, unisonMode: 'classic', unisonAmount: 40, polyphony: 4 },
  'Clav pluck': { table1: 'clav', pos1: 30, fx1: 'sync', fxAmt1: 20, filterType: 'bp', cutoff: 1500, envAmount: 2, fDecay: 200, m_random_pos1: 20 },
};

/** An enum is written as its option index, as the edit runtime does. */
const encode = (key: string, value: number | string): number => {
  const options = enumOptions(M, key);
  return options.length ? options.findIndex((option) => option.value === value) : Number(value);
};
const readies = (worklet: OfflineWorklet) => (worklet.processor.port as unknown as { sent: unknown[] }).sent
  .filter((m): m is SamplesReady => (m as SamplesReady)?.type === SAMPLES_READY_TYPE);

/** libfaust with every .dsp and library written in, loaded once for the file. */
let compiler: Promise<{ fw: typeof FaustWasm; libFaust: Awaited<ReturnType<typeof loadLibFaust>> }> | null = null;
const faust = () => (compiler ??= (async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  return { fw, libFaust };
})());

/** A composed program for these values: what the head compiles when they shape it. */
async function compileFor(voiceName: string, values: Record<string, number | string>): Promise<FaustArtifact> {
  const { fw, libFaust } = await faust();
  const source = buildVoiceProgram({ voiceName, slots: [{ dspFileName: 'wavetable.dsp', notes: slotNotes(M, values) }] });
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(new fw.FaustCompiler(libFaust), voiceName, source, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  return { processorName: factory.shaKey, dspName: voiceName, dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui), wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4 };
}

/**
 * Each Osc 1 effect's program, Osc 2 at FM: the effects are built in or out, so each is its own. FM on
 * both is the committed artifact.
 */
const EFFECT_PROGRAMS = new Map<string, FaustArtifact>();
beforeAll(async () => {
  for (const fx1 of ['sync', 'warp', 'fold']) EFFECT_PROGRAMS.set(`${fx1}/fm`, await compileFor(`fx_${fx1}`, { fx1 }));
}, 180000);

/** The program these values play: the one built with their effects (a pair not compiled above fails). */
function programFor(values: Record<string, number | string>): [FaustArtifact, string] {
  const pair = `${values.fx1 ?? 'fm'}/${values.fx2 ?? 'fm'}`;
  if (pair === 'fm/fm') return [wavetableArtifact as FaustArtifact, ROOT];
  const program = EFFECT_PROGRAMS.get(pair);
  if (!program) throw new Error(`no program compiled for the effects ${pair}`);
  return [program, `/${program.dspName}/s0`];
}

/** The synth with these values set (the controls it has; the allocator's and the program's are left out), its tables loaded. */
function synth(values: Record<string, number | string> = {}, program?: FaustArtifact, at?: string, load = true, bank: BankDefinitions = {}): OfflineWorklet {
  const [artifact, root] = program ? [program, at ?? ROOT] : programFor(values);
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR, processorOptions: { [SAMPLES_OPTION]: { floats: WAVETABLE_FLOATS } } });
  // The Orbiter's LFO bank, as the voice's feed sends it.
  worklet.post(bankMessage(bank));
  const addresses = new Set(collectParamAddresses(artifact.dspMeta.ui));
  Object.entries(values).forEach(([key, value]) => {
    const p = `${root}/${key}`;
    if (!addresses.has(p)) {
      // Structural or the allocator's: never a control (an unknown path writes memory offset 0).
      if (['polyphony', 'unison', 'fx1', 'fx2', 'mono', 'legato', 'view'].includes(key)) return;
      throw new Error(`no control ${p}`);
    }
    worklet.post({ type: 'param', data: { path: p, value: encode(key, value) }, frame: 0 });
  });
  worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'mode' });
  if (load) {
    worklet.post(wavetablesMessage(TABLES, SR));
    for (let i = 0; i < 400 && readies(worklet).length === 0; i += 1) worklet.render(128);
    const ready = readies(worklet).at(-1);
    expect(ready && ready.error).toBeNull();
  }
  return worklet;
}
const note = (worklet: OfflineWorklet, op: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...op });
const set = (worklet: OfflineWorklet, key: string, value: number | string, frame = 0) =>
  worklet.post({ type: 'param', data: { path: `${ROOT}/${key}`, value: encode(key, value) }, frame });
const on = (worklet: OfflineWorklet, id: string, pitch: number, velocity = 1) => note(worklet, {
  op: 'on', id, pitch, velocity, time: worklet.currentFrame / SR, source: 'keys', dimension: 'I',
});

/** One held note, `n` frames from `from` frames after it struck. */
function play(values: Record<string, number | string>, key = 60, n = 8192, from = 9600, worklet = synth(values)): Float32Array {
  on(worklet, 'a', key);
  const [left] = worklet.render(blocks(from + n));
  return left.slice(from, from + n);
}

const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rms = (x: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < x.length; i += 1) sum += x[i] * x[i];
  return Math.sqrt(sum / Math.max(1, x.length));
};
const db = (a: number, b: number) => 20 * Math.log10(a / b);
/** The amplitude at f (a plain DFT over a whole number of cycles of `base`, the note's lowest partial). */
function amplitudeAt(x: Float32Array, f: number, base = f): number {
  const n = Math.floor(Math.floor((x.length * base) / SR) * (SR / base));
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i += 1) {
    re += x[i] * Math.cos((2 * Math.PI * f * i) / SR);
    im += x[i] * Math.sin((2 * Math.PI * f * i) / SR);
  }
  return (2 * Math.hypot(re, im)) / n;
}
function hzOf(x: Float32Array): number {
  const found: number[] = [];
  for (let i = 1; i < x.length; i += 1) if (x[i - 1] < 0 && x[i] >= 0) found.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]));
  return ((found.length - 1) * SR) / (found[found.length - 1] - found[0]);
}
/** The largest step between neighbouring samples: a click shows as a step far above the signal's slope. */
const maxStep = (x: Float32Array, a = 1, b = x.length) => {
  let m = 0;
  for (let i = Math.max(1, a); i < b; i += 1) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
  return m;
};
const same = (a: Float32Array, b: Float32Array) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

describe('the Wavetable Synth: the voice (spec §4)', () => {
  it('is silent until its tables land', () => {
    const worklet = synth({}, undefined, undefined, false);
    on(worklet, 'a', 60);
    expect(peak(worklet.render(blocks(4800))[0])).toBe(0);
  });

  it('loads as a sine at the key: frame 0 of Sine → Saw, Osc 2 and the sub off, the filter open', () => {
    const x = play({}, 69);
    expect(hzOf(x)).toBeCloseTo(440, 0);
    const f = amplitudeAt(x, 440);
    for (const h of [2, 3, 4, 5]) expect(db(amplitudeAt(x, 440 * h), f), `h${h}`).toBeLessThan(-70);
    expect(Number.isFinite(peak(x)) && peak(x) > 0.05).toBe(true);
  });

  it('plays every table, from its tamest frame to its wildest', () => {
    for (const table of WAVETABLE_KEYS) {
      for (const pos1 of [0, 50, 100]) {
        const x = play({ table1: table, pos1 }, 48, 4096, 4800);
        expect(x.every(Number.isFinite), table).toBe(true);
        expect(peak(x), `${table} ${pos1}`).toBeGreaterThan(0.01);
        expect(peak(x), `${table} ${pos1}`).toBeLessThan(1);
      }
    }
  });

  it('opens up across Position: a saw\'s harmonics at 100 %, none at 0', () => {
    const x0 = play({ pos1: 0 }, 60);
    const x1 = play({ pos1: 100 }, 60);
    const f = hz(60);
    expect(db(amplitudeAt(x0, 3 * f, f), amplitudeAt(x0, f))).toBeLessThan(-60);
    expect(db(amplitudeAt(x1, 3 * f, f), amplitudeAt(x1, f))).toBeCloseTo(db(1 / 3, 1), 0);
  });

  it('leaves the wave untouched with FM, Warp or Fold at 0 (bit for bit)', () => {
    const base = { table1: 'resonant', pos1: 60, osc2On: 'on', pos2: 100 };
    const x = play({ ...base, fx1: 'fm' });
    expect(same(play({ ...base, fx1: 'warp' }), x)).toBe(true);
    expect(same(play({ ...base, fx1: 'fold' }), x)).toBe(true);
  });

  it('changes the wave with each effect\'s Amount', () => {
    const base = { pos1: 100 };
    const plain = play(base, 60);
    for (const fx of ['sync', 'warp', 'fold']) {
      const x = play({ ...base, fx1: fx, fxAmt1: 50 }, 60);
      expect(x.every(Number.isFinite), fx).toBe(true);
      expect(rms(x.map((v, i) => v - plain[i])), fx).toBeGreaterThan(0.01);
    }
    // FM from Osc 2, which feeds Osc 1 even while it is switched off.
    const sine = play({}, 60);
    const fm = play({ fxAmt1: 50 }, 60);
    expect(db(amplitudeAt(fm, 2 * hz(60), hz(60)), amplitudeAt(fm, hz(60)))).toBeGreaterThan(-30);
    expect(db(amplitudeAt(sine, 2 * hz(60), hz(60)), amplitudeAt(sine, hz(60)))).toBeLessThan(-70);
  });

  it('switches its sources on and off: Osc 2 and the sub join at their gains, Osc 1 can leave', () => {
    const one = play({}, 60);
    const both = play({ osc2On: 'on', semi2: 12 }, 60);
    expect(db(amplitudeAt(both, 2 * hz(60), hz(60)), amplitudeAt(both, hz(60)))).toBeGreaterThan(-3);
    const sub = play({ subOn: 'on' }, 60);
    expect(amplitudeAt(sub, hz(60) / 2, hz(60) / 4)).toBeGreaterThan(0.3 * amplitudeAt(one, hz(60)));
    const sub2 = play({ subOn: 'on', subOctave: -2 }, 60);
    expect(amplitudeAt(sub2, hz(60) / 4)).toBeGreaterThan(0.3 * amplitudeAt(one, hz(60)));
    expect(peak(play({ osc1On: 'off' }, 60))).toBeLessThan(1e-3);
  });

  it('filters: a low-pass at 500 Hz darkens a saw, resonance rings at the cutoff', () => {
    const open = play({ pos1: 100 }, 48);
    const dark = play({ pos1: 100, cutoff: 500 }, 48);
    const f = hz(48);
    expect(db(amplitudeAt(dark, 16 * f, f), amplitudeAt(open, 16 * f, f))).toBeLessThan(-20);
    const ring = play({ pos1: 100, cutoff: 8 * f, resonance: 90 }, 48);
    expect(db(amplitudeAt(ring, 8 * f, f), amplitudeAt(dark, 8 * f, f))).toBeGreaterThan(10);
  });
});

describe('the Wavetable Synth: the grid (spec §3.6, §4.7)', () => {
  it('has a cell for every source and target, each its own live parameter, bound in the DSP', () => {
    const addresses = new Set(collectParamAddresses((wavetableArtifact as FaustArtifact).dspMeta.ui));
    // Its envelope and two LFOs, and the six the player sends, on ten targets.
    expect(SOURCES.length * TARGETS.length).toBe(90);
    for (const source of SOURCES) {
      for (const target of TARGETS) {
        const key = cellKey(source.value, target.value);
        expect(addresses.has(`${ROOT}/${key}`), key).toBe(true);
        // Every cell rests at 0 but the bend's on Pitch: its two semitones.
        if (key === 'm_bend_pitch') expect(DEFAULTS[key]).toBeCloseTo(100 / 6, 4);
        else expect(DEFAULTS[key]).toBe(0);
      }
    }
    // An LFO's own row takes the sources the whole instrument shares.
    for (const key of ['m_bend_lfo1', 'm_pressure_lfo1', 'm_wheel_lfo1', 'm_bend_lfo2', 'm_pressure_lfo2', 'm_wheel_lfo2']) {
      expect(addresses.has(`${ROOT}/${key}`), key).toBe(true);
    }
    expect(DEFAULTS.m_velocity_lfo1).toBeUndefined();
  });

  it('adds what its cells say, summed per target: velocity 25 % and an envelope 25 % land where 50 % does', () => {
    const fixed = play({ pos1: 50 }, 60, 4096, 24000);
    const moved = play({ m_velocity_pos1: 50 }, 60, 4096, 24000);
    expect(rms(moved.map((v, i) => v - fixed[i]))).toBeLessThan(0.002);
    const summed = play({ m_velocity_pos1: 25, m_modEnv_pos1: 25, mAttack: 1, mSustain: 100 }, 60, 4096, 24000);
    expect(rms(summed.map((v, i) => v - fixed[i]))).toBeLessThan(0.002);
  });

  it('clamps a target to its range: Position at 100 % moved further up stays at 100 %', () => {
    const top = play({ pos1: 100 }, 60, 8192, 9600);
    const pushed = play({ pos1: 100, m_modEnv_pos1: 100, mSustain: 100 }, 60, 8192, 9600);
    // Not bit for bit: the smoothed Position settles a hair under 1, the push lands on 1.
    expect(rms(pushed.map((v, i) => v - top[i]))).toBeLessThan(1e-4);
  });

  it('moves a target with an LFO, and a wheel cell does nothing while the wheel rests', () => {
    const still = play({ pos1: 0 }, 60, 24000, 4800);
    const swept = play({ m_lfo1_pos1: 100 }, 60, 24000, 4800, synth({ m_lfo1_pos1: 100 }, undefined, undefined, true, freeLfo(4)));
    expect(rms(swept.map((v, i) => v - still[i]))).toBeGreaterThan(0.01);
    expect(same(play({ m_wheel_pos1: 100 }, 60), play({}, 60))).toBe(true);
  });
});

describe('the Wavetable Synth: the matrix\'s two tabs, the bend, the pressure and the LFOs\' amounts', () => {
  const engine = (values: Record<string, number | string>, controls: Record<string, number>, bank: BankDefinitions = {}) => {
    const worklet = synth(values, undefined, undefined, true, bank);
    Object.entries(controls).forEach(([name, value]) => worklet.post({ type: 'param', data: { path: `${ROOT}/${name}`, value }, frame: 0 }));
    // The controls are smoothed: let them land before the note.
    worklet.render(blocks(SR / 2));
    return worklet;
  };
  const cents = (values: Record<string, number | string>, controls: Record<string, number>) => {
    const f = 440 * 2 ** ((57 - 69) / 12);
    return 1200 * Math.log2(hzOf(play(values, 57, 16384, 9600, engine(values, controls))) / f);
  };

  it('bends two semitones before anyone sets it: the bend\'s cell on Pitch rests there', () => {
    // The engine sends the bend in semitones over its ±2.
    expect(cents({}, { bend: 2 })).toBeCloseTo(200, 0);
    expect(cents({}, { bend: -2 })).toBeCloseTo(-200, 0);
    expect(cents({ m_bend_pitch: 100 }, { bend: 2 })).toBeCloseTo(1200, 0);
    expect(cents({ m_bend_pitch: 0 }, { bend: 2 })).toBeCloseTo(0, 0);
  });

  it('carries the keyboard\'s pressure: Press → Position 1 lands where the knob would', () => {
    const pressed = play({ m_pressure_pos1: 60 }, 60, 8192, 9600, engine({ m_pressure_pos1: 60 }, { pressure: 1 }));
    const knob = play({ pos1: 60 }, 60, 8192, 9600, engine({ pos1: 60 }, {}));
    expect(rms(pressed.map((v, i) => v - knob[i])) / rms(knob)).toBeLessThan(1e-3);
    expect(same(play({ m_pressure_pos1: 60 }, 60), play({}, 60))).toBe(true);
  });

  it('LFO 1\'s Amount at 0 with Mod → LFO 1 at 100 %: no LFO at rest, the full LFO with the wheel up', () => {
    const values = { m_lfo1_pos1: 100, l1Amount: 0, m_wheel_lfo1: 100 };
    const still = play({}, 60, 24000, 4800, engine({}, {}));
    const rest = play(values, 60, 24000, 4800, engine(values, { mod: 0 }, freeLfo(4)));
    const up = play(values, 60, 24000, 4800, engine(values, { mod: 1 }, freeLfo(4)));
    expect(rms(rest.map((v, i) => v - still[i]))).toBeLessThan(1e-5);
    expect(rms(up.map((v, i) => v - still[i]))).toBeGreaterThan(0.01);
  });

  it('follows the key with Key → Cutoff as the filter\'s Key knob did, and brings an older rack\'s Key into it', () => {
    expect(wavetableModule.migrate({ cutoff: 800, keyTrack: 60, m_key_cutoff: 20, m_lfo1_pos1: 30 })).toEqual({
      params: { cutoff: 800, m_key_cutoff: 80, m_lfo1_pos1: 30 }, renames: { keyTrack: 'm_key_cutoff' },
    });
    expect(wavetableModule.migrate({ cutoff: 800 }).params).toEqual({ cutoff: 800 });
    // An octave per octave: a saw an octave up keeps the same share of its harmonics.
    const share = (key: number, cell: number) => {
      const x = play({ pos1: 100, cutoff: 600, m_key_cutoff: cell }, key, 16384, 9600);
      const f = 440 * 2 ** ((key - 69) / 12);
      return amplitudeAt(x, 4 * f, f) / amplitudeAt(x, f, f);
    };
    expect(share(72, 100) / share(60, 100)).toBeCloseTo(1, 1);
    expect(share(72, 0) / share(60, 0)).toBeLessThan(0.5);
  });

  it('draws an LFO on the screen by its Amount: at 0 the picture holds still, until the wheel brings it in', () => {
    const moved = (values: Record<string, number | string>, wheel: number) =>
      Math.abs(gridNow({ ...DEFAULTS, m_lfo1_pos1: 100, ...values }, { t: 0.25, off: null }, { wheel, lfoBank: panelBank(freeLfo(1)) }).sum.pos1);
    expect(moved({}, 0)).toBeGreaterThan(0.9);
    expect(moved({ l1Amount: 0 }, 0)).toBe(0);
    expect(moved({ l1Amount: 0, m_wheel_lfo1: 100 }, 1)).toBeGreaterThan(0.9);
  });

  it('draws two tabs, Modulation and MIDI, open short; a row comes in with an amount', () => {
    const matrixOf = (values: Record<string, number | string> = {}) => modulePanelProps(wavetableModule, values).groups.find((g) => g.id === 'matrix')!;
    const rows = (values: Record<string, number | string>, tab: number) => matrixOf(values).pages![tab].table!.rows.map((row) => row.label);
    expect(matrixOf().pages!.map((p) => p.title)).toEqual(['Modulation', 'MIDI']);
    expect(matrixOf().pages!.map((p) => p.table!.columns.map((c) => c.caption))).toEqual([['Env', 'LFO 1 · 1cX', 'LFO 2 · 1cY'], ['Vel', 'Key', 'PB', 'Press', 'Mod', 'Rand']]);
    expect(rows({}, 0)).toEqual(['Pitch', 'Pos 1', 'Cutoff']);
    expect(rows({}, 1)).toEqual(['Pitch', 'Pos 1', 'Cutoff']);
    expect(rows({ m_modEnv_fx1: 40, m_wheel_lfo2: 20 }, 0)).toEqual(['Pitch', 'Pos 1', 'Cutoff', 'Fx 1']);
    // A tab shows the rows that have an amount on it.
    expect(rows({ m_modEnv_fx1: 40, m_wheel_lfo2: 20 }, 1)).toEqual(['Pitch', 'Pos 1', 'Cutoff', 'LFO 2']);
  });
});

describe('the Wavetable Synth: unison, a constant of the program, within the voice budget (spec §3.8)', () => {
  let unison2: FaustArtifact;
  beforeAll(async () => {
    unison2 = await compileFor('uni', { unison: 2 });
  }, 180000);

  it('reaches the composer as U and the cache key, never as a control', () => {
    expect(compiledShape(M).has('unison')).toBe(true);
    expect(M.dsp.controls.unison).toBeUndefined();
    expect(slotNotes(M, {})).toEqual({ kind: 'instrument', polyphony: 6, constants: { U: 1, FX1: 1, FX2: 1 } });
    const program = buildVoiceProgram({ voiceName: 'v', slots: [{ dspFileName: 'wavetable.dsp', notes: slotNotes(M, { unison: 2 }) }] });
    expect(program).toContain('[SLOT = 0; FX1 = 1; FX2 = 1; U = 2;].play(6)');
    const key = (unison: number) => voiceCacheKey([{ dspFileName: 'wavetable.dsp', notes: slotNotes(M, { unison }) }]);
    expect(key(2)).not.toBe(key(1));
  });

  it('keeps Voices × Unison within 16: Unison 4 plays four voices of the eight asked', () => {
    expect(slotNotes(M, { unison: 4, polyphony: 8 })).toEqual({ kind: 'instrument', polyphony: 4, constants: { U: 4, FX1: 1, FX2: 1 }, copies: 4 });
    expect(slotNotes(M, { unison: 2, polyphony: 8 })).toEqual({ kind: 'instrument', polyphony: 8, constants: { U: 2, FX1: 1, FX2: 1 }, copies: 2 });
    expect(wavetableModule.hints.voice({ unison: 4, polyphony: 8 })).toBe('Voices × Unison is at most 16: Voices plays 4.');
    expect(wavetableModule.hints.voice({ unison: 2, polyphony: 8 })).toBe('');
  });

  it('stacks two copies at Unison 2: as loud as one, detuned around the key in Classic', () => {
    const one = play({}, 81, 16384);
    const two = play({ unisonAmount: 100 }, 81, 16384, 9600, synth({ unisonAmount: 100 }, unison2, '/uni/s0'));
    expect(Math.abs(db(rms(two), rms(one)))).toBeLessThan(3);
    // ±50 ct copies: the energy sits a quarter tone either side, far less at the key itself.
    expect(amplitudeAt(two, hz(81.5))).toBeGreaterThan(2 * amplitudeAt(two, hz(81)));
  });
});

describe('the Wavetable Synth: rooms (spec §6)', () => {
  it('plays the same samples twice from the same values and notes', () => {
    const values = { ...SOUNDS['Clav pluck'] };
    expect(same(play(values, 64), play(values, 64))).toBe(true);
  });
});

describe('the Wavetable Synth: the module', () => {
  it('is a valid notes instrument in the catalogue, every parameter bound but the allocator\'s, the program\'s and the screen\'s', () => {
    expect(validateManifest(M).errors).toEqual([]);
    expect(validateDefinition(wavetableModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.wavetable')?.manifest.plays).toBe('notes');
    const addresses = new Set(collectParamAddresses((wavetableArtifact as FaustArtifact).dspMeta.ui));
    for (const { param } of listParams(M)) {
      if (['polyphony', 'mono', 'legato', 'unison', 'fx1', 'fx2', 'view'].includes(param.key)) expect(M.dsp.controls[param.key]).toBeUndefined();
      else expect(addresses.has(`${ROOT}/${param.key}`), param.key).toBe(true);
    }
  });

  it('has the spec\'s neutral defaults: one sine, Osc 2 and the sub off at 100 % and 60 %, the filter open', () => {
    expect([DEFAULTS.osc1On, DEFAULTS.osc2On, DEFAULTS.subOn, DEFAULTS.gain2, DEFAULTS.subGain, DEFAULTS.subOctave]).toEqual(['on', 'off', 'off', 100, 60, -1]);
    expect([DEFAULTS.table1, DEFAULTS.table2, DEFAULTS.fx1, DEFAULTS.filterType, DEFAULTS.cutoff, DEFAULTS.view]).toEqual(['sineSaw', 'sineSaw', 'fm', 'lp', 20000, 'rings']);
    // Its LFOs read the place's X and Y of the bank, both on.
    expect([DEFAULTS.l1Input, DEFAULTS.l2Input, DEFAULTS.l1On, DEFAULTS.l2On]).toEqual(['1x', '1y', 'on', 'on']);
    for (const key of ['pos1', 'pos2', 'fxAmt1', 'fxAmt2', 'resonance', 'envAmount', 'm_key_cutoff', 'glide', 'semi1', 'detune2']) expect(DEFAULTS[key], key).toBe(0);
    expect([DEFAULTS.unison, DEFAULTS.polyphony]).toEqual([1, 6]);
  });

  it('plays each of the spec\'s first sounds, finite and in range', () => {
    for (const [name, values] of Object.entries(SOUNDS)) {
      const worklet = synth(values);
      [48, 55, 60, 64].forEach((key, i) => on(worklet, `n${i}`, key));
      const [left] = worklet.render(blocks(SR));
      expect(left.every(Number.isFinite), name).toBe(true);
      expect(peak(left), name).toBeGreaterThan(0.005);
      expect(peak(left), name).toBeLessThan(2);
    }
  });
});

describe('the Wavetable Synth: the screen', () => {
  const frame = { half: 0.5, w: 240, h: 240 } as never;
  it('draws Rings at rest, a sine at the key, and switches to Terrain from its corner', () => {
    const sets: [string, unknown][] = [];
    const screen = wavetableScreen(DEFAULTS, { onParamCommit: (key, value) => sets.push([key, value]) });
    expect(screen.label).toBe('Rings');
    expect(screen.stateLabel).toBe('A sine at the key');
    const scene = typeof screen.scene === 'function' ? screen.scene(frame) : screen.scene;
    expect(scene!.length).toBeGreaterThan(16);
    const taps = typeof screen.taps === 'function' ? screen.taps(frame) : screen.taps ?? [];
    taps.find((tap) => tap.label === 'Terrain')!.onTap();
    expect(sets).toEqual([['view', 'terrain']]);
  });

  it('draws Terrain with a Position rail a tap moves', () => {
    const sets: [string, unknown][] = [];
    const screen = wavetableScreen({ ...DEFAULTS, view: 'terrain', osc2On: 'on' }, { onParamCommit: (key, value) => sets.push([key, value]) });
    expect(screen.label).toBe('Terrain');
    const taps = typeof screen.taps === 'function' ? screen.taps(frame) : screen.taps ?? [];
    taps.find((tap) => tap.label === 'Position 2 to frame 8')!.onTap();
    expect(sets).toEqual([['pos2', 100]]);
    expect(screen.readouts?.map((r) => r.value)).toEqual(['Sine → Saw · 0 %', 'Sine → Saw · 0 %']);
  });

  it('moves with a playing note and holds still at rest', () => {
    const values = { ...DEFAULTS, m_lfo1_pos1: 100 };
    const at = (t: number) => wavetableScreen(values, { playing: true, context: { note: { t, off: null, key: 60 }, lfoBank: panelBank(freeLfo(2)) } }).stateLabel;
    expect(new Set([0.05, 0.2, 0.4, 0.6].map(at)).size).toBeGreaterThan(1);
  });
});

describe('the Wavetable Synth: the harness (MODULE_DESIGN_STANDARD.md §11.6)', () => {
  // Both oscillators, the sub, an effect each and a moving filter, so every parameter has something to change.
  const base = { osc2On: 'on', subOn: 'on', pos1: 30, pos2: 50, fxAmt1: 20, fxAmt2: 20, cutoff: 3000, resonance: 30, envAmount: 1, fSustain: 50 };
  const live = listParams(M).map(({ param }) => param).filter(isNumberParam).filter((p) => p.reactivity === 'live' && M.dsp.controls[p.key]);
  const steps: Record<string, number> = {};

  it.each(live.map((p) => [p.key, p] as const))('sweeps %s end to end while a note holds: finite, bounded', (key, p) => {

    const worklet = synth(base);
    on(worklet, 'a', 57);
    const writes = 200;
    for (let i = 0; i <= writes; i += 1) {
      const u = i <= writes / 2 ? (2 * i) / writes : 2 - (2 * i) / writes;
      const value = p.curve === 'exp' ? p.min * (p.max / p.min) ** u : p.min + (p.max - p.min) * u;
      set(worklet, key, p.type === 'int' ? Math.round(value) : value, worklet.currentFrame + 9600 + i * 128);
    }
    const from = worklet.currentFrame;
    const [left] = worklet.render(blocks(9600 + writes * 128 + 4800));
    expect(left.every(Number.isFinite)).toBe(true);
    expect(peak(left)).toBeLessThan(3);
    steps[key] = maxStep(left, 9600, left.length) / Math.max(1e-9, maxStep(left, 4800, 9600));
    expect(from).toBeGreaterThanOrEqual(0);
  });

  const switches = listParams(M).map(({ param }) => param).filter((p) => p.type === 'enum' && M.dsp.controls[p.key]).map((p) => p.key);
  it.each(switches.map((key) => [key] as const))('flips every option of %s while a note holds: finite, bounded', (key) => {
    const options = enumOptions(M, key);
    const worklet = synth(base);
    on(worklet, 'a', 57);
    const at = worklet.currentFrame + 9600;
    options.forEach((option, i) => set(worklet, key, option.value, at + i * 2400));
    options.forEach((_, i) => set(worklet, key, options[(i + 1) % options.length].value, at + (options.length + i) * 2400));
    const [left] = worklet.render(blocks(9600 + 2 * options.length * 2400 + 2400));
    expect(left.every(Number.isFinite)).toBe(true);
    expect(peak(left)).toBeLessThan(3);
    steps[`switch ${key}`] = maxStep(left, 9600, left.length) / Math.max(1e-9, maxStep(left, 4800, 9600));
  });

  it('rests every axis where it does nothing: each mapping\'s equilibrium is its default, its ends inside the range', () => {
    for (const p of live) {
      if (!p.mapping) continue;
      expect(p.mapping.equilibrium ?? p.default, p.key).toBe(p.default);
      for (const end of [p.mapping.min ?? p.min, p.mapping.max ?? p.max]) {
        expect(end, p.key).toBeGreaterThanOrEqual(p.min);
        expect(end, p.key).toBeLessThanOrEqual(p.max);
      }
    }
  });

  it('reports each sweep\'s steepest step against the note\'s own', () => {
    const worst = Object.entries(steps).sort((a, b) => b[1] - a[1]).slice(0, 12);
    console.info('[wavetable] harness, steepest steps ÷ the note\'s own:', JSON.stringify(Object.fromEntries(worst.map(([k, v]) => [k, +v.toFixed(2)]))));
    expect(Object.keys(steps).length).toBe(live.length + switches.length);
  });
});

describe('the Wavetable Synth: aliasing (spec §4.4)', () => {
  /** A Blackman–Harris windowed spectrum's magnitudes (radix-2 FFT). */
  function spectrum(x: Float32Array): Float64Array {
    const n = x.length;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      const t = (2 * Math.PI * i) / n;
      re[i] = x[i] * (0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t));
    }
    for (let i = 1, j = 0; i < n; i += 1) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const a = (-2 * Math.PI) / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < len / 2; k += 1) {
          const c = Math.cos(a * k);
          const s = Math.sin(a * k);
          const p = i + k + len / 2;
          const xr = re[p] * c - im[p] * s;
          const xi = re[p] * s + im[p] * c;
          re[p] = re[i + k] - xr;
          im[p] = im[i + k] - xi;
          re[i + k] += xr;
          im[i + k] += xi;
        }
      }
    }
    return Float64Array.from({ length: n / 2 }, (_, i) => Math.hypot(re[i], im[i]));
  }
  /** The loudest component off every harmonic of f, against the loudest component, dB. */
  function aliasDb(x: Float32Array, f: number): number {
    const mag = spectrum(x);
    const bin = SR / x.length;
    const top = mag.reduce((m, v) => Math.max(m, v), 0);
    let worst = 0;
    for (let i = Math.ceil(60 / bin); i < mag.length; i += 1) {
      const h = (i * bin) / f;
      if (Math.abs(h - Math.round(h)) * f >= 7 * bin) worst = Math.max(worst, mag[i]);
    }
    return 20 * Math.log10(worst / top);
  }
  const N = 16384;
  const aliasOf = (values: Record<string, number | string>, key: number) => aliasDb(play(values, key, N, 9600), hz(key));

  it('keeps the Basic and Keys tables under −60 dB without an effect, from C1 to C8', () => {
    const tables = ['sineSaw', 'sawSquare', 'pulse', 'triSaw', 'drawbars', 'epiano', 'clav', 'glass'];
    for (const table1 of tables) {
      for (const pos1 of [0, 50, 100]) {
        for (const key of [36, 72, 108]) expect(aliasOf({ table1, pos1 }, key), `${table1} ${pos1} ${key}`).toBeLessThan(-60);
      }
    }
  });

  it('reports each effect\'s worst at C5 (the spec asks for the numbers where they pass −40 dB)', () => {
    const worst: Record<string, number> = {};
    for (const fx1 of ['sync', 'warp', 'fold']) {
      for (const fxAmt1 of [50, 100]) {
        for (const table1 of ['sineSaw', 'pulse', 'drawbars', 'resonant']) {
          for (const pos1 of [0, 100]) worst[`${fx1} ${fxAmt1}`] = Math.max(worst[`${fx1} ${fxAmt1}`] ?? -200, aliasOf({ table1, pos1, fx1, fxAmt1 }, 72));
        }
      }
    }
    console.info('[wavetable] aliasing at C5, worst per effect (dB):', JSON.stringify(Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, +v.toFixed(1)]))));
    for (const value of Object.values(worst)) expect(value).toBeLessThan(0);
  });
});

describe('Wavetable: the waves as handles', () => {
  const sinks = () => {
    const writes: [string, number | string][] = [];
    const commits: Record<string, number | string>[] = [];
    return { writes, commits, onParamCommit: (k: string, v: number | string) => writes.push([k, v]), onParamsCommit: (v: Record<string, number | string>) => commits.push(v) };
  };
  const slidersOf = (values: Record<string, number | string>, o: object, f = { half: 1.4, unit: 160 }) =>
    (wavetableScreen(values, o).sliders as (fr: typeof f) => ModuleScreenSlider[])(f);

  it('moves each oscillator\'s Position up or down and its effect sideways, the Sub\'s Gain; a double tap flips each switch', () => {
    for (const view of ['rings', 'terrain']) {
      const s = sinks();
      // Worded as the knobs are: the panel hands its formats and captions in.
      const caption = (p: { key: string; caption: string }) => (p.key === 'fxAmt2' ? 'Sync 2' : p.key === 'fxAmt1' ? 'FM 1' : p.caption);
      const sliders = slidersOf({ view, fx2: 'sync' }, { ...s, caption, format: (_p: unknown, v: number) => `${v.toFixed(1)} %` });
      expect(sliders.map((x) => x.id)).toEqual(['Osc 1', 'Osc 2', 'Sub']);
      expect(sliders[0].value).toBe('Position 1 0.0 % · FM 1 0.0 %');
      expect(sliders[1].value).toMatch(/· Sync 2 /);
      sliders[0].onCommitBoth!(1, sliders[0].across!.at, { along: true, across: false });
      expect(s.commits.at(-1)).toEqual({ pos1: 100 });
      sliders[1].onDoubleTap!();
      expect(s.writes.at(-1)).toEqual(['osc2On', 'on']);
      sliders[2].onDoubleTap!();
      expect(s.writes.at(-1)).toEqual(['subOn', 'on']);
      expect(sliders[2].across).toBeUndefined();
      // An oscillator's Position and effect move together in one drag.
      expect(sliders.slice(0, 2).every((x) => x.together)).toBe(true);
    }
  });

  it('keeps the handles apart, out of both rails, off the frame-rail taps and under the view glyphs, at every size', () => {
    for (const view of ['rings', 'terrain']) {
      for (const f of [{ half: 0.5, unit: 300 }, { half: 1.3, unit: 58 }, { half: 1.4, unit: 78 }, { half: 1.4, unit: 160 }]) {
        const screen = wavetableScreen({ view }, { onParamCommit: () => {} });
        const areas = (screen.sliders as (fr: typeof f) => ModuleScreenSlider[])(f).map((x) => x.area!);
        const taps = (screen.taps as (fr: typeof f) => ModuleScreenTap[])(f);
        const glyphs = taps.filter((t) => t.label === 'Rings' || t.label === 'Terrain');
        const frames = taps.filter((t) => t.label.includes('to frame'));
        const { left, right } = f.half > 0.6 ? figureBox(f.half, f.unit) : { left: -f.half, right: f.half };
        areas.forEach((a, i) => {
          expect(a[0], `${view} ${i} rail ${f.half}/${f.unit}`).toBeGreaterThanOrEqual(left - 1e-9);
          expect(a[2], `${view} ${i} right rail ${f.half}/${f.unit}`).toBeLessThanOrEqual(right + 1e-9);
          for (const t of frames) expect(t.c[0] >= a[0] && t.c[0] <= a[2] && t.c[1] >= a[1] && t.c[1] <= a[3], `${view} ${i} covers ${t.label} ${f.half}/${f.unit}`).toBe(false);
          // Every target has room: at least as wide and tall as a 4 px dot.
          expect(Math.min(a[2] - a[0], a[3] - a[1]) * f.unit, `${view} ${i} size ${f.half}/${f.unit}`).toBeGreaterThanOrEqual(8);
          for (const g of glyphs) expect(a[3], `${view} ${i} glyphs ${f.half}/${f.unit}`).toBeLessThanOrEqual(g.c[1] - (g.r ?? 10) / f.unit + 1e-9);
          areas.forEach((b, j) => {
            if (j <= i) return;
            expect(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], `${view} ${i} ${j} ${f.half}/${f.unit}`).toBe(true);
          });
        });
      }
    }
  });
});
