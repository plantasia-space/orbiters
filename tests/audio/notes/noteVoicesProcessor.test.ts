// @vitest-environment node
import { describe, it, expect } from 'vitest';

import noteTest from '../../../src/audio/modules/engines/faust/generated/noteTest.js';
import faustTestGain from '../../../src/audio/modules/engines/faust/generated/faustTestGain.js';
import {
  NOTE_MESSAGE_TYPE, laneAddresses, withNoteVoices, type NoteOp,
} from '../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { BLOCK, createOfflineWorklet, firstSound } from './offlineWorklet';
import { CLIP_MESSAGE_TYPE, CLIP_NOTES_MESSAGE_TYPE, CLIP_SWAP_MESSAGE_TYPE, clipProgram } from '../../../src/audio/modules/engines/faust/clipPlayer';
import { PS_TIME_MESSAGE_TYPE, barLength } from '../../../src/audio/modules/engines/faust/musicalTime';

const SR = 48000;
const RELEASE = 0.05;

const player = () => createPlayer();

function createPlayer(polyphony?: number) {
  // The committed runtime registers every processor through the note layer: no wrapping here.
  const artifact = polyphony === undefined
    ? noteTest
    : { ...noteTest, dspMeta: { ...noteTest.dspMeta, ui: onlyLanes(noteTest.dspMeta.ui, polyphony) } };
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  const send = (message: NoteOp) => worklet.post({ type: NOTE_MESSAGE_TYPE, ...message });
  worklet.post({ type: 'param', data: { path: '/noteTest/release', value: RELEASE * 1000 } });
  send({ op: 'release', seconds: RELEASE });
  const on = (id: string, pitch: number, frame: number) => send({
    op: 'on', id, pitch, velocity: 0.8, time: frame / SR, source: 'keys', dimension: 'I',
  });
  const off = (id: string, frame: number) => send({ op: 'off', id, time: frame / SR });
  return { worklet, send, on, off };
}

/** The UI tree with lanes past `count` hidden from the layer: a smaller polyphony, same DSP. */
function onlyLanes(ui: typeof noteTest.dspMeta.ui, count: number): typeof noteTest.dspMeta.ui {
  return ui.map((item) => ({
    ...item,
    ...(item.items ? { items: onlyLanes(item.items, count) } : {}),
  })).filter((item) => !/^(gate|key|vel)(\d+)$/.test(item.label) || Number(/\d+$/.exec(item.label)![0]) < count);
}

const peak = (samples: Float32Array) => samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0);

describe('the note layer in the worklet', () => {
  it('finds a notes instrument\'s lanes by FAUST\'s names', () => {
    const lanes = laneAddresses(noteTest.dspMeta.ui);
    expect(lanes).toHaveLength(8);
    expect(lanes?.[3]).toEqual({ gate: '/noteTest/lanes/gate3', key: '/noteTest/lanes/key3', vel: '/noteTest/lanes/vel3' });
  });

  it('finds them inside a composed voice too, where each slot is a group', () => {
    const ui = [{ type: 'vgroup', label: 'psVoice', items: [{ type: 'hgroup', label: 's0', items: [{ type: 'hgroup', label: 'lanes', items: [
      { type: 'checkbox', label: 'gate0', address: '/psVoice/s0/lanes/gate0' },
      { type: 'nentry', label: 'key0', address: '/psVoice/s0/lanes/key0' },
      { type: 'nentry', label: 'vel0', address: '/psVoice/s0/lanes/vel0' },
    ] }] }] }];
    expect(laneAddresses(ui)).toEqual([{ gate: '/psVoice/s0/lanes/gate0', key: '/psVoice/s0/lanes/key0', vel: '/psVoice/s0/lanes/vel0' }]);
  });

  it('leaves a DSP with no lanes untouched', () => {
    const Processor = class { static parameterDescriptors = []; };
    expect(laneAddresses(faustTestGain.dspMeta.ui)).toBeNull();
    expect(withNoteVoices(Processor, faustTestGain.dspMeta)).toBe(Processor);
  });

  it('keeps the lanes to itself: they are not AudioParams, the envelope still is', () => {
    const { worklet } = player();
    const names = (worklet.processor.constructor as unknown as { parameterDescriptors: Array<{ name: string }> })
      .parameterDescriptors.map((d) => d.name);
    expect(names.some((name) => name.includes('/lanes/'))).toBe(false);
    expect(names).toContain('/noteTest/release');
  });

  it('plays a chord sent by time, each note on its own sample', () => {
    const frames = [1000, 1001, 1333, 2049];
    const pitches = [48, 55, 64, 71];
    const render = (count: number) => {
      const { worklet, on } = player();
      frames.slice(0, count).forEach((frame, i) => on(`n${i}`, pitches[i], frame));
      return worklet.render(24 * BLOCK)[0];
    };
    for (let count = 1; count <= frames.length; count += 1) {
      const without = render(count - 1);
      const diff = render(count).map((sample, i) => sample - without[i]);
      expect(firstSound(diff)).toBe(frames[count - 1]);
    }
  });

  it('plays a late note at the top of the next block, never in the past', () => {
    const { worklet, on } = player();
    worklet.render(4 * BLOCK);
    on('late', 60, 10);
    expect(firstSound(worklet.render(4 * BLOCK)[0])).toBe(0);
  });

  it('ends a chord on its offs, and nothing is left sounding', () => {
    const { worklet, on, off } = player();
    [60, 64, 67].forEach((pitch, i) => on(`n${i}`, pitch, 0));
    ['n0', 'n1', 'n2'].forEach((id) => off(id, 4000));
    const [left] = worklet.render(64 * BLOCK);
    expect(peak(left.slice(0, 4000))).toBeGreaterThan(0.05);
    expect(peak(left.slice(4000 + RELEASE * SR + BLOCK))).toBe(0);
  });

  it('steals past its polyphony, and all-notes-off still leaves nothing stuck', () => {
    const { worklet, on, send } = player();
    for (let i = 0; i < 12; i += 1) on(`n${i}`, 48 + i, i * 100);
    worklet.render(16 * BLOCK);
    send({ op: 'allOff', time: 0 });
    const tail = worklet.render(32 * BLOCK)[0];
    expect(peak(tail.slice(RELEASE * SR + BLOCK))).toBe(0);
  });

  it('allocates in the order notes sound, not the order they arrive', () => {
    // One lane: a note scheduled ahead, then a live note that sounds before it and ends before it.
    const { worklet, send } = createPlayer(1);
    send({ op: 'on', id: 'ahead', pitch: 72, velocity: 1, time: 3000 / SR, source: 'seq', dimension: 'I' });
    send({ op: 'on', id: 'live', pitch: 48, velocity: 1, time: 500 / SR, source: 'keys', dimension: 'I' });
    send({ op: 'off', id: 'live', time: 1000 / SR });
    const [left] = worklet.render(48 * BLOCK);
    // The later note takes the lane at its own frame (not stolen before it sounds), and plays on
    // after the live note ended: the live note's off didn't close it.
    const zeroCrossings = (from: number, to: number) => {
      let n = 0;
      for (let i = from + 1; i < to; i += 1) if ((left[i - 1] < 0) !== (left[i] < 0)) n += 1;
      return n;
    };
    expect(firstSound(left)).toBe(500);
    expect(peak(left.slice(4000, 5000))).toBeGreaterThan(0.05);
    // C5 (523 Hz) crosses zero ~11 times in 500 frames, C3 (131 Hz) ~3: the pitch is the later note's.
    expect(zeroCrossings(4000, 4500)).toBeGreaterThan(8);
  });

  it('ends every note of a source that left, and only those', () => {
    const { worklet, send } = player();
    send({ op: 'on', id: 'a', pitch: 60, velocity: 1, time: 0, source: 'peer-1', dimension: 'I' });
    send({ op: 'on', id: 'b', pitch: 67, velocity: 1, time: 0, source: 'peer-2', dimension: 'I' });
    send({ op: 'source', source: 'peer-1', time: 0 });
    const tail = worklet.render(64 * BLOCK)[0];
    // peer-2's note still sounds long after peer-1's release ended.
    expect(peak(tail.slice(6000))).toBeGreaterThan(0.05);
  });
});

describe('the piano roll clip in the note layer', () => {
  it('plays a clip note on its own frame, from the transport it hears', () => {
    const { worklet } = createPlayer();
    // 120 BPM: two beats a second; a note at beat 0.25 sounds at 0.125 s.
    worklet.post({
      type: PS_TIME_MESSAGE_TYPE,
      message: { epoch: 0, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: barLength(4, 4) },
    });
    worklet.post({ type: CLIP_MESSAGE_TYPE, clip: clipProgram({ notes: [{ id: 'a', pitch: 60, start: 0.25, length: 0.5, velocity: 100 }], loopStart: 0, loopLength: 4 }, { dimension: 'I' }) });
    const [left] = worklet.render(Math.ceil((SR * 0.2) / BLOCK) * BLOCK);
    expect(firstSound(left)).toBe(SR * 0.125);
  });

  it('tells the main thread the clip notes it strikes and ends, at their time', () => {
    const { worklet } = createPlayer();
    worklet.post({
      type: PS_TIME_MESSAGE_TYPE,
      message: { epoch: 0, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: barLength(4, 4) },
    });
    worklet.post({ type: CLIP_MESSAGE_TYPE, clip: clipProgram({ notes: [{ id: 'a', pitch: 60, start: 0.25, length: 0.5, velocity: 100 }], loopStart: 0, loopLength: 4 }, { dimension: 'I' }) });
    worklet.render(Math.ceil((SR * 0.5) / BLOCK) * BLOCK);
    const told = (worklet.processor.port as unknown as { sent: Array<{ type: string; notes: Array<{ op: string; time: number; pitch?: number }> }> }).sent
      .filter((m) => m.type === CLIP_NOTES_MESSAGE_TYPE)
      .flatMap((m) => m.notes);
    // On at beat 0.25 (0.125 s), off at beat 0.75 (0.375 s).
    expect(told.map(({ op, time, pitch }) => ({ op, time, pitch }))).toEqual([
      { op: 'on', time: 0.125, pitch: 60 },
      { op: 'off', time: 0.375, pitch: undefined },
    ]);
  });

  it('swaps a launched clip in on its beat, from its start marker, and answers with its ticket', () => {
    const { worklet } = createPlayer();
    worklet.post({
      type: PS_TIME_MESSAGE_TYPE,
      message: { epoch: 0, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: barLength(4, 4) },
    });
    // Launched on beat 1 from clip beat 2: its note at clip beat 2.25 sounds at beat 1.25 (0.625 s).
    const launched = clipProgram(
      { notes: [{ id: 'a', pitch: 60, start: 2.25, length: 0.5, velocity: 100 }], loopStart: 0, loopLength: 4 },
      { dimension: 'I', origin: { beat: 1, start: 2 } },
    );
    worklet.post({ type: CLIP_MESSAGE_TYPE, clip: launched, swap: { at: 1, ticket: 5 } });
    const sent = () => (worklet.processor.port as unknown as { sent: Array<{ type: string; made?: Array<[number, number]> }> }).sent;
    const [left] = worklet.render(Math.ceil((SR * 0.4) / BLOCK) * BLOCK);
    expect(firstSound(left)).toBe(-1);
    expect(sent().filter((m) => m.type === CLIP_SWAP_MESSAGE_TYPE)).toEqual([]);
    const [later] = worklet.render(Math.ceil((SR * 0.4) / BLOCK) * BLOCK);
    expect(sent().filter((m) => m.type === CLIP_SWAP_MESSAGE_TYPE).flatMap((m) => m.made)).toEqual([[5, 1]]);
    const at = Math.ceil((SR * 0.4) / BLOCK) * BLOCK;
    expect(at + firstSound(later)).toBe(SR * 0.625);
  });

  it('plays nothing while the transport is stopped', () => {
    const { worklet } = createPlayer();
    worklet.post({
      type: PS_TIME_MESSAGE_TYPE,
      message: { epoch: 0, running: false, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: barLength(4, 4) },
    });
    worklet.post({ type: CLIP_MESSAGE_TYPE, clip: clipProgram({ notes: [{ id: 'a', pitch: 60, start: 0, length: 1, velocity: 100 }], loopStart: 0, loopLength: 4 }) });
    expect(firstSound(worklet.render(16 * BLOCK)[0])).toBe(-1);
  });
});
