import { describe, expect, it } from 'vitest';

import { clipSweep, type ClipClock } from '../../../src/ui/react/regions/useClipGrid';
import { clipPositionAt, withClips, withoutPlace, type NoteClipSet } from '../../../src/rack/clipSet';
import { clipEventsBetween, clipProgram } from '../../../src/audio/modules/engines/faust/clipPlayer';

const clip = (loopStart: number, loopLength: number, start?: number) => ({ notes: [], loopStart, loopLength, ...(start === undefined ? {} : { start }) });
const time = (beats: number, running = true) => ({ running, beats, beatsPerSec: 2, tempoBpm: 120, loop: null, bar: { n: 4, d: 4 } }) as never;
const clock: ClipClock = { running: true, beatsPerSec: 2, jumps: 0 };

describe('a playing clip\'s sweep', () => {
  it('goes round once a loop, from the launch\'s start marker, as the player folds it', () => {
    // Launched on beat 8 from its loop start, an 8-beat loop: four beats in, half way round.
    const set: NoteClipSet = { v: 1, clips: [clip(0, 8)], playing: 0, launched: { at: 8, start: 0 } };
    expect(clipSweep(set, 0, time(12), clock)).toEqual({ key: '8|0|0|8|2|0', seconds: 4, phase: 0.5 });
    // Past the loop's end: round again.
    expect(clipSweep(set, 0, time(18), clock)?.phase).toBe(0.25);
  });

  it('from a start marker inside the loop, and from beat 0 with no launch', () => {
    const marked: NoteClipSet = { v: 1, clips: [clip(0, 4, 2)], playing: 0, launched: { at: 0, start: 2 } };
    expect(clipSweep(marked, 0, time(1), clock)?.phase).toBe(0.75);
    const unlaunched: NoteClipSet = { v: 1, clips: [clip(0, 4)], playing: 0 };
    expect(clipSweep(unlaunched, 0, time(5), clock)?.phase).toBe(0.25);
  });

  it('none for a place that does not play, or with the transport stopped', () => {
    const set: NoteClipSet = { v: 1, clips: [clip(0, 4), clip(0, 4)], playing: 0 };
    expect(clipSweep(set, 1, time(1), clock)).toBeNull();
    expect(clipSweep(set, 0, time(1), { ...clock, running: false })).toBeNull();
  });
});

describe('where a clip plays (the roll\'s playhead, the pad\'s sweep)', () => {
  // A note on every half beat over 0 … 6: the note the player strikes on a beat names the clip beat it is on.
  const notes = Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, pitch: 60, start: i / 2, length: 0.5, velocity: 100 }));
  const struck = (c: { loopStart: number; loopLength: number }, launched: { at: number; start: number } | undefined, beat: number) =>
    clipEventsBetween(clipProgram({ notes, ...c }, { origin: launched && { beat: launched.at, start: launched.start } }), beat, beat + 0.01)[0]?.note.start;

  it('agrees with the player, launched mid song, from a marker, and from a marker past the loop\'s end', () => {
    const cases: [{ loopStart: number; loopLength: number }, { at: number; start: number } | undefined][] = [
      [{ loopStart: 0, loopLength: 4 }, { at: 10, start: 0 }],
      [{ loopStart: 1, loopLength: 2 }, { at: 9, start: 0 }],
      [{ loopStart: 0, loopLength: 4 }, { at: 3, start: 2.5 }],
      [{ loopStart: 0, loopLength: 2 }, { at: 4, start: 3 }],
      [{ loopStart: 0, loopLength: 4 }, undefined],
    ];
    for (const [c, launched] of cases) {
      for (let beat = 0; beat < 24; beat += 0.5) {
        expect(clipPositionAt({ notes, ...c }, launched, beat).beat, `${JSON.stringify([c, launched])} @ ${beat}`).toBe(struck(c, launched, beat));
      }
    }
  });

  it('launched on beat 10, a 4-beat loop is on clip beat 1 at beat 11 (not the transport\'s 3)', () => {
    expect(clipPositionAt({ notes: [], loopStart: 0, loopLength: 4 }, { at: 10, start: 0 }, 11)).toEqual({ beat: 1, phase: 0.25 });
  });
});

describe('a grid edit keeps what plays', () => {
  const a = { notes: [{ id: 'a', pitch: 60, start: 0, length: 1, velocity: 100 }], loopStart: 0, loopLength: 4, name: 'A' };
  const b = { notes: [{ id: 'b', pitch: 62, start: 0, length: 1, velocity: 100 }], loopStart: 0, loopLength: 4, name: 'B' };

  it('a moved clip plays on from its new place; a removed one stops', () => {
    const set: NoteClipSet = { v: 1, clips: [a, b], playing: 1, launched: { at: 8, start: 0 } };
    expect(withClips(set, [b, a])).toMatchObject({ playing: 0, launched: { at: 8, start: 0 } });
    expect(withClips(set, [a, null])).toMatchObject({ playing: null });
    expect(withClips(set, [a, null]).launched).toBeUndefined();
  });

  it('a scene row removed above it moves it up with its clip; an undo says outright what plays', () => {
    const set: NoteClipSet = { v: 1, clips: [a, null, b], playing: 2 };
    expect(withClips(set, withoutPlace(set, 1).clips).playing).toBe(1);
    const stopped: NoteClipSet = { v: 1, clips: [], playing: null };
    expect(withClips(stopped, structuredClone([b, a]), 1).playing).toBe(1);
    expect(withClips(stopped, structuredClone([b, a]), 3).playing).toBeNull();
  });

  it('a copy never takes the play from its original, renamed or not', () => {
    const set: NoteClipSet = { v: 1, clips: [a], playing: 0 };
    const copied = withClips(set, [a, structuredClone(a)]);
    expect(copied.playing).toBe(0);
    expect(withClips(copied, [{ ...a, name: 'A2' }, copied.clips[1]]).playing).toBe(0);
  });

  it('renamed or pasted over in its place, it goes on playing there; a waiting launch follows its clip', () => {
    const set: NoteClipSet = { v: 1, clips: [a, b], playing: 0, next: 1, at: 16 };
    const renamed = withClips(set, [{ ...a, name: 'A2' }, b]);
    expect(renamed.playing).toBe(0);
    expect(withClips(set, [b, a])).toMatchObject({ playing: 1, next: 0, at: 16 });
    expect('next' in withClips(set, [a, null])).toBe(false);
  });
});
