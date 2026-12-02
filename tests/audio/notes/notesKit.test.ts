// @vitest-environment node
/**
 * What every notes instrument plays with (MODULE_DESIGN_STANDARD.md, "Notes"), heard through the test
 * instrument: mono with legato and glide, Velocity, the mod wheel through its tag; and the LFO of
 * `ps_synth.lib` against the transport.
 *
 * Pitch is read off the saw: it crosses zero rising once a period, so the time between two rising
 * crossings (interpolated) is one period.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../libFaust';
import { DSP_SOURCES, DSP_LIBRARIES } from '../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import noteTest from '../../../src/audio/modules/engines/faust/generated/noteTest.js';
import { collectParamAddresses, type FaustArtifact, type FaustUiItem } from '../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE, type NoteOp } from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../src/audio/modules/engines/faust/musicalTime';
import { createOfflineWorklet, type OfflineWorklet } from './offlineWorklet';
import { edgeAt, shapeAt } from '../../../src/sync/lfoClock';

const SR = 48000;

let lfoProbe: FaustArtifact;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(new fw.FaustCompiler(libFaust), 'lfo', `import("stdfaust.lib"); syn = library("ps_synth.lib");
sync = nentry("sync", 0, 0, 1, 1);
shape = nentry("shape", 0, 0, 5, 1);
start = nentry("start", 0, 0, 1, 0.01);
process = syn.lfo(sync, 2, 1, 1, shape / 5, start, 0);`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  lfoProbe = {
    processorName: factory.shaKey, dspName: 'lfo', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}, 120000);

const blocks = (frames: number) => Math.ceil(frames / 128) * 128;
const param = (worklet: OfflineWorklet, path: string, value: number) => worklet.post({ type: 'param', data: { path, value }, frame: 0 });
const note = (worklet: OfflineWorklet, op: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...op });
const on = (worklet: OfflineWorklet, id: string, pitch: number, frame: number, velocity = 1) => note(worklet, {
  op: 'on', id, pitch, velocity, time: frame / SR, source: 'keys', dimension: 'I',
});

/** The test instrument with these controls set (paths under /noteTest/). */
function instrument(controls: Record<string, number> = {}, mode: { mono?: boolean; legato?: boolean } = {}): OfflineWorklet {
  const worklet = createOfflineWorklet(noteTest as FaustArtifact, { sampleRate: SR });
  Object.entries(controls).forEach(([key, value]) => param(worklet, `/noteTest/${key}`, value));
  note(worklet, { op: 'mode', ...mode });
  return worklet;
}

/** The rising zero crossings of a saw from `from` to `to`, in fractional frames. */
function crossings(samples: Float32Array, from: number, to: number): number[] {
  const found: number[] = [];
  for (let i = Math.max(1, from); i < to; i += 1) {
    const [a, b] = [samples[i - 1], samples[i]];
    if (a < 0 && b >= 0) found.push(i - 1 + a / (a - b));
  }
  return found;
}

/** The mean frequency over a window, in Hz. */
function hzOver(samples: Float32Array, from: number, to: number): number {
  const times = crossings(samples, from, to);
  return ((times.length - 1) * SR) / (times[times.length - 1] - times[0]);
}

const hz = (key: number) => 440 * 2 ** ((key - 69) / 12);
const peak = (samples: Float32Array, from: number, to: number) => samples.slice(from, to).reduce((max, s) => Math.max(max, Math.abs(s)), 0);

describe('the test instrument: mono, legato, glide', () => {
  const NEXT = 9600; // the second note, 200 ms in

  it('glides a legato note to its pitch over the glide time', () => {
    const worklet = instrument({ glide: 100 }, { mono: true, legato: true });
    on(worklet, 'a', 57, 0);
    on(worklet, 'b', 69, NEXT);
    const [left] = worklet.render(blocks(NEXT + SR / 2));
    expect(hzOver(left, 2400, NEXT)).toBeCloseTo(hz(57), 0);
    // 25 ms in: on its way, not there.
    const early = hzOver(left, NEXT, NEXT + 1200);
    expect(early).toBeGreaterThan(hz(57) * 1.05);
    expect(early).toBeLessThan(hz(69) * 0.95);
    // Past the glide time it has arrived.
    expect(hzOver(left, NEXT + 9600, NEXT + 14400)).toBeCloseTo(hz(69), 0);
  });

  it('jumps with a glide of 0, and strikes a new note voice without legato', () => {
    for (const mode of [{ mono: true, legato: true }, { mono: true, legato: false }]) {
      const worklet = instrument({ glide: 0 }, mode);
      on(worklet, 'a', 57, 0);
      on(worklet, 'b', 69, NEXT);
      const [left] = worklet.render(blocks(NEXT + 4800));
      expect(hzOver(left, NEXT + 48, NEXT + 1248)).toBeCloseTo(hz(69), 0);
    }
  });

  it('does not glide a struck note: without legato the key jumps whatever the glide', () => {
    const worklet = instrument({ glide: 500 }, { mono: true, legato: false });
    on(worklet, 'a', 57, 0);
    on(worklet, 'b', 69, NEXT);
    const [left] = worklet.render(blocks(NEXT + 4800));
    expect(hzOver(left, NEXT + 48, NEXT + 1248)).toBeCloseTo(hz(69), 0);
  });

  it('keeps one note sounding in mono, returning to the held one when the newest ends', () => {
    const worklet = instrument({}, { mono: true, legato: true });
    on(worklet, 'a', 57, 0);
    on(worklet, 'b', 69, NEXT);
    note(worklet, { op: 'off', id: 'b', time: (2 * NEXT) / SR });
    const [left] = worklet.render(blocks(3 * NEXT));
    expect(hzOver(left, NEXT + 1200, 2 * NEXT)).toBeCloseTo(hz(69), 0);
    expect(hzOver(left, 2 * NEXT + 1200, 3 * NEXT)).toBeCloseTo(hz(57), 0);
  });
});

describe('the test instrument: Velocity', () => {
  const level = (velocity: number, amount: number) => {
    const worklet = instrument({ velocity: amount });
    on(worklet, 'a', 57, 0, velocity);
    const [left] = worklet.render(blocks(9600));
    return peak(left, 4800, 9600);
  };

  it('moves the level as (vel / 127)² at 100 %, and not at all at 0 %', () => {
    const full = level(1, 100);
    expect(level(0.5, 100) / full).toBeCloseTo(0.25, 1);
    expect(level(0.5, 0) / full).toBeCloseTo(1, 2);
    expect(level(0.5, 50) / full).toBeCloseTo(0.625, 1);
  });
});

describe('the test instrument: the mod wheel', () => {
  it('is the engine\'s control, tagged ps_notes:mod', () => {
    const walk = (items: FaustUiItem[]): FaustUiItem[] => items.flatMap((item) => (item.items ? walk(item.items) : [item]));
    const mod = walk((noteTest as FaustArtifact).dspMeta.ui ?? []).find((item) => item.label === 'mod');
    expect((mod?.meta as Array<Record<string, string>>).some((entry) => entry.ps_notes === 'mod')).toBe(true);
  });

  it('adds vibrato as it rises', () => {
    const spread = (mod: number) => {
      const worklet = instrument({ mod });
      on(worklet, 'a', 69, 0);
      const [left] = worklet.render(blocks(SR));
      const times = crossings(left, 4800, SR);
      const periods = times.slice(1).map((t, i) => t - times[i]);
      return Math.max(...periods) / Math.min(...periods);
    };
    expect(spread(0)).toBeLessThan(1.002);
    // Half a semitone each way at full: about a semitone from the flattest period to the sharpest.
    expect(spread(1)).toBeGreaterThan(1.04);
    expect(spread(1)).toBeLessThan(1.08);
  });
});

describe('ps_synth.lib: the LFO', () => {
  const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
    epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: { n: 4, d: 1 }, ...patch,
  });
  const BEAT = SR / 2; // 120 BPM
  /** Ramp up at 2 Hz (one cycle a beat here), its drop taking 4 ms: the clock's own shape. */
  const rampUp = (p: number) => shapeAt(2 / 5, p, edgeAt(2));

  function run(controls: Record<string, number>, message = transport(), frames = 3 * BEAT): Float32Array {
    const worklet = createOfflineWorklet(lfoProbe, { sampleRate: SR });
    Object.entries(controls).forEach(([key, value]) => param(worklet, `/lfo/${key}`, value));
    worklet.post({ type: PS_TIME_MESSAGE_TYPE, message });
    return worklet.render(blocks(frames))[0];
  }

  it('synced, follows the transport\'s beat: one cycle a beat here', () => {
    const out = run({ sync: 1, shape: 0 });
    expect(out[BEAT / 4]).toBeCloseTo(1, 2);
    expect(out[BEAT / 2]).toBeCloseTo(0, 2);
    expect(out[(3 * BEAT) / 4]).toBeCloseTo(-1, 2);
    expect(out[BEAT + BEAT / 4]).toBeCloseTo(1, 2);
  });

  it('synced, is where the beat is: a peer joining a quarter beat in hears the same phase', () => {
    const late = run({ sync: 1, shape: 2 }, transport({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 1.25 }));
    const fromStart = run({ sync: 1, shape: 2 });
    // Ramp up: -1 … 1 a beat. A quarter beat ahead of the other, sample for sample.
    expect(late[0]).toBeCloseTo(rampUp(0.25), 3);
    for (const frame of [100, 5000, 20000]) expect(late[frame]).toBeCloseTo(fromStart[frame + BEAT / 4], 3);
  });

  it('free, runs at its rate from where the transport started, at its start phase', () => {
    const out = run({ sync: 0, shape: 2, start: 0.5 });
    // 2 Hz: a cycle every 24000 frames, begun half way.
    expect(out[0]).toBeCloseTo(rampUp(0.5), 3);
    expect(out[6000]).toBeCloseTo(rampUp(0.75), 3);
    expect(out[24000]).toBeCloseTo(rampUp(0.5), 3);
  });

  it('draws one random value a cycle, the same on every run', () => {
    const out = run({ sync: 1, shape: 5 });
    // Each value glides in over the first 4 ms (192 frames), then holds.
    const cycle = (n: number) => out.slice(n * BEAT + 200, (n + 1) * BEAT - 10);
    for (const n of [0, 1, 2]) expect(new Set(cycle(n)).size).toBe(1);
    expect(cycle(0)[0]).not.toBe(cycle(1)[0]);
    expect(run({ sync: 1, shape: 5 })[BEAT + 100]).toBe(out[BEAT + 100]);
  });
});
