// @vitest-environment node
/**
 * Velocity, compiled as a voice's note head plays it (the entry, then the effect) and rendered through
 * the committed worklet runtime. Each check is one of its SPEC's §8; the main thread's mirror
 * (curve.ts) is the oracle for every velocity without Random.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';
import velocityModule, { VELOCITY_MANIFEST } from '../../../../src/audio/modules/midi-effects/velocity/latest';
import { curveOf, velocityOut } from '../../../../src/audio/modules/midi-effects/velocity/v1/curve';
import { enumOptions, validateDefinition } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import type { ParamValues } from '../../../../src/rack/types';

const SR = 48000;

let fw: typeof FaustWasm;
let compiler: InstanceType<typeof FaustWasm.FaustCompiler>;
const artifacts = new Map<number, FaustArtifact>();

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
process = nt.chainEntry(${n}) : hgroup("s0", nt.bypass(${n}, 1, library("velocity.dsp")[SLOT = 0;].notes(${n}))) : nt.toPlay(${n});`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  const artifact: FaustArtifact = {
    processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
  artifacts.set(n, artifact);
  return artifact;
}

const LABELS: Readonly<Record<string, string>> = VELOCITY_MANIFEST.render === 'faust' ? VELOCITY_MANIFEST.dsp.controls : {};
const sent = (key: string, value: number | string) =>
  (typeof value === 'number' ? value : enumOptions(VELOCITY_MANIFEST, key).findIndex((option) => option.value === value));

/** A note on a frame, held `length` frames, at a velocity 0 … 127. */
/** `beat`: the beat its player stamped it with (120 BPM from frame 0 unless given: where it was played). */
interface Note { pitch: number; at: number; length?: number; vel: number; beat?: number }

/** Frames a beat, at 120 BPM. */
const BEAT = 24000;

function setValues(worklet: OfflineWorklet, values: ParamValues, frame = 0): void {
  Object.entries(values).forEach(([key, value]) => {
    const label = LABELS[key];
    if (!label) throw new Error(`no control for ${key}`);
    worklet.post({ type: 'param', data: { path: `/psVoice/s0/${label}`, value: sent(key, value as number | string) }, frame });
  });
}

interface Options { room?: number }

async function unit(n: number, values: ParamValues, notes: Note[], { room = 0 }: Options = {}): Promise<OfflineWorklet> {
  const worklet = createOfflineWorklet(await head(n), { sampleRate: SR });
  setValues(worklet, values);
  worklet.post({ type: 'param', data: { path: '/psVoice/s0/psNotesRoom', value: room }, frame: 0 });
  notes.forEach(({ pitch, at, length = 400, vel, beat = at / BEAT }, i) => {
    const note = { id: `n${i}`, pitch, velocity: vel / 127, source: 'room', dimension: 'I' };
    worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'on', ...note, beat, time: at / SR });
    worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', ...note, time: (at + length) / SR });
  });
  return worklet;
}

const blocks = (frames: number) => Math.ceil(frames / 128) * 128;

interface Struck { frame: number; lane: number; key: number; vel: number; vIn: number }

/** Every note out, in order, with the velocity it came in at (the entry's lanes are the program's inputs). */
function struck(out: Float32Array[], n: number, entry: Float32Array[] | null = null): Struck[] {
  const found: Struck[] = [];
  for (let lane = 0; lane < n; lane += 1) {
    const [gate, key, vel] = [out[3 * lane], out[3 * lane + 1], out[3 * lane + 2]];
    for (let f = 1; f < gate.length; f += 1) {
      if (gate[f] > 0 && gate[f - 1] <= 0) found.push({ frame: f, lane, key: key[f], vel: vel[f], vIn: entry ? entry[3 * lane + 2][f] : NaN });
    }
  }
  return found.sort((a, b) => a.frame - b.frame || a.key - b.key);
}

const GAP = 12000;

/** Notes played one after another on separate frames; what each comes out at (null: dropped). */
async function velocities(values: ParamValues, vels: number[], options?: Options, pitch = (i: number) => 60 + (i % 12)): Promise<(number | null)[]> {
  // Past the note layer's release, so each note has the lane to itself.
  const notes = vels.map((vel, i) => ({ pitch: pitch(i), at: 500 + GAP * i, vel }));
  const out = (await unit(1, values, notes, options)).render(blocks(800 + GAP * vels.length));
  // A dropped note leaves its key on the lane: follow the frames.
  const gate = out[0];
  const vel = out[2];
  return notes.map(({ at }) => {
    for (let f = at; f < at + 200; f += 1) if (gate[f] > 0) return vel[f];
    return null;
  });
}

describe('Velocity: the definition', () => {
  it('is valid, in the catalogue, and binds every parameter', () => {
    expect(validateDefinition(velocityModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.velocity')?.kind).toBe('midi');
  });

  it('mirrors the curve and Gate: a dropped note is null, the key passes', () => {
    expect(velocityModule.routeNote({}, {}, { key: 64, vel: 37 })).toEqual({ key: 64, vel: 37 });
    expect(velocityModule.routeNote({ mode: 'gate', lowest: 40, range: 60 }, {}, { key: 64, vel: 20 })).toBeNull();
    expect(velocityModule.routeNote({ mode: 'fixed', fixed: 90 }, {}, { key: 64, vel: 20 })).toEqual({ key: 64, vel: 90 });
    // A key named on its own has no velocity to judge: Gate lets it pass.
    expect(velocityModule.routeNote({ mode: 'gate', lowest: 1, range: 59 }, {}, { key: 64, vel: null })).toEqual({ key: 64, vel: null });
  });
});

describe('Velocity (SPEC §8)', { timeout: 60000 }, () => {
  it('passes every velocity bit-exact at its defaults, across 1 … 16 lanes', async () => {
    const all = Array.from({ length: 127 }, (_, i) => i + 1);
    expect(await velocities({}, all)).toEqual(all);
    // A fraction too: the entry writes velocity × 127 as it comes.
    expect(await velocities({}, [63.5, 100.25])).toEqual([Math.fround(63.5), Math.fround(100.25)]);
    for (const n of [4, 16]) {
      const notes = Array.from({ length: n }, (_, i) => ({ pitch: 30 + 5 * i, at: 500 + 3 * i, length: 2000, vel: 7 + 8 * i }));
      const out = (await unit(n, {}, notes)).render(blocks(3000));
      expect(struck(out, n).map((s) => [s.key, s.vel]).sort((a, b) => a[0] - b[0])).toEqual(notes.map((x) => [x.pitch, x.vel]));
    }
  });

  it('drives: +100 % lifts 32 to about 90, −100 % pushes it to about 1', async () => {
    const [up] = await velocities({ drive: 100 }, [32]);
    expect(up).toBe(velocityOut({ drive: 100 }, 32));
    expect(Math.abs(up! - (1 + 126 * (31 / 126) ** 0.25))).toBeLessThan(1);
    expect(await velocities({ drive: -100 }, [32])).toEqual([1]);
  });

  it('companded: up pushes 40 down and 90 up; down pulls both towards 64', async () => {
    const [low, high] = (await velocities({ compand: 100 }, [40, 90])) as number[];
    expect(low).toBeLessThan(40);
    expect(high).toBeGreaterThan(90);
    const [l2, h2] = (await velocities({ compand: -100 }, [40, 90])) as number[];
    expect(l2).toBeGreaterThan(40);
    expect(h2).toBeLessThan(90);
  });

  it('treats a velocity outside the window by mode: Clip pins, Gate drops, Fixed plays at Fixed', async () => {
    const win = { lowest: 40, range: 60 };
    expect(await velocities(win, [20, 120])).toEqual([1, 127]);
    expect(await velocities({ ...win, mode: 'gate' }, [20, 70, 120])).toEqual([null, velocityOut({ ...win }, 70), null]);
    expect(await velocities({ ...win, mode: 'fixed', fixed: 77 }, [20, 70, 120])).toEqual([77, 77, 77]);
  });

  it('turns over with Out low above Out high: 1 → 127, 127 → 1', async () => {
    expect(await velocities({ outLow: 127, outHigh: 1 }, [1, 127])).toEqual([127, 1]);
  });

  it('agrees with its mirror on every velocity, over a sweep of curves', async () => {
    const cases: ParamValues[] = [
      { drive: 37 }, { drive: -64, compand: 22 }, { compand: -81, outLow: 20, outHigh: 110 }, { lowest: 30, range: 50, drive: 15 },
      { mode: 'gate', lowest: 50, range: 20, compand: 60 }, { outLow: 90, outHigh: 40, drive: -20 },
    ];
    const all = Array.from({ length: 127 }, (_, i) => i + 1);
    for (const values of cases) {
      const got = await velocities(values, all);
      all.forEach((v, i) => {
        const want = velocityOut(values, v);
        const y = curveOf(values, v);
        // A curve landing on a half within the unit's float error may round either way.
        const edge = y !== null && Math.abs((y % 1) - 0.5) < 1e-3;
        if (edge) expect(Math.abs((got[i] ?? 0) - (want ?? 0))).toBeLessThanOrEqual(1);
        else expect(got[i], `${JSON.stringify(values)} v=${v}`).toBe(want);
      });
    }
  });

  it('keeps a held note at its velocity: a change applies from the next note', async () => {
    const worklet = await unit(1, {}, [{ pitch: 60, at: 500, length: 3000, vel: 50 }, { pitch: 62, at: 500 + GAP, length: 500, vel: 50 }]);
    setValues(worklet, { drive: 100 }, 1500);
    const out = worklet.render(blocks(1500 + GAP));
    expect(out[2][3000]).toBe(50);
    expect(struck(out, 1).map((s) => s.vel)).toEqual([50, velocityOut({ drive: 100 }, 50)]);
  });

  describe('Random, drawn by the beat a note started on', () => {
    // Stamped where the player played them: a peer that hears them `offset` late has the same stamps.
    const notes = (offset: number): Note[] => [60, 64, 67, 72, 61, 60, 64, 70, 66, 60].map((pitch, i) => ({ pitch, at: 500 + offset + GAP * i, vel: 80, beat: (500 + GAP * i) / BEAT }));
    const play = async (offset: number, options: Options = {}, list = notes(offset)) =>
      struck((await unit(1, { random: 10 }, list, { room: 77, ...options })).render(blocks(Math.max(...list.map((note) => note.at)) + 2000)), 1).map((s) => s.vel);

    it('stays within ±Random of the curve, and differs between notes', async () => {
      const vels = await play(0);
      vels.forEach((v) => expect(Math.abs(v - 80)).toBeLessThanOrEqual(10));
      expect(new Set(vels).size).toBeGreaterThan(3);
    });

    it('draws a repeated key afresh each time it starts on another beat', async () => {
      const repeated = Array.from({ length: 10 }, (_, i) => ({ pitch: 62, at: 500 + GAP * i, vel: 80 }));
      expect(new Set(await play(0, {}, repeated)).size).toBeGreaterThan(3);
    });

    it('gives two peers the same velocities when one hears every note a sixteenth late', async () => {
      expect(await play(6000)).toEqual(await play(0));
    });

    it('gives a chord\'s notes different draws, and the same on every peer, struck in any lane order', async () => {
      const chord = (order: number[]) => order.map((pitch) => ({ pitch, at: 500, length: 1000, vel: 80 }));
      const a = struck((await unit(4, { random: 20 }, chord([60, 72, 64, 48]), { room: 5 })).render(blocks(2000)), 4);
      const b = struck((await unit(4, { random: 20 }, chord([48, 64, 72, 60]), { room: 5 })).render(blocks(2000)), 4);
      const byKey = (s: Struck[]) => Object.fromEntries(s.map((x) => [x.key, x.vel]));
      expect(byKey(a)).toEqual(byKey(b));
      // Two Cs in one instant take their turns by key: different entries.
      expect(new Set(a.map((x) => x.vel)).size).toBeGreaterThan(1);
    });

    it('lets a joiner match from its first note, handed nothing', async () => {
      const everyone = await play(0);
      // A joiner hears only the last three notes.
      expect(await play(0, {}, notes(0).slice(7))).toEqual(everyone.slice(7));
    });

    it('keeps no count for a room to carry', async () => {
      expect((await head(1)).paramAddresses.filter((path) => /carr/.test(path))).toEqual([]);
    });
  });

  it('bypassed, from the next note on: the velocity passes as it came', async () => {
    const worklet = await unit(1, { drive: 100 }, [{ pitch: 60, at: 500, vel: 40 }, { pitch: 62, at: 500 + GAP, vel: 40 }]);
    worklet.post({ type: 'param', data: { path: '/psVoice/s0/bypass', value: 1 }, frame: 2000 });
    expect(struck(worklet.render(blocks(1500 + GAP)), 1).map((s) => s.vel)).toEqual([velocityOut({ drive: 100 }, 40), 40]);
  });
});
