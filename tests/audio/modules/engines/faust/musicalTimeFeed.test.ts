/**
 * The main thread's side of musical time: what a voice's feed sends its units, and when.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
  createMusicalTimeFeed, JUMP_S, STEER_MS, type MusicalTimeReading,
} from '../../../../../src/audio/modules/engines/faust/musicalTimeFeed';
import { beatsAt, PS_LFO_MESSAGE_TYPE, PS_TIME_MESSAGE_TYPE, type TransportMessage } from '../../../../../src/audio/modules/engines/faust/musicalTime';
import type { FaustDspMeta } from '../../../../../src/audio/modules/engines/faust/faustArtifact';

const SR = 48000;
const TIMED: FaustDspMeta = {
  name: 't', inputs: 0, outputs: 1, compile_options: '',
  ui: [{ type: 'nentry', label: 'psTimeTick', address: '/t/psTimeTick', meta: [{ ps_time: 'tick' }] }],
};
const PLAIN: FaustDspMeta = { name: 'p', inputs: 0, outputs: 1, compile_options: '', ui: [{ type: 'hslider', label: 'gain', address: '/p/gain' }] };

function fakeNode() {
  const sent: TransportMessage[] = [];
  const node = { port: { postMessage: (data: { type: string; message: TransportMessage }) => { if (data.type === PS_TIME_MESSAGE_TYPE) sent.push(data.message); } } };
  return { node: node as unknown as AudioWorkletNode, sent };
}

let now = 0;
let reading: MusicalTimeReading;
const source = { nowSec: () => now, sampleRate: () => SR, read: () => reading };

beforeEach(() => {
  vi.useFakeTimers();
  now = 10;
  reading = { running: true, beats: 4, beatsPerSec: 2, tempoBpm: 120, loop: null, bar: { n: 4, d: 1 } };
});
afterEach(() => vi.useRealTimers());

describe('the free LFOs\' seconds', () => {
  const attached = () => {
    const feed = createMusicalTimeFeed(source);
    const unit = fakeNode();
    feed.attach(unit.node, TIMED);
    return { feed, sent: unit.sent };
  };

  it('alone, they start at the transport\'s start and its jumps, and run on through a steer', () => {
    reading = { ...reading, running: false };
    const { feed, sent } = attached();
    feed.update();
    expect(sent[0]).toMatchObject({ secondsOrigin: 10 * SR, sharedSeconds: false });
    now = 12;
    reading = { ...reading, running: true };
    feed.update();
    expect(sent[1].secondsOrigin).toBe(12 * SR);
    now = 12.6;
    reading = { ...reading, beats: 4 + 0.6 * 2 };
    vi.advanceTimersByTime(STEER_MS);
    expect(sent[sent.length - 1].secondsOrigin).toBe(12 * SR);
    now = 13;
    feed.update({ jump: true });
    expect(sent[sent.length - 1].secondsOrigin).toBe(13 * SR);
  });

  it('in a room, they are the session\'s: its zero, wherever the transport is', () => {
    reading = { ...reading, sessionSec: 100.5 };
    const { feed, sent } = attached();
    feed.update({ jump: true });
    expect(sent[0]).toMatchObject({ secondsOrigin: (10 - 100.5) * SR, sharedSeconds: true });
  });
});

describe('the musical time feed', () => {
  it('feeds only units that read the transport', () => {
    const feed = createMusicalTimeFeed(source);
    const timed = fakeNode();
    const plain = fakeNode();
    feed.attach(timed.node, TIMED);
    feed.attach(plain.node, PLAIN);
    feed.update();
    expect(timed.sent).toHaveLength(1);
    expect(plain.sent).toHaveLength(0);
  });

  it('stamps a message with the audio frame its reading is true at', () => {
    const feed = createMusicalTimeFeed(source);
    feed.update();
    expect(feed.current()).toMatchObject({ atFrame: 10 * SR, positionBeats: 4, beatsPerSec: 2, running: true, epoch: 0 });
  });

  it('raises the epoch on a jump, and only then', () => {
    const feed = createMusicalTimeFeed(source);
    feed.update();
    feed.update({ jump: true });
    feed.update();
    expect(feed.current()?.epoch).toBe(1);
  });

  it('absorbs a drift by bending the rate, keeping the position continuous', () => {
    const feed = createMusicalTimeFeed(source);
    const unit = fakeNode();
    feed.attach(unit.node, TIMED);
    feed.update();
    const first = feed.current()!;
    now += STEER_MS / 1000;
    // The voice is 5 ms ahead of where the worklet has got to.
    reading = { ...reading, beats: 4 + 1 + 0.005 * 2 };
    vi.advanceTimersByTime(STEER_MS);
    const steered = feed.current()!;
    expect(steered.epoch).toBe(0);
    expect(steered.positionBeats).toBeCloseTo(beatsAt(first, now * SR, SR), 9);
    expect(steered.beatsPerSec).toBeGreaterThan(2);
    expect(steered.beatsPerSec).toBeLessThan(2 * 1.02);
    expect(unit.sent).toHaveLength(2);
  });

  it('takes a move past the jump threshold as a jump', () => {
    const feed = createMusicalTimeFeed(source);
    feed.attach(fakeNode().node, TIMED);
    feed.update();
    now += STEER_MS / 1000;
    reading = { ...reading, beats: 4 + 1 + (JUMP_S * 2) * 2 };
    vi.advanceTimersByTime(STEER_MS);
    expect(feed.current()).toMatchObject({ epoch: 1, positionBeats: reading.beats });
  });

  it('reads either side of a loop wrap as the same place', () => {
    reading = { ...reading, beats: 0.9, loop: { start: 0, end: 1 } };
    const feed = createMusicalTimeFeed(source);
    feed.attach(fakeNode().node, TIMED);
    feed.update();
    now += STEER_MS / 1000; // 1 beat on: the worklet folded to 0.9, the voice reads 0.9 too.
    vi.advanceTimersByTime(STEER_MS);
    expect(feed.current()?.epoch).toBe(0);
  });

  it('steers only while something runs and someone listens', () => {
    const feed = createMusicalTimeFeed(source);
    feed.update();
    expect(vi.getTimerCount()).toBe(0);
    const detach = feed.attach(fakeNode().node, TIMED);
    expect(vi.getTimerCount()).toBe(1);
    reading = { ...reading, running: false };
    feed.update({ jump: true });
    expect(vi.getTimerCount()).toBe(0);
    reading = { ...reading, running: true };
    feed.update();
    detach();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('re-reading the voice never moves a phase: a small difference keeps the predicted position', () => {
    const feed = createMusicalTimeFeed(source);
    feed.attach(fakeNode().node, TIMED);
    feed.update();
    const first = feed.current()!;
    now += 0.2;
    // A tempo change lands; the player reads 2 ms behind where the worklet got to.
    reading = { ...reading, beats: 4 + 0.4 - 0.004, beatsPerSec: 3, tempoBpm: 180 };
    feed.update();
    expect(feed.current()).toMatchObject({ epoch: 0, beatsPerSec: 3 });
    expect(feed.current()!.positionBeats).toBeCloseTo(beatsAt(first, now * SR, SR), 9);
  });

  it('play on a shared beat that moved during the pause is a jump', () => {
    reading = { ...reading, running: false };
    const feed = createMusicalTimeFeed(source);
    feed.attach(fakeNode().node, TIMED);
    feed.update({ jump: true });
    now += 5;
    reading = { ...reading, running: true, beats: 14 };
    feed.update();
    expect(feed.current()).toMatchObject({ epoch: 2, positionBeats: 14, running: true });
  });
});

describe('the Orbiter\'s LFO bank, through the feed', () => {
  const BANK: FaustDspMeta = {
    name: 'b', inputs: 0, outputs: 1, compile_options: '',
    ui: [
      { type: 'nentry', label: 'psTimeTick', address: '/b/psTimeTick', meta: [{ ps_time: 'tick' }] },
      { type: 'nentry', label: 'psLfoHz0', address: '/b/psLfoHz0', meta: [{ ps_lfo: '0.hz' }] },
    ],
  };
  const bankNode = () => {
    const sent: unknown[] = [];
    const node = { port: { postMessage: (data: { type: string; values?: unknown }) => { if (data.type === PS_LFO_MESSAGE_TYPE) sent.push(data.values); } } };
    return { node: node as unknown as AudioWorkletNode, sent };
  };

  it('sends every change to the units that read the bank, and hands its values to one being built', () => {
    const feed = createMusicalTimeFeed(source);
    expect(feed.lfoBank()).toBeNull();
    const reader = bankNode();
    const other = bankNode();
    feed.attach(reader.node, BANK);
    feed.attach(other.node, TIMED);
    feed.setLfoBank({ '0.hz': 2 });
    expect(reader.sent).toEqual([{ '0.hz': 2 }]);
    expect(other.sent).toEqual([]);
    expect(feed.lfoBank()).toEqual({ '0.hz': 2 });
    // One attached later hears what stands.
    const late = bankNode();
    const detach = feed.attach(late.node, BANK);
    expect(late.sent).toEqual([{ '0.hz': 2 }]);
    detach();
    feed.setLfoBank({ '0.hz': 3 });
    expect(late.sent).toHaveLength(1);
  });

  it('reads the seconds the units\' free LFOs count: alone from the last start, in a room the session\'s', () => {
    const feed = createMusicalTimeFeed(source);
    feed.attach(fakeNode().node, TIMED);
    reading = { ...reading, running: false };
    feed.update();
    now = 12;
    reading = { ...reading, running: true };
    feed.update();
    now = 12.5;
    expect(feed.lfoSeconds()).toBeCloseTo(0.5, 6);
    reading = { ...reading, sessionSec: 100 };
    feed.update({ jump: true });
    now = 13.5;
    expect(feed.lfoSeconds()).toBeCloseTo(101, 6);
  });

  it('counts the free LFOs\' landings on the transport\'s own events: a start, a jump, the room\'s seconds taking over; never a plain stop, a steer or a big callback', () => {
    const feed = createMusicalTimeFeed(source);
    feed.attach(fakeNode().node, TIMED);
    reading = { ...reading, running: false };
    feed.update();
    const stopped = feed.lfoLandings();
    // Play.
    reading = { ...reading, running: true };
    feed.update();
    expect(feed.lfoLandings()).toBe(stopped + 1);
    // Running on: re-reads, and the clock read late by a whole big callback (80 ms), land nothing.
    now += 0.5;
    reading = { ...reading, beats: reading.beats + 1 };
    feed.update();
    now += 0.08;
    expect(feed.lfoSeconds()).toBeGreaterThan(0);
    expect(feed.lfoLandings()).toBe(stopped + 1);
    // A seek: one landing. Running turning off with no new epoch: none (the DSP's `land` turns on
    // running starting, not stopping).
    feed.update({ jump: true });
    expect(feed.lfoLandings()).toBe(stopped + 2);
    reading = { ...reading, running: false };
    feed.update();
    expect(feed.lfoLandings()).toBe(stopped + 2);
    // A room's seconds taking over: one landing; leaving the room: none.
    reading = { ...reading, sessionSec: 100 };
    feed.update();
    expect(feed.lfoLandings()).toBe(stopped + 3);
    reading = { ...reading, sessionSec: undefined };
    feed.update();
    expect(feed.lfoLandings()).toBe(stopped + 3);
  });
});
