/**
 * REC: an arm marks a target, nothing records until REC is on and the transport runs; played notes go
 * into the playing clip at the time heard, held until REC goes off, then committed as one step.
 */
import { describe, expect, it, vi } from 'vitest';
import { createRecorder, type RecorderHost } from '../../src/voice/recorder';
import { emitNoteChange } from '../../src/input/notes/noteChanges';
import type { NoteClipSet } from '../../src/rack/clipSet';

const DIM = 'EW::I';

function setup(over: Partial<RecorderHost> = {}) {
  const calls: { name: string; args: Record<string, unknown>; mode: string }[] = [];
  let set: NoteClipSet = { v: 1, clips: [{ notes: [], loopStart: 0, loopLength: 4 }], playing: 0 };
  const time = { beats: 5, beatsPerSec: 2, running: true, outputLatencySec: 0.25 };
  const host: RecorderHost = {
    voiceId: 'v',
    act: (name, args, mode) => {
      calls.push({ name, args, mode });
      if (name === 'clip.edit') set = { ...set, clips: [args.clip as NoteClipSet['clips'][number]] };
    },
    canEdit: () => true,
    time: () => time,
    audioNow: () => 10,
    clips: () => set,
    pattern: () => ({ v: 3 }) as never,
    drumHit: (_d, _s, pattern, pitch) => (pitch === 36 ? ({ v: ((pattern as { v?: number } | undefined)?.v ?? 0) + 10 }) as never : null),
    stepNote: (_d, _s, pitch, strike, heard) => ({ s: Math.round(heard * 4), values: { [`note${pitch}`]: pitch, vel: strike } }),
    stepLength: (_d, _s, s, beats) => ({ [`len${s}`]: beats }),
    stepRows: () => ({ row: 1 }),
    editValues: (dimensionId, slot, values) => calls.push({ name: 'edit', args: { dimension: dimensionId, slot, edit: { values } }, mode: 'held' }),
    shownPlace: () => 0,
    launch: vi.fn(),
    envelopes: vi.fn(),
    ...over,
  };
  return { recorder: createRecorder(host), calls, time, host };
}

const on = (id: string, beat: number, source = 'keyboard') =>
  emitNoteChange({ type: 'on', id, pitch: 60, velocity: 1, source, destinations: [{ voice: 'v', dimension: DIM }], beats: [beat] });
const off = (id: string, time = 10) => emitNoteChange({ type: 'off', id, source: 'keyboard', destinations: [{ voice: 'v', dimension: DIM }], time });

describe('REC', () => {
  it('records a played note into the playing clip, as heard, and commits it when REC goes off', () => {
    const { recorder, calls, time } = setup();
    recorder.armRec({ kind: 'notes', dimensionId: DIM }, true);
    recorder.setRec(true);
    on('n1', 5);
    time.beats = 6;
    off('n1');
    // Heard half a beat late (0.25 s at 2 beats a second): beat 4.5 is clip beat 0.5 of a 4-beat loop.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'clip.edit', mode: 'preview', args: { dimension: DIM, place: 0 } });
    expect((calls[0].args.clip as { notes: unknown[] }).notes).toEqual([expect.objectContaining({ pitch: 60, start: 0.5, length: 1, velocity: 127 })]);
    recorder.setRec(false);
    expect(calls[1]).toMatchObject({ name: 'clip.edit', mode: 'commit' });
    recorder.dispose();
  });

  it('records nothing unarmed, with REC off, or from another player', () => {
    const { recorder, calls } = setup();
    recorder.setRec(true);
    on('a', 5);
    off('a');
    recorder.setRec(false);
    recorder.armRec({ kind: 'notes', dimensionId: DIM }, true);
    on('b', 5);
    off('b');
    recorder.setRec(true);
    on('c', 5, 'room:peer');
    off('c');
    expect(calls).toEqual([]);
    recorder.dispose();
  });

  it('runs the envelopes take only while REC is on, one dimension at a time', () => {
    const { recorder, host } = setup();
    recorder.armRec({ kind: 'envelopes', dimensionId: DIM }, true);
    expect(host.envelopes).not.toHaveBeenCalled();
    recorder.setRec(true);
    expect(host.envelopes).toHaveBeenLastCalledWith(DIM);
    recorder.armRec({ kind: 'envelopes', dimensionId: 'EW::II' }, true);
    expect(host.envelopes).toHaveBeenLastCalledWith('EW::II');
    expect(recorder.state().arms).toEqual([{ kind: 'notes', dimensionId: 'EW::II' }, { kind: 'envelopes', dimensionId: 'EW::II' }]);
    recorder.setRec(false);
    expect(host.envelopes).toHaveBeenLastCalledWith(null);
    recorder.dispose();
  });

  it("arms a dimension's notes and envelopes together, and disarms them together; a drum arm stands alone", () => {
    const { recorder } = setup();
    recorder.armRec({ kind: 'notes', dimensionId: DIM }, true);
    expect(recorder.state().arms).toEqual([{ kind: 'notes', dimensionId: DIM }, { kind: 'envelopes', dimensionId: DIM }]);
    recorder.armRec({ kind: 'drums', dimensionId: DIM, slotId: 's1' }, true);
    recorder.armRec({ kind: 'envelopes', dimensionId: DIM }, false);
    expect(recorder.state().arms).toEqual([{ kind: 'drums', dimensionId: DIM, slotId: 's1' }]);
    recorder.dispose();
  });

  it('records a note played into an armed Drum Sequencer on its pad, with no surface open, each hit on the last', () => {
    const { recorder, calls } = setup();
    recorder.armRec({ kind: 'drums', dimensionId: DIM, slotId: 's1' }, true);
    recorder.setRec(true);
    emitNoteChange({ type: 'on', id: 'k1', pitch: 36, velocity: 1, source: 'midi', destinations: [{ voice: 'v', dimension: DIM }], beats: [5] });
    emitNoteChange({ type: 'on', id: 'k2', pitch: 36, velocity: 1, source: 'midi', destinations: [{ voice: 'v', dimension: DIM }], beats: [5] });
    // A pad struck on the surface is the surface's; a note no pad plays writes nothing.
    emitNoteChange({ type: 'on', id: 'drum-1', pitch: 36, velocity: 1, source: 'keyboard', destinations: [{ voice: 'v', dimension: DIM }], beats: [5] });
    emitNoteChange({ type: 'on', id: 'k3', pitch: 40, velocity: 1, source: 'midi', destinations: [{ voice: 'v', dimension: DIM }], beats: [5] });
    expect(calls.map((c) => [c.mode, (c.args.edit as { pattern: { v: number } }).pattern.v])).toEqual([['preview', 13], ['preview', 23]]);
    recorder.dispose();
  });

  it('writes a pattern let go after REC went off as an edit of its own', () => {
    const { recorder, calls } = setup();
    recorder.recordPattern(DIM, 's1', { v: 1 } as never);
    expect(calls.map((c) => c.mode)).toEqual(['commit']);
    recorder.dispose();
  });

  it('launches the shown clip where the notes are armed and none plays, when REC goes on', () => {
    const launch = vi.fn();
    const { recorder } = setup({ clips: () => ({ v: 1, clips: [{ notes: [], loopStart: 0, loopLength: 4 }], playing: null }), launch });
    recorder.armRec({ kind: 'notes', dimensionId: DIM }, true);
    recorder.setRec(true);
    expect(launch).toHaveBeenCalledWith(DIM, expect.objectContaining({ next: 0 }));
    recorder.dispose();
  });

  it('records a note into an armed Step Sequencer: its step on the press, its length as long as it was held, one piece', () => {
    let ms = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => ms);
    try {
      const { recorder, calls } = setup();
      recorder.armRec({ kind: 'steps', dimensionId: DIM, slotId: 'seq' }, true);
      recorder.setRec(true);
      on('n', 5);
      ms += 250;
      off('n');
      // Heard half a beat late: beat 4.5 is step 18; held a quarter second at 2 beats a second. 
      const values = calls.map((c) => [c.mode, (c.args.edit as { values: Record<string, number> }).values]);
      // The first write carries the whole step rows (what the undo puts back); the rest what changed.
      expect(values).toEqual([
        ['preview', { row: 1, note60: 60, vel: 127 }],
        ['held', { len18: 0.5 }],
      ]);
      recorder.setRec(false);
      // Committed as the rows then run.
      expect(calls[2]).toMatchObject({ mode: 'commit', args: { slot: 'seq', edit: { values: { row: 1 } } } });
      recorder.dispose();
    } finally {
      clock.mockRestore();
    }
  });

  it('writes a note played before the launch REC queued into that clip, where it begins', () => {
    const { recorder, calls, time } = setup({ clips: () => ({ v: 1, clips: [{ notes: [], loopStart: 0, loopLength: 4 }], playing: null, next: 0, at: 8 }) as never });
    recorder.armRec({ kind: 'notes', dimensionId: DIM }, true);
    recorder.setRec(true);
    on('p', 6);
    time.beats = 6.5;
    off('p');
    expect(calls[0]).toMatchObject({ name: 'clip.edit', args: { place: 0 } });
    expect((calls[0].args.clip as { notes: unknown[] }).notes).toEqual([expect.objectContaining({ start: 0, length: 0.5 })]);
    recorder.dispose();
  });

  it('holds a take of drum hits and commits the pattern as it then runs, once', () => {
    const { recorder, calls } = setup();
    recorder.setRec(true);
    recorder.recordPattern(DIM, 's1', { v: 1 } as never);
    recorder.recordPattern(DIM, 's1', { v: 2 } as never);
    recorder.setRec(false);
    expect(calls.map((c) => c.mode)).toEqual(['preview', 'preview', 'commit']);
    expect(calls[2].args).toEqual({ dimension: DIM, slot: 's1', edit: { pattern: { v: 3 } } });
    recorder.dispose();
  });

  it('writes a chord ended by REC whole, each note from the last, then commits it', () => {
    const { recorder, calls } = setup();
    recorder.armRec({ kind: 'notes', dimensionId: DIM }, true);
    recorder.setRec(true);
    ['c', 'e', 'g'].forEach((id) => on(id, 5));
    recorder.setRec(false);
    const commit = calls[calls.length - 1];
    expect(commit.mode).toBe('commit');
    expect((commit.args.clip as { notes: unknown[] }).notes).toHaveLength(3);
    recorder.dispose();
  });

  it('measures a note held across a loop wrap in the clip', () => {
    const { recorder, calls, time } = setup();
    recorder.armRec({ kind: 'notes', dimensionId: DIM }, true);
    recorder.setRec(true);
    on('n', 3.75);
    time.beats = 1.25;
    off('n');
    // Heard from 3.25 to 0.75: clip beats 3.25 → 0.75 round a 4-beat loop is 1.5 beats.
    expect((calls[0].args.clip as { notes: { length: number }[] }).notes[0].length).toBe(1.5);
    recorder.dispose();
  });

  it('never records a piano roll audition', () => {
    const { recorder, calls } = setup();
    recorder.armRec({ kind: 'notes', dimensionId: DIM }, true);
    recorder.setRec(true);
    on('a', 5, 'audition');
    off('a');
    expect(calls).toEqual([]);
    recorder.dispose();
  });

  it('drops a take when another Orbiter loads, committing nothing', () => {
    const { recorder, calls } = setup();
    recorder.setRec(true);
    recorder.recordPattern(DIM, 's1', { v: 1 } as never);
    recorder.reset();
    expect(calls.map((c) => c.mode)).toEqual(['preview']);
    expect(recorder.state()).toMatchObject({ on: false, arms: [] });
    recorder.dispose();
  });

  it("writes a take through the Studio's writer when it gives one, held then committed", () => {
    const { recorder, calls } = setup();
    const writes: [string, boolean][] = [];
    recorder.setWriter({ clip: (_d, _p, _c, commit) => writes.push(['clip', commit]), pattern: (_d, _s, _p, commit) => writes.push(['pattern', commit]), values: () => {}, launch: () => {} });
    recorder.setRec(true);
    recorder.recordPattern(DIM, 's1', { v: 1 } as never);
    recorder.setRec(false);
    expect(writes).toEqual([['pattern', false], ['pattern', true]]);
    expect(calls).toEqual([]);
    recorder.dispose();
  });

  it('is refused where the player may not edit', () => {
    const { recorder } = setup({ canEdit: () => false });
    expect(recorder.setRec(true)).toBe(false);
    expect(recorder.state().on).toBe(false);
    recorder.dispose();
  });
});
