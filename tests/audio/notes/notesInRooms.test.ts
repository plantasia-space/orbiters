// @vitest-environment node
/**
 * Notes in a room: two peers on one transport, one of them hearing a note late, must play the same
 * steps from the first step after the note arrives. The test arpeggiator is the generator under test:
 * what it plays on a step is a function of the step and the held set, never of when a gate rose, so a
 * late note can only cost the steps before it arrived.
 *
 * Checked on the arpeggiator's own output lanes (gate and key, sample for sample), where a difference
 * can't hide in an envelope's tail, and then through the test instrument, by the pitch each step sounds.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { buildVoiceProgram } from 'entangled-worlds-orbiters-shared/faust';
import { collectParamAddresses, type FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../src/audio/modules/engines/faust/musicalTime';
import { BLOCK, createOfflineWorklet } from './offlineWorklet';
import { createNoteRouter, DEFAULT_NOTE_INPUT } from '../../../src/input/notes/noteRouter';
import { createRoomNotes, receiveNoteAddress, type RoomNotes } from '../../../src/room/roomNotes';

const SR = 48000;
/** 120 BPM, four steps a beat: a step is 6000 samples, and a note sounds for the first 3000. */
const STEP = 6000;
const LANES = 4;

let compile: (source: string) => Promise<FaustArtifact>;

beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const compiler = new fw.FaustCompiler(libFaust);
  compile = async (source) => {
    const generator = new fw.FaustMonoDspGenerator();
    await generator.compile(compiler, 'psVoice', source, '-I / -ftz 2');
    const factory = generator.factory!;
    const dspMeta = JSON.parse(factory.json);
    return {
      processorName: factory.shaKey,
      dspName: 'psVoice',
      dspMeta,
      paramAddresses: collectParamAddresses(dspMeta.ui),
      wasmBase64: Buffer.from(factory.code).toString('base64'),
      sampleSize: 4,
    };
  };
}, 60000);

type Worklet = ReturnType<typeof createOfflineWorklet>;
type Played = { id: string; pitch: number; frame: number };

const running: TransportMessage = {
  epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: { n: 4, d: 1 },
};

/** One peer: the transport, the room's seed, then its notes, each on the frame it arrived. */
function peer(artifact: FaustArtifact, notes: Played[], { mode = 0, room = 0, prefix = '' } = {}): Worklet {
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: running });
  const param = (path: string, value: number) => worklet.post({ type: 'param', data: { path, value }, frame: 0 });
  param(`/psVoice/${prefix}mode`, mode);
  param(`/psVoice/${prefix}psNotesRoom`, room);
  notes.forEach(({ id, pitch, frame }) => worklet.post({
    type: NOTE_MESSAGE_TYPE, op: 'on', id, pitch, velocity: 1, time: frame / SR, source: 'room', dimension: 'I',
  }));
  return worklet;
}

/** The arpeggiator's lanes out, as `gate`, `key` and `vel` per lane. */
const lanesOf = (out: Float32Array[]) => Array.from({ length: LANES }, (_, i) => ({ gate: out[3 * i], key: out[3 * i + 1] }));

/** The key each step sounds (null: silence), read at the step's first sample. */
function stepsOf(out: Float32Array[], count: number): (number | null)[] {
  const lanes = lanesOf(out);
  return Array.from({ length: count }, (_, s) => {
    const at = s * STEP + 1;
    const lane = lanes.find(({ gate }) => gate[at] > 0);
    return lane ? lane.key[at] : null;
  });
}

/**
 * The keys sounding on every sample, the same from `from` on. Which lane carries a note is the note
 * layer's choice, in the order notes arrived, so it may differ between peers; what sounds may not.
 */
function sameFrom(a: Float32Array[], b: Float32Array[], from: number): boolean {
  const sounding = (lanes: ReturnType<typeof lanesOf>, f: number) => lanes
    .filter(({ gate }) => gate[f] > 0).map(({ key }) => key[f]).sort((x, y) => x - y).join(',');
  const la = lanesOf(a);
  const lb = lanesOf(b);
  for (let f = from; f < la[0].gate.length; f += 1) if (sounding(la, f) !== sounding(lb, f)) return false;
  return true;
}

const C = 60;
const E = 64;
const G = 67;
/** Eight steps: 375 whole blocks. */
const FRAMES = 8 * STEP;

describe('notes in a room: the same steps on every peer', () => {
  let arp: FaustArtifact;
  beforeAll(async () => {
    arp = await compile(`import("stdfaust.lib"); nt = library("ps_notes.lib");
process = nt.chainEntry(${LANES}) : library("noteTestArp.dsp")[SLOT = 0;].notes(${LANES}) : nt.toPlay(${LANES});`);
  }, 60000);

  const chord: Played[] = [{ id: 'c', pitch: C, frame: 0 }, { id: 'e', pitch: E, frame: 1000 }, { id: 'g', pitch: G, frame: 1000 }];
  const render = (notes: Played[], options = {}) => peer(arp, notes, options).render(FRAMES);

  it('plays the held keys upward, one a step', () => {
    // Step 0 hears C alone (E and G come in after it began), then C E G in turn.
    expect(stepsOf(render(chord), 8)).toEqual([C, E, G, C, E, G, C, E]);
  });

  it('a peer hearing a note late matches from the first step after it arrived', () => {
    const player = render(chord);
    // G reaches this peer during step 2: steps 1 and 2 are played without it, step 3 on is the same.
    const late = render(chord.map((note) => (note.id === 'g' ? { ...note, frame: 2 * STEP + 1000 } : note)));
    expect(stepsOf(late, 8)).toEqual([C, E, C, C, E, G, C, E]);
    expect(sameFrom(player, late, 2 * STEP)).toBe(false);
    expect(sameFrom(player, late, 3 * STEP)).toBe(true);
  });

  it('a late joiner struck with the held notes matches from its next step', () => {
    const player = render(chord);
    // The join snapshot: every held note, struck when it lands, mid-step 4.
    const joiner = render(chord.map((note) => ({ ...note, frame: 4 * STEP + 2500 })));
    expect(sameFrom(player, joiner, 5 * STEP)).toBe(true);
  });

  it('draws the same random steps on every peer of a room, and others in another room', () => {
    const random = (room: number, notes = chord) => render(notes, { mode: 2, room });
    const here = random(7);
    const late = random(7, chord.map((note) => (note.id === 'e' ? { ...note, frame: STEP + 2000 } : note)));
    expect(sameFrom(here, late, 2 * STEP)).toBe(true);
    expect(sameFrom(here, random(8), STEP)).toBe(false);
  });

  it('plays nothing while the transport is stopped', () => {
    const worklet = peer(arp, chord);
    worklet.post({ type: PS_TIME_MESSAGE_TYPE, message: { ...running, epoch: 2, running: false } });
    expect(stepsOf(worklet.render(FRAMES), 8).every((key) => key === null)).toBe(true);
  });
});

describe('notes in a room: through the instrument', () => {
  it('the late peer sounds what the player sounds once its note has arrived and the earlier steps have rung out', async () => {
    const head = await compile(buildVoiceProgram({
      voiceName: 'psVoice',
      slots: [
        { dspFileName: 'noteTestArp.dsp', notes: { kind: 'generator', lanesPerLane: 1 } },
        { dspFileName: 'noteTest.dsp', notes: { kind: 'instrument', polyphony: LANES } },
      ],
    }));
    const render = (gFrame: number) => {
      const worklet = peer(head, [{ id: 'c', pitch: C, frame: 0 }, { id: 'g', pitch: G, frame: gFrame }], { prefix: 's0/' });
      worklet.post({ type: 'param', data: { path: '/psVoice/s1/release', value: 1 }, frame: 0 });
      worklet.post({ type: 'param', data: { path: '/psVoice/s1/attack', value: 1 }, frame: 0 });
      return worklet.render(FRAMES)[0];
    };
    const player = render(1000);
    const late = render(2 * STEP + 1000);
    // The pitch a step sounds, as the saw's cycles over the note (a waveform's phase may differ: an
    // idle note voice's oscillator runs on at whatever key its lane held last).
    const cycles = (samples: Float32Array, step: number) => {
      let count = 0;
      for (let f = step * STEP + 101; f < step * STEP + 2900; f += 1) if (samples[f - 1] <= 0 && samples[f] > 0) count += 1;
      return count;
    };
    const steps = (samples: Float32Array) => Array.from({ length: 8 }, (_, s) => cycles(samples, s));
    const heard = steps(player);
    const lateHeard = steps(late);
    // G (≈ 23 cycles a note) and C (≈ 15) are told apart; step 1 differs, step 3 on agrees.
    expect(Math.abs(heard[1] - lateHeard[1])).toBeGreaterThan(4);
    for (let s = 3; s < 8; s += 1) expect(Math.abs(heard[s] - lateHeard[s]), `step ${s}`).toBeLessThanOrEqual(1);
  }, 60000);
});

describe('notes in a room, end to end: from one player\'s keys, over the wire, into every peer\'s worklet', () => {
  let arp: FaustArtifact;
  beforeAll(async () => {
    arp = await compile(`import("stdfaust.lib"); nt = library("ps_notes.lib");
process = nt.chainEntry(${LANES}) : library("noteTestArp.dsp")[SLOT = 0;].notes(${LANES}) : nt.toPlay(${LANES});`);
  }, 60000);

  /**
   * A client: the real note router and room notes, its note port the worklet's note layer, rendered
   * a stretch at a time so a note lands on the block it arrived in. `a` holds the deck.
   */
  function client(id: string, relay: Array<{ from: string; address: string; args: unknown[] }>) {
    const worklet = peer(arp, []);
    const out: Float32Array[][] = [];
    // As the notes unit sends them: the note whole (its time and source), and its dimension.
    const port = {
      noteOn: (note: { id: string; pitch: number; velocity: number; time: number; source: string }) => worklet.post({
        type: NOTE_MESSAGE_TYPE, op: 'on', ...note, dimension: 'I',
      }),
      noteOff: (note: { id: string; time?: number }) => worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'off', id: note.id, time: note.time ?? 0 }),
      allNotesOff: () => worklet.post({ type: NOTE_MESSAGE_TYPE, op: 'allOff', time: 0 }),
      setExpression: () => {},
    };
    const holds = (_wire: string, clientId: string) => clientId === 'a';
    let notes: RoomNotes | null = null;
    const router = createNoteRouter({
      focus: () => ({ voice: 'v', dimension: 'I' }),
      voices: () => ['v'],
      headDimensions: () => ['I'],
      activeDimension: () => 'I',
      noteInput: () => DEFAULT_NOTE_INPUT,
      target: () => port,
      allTargets: () => [port],
      now: () => worklet.currentFrame / SR,
      allow: (d, source) => notes?.allow(d, source) ?? true,
      onChange: (change) => notes?.onChange(change),
    });
    notes = createRoomNotes({
      selfId: () => id,
      live: () => true,
      canSelfDrive: () => holds('0', id),
      holds,
      present: () => true,
      wireIdForVoice: () => '0',
      voiceForWire: () => 'v',
      beat: () => ({ beats: (worklet.currentFrame / SR) * 2, beatsPerSec: 2, nowSec: worklet.currentFrame / SR }),
      send: (address, args) => relay.push({ from: id, address, args }),
      router,
    });
    return {
      id, router, notes,
      /** Render up to `frame`. */
      until(frame: number) { out.push(worklet.render(frame - worklet.currentFrame)); },
      output: () => Array.from({ length: out[0].length }, (_, c) => {
        const all = new Float32Array(out.reduce((n, part) => n + part[c].length, 0));
        let at = 0;
        out.forEach((part) => { all.set(part[c], at); at += part[c].length; });
        return all;
      }),
    };
  }

  const deliver = (relay: Array<{ from: string; address: string; args: unknown[] }>, to: ReturnType<typeof client>) => {
    // Through the room client's own way in.
    relay.splice(0).forEach(({ from, address, args }) => receiveNoteAddress(to.notes, from, address, args));
  };

  it('a chord played on one peer and heard late on another plays the same steps there from the next step, and ends on both', () => {
    const wire: Array<{ from: string; address: string; args: unknown[] }> = [];
    const a = client('a', wire);
    const b = client('b', wire);
    const both = (frame: number) => { a.until(frame); b.until(frame); };
    const key = (id: string, pitch: number) => a.router.noteOn({ type: 'on', id, pitch, velocity: 1, time: 0, source: 'keys' }, { kind: 'keyboard', voice: 'v' });

    // The player holds C E G a little into step 0; it reaches b during step 2 (whole blocks throughout).
    both(8 * BLOCK);
    key('c', C);
    key('e', E);
    key('g', G);
    expect(wire).toHaveLength(3);
    const late = 2 * STEP + 8 * BLOCK;
    both(Math.ceil(late / BLOCK) * BLOCK);
    deliver(wire, b);
    // The player lets go during step 5; the offs reach b at once.
    both(Math.ceil((5 * STEP + 500) / BLOCK) * BLOCK);
    ['c', 'e', 'g'].forEach((id) => a.router.noteOff({ id, time: 0 }));
    deliver(wire, b);
    both(FRAMES);

    const played = a.output();
    const heard = b.output();
    // Step 0 began before the chord: silent on the player too; then C E G in turn.
    expect(stepsOf(played, 5)).toEqual([null, E, G, C, E]);
    expect(stepsOf(heard, 2)).toEqual([null, null]);
    // Mid-step 2, once it has arrived, the late peer already sounds the key the player sounds.
    const sounding = (out: Float32Array[], frame: number) => lanesOf(out).filter(({ gate }) => gate[frame] > 0).map(({ key }) => key[frame]);
    expect(sounding(heard, 2 * STEP + 2500)).toEqual([G]);
    expect(sounding(played, 2 * STEP + 2500)).toEqual([G]);
    // From the first step after the note arrived, every sample sounds the same keys.
    expect(sameFrom(played, heard, 3 * STEP)).toBe(true);
    expect(sameFrom(played, heard, 2 * STEP)).toBe(false);
    // Nothing held and nothing sounding after the release, on either peer.
    expect(stepsOf(played, 8).slice(6)).toEqual([null, null]);
    expect(stepsOf(heard, 8).slice(6)).toEqual([null, null]);
    expect(a.router.held()).toEqual([]);
    expect(b.router.held()).toEqual([]);
  });

  it('a peer whose player leaves ends their notes: nothing stuck', () => {
    const wire: Array<{ from: string; address: string; args: unknown[] }> = [];
    const a = client('a', wire);
    const b = client('b', wire);
    a.router.noteOn({ type: 'on', id: 'c', pitch: C, velocity: 1, time: 0, source: 'keys' }, { kind: 'keyboard', voice: 'v' });
    deliver(wire, b);
    b.until(Math.ceil((2 * STEP) / BLOCK) * BLOCK);
    b.notes.releaseClient('a');
    b.until(FRAMES);
    // It sounded on b until the player left, just after step 2 began; nothing after.
    expect(stepsOf(b.output(), 8)).toEqual([C, C, C, null, null, null, null, null]);
    expect(b.router.held()).toEqual([]);
  });
});

