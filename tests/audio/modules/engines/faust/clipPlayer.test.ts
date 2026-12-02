// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  ClipPlayer, clipDraw, clipEventsBetween, clipProgram, type ClipOp, type ClipProgram,
} from '../../../../../src/audio/modules/engines/faust/clipPlayer';
import { barLength, type TransportMessage } from '../../../../../src/audio/modules/engines/faust/musicalTime';

const SR = 48000;
const BLOCK = 128;

const clip = (notes: Array<[string, number, number, number, number?]>, patch: Partial<ClipProgram> = {}): ClipProgram => ({
  ...clipProgram(
    { notes: notes.map(([id, pitch, start, length, chance]) => ({ id, pitch, start, length, velocity: 100, chance })), loopStart: 0, loopLength: 4 },
    { dimension: 'I' },
  ),
  ...patch,
});

const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 0, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: barLength(4, 4), ...patch,
});

/** Run the player block by block for `frames`, collecting its ops. */
function run(player: ClipPlayer, frames: number, from = 0): ClipOp[] {
  const ops: ClipOp[] = [];
  for (let f = from; f < from + frames; f += BLOCK) ops.push(...player.block(f, BLOCK, SR));
  return ops;
}

describe('clipEventsBetween', () => {
  const c = clip([['a', 60, 0, 1], ['b', 62, 1.5, 4], ['c', 64, 3.5, 0.25], ['d', 65, 6, 1]]);

  it('plays the first pass as the transport beat, cutting notes at the loop end', () => {
    const events = clipEventsBetween(c, 0, 4);
    expect(events.map((e) => [e.note.id, e.offset, e.pass, e.length])).toEqual([['a', 0, 0, 1], ['b', 1.5, 0, 2.5], ['c', 3.5, 0, 0.25]]);
  });

  it('repeats the loop after its end, counting passes, never playing past the loop', () => {
    const events = clipEventsBetween(c, 3, 9);
    expect(events.map((e) => [e.note.id, e.offset, e.pass])).toEqual([['c', 0.5, 0], ['a', 1, 1], ['b', 2.5, 1], ['c', 4.5, 1], ['a', 5, 2]]);
  });

  it('plays notes before a later loop start once, then only the loop', () => {
    const late = { ...c, loopStart: 1, loopLength: 2 }; // loop 1 … 3
    expect(clipEventsBetween(late, 0, 7).map((e) => [e.note.id, e.offset, e.pass])).toEqual([['a', 0, 0], ['b', 1.5, 0], ['b', 3.5, 1], ['b', 5.5, 2]]);
  });

  it('plays once from beat 0 with the loop off', () => {
    const once = { ...c, looping: false };
    expect(clipEventsBetween(once, 0, 20).map((e) => [e.note.id, e.offset, e.length])).toEqual([['a', 0, 1], ['b', 1.5, 4], ['c', 3.5, 0.25], ['d', 6, 1]]);
  });

  it('draws chances from the seed, the note and the pass: the same on every peer, new each pass', () => {
    expect(clipDraw(7, 'a', 1)).toBe(clipDraw(7, 'a', 1));
    expect(clipDraw(7, 'a', 1)).not.toBe(clipDraw(7, 'a', 2));
    expect(clipDraw(7, 'a', 1)).not.toBe(clipDraw(8, 'a', 1));
    const half = clip([['h', 60, 0, 0.5, 50]]);
    let played = 0;
    for (let pass = 0; pass < 10000; pass++) played += clipEventsBetween(half, pass * 4, pass * 4 + 4).length;
    expect(played / 10000).toBeGreaterThan(0.48);
    expect(played / 10000).toBeLessThan(0.52);
  });
});

describe('ClipPlayer', () => {
  it('strikes each note on its own frame and ends it on its own frame', () => {
    const player = new ClipPlayer();
    player.receive(transport());
    player.setClip(clip([['a', 60, 1.25, 0.5]]), 0);
    const ops = run(player, SR); // one second = two beats at 120 BPM
    const on = ops.find((o) => o.op === 'on')!;
    const off = ops.find((o) => o.op === 'off')!;
    expect(on.frame).toBe(30000); // beat 1.25 at 2 beats a second
    expect(off.frame).toBe(42000);
  });

  it('follows the transport\'s own loop wrap', () => {
    const player = new ClipPlayer();
    player.receive(transport({ loop: { start: 0, end: 2 } }));
    player.setClip(clip([['a', 60, 0.5, 0.25]]), 0);
    const ons = run(player, 2 * SR).filter((o) => o.op === 'on').map((o) => o.frame);
    expect(ons).toEqual([12000, 60000]); // beat 0.5, then again after the wrap at 1 s
  });

  /** The beats (from the start) each note is struck on, over `beats` beats of a transport loop. */
  const struck = (c: ClipProgram, loop: { start: number; end: number }, positionBeats: number, beats: number) => {
    const player = new ClipPlayer();
    player.receive(transport({ loop, positionBeats }));
    player.setClip(c, 0);
    return run(player, beats * 24000).flatMap((op) => (op.op === 'on' ? [`${(op.frame / 24000).toFixed(3)} ${op.id.split(':')[1]}`] : [])).sort();
  };

  it('never strikes a note that lands exactly on the transport loop\'s end', () => {
    // A half-beat clip under a [1.237, 4.987) loop: its note at 0.487 falls on the loop's end (beat 4.987).
    const c = clip([['a', 60, 0.487, 0.05]], { loopLength: 0.5 });
    const ons = struck(c, { start: 1.237, end: 4.987 }, 0, 6);
    expect(ons).toEqual(['0.487 a', '0.987 a', '1.487 a', '1.987 a', '2.487 a', '2.987 a', '3.487 a', '3.987 a', '4.487 a', '5.237 a', '5.737 a']);
  });

  it('plays each pass of a transport loop once, also when its wrap lands on a block\'s first frame', () => {
    // A three-beat loop from 2.951: its second wrap rounds onto a block's first frame.
    const c = clip([['a', 60, 0, 0.05]], { loopLength: 1 });
    const ons = struck(c, { start: 2.951, end: 2.951 + 3 }, 2.951, 8);
    expect(ons).toEqual(['0.049 a', '1.049 a', '2.049 a', '3.049 a', '4.049 a', '5.049 a', '6.049 a', '7.049 a']);
  });

  it('wraps once on a frame exactly on the loop\'s end, with loop edges on thirds of a beat', () => {
    // Loop [2/3, 5/3) from beat 0: frame 40000 is exactly the loop's end.
    const c = clip([['a', 60, 0, 0.05], ['b', 62, 1, 0.05]], { loopLength: 2 });
    const ons = struck(c, { start: 2 / 3, end: 5 / 3 }, 0, 4);
    expect(ons).toEqual(['0.000 a', '1.000 b', '2.000 b', '3.000 b']);
  });

  it('releases every clip note on a stop or a seek, and plays nothing while stopped', () => {
    const player = new ClipPlayer();
    player.receive(transport());
    player.setClip(clip([['a', 60, 0, 1]]), 0);
    run(player, BLOCK * 4);
    player.receive(transport({ running: false, atFrame: BLOCK * 4 }));
    const ops = run(player, SR, BLOCK * 4);
    expect(ops).toEqual([{ op: 'release', frame: BLOCK * 4 }]);
    player.receive(transport({ epoch: 1, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, atFrame: SR + BLOCK * 4 }));
    expect(run(player, BLOCK, SR + BLOCK * 4).some((o) => o.op === 'on')).toBe(true);
  });

  it('a removed clip ends what it played; muted notes never play', () => {
    const player = new ClipPlayer();
    expect(player.setClip(null, 99)).toEqual([{ op: 'release', frame: 99 }]);
    const program = clipProgram({ notes: [{ id: 'm', pitch: 60, start: 0, length: 1, velocity: 100, muted: true }], loopStart: 0, loopLength: 4 });
    expect(program.notes).toHaveLength(0);
  });
});
