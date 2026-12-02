// @vitest-environment node
import { describe, it, expect } from 'vitest';

import { NoteVoices, type LaneWrite, type NoteOnEvent } from '../../../src/audio/notes/noteVoices';

const SR = 48000;
const FADE = 240; // 5 ms at 48 kHz

const on = (pitch: number, frame: number, velocity = 1): NoteOnEvent => ({
  id: `n${pitch}@${frame}`, pitch, frame, velocity, source: 'drums', dimension: 'I',
});
const strikes = (writes: LaneWrite[]) => writes.filter((w) => w.control === 'gate' && w.value === 1);
const laneOf = (writes: LaneWrite[]) => strikes(writes)[0].lane;

/** Kick 36 (0.5 s), snare 38 (0.2 s), closed hat 42 and open hat 46 in choke group 1. */
function kit(polyphony = 4) {
  const voices = new NoteVoices({ polyphony, sampleRate: SR, releaseSeconds: 0.2, kit: true });
  voices.setKit([
    { key: 36, busySeconds: 0.5, choke: 0 },
    { key: 38, busySeconds: 0.2, choke: 0 },
    { key: 42, busySeconds: 0.06, choke: 1 },
    { key: 46, busySeconds: 0.4, choke: 1 },
  ]);
  return voices;
}

describe('note voices: a kit', () => {
  it('strikes a pad as a one-shot: its pad, key and velocity, then a one-frame gate', () => {
    const writes = kit().noteOn(on(38, 100, 0.5));
    expect(writes).toEqual([
      { frame: 100, lane: 0, control: 'pad', value: 1, fresh: true },
      { frame: 100, lane: 0, control: 'key', value: 38 },
      { frame: 100, lane: 0, control: 'vel', value: 63.5 },
      { frame: 100, lane: 0, control: 'gate', value: 1 },
      { frame: 101, lane: 0, control: 'gate', value: 0 },
    ]);
  });

  it('drops a key that is no pad: it never reaches a lane', () => {
    expect(kit().noteOn(on(60, 0))).toEqual([]);
  });

  it('ignores note-offs, and keeps the lane busy for the pad\'s whole ring', () => {
    const voices = kit(2);
    const kick = on(36, 0);
    const lane = laneOf(voices.noteOn(kick));
    expect(voices.noteOff({ id: kick.id, frame: 10 })).toEqual([]);
    // 0.5 s later minus a frame the kick still rings: the snare takes the other lane.
    expect(laneOf(voices.noteOn(on(38, 0.5 * SR - 1)))).not.toBe(lane);
    expect(voices.soundingPads(0.5 * SR - 1).map((s) => s.key).sort()).toEqual([36, 38]);
    // Once its ring is over the kick's lane is free again, for a strike on its own frame.
    const writes = voices.noteOn(on(42, 0.5 * SR + 10));
    expect(laneOf(writes)).toBe(lane);
    expect(strikes(writes)[0].frame).toBe(0.5 * SR + 10);
    expect(writes.some((w) => w.control === 'vel' && w.value === 0)).toBe(false);
  });

  it('keeps a pad mono: struck again it retriggers its own lane, over its ring, with no fade', () => {
    const voices = kit();
    const lane = laneOf(voices.noteOn(on(36, 0)));
    const writes = voices.noteOn(on(36, 1000));
    expect(laneOf(writes)).toBe(lane);
    expect(strikes(writes)[0].frame).toBe(1000);
    expect(writes.some((w) => w.control === 'vel' && w.value === 0)).toBe(false);
    // A ratchet one frame after its own gate pulse still gets an edge.
    expect(strikes(voices.noteOn(on(36, 1001)))[0].frame).toBe(1002);
  });

  it('chokes: a closed hat fades the open hat ringing on another lane, as a steal fades', () => {
    const voices = kit();
    const open = laneOf(voices.noteOn(on(46, 0)));
    const writes = voices.noteOn(on(42, 2000));
    expect(writes).toContainEqual({ frame: 2000, lane: open, control: 'vel', value: 0 });
    expect(laneOf(writes)).not.toBe(open);
    // The faded lane is free once its fade has run.
    expect(voices.soundingPads(2000 + FADE).map((s) => s.key)).toEqual([42]);
  });

  it('never chokes a pad outside the group, or the pad itself', () => {
    const voices = kit();
    voices.noteOn(on(36, 0));
    voices.noteOn(on(46, 10));
    const writes = voices.noteOn(on(46, 2000));
    expect(writes.filter((w) => w.control === 'vel' && w.value === 0)).toEqual([]);
  });

  it('steals the oldest ring when every lane is busy, fading it before the strike', () => {
    const voices = kit(2);
    const kickLane = laneOf(voices.noteOn(on(36, 0)));
    voices.noteOn(on(38, 100));
    const writes = voices.noteOn(on(46, 200));
    expect(laneOf(writes)).toBe(kickLane);
    expect(writes[0]).toEqual({ frame: 200, lane: kickLane, control: 'vel', value: 0 });
    expect(strikes(writes)[0].frame).toBe(200 + FADE);
  });

  it('marks a strike fresh when its pad is new to the lane: a steal clears the ring, a pad struck again does not', () => {
    const voices = kit(2);
    const pads = (writes: LaneWrite[]) => writes.filter((w) => w.control === 'pad').map((w) => w.fresh);
    expect(pads(voices.noteOn(on(36, 0)))).toEqual([true]);
    expect(pads(voices.noteOn(on(36, 50)))).toEqual([false]);
    voices.noteOn(on(38, 100));
    // Every lane busy: the hat steals the kick's lane.
    expect(pads(voices.noteOn(on(46, 200)))).toEqual([true]);
  });

  it('fades every ringing lane on a panic, and holds nothing for a rebuild', () => {
    const voices = kit();
    voices.noteOn(on(36, 0));
    voices.noteOn(on(38, 10));
    const writes = voices.allNotesOff(500);
    expect(writes.map((w) => [w.control, w.value])).toEqual([['vel', 0], ['vel', 0]]);
    expect(voices.held()).toEqual([]);
    expect(voices.soundingPads(500 + FADE)).toEqual([]);
  });

  it('takes a changed pad set from the next strike; a ring keeps the time it was given', () => {
    const voices = kit(1);
    voices.noteOn(on(36, 0));
    voices.setKit([{ key: 36, busySeconds: 0.01, choke: 0 }]);
    expect(voices.soundingPads(0.4 * SR).map((s) => s.key)).toEqual([36]);
    expect(voices.noteOn(on(38, 0.4 * SR))).toEqual([]);
  });

  it('fades a ringing pad that leaves the kit (made Empty), and only that one', () => {
    const voices = kit();
    voices.noteOn(on(36, 0));
    const snare = laneOf(voices.noteOn(on(38, 10)));
    const writes = voices.setKit([{ key: 36, busySeconds: 0.5, choke: 0 }], 1000);
    expect(writes).toEqual([{ frame: 1000, lane: snare, control: 'vel', value: 0 }]);
    expect(voices.soundingPads(1000 + FADE).map((s) => s.key)).toEqual([36]);
  });
});

describe('a note\'s tune', () => {
  const tuned = (pitch: number, frame: number, tune: number): NoteOnEvent => ({ ...on(pitch, frame), tune });

  it('a kit strikes the pad of the key, and the pad write carries the tune', () => {
    const writes = kit().noteOn(tuned(38, 100, 7));
    expect(writes[0]).toEqual({ frame: 100, lane: 0, control: 'pad', value: 1, fresh: true, tune: 7 });
    expect(writes.find((w) => w.control === 'key')?.value).toBe(38);
  });

  it('a kit keeps one lane for a pad whatever its tunes: the snare rings over itself', () => {
    const voices = kit();
    const lanes = [0, 7, -5, 12].map((tune, i) => laneOf(voices.noteOn(tuned(38, 100 + i * 1000, tune))));
    expect(new Set(lanes).size).toBe(1);
  });

  it('a kit plays nothing for a key that is no pad, tuned or not', () => {
    expect(kit().noteOn(tuned(40, 100, -2))).toEqual([]);
  });

  it('any other instrument plays the key moved by the tune', () => {
    const voices = new NoteVoices({ polyphony: 4, sampleRate: SR, releaseSeconds: 0.2 });
    const writes = voices.noteOn(tuned(60, 100, 7));
    expect(writes.find((w) => w.control === 'key')?.value).toBe(67);
    expect(writes.some((w) => w.control === 'tune' || w.control === 'pad')).toBe(false);
    expect(voices.held()[0].pitch).toBe(67);
  });

  it('an instrument that takes tunes apart keeps the key and writes the tune with the strike, two octaves at most', () => {
    const voices = new NoteVoices({ polyphony: 4, sampleRate: SR, releaseSeconds: 0.2 });
    voices.setTuned(true);
    const writes = voices.noteOn(tuned(38, 100, 7));
    const strike = writes.find((w) => w.control === 'gate' && w.value === 1)!;
    expect(writes.find((w) => w.control === 'key')).toMatchObject({ value: 38, frame: strike.frame, lane: strike.lane });
    expect(writes.find((w) => w.control === 'tune')).toEqual({ frame: strike.frame, lane: strike.lane, control: 'tune', value: 7 });
    expect(voices.noteOn(tuned(40, 5000, 40)).find((w) => w.control === 'tune')?.value).toBe(24);
    expect(voices.noteOn(tuned(41, 9000, -40)).find((w) => w.control === 'tune')?.value).toBe(-24);
    // An untuned note clears a lane's last tune.
    expect(voices.noteOn(on(43, 13000)).find((w) => w.control === 'tune')?.value).toBe(0);
  });
});
