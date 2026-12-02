// @vitest-environment node
/**
 * Note Length, compiled as a voice's note head plays it (the entry, then the effect in its note-domain
 * bypass) and rendered through the committed worklet runtime. Each check is one of its SPEC's §11;
 * the main thread's model (lengths.ts) is the oracle for what each note plays as.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE, panicAddresses } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../../src/audio/modules/engines/faust/musicalTime';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';
import noteLengthModule, { NOTE_LENGTH_MANIFEST } from '../../../../src/audio/modules/midi-effects/noteLength/latest';
import { lengths } from '../../../../src/audio/modules/midi-effects/noteLength/v1/lengths';
import { lengthsScreen } from '../../../../src/audio/modules/midi-effects/noteLength/v1/screen';
import { FIRST_BEAT_VALUE, NOTE_VALUES, noteValueIndex } from '../../../../src/audio/notes/timing';
import { enumOptions, isNumberParam, listParams, notApplicable, slotNotes, validateDefinition, type ModuleParam } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import { normalizeRack } from '../../../../src/rack/index';
import { makeRack } from '../../../rack/fixtures';
import type { ParamValues } from '../../../../src/rack/types';

const SR = 48000;
/** The transport is posted here: the unit has settled. */
const START = 256;
const ms = (x: number, sr = SR) => Math.round((x * sr) / 1000);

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

async function compile(key: string, code: string): Promise<FaustArtifact> {
  const kept = artifacts.get(key);
  if (kept) return kept;
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(compiler, 'psVoice', `import("stdfaust.lib"); nt = library("ps_notes.lib");\n${code}`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  const artifact: FaustArtifact = {
    processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
  artifacts.set(key, artifact);
  return artifact;
}

/** The head as the composer writes it: n lanes in, the module in its note-domain bypass. */
const head = (n: number) => compile(`head:${n}`,
  `process = nt.chainEntry(${n}) : hgroup("s0", nt.bypass(${n}, 1, library("noteLength.dsp")[SLOT = 0;].notes(${n}))) : nt.toPlay(${n});`);
/** The entry alone: what a bypass-exact head must put out. */
const bare = (n: number) => compile(`bare:${n}`, `process = nt.entry(${n});`);

const LABELS: Readonly<Record<string, string>> = NOTE_LENGTH_MANIFEST.render === 'faust' ? NOTE_LENGTH_MANIFEST.dsp.controls : {};
const sent = (key: string, value: number | string) =>
  (typeof value === 'number' ? value : enumOptions(NOTE_LENGTH_MANIFEST, key).findIndex((option) => option.value === value));

const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: START, tempoBpm: 120, bar: { n: 4, d: 1 }, ...patch,
});

/** A note on a frame, held `length` frames, at a velocity 0 … 1. */
interface Note { pitch: number; at: number; length: number; velocity?: number }

function setValues(worklet: OfflineWorklet, values: ParamValues, frame = 0): void {
  Object.entries(values).forEach(([key, value]) => {
    const label = LABELS[key];
    if (!label) throw new Error(`no control for ${key}`);
    worklet.post({ type: 'param', data: { path: `/psVoice/s0/${label}`, value: sent(key, value as number | string) }, frame });
  });
}
const bypassAt = (worklet: OfflineWorklet, value: number, frame: number) =>
  worklet.post({ type: 'param', data: { path: '/psVoice/s0/bypass', value }, frame });
const panicAt = (worklet: OfflineWorklet, frame: number) =>
  worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'allOff', time: frame / worklet.sampleRate });

function post(worklet: OfflineWorklet, notes: Note[], message: TransportMessage | null): void {
  if (message) worklet.post({ type: PS_TIME_MESSAGE_TYPE, message });
  notes.forEach(({ pitch, at, length, velocity = 100 / 127 }, i) => {
    const note = { id: `n${i}`, pitch, velocity, source: 'room', dimension: 'I' };
    worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'on', ...note, time: at / worklet.sampleRate });
    worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', ...note, time: (at + length) / worklet.sampleRate });
  });
}

async function unit(n: number, values: ParamValues, notes: Note[], message: TransportMessage | null = transport(), sampleRate = SR): Promise<OfflineWorklet> {
  const worklet = createOfflineWorklet(await head(n), { sampleRate });
  setValues(worklet, values);
  post(worklet, notes, message);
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

/** The keys sounding on the module's output at a frame, sorted. */
const soundingAt = (out: Float32Array[], lanes: number, frame: number) =>
  Array.from({ length: lanes }, (_, i) => i).filter((i) => out[3 * i][frame] > 0).map((i) => out[3 * i + 1][frame]).sort((a, b) => a - b);

async function play(n: number, values: ParamValues, notes: Note[], frames: number, message?: TransportMessage | null) {
  const worklet = await unit(n, values, notes, message === undefined ? transport() : message);
  const out = worklet.render(blocks(frames));
  return { out, strikes: strikes(out, n) };
}

describe('Note Length: the definition', () => {
  it('is valid, in the catalogue, adds no lanes, and mirrors every note unchanged', () => {
    expect(validateDefinition(noteLengthModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.noteLength')?.kind).toBe('midi');
    expect(slotNotes(NOTE_LENGTH_MANIFEST, {})).toEqual({ kind: 'midi', lanesPerLane: 1 });
    expect(noteLengthModule.routeNote({ trigger: 'up', length: 'time' }, {}, { key: 60, vel: 90 })).toEqual({ key: 60, vel: 90 });
  });

  it('dims what a mode does not use, with its reason', () => {
    const naOf = (key: string, values: ParamValues) => {
      const param: ModuleParam = listParams(NOTE_LENGTH_MANIFEST).map((p) => p.param).find((p) => p.key === key)!;
      return isNumberParam(param) ? notApplicable(param.na, values) : null;
    };
    expect(naOf('timeMs', { length: 'played' })).toBe('As played: the played length');
    expect(naOf('timeMs', { length: 'time' })).toBeNull();
    expect(naOf('keyScale', { length: 'sync', latch: 'on', trigger: 'down' })).toBe('Latch holds every note');
    // Latch is ignored under Key up: Gate applies.
    expect(naOf('gate', { latch: 'on', trigger: 'up' })).toBeNull();
    expect(naOf('decay', { trigger: 'down' })).toBe('Only with Key up');
    const panel = modulePanelProps(noteLengthModule, { trigger: 'up', length: 'played' });
    const modes = panel.groups.flatMap((g) => (g.modes === undefined ? [] : Array.isArray(g.modes) ? g.modes : [g.modes]));
    const latch = modes.find((m) => m.id === 'latch')!;
    expect(latch.options.every((o: { disabled?: boolean }) => o.disabled)).toBe(true);
    const time = panel.groups.flatMap((g) => [...(g.hero ? [g.hero] : []), ...g.controls]).find((c) => c.id === 'timeMs')!;
    expect([time.na, time.naNote]).toEqual([true, 'As played: the played length']);
  });

  it('keeps an axis on Gate through a rack round-trip', () => {
    const raw = makeRack();
    raw.bodies.world.dimensions[0].sound.rack = [
      { slotId: 'l', moduleId: 'ps.noteLength', moduleVersion: '1.0.0', params: { length: 'time', gate: 150 } },
      { slotId: 'i', moduleId: 'ps.subtractive', moduleVersion: '1.0.0', params: {} },
    ];
    const gate = { module: 'l', parameter: 'gate', min: 25, equilibrium: 100, max: 300, curveLow: 'log' as const, curveHigh: 'log' as const };
    raw.bodies.world.dimensions[0].axes.x.mappings = [gate];
    const rack = normalizeRack(raw)!;
    expect(rack.bodies.world.dimensions[0].axes.x.mappings).toEqual([gate]);
    const again = normalizeRack(JSON.parse(JSON.stringify(rack)))!;
    expect(again.bodies.world.dimensions[0].sound.rack[0].params).toEqual({ length: 'time', gate: 150 });
    expect(again.bodies.world.dimensions[0].axes).toEqual(rack.bodies.world.dimensions[0].axes);
  });
});

describe('Note Length: the Lengths screen', () => {
  const frame = { half: 1.05, unit: 58 };
  const read = (values: ParamValues, notesIn?: { k: number; v: number; age: number; t: number; rel?: number }[]) => {
    const screen = lengthsScreen(values, { context: { tempo: 120, ...(notesIn ? { notesIn } : {}) } });
    return { state: screen.stateLabel, readouts: screen.readouts!.map((r) => r.value), items: (screen.scene as (f: typeof frame) => unknown[])(frame).length };
  };

  it('stopped, draws three example notes and names the setting', () => {
    expect(read({})).toMatchObject({ state: 'Neutral · as played', readouts: ['As played', '500 ms → 500 ms'] });
    expect(read({ length: 'sync', rate: noteValueIndex('1/16') }).readouts).toEqual(['1/16 · 125 ms', '500 ms → 125 ms']);
    expect(read({ gate: 200 }).state).toBe('Example · ¼, 1 and 2 beats held');
    expect(read({ latch: 'on' }).state).toBe('Latch · waits for a chord');
  });

  it('playing, follows the notes reaching it, released ones by their key-up', () => {
    const notes = [{ k: 48, v: 100, age: 1, t: 1.2, rel: 0.7 }, { k: 60, v: 100, age: 1, t: 0.6, rel: 0.1 }];
    expect(read({ length: 'time', timeMs: 250 }, notes)).toMatchObject({ state: 'Fixed length', readouts: ['250 ms', 'C3 · 500 ms → 250 ms'] });
    expect(read({ trigger: 'up', decay: 0.3 }, notes).readouts[1]).toBe('C3 · 500 ms → silent');
    // The second struck with no key down: a new chord, the first let go.
    expect(read({ latch: 'on' }, notes)).toMatchObject({ state: 'Latched · 1' });
    expect(read({ trigger: 'up' }, [{ k: 60, v: 100, age: 0.2, t: 0.1 }]).readouts[1]).toBe('C3 · held → on key-up');
    // Past the picture's 3 beats (1.5 s at 120 BPM), played and out: back to the examples.
    expect(read({ length: 'time' }, [{ k: 60, v: 100, age: 1, t: 3, rel: 2.9 }]).state).toBe('Example · ¼, 1 and 2 beats held');
  });
});

describe('Note Length: the shared pieces', { timeout: 60000 }, () => {
  it("reads its slot's bypass as one control with the composer's, and carries one panic count", async () => {
    const artifact = await head(2);
    const addresses = artifact.paramAddresses ?? [];
    expect(addresses.filter((a: string) => a.endsWith('/s0/bypass'))).toHaveLength(1);
    expect(panicAddresses(artifact.dspMeta.ui)).toEqual(['/psVoice/s0/psNotesPanic']);
  });
});

describe('Note Length (SPEC §11)', { timeout: 120000 }, () => {
  it('passes every lane bit-exact at its defaults, n = 1, 4, 16, re-strikes and dips included', async () => {
    for (const n of [1, 4, 16]) {
      const notes: Note[] = Array.from({ length: n + 3 }, (_, i) => ({ pitch: 40 + 5 * i, at: 1000 + 997 * i, length: 300 + 2111 * (i % 4), velocity: (1 + (i % 9)) / 10 }));
      // The same key again while held (the note layer dips the lane), and a fast one.
      notes.push({ pitch: 40, at: 1500, length: 4000 }, { pitch: 90, at: 9000, length: 1 });
      const frames = blocks(40000);
      const want = createOfflineWorklet(await bare(n), { sampleRate: SR });
      post(want, notes, transport());
      const got = await unit(n, {}, notes);
      const a = want.render(frames);
      const b = got.render(frames);
      for (let c = 0; c < 3 * n; c += 1) expect(Array.from(b[c]), `n=${n} signal ${c}`).toEqual(Array.from(a[c]));
    }
  });

  it('Time 250 ms holds every note 250 ms to the sample, held short or long; Sync 1/16 at 120 BPM is 125 ms; Gate 50 % halves both', async () => {
    const notes = [{ pitch: 60, at: 1000, length: 3000 }, { pitch: 62, at: 40000, length: 30000 }];
    const time = await play(1, { length: 'time' }, notes, 90000);
    expect(time.strikes.map((s) => s.length)).toEqual([ms(250), ms(250)]);
    const sync = await play(1, { length: 'sync', rate: noteValueIndex('1/16') }, notes, 90000);
    expect(sync.strikes.map((s) => s.length)).toEqual([ms(125), ms(125)]);
    const half = await play(1, { length: 'sync', rate: noteValueIndex('1/16'), gate: 50 }, notes, 90000);
    expect(half.strikes.map((s) => s.length)).toEqual([ms(62.5), ms(62.5)]);
    const halfTime = await play(1, { length: 'time', gate: 50 }, notes, 90000);
    expect(halfTime.strikes.map((s) => s.length)).toEqual([ms(125), ms(125)]);
  });

  it('Played + Gate 200 % ends a note held 300 ms 300 ms after its key-up; Gate 50 % plays as played', async () => {
    const notes = [{ pitch: 60, at: 1000, length: ms(300) }];
    expect((await play(1, { gate: 200 }, notes, 60000)).strikes.map((s) => [s.frame, s.length])).toEqual([[1000, 2 * ms(300)]]);
    expect((await play(1, { gate: 50 }, notes, 60000)).strikes.map((s) => [s.frame, s.length])).toEqual([[1000, ms(300)]]);
  });

  it('Key scale +100 %: key 36 lasts twice key 60, key 84 half', async () => {
    const notes = [36, 60, 84].map((pitch, i) => ({ pitch, at: 1000 + 40000 * i, length: 500 }));
    const s = (await play(1, { length: 'time', keyScale: 100 }, notes, 130000)).strikes;
    expect(s.map((x) => [x.key, x.length])).toEqual([[36, 2 * ms(250)], [60, ms(250)], [84, ms(125)]]);
  });

  it("Key up strikes at the key-up with the note's key, length L; Decay 1 s: held 0.5 s, 100 → 50; held 1.2 s, silent", async () => {
    const values = { trigger: 'up', length: 'time', timeMs: 100, decay: 1 };
    const notes = [{ pitch: 64, at: 1000, length: ms(500) }, { pitch: 67, at: 60000, length: ms(1200) }];
    const s = (await play(1, values, notes, 160000)).strikes;
    expect(s.map((x) => [x.frame, x.key, x.vel, x.length])).toEqual([[1000 + ms(500), 64, 50, ms(100)]]);
    // At ∞ the played velocity, as played.
    const inf = (await play(1, { trigger: 'up', length: 'played' }, [{ pitch: 64, at: 1000, length: 6000, velocity: 0.5 }], 30000)).strikes;
    expect(inf.map((x) => [x.frame, x.vel, x.length])).toEqual([[7000, Math.fround(0.5 * 127), 6000]]);
  });

  it("a lengthened note cut by its lane's next note dips one sample, then strikes the new key and velocity", async () => {
    const notes = [{ pitch: 60, at: 1000, length: 2000, velocity: 0.8 }, { pitch: 67, at: 20000, length: 2000, velocity: 0.4 }];
    const { out, strikes: s } = await play(1, { length: 'time', timeMs: 1000 }, notes, 70000);
    expect(s.map((x) => [x.frame, x.key])).toEqual([[1000, 60], [20001, 67]]);
    expect(out[0][20000]).toBe(0);
    expect(out[0][19999]).toBe(1);
    expect(s[1].vel).toBe(Math.fround(0.4 * 127));
  });

  it('a steal on a lengthened lane fades through the output, then dips and strikes: no click', async () => {
    // One lane: the second note steals it while the first's 1 s tail still sounds.
    const notes = [{ pitch: 60, at: 1000, length: 2000 }, { pitch: 67, at: 6000, length: 2000 }];
    const { out, strikes: s } = await play(1, { length: 'time', timeMs: 1000 }, notes, 30000);
    const struck = s.find((x) => x.key === 67)!;
    // The tail is up until the dip, and its velocity reached 0 on the way.
    expect(out[0][struck.frame - 2]).toBe(1);
    expect(out[2][struck.frame - 2]).toBeLessThan(1);
  });

  it('Latch: a chord holds; a note struck with no key down releases it; a key added while one is down joins; Latch off releases', async () => {
    const chord = [60, 64, 67].map((pitch, i) => ({ pitch, at: 1000 + 10 * i, length: 9000 }));
    const notes = [...chord, { pitch: 62, at: 30000, length: 2000 }, { pitch: 65, at: 50000, length: 10000 }, { pitch: 69, at: 55000, length: 1000 }];
    const worklet = await unit(8, { latch: 'on' }, notes);
    setValues(worklet, { latch: 'off' }, 90000);
    const out = worklet.render(blocks(100000));
    expect(soundingAt(out, 8, 20000)).toEqual([60, 64, 67]);
    expect(soundingAt(out, 8, 40000)).toEqual([62]);
    expect(soundingAt(out, 8, 70000)).toEqual([65, 69]);
    expect(soundingAt(out, 8, 95000)).toEqual([]);
  });

  it('bypass releases latched notes; Trigger to Key up releases them', async () => {
    const chord = [60, 64].map((pitch, i) => ({ pitch, at: 1000 + 10 * i, length: 4000 }));
    const bypassed = await unit(4, { latch: 'on' }, chord);
    bypassAt(bypassed, 1, 20000);
    const a = bypassed.render(blocks(30000));
    expect(soundingAt(a, 4, 15000)).toEqual([60, 64]);
    expect(soundingAt(a, 4, 20001)).toEqual([]);
    const flipped = await unit(4, { latch: 'on' }, chord);
    setValues(flipped, { trigger: 'up' }, 20000);
    expect(soundingAt(flipped.render(blocks(30000)), 4, 20001)).toEqual([]);
  });

  it('Pause, Stop and Seek end lengthened and latched notes whose keys are up; stopped, lengths still apply', async () => {
    const notes = [{ pitch: 60, at: 1000, length: 1000 }];
    for (const patch of [{ running: false }, { running: false, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0 }, { secondsOrigin: 0, sharedSeconds: false, positionBeats: 8 }]) {
      const worklet = await unit(1, { length: 'time', timeMs: 2000 }, notes);
      worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport({ atFrame: 30000, epoch: 2, ...patch }) });
      const s = strikes(worklet.render(blocks(120000)), 1);
      expect(s.map((x) => x.length), JSON.stringify(patch)).toEqual([30000 - 1000]);
    }
    const latched = await unit(2, { latch: 'on' }, notes);
    latched.post({ type: PS_TIME_MESSAGE_TYPE, message: transport({ atFrame: 30000, epoch: 2, running: false }) });
    expect(strikes(latched.render(blocks(60000)), 2).map((x) => x.length)).toEqual([29000]);
    const stopped = await play(1, { length: 'time', timeMs: 500 }, notes, 60000, transport({ running: false }));
    expect(stopped.strikes.map((x) => x.length)).toEqual([ms(500)]);
  });

  it('a panic releases lengthened and latched notes', async () => {
    for (const values of [{ length: 'time', timeMs: 3000 }, { latch: 'on' }, { gate: 400 }] as ParamValues[]) {
      // Its key is up by 9000; the module still holds it at the panic.
      const worklet = await unit(2, values, [{ pitch: 60, at: 1000, length: 8000 }]);
      panicAt(worklet, 20000);
      const s = strikes(worklet.render(blocks(200000)), 2);
      expect(s.map((x) => x.frame + x.length), JSON.stringify(values)).toEqual([20000]);
    }
  });

  it('a panic ends a stretched note whose key it releases on the same sample', async () => {
    // Played + Gate 400 %, the key still down when the panic lets it go.
    const worklet = await unit(2, { gate: 400 }, [{ pitch: 60, at: 1000, length: 40000 }]);
    panicAt(worklet, 20000);
    expect(strikes(worklet.render(blocks(200000)), 2).map((x) => x.frame + x.length)).toEqual([20000]);
  });

  it('Latch ignores the length: a Time note latched ends at the next chord, not after its time', async () => {
    const notes = [{ pitch: 60, at: 1000, length: 2000 }, { pitch: 62, at: 20000, length: 2000 }];
    const out = (await unit(4, { latch: 'on', length: 'time', timeMs: 4000 }, notes)).render(blocks(60000));
    expect(soundingAt(out, 4, 15000)).toEqual([60]);
    expect(soundingAt(out, 4, 20001)).toEqual([62]);
  });

  it('a new chord is a note struck while no other key is down: legato steps replace each other', async () => {
    // 60 let go on the sample 62 is struck: no key down besides the new one.
    const legato = [{ pitch: 60, at: 1000, length: 9000 }, { pitch: 62, at: 10000, length: 2000 }];
    expect(soundingAt((await unit(4, { latch: 'on' }, legato)).render(blocks(20000)), 4, 15000)).toEqual([62]);
    // 64, then 60 joins while 64 is down; 64 goes up; 60 struck again while it is the only key down.
    const again = [{ pitch: 64, at: 1000, length: 3000 }, { pitch: 60, at: 1500, length: 40000 }, { pitch: 60, at: 10000, length: 30000 }];
    expect(soundingAt((await unit(4, { latch: 'on' }, again)).render(blocks(30000)), 4, 15000)).toEqual([60]);
    // The screen's model keeps the same rule.
    const outs = lengths({ latch: 'on' }, [{ k: 60, v: 100, on: 0, off: 1 }, { k: 62, v: 100, on: 1, off: 2 }]);
    expect(outs[0].end).toBe(1);
  });

  it("rounds a Key up velocity as the unit does, a half to even", () => {
    const [o] = lengths({ trigger: 'up', length: 'time', decay: 1 }, [{ k: 60, v: 125, on: 0, off: 0.5 }]);
    expect(o.v).toBe(62);
  });

  it('each note ends under the rules it began with when Length, Trigger or Gate change mid-note', async () => {
    const notes = [{ pitch: 60, at: 1000, length: 5000 }, { pitch: 62, at: 40000, length: 5000 }];
    const worklet = await unit(1, { length: 'time', timeMs: 200 }, notes);
    // While the first note sounds: Played, Key up, Gate 300 %.
    setValues(worklet, { length: 'played', trigger: 'up', gate: 300 }, 3000);
    const s = strikes(worklet.render(blocks(100000)), 1);
    // The first keeps Time 200 ms and Key down; the second strikes on its key-up, held × 300 %.
    expect(s.map((x) => [x.frame, x.length])).toEqual([[1000, ms(200)], [45000, 15000]]);
  });

  it('caps every length at 60 s', async () => {
    const sr = 8000;
    const worklet = await unit(1, { length: 'time', timeMs: 4000, gate: 400, keyScale: 100 }, [{ pitch: 12, at: 1000, length: 100 }], transport(), sr);
    const s = strikes(worklet.render(blocks(62 * sr)), 1);
    expect(s.map((x) => x.length)).toEqual([60 * sr]);
  });

  it('agrees with its model, over a sweep of values', async () => {
    const cases: ParamValues[] = [
      { length: 'time', timeMs: 37, keyScale: -60, gate: 230 },
      { length: 'sync', rate: noteValueIndex('1/8T'), gate: 75, keyScale: 40 },
      { length: 'played', gate: 180 },
      { length: 'played', trigger: 'up', gate: 60, decay: 2 },
      { length: 'time', timeMs: 90, trigger: 'up', decay: 0.4 },
    ];
    for (const values of cases) {
      for (const [pitch, velocity, held] of [[30, 90, 700], [64, 33, 9000], [100, 127, 30000]]) {
        const { strikes: s } = await play(1, values, [{ pitch, at: 1000, length: held, velocity: velocity / 127 }], 80000);
        const [o] = lengths(values, [{ k: pitch, v: velocity, on: 1000 / SR, off: (1000 + held) / SR }], 120);
        const want = o.why === '' ? [[Math.round(o.start! * SR), Math.round((o.end! - o.start!) * SR)]] : [];
        const got = s.map((x) => [x.frame, x.length]);
        expect(got.length, JSON.stringify({ values, pitch, held })).toBe(want.length);
        got.forEach(([frame, length], i) => {
          expect(frame).toBe(want[i][0]);
          expect(Math.abs(length - want[i][1]), JSON.stringify({ values, pitch, held })).toBeLessThanOrEqual(1);
        });
      }
    }
  });

  it('fuzz: random notes, values, jumps, panics and bypass flips leave every output gate down after the last panic', async () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const pick = <T,>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
    const sr = 8000;
    for (let run = 0; run < 4; run += 1) {
      const n = 4;
      const end = 40 * sr;
      const notes = Array.from({ length: 40 }, () => ({ pitch: 24 + Math.floor(rnd() * 80), at: 200 + Math.floor(rnd() * (end - 2 * sr)), length: 1 + Math.floor(rnd() * 2 * sr), velocity: rnd() }));
      const worklet = await unit(n, {}, notes, transport(), sr);
      for (let i = 0; i < 30; i += 1) {
        const at = Math.floor(rnd() * end);
        const what = rnd();
        if (what < 0.6) {
          setValues(worklet, pick<ParamValues>([
            { length: pick(['played', 'time', 'sync']) }, { trigger: pick(['down', 'up']) }, { latch: pick(['off', 'on']) },
            { gate: 1 + Math.floor(rnd() * 399) }, { keyScale: Math.floor(rnd() * 200) - 100 }, { timeMs: 1 + Math.floor(rnd() * 3999) },
            { decay: 0.05 + rnd() * 10 }, { rate: FIRST_BEAT_VALUE + Math.floor(rnd() * (NOTE_VALUES.length - FIRST_BEAT_VALUE)) },
          ]), at);
        } else if (what < 0.75) bypassAt(worklet, rnd() < 0.5 ? 1 : 0, at);
        else if (what < 0.9) worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport({ atFrame: at, epoch: 2 + i, running: rnd() < 0.5, secondsOrigin: 0, sharedSeconds: false, positionBeats: rnd() * 16 }) });
        else panicAt(worklet, at);
      }
      panicAt(worklet, end);
      const out = worklet.render(blocks(end + sr));
      for (let lane = 0; lane < n; lane += 1) {
        expect(out[3 * lane].slice(end + 1).every((g) => g === 0), `run ${run} lane ${lane}`).toBe(true);
      }
    }
  });
});
