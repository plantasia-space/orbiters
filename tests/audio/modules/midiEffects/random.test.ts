// @vitest-environment node
/**
 * Random, compiled as a voice's note head plays it (the entry, then the effect) and rendered through
 * the committed worklet runtime. Each check is one of its SPEC's §9; the main thread's list and move
 * (notes.ts) are the oracle for where a moved note may land.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';
import randomModule, { RANDOM_MANIFEST } from '../../../../src/audio/modules/midi-effects/random/latest';
import { movesOf, moveKey } from '../../../../src/audio/modules/midi-effects/random/v1/notes';
import { enumOptions, validateDefinition } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { normalizeRack, validateRack } from '../../../../src/rack/index';
import { makeRack } from '../../../rack/fixtures';
import { scaleMask, type Tonality } from '../../../../src/sync/tonality';
import type { ParamValues } from '../../../../src/rack/types';

const SR = 48000;

let fw: typeof FaustWasm;
let compiler: InstanceType<typeof FaustWasm.FaustCompiler>;
const artifacts = new Map<number, FaustArtifact>();
const codes = new Map<number, Uint8Array>();

beforeAll(async () => {
  fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  compiler = new fw.FaustCompiler(libFaust);
}, 120000);

/** The head as the composer writes it, n lanes, in its note-domain bypass. */
async function head(n: number): Promise<FaustArtifact> {
  const kept = artifacts.get(n);
  if (kept) return kept;
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(compiler, 'psVoice', `import("stdfaust.lib"); nt = library("ps_notes.lib");
process = nt.chainEntry(${n}) : hgroup("s0", nt.bypass(${n}, 1, library("random.dsp")[SLOT = 0;].notes(${n}))) : nt.toPlay(${n});`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  const artifact: FaustArtifact = {
    processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
  artifacts.set(n, artifact);
  codes.set(n, factory.code);
  return artifact;
}

const LABELS: Readonly<Record<string, string>> = RANDOM_MANIFEST.render === 'faust' ? RANDOM_MANIFEST.dsp.controls : {};
const sent = (key: string, value: number | string) =>
  (typeof value === 'number' ? value : enumOptions(RANDOM_MANIFEST, key).findIndex((option) => option.value === value));

/** A note on a frame, held `length` frames. */
/** `beat`: the beat its player stamped it with (120 BPM from frame 0 unless given: where it was played). */
interface Note { pitch: number; at: number; length?: number; vel?: number; beat?: number }

/** Frames a beat, at 120 BPM. */
const BEAT = 24000;

function setValues(worklet: OfflineWorklet, values: ParamValues, frame = 0): void {
  Object.entries(values).forEach(([key, value]) => {
    const label = LABELS[key];
    if (!label) throw new Error(`no control for ${key}`);
    worklet.post({ type: 'param', data: { path: `/psVoice/s0/${label}`, value: sent(key, value as number | string) }, frame });
  });
}

function setTonality(worklet: OfflineWorklet, tonality: Tonality, frame = 0): void {
  worklet.post({ type: 'param', data: { path: '/psVoice/s0/psTonalityRoot', value: tonality.root }, frame });
  worklet.post({ type: 'param', data: { path: '/psVoice/s0/psTonalityMask', value: scaleMask(tonality.scale) }, frame });
}

interface Options { room?: number; carry?: readonly number[]; tonality?: Tonality }

async function unit(n: number, values: ParamValues, notes: Note[], { room = 0, carry, tonality }: Options = {}): Promise<OfflineWorklet> {
  const worklet = createOfflineWorklet(await head(n), { sampleRate: SR });
  setValues(worklet, values);
  if (tonality) setTonality(worklet, tonality);
  worklet.post({ type: 'param', data: { path: '/psVoice/s0/psNotesRoom', value: room }, frame: 0 });
  carry?.forEach((value, c) => worklet.post({ type: 'param', data: { path: `/psVoice/s0/carry${c}`, value }, frame: 0 }));
  notes.forEach(({ pitch, at, length = 400, vel = 100, beat = at / BEAT }, i) => {
    const note = { id: `n${i}`, pitch, velocity: vel / 127, source: 'room', dimension: 'I' };
    worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'on', ...note, beat, time: at / SR });
    worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', ...note, time: (at + length) / SR });
  });
  return worklet;
}

const blocks = (frames: number) => Math.ceil(frames / 128) * 128;

interface Struck { frame: number; lane: number; key: number; vel: number }

/** Every note out, in order. */
function struck(out: Float32Array[], n: number): Struck[] {
  const found: Struck[] = [];
  for (let lane = 0; lane < n; lane += 1) {
    const [gate, key, vel] = [out[3 * lane], out[3 * lane + 1], out[3 * lane + 2]];
    for (let f = 1; f < gate.length; f += 1) {
      if (gate[f] > 0 && gate[f - 1] <= 0) found.push({ frame: f, lane, key: key[f], vel: vel[f] });
    }
  }
  return found.sort((a, b) => a.frame - b.frame || a.key - b.key);
}

/** Four lanes take the notes in turn: each lane is free again well past its release. */
const LANES = 4;
const GAP = 3000;

/** Notes played one after another, `pitch(i)` each; the key each comes out at, in order. */
async function keys(values: ParamValues, count: number, pitch: (i: number) => number, options?: Options): Promise<number[]> {
  const notes = Array.from({ length: count }, (_, i) => ({ pitch: pitch(i), at: 500 + GAP * i }));
  const out = (await unit(LANES, values, notes, options)).render(blocks(800 + GAP * count));
  const s = struck(out, LANES);
  expect(s).toHaveLength(count);
  return s.map((x) => x.key);
}

const C_MAJOR: Tonality = { root: 0, scale: 'major' };
const ALWAYS = { chance: 100 };

describe('Random: the definition', () => {
  it('is valid, in the catalogue, and binds every parameter', () => {
    expect(validateDefinition(randomModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.random')?.kind).toBe('midi');
  });

  it('mirrors Chance 0 % as the identity, and passes the note above it (the unit draws)', () => {
    for (let key = 0; key < 128; key += 1) {
      expect(randomModule.routeNote({}, {}, { key, vel: 90 })).toEqual({ key, vel: 90 });
      expect(randomModule.routeNote({ chance: 50 }, {}, { key, vel: 90 })).toEqual({ key, vel: 90 });
    }
  });

  it('lists the moves in the walk\'s order: ± interleaves up and down', () => {
    expect(movesOf({ choices: 3, sign: 'up' })).toEqual([1, 2, 3]);
    expect(movesOf({ choices: 3, sign: 'down' })).toEqual([-1, -2, -3]);
    expect(movesOf({ choices: 2 })).toEqual([1, -1, 2, -2]);
  });

  it('keeps a rack with an axis on semitones and one on degrees through a round trip, either way switched', () => {
    for (const followTonality of ['on', 'off']) {
      const raw = makeRack();
      const dim = raw.bodies.world.dimensions[0];
      dim.sound.rack = [
        { slotId: 'r', moduleId: 'ps.random', moduleVersion: '1.0.0', params: { chance: 40, followTonality } },
        { slotId: 'i', moduleId: 'ps.subtractive', moduleVersion: '1.0.0', params: {} },
      ];
      dim.axes.x.mappings = [{ module: 'r', parameter: 'semitones', min: 12, equilibrium: 12, max: 7 }];
      dim.axes.y.mappings = [{ module: 'r', parameter: 'degrees', min: 7, equilibrium: 7, max: 2 }];
      const rack = normalizeRack(raw)!;
      const again = normalizeRack(JSON.parse(JSON.stringify(rack)))!;
      expect(again).toEqual(rack);
      const world = again.bodies.world.dimensions[0];
      expect(world.axes.x.mappings.map((m) => m.parameter)).toEqual(['semitones']);
      expect(world.axes.y.mappings.map((m) => m.parameter)).toEqual(['degrees']);
      const resolveNotes = (id: string, version: string | null, params: ParamValues) => MODULE_CATALOG.resolveNotes(id, version, params);
      const resolveKind = (id: string) => MODULE_CATALOG.get(id)?.kind;
      const issues = validateRack(again, { resolveNotes, resolveKind }).errors.filter((e) => JSON.stringify(e).includes('"r"'));
      expect(issues).toEqual([]);
    }
  });
});

describe('Random (SPEC §9)', { timeout: 120000 }, () => {
  it('passes every note bit-exact at its defaults, across 1 … 16 lanes', async () => {
    const all = Array.from({ length: 128 }, (_, i) => i);
    expect(await keys({}, 128, (i) => all[i])).toEqual(all);
    for (const n of [1, 16]) {
      const notes = Array.from({ length: n }, (_, i) => ({ pitch: 30 + 5 * i, at: 500 + 3 * i, length: 2000, vel: 7 + 8 * i }));
      const out = (await unit(n, {}, notes)).render(blocks(3000));
      expect(struck(out, n).map((s) => [s.key, s.vel]).sort((a, b) => a[0] - b[0])).toEqual(notes.map((x) => [x.pitch, x.vel]));
    }
  });

  it('at Chance 100 %, Choices 1, 12 st: + moves every note up an octave, − down, ± both ways', async () => {
    const line = (i: number) => 48 + (i % 24);
    expect(await keys({ ...ALWAYS, sign: 'up' }, 24, line)).toEqual(Array.from({ length: 24 }, (_, i) => line(i) + 12));
    expect(await keys({ ...ALWAYS, sign: 'down' }, 24, line)).toEqual(Array.from({ length: 24 }, (_, i) => line(i) - 12));
    const both = await keys(ALWAYS, 100, line);
    both.forEach((k, i) => expect([line(i) - 12, line(i) + 12]).toContain(k));
    expect(both.filter((k, i) => k > line(i)).length).toBeGreaterThan(20);
    expect(both.filter((k, i) => k < line(i)).length).toBeGreaterThan(20);
  });

  it('draws each note of a repeated key afresh: the entry counts the notes of its pitch class', async () => {
    const got = await keys({ chance: 50, semitones: 1 }, 40, () => 60);
    expect(new Set(got)).toEqual(new Set([59, 60, 61]));
  });

  it('counts degrees of the Orbiter\'s scale: C → E, G or B; B ± 1 deg → C or A; C♯ keeps its offset', async () => {
    const thirds = await keys({ ...ALWAYS, sign: 'up', choices: 3, followTonality: 'on', degrees: 2 }, 60, () => 60, { tonality: C_MAJOR });
    expect(new Set(thirds)).toEqual(new Set([64, 67, 71]));
    const b = await keys({ ...ALWAYS, choices: 1, followTonality: 'on', degrees: 1 }, 40, () => 71, { tonality: C_MAJOR });
    expect(new Set(b)).toEqual(new Set([69, 72]));
    expect(await keys({ ...ALWAYS, sign: 'up', followTonality: 'on', degrees: 2 }, 1, () => 61, { tonality: C_MAJOR })).toEqual([65]);
    // No scale: a degree is a semitone.
    expect(await keys({ ...ALWAYS, sign: 'up', followTonality: 'on', degrees: 2 }, 1, () => 60)).toEqual([62]);
  });

  it('agrees with the main thread\'s moves in a pentatonic, every key a moved note can land on', async () => {
    const tonality: Tonality = { root: 2, scale: 'majorPentatonic' };
    const values = { ...ALWAYS, choices: 4, followTonality: 'on', degrees: 3 };
    const line = (i: number) => 40 + ((i * 7) % 48);
    const got = await keys(values, 120, line, { tonality });
    got.forEach((k, i) => expect(movesOf(values).map((m) => moveKey(values, tonality, line(i), m))).toContain(k));
  });

  it('at Chance 50 % moves about half the notes, never to a key outside the list', async () => {
    const values = { chance: 50, choices: 2 };
    const line = (i: number) => 36 + ((i * 5) % 60);
    const got = await keys(values, 1000, line, { room: 9 });
    const moved = got.filter((k, i) => k !== line(i)).length;
    expect(moved).toBeGreaterThan(430);
    expect(moved).toBeLessThan(570);
    got.forEach((k, i) => expect([line(i), ...movesOf(values).map((m) => moveKey(values, null, line(i), m))]).toContain(k));
  });

  it('alternates as one walk: +12, −12, +12 …, and keeps the walk at Chance 50 %', async () => {
    const line = (i: number) => 60 + ((i * 3) % 12);
    const flip = await keys({ ...ALWAYS, mode: 'alternate' }, 12, line);
    expect(flip).toEqual(Array.from({ length: 12 }, (_, i) => line(i) + (i % 2 ? -12 : 12)));
    const half = await keys({ chance: 50, mode: 'alternate', choices: 2 }, 200, line, { room: 3 });
    const list = movesOf({ choices: 2 });
    const moved = half.map((k, i) => (k === line(i) ? null : k - line(i)));
    expect(moved.filter((m) => m !== null).length).toBeGreaterThan(60);
    moved.forEach((m, i) => { if (m !== null) expect(m).toBe(12 * list[i % list.length]); });
  });

  it('folds past the MIDI range by octaves: 120 + 12 st → 120, 3 − 12 st → 3, 110 + 24 st → 122', async () => {
    expect(await keys({ ...ALWAYS, sign: 'up' }, 1, () => 120)).toEqual([120]);
    expect(await keys({ ...ALWAYS, sign: 'down' }, 1, () => 3)).toEqual([3]);
    expect(await keys({ ...ALWAYS, sign: 'up', semitones: 24 }, 1, () => 110)).toEqual([122]);
  });

  describe('rooms: every peer draws the same notes', () => {
    const line = [60, 64, 67, 72, 61, 60, 64, 70, 66, 60, 62, 65];
    // Stamped where the player played them: a peer that hears them `offset` late has the same stamps.
    const notes = (offset: number, list = line): Note[] => list.map((pitch, i) => ({ pitch, at: 500 + offset + GAP * i, beat: (500 + GAP * i) / BEAT }));
    const play = async (values: ParamValues, offset: number, options: Options = {}, list = notes(offset)) =>
      struck((await unit(LANES, values, list, { room: 77, ...options })).render(blocks(Math.max(...list.map((note) => note.at)) + 2000)), LANES).map((s) => s.key);
    const RANDOM = { chance: 60, choices: 3 };
    const WALK = { chance: 60, choices: 3, mode: 'alternate' };

    it('moves the same notes the same way on a peer that hears every note a sixteenth late', async () => {
      for (const values of [RANDOM, WALK]) {
        const early = await play(values, 0);
        expect(early.some((k, i) => k !== line[i])).toBe(true);
        expect(await play(values, 6000)).toEqual(early);
      }
    });

    it('draws a chord\'s notes apart, the same on every peer, struck in any lane order', async () => {
      // Octave moves keep a note's pitch class: each note of the chord is known by it.
      const chord = (order: number[]) => order.map((pitch) => ({ pitch, at: 500, length: 1000 }));
      const run = async (values: ParamValues, order: number[]) => {
        const out = (await unit(4, values, chord(order), { room: 5 })).render(blocks(2000));
        const moves: Record<number, number> = {};
        struck(out, 4).forEach((x) => { const k = order.find((p) => p % 12 === x.key % 12)!; moves[k] = x.key - k; });
        return moves;
      };
      const random = { ...ALWAYS, choices: 3 };
      const a = await run(random, [60, 71, 64, 67]);
      expect(await run(random, [67, 64, 71, 60])).toEqual(a);
      expect(new Set(Object.values(a)).size).toBeGreaterThan(1);
      // Alternate: the chord's notes take successive places of the walk, by key.
      const walk = { ...ALWAYS, choices: 2, mode: 'alternate' };
      expect(await run(walk, [67, 60, 71, 64])).toEqual({ 60: 12, 64: -12, 67: 24, 71: -24 });
    });

    it('lets a joiner match from its first note: handed nothing for Random, the walk\'s count for Alternate', async () => {
      const late = notes(0).slice(7);
      expect(await play(RANDOM, 0, {}, late)).toEqual((await play(RANDOM, 0)).slice(7));
      const walked = (await play(WALK, 0)).slice(7);
      expect(await play(WALK, 0, { carry: [7] }, late)).toEqual(walked);
      expect(await play(WALK, 0, {}, late)).not.toEqual(walked);
    });

    it('moves a repeated key afresh each time it starts on another beat', async () => {
      const repeated = Array.from({ length: 12 }, (_, i) => ({ pitch: 60, at: 500 + GAP * i }));
      expect(new Set(await play(RANDOM, 0, {}, repeated)).size).toBeGreaterThan(2);
    });
  });

  it('keeps a held note at its key when Chance or the tonality changes; the next note takes the change', async () => {
    const worklet = await unit(1, { sign: 'up', followTonality: 'on', degrees: 1 }, [{ pitch: 60, at: 500, length: 3000 }, { pitch: 60, at: 500 + 12000, length: 500 }], { tonality: C_MAJOR });
    setValues(worklet, ALWAYS, 1500);
    const out = worklet.render(blocks(14000));
    expect(out[1][3000]).toBe(60);
    expect(struck(out, 1).map((s) => s.key)).toEqual([60, 62]);

    const held = await unit(1, { ...ALWAYS, sign: 'up', followTonality: 'on', degrees: 1 }, [{ pitch: 60, at: 500, length: 3000 }, { pitch: 60, at: 500 + 12000, length: 500 }], { tonality: C_MAJOR });
    setTonality(held, { root: 0, scale: 'minor' }, 1500);
    const out2 = held.render(blocks(14000));
    expect(out2[1][3000]).toBe(62);
    expect(struck(out2, 1).map((s) => s.key)).toEqual([62, moveKey({ followTonality: 'on', degrees: 1 }, { root: 0, scale: 'minor' }, 60, 1)]);
  });

  it('bypassed, from the next note on: the note passes as it came', async () => {
    const worklet = await unit(1, { ...ALWAYS, sign: 'up' }, [{ pitch: 60, at: 500 }, { pitch: 62, at: 500 + 12000 }]);
    worklet.post({ type: 'param', data: { path: '/psVoice/s0/bypass', value: 1 }, frame: 2000 });
    expect(struck(worklet.render(blocks(14000)), 1).map((s) => s.key)).toEqual([72, 62]);
  });

  it('reports the walk\'s count for the snapshot, and only that', async () => {
    const worklet = await unit(LANES, { chance: 30 }, [60, 72, 64, 60].map((pitch, i) => ({ pitch, at: 500 + GAP * i })));
    worklet.render(blocks(500 + GAP * 4 + 2000));
    const reported = new Map<string, number>();
    (worklet.processor.port as unknown as { sent: { type?: string; path?: string; value?: number }[] }).sent
      .forEach((m) => { if (m.type === 'out-param' && m.path) reported.set(m.path.slice(m.path.lastIndexOf('/') + 1), m.value!); });
    expect(reported.get('carried0')).toBe(4);
    expect([...reported.keys()].filter((name) => name.startsWith('carried'))).toEqual(['carried0']);
  });

  it('calls no transcendental function per sample (no pow, exp or log), at 16 lanes', async () => {
    await head(16);
    const imports = WebAssembly.Module.imports(new WebAssembly.Module(new Uint8Array(codes.get(16)!))).map((i) => i.name);
    expect(imports.filter((name) => /pow|exp|log|sin|cos|tan/.test(name))).toEqual([]);
  });
});
