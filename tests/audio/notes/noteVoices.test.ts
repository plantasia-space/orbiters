// @vitest-environment node
import { describe, it, expect } from 'vitest';

import { NoteVoices, type LaneWrite, type NoteOnEvent } from '../../../src/audio/notes/noteVoices';
import noteTest from '../../../src/audio/modules/engines/faust/generated/noteTest.js';
import { BLOCK, createOfflineWorklet } from './offlineWorklet';

const SR = 48000;
const FADE = 240; // 5 ms at 48 kHz

const on = (id: string, pitch: number, frame: number, extra: Partial<NoteOnEvent> = {}): NoteOnEvent => ({
  id, pitch, frame, velocity: 1, source: 'keys', dimension: 'I', ...extra,
});
const strikes = (writes: LaneWrite[]) => writes.filter((w) => w.control === 'gate' && w.value === 1);
const laneOf = (writes: LaneWrite[]) => strikes(writes)[0].lane;

describe('note voices: allocation', () => {
  it('gives each note of a chord its own lane, on its own frame', () => {
    const voices = new NoteVoices({ polyphony: 4, sampleRate: SR, releaseSeconds: 0.2 });
    const lanes = [60, 64, 67].map((pitch, i) => {
      const writes = voices.noteOn(on(`n${i}`, pitch, 100 + i));
      expect(strikes(writes)[0].frame).toBe(100 + i);
      return laneOf(writes);
    });
    expect(new Set(lanes).size).toBe(3);
  });

  it('writes key and velocity with the gate, on the same frame', () => {
    const voices = new NoteVoices({ polyphony: 2, sampleRate: SR, releaseSeconds: 0.2 });
    const writes = voices.noteOn(on('a', 69, 10, { velocity: 0.5 }));
    expect(writes).toEqual([
      { frame: 10, lane: 0, control: 'key', value: 69 },
      { frame: 10, lane: 0, control: 'vel', value: 63.5 },
      { frame: 10, lane: 0, control: 'gate', value: 1 },
    ]);
  });

  it('keeps a lane busy until its release ends, not until its note-off', () => {
    const voices = new NoteVoices({ polyphony: 2, sampleRate: SR, releaseSeconds: 0.1 });
    const first = laneOf(voices.noteOn(on('a', 60, 0)));
    voices.noteOff({ id: 'a', frame: 1000 });
    // Still releasing: the other, free lane is taken.
    expect(laneOf(voices.noteOn(on('b', 62, 1000 + 4799)))).not.toBe(first);
    voices.noteOff({ id: 'b', frame: 10000 });
    // Its release ended (1000 + 4800): the lane silent longest is taken, on the note's own frame.
    const writes = voices.noteOn(on('c', 64, 20000));
    expect(laneOf(writes)).toBe(first);
    expect(strikes(writes)[0].frame).toBe(20000);
  });

  it('retriggers the same pitch on its own lane, with a fresh gate edge and no fade', () => {
    const voices = new NoteVoices({ polyphony: 4, sampleRate: SR, releaseSeconds: 0.2 });
    const lane = laneOf(voices.noteOn(on('a', 60, 0)));
    const writes = voices.noteOn(on('b', 60, 500, { source: 'other' }));
    expect(writes).toContainEqual({ frame: 500, lane, control: 'gate', value: 0 });
    expect(strikes(writes)).toEqual([{ frame: 501, lane, control: 'gate', value: 1 }]);
    // The first note left the ledger: its off can no longer close the retriggered one.
    expect(voices.noteOff({ id: 'a', frame: 600 })).toEqual([]);
    expect(voices.entry('b')?.inputLane).toBe(lane);
  });

  it('steals the oldest releasing lane before any held one', () => {
    const voices = new NoteVoices({ polyphony: 3, sampleRate: SR, releaseSeconds: 1 });
    const a = laneOf(voices.noteOn(on('a', 60, 0)));
    voices.noteOn(on('b', 62, 10));
    const c = laneOf(voices.noteOn(on('c', 64, 20)));
    voices.noteOff({ id: 'c', frame: 30 });
    voices.noteOff({ id: 'a', frame: 40 });
    // a released after c, so c is the oldest in release.
    expect(laneOf(voices.noteOn(on('d', 65, 50)))).toBe(c);
    expect(a).not.toBe(c);
  });

  it('steals the oldest held lane when nothing is releasing, fading it first', () => {
    const voices = new NoteVoices({ polyphony: 2, sampleRate: SR, releaseSeconds: 1 });
    const a = laneOf(voices.noteOn(on('a', 60, 0)));
    voices.noteOn(on('b', 62, 10));
    const writes = voices.noteOn(on('c', 64, 100));
    expect(writes).toEqual([
      { frame: 100, lane: a, control: 'vel', value: 0 },
      { frame: 100 + FADE - 1, lane: a, control: 'gate', value: 0 },
      { frame: 100 + FADE, lane: a, control: 'key', value: 64 },
      { frame: 100 + FADE, lane: a, control: 'vel', value: 127 },
      { frame: 100 + FADE, lane: a, control: 'gate', value: 1 },
    ]);
    // The stolen note is gone from the ledger; its off does nothing.
    expect(voices.noteOff({ id: 'a', frame: 200 })).toEqual([]);
  });

  it('plays mono with polyphony 1: the last note wins', () => {
    const voices = new NoteVoices({ polyphony: 1, sampleRate: SR, releaseSeconds: 0.2 });
    voices.noteOn(on('a', 60, 0));
    voices.noteOn(on('b', 67, 100));
    expect(voices.entry('a')).toBeUndefined();
    expect(voices.entry('b')?.inputLane).toBe(0);
  });

  it('refuses a polyphony outside 1 … 16', () => {
    for (const polyphony of [0, 17, 2.5]) {
      expect(() => new NoteVoices({ polyphony, sampleRate: SR, releaseSeconds: 0.2 })).toThrow(/polyphony/);
    }
  });
});

describe('note voices: the order of writes on a lane', () => {
  it('re-striking a held id releases and strikes with a gate edge between', () => {
    const voices = new NoteVoices({ polyphony: 2, sampleRate: SR, releaseSeconds: 0.2 });
    voices.noteOn(on('a', 60, 0));
    const writes = voices.noteOn(on('a', 60, 100));
    expect(writes.filter((w) => w.control === 'gate')).toEqual([
      { frame: 100, lane: 0, control: 'gate', value: 0 },
      { frame: 101, lane: 0, control: 'gate', value: 1 },
    ]);
  });

  it('never strikes a lane before an off still pending on it', () => {
    const voices = new NoteVoices({ polyphony: 1, sampleRate: SR, releaseSeconds: 0.2 });
    voices.noteOn(on('a', 60, 0));
    voices.noteOn(on('b', 64, 100)); // a steal: strikes at 100 + FADE
    voices.noteOff({ id: 'b', frame: 102 }); // its off waits for its strike: 100 + FADE
    const writes = voices.noteOn(on('c', 64, 103));
    expect(strikes(writes)).toEqual([{ frame: 100 + FADE + 1, lane: 0, control: 'gate', value: 1 }]);
  });
});

describe('note voices: the ledger', () => {
  it('pairs by id, not pitch: two sources on one pitch end separately', () => {
    const voices = new NoteVoices({ polyphony: 4, sampleRate: SR, releaseSeconds: 0.2 });
    voices.noteOn(on('a', 60, 0, { source: 'midi' }));
    voices.noteOn(on('b', 60, 10, { source: 'keys' }));
    expect(voices.noteOff({ id: 'b', frame: 20 })).toHaveLength(1);
    expect(voices.noteOff({ id: 'b', frame: 30 })).toEqual([]);
  });

  it('records the dimension the note-on went to', () => {
    const voices = new NoteVoices({ polyphony: 2, sampleRate: SR, releaseSeconds: 0.2 });
    voices.noteOn(on('a', 60, 0, { dimension: 'II' }));
    expect(voices.entry('a')).toMatchObject({ dimension: 'II', source: 'keys', derivedLanes: [], generation: 0 });
  });

  it('never releases a stolen lane before its late strike', () => {
    const voices = new NoteVoices({ polyphony: 1, sampleRate: SR, releaseSeconds: 0.2 });
    voices.noteOn(on('a', 60, 0));
    voices.noteOn(on('b', 64, 100));
    expect(voices.noteOff({ id: 'b', frame: 110 })).toEqual([{ frame: 100 + FADE, lane: 0, control: 'gate', value: 0 }]);
  });

  it('ends every note of a source that left, and only those', () => {
    const voices = new NoteVoices({ polyphony: 4, sampleRate: SR, releaseSeconds: 0.2 });
    voices.noteOn(on('a', 60, 0, { source: 'peer-1' }));
    voices.noteOn(on('b', 62, 0, { source: 'peer-2' }));
    voices.noteOn(on('c', 64, 0, { source: 'peer-1' }));
    expect(voices.releaseSource('peer-1', 50)).toHaveLength(2);
    expect(voices.held().map((e) => e.eventId)).toEqual(['b']);
  });

  it('releases every held note on all-notes-off', () => {
    const voices = new NoteVoices({ polyphony: 4, sampleRate: SR, releaseSeconds: 0.2 });
    ['a', 'b', 'c'].forEach((id, i) => voices.noteOn(on(id, 60 + i, 0)));
    const writes = voices.allNotesOff(99);
    expect(writes).toHaveLength(3);
    expect(writes.every((w) => w.control === 'gate' && w.value === 0 && w.frame === 99)).toBe(true);
    expect(voices.held()).toEqual([]);
  });

  it('on a rebuild, hands back the held notes and refuses offs from the old generation', () => {
    const voices = new NoteVoices({ polyphony: 4, sampleRate: SR, releaseSeconds: 0.2 });
    voices.noteOn(on('a', 60, 0));
    voices.noteOn(on('b', 64, 5));
    const held = voices.rebuild();
    expect(held.map((e) => e.eventId)).toEqual(['a', 'b']);
    expect(voices.generation).toBe(1);
    // Re-struck in the new program: a stale off from the old one can't close it.
    voices.noteOn(on('a', 60, 1000));
    expect(voices.noteOff({ id: 'a', frame: 1001, generation: 0 })).toEqual([]);
    expect(voices.noteOff({ id: 'a', frame: 1002, generation: 1 })).toHaveLength(1);
  });
});

describe('note voices through the test instrument', () => {
  const post = (worklet: ReturnType<typeof createOfflineWorklet>, writes: LaneWrite[]) => writes.forEach((w) => {
    worklet.post({ type: 'param', data: { path: `/noteTest/lanes/${w.control}${w.lane}`, value: w.value }, frame: w.frame });
  });

  it('steals without a hard cut', () => {
    const voices = new NoteVoices({ polyphony: 1, sampleRate: SR, releaseSeconds: 0.2 });
    const worklet = createOfflineWorklet(noteTest, { sampleRate: SR });
    post(worklet, voices.noteOn(on('a', 45, 0)));
    post(worklet, voices.noteOn(on('b', 72, 4000)));
    const [left] = worklet.render(64 * BLOCK);
    // Not cut: the stolen note is still sounding just after the steal (the fade has only begun)…
    const level = (from: number, to: number) => Math.max(...left.slice(from, to).map(Math.abs));
    const peak = level(1000, 4000);
    expect(level(4000, 4048)).toBeGreaterThan(peak * 0.3);
    // …and faded to near silence by the time the new note strikes the lane (a saw's own wrap is a
    // full-amplitude step, so the level is what is measured, not the steps).
    expect(level(4000 + FADE - 24, 4000 + FADE)).toBeLessThan(peak * 0.02);
  });

  it('leaves nothing sounding after a rebuild mid-chord and the chord\'s release', () => {
    const release = 0.05;
    const voices = new NoteVoices({ polyphony: 8, sampleRate: SR, releaseSeconds: release });
    const worklet = createOfflineWorklet(noteTest, { sampleRate: SR });
    worklet.post({ type: 'param', data: { path: '/noteTest/release', value: release * 1000 } });
    ['a', 'b', 'c'].forEach((id, i) => post(worklet, voices.noteOn(on(id, 60 + 4 * i, 0))));
    worklet.render(8 * BLOCK);
    // Before the swap every lane is released in the old program…
    post(worklet, voices.allNotesOff(worklet.currentFrame));
    const held = voices.rebuild();
    // …and the new program starts silent, re-striking the keys still down (here: all of them).
    const next = createOfflineWorklet(noteTest, { sampleRate: SR });
    next.post({ type: 'param', data: { path: '/noteTest/release', value: release * 1000 } });
    held.forEach((entry) => post(next, voices.noteOn({ ...entry, id: entry.eventId, frame: 0 })));
    next.render(8 * BLOCK);
    post(next, held.flatMap((entry) => voices.noteOff({ id: entry.eventId, frame: next.currentFrame })));

    const oldTail = worklet.render(32 * BLOCK)[0];
    const newTail = next.render(32 * BLOCK)[0];
    // 50 ms of release is 2400 frames; past it both programs are silent.
    const after = 2400 + BLOCK;
    expect(Math.max(...oldTail.slice(after).map(Math.abs))).toBe(0);
    expect(Math.max(...newTail.slice(after).map(Math.abs))).toBe(0);
    expect(voices.held()).toEqual([]);
  });
});

describe('note voices: mono and legato', () => {
  const mono = (legato: boolean) => new NoteVoices({ polyphony: 8, sampleRate: SR, releaseSeconds: 0.2, mono: true, legato });

  it('plays every note on lane 0, a new one retargeting it with no fade', () => {
    const voices = mono(false);
    voices.noteOn(on('a', 60, 0));
    const writes = voices.noteOn(on('b', 64, 100, { velocity: 0.5 }));
    // The gate drops for one frame and the new note strikes: no vel-0 fade first.
    expect(writes).toEqual([
      { frame: 100, lane: 0, control: 'gate', value: 0 },
      { frame: 101, lane: 0, control: 'key', value: 64 },
      { frame: 101, lane: 0, control: 'vel', value: 63.5 },
      { frame: 101, lane: 0, control: 'gate', value: 1 },
    ]);
  });

  it('with legato moves only the key: the gate stays up, the level stays', () => {
    const voices = mono(true);
    voices.noteOn(on('a', 60, 0));
    expect(voices.noteOn(on('b', 64, 100))).toEqual([{ frame: 100, lane: 0, control: 'key', value: 64 }]);
  });

  it('returns to the newest note still held when the sounding one ends (last-note priority)', () => {
    const voices = mono(true);
    voices.noteOn(on('a', 60, 0));
    voices.noteOn(on('b', 64, 10));
    voices.noteOn(on('c', 67, 20));
    // b ends unheard, under c.
    expect(voices.noteOff({ id: 'b', frame: 30 })).toEqual([]);
    // c ends: back to a, the only one held.
    expect(voices.noteOff({ id: 'c', frame: 40 })).toEqual([{ frame: 40, lane: 0, control: 'key', value: 60 }]);
    // a ends: nothing held, the release runs.
    expect(voices.noteOff({ id: 'a', frame: 50 })).toEqual([{ frame: 50, lane: 0, control: 'gate', value: 0 }]);
    expect(voices.held()).toEqual([]);
  });

  it('without legato strikes again on the way back, with that note\'s own velocity', () => {
    const voices = mono(false);
    voices.noteOn(on('a', 60, 0, { velocity: 0.25 }));
    voices.noteOn(on('b', 64, 10));
    expect(voices.noteOff({ id: 'b', frame: 40 })).toEqual([
      { frame: 40, lane: 0, control: 'gate', value: 0 },
      { frame: 41, lane: 0, control: 'key', value: 60 },
      { frame: 41, lane: 0, control: 'vel', value: 31.75 },
      { frame: 41, lane: 0, control: 'gate', value: 1 },
    ]);
  });

  it('strikes over its own release without a fade', () => {
    const voices = mono(false);
    voices.noteOn(on('a', 60, 0));
    voices.noteOff({ id: 'a', frame: 100 });
    const writes = voices.noteOn(on('b', 64, 200));
    expect(writes.some((w) => w.control === 'vel' && w.value === 0)).toBe(false);
    expect(strikes(writes)).toEqual([{ frame: 200, lane: 0, control: 'gate', value: 1 }]);
  });

  it('ends every held note in one release, never moving back on the way out', () => {
    const voices = mono(true);
    ['a', 'b', 'c'].forEach((id, i) => voices.noteOn(on(id, 60 + i, i)));
    expect(voices.allNotesOff(100)).toEqual([{ frame: 100, lane: 0, control: 'gate', value: 0 }]);
    expect(voices.held()).toEqual([]);
  });

  it('re-strikes held notes after a rebuild with the newest on top', () => {
    const voices = mono(true);
    ['a', 'b'].forEach((id, i) => voices.noteOn(on(id, 60 + i, i)));
    const held = voices.rebuild();
    expect(held.map((entry) => entry.eventId)).toEqual(['a', 'b']);
    held.forEach((entry) => voices.noteOn({ ...entry, id: entry.eventId, frame: 0 }));
    expect(voices.noteOff({ id: 'b', frame: 10 })).toEqual([{ frame: 10, lane: 0, control: 'key', value: 60 }]);
  });

  it('switches from the next note on: mono off keeps the sounding note, drops the ones under it', () => {
    const voices = mono(true);
    voices.noteOn(on('a', 60, 0));
    voices.noteOn(on('b', 64, 10));
    voices.setMono(false);
    expect(voices.entry('a')).toBeUndefined();
    expect(voices.entry('b')?.inputLane).toBe(0);
    // Poly again: the next note takes a free lane.
    expect(laneOf(voices.noteOn(on('c', 67, 20)))).not.toBe(0);
  });
});

describe('note voices: the beat a note started on', () => {
  const beats = (writes: LaneWrite[]) => writes.filter((w) => w.control === 'beat').map(({ frame, lane, value }) => ({ frame, lane, value }));

  it('writes it with the gate, on the strike\'s own frame (after a steal\'s fade too), and nothing when none came', () => {
    const voices = new NoteVoices({ polyphony: 1, sampleRate: SR, releaseSeconds: 0.2 });
    expect(beats(voices.noteOn(on('a', 60, 10, { beat: 96 })))).toEqual([{ frame: 10, lane: 0, value: 96 }]);
    const stolen = voices.noteOn(on('b', 62, 20, { beat: 100 }));
    expect(beats(stolen)).toEqual([{ frame: strikes(stolen)[0].frame, lane: 0, value: 100 }]);
    expect(strikes(stolen)[0].frame).toBe(20 + FADE);
    expect(beats(voices.noteOn(on('c', 64, 9000)))).toEqual([]);
  });

  it('mono: a lane moving back to a held note strikes it on that note\'s own beat', () => {
    const voices = new NoteVoices({ polyphony: 8, sampleRate: SR, releaseSeconds: 0.2, mono: true });
    voices.noteOn(on('low', 48, 0, { beat: 24 }));
    expect(beats(voices.noteOn(on('high', 60, 100, { beat: 48 })))).toEqual([{ frame: 101, lane: 0, value: 48 }]);
    expect(beats(voices.noteOff({ id: 'high', frame: 200 }))).toEqual([{ frame: 201, lane: 0, value: 24 }]);
  });
});

describe('note voices: a key struck again on one tick', () => {
  const tick = (beat: number) => beat * 24;
  const TICK = 1000; // frames a tick, at 120 BPM

  it('moves on a tick per strike within a tick\'s time, in any order, and never into the next tick', async () => {
    const { nextKeyTick } = await import('../../../src/audio/notes/noteVoices');
    const stamps = new Map();
    expect(nextKeyTick(stamps, 'k', 2.01, 0, TICK)).toBe(tick(2));
    expect(nextKeyTick(stamps, 'k', 2.02, 300, TICK)).toBe(tick(2) + 1);
    // A hair earlier (arrived out of order) still moves on; two at one moment too.
    expect(nextKeyTick(stamps, 'k', 2.005, 400, TICK)).toBe(tick(2) + 2);
    expect(nextKeyTick(stamps, 'k', 2.005, 400, TICK)).toBe(tick(2) + 3);
    expect(nextKeyTick(stamps, 'k', 2 + 1 / 24, 1300, TICK)).toBe(tick(2) + 1);
    expect(nextKeyTick(stamps, 'other', 2, 0, TICK)).toBe(tick(2));
  });

  it('a loop\'s next pass on the same tick starts over; while the transport stands, every strike moves on', async () => {
    const { nextKeyTick } = await import('../../../src/audio/notes/noteVoices');
    const looped = new Map();
    expect([0, 96000, 192000].map((at) => nextKeyTick(looped, 'k', 4, at, TICK))).toEqual([tick(4), tick(4), tick(4)]);
    const stopped = new Map();
    expect([0, 96000, 192000].map((at) => nextKeyTick(stopped, 'k', 4, at, Infinity))).toEqual([tick(4), tick(4) + 1, tick(4) + 2]);
  });
});
