// @vitest-environment node
/**
 * The transport runs every note-layer player plays through: a loop's wraps, its passes, and a message of the
 * same run of the transport (a steer) carrying on where the one before stopped, so no beat plays twice or
 * is skipped.
 */
import { describe, it, expect } from 'vitest';

import { ClipPlayer, clipProgram } from '../../../../../src/audio/modules/engines/faust/clipPlayer';
import { TransportRuns, barLength, beatsAt, isLoopWrap, loopWrapFrames, type TransportMessage } from '../../../../../src/audio/modules/engines/faust/musicalTime';

const SR = 48000;
const BLOCK = 128;
/** 120 BPM. */
const BEAT = 24000;

const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: barLength(4, 4), ...patch,
});

/** A player of one note per beat (`n0` … `n3`) over a four-beat loop. */
function player(): ClipPlayer {
  const p = new ClipPlayer();
  p.setClip(clipProgram({ notes: [0, 1, 2, 3].map((b) => ({ id: `n${b}`, pitch: 60, start: b, length: 0.1, velocity: 100 })), loopStart: 0, loopLength: 4 }), 0);
  return p;
}

/** The notes struck, in order, from frame `from` to `to`. */
function struck(p: ClipPlayer, from: number, to: number): string[] {
  const ons: Array<[number, string]> = [];
  for (let f = from; f < to; f += BLOCK) for (const op of p.block(f, BLOCK, SR)) if (op.op === 'on') ons.push([op.frame, op.id.split(':')[1]]);
  return ons.sort((a, b) => a[0] - b[0]).map(([, id]) => id);
}

describe('a steer carries on where the message before stopped', () => {
  const loop = { start: 0, end: 4 };

  it('standing ahead: the note it stepped over plays once, at once', () => {
    const p = player();
    p.receive(transport({ loop }));
    // A block's edge at beat 0.981: a steer there says 1.05, past the note on beat 1.
    const cut = 184 * BLOCK;
    const before = struck(p, 0, cut);
    p.receive(transport({ loop, positionBeats: 1.05, atFrame: cut, beatsPerSec: 2.01 }));
    const ons = p.block(cut, BLOCK, SR).filter((op) => op.op === 'on');
    expect(ons.map((op) => [op.frame, op.op === 'on' && op.id.split(':')[1]])).toEqual([[cut, 'n1']]);
    expect([...before, 'n1', ...struck(p, cut + BLOCK, 4.5 * BEAT)]).toEqual(['n0', 'n1', 'n2', 'n3', 'n0']);
  });

  it('standing behind: a note already struck does not strike again', () => {
    const p = player();
    p.receive(transport({ loop }));
    // A block's edge at beat 1.104: the note on beat 1 played already; a steer there says 0.97.
    const cut = 207 * BLOCK;
    const before = struck(p, 0, cut);
    p.receive(transport({ loop, positionBeats: 0.97, atFrame: cut, beatsPerSec: 1.99 }));
    expect([...before, ...struck(p, cut, 4.5 * BEAT)]).toEqual(['n0', 'n1', 'n2', 'n3', 'n0']);
  });

  it("taking over on the wrap, still before the loop's end: the wrap plays once, its first note once, one more pass", () => {
    const runs = new TransportRuns();
    const p = player();
    for (const target of [runs, p]) target.receive(transport({ loop }));
    const wrap = 4 * BEAT;
    const steer = transport({ loop, positionBeats: 3.99, atFrame: wrap });
    const passes: number[] = [];
    const beats: Array<[number, number]> = [];
    for (let f = 0; f < 5 * BEAT; f += BLOCK) {
      if (f === wrap) runs.receive(steer);
      runs.block(f, BLOCK, SR, (_m, a, b, beatA, beatB) => {
        if (b > a) beats.push([beatA, beatB]);
        passes.push(runs.passAt(a).pass);
      });
    }
    // Every beat of [0, 4) once in the first pass, then from the loop's start again: never [3.99, 4) twice.
    const after = beats.filter(([a]) => a < 3.999).slice(-1)[0];
    expect(after[1]).toBeLessThanOrEqual(4);
    expect(Math.max(...passes)).toBe(1);
    p.receive(steer);
    expect(struck(p, 0, 5 * BEAT)).toEqual(['n0', 'n1', 'n2', 'n3', 'n0']);
  });

  it('a steer in the middle of a block: the note it stepped over strikes on its frame, once', () => {
    const p = player();
    p.receive(transport({ loop }));
    const before = struck(p, 0, 184 * BLOCK);
    // Made for a frame inside the next block (beat 0.983), it says 1.05 there.
    const at = 184 * BLOCK + 40;
    p.receive(transport({ loop, positionBeats: 1.05, atFrame: at, beatsPerSec: 2.01 }));
    const ons = p.block(184 * BLOCK, BLOCK, SR).filter((op) => op.op === 'on');
    expect(ons.map((op) => [op.frame, op.op === 'on' && op.id.split(':')[1]])).toEqual([[at, 'n1']]);
    expect([...before, 'n1', ...struck(p, 185 * BLOCK, 4.5 * BEAT)]).toEqual(['n0', 'n1', 'n2', 'n3', 'n0']);
  });

  it('a player that slept through beats plays on from where the new message stands: nothing struck at once', () => {
    const p = player();
    p.receive(transport({ loop }));
    const sleep = 150 * BLOCK;
    struck(p, 0, sleep);
    // Asleep from beat 0.8 through two passes; a refresh made at beat 9.0 (no block ran meanwhile), heard at 9.1.
    // Folded, it stands 0.3 past where the player stopped: no steer, the notes of the passes it slept are gone.
    p.receive(transport({ loop, positionBeats: 1.0, atFrame: 9 * BEAT }));
    const wake = Math.ceil((9.1 * BEAT) / BLOCK) * BLOCK;
    expect(p.block(wake, BLOCK, SR).filter((op) => op.op === 'on')).toEqual([]);
    expect(struck(p, wake + BLOCK, 12.5 * BEAT)).toEqual(['n2', 'n3', 'n0']);
  });

  it('a slept player steered twice on waking strikes nothing it slept through', () => {
    const p = player();
    p.receive(transport({ loop }));
    struck(p, 0, 150 * BLOCK);
    // Asleep from beat 0.8; on waking (folded 1.104) a steer 0.3 behind, and one block later another a hair ahead.
    const wake = 1725 * BLOCK;
    p.receive(transport({ loop, positionBeats: 0.804, atFrame: wake }));
    const ons = p.block(wake, BLOCK, SR).filter((op) => op.op === 'on');
    p.receive(transport({ loop, positionBeats: 1.124, atFrame: wake + BLOCK }));
    ons.push(...p.block(wake + BLOCK, BLOCK, SR).filter((op) => op.op === 'on'));
    expect(ons).toEqual([]);
  });

  it("a steer before the loop's start, the runs on its wrap: a jump, played in passes of its own", () => {
    const runs = new TransportRuns();
    // Its first wrap, beat 1.6, on a block's edge.
    const short = { start: 1, end: 1.6 };
    runs.receive(transport({ loop: short }));
    const wrap = 1.6 * BEAT;
    const before = new Set<number>();
    for (let f = 0; f < wrap; f += BLOCK) runs.block(f, BLOCK, SR, (_m, a) => before.add(runs.passAt(a).pass));
    runs.receive(transport({ loop: short, positionBeats: 0.9, atFrame: wrap }));
    const after: Array<[number, number]> = [];
    for (let f = wrap; f < wrap + 1.5 * BEAT; f += BLOCK) runs.block(f, BLOCK, SR, (_m, a, _b, beatA) => after.push([beatA, runs.passAt(a).pass]));
    expect(after[0][0]).toBeCloseTo(0.9, 9);
    for (const [, pass] of after) expect(before.has(pass)).toBe(false);
  });

  it('coming into the loop from past its end is a jump, played as the new message says', () => {
    const runs = new TransportRuns();
    runs.receive(transport({ loop: { start: 0, end: 4 }, positionBeats: 4.6 }));
    for (let f = 0; f < 0.5 * BEAT; f += BLOCK) runs.block(f, BLOCK, SR, () => {});
    const cut = Math.ceil((0.5 * BEAT) / BLOCK) * BLOCK;
    runs.receive(transport({ loop: { start: 0, end: 4 }, positionBeats: 1.2, atFrame: cut }));
    const beats: number[] = [];
    runs.block(cut, BLOCK, SR, (_m, _a, _b, beatA) => beats.push(beatA));
    expect(beats).toEqual([1.2]);
  });

  it('counts one pass a wrap, and starts again from 0 on a jump', () => {
    const runs = new TransportRuns();
    runs.receive(transport({ loop: { start: 0, end: 1 } }));
    const passAtEnd = (to: number) => {
      for (let f = 0; f < to; f += BLOCK) runs.block(f, BLOCK, SR, () => {});
      return runs.passAt(to - 1).pass;
    };
    expect(passAtEnd(3.5 * BEAT)).toBe(3);
    runs.receive(transport({ loop: { start: 0, end: 1 }, epoch: 2, atFrame: 3.5 * BEAT }));
    runs.block(3.5 * BEAT, BLOCK, SR, () => {});
    expect(runs.passAt(3.5 * BEAT)).toEqual({ epoch: 2, pass: 0 });
  });
});

describe('the loop fold', () => {
  it('wraps once on each wrap, also on a frame exactly on a loop end of thirds of a beat', () => {
    const m = transport({ loop: { start: 2 / 3, end: 5 / 3 } });
    const wraps: number[] = [];
    for (let f = 1; f < 5 * BEAT; f += 1) if (isLoopWrap(m, f, SR)) wraps.push(f);
    expect(wraps).toEqual([40000, 64000, 88000, 112000]);
    expect(loopWrapFrames(m, 0, 5 * BEAT, SR)).toEqual(wraps);
    for (const f of wraps) expect(beatsAt(m, f, SR)).toBeCloseTo(2 / 3, 9);
  });

  it('a loop of a frame or less cuts nothing (and ends)', () => {
    expect(loopWrapFrames(transport({ loop: { start: 0, end: 1e-5 } }), 0, BLOCK, SR)).toEqual([]);
  });
});
