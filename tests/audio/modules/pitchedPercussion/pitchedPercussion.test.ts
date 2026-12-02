// @vitest-environment node
/**
 * Pitched Percussion, rendered through its committed artifact (and, where a test needs another shape,
 * compiled here from the same source): the modes' tuning and the pole polynomial (ps_modal.lib), the
 * calibrations (the mallet across hardness, the bodies, the FM), the strike latched per voice, Release
 * as a damper, the voice count, the chord headroom, the same samples on every peer, no call out of wasm;
 * then the manifest, the panel, a rack round-trip and the Struck screen.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import type { ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import { loadLibFaust } from '../../libFaust';
import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import ppArtifact from '../../../../src/audio/modules/engines/faust/generated/pitchedPercussion.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE, type NoteOp } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import pitchedPercussionModule, { PITCHED_PERCUSSION_MANIFEST } from '../../../../src/audio/modules/instruments/pitchedPercussion/latest';
import { BODIES } from '../../../../src/audio/modules/instruments/pitchedPercussion/v2/manifest';
import { loadFigures, kalimbaTine, struckScreen, tubeOf } from '../../../../src/audio/modules/instruments/pitchedPercussion/v2/screen';
import { BODY_FIGURES } from '../../../../src/audio/modules/instruments/pitchedPercussion/v2/bodiesFigure';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import { isNumberParam, enumOptions, listParams, validateDefinition, validateManifest, type ModuleGroup, type ParamValues, type PanelContext } from '../../../../src/audio/modules/schema';
import { normalizeRack, validateRack, type AxisMapping, type RackRecord } from '../../../../src/rack/index';
import { makeRack, resolveKind as fixtureKind, resolveNotes as fixtureNotes } from '../../../rack/fixtures';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';

const SR = 48000;
const M = PITCHED_PERCUSSION_MANIFEST;
const blocks = (frames: number) => Math.ceil(frames / 128) * 128;
const hz = (key: number) => 440 * 2 ** ((key - 69) / 12);

let fw: typeof FaustWasm;
let lib: Awaited<ReturnType<typeof loadLibFaust>>;
let compiler: InstanceType<typeof FaustWasm.FaustCompiler>;

/** An artifact compiled here from `source` (the libraries and the module's .dsp are mounted). */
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

/** A probe: `process` over n samples, read back (a library's insides, without the voice around them). */
async function probe(process: string, n: number): Promise<Float32Array> {
  const artifact = await compile('probe', `import("stdfaust.lib");\nmd = library("ps_modal.lib");\nprocess = ${process};\n`);
  return createOfflineWorklet(artifact, { sampleRate: SR }).render(blocks(n))[0].subarray(0, n);
}

beforeAll(async () => {
  fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  lib = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => lib.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => lib.fs().writeFile(`/usr/share/faust/${file}`, source));
  compiler = new fw.FaustCompiler(lib);
}, 120000);

/** An enum is written as its option index, as the edit runtime does. */
const encode = (key: string, value: number | string): number => {
  const options = enumOptions(M, key);
  return options.length ? options.findIndex((option) => option.value === value) : Number(value);
};
const note = (worklet: OfflineWorklet, op: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...op });
const set = (worklet: OfflineWorklet, key: string, value: number | string, frame = 0) =>
  worklet.post({ type: 'param', data: { path: `/pitchedPercussion/${key}`, value: encode(key, value) }, frame });

/** The allocator's values: never DSP controls (an unknown path would write over the unit's memory). */
const ALLOCATOR = ['mono', 'legato', 'polyphony'];
/** The instrument (or another artifact of it) with these values set. */
function pp(values: Record<string, number | string> = {}, artifact: FaustArtifact = ppArtifact as FaustArtifact): OfflineWorklet {
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  Object.entries(values).filter(([key]) => !ALLOCATOR.includes(key)).forEach(([key, value]) => set(worklet, key, value));
  note(worklet, { op: 'mode', mono: values.mono === 'on', legato: values.legato === 'on' });
  return worklet;
}
const on = (worklet: OfflineWorklet, id: string, pitch: number, frame = 0, velocity = 1) => note(worklet, {
  op: 'on', id, pitch, velocity, time: frame / SR, source: 'keys', dimension: 'II',
});
const off = (worklet: OfflineWorklet, id: string, frame: number) => note(worklet, { op: 'off', id, time: frame / SR });

const peak = (x: Float32Array, from = 0, to = x.length) => x.subarray(from, to).reduce((max, v) => Math.max(max, Math.abs(v)), 0);
const rms = (x: Float32Array, from = 0, to = x.length) => Math.sqrt(x.subarray(from, to).reduce((sum, v) => sum + v * v, 0) / (to - from));
const dB = (v: number) => 20 * Math.log10(v);
/** The loudest 50 ms of a note (RMS), dB: how loud its strike reads. */
function loudness(x: Float32Array): number {
  const n = SR / 20;
  let best = 0;
  for (let s = 0; s + n <= x.length; s += n / 2) best = Math.max(best, rms(x, s, s + n));
  return dB(best);
}
/** The level of one frequency over a stretch (Goertzel), as an amplitude. */
function level(x: Float32Array, f: number, from: number, to: number): number {
  const w = (2 * Math.PI * f) / SR;
  let s1 = 0;
  let s2 = 0;
  for (let i = from; i < to; i += 1) {
    const s = x[i] + 2 * Math.cos(w) * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  return (2 * Math.sqrt(s1 * s1 + s2 * s2 - 2 * Math.cos(w) * s1 * s2)) / (to - from);
}
/** The frequency of a signal from its rising zero crossings, placed between samples. */
function pitchOf(x: Float32Array, from: number, to: number): number {
  const at: number[] = [];
  for (let i = from + 1; i < to; i += 1) if (x[i - 1] < 0 && x[i] >= 0) at.push(i - 1 + -x[i - 1] / (x[i] - x[i - 1]));
  return ((at.length - 1) * SR) / (at[at.length - 1] - at[0]);
}
const cents = (f: number, ref: number) => 1200 * Math.log2(f / ref);

describe('the modes (ps_modal.lib)', () => {
  it('tunes every mode within a cent from 20 Hz to 0.45 · SR: e = 2·sin(x) from its polynomial', async () => {
    const TOP = 0.45 * Math.PI;
    const n = 4096;
    const e = await probe(`float(ba.time) * (md.TOP / ${n - 1})  : md.eOf`, n);
    let worst = 0;
    for (let i = 1; i < n; i += 1) {
      const x = (i * TOP) / (n - 1);
      // The angle the coupled form rings at is 2·asin(e / 2); it should be 2x.
      worst = Math.max(worst, Math.abs(cents(2 * Math.asin(e[i] / 2), 2 * x)));
    }
    expect(worst).toBeLessThan(1);
  }, 60000);

  it('rings in tune on the bottom keys too, where a direct-form resonator in float32 drifts by many cents', async () => {
    // Marimba, Damping 100 %: the fundamental rings on alone. Its pitch from zero crossings.
    for (const key of [21, 24, 36, 60, 84]) {
      const w = pp({ damping: 100 });
      on(w, 'a', key);
      const [l] = w.render(blocks(SR * 2));
      expect(Math.abs(cents(pitchOf(l, SR / 2, SR * 2), hz(key))), `key ${key}`).toBeLessThan(1);
    }
  }, 60000);

  it('takes the pole radius exp(y) from 1 + y + y²/2 within 1e-6 for any decay longer than 10 ms', async () => {
    const n = 2048;
    const yMin = -Math.log(1000) / (0.01 * 44100);   // a 10 ms decay at 44.1 kHz
    const r = await probe(`float(ba.time) * (${yMin} / ${n - 1}) : md.rOf`, n);
    for (let i = 0; i < n; i += 1) expect(Math.abs(r[i] - Math.exp((i * yMin) / (n - 1)))).toBeLessThan(1e-6);
  }, 60000);
});

describe('Pitched Percussion: the voice', () => {
  it('keeps the fundamental within ±3 dB from the softest mallet to the hardest (the mallet\'s calibration)', () => {
    const levels = [0, 25, 50, 75, 100].map((hardness) => {
      const w = pp({ hardness });
      on(w, 'a', 60);
      return dB(level(w.render(blocks(SR / 2))[0], hz(60), 0, SR / 2));
    });
    expect(Math.max(...levels) - Math.min(...levels)).toBeLessThan(6);
    levels.forEach((l) => expect(Math.abs(l - levels[2])).toBeLessThan(3));
  });

  it('plays the six bodies equally loud at the defaults (±2 dB), and the FM as loud as the body', () => {
    const loud = (values: Record<string, number | string>) => {
      const w = pp(values);
      on(w, 'a', 60);
      return loudness(w.render(blocks(SR * 2))[0]);
    };
    const marimba = loud({});
    for (const body of BODIES) expect(Math.abs(loud({ body: body.value }) - marimba), body.value).toBeLessThan(2);
    expect(Math.abs(loud({ mix: 100 }) - marimba)).toBeLessThan(2);
  });

  it('latches Body and Position at the strike: moving them while a note rings changes nothing until the next strike', () => {
    const run = (move: boolean) => {
      const w = pp({ body: 'vibraphone', mix: 40 });
      on(w, 'a', 62);
      if (move) {
        set(w, 'body', 'bowl', SR / 5);
        set(w, 'position', 100, SR / 5);
      }
      return w.render(blocks(SR))[0];
    };
    expect(run(true)).toEqual(run(false));
  });

  it('moves Ring, Stretch and Damping on a note already ringing', () => {
    const run = (values: Record<string, number>) => {
      const w = pp({ body: 'vibraphone' });
      on(w, 'a', 62);
      Object.entries(values).forEach(([key, value]) => set(w, key, value, SR / 4));
      return w.render(blocks(SR))[0];
    };
    const still = run({});
    for (const values of [{ ring: 20 }, { stretch: 40 }, { damping: 100 }] as Record<string, number>[]) {
      const moved = run(values);
      expect(moved.subarray(0, SR / 4 - 256)).toEqual(still.subarray(0, SR / 4 - 256));
      const diff = moved.subarray(SR / 2, SR).map((v, i) => v - still[SR / 2 + i]);
      expect(dB(rms(diff) / rms(still, SR / 2, SR)), JSON.stringify(values)).toBeGreaterThan(-40);
    }
  });

  it('damps on Release: a short Release silences a long body after the key lifts; held, it rings on', () => {
    const run = (release: number, lift: boolean) => {
      const w = pp({ body: 'bowl', release });
      on(w, 'a', 60);
      if (lift) off(w, 'a', SR / 4);
      return w.render(blocks(SR * 2))[0];
    };
    const strike = peak(run(4000, false));
    expect(dB(peak(run(150, true), SR, SR * 2) / strike)).toBeLessThan(-80);
    expect(dB(peak(run(4000, false), SR, SR * 2) / strike)).toBeGreaterThan(-20);
    // The default Release lets a short note ring on.
    expect(dB(peak(run(4000, true), SR, SR * 2) / strike)).toBeGreaterThan(-25);
  });

  it('strikes a stolen or freed note voice from rest: the last note\'s tail never comes back at the new pitch', async () => {
    const one = await compile('pitchedPercussion', DSP_SOURCES['pitchedPercussion.dsp'].replace(/^N = 8;/m, 'N = 1;'));
    const NEXT = SR;
    const reused = pp({ body: 'bowl', release: 100 }, one);
    on(reused, 'a', 60);
    off(reused, 'a', SR / 4);
    on(reused, 'b', 72, NEXT);
    const fresh = pp({ body: 'bowl', release: 100 }, one);
    on(fresh, 'b', 72, NEXT);
    const [a] = reused.render(blocks(NEXT + SR / 2));
    const [b] = fresh.render(blocks(NEXT + SR / 2));
    // After the first few ms (a fresh voice's velocity glides up from 0 over its 1 ms; a reused one's from where it was).
    const from = NEXT + SR / 50;
    const diff = a.subarray(from).map((v, i) => v - b[from + i]);
    expect(dB(rms(diff) / rms(b, from))).toBeLessThan(-60);
  }, 60000);

  it('strikes a repeated key again over its own ringing, without a click', () => {
    const AGAIN = SR / 2;
    const w = pp({ body: 'bowl' });
    on(w, 'a', 60);
    on(w, 'b', 60, AGAIN);
    const [l] = w.render(blocks(SR));
    // The tail is never cut to nothing at the strike: no sample step there larger than the ringing's own.
    const step = (from: number, to: number) => {
      let m = 0;
      for (let i = from; i < to; i += 1) m = Math.max(m, Math.abs(l[i] - l[i - 1]));
      return m;
    };
    expect(step(AGAIN - 8, AGAIN + 8)).toBeLessThan(2 * step(AGAIN - 400, AGAIN - 8));
    // And the strike adds to it.
    expect(rms(l, AGAIN, AGAIN + 2400)).toBeGreaterThan(rms(l, AGAIN - 2400, AGAIN));
  });

  it('re-tunes the ringing body on a legato note, with no new strike', () => {
    const run = (legato: string) => {
      const w = pp({ body: 'bowl', mono: 'on', legato });
      on(w, 'a', 60);
      on(w, 'b', 67, SR / 2);
      return w.render(blocks(SR))[0];
    };
    const struck = run('off');
    const joined = run('on');
    // A new strike adds to the ringing body; a joined note only re-tunes it.
    const gain = (x: Float32Array) => rms(x, SR / 2, SR / 2 + 4800) / rms(x, SR / 2 - 4800, SR / 2);
    expect(gain(joined)).toBeLessThan(1.1);
    expect(gain(struck)).toBeGreaterThan(1.3);
    // The body now rings at the new key, the old one gone.
    expect(level(joined, hz(67), (3 * SR) / 4, SR)).toBeGreaterThan(30 * level(joined, hz(60), (3 * SR) / 4, SR));
  });

  it('plays a lone note at one level whatever the polyphony', async () => {
    const lone = (artifact?: FaustArtifact) => {
      const w = pp({}, artifact);
      on(w, 'a', 60);
      return peak(w.render(blocks(SR / 2))[0]);
    };
    const eight = lone();
    for (const n of [1, 16]) {
      const artifact = await compile('pitchedPercussion', DSP_SOURCES['pitchedPercussion.dsp'].replace(/^N = 8;/m, `N = ${n};`));
      expect(lone(artifact)).toBeCloseTo(eight, 6);
    }
  }, 120000);

  it('keeps an 8-note chord under 0.8 at the defaults on every body; the hardest edge strike stays under 1.8', () => {
    const chord = (values: Record<string, number | string>, velocity: number) => {
      const w = pp(values);
      [48, 52, 55, 59, 60, 64, 67, 71].forEach((key, i) => on(w, `n${i}`, key, 0, velocity));
      return peak(w.render(blocks(SR))[0]);
    };
    for (const body of BODIES) {
      expect(chord({ body: body.value }, 100 / 127), body.value).toBeLessThan(0.8);
      expect(chord({ body: body.value, hardness: 100, position: 100, m_velocity_hardness: 100 }, 1), body.value).toBeLessThan(1.8);
    }
  });

  it('plays the same samples on every peer: no noise, the FM restarting at the strike', () => {
    const peer = () => {
      const w = pp({ body: 'tubular', mix: 50, fmIndex: 10 });
      on(w, 'a', 60);
      on(w, 'b', 67, 3000, 0.6);
      off(w, 'a', SR / 3);
      on(w, 'c', 60, SR / 2);
      return w.render(blocks(SR))[0];
    };
    expect(peer()).toEqual(peer());
  });

  it('stays finite with every control at its ends, on every body', () => {
    for (const body of BODIES) {
      for (const values of [{ ring: 400, damping: 0, stretch: 50, hardness: 100 }, { ring: 10, damping: 100, stretch: -50, hardness: 0, mix: 100, fmIndex: 10, fmRatio: 12, fmSweep: 5 }] as Record<string, number>[]) {
        const w = pp({ body: body.value, ...values });
        [0, 21, 60, 108, 127].forEach((key, i) => on(w, `k${i}`, key, i * 500));
        const [l] = w.render(blocks(SR));
        expect(l.every(Number.isFinite), body.value).toBe(true);
        expect(peak(l)).toBeLessThan(4);
      }
    }
  });

  it('makes no call out of wasm per sample (no cos, exp, pow, sin, fmod)', () => {
    expect(compiler.generateAuxFiles('x', DSP_SOURCES['pitchedPercussion.dsp'], '-lang wast -ftz 2 -o /tmp/pp.wast')).toBe(true);
    const wast = lib.fs().readFile('/tmp/pp.wast', { encoding: 'utf8' }) as string;
    const compute = wast.slice(wast.indexOf('(func $compute ('));
    const loop = compute.slice(compute.indexOf('(loop'));
    expect(loop.length).toBeGreaterThan(0);
    expect(loop.match(/\(call \$\w+/g) ?? []).toEqual([]);
  }, 60000);
});

describe('Pitched Percussion: the module', () => {
  it('is a valid notes instrument in the catalogue, with every parameter bound but the allocator\'s', () => {
    expect(validateManifest(M).errors).toEqual([]);
    expect(validateDefinition(pitchedPercussionModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.pitchedPercussion')?.manifest.plays).toBe('notes');
    const addresses = new Set(collectParamAddresses((ppArtifact as FaustArtifact).dspMeta.ui));
    for (const { param } of listParams(M)) {
      if (['polyphony', 'mono', 'legato'].includes(param.key)) expect(M.dsp.controls[param.key]).toBeUndefined();
      else expect(addresses.has(`/pitchedPercussion/${param.key}`), param.key).toBe(true);
      expect(param.description, param.key).toBeTruthy();
    }
  });

  it('loads as the plainest struck voice: a marimba, centre, medium mallet, FM off', () => {
    const d = Object.fromEntries(listParams(M).map(({ param }) => [param.key, param.default]));
    expect(d).toMatchObject({ body: 'marimba', ring: 100, position: 0, stretch: 0, damping: 50, hardness: 50, m_velocity_hardness: 0, m_wheel_vibrato: 50, mix: 0, release: 4000, sustain: 100, attack: 1, polyphony: 6 });
    // Every mapping starts from its default.
    for (const { param } of listParams(M)) if (isNumberParam(param) && param.mapping) expect(param.mapping.equilibrium, param.key).toBe(param.default);
  });

  it('draws the panel as designed: the body menu in the title row, Ratio\'s rim marks, Amp, the Matrix and Voice folded', () => {
    const props = modulePanelProps(pitchedPercussionModule, {}, { playing: true });
    const group = (id: string) => props.groups.find((g) => g.id === id)!;
    expect(props.groups.map((g) => g.id)).toEqual(['body', 'mallet', 'fm', 'amp', 'matrix', 'voice']);
    expect(props.screenSide).toBe('left');
    expect(group('body').controls.map((c) => c.id)).toEqual(['ring', 'position', 'stretch', 'damping']);
    expect(group('mallet').controls.map((c) => c.label)).toEqual(['Hardness']);
    // No modulator of its own: the Matrix is the MIDI tab alone, open short.
    expect(group('matrix').pages!.map((p) => p.title)).toEqual(['MIDI']);
    expect(group('matrix').pages![0].table!.rows.map((row) => row.label)).toEqual(['Pitch', 'Hard', 'Vibrato']);
    const used = modulePanelProps(pitchedPercussionModule, { m_velocity_position: 30, m_random_mix: 10 }).groups.find((g) => g.id === 'matrix')!;
    expect(used.pages![0].table!.rows.map((row) => row.label)).toEqual(['Pitch', 'Hard', 'Pos', 'Mix', 'Vibrato']);
    expect(group('amp').envelope?.stages.map((c) => c.id)).toEqual(['attack', 'decay', 'sustain', 'release']);
    expect(group('voice').controls.find((c) => c.id === 'polyphony')?.structural).toBe(true);
    const body = M.groups.find((g) => g.id === 'body')! as ModuleGroup;
    const menu = body.enums![0];
    expect(body.inline).toBe(true);
    expect(menu.menu).toBe(true);
    expect(menu.options.map((o) => o.text)).toEqual(['Marimba', 'Vibraphone', 'Glockenspiel', 'Kalimba', 'Tubular bells', 'Bowl']);
    expect(menu.options.every((o) => !o.icon)).toBe(true);
    const ratio = listParams(M).find(({ param }) => param.key === 'fmRatio')!.param;
    expect(isNumberParam(ratio) && ratio.knob?.marks).toEqual([1.4, 2, 3.5, 7.11]);
    expect(M.groups.filter((g) => g.fold).map((g) => g.id)).toEqual(['amp', 'matrix', 'voice']);
    expect(pitchedPercussionModule.formats.fmRatio(3.5)).toBe('3.50 : 1');
    expect(pitchedPercussionModule.formats.release(4000)).toBe('4.00 s');
    expect(pitchedPercussionModule.formats.fmSweep(400)).toBe('400 ms');
  });

  it('saves and loads in a rack with axes on Ring, Stretch and Mix', () => {
    const raw = makeRack();
    const map = (parameter: string): AxisMapping => {
      const param = listParams(M).find(({ param: p }) => p.key === parameter)!.param;
      const m = isNumberParam(param) ? param.mapping! : null;
      return { module: 'pp', parameter, min: m!.min!, equilibrium: m!.equilibrium!, max: m!.max!, curveLow: m!.curveLow ?? 'lin', curveHigh: m!.curveHigh ?? 'lin' };
    };
    const dim = raw.bodies.world.dimensions[1];
    dim.sound.rack = [{ slotId: 'pp', moduleId: 'ps.pitchedPercussion', moduleVersion: '1.0.0', params: { body: 'tubular', ring: 150 } }];
    dim.axes = { x: { mappings: [map('ring')] }, y: { mappings: [map('stretch')] }, z: { mappings: [map('mix')] } };
    const rack = normalizeRack(raw)!;
    const loaded = normalizeRack(JSON.parse(JSON.stringify(rack)))!;
    expect(loaded).toEqual(rack);
    const axes = loaded.bodies.world.dimensions[1].axes;
    expect([axes.x, axes.y, axes.z].map((a) => a.mappings[0].parameter)).toEqual(['ring', 'stretch', 'mix']);
    const resolveKind = (id: string, version: string | null) => (id === 'ps.pitchedPercussion' ? MODULE_CATALOG.resolveKind(id, version) : fixtureKind(id, version));
    const resolveNotes = (id: string, version: string | null, params: ParamValues) => (id === 'ps.pitchedPercussion' ? MODULE_CATALOG.resolveNotes(id, version, params) : fixtureNotes(id, version, params));
    // (Dimension I is the fixture's own: its errors are not this module's.)
    expect(validateRack(loaded as RackRecord, { resolveKind, resolveNotes }).errors.filter((e) => e.path.includes('dimensions[1]'))).toEqual([]);
  });
});

describe('the Struck screen', () => {
  // The hardware figures load on their own; every body draws with them.
  beforeAll(() => loadFigures());
  const defaults = Object.fromEntries(listParams(M).map(({ param }) => [param.key, param.default])) as ParamValues;
  const sceneOf = (values: ParamValues, context: PanelContext | null, half = 0.62) => {
    const screen = struckScreen({ ...defaults, ...values }, { playing: !!context, context: context ?? undefined });
    const scene = (typeof screen.scene === 'function' ? screen.scene({ half, unit: 300 }) : screen.scene ?? []) as ModuleScreenSceneItem[];
    return { screen, scene };
  };
  const struck = (t: number, key = 60, vel = 0.8, off: number | null = null) => ({ t, off, key, vel });

  it('stays within the budget at its busiest, on every body, at every panel size: ≤ 12 paths, ≤ 240 items (the hardware figures)', () => {
    const voices = Array.from({ length: 16 }, (_, i) => struck(0.01 + i * 0.05, 48 + i * 2, 1));
    let most = 0;
    for (const body of BODIES) {
      for (const half of [0.6, 0.62, 1.05, 1.6]) {
        for (const context of [{ voices }, null]) {
          const sc = struckScreen({ ...defaults, body: body.value, mix: 100, polyphony: 16, m_velocity_hardness: 100, hardness: 80 }, { playing: !!context, context: context ?? undefined });
          const scene = (typeof sc.scene === 'function' ? sc.scene({ half, unit: 300 }) : sc.scene ?? []) as ModuleScreenSceneItem[];
          const paths = new Set(scene.map((x) => JSON.stringify([x.ink, x.fill, x.w, x.op, x.fillOp, x.dash]))).size;
          expect(paths, `${body.value} ${half}`).toBeLessThanOrEqual(12);
          expect(scene.length, `${body.value} ${half}`).toBeLessThanOrEqual(240);
          most = Math.max(most, scene.length);
        }
      }
    }
    // The hardware figures really drew (the 2D bodies stayed under 120).
    expect(most).toBeGreaterThan(120);
  });

  it('is still at rest and moves only while a note sounds', () => {
    const rest = () => JSON.stringify(sceneOf({ body: 'vibraphone' }, null).scene);
    expect(rest()).toEqual(rest());
    expect(sceneOf({}, null).screen.state).toBe('neutral');
    const playing = sceneOf({ body: 'vibraphone' }, { voices: [struck(0.2)] });
    expect(playing.screen.state).toBe('engaged');
    // The struck bar lights while it rings: its solid filled in the accent (a figure part: a closed outline).
    const lit = (scene: ModuleScreenSceneItem[]) => scene.filter((x) => x.close && x.pts && x.fill === 'accent').length;
    expect(lit(playing.scene)).toBeGreaterThan(0);
    expect(lit(sceneOf({ body: 'vibraphone' }, null).scene)).toBe(0);
  });

  it('moves for live notes with the transport stopped, and stays still bypassed', () => {
    const live = struckScreen(defaults, { playing: false, context: { voices: [struck(0.1)] } });
    expect(live.state).toBe('engaged');
    expect(struckScreen(defaults, { playing: false, bypassed: true, context: { voices: [struck(0.1)] } }).state).toBe('bypassed');
  });

  it('draws one dot per voice, lit for each note still sounding', () => {
    const { scene } = sceneOf({ polyphony: 12 }, { voices: [struck(0.5, 60), struck(0.3, 64), struck(0.1, 67)] });
    // The column up the left edge, from 0.3 up.
    const dots = scene.filter((x) => x.c && Math.abs(x.c[0] - (-0.62 + 0.035)) < 1e-9 && x.c[1] >= 0.3);
    expect(dots).toHaveLength(12);
    expect(dots.filter((x) => x.fill === 'accent')).toHaveLength(3);
  });

  it('lights every ringing tube on the tubular bells, the newest bright, older ones faint', () => {
    const { scene } = sceneOf({ body: 'tubular' }, { voices: [struck(0.6, 60), struck(0.3, 64), struck(0.05, 67)] });
    // The newest tube (G4) outlined in the accent, the two older ones (C4, E4) half lit, and no other part.
    const tube = (note: number) => BODY_FIGURES.tubular.parts.find((pt) => pt.note === note)!;
    const outlines = scene.filter((x) => !x.close && (x.pts?.length ?? 0) > 2);
    expect(outlines.filter((x) => x.ink === 'accent' && x.op === undefined)).toHaveLength(tube(67).outline.length);
    expect(outlines.filter((x) => x.ink === 'accent' && x.op === 0.5)).toHaveLength(tube(60).outline.length + tube(64).outline.length);
  });

  it('folds keys outside the tubular bells\' C4 … F5 in by octaves', () => {
    expect([60, 77, 78, 59, 48, 84, 36].map(tubeOf)).toEqual([0, 17, 6, 11, 0, 12, 0]);
  });

  it('goes dark when the amp envelope has silenced a held note (Sustain 0)', () => {
    const held = { voices: [struck(0.8, 60)] };
    expect(sceneOf({ body: 'vibraphone' }, held).screen.state).toBe('engaged');
    expect(sceneOf({ body: 'vibraphone', sustain: 0, decay: 300 }, held).screen.state).toBe('neutral');
  });

  it('plucks every key on its own tine of the chromatic kalimba (C4 … E6), folding the rest by octaves', () => {
    for (let k = 60; k <= 88; k++) expect(kalimbaTine(k)).toBe(k);
    expect(kalimbaTine(48)).toBe(60);   // C3 → C4
    expect(kalimbaTine(89)).toBe(77);   // F6 → F5
    expect(kalimbaTine(100.4)).toBe(88);   // E7 → E6
  });

  it('names the strike: where and how, the kalimba\'s thumb, or the FM once it is up', () => {
    expect(sceneOf({}, null).screen.stateLabel).toBe('Centre · medium mallet');
    expect(sceneOf({ position: 80, hardness: 90 }, null).screen.stateLabel).toBe('Edge · hard mallet');
    expect(sceneOf({ body: 'kalimba' }, null).screen.stateLabel).toBe('Centre · thumb pad');
    expect(sceneOf({ mix: 40 }, null).screen.stateLabel).toBe('FM 40 % · ratio 3.50');
    expect(sceneOf({}, null).screen.readouts?.map((r) => `${r.label} ${r.value}`)).toEqual(['Ring 1.2 s', 'Modes 3']);
    expect(sceneOf({ body: 'bowl', ring: 50 }, null).screen.readouts?.[0].value).toBe('6.0 s');
    expect(sceneOf({}, null).screen.label).toBe('Marimba');
  });
});

describe('Pitched Percussion: the matrix', () => {
  const engine = (worklet: OfflineWorklet, values: Record<string, number>) => Object.entries(values)
    .forEach(([name, value]) => worklet.post({ type: 'param', data: { path: `/pitchedPercussion/${name}`, value }, frame: 0 }));
  /** One struck A3 with these values and these controls of the engine, landed before the strike. */
  const struck = (values: Record<string, number | string>, controls: Record<string, number> = {}, velocity = 1, key = 57) => {
    const w = pp(values);
    engine(w, controls);
    w.render(blocks(SR / 2));
    const from = w.currentFrame;
    on(w, 'a', key, from, velocity);
    return w.render(blocks(SR / 2))[0];
  };
  const tune = (x: Float32Array, key = 57) => cents(pitchOf(x, 2400, 19200), 440 * 2 ** ((key - 69) / 12));
  // A pure tone to read the pitch from: the FM pair alone with no index.
  const TONE = { mix: 100, fmIndex: 0, m_wheel_vibrato: 0 };

  it('bends two semitones before anyone sets it: the bend\'s cell on Pitch rests there', () => {
    expect(tune(struck(TONE, { bend: 2 }))).toBeCloseTo(200, 0);
    expect(tune(struck(TONE, { bend: -2 }))).toBeCloseTo(-200, 0);
    expect(M.groups.find((g) => g.id === 'matrix')?.params.find((p) => p.key === 'm_bend_pitch')?.default).toBeCloseTo(100 / 6, 4);
  });

  it('reads a Pitch cell as a share of twelve semitones', () => {
    expect(tune(struck({ ...TONE, m_bend_pitch: 100 }, { bend: 2 }))).toBeCloseTo(1200, 0);
    expect(tune(struck({ ...TONE, m_bend_pitch: 0 }, { bend: 2 }))).toBeCloseTo(0, 0);
    expect(tune(struck({ ...TONE, m_pressure_pitch: 50 }, { pressure: 1 }))).toBeCloseTo(600, 0);
  });

  it('keeps the wheel\'s vibrato as it was: half a semitone either way at full, none at rest', () => {
    const wobble = (wheel: number) => {
      const x = struck({ mix: 100, fmIndex: 0, release: 4000 }, { mod: wheel });
      const periods: number[] = [];
      let last = -1;
      for (let i = 2400; i < x.length; i += 1) {
        if (x[i - 1] < 0 && x[i] >= 0) { const at = i - 1 + -x[i - 1] / (x[i] - x[i - 1]); if (last >= 0) periods.push(at - last); last = at; }
      }
      return 1200 * Math.log2(Math.max(...periods) / Math.min(...periods));
    };
    expect(wobble(1)).toBeGreaterThan(80);
    expect(wobble(1)).toBeLessThan(110);
    expect(wobble(0)).toBeLessThan(2);
  });

  it('Vel → Hardness is Touch: with the knob moved by the migration, a v1 rack strikes as it did', () => {
    // Touch 60 % round the middle velocity on a hardness of 50: 20 % at velocity 0, 80 % at full.
    const { params, renames } = pitchedPercussionModule.migrate({ hardness: 50, velHardness: 60, ring: 120 });
    expect(params).toEqual({ hardness: 20, m_velocity_hardness: 60, ring: 120 });
    expect(renames).toEqual({ velHardness: 'm_velocity_hardness' });
    expect(pitchedPercussionModule.migrate({ ring: 120 }).params).toEqual({ ring: 120 });
    const same = (a: Float32Array, b: Float32Array) => rms(a.map((v, i) => v - b[i])) / rms(a);
    expect(same(struck(params as Record<string, number>, {}, 1), struck({ hardness: 80, ring: 120 }, {}, 1))).toBeLessThan(1e-3);
    expect(same(struck(params as Record<string, number>, {}, 64 / 127), struck({ hardness: 50.2, ring: 120 }, {}, 64 / 127))).toBeLessThan(0.05);
  });

  it('adds to each target as its knob would: Position, Damping, the FM index, Mix, Level', () => {
    const same = (a: Float32Array, b: Float32Array) => rms(a.map((v, i) => v - b[i])) / rms(b);
    const still = { m_wheel_vibrato: 0 };
    const wheel = { mod: 1 };
    expect(same(struck({ ...still, m_wheel_position: 70 }, wheel), struck({ ...still, position: 70 }, wheel))).toBeLessThan(1e-3);
    expect(same(struck({ ...still, damping: 20, m_wheel_damping: 60 }, wheel), struck({ ...still, damping: 80 }, wheel))).toBeLessThan(1e-3);
    expect(same(struck({ ...still, mix: 100, fmIndex: 2, m_wheel_index: 40 }, wheel), struck({ ...still, mix: 100, fmIndex: 6 }, wheel))).toBeLessThan(1e-3);
    // Mix turns by the same angle as the knob (its cosine and sine from a short series).
    expect(same(struck({ ...still, mix: 20, m_wheel_mix: 50 }, wheel), struck({ ...still, mix: 70 }, wheel))).toBeLessThan(5e-3);
    expect(same(struck({ ...still, mix: 80, m_wheel_mix: 100 }, wheel), struck({ ...still, mix: 100 }, wheel))).toBeLessThan(5e-3);
    expect(same(struck({ ...still, mix: 30, m_wheel_mix: -100 }, wheel), struck({ ...still, mix: 0 }, wheel))).toBeLessThan(5e-3);
    expect(peak(struck({ ...still, m_wheel_level: -100 }, wheel))).toBeLessThan(1e-4);
    expect(peak(struck({ ...still, m_wheel_level: 100 }, wheel))).toBeCloseTo(2 * peak(struck(still, wheel)), 2);
  });

  it('draws Random once a strike from the room\'s seed: the same samples on every render', () => {
    const a = struck({ m_random_position: 60, m_random_pitch: 5 });
    const b = struck({ m_random_position: 60, m_random_pitch: 5 });
    expect(rms(a.map((v, i) => v - b[i]))).toBe(0);
    const plain = struck({});
    expect(rms(a.map((v, i) => v - plain[i]))).toBeGreaterThan(1e-4);
  });
});
