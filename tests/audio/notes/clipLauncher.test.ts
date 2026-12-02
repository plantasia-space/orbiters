// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';

import { createClipLauncher, pickClip, type ClipPlayerPort } from '../../../src/audio/notes/clipLauncher';
import { clipLabel, emptyClip, firstFreePlace, launchStateOf, madeLaunch, restingClipSet, restoredLaunch, withClipAt, type NoteClipSet } from '../../../src/rack/clipSet';
import type { NoteClip } from '../../../src/rack/types';

const note = (pitch: number): NoteClip => ({ notes: [{ id: `n${pitch}`, pitch, start: 0, length: 1, velocity: 100 }], loopStart: 0, loopLength: 4 });
const set = (patch: Partial<NoteClipSet> = {}): NoteClipSet => ({ v: 1, clips: [note(60), { ...note(62), start: 2 }, null, emptyClip()], playing: 0, ...patch });
const running = (beats: number, launchGridBars = 1) => ({ running: true, beats, bar: { n: 4, d: 1 }, launchGridBars });

/** A launcher over one dimension's set, its player recorded, its writes kept. */
function harness(start: NoteClipSet, plays = true) {
  let current = start;
  const swaps: Array<{ clip: NoteClip | null; at: number; done: (inForce?: boolean, fromBeat?: number) => void }> = [];
  const player: ClipPlayerPort<NoteClip> = {
    swap: (_owner, clip, at, done) => {
      if (!plays) return false;
      swaps.push({ clip, at, done });
      return true;
    },
    cancel: vi.fn(),
  };
  const writes: NoteClipSet[] = [];
  const launcher = createClipLauncher<NoteClip>({
    sets: () => ({ I: current }),
    player,
    write: (_owner, next) => {
      writes.push(next);
      current = next;
      launcher.sync();
    },
  });
  return {
    launcher, swaps, writes, player,
    set: (next: NoteClipSet) => { current = next; launcher.sync(); },
    get current() { return current; },
  };
}

describe('a tap on a clip', () => {
  it('waits for the launch grid, Shift flips it, and stopped it is now', () => {
    expect(pickClip(set(), 1, running(5))).toMatchObject({ next: 1, at: 8 });
    expect(pickClip(set(), 1, running(5), true)).toMatchObject({ next: 1, at: 5 });
    expect(pickClip(set(), 1, running(5, 0), true)).toMatchObject({ next: 1, at: 8 });
    expect(pickClip(set(), 1, { running: false, beats: 3 })).toMatchObject({ next: 1, at: 3 });
  });

  it('on the clip waiting takes it back; on an empty place or a stop with nothing playing, nothing', () => {
    const waiting = pickClip(set(), 1, running(5));
    expect('next' in pickClip(waiting, 1, running(6))).toBe(false);
    expect(pickClip(set(), 2, running(5))).toEqual(set());
    expect(pickClip(set({ playing: null }), null, running(5))).toEqual(set({ playing: null }));
    expect(pickClip(set(), null, running(5))).toMatchObject({ next: null, at: 8 });
  });
});

describe('the clip set', () => {
  it('reads unnamed places as "Clip 3", finds the first free one, and empties a place that played', () => {
    expect(clipLabel(set(), 2)).toBe('Clip 3');
    expect(clipLabel(withClipAt(set(), 0, { ...note(60), name: 'Verse' }), 0)).toBe('Verse');
    expect(firstFreePlace(set())).toBe(2);
    const emptied = withClipAt(set({ launched: { at: 4, start: 0 } }), 0, null);
    expect([emptied.playing, emptied.launched]).toEqual([null, undefined]);
  });

  it('a made launch plays from the clip\'s marker; a made stop plays nothing; saving drops the beat', () => {
    expect(madeLaunch(set({ next: 1, at: 8 }))).toEqual({ ...set(), playing: 1, launched: { at: 8, start: 2 } });
    // A stop keeps its beat: a room tells it from an older launch.
    expect(madeLaunch(set({ next: null, at: 8, launched: { at: 0, start: 0 } }))).toEqual({ ...set(), playing: null, launched: { at: 8, start: 0 } });
    expect(restingClipSet(set({ next: 1, at: 8, launched: { at: 0, start: 0 } }))).toEqual(set());
  });
});

describe('a room snapshot of a launch', () => {
  it('a stop made after a peer\'s launch reaches the peer that missed it; an older stop does not', () => {
    const peer = set({ playing: 1, launched: { at: 16, start: 2 } });
    const stopped = launchStateOf(madeLaunch(set({ next: null, at: 32, launched: { at: 16, start: 2 } })));
    expect(restoredLaunch(peer, stopped, false)).toEqual(stopped);
    const older = launchStateOf(madeLaunch(set({ next: null, at: 8 })));
    expect(restoredLaunch(peer, older, false)).toEqual(launchStateOf(peer));
  });
});

describe('the clip launcher', () => {
  it('asks the player for the swap on its beat, and writes the set once it is in force', () => {
    const h = harness(set());
    h.set(pickClip(h.current, 1, running(5)));
    expect(h.swaps.map((s) => [s.clip, s.at])).toEqual([[set().clips[1], 8]]);
    expect(h.writes).toEqual([]);
    h.swaps[0].done(true);
    expect(h.writes).toEqual([{ ...set(), playing: 1, launched: { at: 8, start: 2 } }]);
    // Its own write is heard as nothing waiting: no new swap.
    expect(h.swaps).toHaveLength(1);
  });

  it('a launch the player made on another beat (a transport loop\'s wrap) is written launched from there', () => {
    const h = harness(set());
    h.set(pickClip(h.current, 1, running(5)));
    h.swaps[0].done(true, 0);
    expect(h.current.launched).toEqual({ at: 0, start: 2 });
  });

  it('a launch made while a newer one was named (its answer on its way) plays, and the newer one still waits', () => {
    const h = harness(set());
    h.set(pickClip(h.current, 1, running(5)));
    h.set(pickClip(h.current, 3, running(7)));
    expect(h.swaps).toHaveLength(2);
    h.swaps[0].done(true);
    expect(h.current).toMatchObject({ playing: 1, launched: { at: 8, start: 2 }, next: 3, at: 8 });
    expect(h.swaps).toHaveLength(2);
    h.swaps[1].done(true);
    expect(h.current).toMatchObject({ playing: 3, launched: { at: 8 } });
    expect('next' in h.current).toBe(false);
  });

  it('a stop swaps in nothing', () => {
    const h = harness(set());
    h.set(pickClip(h.current, null, running(1)));
    expect(h.swaps.map((s) => [s.clip, s.at])).toEqual([[null, 4]]);
    h.swaps[0].done();
    expect(h.current.playing).toBeNull();
  });

  it('a launch taken back cancels the swap; another one named replaces it', () => {
    const h = harness(set());
    const waiting = pickClip(h.current, 1, running(5));
    h.set(waiting);
    h.set(pickClip(waiting, 3, running(6)));
    expect(h.swaps.map((s) => s.at)).toEqual([8, 8]);
    expect(h.swaps[1].clip).toEqual(emptyClip());
    // The first one was made before the second was named (its answer on its way): it plays, the second waits.
    h.swaps[0].done(true);
    expect(h.current).toMatchObject({ playing: 1, next: 3, at: 8 });
    h.set(pickClip(h.current, 3, running(7)));
    expect(h.player.cancel).toHaveBeenCalledWith('I');
  });

  it('an edit of the waiting clip is launched again on the same beat', () => {
    const h = harness(set());
    const waiting = pickClip(h.current, 1, running(5));
    h.set(waiting);
    h.set(withClipAt(waiting, 1, note(64)));
    expect(h.swaps.map((s) => [s.clip?.notes[0].pitch, s.at])).toEqual([[62, 8], [64, 8]]);
  });

  it('a swap let go unmade (the head rebuilt) is asked for again', async () => {
    const h = harness(set());
    h.set(pickClip(h.current, 1, running(5)));
    h.swaps[0].done(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.swaps.map((s) => s.at)).toEqual([8, 8]);
  });

  it('with nothing playing the dimension, the launch is made at once', () => {
    const h = harness(set(), false);
    h.set(pickClip(h.current, 1, running(5)));
    expect(h.current).toMatchObject({ playing: 1, launched: { at: 8, start: 2 } });
  });

  it('waits for a player to get a clip ready before asking for the swap', async () => {
    let ready: () => void = () => {};
    const swap = vi.fn(() => true);
    const launcher = createClipLauncher<NoteClip>({
      sets: () => ({ I: pickClip(set(), 1, running(5)) }),
      player: { prepare: () => new Promise<void>((resolve) => { ready = resolve; }), swap, cancel: () => {} },
      write: () => {},
    });
    launcher.sync();
    expect(swap).not.toHaveBeenCalled();
    ready();
    await Promise.resolve();
    expect(swap).toHaveBeenCalledTimes(1);
  });

  it('takes a launch back when its clip cannot be readied, and never asks again', async () => {
    let current = pickClip(set(), 1, running(5));
    const prepare = vi.fn(() => Promise.reject(new Error('no file')));
    const swap = vi.fn(() => true);
    const launcher = createClipLauncher<NoteClip>({
      sets: () => ({ I: current }),
      player: { prepare, swap, cancel: () => {} },
      write: (_owner, next) => { current = next; launcher.sync(); },
    });
    launcher.sync();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(swap).not.toHaveBeenCalled();
    expect('next' in current).toBe(false);
    expect(current.playing).toBe(0);
  });
});
