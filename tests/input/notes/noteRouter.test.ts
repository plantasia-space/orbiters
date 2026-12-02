// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import type { NoteEvent } from 'entangled-worlds-orbiters-shared/notes';

import {
  ALL_INS,
  BEND_RANGE_SEMITONES,
  COMPUTER_KEYBOARD,
  DEFAULT_NOTE_INPUT,
  NO_INPUT,
  createNoteRouter,
  deviceInput,
  type NoteDestination,
  type NoteInput,
  type NoteOrigin,
  type NoteTarget,
} from '../../../src/input/notes/noteRouter';

const HEADS = ['EW::I', 'EW::II', 'EW::III'];
const key = (d: NoteDestination) => `${d.voice}/${d.dimension}`;

/** A recording note port. */
function port() {
  return { noteOn: vi.fn(), noteOff: vi.fn(), allNotesOff: vi.fn(), setExpression: vi.fn() } satisfies NoteTarget;
}

/** Two voices (a, b), each with a note port in every head dimension; focus and MIDI From set by the test. */
function world() {
  const ports = new Map<string, ReturnType<typeof port>>();
  for (const voice of ['a', 'b']) HEADS.forEach((d) => ports.set(`${voice}/${d}`, port()));
  const inputs = new Map<string, NoteInput>();
  const state = {
    focus: { voice: 'a', dimension: 'EW::I' } as NoteDestination | null,
    now: 5,
    /** The voices this player may drive (a room's grants); null: every voice. */
    mine: null as Set<string> | null,
  };
  const router = createNoteRouter({
    focus: () => state.focus,
    voices: () => ['a', 'b'],
    headDimensions: () => HEADS,
    activeDimension: (voice) => (voice === 'b' ? 'EW::II' : null),
    noteInput: (d) => inputs.get(key(d)) ?? DEFAULT_NOTE_INPUT,
    target: (d) => ports.get(key(d)) ?? null,
    allTargets: () => [...ports.values()],
    now: () => state.now,
    allow: (d) => !state.mine || state.mine.has(d.voice ?? ''),
  });
  const from = (voice: string, dimension: string, input: string, channel: number | null = null) =>
    inputs.set(`${voice}/${dimension}`, { input, channel });
  return { router, state, from, at: (voice: string, dimension: string) => ports.get(`${voice}/${dimension}`)!, ports };
}

const on = (id: string, pitch = 60, source = 'midi:dev'): NoteEvent => ({ type: 'on', id, pitch, velocity: 0.5, time: 0, source });
const midi = (channel = 0, device = 'Keystep'): NoteOrigin => ({ kind: 'midi', device, channel });
const dims = (list: NoteDestination[]) => list.map(key);

describe('noteRouter — following the focus (All Ins, All Channels)', () => {
  it('plays only the focused Orbiter’s focused dimension', () => {
    const { router, at } = world();
    expect(dims(router.noteOn(on('n1'), midi()))).toEqual(['a/EW::I']);
    expect(at('a', 'EW::I').noteOn).toHaveBeenCalledWith({ id: 'n1', pitch: 60, velocity: 0.5, time: 0, source: 'midi:dev' });
  });

  it('sends an off to its on’s dimension after the focus moved', () => {
    const { router, state, at } = world();
    router.noteOn(on('n1'), midi());
    state.focus = { voice: 'b', dimension: 'EW::III' };
    expect(router.noteOff({ id: 'n1', time: 0 })).toBe(true);
    expect(at('a', 'EW::I').noteOff).toHaveBeenCalledWith({ id: 'n1', time: 0 });
    expect(at('b', 'EW::III').noteOff).not.toHaveBeenCalled();
    expect(router.held()).toEqual([]);
  });

  it('ignores an off it never sounded', () => {
    expect(world().router.noteOff({ id: 'ghost' })).toBe(false);
  });

  it('drops a MIDI note when nothing is focused', () => {
    const { router, state } = world();
    state.focus = null;
    expect(router.noteOn(on('x'), midi())).toEqual([]);
  });
});

describe('noteRouter — a MIDI From narrower than All Ins always listens', () => {
  it('splits channels 1 / 2 / 3 over dimensions I / II / III, focused or not', () => {
    const { router, from } = world();
    HEADS.forEach((d, i) => from('a', d, ALL_INS, i));
    expect(dims(router.noteOn(on('c1'), midi(0)))).toEqual(['a/EW::I']);
    expect(dims(router.noteOn(on('c2'), midi(1)))).toEqual(['a/EW::II']);
    expect(dims(router.noteOn(on('c3'), midi(2)))).toEqual(['a/EW::III']);
    expect(router.noteOn(on('c10'), midi(9))).toEqual([]);
  });

  it('listens in an unfocused Orbiter too, beside the focused dimension that hears every channel', () => {
    const { router, from } = world();
    from('b', 'EW::III', ALL_INS, 4);
    expect(dims(router.noteOn(on('x'), midi(4)))).toEqual(['a/EW::I', 'b/EW::III']);
  });

  it('takes one device by name and leaves the others to the focus', () => {
    const { router, from } = world();
    from('a', 'EW::II', deviceInput('Pads'));
    expect(dims(router.noteOn(on('p'), midi(9, 'Pads')))).toEqual(['a/EW::I', 'a/EW::II']);
    expect(dims(router.noteOn(on('k'), midi(0, 'Keystep')))).toEqual(['a/EW::I']);
  });

  it('layers: two dimensions listening to the same thing both play, and one off ends both', () => {
    const { router, from, at } = world();
    from('a', 'EW::II', ALL_INS, 0);
    from('a', 'EW::III', ALL_INS, 0);
    expect(dims(router.noteOn(on('l'), midi(0)))).toEqual(['a/EW::I', 'a/EW::II', 'a/EW::III']);
    router.noteOff({ id: 'l', time: 0 });
    ['EW::I', 'EW::II', 'EW::III'].forEach((d) => expect(at('a', d).noteOff).toHaveBeenCalledWith({ id: 'l', time: 0 }));
  });

  it('never plays a dimension set to No Input, even focused', () => {
    const { router, from } = world();
    from('a', 'EW::I', NO_INPUT);
    expect(router.noteOn(on('x'), midi())).toEqual([]);
  });

  it('ends a note where it went even after its MIDI From changed', () => {
    const { router, from, at } = world();
    from('a', 'EW::II', ALL_INS, 1);
    router.noteOn(on('n'), midi(1));
    from('a', 'EW::II', NO_INPUT);
    expect(router.noteOff({ id: 'n', time: 0 })).toBe(true);
    expect(at('a', 'EW::II').noteOff).toHaveBeenCalledWith({ id: 'n', time: 0 });
  });
});

describe('noteRouter — the surface’s keys', () => {
  it('play their own voice’s focused dimension, and a Computer Keyboard dimension', () => {
    const { router, from } = world();
    from('b', 'EW::III', COMPUTER_KEYBOARD);
    expect(dims(router.noteOn(on('k1', 60, 'keyboard'), { kind: 'keyboard', voice: 'b' }))).toEqual(['b/EW::II', 'b/EW::III']);
  });

  it('always play their own focused dimension, whatever it listens to, but not one set to No Input', () => {
    const { router, from } = world();
    from('a', 'EW::I', deviceInput('Keystep'), 3);
    expect(dims(router.noteOn(on('k'), { kind: 'keyboard', voice: 'a' }))).toEqual(['a/EW::I']);
    from('a', 'EW::I', NO_INPUT);
    expect(router.noteOn(on('k2'), { kind: 'keyboard', voice: 'a' })).toEqual([]);
  });

  it('never reach an unfocused dimension that listens to one MIDI device only', () => {
    const { router, from } = world();
    from('a', 'EW::II', deviceInput('Keystep'));
    expect(dims(router.noteOn(on('k'), { kind: 'keyboard', voice: 'a' }))).toEqual(['a/EW::I']);
  });

  it('play on channel 1', () => {
    const { router, from } = world();
    from('a', 'EW::II', COMPUTER_KEYBOARD, 0);
    from('a', 'EW::III', COMPUTER_KEYBOARD, 1);
    expect(dims(router.noteOn(on('k'), { kind: 'keyboard', voice: 'a' }))).toEqual(['a/EW::I', 'a/EW::II']);
  });
});

describe('noteRouter — capability calls', () => {
  it('play a dimension and voice named outright, whatever its MIDI From', () => {
    const { router, from, at } = world();
    from('b', 'EW::II', NO_INPUT);
    expect(dims(router.noteOn(on('x'), { kind: 'direct', voice: 'b', dimension: 'EW::II' }))).toEqual(['b/EW::II']);
    expect(at('b', 'EW::II').noteOn).toHaveBeenCalled();
  });

  it('play another voice’s own focused dimension when only the voice is named', () => {
    expect(dims(world().router.noteOn(on('s1'), { kind: 'direct', voice: 'b' }))).toEqual(['b/EW::II']);
  });

  it('drop a note where no instrument plays notes, and hold nothing for it', () => {
    const { router } = world();
    expect(router.noteOn(on('x'), { kind: 'direct', dimension: 'EW::IV' })).toEqual([]);
    expect(router.held()).toEqual([]);
  });
});

describe('noteRouter — the ledger', () => {
  it('ends a note struck again under the same id before sounding it', () => {
    const { router, at } = world();
    router.noteOn(on('n1', 60), midi());
    router.noteOn(on('n1', 62), midi());
    expect(at('a', 'EW::I').noteOff).toHaveBeenCalledWith({ id: 'n1', time: 0 });
    expect(at('a', 'EW::I').noteOn).toHaveBeenCalledTimes(2);
    expect(router.held()).toHaveLength(1);
  });

  it('releases every note of one source, where each went, and leaves the others', () => {
    const { router, state, at } = world();
    router.noteOn(on('d1', 60, 'midi:dev'), midi());
    state.focus = { voice: 'b', dimension: 'EW::II' };
    router.noteOn(on('d2', 62, 'midi:dev'), midi());
    router.noteOn(on('k1', 64, 'keyboard'), { kind: 'keyboard', voice: 'b' });
    expect(router.releaseSource('midi:dev')).toBe(2);
    expect(at('a', 'EW::I').noteOff).toHaveBeenCalledWith({ id: 'd1', time: 5 });
    expect(at('b', 'EW::II').noteOff).toHaveBeenCalledWith({ id: 'd2', time: 5 });
    expect(router.held().map((h) => h.id)).toEqual(['k1']);
  });

  it('holds a note whose off is scheduled until it ends, so it can still be ended sooner', () => {
    const { router, state, at } = world();
    router.noteOn(on('d1'), midi());
    expect(router.noteOff({ id: 'd1', time: 13 })).toBe(true);
    expect(at('a', 'EW::I').noteOff).toHaveBeenLastCalledWith({ id: 'd1', time: 13 });
    expect(router.held().map((h) => h.id)).toEqual(['d1']);
    expect(router.noteOff({ id: 'd1', time: 0 })).toBe(true);
    expect(router.held()).toEqual([]);

    router.noteOn(on('d2'), midi());
    router.noteOff({ id: 'd2', time: 8 });
    state.now = 9;
    expect(router.held()).toEqual([]);
    expect(router.noteOff({ id: 'd2' })).toBe(false);
  });

  it('answers where a note would go without playing it', () => {
    const { router } = world();
    expect(dims(router.destinations(midi()))).toEqual(['a/EW::I']);
    expect(router.held()).toEqual([]);
  });
});

describe('noteRouter — wheels', () => {
  it('bends in semitones and keeps the mod wheel with it', () => {
    const { router, at } = world();
    router.expression({ bend: 1, source: 'midi:dev:0' }, midi());
    router.expression({ mod: 0.25, source: 'midi:dev:0' }, midi());
    expect(at('a', 'EW::I').setExpression).toHaveBeenNthCalledWith(1, { bend: BEND_RANGE_SEMITONES, mod: 0, pressure: 0 });
    expect(at('a', 'EW::I').setExpression).toHaveBeenNthCalledWith(2, { bend: BEND_RANGE_SEMITONES, mod: 0.25, pressure: 0 });
  });

  it('carries channel pressure beside the wheels, and lets it go with them', () => {
    const { router, at } = world();
    router.expression({ mod: 0.25, source: 'midi:dev:0' }, midi());
    router.expression({ pressure: 0.5, source: 'midi:dev:0' }, midi());
    expect(at('a', 'EW::I').setExpression).toHaveBeenLastCalledWith({ bend: 0, mod: 0.25, pressure: 0.5 });
    router.expression({ pressure: 2, source: 'midi:dev:0' }, midi());
    expect(at('a', 'EW::I').setExpression).toHaveBeenLastCalledWith({ bend: 0, mod: 0.25, pressure: 1 });
  });

  it('says where a dimension’s wheel is, by its voice or, with none, wherever it is kept', () => {
    const { router } = world();
    expect(router.expressionAt({ voice: 'a', dimension: 'EW::I' })).toEqual({ bend: 0, mod: 0 });
    router.expression({ mod: 0.25, source: 'midi:dev:0' }, midi());
    expect(router.expressionAt({ voice: 'a', dimension: 'EW::I' }).mod).toBe(0.25);
    // A lone Orbiter's panel asks without a voice: the device's wheel was kept under the voice it plays.
    expect(router.expressionAt({ voice: null, dimension: 'EW::I' }).mod).toBe(0.25);
    expect(router.expressionAt({ voice: null, dimension: 'EW::II' }).mod).toBe(0);
  });

  it('leaves the old dimension at rest when the focus moves under a held wheel', () => {
    const { router, state, at } = world();
    router.expression({ bend: 0.5, mod: 0.5, source: 'midi:dev:0' }, midi());
    state.focus = { voice: 'a', dimension: 'EW::II' };
    router.expression({ bend: 0.5, source: 'midi:dev:0' }, midi());
    expect(at('a', 'EW::I').setExpression).toHaveBeenLastCalledWith({ bend: 0, mod: 0, pressure: 0 });
    expect(at('a', 'EW::II').setExpression).toHaveBeenLastCalledWith({ bend: 1, mod: 0, pressure: 0 });
  });

  it('keeps each channel’s wheel on its own dimension, and centres all of a device’s when it goes', () => {
    const { router, from, at } = world();
    from('a', 'EW::II', ALL_INS, 1);
    router.expression({ bend: 1, source: 'midi:dev:1' }, midi(1));
    router.expression({ bend: -1, source: 'midi:dev:0' }, midi(0));
    expect(at('a', 'EW::II').setExpression).toHaveBeenLastCalledWith({ bend: 2, mod: 0, pressure: 0 });
    expect(at('a', 'EW::I').setExpression).toHaveBeenLastCalledWith({ bend: -2, mod: 0, pressure: 0 });
    router.releaseSource('midi:dev');
    expect(at('a', 'EW::II').setExpression).toHaveBeenLastCalledWith({ bend: 0, mod: 0, pressure: 0 });
    expect(at('a', 'EW::I').setExpression).toHaveBeenLastCalledWith({ bend: 0, mod: 0, pressure: 0 });
  });

  it('panics: every port releases, bends and mod return, the ledger empties', () => {
    const { router, ports, at } = world();
    router.noteOn(on('n1'), midi());
    router.expression({ bend: -1, mod: 1, source: 'midi:dev:0' }, midi());
    router.panic();
    ports.forEach((p) => expect(p.allNotesOff).toHaveBeenCalledOnce());
    expect(at('a', 'EW::I').setExpression).toHaveBeenLastCalledWith({ bend: 0, mod: 0, pressure: 0 });
    expect(router.held()).toEqual([]);
  });
});

describe('noteRouter — Hold (a generator latch)', () => {
  /** One voice, its focused dimension holding while `state.hold`, its transport running while `state.running`. */
  function held() {
    const target = port();
    const changes: { type: string; id: string }[] = [];
    const state = { hold: true, running: true, now: 5 };
    const router = createNoteRouter({
      focus: () => ({ voice: 'a', dimension: 'EW::I' }),
      voices: () => ['a'],
      headDimensions: () => ['EW::I'],
      activeDimension: () => 'EW::I',
      noteInput: () => DEFAULT_NOTE_INPUT,
      target: () => target,
      allTargets: () => [target],
      now: () => state.now,
      onChange: (change) => changes.push({ type: change.type, id: change.id }),
      holds: () => state.hold,
      running: () => state.running,
    });
    const offs = () => target.noteOff.mock.calls.map(([off]) => off.id);
    return { router, target, state, changes, offs };
  }

  it('keeps released keys held, and the first key after all were up starts a new set', () => {
    const { router, offs, changes } = held();
    router.noteOn(on('c'), midi());
    router.noteOn(on('e', 64), midi());
    router.noteOff({ id: 'c' });
    // A key is still down: the set grows.
    router.noteOn(on('g', 67), midi());
    router.noteOff({ id: 'e' });
    router.noteOff({ id: 'g' });
    expect(offs()).toEqual([]);
    expect(router.held().map((n) => [n.id, n.latched])).toEqual([['c', true], ['e', true], ['g', true]]);
    // Nothing went to the room: a late joiner's snapshot still lists them.
    expect(changes.filter((c) => c.type === 'off')).toEqual([]);
    // All keys up, a new key: the old set ends.
    router.noteOn(on('d', 62), midi());
    expect(offs()).toEqual(['c', 'e', 'g']);
    expect(router.held().map((n) => n.id)).toEqual(['d']);
  });

  it('replaces a kept key pressed again, while another key is down', () => {
    const { router, offs } = held();
    router.noteOn(on('e', 64), midi());
    router.noteOn(on('c'), midi());
    router.noteOff({ id: 'c' });
    router.noteOn(on('c2'), midi());
    expect(offs()).toEqual(['c']);
    expect(router.held().map((n) => n.id)).toEqual(['e', 'c2']);
  });

  it('lets go when Hold goes off or is bypassed, and when a panic comes', () => {
    const { router, state, offs } = held();
    router.noteOn(on('c'), midi());
    router.noteOn(on('e', 64), midi());
    router.noteOff({ id: 'c' });
    state.hold = false;
    router.refreshHolds();
    // The latched one ends; the key still down stays.
    expect(offs()).toEqual(['c']);
    expect(router.held().map((n) => n.id)).toEqual(['e']);
    router.noteOff({ id: 'e' });
    expect(offs()).toEqual(['c', 'e']);
  });

  it('is silent while paused and comes back on Play; Stop clears it', () => {
    const { router, state, target, offs } = held();
    router.noteOn(on('c'), midi());
    router.noteOff({ id: 'c' });
    state.running = false;
    router.transport('a', 'paused');
    expect(offs()).toEqual(['c']);
    state.running = true;
    router.transport('a', 'playing');
    expect(target.noteOn).toHaveBeenCalledTimes(2);
    expect(target.noteOn.mock.calls[1][0]).toMatchObject({ id: 'c', pitch: 60, velocity: 0.5 });
    router.transport('a', 'stopped');
    expect(offs()).toEqual(['c', 'c']);
    expect(router.held()).toEqual([]);
  });

  it('latches silently while stopped, so Play starts the line', () => {
    const { router, state, target, offs } = held();
    state.running = false;
    router.noteOn(on('c'), midi());
    router.noteOff({ id: 'c' });
    expect(offs()).toEqual(['c']);
    state.running = true;
    router.transport('a', 'playing');
    expect(target.noteOn).toHaveBeenCalledTimes(2);
  });

  it('ends a note kept while stopped when the voice stops again (a teardown)', () => {
    const { router, state, target } = held();
    state.running = false;
    router.noteOn(on('c'), midi());
    router.noteOff({ id: 'c' });
    router.transport('a', 'stopped');
    expect(router.held()).toEqual([]);
    state.running = true;
    router.transport('a', 'playing');
    expect(target.noteOn).toHaveBeenCalledTimes(1);
  });

  it('leaves another player\'s notes and a note with a known length alone', () => {
    const { router, offs } = held();
    router.noteOn(on('r', 60, 'room:x'), { kind: 'direct', voice: 'a', dimension: 'EW::I' });
    router.noteOff({ id: 'r' });
    router.noteOn(on('t', 62, 'capability'), midi());
    router.noteOff({ id: 't', time: 9 });
    expect(offs()).toEqual(['r', 't']);
  });
});

describe('noteRouter — every note starts on a beat', () => {
  const stamped = (beat: ((voice: string | null) => { beats: number; beatsPerSec: number; nowSec: number } | null), running = true) => {
    const target = port();
    const onChange = vi.fn();
    const router = createNoteRouter({
      focus: () => ({ voice: 'a', dimension: 'EW::I' }),
      voices: () => ['a'],
      headDimensions: () => HEADS,
      activeDimension: () => null,
      noteInput: () => DEFAULT_NOTE_INPUT,
      target: () => target,
      allTargets: () => [target],
      now: () => 10,
      onChange,
      beat,
      running: () => running,
    });
    return { router, target, onChange };
  };

  it('stamps a note with its voice\'s beat where it sounds, and tells the room the same', () => {
    const { router, target, onChange } = stamped(() => ({ beats: 8, beatsPerSec: 2, nowSec: 10 }));
    router.noteOn({ ...on('n1'), time: 10.25 }, midi());
    expect(target.noteOn).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1', beat: 8.5 }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ type: 'on', id: 'n1', beats: [8.5] }));
  });

  it('stamps a key struck again before its tick has passed a tick later each time, so it draws afresh', () => {
    const stopped = stamped(() => ({ beats: 8, beatsPerSec: 2, nowSec: 10 }), false);
    ['n1', 'n2', 'n3'].forEach((id) => stopped.router.noteOn(on(id, 60), midi()));
    stopped.router.noteOn(on('other', 62), midi());
    const beats = stopped.target.noteOn.mock.calls.map(([note]) => note.beat);
    expect(beats).toEqual([8, 8 + 1 / 24, 8 + 2 / 24, 8]);
    // Its room message carries the same stamps.
    expect(stopped.onChange.mock.calls.map(([change]) => change.beats[0])).toEqual(beats);
  });

  it('a looped key struck on the same beat each pass keeps that beat', () => {
    const target = port();
    let now = 10;
    const router = createNoteRouter({
      focus: () => ({ voice: 'a', dimension: 'EW::I' }),
      voices: () => ['a'],
      headDimensions: () => HEADS,
      activeDimension: () => null,
      noteInput: () => DEFAULT_NOTE_INPUT,
      target: () => target,
      allTargets: () => [target],
      now: () => now,
      beat: () => ({ beats: 8, beatsPerSec: 2, nowSec: now }),
      running: () => true,
    });
    for (let pass = 0; pass < 4; pass += 1) {
      now = 10 + pass * 2;
      router.noteOn(on(`p${pass}`, 60), midi());
    }
    expect(target.noteOn.mock.calls.map(([note]) => note.beat)).toEqual([8, 8, 8, 8]);
  });

  it('keeps the stamp a note came with (a room\'s), and stamps nothing where no beat is known', () => {
    const { router, target, onChange } = stamped(() => ({ beats: 8, beatsPerSec: 2, nowSec: 10 }));
    router.noteOn({ ...on('n1'), beat: 3.25 } as NoteEvent, midi());
    expect(target.noteOn).toHaveBeenCalledWith(expect.objectContaining({ beat: 3.25 }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ beats: [3.25] }));
    const none = stamped(() => null);
    none.router.noteOn(on('n2'), midi());
    expect(none.target.noteOn.mock.calls[0][0]).not.toHaveProperty('beat');
  });
});

describe('noteRouter — one strike heard in two dimensions', () => {
  it('stamps it alike in each: a key is struck again per destination, never across them', () => {
    const target = port();
    const router = createNoteRouter({
      focus: () => ({ voice: 'a', dimension: 'EW::I' }),
      voices: () => ['a'],
      headDimensions: () => HEADS,
      activeDimension: () => null,
      // Every dimension of the voice listens on channel 1: one strike reaches the three.
      noteInput: () => ({ input: ALL_INS, channel: 0 }),
      target: () => target,
      allTargets: () => [target],
      now: () => 10,
      beat: () => ({ beats: 8, beatsPerSec: 2, nowSec: 10 }),
    });
    const where = router.noteOn(on('n1'), midi(0));
    expect(where.length).toBe(3);
    expect(new Set(target.noteOn.mock.calls.map(([note]) => note.beat))).toEqual(new Set([8]));
  });
});

describe('noteRouter — a wheel on a deck this player no longer holds', () => {
  it('leaves that deck as its holder left it', () => {
    const { router, state, at } = world();
    router.expression({ mod: 0.5, source: 'midi:dev:0' }, midi());
    expect(at('a', 'EW::I').setExpression).toHaveBeenLastCalledWith({ bend: 0, mod: 0.5, pressure: 0 });
    at('a', 'EW::I').setExpression.mockClear();

    state.mine = new Set(['b']);
    router.expression({ mod: 0.75, source: 'midi:dev:0' }, midi());

    expect(at('a', 'EW::I').setExpression).not.toHaveBeenCalled();
  });
});
