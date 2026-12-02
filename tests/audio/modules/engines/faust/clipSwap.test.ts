// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  ClipPlayer, clipEventsBetween, clipProgram, type ClipOp, type ClipProgram,
} from '../../../../../src/audio/modules/engines/faust/clipPlayer';
import { barLength, type TransportMessage } from '../../../../../src/audio/modules/engines/faust/musicalTime';

const SR = 48000;
const BLOCK = 128;
/** 120 BPM: two beats a second. */
const FPB = 24000;

const clip = (notes: Array<[string, number, number, number]>, patch: Partial<ClipProgram> = {}, loop = { loopStart: 0, loopLength: 4 }): ClipProgram => ({
  ...clipProgram({ notes: notes.map(([id, pitch, start, length]) => ({ id, pitch, start, length, velocity: 100 })), ...loop }, { dimension: 'I' }),
  ...patch,
});

const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 0, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: barLength(4, 4), ...patch,
});

function run(player: ClipPlayer, frames: number, from = 0): ClipOp[] {
  const ops: ClipOp[] = [];
  for (let f = from; f < from + frames; f += BLOCK) ops.push(...player.block(f, BLOCK, SR));
  return ops;
}

/** The notes struck, as `beat id` (the beat their frame stands on). */
const struck = (ops: ClipOp[]) => ops.flatMap((op) => (op.op === 'on' ? [`${(op.frame / FPB).toFixed(3)} ${op.id.split(':')[1]}`] : []));

describe('a clip on its launch origin', () => {
  const c = clip([['a', 60, 0, 1], ['b', 62, 1, 1], ['c', 64, 2, 1], ['d', 65, 3, 1]]);

  it('plays from its start on the launch beat, then loops on that phase', () => {
    const launched = { ...c, origin: { beat: 10, start: 2 } };
    expect(clipEventsBetween(launched, 10, 16).map((e) => [e.note.id, 10 + e.offset, e.pass])).toEqual([
      ['c', 10, 0], ['d', 11, 0], ['a', 12, 1], ['b', 13, 1], ['c', 14, 1], ['d', 15, 1],
    ]);
  });

  it('plays its loop on the same phase before the launch beat (a seek back), never before beat 0', () => {
    const launched = { ...c, origin: { beat: 10, start: 2 } };
    expect(clipEventsBetween(launched, 0, 4).map((e) => [e.note.id, e.offset])).toEqual([['a', 0], ['b', 1], ['c', 2], ['d', 3]]);
    // Beat 0 stands a beat before the origin (clip beat 3); nothing before beat 0 plays.
    expect(clipEventsBetween({ ...c, origin: { beat: 1, start: 0 } }, -2, 1).map((e) => [e.note.id, e.offset])).toEqual([['d', 2]]);
  });

  it('a start past the loop end plays to its last note, then loops', () => {
    const long = clip([['a', 60, 0, 1], ['x', 70, 5, 1], ['y', 71, 6, 1]], { origin: { beat: 0, start: 5 } });
    expect(clipEventsBetween(long, 0, 6).map((e) => [e.note.id, e.offset, e.pass])).toEqual([['x', 0, 0], ['y', 1, 0], ['a', 2, 1]]);
  });

  it('peers who hear the launch at different times play the same phase', () => {
    const launched = { ...c, origin: { beat: 8, start: 1 } };
    const late = clipEventsBetween(launched, 13, 16).map((e) => [e.note.id, 13 + e.offset]);
    const early = clipEventsBetween(launched, 8, 16).map((e) => [e.note.id, 8 + e.offset]).filter(([, beat]) => (beat as number) >= 13);
    expect(late).toEqual(early);
  });
});

describe('a clip swapped on a beat', () => {
  const old = clip([['o', 60, 0, 0.5], ['p', 61, 0.5, 0.5]], {}, { loopStart: 0, loopLength: 1 });
  const next = (at: number, start = 0) => clip([['n', 72, 0, 0.25], ['m', 73, 0.5, 0.25]], { origin: { beat: at, start } }, { loopStart: 0, loopLength: 1 });

  it('plays the old clip up to the beat and the new one from it, on the sample; answers with its ticket', () => {
    const player = new ClipPlayer();
    player.receive(transport());
    player.setClip(old, 0);
    player.swapClip(next(2), 2, 7);
    const ops = run(player, 3 * FPB - BLOCK);
    expect(struck(ops)).toEqual(['0.000 o', '0.500 p', '1.000 o', '1.500 p', '2.000 n', '2.500 m']);
    expect(player.takeSwapped()).toEqual([[7, 2]]);
    expect(player.takeSwapped()).toEqual([]);
    // A switch lets the old clip's notes finish: no release.
    expect(ops.some((op) => op.op === 'release')).toBe(false);
  });

  it('a swap in mid block splits the run on the beat\'s frame', () => {
    const player = new ClipPlayer();
    player.receive(transport());
    player.setClip(old, 0);
    const at = 1.25 + 30 / FPB; // inside a block
    player.swapClip(clip([['n', 72, 0, 0.25]], { origin: { beat: at, start: 0 } }), at, 1);
    const ops = run(player, 2 * FPB);
    const on = ops.find((op) => op.op === 'on' && op.id.includes(':n:'))!;
    expect(on.frame).toBe(Math.round(at * FPB));
  });

  it('starts from the clip\'s start marker on the beat', () => {
    const player = new ClipPlayer();
    player.receive(transport());
    player.swapClip(next(1, 0.5), 1, 1);
    expect(struck(run(player, 2 * FPB))).toEqual(['1.000 m', '1.500 n']);
  });

  it('a stop releases the clip notes on its beat and plays nothing after', () => {
    const player = new ClipPlayer();
    player.receive(transport());
    player.setClip(old, 0);
    player.swapClip(null, 1, 3);
    const ops = run(player, 2 * FPB);
    expect(struck(ops)).toEqual(['0.000 o', '0.500 p']);
    expect(ops.filter((op) => op.op === 'release').map((op) => op.frame)).toEqual([FPB]);
    expect(player.takeSwapped()).toEqual([[3, 1]]);
  });

  it('heard a little late, it swaps at once and strikes what it missed', () => {
    const player = new ClipPlayer();
    player.receive(transport());
    player.setClip(old, 0);
    run(player, FPB + 4 * BLOCK);
    player.swapClip(next(1), 1, 1);
    const ops = player.block(FPB + 4 * BLOCK, BLOCK, SR);
    expect(struck(ops).map((s) => s.split(' ')[1])).toEqual(['n']);
    expect(player.takeSwapped()).toEqual([[1, 1]]);
  });

  it('waits for the wrap when its beat is at or past the transport loop\'s end', () => {
    const player = new ClipPlayer();
    player.receive(transport({ loop: { start: 0, end: 2 } }));
    player.setClip(old, 0);
    player.swapClip(clip([['n', 72, 0, 0.25]], { origin: { beat: 2, start: 0 } }, { loopStart: 0, loopLength: 1 }), 2, 1);
    const ops = run(player, 3 * FPB - BLOCK);
    expect(struck(ops)).toEqual(['0.000 o', '0.500 p', '1.000 o', '1.500 p', '2.000 n']);
    // It plays from the loop's start, and says so.
    expect(player.takeSwapped()).toEqual([[1, 0]]);
  });

  it('made on the wrap, a clip with a lead-in plays it from its start marker', () => {
    const player = new ClipPlayer();
    player.receive(transport({ loop: { start: 0, end: 4 } }));
    // Its loop is beats 2 … 4; its start marker 0 (a lead-in of two beats).
    const intro = clip([['i', 60, 0, 0.5], ['l', 62, 2, 0.5]], { origin: { beat: 4, start: 0 } }, { loopStart: 2, loopLength: 2 });
    player.swapClip(intro, 4, 1);
    const ops = run(player, 7 * FPB - BLOCK);
    expect(struck(ops).filter((s) => Number(s.split(' ')[0]) >= 4)).toEqual(['4.000 i', '6.000 l']);
  });

  it('is made at once while stopped, and on a seek or a stop while it waits', () => {
    const stopped = new ClipPlayer();
    stopped.receive(transport({ running: false }));
    stopped.swapClip(next(8), 8, 1);
    run(stopped, BLOCK);
    expect(stopped.takeSwapped()).toEqual([[1, 8]]);

    const seeking = new ClipPlayer();
    seeking.receive(transport());
    seeking.setClip(old, 0);
    seeking.swapClip(next(8), 8, 2);
    run(seeking, FPB);
    expect(seeking.takeSwapped()).toEqual([]);
    seeking.receive(transport({ epoch: 1, positionBeats: 3, atFrame: FPB }));
    const ops = run(seeking, BLOCK, FPB);
    expect(seeking.takeSwapped()).toEqual([[2, 8]]);
    expect(ops.some((op) => op.op === 'release')).toBe(true);
  });

  it('an edit meanwhile replaces the clip in force and leaves the swap waiting; a cancel takes it back', () => {
    const player = new ClipPlayer();
    player.receive(transport());
    player.setClip(old, 0);
    player.swapClip(next(2), 2, 1);
    player.setClip(clip([['e', 50, 0, 0.5]], {}, { loopStart: 0, loopLength: 1 }), 0);
    expect(struck(run(player, 3 * FPB - BLOCK))).toEqual(['0.000 e', '1.000 e', '2.000 n', '2.500 m']);

    const cancelled = new ClipPlayer();
    cancelled.receive(transport());
    cancelled.setClip(old, 0);
    cancelled.swapClip(next(1), 1, 1);
    cancelled.cancelSwap();
    expect(struck(run(cancelled, 2 * FPB))).toEqual(['0.000 o', '0.500 p', '1.000 o', '1.500 p']);
    expect(cancelled.takeSwapped()).toEqual([]);
  });
});
