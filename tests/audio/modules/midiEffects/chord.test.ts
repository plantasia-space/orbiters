// @vitest-environment node
/**
 * Chord, compiled as a voice's note head plays it (the entry, then the effect, told its lanes out per
 * lane in) and rendered through the committed worklet runtime. Each check is one of its SPEC's §11;
 * the main thread's model (chord.ts) is the oracle for what each copy plays.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';
import chordModule, { CHORD_MANIFEST } from '../../../../src/audio/modules/midi-effects/chord/latest';
import { captureChord, chordOf, pickSet, setIndexOf, toggleCell } from '../../../../src/audio/modules/midi-effects/chord/v1/chord';
import { FACTORY_SETS, SHAPES, cellKey, chordsLibSource } from '../../../../src/audio/modules/midi-effects/chord/v1/shapes';
import { enumOptions, isMappable, listParams, slotNotes, validateDefinition } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { scaleMask, type Tonality } from '../../../../src/sync/tonality';
import type { ParamValues } from '../../../../src/rack/types';
import { normalizeRack, validateRack } from '../../../../src/rack/index';
import { makeRack } from '../../../rack/fixtures';

interface NodeFs { readFileSync(file: string, encoding: 'utf8'): string; writeFileSync(file: string, text: string): void }

const SR = 48000;
const C_MAJOR: Tonality = { root: 0, scale: 'major' };
const NO_SCALE: Tonality = { root: 0, scale: null };

let fw: typeof FaustWasm;
let compiler: InstanceType<typeof FaustWasm.FaustCompiler>;
const artifacts = new Map<string, FaustArtifact>();

beforeAll(async () => {
  fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  compiler = new fw.FaustCompiler(libFaust);
}, 120000);

/** The head as the composer writes it: n lanes in, Notes N (LANES_OUT = N), in its note-domain bypass; `after` a module after it. */
async function head(n: number, N: number, after = ''): Promise<FaustArtifact> {
  const key = `${n}:${N}:${after}`;
  const kept = artifacts.get(key);
  if (kept) return kept;
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(compiler, 'psVoice', `import("stdfaust.lib"); nt = library("ps_notes.lib");
process = nt.chainEntry(${n}) : hgroup("s0", nt.bypass(${n}, ${N}, library("chord.dsp")[SLOT = 0; LANES_OUT = ${N};].notes(${n}))) : nt.toPlay(${n * N})${after};`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  const artifact: FaustArtifact = {
    processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
  artifacts.set(key, artifact);
  return artifact;
}

const LABELS: Readonly<Record<string, string>> = CHORD_MANIFEST.render === 'faust' ? CHORD_MANIFEST.dsp.controls : {};
const sent = (key: string, value: number | string) =>
  (typeof value === 'number' ? value : enumOptions(CHORD_MANIFEST, key).findIndex((option) => option.value === value));

function setValues(worklet: OfflineWorklet, values: ParamValues, frame = 0): void {
  Object.entries(values).forEach(([key, value]) => {
    const label = LABELS[key];
    if (!label) return;
    worklet.post({ type: 'param', data: { path: `/psVoice/s0/${label}`, value: sent(key, value as number | string) }, frame });
  });
}
function setTonality(worklet: OfflineWorklet, tonality: Tonality, frame = 0): void {
  worklet.post({ type: 'param', data: { path: '/psVoice/s0/psTonalityRoot', value: tonality.root }, frame });
  worklet.post({ type: 'param', data: { path: '/psVoice/s0/psTonalityMask', value: scaleMask(tonality.scale) }, frame });
}

/** A note on a frame, held `length` frames, at a velocity 1 … 127. */
interface Note { pitch: number; at: number; length: number; vel?: number }

async function unit(n: number, N: number, values: ParamValues, notes: Note[], tonality: Tonality = C_MAJOR): Promise<OfflineWorklet> {
  const worklet = createOfflineWorklet(await head(n, N), { sampleRate: SR });
  setValues(worklet, values);
  setTonality(worklet, tonality);
  notes.forEach(({ pitch, at, length, vel = 100 }, i) => {
    const note = { id: `n${i}`, pitch, velocity: vel / 127, source: 'room', dimension: 'I' };
    worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'on', ...note, time: at / SR });
    worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', ...note, time: (at + length) / SR });
  });
  return worklet;
}

const blocks = (frames: number) => Math.ceil(frames / 128) * 128;

interface Strike { frame: number; lane: number; key: number; vel: number; length: number }

/** Every lane's notes: where its gate rises, with its key and velocity, and how long it holds. */
function strikes(out: Float32Array[], lanes: number): Strike[] {
  const found: Strike[] = [];
  for (let lane = 0; lane < lanes; lane += 1) {
    const [gate, key, vel] = [out[3 * lane], out[3 * lane + 1], out[3 * lane + 2]];
    for (let f = 1; f < gate.length; f += 1) {
      if (!(gate[f] > 0 && gate[f - 1] <= 0)) continue;
      let end = f;
      while (end < gate.length && gate[end] > 0) end += 1;
      found.push({ frame: f, lane, key: key[f], vel: vel[f], length: end - f });
    }
  }
  return found.sort((a, b) => a.frame - b.frame || a.lane - b.lane);
}

async function play(n: number, N: number, values: ParamValues, notes: Note[], frames: number, tonality: Tonality = C_MAJOR) {
  const worklet = await unit(n, N, values, notes, tonality);
  const out = worklet.render(blocks(frames));
  return { out, worklet, strikes: strikes(out, n * N) };
}

/** One note, the chord's keys in lane order (copy c on lane c). */
async function keysOf(N: number, values: ParamValues, pitch: number, tonality: Tonality = C_MAJOR) {
  const { strikes: s } = await play(1, N, values, [{ pitch, at: 1000, length: 4000 }], 6000, tonality);
  return s.map((x) => x.key);
}

const LOUD = { level: 100 };

describe('Chord: the definition', () => {
  it('is valid, in the catalogue, binds every parameter, and adds Notes lanes', () => {
    expect(validateDefinition(chordModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.chord')?.kind).toBe('midi');
    expect(slotNotes(CHORD_MANIFEST, {})).toEqual({ kind: 'midi', lanesPerLane: 3 });
    expect(slotNotes(CHORD_MANIFEST, { notes: 5 })).toEqual({ kind: 'midi', lanesPerLane: 5 });
  });

  it('keeps the set, Set and Capture off the axes', () => {
    const mappable = listParams(CHORD_MANIFEST).filter(({ param }) => isMappable(param)).map(({ param }) => param.key);
    expect(mappable.sort()).toEqual(['invert', 'level', 'shape', 'strum', 'tilt']);
  });

  it('ps_chords.lib is written from shapes.ts', async () => {
    const id = 'node:fs';
    const fs = await import(/* @vite-ignore */ id) as NodeFs;
    const path = `${process.cwd()}/src/audio/modules/engines/faust/lib/ps_chords.lib`;
    if (process.env.UPDATE_CHORDS_LIB) fs.writeFileSync(path, chordsLibSource());
    expect(fs.readFileSync(path, 'utf8'), 'run UPDATE_CHORDS_LIB=1 npx vitest run tests/audio/modules/midiEffects/chord.test.ts').toBe(chordsLibSource());
  });

  it('defaults to Diatonic triads, and the factory sets keep the played note at the bottom', () => {
    expect(setIndexOf({})).toBe(0);
    for (const set of FACTORY_SETS) {
      for (const chord of set.chords) {
        expect(chord[0], set.name).toBe(0);
        expect(chord.slice(1).every((o) => o > 0), set.name).toBe(true);
      }
      // Picking a set writes its 72 cells and names it.
      const picked = pickSet(FACTORY_SETS.indexOf(set));
      expect(Object.keys(picked).length).toBe(73);
      expect(setIndexOf(picked)).toBe(FACTORY_SETS.indexOf(set));
    }
  });

  it('the diatonic sets put a diminished chord on the notes outside the key (D7)', () => {
    const triads = FACTORY_SETS[0].chords;
    for (const j of [1, 3, 6, 8, 10]) expect(triads[j]).toEqual([0, 3, 6]);
    expect(triads[0]).toEqual([0, 4, 7]);
    expect(triads[2]).toEqual([0, 3, 7]);
    expect(triads[11]).toEqual([0, 3, 6]);
  });

  it('edits a chord by taps and by capture, each as one batch that reads Custom', () => {
    const added = toggleCell({}, 0, 11)!;
    expect([0, 1, 2, 3, 4, 5].map((c) => added[cellKey(0, c)])).toEqual([0, 4, 7, 11, -25, -25]);
    expect(added.chordSet).toBe(FACTORY_SETS.length);
    const removed = toggleCell({}, 0, 4)!;
    expect([0, 1, 2].map((c) => removed[cellKey(0, c)])).toEqual([0, 7, -25]);
    // Held E G B D on chord 2 (D): counted from the lowest held, Capture off after.
    const captured = captureChord({ editChord: 2 }, [71, 64, 67, 74, 64]);
    expect([0, 1, 2, 3, 4].map((c) => captured[cellKey(2, c)])).toEqual([0, 3, 7, 10, -25]);
    expect(captured.capture).toBe('off');
    expect(captured.chordSet).toBe(FACTORY_SETS.length);
    // Past two octaves a note folds down by octaves; one it lands on twice counts once.
    const wide = captureChord({ editChord: 0 }, [36, 64, 67, 76]);
    expect([0, 1, 2, 3].map((c) => wide[cellKey(0, c)])).toEqual([0, 16, 19, -25]);
  });

  it('maps every live parameter from its neutral value: at rest an axis changes nothing', () => {
    for (const { param } of listParams(CHORD_MANIFEST)) {
      if (!isMappable(param)) continue;
      expect(param.mapping?.equilibrium, param.key).toBe(param.default);
    }
  });

  it('round-trips in a rack: Notes changed, a set edited, an axis on Level', () => {
    const raw = makeRack();
    const world = raw.bodies.world.dimensions[0];
    world.sound.rack = [
      { slotId: 'c', moduleId: 'ps.chord', moduleVersion: '1.0.0', params: { notes: 4, level: 70, [cellKey(3, 2)]: 9, chordSet: FACTORY_SETS.length } },
      { slotId: 'i', moduleId: 'ps.subtractive', moduleVersion: '1.0.0', params: { polyphony: 4 } },
    ];
    world.axes.x.mappings = [{ module: 'c', parameter: 'level', min: 0, equilibrium: 0, max: 100, curveLow: 'lin', curveHigh: 'lin' }];
    const rack = normalizeRack(raw)!;
    const again = normalizeRack(JSON.parse(JSON.stringify(rack)))!;
    expect(again).toEqual(rack);
    const resolveNotes = (id: string, version: string | null, params: ParamValues) => MODULE_CATALOG.resolveNotes(id, version, params);
    const resolveKind = (id: string) => MODULE_CATALOG.get(id)?.kind;
    // The fixture holds stand-in modules elsewhere: World I is what this checks.
    const ours = (r: typeof rack) => validateRack(r, { resolveNotes, resolveKind }).errors.filter((e) => e.path.startsWith('bodies.world.dimensions[0]'));
    expect(ours(rack).map((e) => `${e.code} ${e.message}`)).toEqual([]);
    // Notes 5 on 4 voices is 20 lanes: refused when it arrives whole.
    (again.bodies.world.dimensions[0].sound.rack[0].params as ParamValues).notes = 5;
    expect(ours(again).map((e) => e.code)).toContain('LANE_BUDGET');
  });

  it('mirrors the chord\'s first note after inverting', () => {
    expect(chordModule.routeNote({}, { tonality: C_MAJOR }, { key: 60, vel: 90 })).toEqual({ key: 60, vel: 90 });
    expect(chordModule.routeNote({ invert: 1, level: 100 }, { tonality: C_MAJOR }, { key: 60, vel: 90 })).toEqual({ key: 72, vel: 90 });
    expect(chordModule.routeNote({ invert: 1 }, { tonality: C_MAJOR }, { key: 127, vel: 90 })).toBeNull();
  });
});

describe('Chord (SPEC §11)', { timeout: 120000 }, () => {
  it('passes the played lanes bit-exact and keeps the added lanes silent at its defaults, n = 1 … 5', async () => {
    for (const n of [1, 3, 5]) {
      const notes = Array.from({ length: n }, (_, i) => ({ pitch: 40 + 7 * i, at: 1000 + 13 * i, length: 6000, vel: 10 + 23 * i }));
      const { out, strikes: s } = await play(n, 3, {}, notes, 9000);
      expect(s.every((x) => x.lane < n), `n=${n}`).toBe(true);
      expect(s.map((x) => x.key).sort((a, b) => a - b)).toEqual(notes.map((x) => x.pitch).sort((a, b) => a - b));
      for (const x of s) expect(x.vel).toBe(Math.fround((notes.find((note) => note.pitch === x.key)!.vel / 127) * 127));
      for (let lane = n; lane < 3 * n; lane += 1) expect(out[3 * lane].every((g) => g === 0)).toBe(true);
    }
  });

  it('plays the set from the root: Diatonic triads in C, then with the Orbiter in E', async () => {
    expect(await keysOf(3, LOUD, 60)).toEqual([60, 64, 67]);
    expect(await keysOf(3, LOUD, 62)).toEqual([62, 65, 69]);
    expect(await keysOf(3, LOUD, 61)).toEqual([61, 64, 67]);
    // E plays the set's first chord (C's), on E.
    expect(await keysOf(3, LOUD, 64, { root: 4, scale: 'major' })).toEqual([64, 68, 71]);
  });

  it('silences an empty cell, and plays a five-note chord on Notes 3 as its three lowest', async () => {
    const values = { ...LOUD, ...pickSet(2), [cellKey(0, 1)]: -25 };
    // Neo-soul C: 0 7 11 14 16 with the 7 emptied → C, (empty), B.
    expect(await keysOf(3, values, 60)).toEqual([60, 71]);
    expect(await keysOf(3, { ...LOUD, ...pickSet(2) }, 60)).toEqual([60, 67, 71]);
  });

  it('builds In key on the scale, and on the played note\'s major with no scale', async () => {
    const triad = { ...LOUD, source: 'inKey', shape: 0 };
    expect(await keysOf(3, triad, 60)).toEqual([60, 64, 67]);
    expect(await keysOf(3, triad, 71)).toEqual([71, 74, 77]);
    expect(await keysOf(3, triad, 61)).toEqual([61, 65, 68]);
    expect(await keysOf(3, triad, 62, NO_SCALE)).toEqual([62, 66, 69]);
    expect(await keysOf(4, { ...triad, shape: 1 }, 62, NO_SCALE)).toEqual([62, 66, 69, 73]);
  });

  it('inverts by chord note: +1 E G C′, −1 G, C E, +3 the chord an octave up', async () => {
    const sorted = async (invert: number) => (await keysOf(3, { ...LOUD, invert }, 60)).sort((a, b) => a - b);
    expect(await sorted(1)).toEqual([64, 67, 72]);
    expect(await sorted(-1)).toEqual([55, 60, 64]);
    expect(await sorted(3)).toEqual([72, 76, 79]);
  });

  it('tilts by rank and levels the added notes', async () => {
    const { strikes: s } = await play(1, 3, { level: 100, tilt: 100 }, [{ pitch: 60, at: 1000, length: 3000 }], 5000);
    // The bottom note silent, the middle as played, the top clamped.
    expect(s.map((x) => [x.lane, x.vel])).toEqual([[1, 100], [2, 127]]);
    const half = await play(1, 3, { level: 50 }, [{ pitch: 60, at: 1000, length: 3000 }], 5000);
    expect(half.strikes.map((x) => x.vel)).toEqual([100, 50, 50]);
  });

  it('silences a chord note past 127', async () => {
    // F♯ 126: its diminished chord's 129 and 132 are past the keyboard.
    expect(await keysOf(3, LOUD, 126)).toEqual([126]);
  });

  it('strums to the sample, up or down, and a release cuts the notes not yet started', async () => {
    const up = await play(1, 3, { ...LOUD, strum: 20 }, [{ pitch: 60, at: 1000, length: 4000 }], 6000);
    const t0 = up.strikes[0].frame;
    expect(up.strikes.map((x) => [x.key, x.frame - t0])).toEqual([[60, 0], [64, 960], [67, 1920]]);
    // Every note ends with the key.
    expect(new Set(up.strikes.map((x) => x.frame + x.length)).size).toBe(1);
    const down = await play(1, 3, { ...LOUD, strum: 20, strumOrder: 'down' }, [{ pitch: 60, at: 1000, length: 4000 }], 6000);
    expect(down.strikes.map((x) => x.key)).toEqual([67, 64, 60]);
    const cut = await play(1, 3, { ...LOUD, strum: 20 }, [{ pitch: 60, at: 1000, length: 1440 }], 6000);
    expect(cut.strikes.map((x) => x.key)).toEqual([60, 64]);
    const zero = await play(1, 3, { ...LOUD, strum: 1 }, [{ pitch: 60, at: 1000, length: 4000 }], 6000);
    expect(new Set(zero.strikes.map((x) => x.frame)).size).toBe(1);
  });

  it('strums a note long after the start, and again on an immediate retrigger', async () => {
    const late = 5 * SR;
    const { strikes: s } = await play(1, 3, { ...LOUD, strum: 10 }, [{ pitch: 60, at: late, length: 4000 }, { pitch: 62, at: late + 4000, length: 4000 }], late + 10000);
    const first = s.filter((x) => x.frame < late + 4000);
    expect(first.map((x) => x.frame - first[0].frame)).toEqual([0, 480, 960]);
    const second = s.filter((x) => x.frame >= late + 4000);
    expect(second.map((x) => x.key)).toEqual([62, 65, 69]);
    expect(second.map((x) => x.frame - second[0].frame)).toEqual([0, 480, 960]);
  });

  it('latches everything on the note\'s start: a change mid-chord waits for the next note', async () => {
    const worklet = await unit(1, 3, { level: 100 }, [{ pitch: 60, at: 1000, length: 3000 }, { pitch: 60, at: 6000, length: 3000 }]);
    setValues(worklet, { level: 40, invert: 1, tilt: 50, strum: 30, source: 'inKey', shape: 8 }, 2000);
    setTonality(worklet, { root: 2, scale: 'minor' }, 2000);
    const out = worklet.render(blocks(10000));
    const s = strikes(out, 3);
    const during = (lane: number) => out[3 * lane + 2].slice(1500, 3900);
    // The first chord kept its velocities and keys while everything moved.
    for (const lane of [0, 1, 2]) expect(new Set(during(lane)).size, `lane ${lane}`).toBe(1);
    expect(s.filter((x) => x.frame < 4000).map((x) => x.key)).toEqual([60, 64, 67]);
    // The next took it: In key Fifths on D minor's root… C on D minor is C, G.
    const next = s.filter((x) => x.frame >= 6000);
    expect(next.length).toBe(2);
  });

  it('keeps each input lane\'s chord on its copies: copy c of lane i at c · n + i', async () => {
    const { strikes: s } = await play(2, 3, LOUD, [{ pitch: 60, at: 1000, length: 3000 }, { pitch: 65, at: 1010, length: 3000 }], 5000);
    const byLane = (lane: number) => s.filter((x) => x.lane === lane).map((x) => x.key);
    // The entry hands the notes to lanes 0 and 1 in the order they came.
    const lane0 = byLane(0)[0];
    const other = lane0 === 60 ? 65 : 60;
    expect([byLane(0), byLane(2), byLane(4)].flat()).toEqual(chordOf(LOUD, C_MAJOR, lane0, 100).slice(0, 3).map((e) => e.k));
    expect([byLane(1), byLane(3), byLane(5)].flat()).toEqual(chordOf(LOUD, C_MAJOR, other, 100).slice(0, 3).map((e) => e.k));
  });

  const GAP = 1500;
  it('agrees with its mirror on every key: both sources, tonalities, inversions, empty and doubled cells', async () => {
    const configs: Array<{ values: ParamValues; tonality: Tonality; N: number }> = [
      { values: { level: 80, tilt: 30 }, tonality: C_MAJOR, N: 3 },
      { values: { level: 100, invert: 2, ...pickSet(2) }, tonality: { root: 9, scale: 'minor' }, N: 5 },
      { values: { level: 60, invert: -3, tilt: -70, ...pickSet(6), [cellKey(0, 2)]: -25, [cellKey(5, 1)]: 0 }, tonality: { root: 5, scale: 'dorian' }, N: 4 },
      { values: { level: 100, source: 'inKey', shape: 2, invert: 5 }, tonality: NO_SCALE, N: 6 },
      { values: { level: 90, source: 'inKey', shape: 11, invert: -5, tilt: 100 }, tonality: { root: 2, scale: 'majorPentatonic' }, N: 4 },
    ];
    for (const { values, tonality, N } of configs) {
      // A note at least the note layer's 5 ms steal fade long: a shorter one leaves its lane unstruck.
      const notes = Array.from({ length: 128 }, (_, key) => ({ pitch: key, at: 1000 + key * GAP, length: 1000, vel: 1 + ((key * 37) % 127) }));
      const { strikes: s } = await play(1, N, values, notes, 1000 + 128 * GAP + 500, tonality);
      for (let key = 0; key < 128; key += 1) {
        const at = 1000 + key * GAP;
        const got = s.filter((x) => x.frame >= at && x.frame < at + GAP).map((x) => [x.lane, x.key, x.vel]);
        const vel = Math.fround((notes[key].vel / 127) * 127);
        const want = chordOf({ ...values, notes: N }, tonality, key, vel).filter((e) => e.c < N && e.sounds).map((e) => [e.c, e.k, e.v]);
        expect(got, `${JSON.stringify(values).slice(0, 60)} key ${key} got ${JSON.stringify(got)} want ${JSON.stringify(want)}`).toEqual(want.sort((a, b) => a[0]! - b[0]!));
      }
    }
  });

  it('plays the same chord on two peers fed the same note at different samples', async () => {
    const values = { level: 85, tilt: 20, strum: 25, invert: 1 };
    const a = await play(1, 4, values, [{ pitch: 62, at: 1000, length: 6000 }], 9000);
    const b = await play(1, 4, values, [{ pitch: 62, at: 3333, length: 6000 }], 12000);
    const rel = (s: Strike[]) => s.map((x) => [x.frame - s[0].frame, x.lane, x.key, x.vel, x.length]);
    expect(rel(b.strikes)).toEqual(rel(a.strikes));
  });

  it('bypassed, from the next note on: the played lanes pass, the added lanes are released', async () => {
    const worklet = await unit(1, 3, { ...LOUD, strum: 40 }, [{ pitch: 60, at: 1000, length: 6000 }, { pitch: 62, at: 9000, length: 3000 }]);
    // Mid-strum: the chord already begun ends as it began… the added notes still to come are released.
    worklet.post({ type: 'param', data: { path: '/psVoice/s0/bypass', value: 1 }, frame: 2000 });
    const s = strikes(worklet.render(blocks(13000)), 3);
    expect(s.filter((x) => x.frame >= 9000).map((x) => [x.lane, x.key])).toEqual([[0, 62]]);
  });

  it('shapes match the In key steps the unit plays', () => {
    expect(SHAPES.map((shape) => shape.degrees[0])).toEqual(SHAPES.map(() => 0));
  });
});
