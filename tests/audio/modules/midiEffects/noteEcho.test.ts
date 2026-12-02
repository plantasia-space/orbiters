// @vitest-environment node
/**
 * Note Echo, compiled as a voice's note head plays it (the entry, then the effect, told its lanes out
 * per lane in) and rendered through the committed worklet runtime. Each check is one of its SPEC's
 * §11; the main thread's model (echo.ts) is the oracle for what each copy plays.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../../src/audio/modules/engines/faust/musicalTime';
import { createOfflineWorklet, type OfflineWorklet } from '../../notes/offlineWorklet';
import noteEchoModule, { NOTE_ECHO_MANIFEST } from '../../../../src/audio/modules/midi-effects/noteEcho/latest';
import { echoes, WINDOW } from '../../../../src/audio/modules/midi-effects/noteEcho/v1/echo';
import { NOTE_VALUES, noteValueIndex } from '../../../../src/audio/notes/timing';
import { enumOptions, slotNotes, validateDefinition } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { normalizeRack, validateRack } from '../../../../src/rack/index';
import { makeRack } from '../../../rack/fixtures';
import type { ParamValues } from '../../../../src/rack/types';

const SR = 48000;
/** The transport is posted here: the unit has settled. */
const START = 256;
/** 120 BPM: an eighth is 12 000 samples. */
const EIGHTH = 12000;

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

/** The head as the composer writes it: n lanes in, Repeats R (LANES_OUT = R + 1), in its note-domain bypass. */
async function head(n: number, R: number): Promise<FaustArtifact> {
  const key = `${n}:${R}`;
  const kept = artifacts.get(key);
  if (kept) return kept;
  const generator = new fw.FaustMonoDspGenerator();
  await generator.compile(compiler, 'psVoice', `import("stdfaust.lib"); nt = library("ps_notes.lib");
process = nt.chainEntry(${n}) : hgroup("s0", nt.bypass(${n}, ${R + 1}, library("noteEcho.dsp")[SLOT = 0; LANES_OUT = ${R + 1};].notes(${n}))) : nt.toPlay(${n * (R + 1)});`, '-I / -ftz 2');
  const factory = generator.factory!;
  const dspMeta = JSON.parse(factory.json);
  const artifact: FaustArtifact = {
    processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
  };
  artifacts.set(key, artifact);
  return artifact;
}

const LABELS: Readonly<Record<string, string>> = NOTE_ECHO_MANIFEST.render === 'faust' ? NOTE_ECHO_MANIFEST.dsp.controls : {};
const sent = (key: string, value: number | string) =>
  (typeof value === 'number' ? value : enumOptions(NOTE_ECHO_MANIFEST, key).findIndex((option) => option.value === value));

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

async function unit(n: number, R: number, values: ParamValues, notes: Note[], message: TransportMessage | null = transport()): Promise<OfflineWorklet> {
  const worklet = createOfflineWorklet(await head(n, R), { sampleRate: SR });
  setValues(worklet, values);
  if (message) worklet.post({ type: PS_TIME_MESSAGE_TYPE, message });
  notes.forEach(({ pitch, at, length, velocity = 100 / 127 }, i) => {
    const note = { id: `n${i}`, pitch, velocity, source: 'room', dimension: 'I' };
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

async function play(n: number, R: number, values: ParamValues, notes: Note[], frames: number, message?: TransportMessage | null) {
  const worklet = await unit(n, R, values, notes, message === undefined ? transport() : message);
  const out = worklet.render(blocks(frames));
  return { out, strikes: strikes(out, n * (R + 1)) };
}

const ECHO = { level: 100, feedback: 100 };

describe('Note Echo: the definition', () => {
  it('is valid, in the catalogue, binds every parameter, and adds Repeats + 1 lanes', () => {
    expect(validateDefinition(noteEchoModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.noteEcho')?.kind).toBe('midi');
    expect(slotNotes(NOTE_ECHO_MANIFEST, {})).toEqual({ kind: 'midi', lanesPerLane: 2 });
    expect(slotNotes(NOTE_ECHO_MANIFEST, { repeats: 3 })).toEqual({ kind: 'midi', lanesPerLane: 4 });
  });

  it('is refused past the lane budget: polyphony 4 takes Repeats 3, not 4', () => {
    const rack = (repeats: number) => {
      const raw = makeRack();
      raw.bodies.world.dimensions[0].sound.rack = [
        { slotId: 'e', moduleId: 'ps.noteEcho', moduleVersion: '1.0.0', params: { repeats } },
        { slotId: 'i', moduleId: 'ps.subtractive', moduleVersion: '1.0.0', params: { polyphony: 4 } },
      ];
      return normalizeRack(raw)!;
    };
    const resolveNotes = (id: string, version: string | null, params: ParamValues) => MODULE_CATALOG.resolveNotes(id, version, params);
    const resolveKind = (id: string) => MODULE_CATALOG.get(id)?.kind;
    const codes = (repeats: number) => validateRack(rack(repeats), { resolveNotes, resolveKind }).errors.map((e) => e.code);
    expect(codes(3)).not.toContain('LANE_BUDGET');
    expect(codes(4)).toContain('LANE_BUDGET');
  });

  it('mirrors the dry note only: the repeats live in time', () => {
    expect(noteEchoModule.routeNote({}, {}, { key: 60, vel: 90 })).toEqual({ key: 60, vel: 90 });
    expect(noteEchoModule.routeNote({ input: 'mute' }, {}, { key: 60, vel: 90 })).toBeNull();
    // Muted but echoing: the key still sounds, as its repeats.
    expect(noteEchoModule.routeNote({ input: 'mute', level: 50 }, {}, { key: 60, vel: 90 })).toEqual({ key: 60, vel: 90 });
  });
});

describe('Note Echo (SPEC §11)', { timeout: 60000 }, () => {
  it('passes the dry lanes bit-exact and keeps the added lanes silent at its defaults, n = 1 … 8', async () => {
    for (const n of [1, 4, 8]) {
      const notes = Array.from({ length: n }, (_, i) => ({ pitch: 40 + 7 * i, at: 1000 + 13 * i, length: 30000, velocity: (i + 1) / 9 }));
      const { out, strikes: s } = await play(n, 1, {}, notes, 60000);
      expect(s.every((x) => x.lane < n), `n=${n}`).toBe(true);
      expect(s.map((x) => x.key).sort((a, b) => a - b)).toEqual(notes.map((x) => x.pitch).sort((a, b) => a - b));
      // Every velocity as the entry wrote it: the dry lane is the entry's own signal.
      for (const x of s) expect(x.vel).toBe(Math.fround(notes.find((note) => note.pitch === x.key)!.velocity! * 127));
      for (let lane = n; lane < 2 * n; lane += 1) expect(out[3 * lane].every((g) => g === 0)).toBe(true);
    }
  });

  it('lands synced repeats on the beat to the sample: 1/8 at 120 BPM → 250, 500, 750 ms', async () => {
    const { strikes: s } = await play(1, 3, { ...ECHO, rate: noteValueIndex('1/8') }, [{ pitch: 60, at: 2000, length: 3000 }], 50000);
    const dry = s.find((x) => x.lane === 0)!;
    expect(s.map((x) => [x.lane, x.frame - dry.frame])).toEqual([[0, 0], [1, EIGHTH], [2, 2 * EIGHTH], [3, 3 * EIGHTH]]);
    // Each keeps the played note's length.
    expect(s.map((x) => x.length)).toEqual([3000, 3000, 3000, 3000]);
  });

  it('lands within a sample at a fractional tempo, straight, dotted and triplet', async () => {
    const bps = 2.0085;
    for (const id of ['1/16', '1/8D', '1/8T']) {
      const rate = NOTE_VALUES[noteValueIndex(id)];
      const D = (rate.n / rate.d / bps) * SR;
      const { strikes: s } = await play(1, 4, { ...ECHO, rate: noteValueIndex(id) }, [{ pitch: 60, at: 2000, length: 1000 }], 2000 + 5 * D + 4000, transport({ beatsPerSec: bps, tempoBpm: bps * 60 }));
      const dry = s[0].frame;
      s.slice(1).forEach((x) => expect(Math.abs(x.frame - dry - x.lane * D), `${id} copy ${x.lane}`).toBeLessThanOrEqual(1));
    }
  });

  it('plays the same repeats on two peers fed the same notes, one a sixteenth late', async () => {
    const values = { ...ECHO, rate: noteValueIndex('1/8D'), pitch: 5, feedback: 70 };
    const a = await play(2, 3, values, [{ pitch: 60, at: 1000, length: 2000 }, { pitch: 67, at: 1400, length: 900 }], 120000);
    const b = await play(2, 3, values, [{ pitch: 60, at: 7000, length: 2000 }, { pitch: 67, at: 7400, length: 900 }], 126000);
    const rel = (s: Strike[]) => s.map((x) => [x.frame - s[0].frame, x.lane, x.key, x.vel, x.length]);
    expect(rel(b.strikes)).toEqual(rel(a.strikes));
  });

  it('stacks every repeat with the dry note at 0 ms: one key, a chord', async () => {
    const { strikes: s } = await play(1, 3, { ...ECHO, sync: 'off', timeMs: 1, pitch: 7 }, [{ pitch: 60, at: 2000, length: 3000 }], 8000);
    expect(new Set(s.map((x) => x.frame)).size).toBe(1);
    expect(s.map((x) => x.key)).toEqual([60, 67, 74, 81]);
  });

  it('echoes fast notes on one lane each once, in ms', async () => {
    const notes = Array.from({ length: 6 }, (_, i) => ({ pitch: 60 + i, at: 1000 + 1500 * i, length: 700 }));
    const { strikes: s } = await play(1, 2, { ...ECHO, sync: 'off', timeMs: 100 }, notes, 30000);
    for (const c of [1, 2]) {
      const copy = s.filter((x) => x.lane === c);
      expect(copy.map((x) => x.key)).toEqual(notes.map((x) => x.pitch));
      expect(copy.map((x) => x.frame - 4800 * c)).toEqual(s.filter((x) => x.lane === 0).map((x) => x.frame));
    }
  });

  it('sees a note struck again on its lane with no gap, even where a repeat steps over the dip', async () => {
    // Same key twice back to back: the note layer dips the gate one sample.
    const notes = [{ pitch: 64, at: 1000, length: 2000 }, { pitch: 64, at: 3000, length: 2000 }];
    const { strikes: s } = await play(1, 2, { ...ECHO, sync: 'off', timeMs: 50 }, notes, 20000);
    expect(s.filter((x) => x.lane === 1)).toHaveLength(2);
    expect(s.filter((x) => x.lane === 2)).toHaveLength(2);
  });

  it('climbs by Pitch per repeat and silences a repeat past 127, and the ones after', async () => {
    const { strikes: s } = await play(1, 3, { ...ECHO, pitch: 7, rate: noteValueIndex('1/16') }, [{ pitch: 100, at: 1000, length: 2000 }], 30000);
    expect(s.map((x) => x.key)).toEqual([100, 107, 114, 121]);
    const high = await play(1, 3, { ...ECHO, pitch: 12, rate: noteValueIndex('1/16') }, [{ pitch: 100, at: 1000, length: 2000 }], 30000);
    expect(high.strikes.map((x) => x.key)).toEqual([100, 112, 124]);
  });

  it('sets each velocity from Level and Feedback: 80 %, 50 % on 100 → 80, 40, 20; 150 % clamps at 127; under 1 is silent', async () => {
    const at = (values: ParamValues, velocity = 100 / 127) => play(1, 3, { rate: noteValueIndex('1/16'), ...values }, [{ pitch: 60, at: 1000, length: 2000, velocity }], 30000)
      .then(({ strikes: s }) => s.filter((x) => x.lane > 0).map((x) => x.vel));
    expect(await at({ level: 80, feedback: 50 })).toEqual([80, 40, 20]);
    expect(await at({ level: 100, feedback: 150 })).toEqual([100, 127, 127]);
    // 4 · 0.25 = 1 sounds, 1 · 0.25 under 1 is silent: two repeats.
    expect(await at({ level: 25, feedback: 25 }, 16 / 127)).toEqual([4, 1]);
  });

  it('agrees with its model on every copy, over a sweep of values', async () => {
    const cases: ParamValues[] = [
      { level: 70, feedback: 60, pitch: -5, rate: noteValueIndex('1/16T') },
      { level: 100, feedback: 130, pitch: 12, rate: noteValueIndex('1/32'), mute2: 1 },
      { level: 40, feedback: 90, sync: 'off', timeMs: 37, input: 'mute' },
    ];
    for (const values of cases) {
      for (const [pitch, velocity] of [[20, 90], [64, 33], [118, 127]]) {
        const R = 4;
        const { strikes: s } = await play(1, R, values, [{ pitch, at: 1000, length: 800, velocity: velocity / 127 }], 40000);
        const want = echoes({ ...values, repeats: R }, pitch, velocity, 120).filter((e) => e.sounds).map((e) => [e.c, e.k, e.v]);
        expect(s.map((x) => [x.lane, x.key, x.vel]), JSON.stringify({ values, pitch, velocity })).toEqual(want);
      }
    }
  });

  it('mutes: Input Mute silences the played note only; a muted repeat stays silent', async () => {
    const { strikes: s } = await play(1, 3, { ...ECHO, input: 'mute', mute2: 1, rate: noteValueIndex('1/16') }, [{ pitch: 60, at: 1000, length: 2000 }], 30000);
    expect(s.map((x) => x.lane)).toEqual([1, 3]);
  });

  it('echoes each note exactly once while the delay sweeps with repeats pending', async () => {
    for (const [from, to] of [[40, 400], [400, 40]]) {
      const notes = Array.from({ length: 12 }, (_, i) => ({ pitch: 50 + i, at: 1000 + 2400 * i, length: 900 }));
      const worklet = await unit(1, 3, { ...ECHO, sync: 'off', timeMs: from }, notes);
      // The delay moves in steps across the notes.
      for (let i = 1; i <= 8; i += 1) setValues(worklet, { timeMs: from + ((to - from) * i) / 8 }, 1000 + 3000 * i);
      const s = strikes(worklet.render(blocks(150000)), 4);
      for (const c of [1, 2, 3]) expect(s.filter((x) => x.lane === c).map((x) => x.key), `${from}→${to} copy ${c}`).toEqual(notes.map((x) => x.pitch));
    }
  });

  it('drops pending repeats at a pause, a stop or a seek; keeps them over a loop wrap; echoes while stopped', async () => {
    const notes = [{ pitch: 60, at: 1000, length: 2000 }];
    const values = { ...ECHO, rate: noteValueIndex('1/4') };
    // Paused after the first repeat (24 000) and before the second (48 000).
    const worklet = await unit(1, 3, values, notes);
    worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: transport({ atFrame: 30000, running: false, epoch: 2, secondsOrigin: 0, sharedSeconds: false, positionBeats: (30000 - START) / 24000 }) });
    const paused = strikes(worklet.render(blocks(90000)), 4);
    expect(paused.map((x) => x.lane)).toEqual([0, 1]);
    // A loop wrap is no jump: all three sound.
    const looped = await play(1, 3, values, notes, 90000, transport({ loop: { start: 0, end: 1.5 } }));
    expect(looped.strikes.map((x) => x.lane)).toEqual([0, 1, 2, 3]);
    // Stopped, at the tempo it knows.
    const stopped = await play(1, 3, values, notes, 90000, transport({ running: false }));
    expect(stopped.strikes.map((x) => x.lane)).toEqual([0, 1, 2, 3]);
  });

  it('silences a repeat past the echo window', async () => {
    // A half note at 30 BPM is 4 s: the first repeat already falls past 2^17 samples.
    const slow = transport({ beatsPerSec: 0.5, tempoBpm: 30 });
    const { strikes: s } = await play(1, 2, { ...ECHO, rate: noteValueIndex('1/2') }, [{ pitch: 60, at: 1000, length: 2000 }], 4 * SR + 10000, slow);
    expect(s.map((x) => x.lane)).toEqual([0]);
    expect(echoes({ ...ECHO, repeats: 2, rate: noteValueIndex('1/2') }, 60, 100, 30).map((e) => e.why)).toEqual(['', 'window', 'window']);
    expect(WINDOW).toBe(131072);
  });

  it('bypassed, from the next note on: the dry note passes, the added lanes are released', async () => {
    const worklet = await unit(1, 1, { ...ECHO, rate: noteValueIndex('1/16') }, [{ pitch: 60, at: 1000, length: 2000 }, { pitch: 62, at: 20000, length: 2000 }]);
    worklet.post({ type: 'param', data: { path: '/psVoice/s0/bypass', value: 1 }, frame: 10000 });
    const s = strikes(worklet.render(blocks(40000)), 2);
    expect(s.map((x) => [x.lane, x.key])).toEqual([[0, 60], [1, 60], [0, 62]]);
  });
});
