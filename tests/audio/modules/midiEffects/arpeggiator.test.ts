// @vitest-environment node
/**
 * The Arpeggiator, compiled as a voice's note head plays it (the entry, then the generator) and
 * rendered through the committed worklet runtime on the transport's beat. Each check is one of its
 * SPEC's §13, and the main thread's arithmetic (arp.ts) is the oracle: what the unit strikes, step by
 * step and lane by lane, is what arp.ts says it plays.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../../src/audio/modules/engines/faust/musicalTime';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';
import arpeggiatorModule, { ARPEGGIATOR_MANIFEST } from '../../../../src/audio/modules/midi-effects/arpeggiator/latest';
import {
  ORDERS, arpEvent, gridKey, type ArpContext, type HeldLane,
} from '../../../../src/audio/modules/midi-effects/arpeggiator/v1/arp';
import { NOTE_VALUES, noteValueIndex } from '../../../../src/audio/notes/timing';
import { enumOptions, listParams, validateDefinition, type NumberParam } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { scaleMask, type Tonality } from '../../../../src/sync/tonality';
import type { ParamValues } from '../../../../src/rack/types';

const SR = 48000;
const LANES = 8;
/** The transport starts here: the unit's tables are full by then. */
const START = 256;
/** 120 BPM: a beat is 24 000 samples, a sixteenth 6 000. */
const STEP = 6000;

let artifact: FaustArtifact;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const compiler = new fw.FaustCompiler(libFaust);
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(compiler, 'psVoice', `import("stdfaust.lib"); nt = library("ps_notes.lib");
process = nt.chainEntry(${LANES}) : library("arpeggiator.dsp")[SLOT = 0;].notes(${LANES}) : nt.toPlay(${LANES});`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  artifact = {
    processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}, 120000);

const LABELS = ARPEGGIATOR_MANIFEST.render === 'faust' ? ARPEGGIATOR_MANIFEST.dsp.controls : {};

/** A value as its control holds it: an option's index for an enum. */
const sent = (key: string, value: number | string) =>
  (typeof value === 'number' ? value : enumOptions(ARPEGGIATOR_MANIFEST, key).findIndex((option) => option.value === value));

const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: START, tempoBpm: 120, bar: { n: 4, d: 1 }, ...patch,
});

/** A key held from a frame (and released at `off`), at a velocity 0 … 1. */
interface Key { pitch: number; at?: number; off?: number; velocity?: number }

interface Run {
  values?: ParamValues;
  tonality?: Tonality;
  room?: number;
  keys?: Key[];
  transport?: TransportMessage;
}

function setValues(worklet: OfflineWorklet, values: ParamValues, frame = 0): void {
  Object.entries(values).forEach(([key, value]) => {
    const label = LABELS[key];
    if (!label) throw new Error(`no control for ${key}`);
    worklet.post({ type: 'param', data: { path: `/psVoice/${label}`, value: sent(key, value as number | string) }, frame });
  });
}

/** A worklet with the values, tonality, room and keys set, and the transport posted. */
function unit({ values = {}, tonality, room = 0, keys = [], transport: message = transport() }: Run): OfflineWorklet {
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  setValues(worklet, values);
  if (tonality) {
    worklet.post({ type: 'param', data: { path: '/psVoice/psTonalityRoot', value: tonality.root }, frame: 0 });
    worklet.post({ type: 'param', data: { path: '/psVoice/psTonalityMask', value: scaleMask(tonality.scale) }, frame: 0 });
  }
  worklet.post({ type: 'param', data: { path: '/psVoice/psNotesRoom', value: room }, frame: 0 });
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message });
  keys.forEach(({ pitch, at = 0, off, velocity = 1 }, i) => {
    const note = { id: `k${i}`, pitch, velocity, source: 'room', dimension: 'I' };
    worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'on', ...note, time: at / SR });
    if (off !== undefined) worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', ...note, time: off / SR });
  });
  return worklet;
}

/** Frames rounded up to whole blocks. */
const blocks = (frames: number) => Math.ceil(frames / 128) * 128;
const render = (run: Run, steps: number, step = STEP) => unit(run).render(blocks(START + steps * step + 2));

interface Strike { frame: number; lane: number; key: number; vel: number }

/** Every lane's strikes after the transport starts: where its gate rises, with its key and velocity. */
function strikes(out: Float32Array[], from = START): Strike[] {
  const found: Strike[] = [];
  for (let lane = 0; lane < LANES; lane += 1) {
    const [gate, key, vel] = [out[3 * lane], out[3 * lane + 1], out[3 * lane + 2]];
    for (let f = Math.max(1, from); f < gate.length; f += 1) if (gate[f] > 0 && gate[f - 1] <= 0) found.push({ frame: f, lane, key: key[f], vel: vel[f] });
  }
  return found.sort((a, b) => a.frame - b.frame || a.lane - b.lane);
}

/** The step a strike belongs to: it lands on the sample after its step starts (or its swung onset). */
const stepOf = (strike: Strike, step = STEP) => Math.floor((strike.frame - 1 - START) / step);

interface Played { s: number; lane: number; key: number; vel: number }
const played = (out: Float32Array[], count = Infinity, step = STEP): Played[] =>
  strikes(out).map((s) => ({ s: stepOf(s, step), lane: s.lane, key: s.key, vel: s.vel })).filter((p) => p.s < count);

/** The keys as the note layer lays them on lanes: in order, each on the next free lane. */
const heldOf = (keys: readonly Key[]): HeldLane[] => keys.map((k, lane) => ({ lane, key: k.pitch, vel: (k.velocity ?? 1) * 127 }));

/** What arp.ts says the unit strikes over `count` steps, with the keys held throughout. */
function expected(values: ParamValues, count: number, keys: readonly Key[], context: Partial<ArpContext> = {}): Played[] {
  const held = heldOf(keys);
  return Array.from({ length: count }, (_, s) => arpEvent(values, s, { held, ...context }))
    .flatMap((ev) => (ev.rest ? [] : ev.notes.filter((n) => n.length > 0).map((n) => ({ s: ev.s, lane: n.lane, key: n.key, vel: n.vel }))))
    .sort((a, b) => a.s - b.s || a.lane - b.lane);
}

const chord = (...pitches: number[]): Key[] => pitches.map((pitch) => ({ pitch }));
const C_E_G = chord(60, 64, 67);

describe('Arpeggiator: the definition', () => {
  it('is valid, in the catalogue, and binds every parameter to a control', () => {
    expect(validateDefinition(arpeggiatorModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.arpeggiator')).toBe(arpeggiatorModule);
    expect(listParams(ARPEGGIATOR_MANIFEST).filter(({ param }) => param.pattern)).toHaveLength(64);
    expect(enumOptions(ARPEGGIATOR_MANIFEST, 'order').map((o) => o.value)).toEqual([...ORDERS]);
  });

  it('counts its steps in the shared note values from 1/2: straight, dotted and triplet, slowest first', () => {
    const rate = listParams(ARPEGGIATOR_MANIFEST).find(({ param }) => param.key === 'rate')!.param as NumberParam;
    const values = NOTE_VALUES.slice(Number(rate.min), Number(rate.max) + 1);
    expect(values.map((r) => r.id)).toEqual(['1/2', '1/4D', '1/2T', '1/4', '1/8D', '1/4T', '1/8', '1/16D', '1/8T', '1/16', '1/16T', '1/32', '1/32T']);
    expect(NOTE_VALUES[Number(rate.default)].id).toBe('1/16');
    const beats = values.map((r) => r.n / r.d);
    expect([...beats].sort((a, b) => b - a)).toEqual(beats);
  });
});

describe('Arpeggiator: what it plays (SPEC §13)', () => {
  it('1. plays each order as arp.ts does, for 1 … 6 held notes over two cycles', () => {
    const pitches = [60, 62, 65, 67, 71, 74];
    for (const order of ORDERS) {
      for (let c = 1; c <= 6; c += 1) {
        const keys = chord(...pitches.slice(0, c).reverse());
        const count = 2 * Math.max(1, 3 * c);
        const values = { order, gate: 50 };
        expect(played(render({ values, keys, room: 5 }, count), count), `${order} ${c}`).toEqual(expected(values, count, keys, { room: 5 }));
      }
    }
  }, 240000);

  it('1. the orders run the spec\'s table on four notes', () => {
    const keys = chord(60, 62, 64, 65);
    const ranks = (order: string, count: number) => played(render({ values: { order }, keys }, count), count).map((p) => p.key);
    const n = (...rank: number[]) => rank.map((r) => [60, 62, 64, 65][r - 1]);
    expect(ranks('up', 4)).toEqual(n(1, 2, 3, 4));
    expect(ranks('down', 4)).toEqual(n(4, 3, 2, 1));
    expect(ranks('upDown', 6)).toEqual(n(1, 2, 3, 4, 3, 2));
    expect(ranks('upAndDown', 8)).toEqual(n(1, 2, 3, 4, 4, 3, 2, 1));
    expect(ranks('outsideIn', 4)).toEqual(n(4, 1, 3, 2));
    expect(ranks('insideOut', 4)).toEqual(n(3, 2, 4, 1));
    expect(ranks('pinky', 6)).toEqual(n(1, 4, 2, 4, 3, 4));
    expect(ranks('thumb', 6)).toEqual(n(1, 2, 1, 3, 1, 4));
    expect(ranks('threes', 6)).toEqual(n(1, 2, 3, 2, 3, 4));
    expect(ranks('pairs', 4)).toEqual(n(2, 1, 4, 3));
    // Shuffle: each cycle a permutation, no repeats inside it.
    const shuffled = ranks('shuffle', 16);
    for (let cycle = 0; cycle < 4; cycle += 1) expect(new Set(shuffled.slice(4 * cycle, 4 * cycle + 4)).size).toBe(4);
    // Chord: every note on every step.
    expect(played(render({ values: { order: 'chord' }, keys }, 2), 2)).toHaveLength(8);
  });

  it('2. starts each step on its sample: straight and dotted exactly, triplets within a sample', () => {
    for (const [id, step, exact] of [['1/16', 6000, true], ['1/8D', 18000, true], ['1/16D', 9000, true], ['1/16T', 4000, false], ['1/32T', 2000, false]] as const) {
      const rate = noteValueIndex(id);
      const frames = strikes(render({ values: { rate }, keys: chord(60) }, 16, step)).map((s) => s.frame);
      expect(frames.length, id).toBeGreaterThanOrEqual(16);
      expect(frames[0]).toBe(START + 1);
      frames.slice(0, 16).forEach((f, n) => expect(Math.abs(f - (START + 1 + n * step)), id).toBeLessThanOrEqual(exact ? 0 : 1));
    }
  });

  it('3. is stateless: a note arriving late plays as the on-time one from the next step', () => {
    const values = { order: 'up' };
    const onTime = played(render({ values, keys: C_E_G }, 12), 12);
    // G arrives in the middle of step 4.
    const late = played(render({ values, keys: [{ pitch: 60 }, { pitch: 64 }, { pitch: 67, at: START + 4.5 * STEP }] }, 12), 12);
    expect(late.filter((p) => p.s >= 5)).toEqual(onTime.filter((p) => p.s >= 5));
    // A peer starting at beat 2 plays what everyone plays from there.
    const joined = played(render({ values, keys: C_E_G, transport: transport({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 2 }) }, 4), 4).map((p) => ({ ...p, s: p.s + 8 }));
    expect(joined).toEqual(onTime.filter((p) => p.s >= 8));
  });

  it('4. strikes one held note again on every step, at Gate 100 % and 150 %', () => {
    for (const gate of [100, 150]) {
      const out = render({ values: { gate }, keys: chord(60) }, 6);
      const lane = out[0];
      for (let s = 1; s < 6; s += 1) {
        const at = START + s * STEP;
        expect(lane[at - 1], `${gate} ${s}`).toBe(1);
        expect(lane[at], `${gate} ${s}`).toBe(0);
        expect(lane[at + 1], `${gate} ${s}`).toBe(1);
      }
    }
    // Over 100 %, a note overlaps the next one on another lane.
    const out = render({ values: { gate: 150 }, keys: chord(60, 64) }, 3);
    expect(out[0][START + STEP + STEP / 4]).toBe(1);
    expect(out[3][START + STEP + STEP / 4]).toBe(1);
  });

  it('5. shifts by semitones, degrees and inversions, folding past 127', () => {
    const keysOf = (run: Run, count: number) => played(render(run, count), count).map((p) => p.key);
    // Steps 3 at +12: four octaves (range 4).
    expect(keysOf({ values: { steps: 3, distance: 12 }, keys: chord(60) }, 4)).toEqual([60, 72, 84, 96]);
    // C major, +2 deg, Steps 2 on C: C, E, G.
    expect(keysOf({ values: { shiftMode: 'degrees', distanceDeg: 2, steps: 2 }, keys: chord(60), tonality: { root: 0, scale: 'major' } }, 3)).toEqual([60, 64, 67]);
    // Inversions, Steps 2 on C E G.
    expect(keysOf({ values: { shiftMode: 'inversions', steps: 2 }, keys: C_E_G }, 9)).toEqual([60, 64, 67, 64, 67, 72, 67, 72, 76]);
    // 120 + 12 folds back an octave.
    expect(keysOf({ values: { steps: 1, distance: 12 }, keys: chord(120) }, 2)).toEqual([120, 120]);
    // All three, against arp.ts, in A minor.
    for (const shiftMode of ['semitones', 'degrees', 'inversions']) {
      const values = { shiftMode, steps: 3, distance: -7, distanceDeg: 3, order: 'upDown' };
      const tonality: Tonality = { root: 9, scale: 'minor' };
      expect(played(render({ values, keys: chord(57, 64, 69, 72), tonality }, 40), 40), shiftMode).toEqual(expected(values, 40, chord(57, 64, 69, 72), { tonality }));
    }
  });

  it('6. restarts every bar, rests after its repeats, and swells by its crescendo', () => {
    const values = { restart: 'bar', repeats: 2, crescendo: 8, velAmount: 0, velFixed: 64 };
    const got = played(render({ values, keys: C_E_G }, 32), 32);
    // Two figures of three, then the bar rests; again from step 16.
    expect(got.map((p) => p.s)).toEqual([0, 1, 2, 3, 4, 5, 16, 17, 18, 19, 20, 21]);
    expect(got.map((p) => p.vel)).toEqual([64, 64, 64, 72, 72, 72, 64, 64, 64, 72, 72, 72]);
    expect(got).toEqual(expected(values, 32, C_E_G));
    // A restart every beat at a dotted rate starts on the first step at or after each beat.
    const dotted = { restart: 'beat', rate: noteValueIndex('1/16D') };
    expect(played(render({ values: dotted, keys: C_E_G }, 16, 9000), 16, 9000)).toEqual(expected(dotted, 16, C_E_G));
  });

  it('7. follows the grid: rests wait, Length loops, chord steps, edits on the next step', () => {
    const grid = (patch: ParamValues): ParamValues => ({ grid: 'on', ...patch });
    // Step 2 rests: the second note waits for step 3.
    const rest = grid({ [gridKey('on', 1)]: 0 });
    expect(played(render({ values: rest, keys: C_E_G }, 4), 4).map((p) => [p.s, p.key])).toEqual([[0, 60], [2, 64], [3, 67]]);
    // Length 3 with step 3 a chord, levels and lengths: against arp.ts.
    const shaped = grid({ gridLength: 3, [gridKey('chord', 2)]: 1, [gridKey('lvl', 1)]: 50, [gridKey('len', 0)]: 30 });
    expect(played(render({ values: shaped, keys: C_E_G }, 12), 12)).toEqual(expected(shaped, 12, C_E_G));
    // An edit plays from the next step, with no recompile.
    const worklet = unit({ values: grid({}), keys: C_E_G });
    const first = worklet.render(blocks(START + 1.5 * STEP));
    setValues(worklet, { [gridKey('chord', 2)]: 1 }, worklet.currentFrame);
    const second = worklet.render(blocks(STEP));
    expect(strikes(first)).toHaveLength(2);
    expect(strikes(second, 0)).toHaveLength(3);
  });

  it('8. keeps the played velocities bit-exact, and draws Random the same in the same room', () => {
    const keys: Key[] = [{ pitch: 60, velocity: 0.25 }, { pitch: 64, velocity: 0.5 }, { pitch: 67, velocity: 0.75 }];
    expect(played(render({ keys }, 6), 6).map((p) => p.vel)).toEqual([0.25, 0.5, 0.75, 0.25, 0.5, 0.75].map((v) => Math.floor(v * 127 + 0.5)));
    const random = { velRandom: 60, order: 'random' };
    const a = played(render({ values: random, keys, room: 77 }, 24), 24);
    expect(a).toEqual(played(render({ values: random, keys, room: 77 }, 24), 24));
    expect(a).toEqual(expected(random, 24, keys, { room: 77 }));
    expect(a).not.toEqual(played(render({ values: random, keys, room: 78 }, 24), 24));
  });

  it('9. stopped, the keys play plain; Play starts on a step; Stop ends the line', () => {
    // Stopped: plain, on its lane.
    const stopped = render({ keys: chord(67), transport: transport({ running: false }) }, 2);
    expect(stopped[0][5000]).toBe(1);
    expect(stopped[1][5000]).toBe(67);
    // Before Play the chord sounds plain; the first step after it ends the plain notes and starts the line.
    const playing = render({ keys: C_E_G }, 3);
    expect(playing[3][START - 1]).toBe(1);
    expect(playing[3][START + 10]).toBe(0);
    expect(played(playing, 3).map((p) => p.key)).toEqual([60, 64, 67]);
    // Play from a tenth of a beat: the first note is the next step's.
    const mid = played(render({ keys: C_E_G, transport: transport({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.1 }) }, 3));
    expect(mid[0]).toMatchObject({ s: 0, key: 64 });
    // Stop while a note sounds: it ends, and the held keys sound plain again a sample later.
    const worklet = unit({ values: { gate: 150 }, keys: C_E_G });
    worklet.render(blocks(START + STEP + STEP / 2));
    const at = worklet.currentFrame;
    worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport({ epoch: 2, running: false, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.4, atFrame: at }) });
    const after = worklet.render(1024);
    expect(after[3][0]).toBe(0);
    expect(after[3][2]).toBe(1);
    expect(after[4][2]).toBe(64);
  });

  it('10. swings every second step by half its swing', () => {
    const frames = strikes(render({ values: { swing: 50 }, keys: chord(60) }, 4)).map((s) => s.frame - 1 - START);
    expect(frames.slice(0, 4)).toEqual([0, STEP + STEP / 4, 2 * STEP, 3 * STEP + STEP / 4]);
  });

  it('2. off a whole number of samples per step, each step plays itself: none early, none missed, none twice', () => {
    // 120.51 BPM: a sixteenth is 5 974.6 samples, so the step's wrap and its index round apart now and then.
    const bps = 2.0085;
    const step = SR / (4 * bps);
    const off = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [gridKey('on', 2 * i + 1), 0]));
    const out = render({ values: { grid: 'on', ...off }, keys: chord(60), transport: transport({ beatsPerSec: bps, tempoBpm: 60 * bps }) }, 400, step);
    const steps = strikes(out).map((s) => Math.floor((s.frame - 1 - START) / step)).filter((s) => s < 400);
    expect(steps).toEqual(Array.from({ length: 200 }, (_, i) => 2 * i));
  });
});

describe('Arpeggiator: its screen and its surface', () => {
  it('draws the Vine on the staff from what the unit plays', async () => {
    const { vineScreen } = await import('../../../../src/audio/modules/midi-effects/arpeggiator/v1/screen');
    const context = { held: [{ key: 60, vel: 100 }, { key: 64, vel: 100, latched: true }], transport: { beats: 0.3, running: true, bar: { n: 4, d: 1 } } };
    const screen = vineScreen({ hold: 'on' }, { context });
    // 0.3 beats at 1/16 is step 1: the second note, E.
    expect(screen.stateLabel).toBe('E3');
    expect(screen.readouts?.map((r) => r.value)).toEqual(['Up · 1/16 · 50 %', '+12 st × 0 · Hold']);
    const scene = typeof screen.scene === 'function' ? screen.scene({ half: 2.5, unit: 60 }) : screen.scene;
    expect(scene?.some((item) => item.dash === '1.5 1.5')).toBe(true);
    expect(vineScreen({}, { context: { held: [] } }).stateLabel).toBe('No notes held');
    expect(vineScreen({}, { context: { ...context, transport: { ...context.transport, running: false } } }).stateLabel).toBe('Waits for Play · keys play plain');
  });

  it('takes the instrument surface with its keys and grid', async () => {
    const { surfacesFor } = await import('../../../../src/ui/react/regions/instrumentSurface');
    const lookup = (id: string) => MODULE_CATALOG.get(id)?.manifest;
    const synth = { slotId: 's', moduleId: 'ps.subtractive' };
    expect(surfacesFor([{ slotId: 'a', moduleId: 'ps.arpeggiator' }, synth] as never, lookup).map((t) => t.kind)).toEqual(['pianoRoll', 'keys', 'arpeggio']);
    expect(surfacesFor([{ slotId: 'a', moduleId: 'ps.stepSequencer' }, synth] as never, lookup).map((t) => t.kind)).toEqual(['pianoRoll', 'keys', 'steps']);
  });
});

describe('Arpeggiator: composed in a voice, as the Studio builds it', () => {
  it('arpeggiates inside its slot group and note-domain bypass', async () => {
    const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
    const libFaust = await loadLibFaust(fw);
    Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
    Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
    const generator = new fw.FaustMonoDspGenerator();
    await generator.compile(new fw.FaustCompiler(libFaust), 'psVoice', `nt = library("ps_notes.lib");
process = nt.chainEntry(${LANES}) : hgroup("s0", nt.bypass(${LANES}, 1, library("arpeggiator.dsp")[SLOT = 0;].notes(${LANES}))) : nt.toPlay(${LANES});`, '-I / -ftz 2');
    const factory = generator.factory!;
    const dspMeta = JSON.parse(factory.json);
    const composed: FaustArtifact = {
      processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
      wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
    };
    console.log('addresses', composed.paramAddresses.filter((a) => /order|rate|gate|psTime|bypass/.test(a)).join(' '));
    const worklet = createOfflineWorklet(composed, { sampleRate: SR });
    worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport() });
    C_E_G.forEach(({ pitch }, i) => worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'on', id: `k${i}`, pitch, velocity: 1, source: 'room', dimension: 'I', time: 0 }));
    const got = played(worklet.render(blocks(START + 6 * STEP + 2)), 6).map((p) => p.key);
    expect(got).toEqual([60, 64, 67, 60, 64, 67]);
  }, 60000);
});
