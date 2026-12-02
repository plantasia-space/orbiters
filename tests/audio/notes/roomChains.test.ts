// @vitest-environment node
/**
 * The real note modules together in a room: a generator, then the MIDI effects that draw, add notes or
 * hold them, composed as a head composes them and rendered for two peers of one room. Each module has
 * its own two-peer test; this one asks what they do in a chain, where one module's notes are another's
 * input.
 *
 * A peer is a worklet on the room's transport and seed. One hears the player's notes late (the wire),
 * or joins while the others play (its program starts mid-song, on the beat the room is at). What is
 * compared is the notes leaving the chain: the keys and velocities sounding on every sample.
 *
 * Random's and Velocity's draws are numbered by the beat each note started on (a generator's step, the
 * stamp a player's note travels with) and its key, so a peer that missed a step, or heard two hands in
 * another order, draws what the others draw from the next note, and a joiner from its first. The checks
 * marked "as it stands" state a limit of today's design, not a wish.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { artifactCompiler } from '../libFaust';

import { buildHeadPrograms, composedParamAddress, HEAD_PROGRAM_NAME, type VoiceSlot } from 'entangled-worlds-orbiters-shared/faust';
import type { FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';
import { controlValue } from '../../../src/audio/modules/engines/faust/moduleInserts';
import { NOTE_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../src/audio/modules/engines/faust/musicalTime';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { slotNotes, type ModuleManifest } from '../../../src/audio/modules/schema';
import { patternKey, STEP_COUNT } from '../../../src/rack/stepPatterns';
import type { ParamValues } from '../../../src/rack/types';
import { createOfflineWorklet, type OfflineWorklet } from './offlineWorklet';

const SR = 48000;
/** The transport starts here: a sequencer's pattern tables are full by then. */
const START = 256;
/** 120 BPM: a beat is 24 000 samples, a sixteenth 6 000. */
const BEAT = 24000;
const STEP = 6000;
const ROOM = 77;

let compile: Awaited<ReturnType<typeof artifactCompiler>>;

beforeAll(async () => { compile = await artifactCompiler(); }, 120000);

/** A module in the chain, with the values it plays with. */
interface Mod { id: string; values?: ParamValues }

function manifestOf(id: string) {
  const manifest: ModuleManifest | undefined = MODULE_CATALOG.get(id)?.manifest;
  if (!manifest || manifest.render !== 'faust') throw new Error(`no FAUST module ${id}`);
  return manifest;
}

/** The instrument a head ends with: the composer writes the note modules as a program of their own in front of it. */
const INSTRUMENT = 'noteTest.dsp';

/** The chain as a slot list: each module with its lanes at its values, then the instrument, `n` notes in. */
function slotsOf(n: number, mods: Mod[]): VoiceSlot[] {
  return [
    ...mods.map((mod) => {
      const manifest = manifestOf(mod.id);
      return { dspFileName: manifest.dsp.file, notes: slotNotes(manifest, mod.values) };
    }),
    { dspFileName: INSTRUMENT, notes: { kind: 'instrument' as const, polyphony: n } },
  ];
}

const built = new Map<string, Promise<{ artifact: FaustArtifact; lanes: number }>>();
/** The note modules' program, as the shared composer writes it for a head: its outputs are the lanes. */
function chain(n: number, mods: Mod[]) {
  const head = buildHeadPrograms(slotsOf(n, mods));
  if (!head.notes) throw new Error('a chain needs a note module');
  const { key, source } = head.notes;
  if (!built.has(key)) built.set(key, compile(source, HEAD_PROGRAM_NAME).then((artifact) => ({ artifact, lanes: head.lanes })));
  return built.get(key)!;
}

/** A note as a peer hears it, in frames, with the beat its player stamped it with (`beat`). */
interface Note { id: string; pitch: number; at: number; off?: number; beat: number }

/** The beat a player's note is stamped with, played at frame `at` of a peer that started with the room. */
const stamp = (at: number) => (at - START) / BEAT;

interface PeerOptions {
  /** The room's frame this peer's program starts on (a joiner): its transport is on the room's beat. */
  joinAt?: number;
  notes?: Note[];
}

/** One peer of the room: the values, the seed, the transport on the room's beat, then its notes. */
function peer(artifact: FaustArtifact, mods: Mod[], { joinAt = 0, notes = [] }: PeerOptions = {}): OfflineWorklet {
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  const root = artifact.dspName;
  const param = (path: string, value: number) => {
    if (!artifact.paramAddresses.includes(path)) throw new Error(`no control at ${path}`);
    worklet.post({ type: 'param', data: { path, value }, frame: 0 });
  };
  mods.forEach((mod, slot) => {
    const manifest = manifestOf(mod.id);
    const structural = typeof manifest.lanesOut === 'object' ? manifest.lanesOut.param : null;
    Object.entries(mod.values ?? {}).forEach(([key, value]) => {
      // A lanes-out value shaped the program: it has no control.
      if (key === structural) return;
      const control = manifest.dsp.controls[key];
      if (!control) throw new Error(`${mod.id} has no control for ${key}`);
      const sent = Number(controlValue(manifest, key, value));
      if (!(sent >= 0) && typeof value === 'string') throw new Error(`${mod.id} has no ${key} "${value}"`);
      param(composedParamAddress(root, slot, control), sent);
    });
  });
  artifact.paramAddresses.filter((path) => path.endsWith('/psNotesRoom')).forEach((path) => param(path, ROOM));
  // Every peer counts the room's session seconds: a joiner `joinAt` frames into the room is that far on.
  const message: TransportMessage = {
    epoch: 1, running: true, positionBeats: joinAt / BEAT, beatsPerSec: 2, loop: null, atFrame: START, tempoBpm: 120, bar: { n: 4, d: 1 },
    secondsOrigin: START - joinAt, sharedSeconds: true,
  };
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message });
  notes.forEach(({ id, pitch, at, off, beat }) => {
    const note = { id, pitch, velocity: 100 / 127, source: 'room', dimension: 'I' };
    worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'on', ...note, beat, time: at / SR });
    if (off !== undefined) worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', ...note, time: off / SR });
  });
  return worklet;
}

const blocks = (frames: number) => Math.ceil(frames / 128) * 128;

/**
 * What sounds on every frame, as two numbers a frame: each sounding note is its key and velocity in
 * one whole number, and a frame holds their sum and the sum of their squares. Which lane carries a
 * note is the note layer's choice and may differ between peers; what sounds may not.
 */
function sounding(out: Float32Array[], lanes: number): [Float64Array, Float64Array] {
  const frames = out[0].length;
  const sum = new Float64Array(frames);
  const squares = new Float64Array(frames);
  for (let lane = 0; lane < lanes; lane += 1) {
    const [gate, key, vel] = [out[3 * lane], out[3 * lane + 1], out[3 * lane + 2]];
    for (let f = 0; f < frames; f += 1) {
      if (!(gate[f] > 0)) continue;
      const note = 1 + Math.round(key[f]) * 128 + Math.round(vel[f]);
      sum[f] += note;
      squares[f] += note * note;
    }
  }
  return [sum, squares];
}

type Sounding = ReturnType<typeof sounding>;
const differs = (a: Sounding, b: Sounding, fa: number, fb: number) => a[0][fa] !== b[0][fb] || a[1][fa] !== b[1][fb];

/**
 * The frame of `b` from which it sounds what `a` sounds `shift` frames later, to the end; null if their
 * last frames still differ.
 */
function sameFrom(a: Sounding, b: Sounding, shift = 0): number | null {
  const end = Math.min(a[0].length - shift, b[0].length);
  let f = end - 1;
  while (f >= 0 && !differs(a, b, f + shift, f)) f -= 1;
  return f === end - 1 ? null : f + 1;
}

/** The share of `b`'s frames from `from` on that sound something else than `a` does `shift` frames later. */
function differing(a: Sounding, b: Sounding, from: number, shift = 0): number {
  const end = Math.min(a[0].length - shift, b[0].length);
  let count = 0;
  for (let f = from; f < end; f += 1) if (differs(a, b, f + shift, f)) count += 1;
  return count / (end - from);
}

/** A Step Sequencer pattern: sixteen steps on, a different note each, half of them by chance, in a random order. */
function pattern(): ParamValues {
  const values: ParamValues = { direction: 'random' };
  for (let i = 0; i < STEP_COUNT; i += 1) {
    values[patternKey('on', i)] = i < 16 ? 1 : 0;
    values[patternKey('note', i)] = (i * 5) % 12;
    values[patternKey('chance', i)] = 50;
  }
  return values;
}

const SEQUENCER: Mod = { id: 'ps.stepSequencer', values: pattern() };
const RANDOM: Mod = { id: 'ps.random', values: { chance: 60, choices: 3 } };
const VELOCITY: Mod = { id: 'ps.velocity', values: { random: 40 } };
/** A triad on every note, strummed: its copies sound (at its defaults their level is 0). */
const CHORD: Mod = { id: 'ps.chord', values: { level: 100, source: 'inKey', shape: 0, strum: 30 } };
/** One repeat that sounds (at its defaults its level is 0). */
const ECHO: Mod = { id: 'ps.noteEcho', values: { level: 80 } };
const ARP: Mod = { id: 'ps.arpeggiator' };

/** A joiner's program starts here: whole blocks, and not on a step. */
const JOIN = 8 * BEAT + 23 * 128;
const SONG = JOIN + 16 * BEAT;

describe('a generator and its effects, nobody playing: a late joiner', () => {
  it('Step Sequencer → Chord → Note Echo: the joiner matches once the echoes it missed have run out', async () => {
    const mods = [SEQUENCER, CHORD, ECHO];
    const { artifact, lanes } = await chain(1, mods);
    const out = peer(artifact, mods).render(blocks(SONG));
    // Every lane plays: the chord's copies and each one's repeat.
    for (let lane = 0; lane < lanes; lane += 1) expect(out[3 * lane].some((gate) => gate > 0)).toBe(true);
    const room = sounding(out, lanes);
    const joiner = sounding(peer(artifact, mods, { joinAt: JOIN }).render(blocks(SONG - JOIN)), lanes);
    const apart = differing(room, joiner, START, JOIN);
    const from = sameFrom(room, joiner, JOIN);
    // Measured: a quarter beat in (the step it joined on, then its repeat).
    expect(from).not.toBeNull();
    expect(from!).toBeLessThan(START + BEAT);
    expect(apart).toBeLessThan(0.02);
  }, 300000);

  it('Step Sequencer → Random → Velocity: the joiner matches from its first step, handed nothing', async () => {
    const mods = [SEQUENCER, RANDOM, VELOCITY];
    const { artifact, lanes } = await chain(1, mods);
    const room = sounding(peer(artifact, mods).render(blocks(SONG)), lanes);
    const joiner = sounding(peer(artifact, mods, { joinAt: JOIN }).render(blocks(SONG - JOIN)), lanes);
    const from = sameFrom(room, joiner, JOIN);
    // The step it joined on is cut short; from the next one, every note and every draw is the room's.
    expect(from).not.toBeNull();
    expect(from!).toBeLessThan(START + BEAT);
    expect(differing(room, joiner, START + BEAT, JOIN)).toBe(0);
  }, 300000);
});

describe('a generator and its effects, a player holding keys: a peer that hears them late', () => {
  /** 40 ms on the wire. */
  const LATE = 1920;
  /** A chord pressed just before a step and let go just before another, then a second one held on: the late peer crosses each step. */
  const keys = (shift: number): Note[] => [60, 64, 67].flatMap((pitch, i) => [
    { id: `a${i}`, pitch, at: START + 8 * STEP - 900 + shift, off: START + 40 * STEP - 900 + shift, beat: stamp(START + 8 * STEP - 900) },
    { id: `b${i}`, pitch: pitch + 5, at: START + 56 * STEP - 900 + shift, beat: stamp(START + 56 * STEP - 900) },
  ]);
  const FRAMES = blocks(START + 160 * STEP);

  it('Arpeggiator alone: the same steps from the first step after each note arrived', async () => {
    const mods = [ARP];
    const { artifact, lanes } = await chain(4, mods);
    const player = sounding(peer(artifact, mods, { notes: keys(0) }).render(FRAMES), lanes);
    const late = sounding(peer(artifact, mods, { notes: keys(LATE) }).render(FRAMES), lanes);
    const from = sameFrom(player, late);
    expect(from).not.toBeNull();
    // The last key reached the player before step 56 and the late peer just after it: step 57 is the same.
    expect(from!).toBeLessThanOrEqual(START + 57 * STEP);
  }, 300000);

  it('Arpeggiator → Random → Velocity: the same notes from the step after the last key arrived', async () => {
    const mods = [ARP, RANDOM, VELOCITY];
    const { artifact, lanes } = await chain(4, mods);
    const player = sounding(peer(artifact, mods, { notes: keys(0) }).render(FRAMES), lanes);
    const late = sounding(peer(artifact, mods, { notes: keys(LATE) }).render(FRAMES), lanes);
    // The late peer struck a note fewer on the way: it costs that step alone, every draw after it is the same.
    const from = sameFrom(player, late);
    expect(from).not.toBeNull();
    expect(from!).toBeLessThanOrEqual(START + 57 * STEP);
    expect(differing(player, late, START + 57 * STEP)).toBe(0);
  }, 300000);
});

describe('no generator: two players on one Orbiter', () => {
  it('Random → Velocity: two notes of one pitch class heard in the other order draw the same on both peers', async () => {
    const mods = [RANDOM, VELOCITY];
    const { artifact, lanes } = await chain(4, mods);
    // Two hands a few milliseconds apart, an octave apart. For the first six pairs each peer hears its
    // own player's note first; for the last six they hear them in the same order.
    const PAIRS = 12;
    const SWAPPED = 6;
    const GAP = 9000;
    const pairAt = (i: number) => START + 4000 + GAP * i;
    const line = (first: (i: number) => 'x' | 'y'): Note[] => Array.from({ length: PAIRS }, (_, i) => {
      const [x, y] = first(i) === 'x' ? [0, 300] : [300, 0];
      return [
        { id: `x${i}`, pitch: 48 + (i % 3) * 2, at: pairAt(i) + x, off: pairAt(i) + x + 3000, beat: stamp(pairAt(i)) },
        { id: `y${i}`, pitch: 60 + (i % 3) * 2, at: pairAt(i) + y, off: pairAt(i) + y + 3000, beat: stamp(pairAt(i) + 300) },
      ];
    }).flat();
    const FRAMES = blocks(pairAt(PAIRS + 2));
    const one = sounding(peer(artifact, mods, { notes: line(() => 'x') }).render(FRAMES), lanes);
    const other = sounding(peer(artifact, mods, { notes: line((i) => (i < SWAPPED ? 'y' : 'x')) }).render(FRAMES), lanes);
    // Only where both notes of a pair sound on both peers, so the stagger itself is not counted.
    const both = (from: number, to: number) => {
      let apart = 0;
      for (let i = from; i < to; i += 1) for (let f = pairAt(i) + 600; f < pairAt(i) + 2700; f += 1) if (differs(one, other, f, f)) apart += 1;
      return apart / ((to - from) * 2100);
    };
    // Each note draws from its own stamp and key, whichever reached a peer first.
    expect(both(0, PAIRS)).toBe(0);
    expect(differing(one, other, pairAt(SWAPPED))).toBe(0);
  }, 300000);
});

describe('an instrument\'s LFO: a late joiner', () => {
  const lfo = (sync: number) => compile(`import("stdfaust.lib"); syn = library("ps_synth.lib");
process = syn.lfo(${sync}, 0.7, 4, 1, 0, 0, 0);`);
  /** The worst difference between the joiner and the room `shift` frames later, once the joiner runs. */
  const run = async (sync: number, shift: number) => {
    const artifact = await lfo(sync);
    const room = peer(artifact, []).render(blocks(SONG))[0];
    const joiner = peer(artifact, [], { joinAt: JOIN }).render(blocks(SONG - JOIN))[0];
    let worst = 0;
    for (let f = START + 128; f < joiner.length; f += 1) worst = Math.max(worst, Math.abs(room[f + shift] - joiner[f]));
    return worst;
  };

  it('synced to the beat, it is on the room\'s phase', async () => {
    expect(await run(1, JOIN)).toBeLessThan(1e-3);
  }, 120000);

  it('free, it is on the room\'s phase from the joiner\'s first sample: it counts the room\'s seconds', async () => {
    // Within one cell of the sine's table: the phasor runs at the knob's rate, held on the target's.
    expect(await run(0, JOIN)).toBeLessThan((2 * Math.PI) / 2048 + 1e-5);
  }, 120000);
});
