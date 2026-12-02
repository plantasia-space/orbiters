// @vitest-environment node
/**
 * The Sampler, rendered through its committed artifact and the worklet runtime with our samples
 * layer: an instrument loaded after the node is built (silence first), the strike's zone (keys,
 * velocity layers, round robins), pitch against the zone's root, Start / End / Loop / One-shot, legato
 * that keeps the sample playing, an instrument swapped under a running node, and the modulation matrix.
 *
 * Samples are synthetic sines whose frequency says which zone sounds.
 */
import { describe, it, expect } from 'vitest';
import { bankMessage, freeLfo, type BankDefinitions } from '../lfoBankFixture';
import samplerArtifact from '../../../../src/audio/modules/engines/faust/generated/sampler.js';
import type { FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE, type NoteOp } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import {
  SAMPLES_OPTION, SAMPLES_READY_TYPE, samplesFloats, type SamplesMessage, type SamplesReady,
} from '../../../../src/audio/modules/engines/faust/samplesProcessor';
import { instrumentMessage, type ZoneData } from '../../../../src/audio/samples/instrumentData';
import samplerModule, { SAMPLER_MANIFEST } from '../../../../src/audio/modules/instruments/sampler/latest';
import { enumOptions } from '../../../../src/audio/modules/schema';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';

const SR = 48000;
const M = SAMPLER_MANIFEST;
const blocks = (frames: number) => Math.ceil(frames / 128) * 128;
const hz = (key: number) => 440 * 2 ** ((key - 69) / 12);

/** A sine at `freq`, `seconds` long, at 0.5. */
function sine(freq: number, seconds: number): Float32Array {
  const data = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < data.length; i += 1) data[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / SR);
  return data;
}
const zone = (over: Partial<ZoneData> & { audio: Float32Array }): ZoneData => ({
  lokey: 0, hikey: 127, lovel: 0, hivel: 127, root: 69, gain: 0, rr: 0, ...over,
});

const encode = (key: string, value: number | string): number => {
  const options = enumOptions(M, key);
  return options.length ? options.findIndex((option) => option.value === value) : Number(value);
};
const note = (worklet: OfflineWorklet, op: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...op });
const on = (worklet: OfflineWorklet, id: string, pitch: number, frame: number, velocity = 1) => note(worklet, {
  op: 'on', id, pitch, velocity, time: frame / SR, source: 'keys', dimension: 'I',
});
const off = (worklet: OfflineWorklet, id: string, frame: number) => note(worklet, { op: 'off', id, time: frame / SR });
const set = (worklet: OfflineWorklet, values: Record<string, number | string>) => Object.entries(values)
  .forEach(([key, value]) => worklet.post({ type: 'param', data: { path: `/sampler/${key}`, value: encode(key, value) }, frame: 0 }));

/** What the node said on its port about its instruments. */
const readies = (worklet: OfflineWorklet) => (worklet.processor.port as unknown as { sent: unknown[] }).sent
  .filter((m): m is SamplesReady => (m as SamplesReady)?.type === SAMPLES_READY_TYPE);

/** A Sampler holding `zones` (loaded and swapped in), with these values. */
function sampler(zones: ZoneData[], values: Record<string, number | string> = {}, floats = samplesFloats(SR * 4), bank: BankDefinitions = {}): OfflineWorklet {
  const worklet = createOfflineWorklet(samplerArtifact as FaustArtifact, { sampleRate: SR, processorOptions: { [SAMPLES_OPTION]: { floats } } });
  // The Orbiter's LFO bank, as the voice's feed sends it.
  worklet.post(bankMessage(bank));
  set(worklet, values);
  note(worklet, { op: 'mode' });
  load(worklet, instrumentMessage('first', zones, SR));
  return worklet;
}
/** Post an instrument and render until the node says it is in. */
function load(worklet: OfflineWorklet, message: SamplesMessage): void {
  const before = readies(worklet).length;
  worklet.post(message);
  for (let i = 0; i < 400 && readies(worklet).length === before; i += 1) worklet.render(128);
  expect(readies(worklet).length).toBeGreaterThan(before);
}

function hzOver(samples: Float32Array, from: number, to: number): number {
  const found: number[] = [];
  for (let i = Math.max(1, from); i < to; i += 1) {
    const [a, b] = [samples[i - 1], samples[i]];
    if (a < 0 && b >= 0) found.push(i - 1 + a / (a - b));
  }
  return ((found.length - 1) * SR) / (found[found.length - 1] - found[0]);
}
const peak = (x: Float32Array, from = 0, to = x.length) => x.subarray(from, to).reduce((max, v) => Math.max(max, Math.abs(v)), 0);
/** A lone voice at full velocity, 0 dB: a 0.5 sine comes out at 0.5 · HEADROOM. */
const HEADROOM = 1 / Math.sqrt(8);

describe('Sampler: the instrument reaches the voice', () => {
  it('is silent before an instrument arrives, and when one is posted that the node can\'t hold', () => {
    const worklet = createOfflineWorklet(samplerArtifact as FaustArtifact, { sampleRate: SR, processorOptions: { [SAMPLES_OPTION]: { floats: samplesFloats(100) } } });
    on(worklet, 'a', 69, 0);
    const [left] = worklet.render(blocks(4800));
    expect(peak(left)).toBe(0);
    worklet.post(instrumentMessage('big', [zone({ audio: sine(440, 1) })], SR));
    expect(readies(worklet).at(-1)).toMatchObject({ id: 'big', error: 'larger than the node holds' });
  });

  it('holds an instrument that fills its capacity to the last page', () => {
    // 2 structs (3344 B each) + a silent cell + (frames + 1 + the tables) floats = exactly 4 pages.
    const frames = 4 * 16384 - 18570;
    const audio = sine(440, frames / SR);
    audio[frames - 1] = 0.25;
    const worklet = sampler([zone({ audio })], { oneShot: 'on' }, samplesFloats(frames));
    expect(readies(worklet).at(-1)?.error).toBeNull();
    on(worklet, 'a', 69, worklet.currentFrame);
    const [left] = worklet.render(blocks(frames + 4800));
    expect(peak(left, 960, 9600)).toBeCloseTo(0.5 * HEADROOM, 2);
  });

  it('plays a zone at the key\'s pitch against its root', () => {
    for (const key of [57, 69, 76, 81]) {
      const worklet = sampler([zone({ audio: sine(440, 1) })]);
      on(worklet, 'a', key, worklet.currentFrame);
      const [left] = worklet.render(blocks(SR / 4));
      expect(hzOver(left, 960, 9600)).toBeCloseTo(hz(key), 0);
      expect(peak(left, 960, 9600)).toBeCloseTo(0.5 * HEADROOM, 2);
    }
  });

  it('a root between keys (the SFZ\'s tune) plays in tune', () => {
    const worklet = sampler([zone({ audio: sine(440 * 2 ** (0.3 / 12), 1), root: 69.3 })]);
    on(worklet, 'a', 69, worklet.currentFrame);
    const [left] = worklet.render(blocks(SR / 4));
    expect(hzOver(left, 960, 9600)).toBeCloseTo(440, 0);
  });

  it('applies the zone\'s gain', () => {
    const worklet = sampler([zone({ audio: sine(440, 1), gain: -6 })]);
    on(worklet, 'a', 69, worklet.currentFrame);
    const [left] = worklet.render(blocks(SR / 4));
    expect(peak(left, 960, 9600)).toBeCloseTo(0.5 * HEADROOM * 10 ** (-6 / 20), 2);
  });

  it('picks the zone by key, and a key with no zone is silent', () => {
    const worklet = sampler([
      zone({ lokey: 60, hikey: 64, root: 60, audio: sine(hz(60), 1) }),
      zone({ lokey: 65, hikey: 70, root: 69, audio: sine(330, 1) }),
    ]);
    on(worklet, 'a', 69, worklet.currentFrame);
    let [left] = worklet.render(blocks(SR / 4));
    expect(hzOver(left, 960, 9600)).toBeCloseTo(330, 0);
    off(worklet, 'a', worklet.currentFrame);
    worklet.render(blocks(SR / 2));
    on(worklet, 'b', 80, worklet.currentFrame);
    [left] = worklet.render(blocks(SR / 4));
    expect(peak(left)).toBe(0);
  });

  it('picks the velocity layer by the note\'s velocity, whatever Velocity says', () => {
    const zones = [
      zone({ lovel: 0, hivel: 63, audio: sine(440, 1) }),
      zone({ lovel: 64, hivel: 127, audio: sine(550, 1) }),
    ];
    for (const [velocity, freq] of [[30 / 127, 440], [110 / 127, 550]] as const) {
      const worklet = sampler(zones, { velocity: 0 });
      on(worklet, 'a', 69, worklet.currentFrame, velocity);
      const [left] = worklet.render(blocks(SR / 4));
      expect(hzOver(left, 960, 9600)).toBeCloseTo(freq, 0);
      // Velocity 0 %: every note full, the layer still the note's.
      expect(peak(left, 960, 9600)).toBeCloseTo(0.5 * HEADROOM, 2);
    }
  });

  it('draws among a zone set\'s round robins, the same draw for the same key and step', () => {
    const zones = [zone({ rr: 0, audio: sine(440, 1) }), zone({ rr: 1, audio: sine(550, 1) })];
    const heard = new Set<number>();
    for (let key = 60; key < 76; key += 1) {
      const worklet = sampler(zones);
      on(worklet, 'a', key, worklet.currentFrame);
      const [left] = worklet.render(blocks(SR / 8));
      // Which of the two sines, read at this key.
      const ratio = hzOver(left, 960, 4800) / hz(key);
      heard.add(Math.round(ratio * 4));
      const again = sampler(zones);
      on(again, 'a', key, again.currentFrame);
      const [repeat] = again.render(blocks(SR / 8));
      expect(hzOver(repeat, 960, 4800)).toBeCloseTo(hzOver(left, 960, 4800), 1);
    }
    expect(heard).toEqual(new Set([4, 5]));
  });
});

describe('Sampler: where the read runs', () => {
  /** A zone whose first half is 440 Hz and second half 660 Hz. */
  const halves = () => {
    const a = sine(440, 0.5);
    const b = sine(660, 0.5);
    const data = new Float32Array(a.length + b.length);
    data.set(a);
    data.set(b, a.length);
    return data;
  };

  it('Start begins the read inside the zone, from the next strike', () => {
    const worklet = sampler([zone({ audio: halves() })], { start: 60 });
    on(worklet, 'a', 69, worklet.currentFrame);
    const [left] = worklet.render(blocks(SR / 8));
    expect(hzOver(left, 480, 4800)).toBeCloseTo(660, 0);
  });

  it('loop Off: the note ends at End while the key is held', () => {
    const worklet = sampler([zone({ audio: sine(440, 0.2) })]);
    on(worklet, 'a', 69, worklet.currentFrame);
    const [left] = worklet.render(blocks(SR / 2));
    expect(peak(left, 0, 4800)).toBeGreaterThan(0.1);
    expect(peak(left, Math.round(0.21 * SR))).toBe(0);
  });

  it('End moves the end inside the zone, with a fade (never a click)', () => {
    const worklet = sampler([zone({ audio: sine(440, 1) })], { end: 25 });
    on(worklet, 'a', 69, worklet.currentFrame);
    const [left] = worklet.render(blocks(SR / 2));
    expect(peak(left, 0.1 * SR, 0.2 * SR)).toBeGreaterThan(0.1);
    expect(peak(left, Math.round(0.26 * SR))).toBe(0);
    // The last 2 ms before End fade: no sample there is at full level.
    expect(peak(left, Math.round(0.2495 * SR), Math.round(0.25 * SR))).toBeLessThan(0.5 * HEADROOM * 0.5);
  });

  it('loop On: the read turns back and keeps sounding while the key is held', () => {
    const worklet = sampler([zone({ audio: sine(440, 0.2) })], { loop: 'on', loopStart: 50 });
    on(worklet, 'a', 69, worklet.currentFrame);
    const [left] = worklet.render(blocks(SR));
    expect(peak(left, 0.8 * SR, SR)).toBeGreaterThan(0.1);
    expect(hzOver(left, 0.5 * SR, SR)).toBeCloseTo(440, 0);
  });

  it('One-shot: a strike plays to End whatever the note-off does, and Loop is ignored', () => {
    const worklet = sampler([zone({ audio: sine(440, 0.3) })], { oneShot: 'on', loop: 'on', release: 5 });
    on(worklet, 'a', 69, worklet.currentFrame);
    off(worklet, 'a', worklet.currentFrame + 480);
    const [left] = worklet.render(blocks(SR / 2));
    expect(peak(left, 0.25 * SR, 0.29 * SR)).toBeGreaterThan(0.1);
    expect(peak(left, Math.round(0.31 * SR))).toBe(0);
  });

  it('Legato keeps the sample playing; only its pitch moves', () => {
    const worklet = sampler([zone({ audio: halves() })], { glide: 0 });
    note(worklet, { op: 'mode', mono: true, legato: true });
    on(worklet, 'a', 69, worklet.currentFrame);
    worklet.render(blocks(0.3 * SR));
    // Struck again, the read would start over in the 440 half; legato, it plays on into the 660 half.
    on(worklet, 'b', 81, worklet.currentFrame);
    const [left] = worklet.render(blocks(0.4 * SR));
    expect(hzOver(left, 0.25 * SR, 0.35 * SR)).toBeCloseTo(1320, -1);
  });
});

describe('Sampler: changing the instrument', () => {
  it('an instrument overtaken on its way is told so; the newest one plays', () => {
    const worklet = sampler([zone({ audio: sine(440, 1) })]);
    worklet.post(instrumentMessage('second', [zone({ audio: sine(550, 1) })], SR));
    worklet.post(instrumentMessage('third', [zone({ audio: sine(660, 1) })], SR));
    for (let i = 0; i < 400 && !readies(worklet).some((r) => r.id === 'third'); i += 1) worklet.render(128);
    expect(readies(worklet).map((r) => [r.id, r.error])).toEqual([['first', null], ['second', 'overtaken by a newer instrument'], ['third', null]]);
    on(worklet, 'a', 69, worklet.currentFrame);
    const [left] = worklet.render(blocks(SR / 4));
    expect(hzOver(left, 960, 9600)).toBeCloseTo(660, 0);
  });

  it('swaps under a running node: the old voices go, the new instrument plays', () => {
    const worklet = sampler([zone({ audio: sine(440, 1) })]);
    on(worklet, 'a', 69, worklet.currentFrame);
    worklet.render(blocks(4800));
    note(worklet, { op: 'allOff', time: worklet.currentFrame / SR });
    load(worklet, instrumentMessage('second', [zone({ audio: sine(550, 1) })], SR));
    expect(readies(worklet).at(-1)).toEqual({ type: SAMPLES_READY_TYPE, id: 'second', error: null });
    // Nothing of the old voice after the swap.
    const [quiet] = worklet.render(blocks(4800));
    expect(peak(quiet)).toBe(0);
    on(worklet, 'b', 69, worklet.currentFrame);
    const [left] = worklet.render(blocks(SR / 4));
    expect(hzOver(left, 960, 9600)).toBeCloseTo(550, 0);
  });
});

describe('Sampler: the matrix', () => {
  const engine = (worklet: OfflineWorklet, values: Record<string, number>) => Object.entries(values)
    .forEach(([name, value]) => worklet.post({ type: 'param', data: { path: `/sampler/${name}`, value }, frame: 0 }));
  /** A held A4 of a 440 Hz zone, with these values and these controls of the engine. */
  const held = (values: Record<string, number | string>, controls: Record<string, number> = {}, seconds = 0.25, bank: BankDefinitions = {}) => {
    const worklet = sampler([zone({ audio: sine(440, 2) })], values, undefined, bank);
    engine(worklet, controls);
    // The controls are smoothed: let them land before the note.
    worklet.render(blocks(SR / 2));
    const from = worklet.currentFrame;
    on(worklet, 'a', 69, from);
    const [left] = worklet.render(blocks(seconds * SR));
    return left;
  };
  const cents = (left: Float32Array) => 1200 * Math.log2(hzOver(left, 960, 9600) / 440);
  const FULL = 0.5 * HEADROOM;

  it('bends two semitones before anyone sets it: the bend\'s cell on Pitch rests there', () => {
    // The engine sends the bend in semitones over its ±2.
    expect(cents(held({}, { bend: 2 }))).toBeCloseTo(200, 0);
    expect(cents(held({}, { bend: -2 }))).toBeCloseTo(-200, 0);
    expect(M.groups.find((g) => g.id === 'matrix')?.params.find((p) => p.key === 'm_bend_pitch')?.default).toBeCloseTo(100 / 6, 4);
  });

  it('reads a Pitch cell as a share of twelve semitones, and at 0 the wheel bends nothing', () => {
    expect(cents(held({ m_bend_pitch: 100 }, { bend: 2 }))).toBeCloseTo(1200, 0);
    expect(cents(held({ m_bend_pitch: 0 }, { bend: 2 }))).toBeCloseTo(0, 0);
    // (The wheel's own vibrato off, so the pitch stands still.)
    expect(cents(held({ m_wheel_pitch: 50, m_wheel_vibrato: 0 }, { mod: 1 }))).toBeCloseTo(600, 0);
    expect(cents(held({ m_pressure_pitch: -50 }, { pressure: 1 }))).toBeCloseTo(-600, 0);
  });

  it('adds to the note\'s level and never passes silence', () => {
    const still = { m_wheel_vibrato: 0 };
    expect(peak(held({ ...still, m_wheel_level: -100 }, { mod: 1 }), 960, 9600)).toBeLessThan(1e-4);
    expect(peak(held({ ...still, m_wheel_level: 100 }, { mod: 1 }), 960, 9600)).toBeCloseTo(2 * FULL, 2);
    // A note's own sources: a soft note is softer still with Vel → Level, whatever Velocity says.
    const soft = (cell: number) => {
      const worklet = sampler([zone({ audio: sine(440, 2) })], { velocity: 0, m_velocity_level: cell });
      on(worklet, 'a', 69, worklet.currentFrame, 0.5);
      return peak(worklet.render(blocks(SR / 4))[0], 960, 9600);
    };
    expect(soft(0)).toBeCloseTo(FULL, 2);
    expect(soft(-100)).toBeCloseTo(FULL * (1 - 64 / 127), 2);
  });

  it('LFO Amount at 0 with Mod → LFO at 100 %: no LFO at rest, the full LFO with the wheel up', () => {
    const swing = (wheel: number) => {
      const left = held({ lfoAmount: 0, m_wheel_lfo: 100, m_lfo_level: 50, m_wheel_vibrato: 0 }, { mod: wheel }, 1, freeLfo(4));
      const windows = Array.from({ length: 40 }, (_, i) => peak(left, 4800 + i * 960, 4800 + (i + 1) * 960));
      return Math.max(...windows) / Math.min(...windows);
    };
    expect(swing(0)).toBeLessThan(1.02);
    // 1 ± 0.5: three to one.
    expect(swing(1)).toBeGreaterThan(2.5);
  });
});

describe('Sampler: older racks into the matrix', () => {
  const engine = (worklet: OfflineWorklet, values: Record<string, number>) => Object.entries(values)
    .forEach(([name, value]) => worklet.post({ type: 'param', data: { path: `/sampler/${name}`, value }, frame: 0 }));
  /** The loudest and the quietest 20 ms of a held note over a second, against a lone full note. */
  const span = (stored: Record<string, number | string>, wheel = 0) => {
    const worklet = sampler([zone({ audio: sine(440, 3) })], { ...samplerModule.migrate(stored).params } as Record<string, number | string>, undefined, freeLfo(4));
    engine(worklet, { mod: wheel });
    worklet.render(blocks(SR / 2));
    on(worklet, 'a', 69, worklet.currentFrame);
    const [left] = worklet.render(blocks(SR + 9600));
    const windows = Array.from({ length: 50 }, (_, i) => peak(left, 4800 + i * 960, 4800 + (i + 1) * 960) / (0.5 * HEADROOM));
    return [Math.min(...windows), Math.max(...windows)];
  };

  it('keeps a tremolo\'s sound: it took the level down from full, by its amount at the LFO\'s lowest', () => {
    const [low, high] = span({ lfoLevel: 60, modVibrato: 0 });
    expect(high).toBeCloseTo(1, 1);
    expect(low).toBeCloseTo(0.4, 1);
  });

  it('keeps the wheel\'s swell up to 50 %: the level held back at rest, full with the wheel up', () => {
    const stored = { modLevel: 40, modVibrato: 0, level: -6 };
    const db = 10 ** (-6 / 20);
    expect(span(stored, 0)[1]).toBeCloseTo(0.6 * db, 2);
    expect(span(stored, 1)[1]).toBeCloseTo(db, 2);
    // Past 50 % the cell is full: the wheel up is as loud as before, at rest half of that.
    expect(span({ modLevel: 90, modVibrato: 0 }, 1)[1]).toBeCloseTo(1, 2);
    expect(span({ modLevel: 90, modVibrato: 0 }, 0)[1]).toBeCloseTo(0.5, 2);
  });

  it('turns the pitch amounts into cells of the Pitch row, and a mapping follows them', () => {
    const { params, renames, scales } = samplerModule.migrate({ transpose: 2, lfoPitch: 1.2, modPitch: 60, modVibrato: 20 });
    // 1.2 st of the row's 12; the wheel's Pitch was 2 st at 100 %.
    expect(params).toEqual({ transpose: 2, m_lfo_pitch: expect.closeTo(10, 9), m_wheel_pitch: expect.closeTo(10, 9), m_wheel_vibrato: 20 });
    expect(renames).toMatchObject({ lfoPitch: 'm_lfo_pitch', modPitch: 'm_wheel_pitch', modVibrato: 'm_wheel_vibrato', lfoLevel: 'm_lfo_level', modLevel: 'm_wheel_level' });
    expect(scales.m_lfo_pitch).toBeCloseTo(100 / 12, 9);
    expect(scales.m_wheel_pitch).toBeCloseTo(1 / 6, 9);
  });

  it('rests a followed mapping where the stored value is: a level cell\'s range by the ratio its value took', () => {
    const { params, scales } = samplerModule.migrate({ lfoLevel: 60, modLevel: 40 });
    expect(60 * scales.m_lfo_level).toBeCloseTo(params.m_lfo_level as number, 9);
    expect(40 * scales.m_wheel_level).toBeCloseTo(params.m_wheel_level as number, 9);
    const past = samplerModule.migrate({ modLevel: 80 });
    expect(80 * past.scales.m_wheel_level).toBeCloseTo(100, 9);
  });

  it('leaves what was never touched at the new defaults', () => {
    expect(samplerModule.migrate({ transpose: 2 }).params).toEqual({ transpose: 2 });
    expect(samplerModule.migrate({ lfoPitch: 0, lfoLevel: 0, modLevel: 0, modPitch: 0 }).params).toEqual({});
  });

  it('brings a v1 rack through both steps: the wheel\'s one destination becomes its cell', () => {
    const { params, renames } = samplerModule.migrate({ transpose: 2, modDest: 'pitch', modAmount: 30 });
    expect(params).toEqual({ transpose: 2, m_wheel_vibrato: 0, m_wheel_pitch: expect.closeTo(5, 9) });
    expect(renames.modAmount).toBe('m_wheel_pitch');
  });
});

describe('a note\'s tune on the Sampler', () => {
  // Two sounds on two keys, as a kit has them.
  const kitZones = () => [
    zone({ lokey: 36, hikey: 36, root: 36, audio: sine(200, 1) }),
    zone({ lokey: 38, hikey: 38, root: 38, audio: sine(330, 1) }),
  ];
  const strike = (worklet: OfflineWorklet, id: string, pitch: number, tune: number) => note(worklet, {
    op: 'on', id, pitch, velocity: 1, time: worklet.currentFrame / SR, source: 'keys', dimension: 'I', tune,
  });
  const heard = (worklet: OfflineWorklet) => hzOver(worklet.render(blocks(SR / 4))[0], 960, 9600);

  it('playing a kit: the key picks the sound and the tune moves its pitch', () => {
    const worklet = sampler(kitZones());
    note(worklet, { op: 'mode', tuned: true });
    strike(worklet, 'a', 36, 2);
    // The 200 Hz sound two semitones up, never the 330 Hz one on the key two semitones up.
    expect(heard(worklet)).toBeCloseTo(200 * 2 ** (2 / 12), 0);
    strike(worklet, 'b', 36, -12);
    expect(heard(worklet)).toBeCloseTo(100, 0);
    // Untuned again: a lane's last tune never lingers.
    strike(worklet, 'c', 36, 0);
    expect(heard(worklet)).toBeCloseTo(200, 0);
  });

  it('playing a kit: a sound is pitched two octaves at most, either way', () => {
    const worklet = sampler(kitZones());
    note(worklet, { op: 'mode', tuned: true });
    strike(worklet, 'a', 36, 40);
    expect(heard(worklet)).toBeCloseTo(800, 0);
    strike(worklet, 'b', 36, -40);
    expect(heard(worklet)).toBeCloseTo(50, 0);
  });

  it('leaves no tune behind when a kit gives way to pitched keys on the same node', () => {
    const worklet = sampler(kitZones());
    note(worklet, { op: 'mode', tuned: true });
    strike(worklet, 'a', 36, 7);
    expect(heard(worklet)).toBeCloseTo(200 * 2 ** (7 / 12), 0);
    note(worklet, { op: 'allOff', time: worklet.currentFrame / SR });
    worklet.render(blocks(SR / 4));
    note(worklet, { op: 'mode', tuned: false });
    // The same lanes, plain notes: each at its own key's pitch.
    for (const id of ['b', 'c', 'd']) {
      strike(worklet, id, 36, 0);
      expect(heard(worklet)).toBeCloseTo(200, 0);
      note(worklet, { op: 'off', id, time: worklet.currentFrame / SR });
      worklet.render(blocks(SR / 4));
    }
  });

  it('playing pitched keys: the tune moves the key, as on any synth', () => {
    const worklet = sampler(kitZones());
    strike(worklet, 'a', 36, 2);
    expect(heard(worklet)).toBeCloseTo(330, 0);
  });
});
