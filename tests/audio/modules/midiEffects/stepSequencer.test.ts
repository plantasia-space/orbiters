// @vitest-environment node
/**
 * Ephemeris (the step sequencer), compiled as a voice's note head plays it (the entry, then the
 * generator) and rendered through the committed worklet runtime on the transport's beat. Each check is
 * one of its SPEC's §13, and the main thread's arithmetic (steps.ts) is the oracle: what the unit
 * strikes, step by step, is what steps.ts says it plays.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../../src/audio/modules/engines/faust/musicalTime';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';
import stepSequencerModule, { STEP_SEQUENCER_MANIFEST } from '../../../../src/audio/modules/midi-effects/stepSequencer/latest';
import {
  DIRECTIONS, STEP_COUNT, euclidRow, stepFraction, patternKey, patternLabel, roomDraw, stepEvent, type StepContext,
} from '../../../../src/audio/modules/midi-effects/stepSequencer/v1/steps';
import { NOTE_VALUES, euclidOnset, noteValueIndex } from '../../../../src/audio/notes/timing';
import { enumOptions, listParams, validateDefinition } from '../../../../src/audio/modules/schema';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { QUANTIZE_PRESETS } from 'plantasia.space-design/react/timeline';
import { scaleMask, type Tonality } from '../../../../src/sync/tonality';
import type { ParamValues } from '../../../../src/rack/types';

const SR = 48000;
const LANES = 4;
/** The transport starts here: the unit's pattern tables are full by then (32 samples). */
const START = 256;
/** 120 BPM: a beat is 24 000 samples, a sixteenth 6 000. */
const STEP = 6000;
const C3 = 60;

let artifact: FaustArtifact;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const compiler = new fw.FaustCompiler(libFaust);
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(compiler, 'psVoice', `import("stdfaust.lib"); nt = library("ps_notes.lib");
process = nt.chainEntry(${LANES}) : library("stepSequencer.dsp")[SLOT = 0;].notes(${LANES}) : nt.toPlay(${LANES});`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  artifact = {
    processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
}, 120000);

const LABELS = STEP_SEQUENCER_MANIFEST.render === 'faust' ? STEP_SEQUENCER_MANIFEST.dsp.controls : {};

/** A value as its control holds it: an option's index for an enum. */
const sent = (key: string, value: number | string) =>
  (typeof value === 'number' ? value : enumOptions(STEP_SEQUENCER_MANIFEST, key).findIndex((option) => option.value === value));

const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: START, tempoBpm: 120, bar: { n: 4, d: 1 }, ...patch,
});

interface Run {
  values?: ParamValues;
  tonality?: Tonality;
  room?: number;
  /** Keys held from a frame (and released at `off`). */
  keys?: { pitch: number; at: number; off?: number }[];
  transport?: TransportMessage;
}

function setValues(worklet: OfflineWorklet, values: ParamValues): void {
  Object.entries(values).forEach(([key, value]) => {
    const label = LABELS[key];
    if (!label) throw new Error(`no control for ${key}`);
    worklet.post({ type: 'param', data: { path: `/psVoice/${label}`, value: sent(key, value as number | string) }, frame: 0 });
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
  keys.forEach(({ pitch, at, off }, i) => {
    const note = { id: `k${i}`, pitch, velocity: 1, source: 'room', dimension: 'I' };
    worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'on', ...note, time: at / SR });
    if (off !== undefined) worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', ...note, time: off / SR });
  });
  return worklet;
}

/** Frames rounded up to whole blocks. */
const blocks = (frames: number) => Math.ceil(frames / 128) * 128;

interface Strike { frame: number; key: number; vel: number }

/** The notes the pattern's lane (lane 0) strikes: where its gate rises, with the key and velocity it carries. */
function strikes(out: Float32Array[]): Strike[] {
  const [gate, key, vel] = out;
  const found: Strike[] = [];
  for (let f = 1; f < gate.length; f += 1) if (gate[f] > 0 && gate[f - 1] <= 0) found.push({ frame: f, key: key[f], vel: vel[f] });
  return found;
}

/** The step a strike belongs to: it lands on the sample after its step starts. */
const stepOf = (strike: Strike, step = STEP) => Math.round((strike.frame - 1 - START) / step);

/** What steps.ts says the unit strikes over `count` steps. */
function expected(values: ParamValues, count: number, context: StepContext = {}): { s: number; key: number; vel: number }[] {
  return Array.from({ length: count }, (_, s) => stepEvent(values, s, { running: true, ...context }))
    .filter((ev) => ev.plays).map((ev) => ({ s: ev.s, key: ev.key, vel: ev.vel }));
}

/** Every step on, one note each (0, 1, 2, … semitones), so a step's key names it. */
function ladder(count = 16): ParamValues {
  const values: ParamValues = {};
  for (let i = 0; i < STEP_COUNT; i += 1) {
    values[patternKey('on', i)] = i < count ? 1 : 0;
    values[patternKey('note', i)] = i % 25;
    values[patternKey('vel', i)] = 20 + i;
  }
  return values;
}

const render = (run: Run, steps: number, step = STEP) => unit(run).render(blocks(START + steps * step + 2));
/** The strikes of the first `count` steps, by step. */
const played = (out: Float32Array[], count = Infinity, step = STEP) =>
  strikes(out).map((s) => ({ s: stepOf(s, step), key: s.key, vel: s.vel })).filter((p) => p.s < count);

describe('Ephemeris: the definition', () => {
  it('is valid, in the catalogue, and binds every parameter to a control', () => {
    expect(validateDefinition(stepSequencerModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.stepSequencer')).toBe(stepSequencerModule);
    // The 192 step values; then which pattern plays, the switch waiting, and Mutate's amount: the surface's, never a control.
    expect(listParams(STEP_SEQUENCER_MANIFEST).filter(({ param }) => param.pattern && !param.ui)).toHaveLength(192);
    expect(listParams(STEP_SEQUENCER_MANIFEST).filter(({ param }) => param.ui).map(({ param }) => param.key)).toEqual(['pattern', 'patternNext', 'patternAt', 'euclidMutate']);
    expect(patternLabel('on', 0)).toBe('on1');
    expect(patternLabel('chance', 31)).toBe('chance32');
  });

  it('counts its steps in the library\'s quantize rates, in their order, with its own dotted ones, longest first', () => {
    const ids = NOTE_VALUES.map((r) => r.id);
    const presets = QUANTIZE_PRESETS.filter((preset: { id: string }) => preset.id !== 'none');
    expect(ids.filter((id) => presets.some((r: { id: string }) => r.id === id))).toEqual(presets.map((r: { id: string }) => r.id));
    expect(ids.filter((id) => !presets.some((r: { id: string }) => r.id === id))).toEqual(['1/4D', '1/8D', '1/16D', '1/32T']);
    // A sweep of the index only ever shortens the step (a bar counted at 4/4).
    const beats = NOTE_VALUES.map((_, i) => { const { n, d } = stepFraction(i); return n / d; });
    beats.slice(1).forEach((b, i) => expect(b).toBeLessThan(beats[i]));
  });

  it('keeps the seeded draw the unit makes (ps_notes.lib)', async () => {
    // The unit's draw on its own lane, against the main thread's, for a few rooms and steps.
    const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
    const libFaust = await loadLibFaust(fw);
    Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
    const g = new fw.FaustMonoDspGenerator();
    await g.compile(new fw.FaustCompiler(libFaust), 'd', 'nt = library("ps_notes.lib"); process = nt.draw(3, nentry("s", 0, 0, 16000000, 1)), nt.draw(65539, nentry("s", 0, 0, 16000000, 1));', '-ftz 2');
    const p = await g.createOfflineProcessor(SR, 128);
    for (const [room, s] of [[0, 0], [0, 7], [12345, 99], [16777215, 15000000]]) {
      p.setParamValue('/d/psNotesRoom', room);
      p.setParamValue('/d/s', s);
      const [a, b] = p.render([], 128);
      expect(a[127]).toBe(roomDraw(room, 3, s));
      expect(b[127]).toBe(roomDraw(room, 65539, s));
    }
  }, 60000);
});

describe("Ephemeris: following the Orbiter's tonality, on its panel", () => {
  const pitch = (values: ParamValues, tonality?: Tonality) => {
    const group = modulePanelProps(stepSequencerModule, values, { context: tonality ? { tonality } : {}, onParamChange: () => {} }).groups.find((g) => g.id === 'pitch')!;
    const modes = group.modes as readonly { id: string; value: string; locked?: boolean; lockNote?: string }[];
    return { root: group.controls.find((c) => c.id === 'root')!, scale: modes.find((m) => m.id === 'scale')! };
  };
  const own = { root: 2, scale: 'dorian' };

  it('shows the key and scale it follows, locked, never "n/a"', () => {
    const { root, scale } = pitch(own, { root: 7, scale: 'minor' });
    expect([root.value, root.locked, root.na, root.format!(root.value)]).toEqual([7, true, undefined, 'G']);
    expect(root.lockNote).toBe("following the Orbiter's tonality");
    expect([scale.value, scale.locked]).toEqual(['minor', true]);
  });

  it('reads "No scale" when the Orbiter has none, and its own values once Follow is off', () => {
    expect(pitch(own, { root: 0, scale: null }).scale.value).toBe('none');
    const { root, scale } = pitch({ ...own, followTonality: 'off' }, { root: 7, scale: 'minor' });
    expect([root.value, !!root.locked, scale.value, !!scale.locked]).toEqual([2, false, 'dorian', false]);
  });
});

describe('Ephemeris: what it plays (SPEC §13)', () => {
  it('1. starts each step on its sample: straight rates exactly, triplets within a sample and never drifting', () => {
    for (const [id, step, exact] of [['1/16', 6000, true], ['1/8', 12000, true], ['1/16T', 4000, false], ['1/4T', 16000, false], ['1/8D', 18000, true], ['1/16D', 9000, true], ['1/32T', 2000, false]] as const) {
      const rate = noteValueIndex(id);
      const frames = strikes(render({ values: { ...ladder(), rate } }, 16, step)).map((s) => s.frame);
      expect(frames.length).toBeGreaterThanOrEqual(16);
      expect(frames[0]).toBe(START + 1);
      // A third of a beat has no exact float: the beat crosses it on the sample, or the next one.
      frames.slice(0, 16).forEach((f, n) => expect(Math.abs(f - (START + 1 + n * step)), id).toBeLessThanOrEqual(exact ? 0 : 1));
    }
  });

  it('2. runs each direction as steps.ts does, for loops of 1 … 8', () => {
    for (const direction of DIRECTIONS) {
      for (let length = 1; length <= 8; length += 1) {
        const values = { ...ladder(), direction, length, start: 3 };
        expect(played(render({ values }, 2 * length + 2), 2 * length + 2), `${direction} ${length}`).toEqual(expected(values, 2 * length + 2));
      }
    }
  }, 120000);

  it('3. plays an edit on the next pass, with no recompile', () => {
    const values = { ...ladder(4), length: 4 };
    const worklet = unit({ values });
    const first = worklet.render(blocks(START + 4 * STEP));
    // Between passes: step 2 goes up to 12.
    setValues(worklet, { [patternKey('note', 1)]: 12 });
    const second = worklet.render(blocks(4 * STEP + 2));
    const keys = [...strikes(first), ...strikes(second).map((s) => ({ ...s, frame: s.frame + first[0].length }))].map((s) => s.key);
    expect(keys.slice(0, 8)).toEqual([C3, C3 + 1, C3 + 2, C3 + 3, C3, C3 + 12, C3 + 2, C3 + 3]);
  });

  it('4. rolls its chance from the room, the same on every peer', () => {
    const values: ParamValues = { ...ladder(16) };
    for (let i = 0; i < 16; i += 1) values[patternKey('chance', i)] = 50;
    // The unit follows steps.ts, roll for roll, in two rooms.
    for (const room of [0, 4242]) expect(played(render({ values, room }, 48), 48)).toEqual(expected(values, 48, { room }));
    expect(played(render({ values, room: 0 }, 48))).not.toEqual(played(render({ values, room: 4242 }, 48)));
    // 100 % always plays; 0 % never; 50 % half the time over 10 000 steps.
    const share = (chance: number) => Array.from({ length: 10000 }, (_, s) => stepEvent({ ...values, [patternKey('chance', s % 16)]: chance }, s, { room: 7 }))
      .filter((ev) => ev.plays).length / 10000;
    expect(share(100)).toBe(1);
    expect(share(0)).toBe(0);
    expect(Math.abs(share(50) - 0.5)).toBeLessThan(0.02);
  }, 60000);

  it('5. holds a long note over the rests after it, and strikes the next note afresh', () => {
    const values: ParamValues = { ...ladder(0), [patternKey('on', 0)]: 1, [patternKey('len', 0)]: 2, [patternKey('on', 4)]: 1 };
    const [gate] = render({ values }, 6);
    expect(gate[START + Math.round(1.5 * STEP)]).toBe(1); // held over the rest at step 2
    expect(gate[START + Math.round(2.5 * STEP)]).toBe(0); // two steps long
    // A note into the next one: low for a sample where the next strikes.
    const legato = { ...values, [patternKey('len', 0)]: 16, [patternKey('on', 4)]: 1 };
    const [g] = render({ values: legato }, 6);
    expect(g[START + 4 * STEP - 1]).toBe(1);
    expect(g[START + 4 * STEP]).toBe(0);
    expect(g[START + 4 * STEP + 1]).toBe(1);
  });

  it('6. follows the tonality: snapped down to the scale, on the root, or its own', () => {
    const values: ParamValues = { ...ladder(0), [patternKey('on', 0)]: 1, [patternKey('note', 0)]: 4, length: 1 };
    const first = (run: Run) => strikes(render(run, 1))[0].key;
    expect(first({ values, tonality: { root: 0, scale: 'major' } })).toBe(64); // E
    expect(first({ values, tonality: { root: 0, scale: 'minor' } })).toBe(63); // E♭
    expect(first({ values, tonality: { root: 2, scale: null } })).toBe(66); // D + 4
    // Not following: its own root and scale.
    expect(first({ values: { ...values, followTonality: 'off', root: 9, scale: 'minor' }, tonality: { root: 0, scale: 'major' } })).toBe(72); // A + 3
  });

  it('7. moves the pattern by the lowest held key, in degrees, and back when released', () => {
    const values = { ...ladder(4), length: 4 };
    const tonality: Tonality = { root: 0, scale: 'major' };
    // E held from step 1 to step 6 (in C major: two degrees up).
    const keys = [{ pitch: 64, at: START + STEP / 2, off: START + 5 * STEP + STEP / 2 }, { pitch: 72, at: START + STEP / 2 }];
    const got = played(render({ values, tonality, keys }, 8), 8).map((p) => p.key);
    const lowest = (s: number) => (s >= 1 && s <= 5 ? 64 : s >= 6 ? 72 : null);
    expect(got).toEqual(Array.from({ length: 8 }, (_, s) => stepEvent(values, s, { tonality, running: true, lowestHeld: lowest(s) }).key));
    // Step 2's C♯ snaps to C in C major; E held moves it two degrees up, to E.
    expect(got[1]).toBe(64);
  });

  it('7. stopped, the keys play plain on their own lanes', () => {
    const out = render({ values: ladder(), transport: transport({ running: false }), keys: [{ pitch: 67, at: 1000 }] }, 2);
    const lanes = Array.from({ length: LANES }, (_, i) => out[3 * i]);
    const lane = lanes.findIndex((g) => g[5000] > 0);
    expect(lane).toBeGreaterThanOrEqual(0);
    expect(out[3 * lane + 1][5000]).toBe(67);
  });

  it('8. lets lanes loop over their own lengths, coming back round together', () => {
    const values: ParamValues = { ...ladder(16), octLength: 3, velLength: 5 };
    for (let i = 0; i < 3; i += 1) values[patternKey('oct', i)] = i - 1;
    expect(played(render({ values }, 40), 40)).toEqual(expected(values, 40));
    const signature = (s: number) => { const ev = stepEvent(values, s); return `${ev.key}/${ev.vel}`; };
    const period = Array.from({ length: 241 }, (_, p) => p).slice(1).find((p) => Array.from({ length: 480 }, (_, s) => signature(s) === signature(s + p)).every(Boolean));
    expect(period).toBe(240);
  });

  it('9. plays the same steps for every peer from the beat', () => {
    const values: ParamValues = { ...ladder(16), direction: 'random' };
    for (let i = 0; i < 16; i += 1) values[patternKey('chance', i)] = 70;
    expect(played(render({ values, room: 9 }, 32))).toEqual(played(render({ values, room: 9 }, 32)));
    // A peer joining at beat 2 plays what everyone plays from there.
    const late = played(render({ values, room: 9, transport: transport({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 2 }) }, 16), 16).map((p) => ({ ...p, s: p.s + 8 }));
    expect(late).toEqual(expected(values, 24, { room: 9 }).filter((p) => p.s >= 8));
  });

  it('10. starts on a step, re-anchors on a seek, and ends its note on Stop', () => {
    const values = { ...ladder(16), [patternKey('len', 0)]: 16 };
    // Play from a tenth of a beat: the first note is the next step's, never a part of one.
    const mid = played(render({ values, transport: transport({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.1 }) }, 3));
    expect(mid[0]).toMatchObject({ key: C3 + 1 });
    // Stop while a long note sounds: it ends.
    const worklet = unit({ values });
    worklet.render(blocks(START + STEP));
    worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport({ epoch: 2, running: false, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.3, atFrame: worklet.currentFrame }) });
    const [gate] = worklet.render(1024);
    expect(gate[1000]).toBe(0);
  });
});

describe('Ephemeris: Euclid, live', () => {
  /** Every step on with its own note, so a strike names the stored step it read. */
  const base = (length: number, start = 1): ParamValues => ({ ...ladder(32), length, start });

  it('plays its rhythm in place of the On row, for loops of 1 … 32, as steps.ts and the design library say', () => {
    for (let length = 1; length <= 32; length += 1) {
      const hits = 1 + ((length * 5) % Math.max(1, length));
      const rotate = (length * 3) % 7;
      // The stored row is the opposite of what Euclid plays wherever it can be: it must not be read.
      const values: ParamValues = { ...base(length, 1 + (length % 5)), euclid: 'on', euclidHits: hits, euclidRotate: rotate };
      const row = euclidRow(values);
      for (let i = 0; i < STEP_COUNT; i += 1) values[patternKey('on', i)] = row[i] ? 0 : 1;
      const steps = Math.min(40, 2 * length + 3);
      expect(played(render({ values }, steps), steps), `L ${length}, ${hits} hits, turned ${rotate}`).toEqual(expected(values, steps));
      // The model, against the rhythm written out: j · hits mod L < hits, turned.
      const rhythm = Array.from({ length }, (_, p) => { const j = (((p - rotate) % length) + length) % length; return (j * hits) % length < hits; });
      expect(Array.from({ length }, (_, p) => euclidOnset(p, length, hits, rotate))).toEqual(rhythm);
      expect(rhythm.filter(Boolean)).toHaveLength(Math.min(hits, length));
    }
  }, 120000);

  it('follows Hits and Rotate at every value, in every direction, with the chance lane still deciding', () => {
    for (const direction of DIRECTIONS) {
      for (const [hits, rotate] of [[0, 0], [1, 0], [3, 2], [5, 0], [7, 31], [16, 5], [32, 0]] as const) {
        const values: ParamValues = { ...base(16), direction, euclid: 'on', euclidHits: hits, euclidRotate: rotate, [patternKey('chance', 2)]: 0, [patternKey('chance', 5)]: 40 };
        expect(played(render({ values, room: 77 }, 34), 34), `${direction} ${hits}/${rotate}`).toEqual(expected(values, 34, { room: 77 }));
      }
    }
  }, 120000);

  it('leaves the notes, octaves, lengths and velocities as they are, and the stored row untouched when turned off', () => {
    const values: ParamValues = { ...base(16), euclid: 'on', euclidHits: 5 };
    const on = played(render({ values }, 16), 16);
    expect(on.map((p) => p.s)).toEqual([0, 4, 7, 10, 13]);
    on.forEach((p) => expect([p.key, p.vel]).toEqual([C3 + (p.s % 25), 20 + p.s]));
    expect(played(render({ values: { ...values, euclid: 'off' } }, 16), 16)).toHaveLength(16);
  });
});

describe('Ephemeris off a whole number of samples per step', () => {
  it('strikes each step that plays once, on its step, at 120.51 BPM (5 974.6 samples a sixteenth)', () => {
    // A trigger counted apart from the step index rounded a sample early here: it read the step before,
    // so a note went missing and the one before it played twice.
    const bps = 2.0085;
    const step = SR / (bps * 4);
    const out = unit({ transport: transport({ beatsPerSec: bps, tempoBpm: bps * 60 }) }).render(blocks(START + 400 * step));
    const at = strikes(out).map((x) => (x.frame - 1 - START) / step);
    expect(at.map(Math.round)).toEqual(Array.from({ length: 101 }, (_, i) => 4 * i));
    at.forEach((x) => expect(Math.abs(x - Math.round(x)) * step).toBeLessThanOrEqual(1));
  }, 120000);
});

describe('Ephemeris starting on a step', () => {
  it('starts once, never a negative gate, when Play lands on a boundary the step also changes on', () => {
    // Stopped on step 4 (beat 0.75), then Play from step 5 (beat 1) with no seek: on that sample the
    // step changes and the transport starts, and both used to count, a strike of 2.
    const worklet = unit({ values: ladder(), transport: transport({ running: false, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.75, atFrame: 0 }) });
    worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport({ running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 1, atFrame: START }) });
    const out = worklet.render(blocks(START + 2 * STEP));
    expect(Math.min(...out[0])).toBeGreaterThanOrEqual(0);
    expect(strikes(out)[0].frame).toBe(START + 1);
  }, 120000);
});

