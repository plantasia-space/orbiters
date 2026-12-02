import { describe, expect, it } from 'vitest';
import { CAPACITY, createNoteMonitor, MATCH_BEFORE_MS } from '../../../src/input/notes/noteMonitor';
import type { NoteChange } from '../../../src/input/notes/noteRouter';

const dest = [{ voice: 'v', dimension: 'I' }];
const on = (id: string, pitch: number, source = 'keyboard', velocity = 0.5): NoteChange =>
  ({ type: 'on', id, pitch, velocity, source, destinations: dest, beats: [] });
const off = (id: string, source = 'keyboard'): NoteChange => ({ type: 'off', id, source, destinations: dest, time: 0 });
const device = { id: 'dev-1', name: 'KeyStep 37' };

function make(extra: Parameters<typeof createNoteMonitor>[0] = {}) {
  let now = 1000;
  const monitor = createNoteMonitor({
    clock: () => now,
    deviceName: (source) => (source === 'midi:dev-1' ? 'KeyStep 37' : null),
    peerName: (id) => (id === 'peer-1' ? 'Sam' : null),
    ...extra,
  });
  return { monitor, advance: (ms: number) => { now += ms; } };
}

describe('noteMonitor', () => {
  it('keeps nothing until a Monitor attaches, and empties when the last one leaves', () => {
    const { monitor } = make();
    monitor.change(on('a', 60));
    monitor.midi(0xb0, 1, 64, device);
    expect(monitor.recent()).toEqual([]);

    const first = monitor.attach();
    const second = monitor.attach();
    monitor.change(on('a', 60));
    monitor.midi(0xb0, 1, 64, device);
    expect(monitor.recent()).toHaveLength(2);
    first();
    first();
    expect(monitor.recent()).toHaveLength(2);
    second();
    expect(monitor.recent()).toEqual([]);
  });

  it('names where a note came from: device by name, keys, capability, room player', () => {
    const { monitor } = make();
    monitor.attach();
    monitor.change(on('a', 60, 'midi:dev-1'));
    monitor.change(on('b', 62, 'keyboard'));
    monitor.change(on('c', 64, 'surface:grid'));
    monitor.change(on('d', 65, 'capability'));
    monitor.change(on('e', 67, 'room:peer-1'));
    monitor.change(on('f', 69, 'room:abcdef123'));
    expect(monitor.recent().map((m) => m.src).reverse()).toEqual([
      { kind: 'device', name: 'KeyStep 37' },
      { kind: 'keys' },
      { kind: 'keys' },
      { kind: 'capability' },
      { kind: 'room', name: 'Sam' },
      { kind: 'room', name: 'abcd' },
    ]);
  });

  it('records a note on with its velocity as 1 … 127, and an off with the key its on had', () => {
    const { monitor } = make();
    monitor.attach();
    monitor.change(on('a', 60, 'keyboard', 100 / 127));
    monitor.change(on('b', 61, 'keyboard', 0));
    monitor.change(off('a'));
    monitor.change(off('unknown'));
    expect(monitor.recent().map((m) => [m.kind, m.k, m.v])).toEqual([['off', 60, undefined], ['on', 61, 1], ['on', 60, 100]]);
  });

  it('records controllers, bend and pressure with their device, and nothing for program change or system', () => {
    const { monitor } = make();
    monitor.attach();
    monitor.midi(0xb2, 64, 127, device);
    monitor.midi(0xe0, 0x00, 0x40, device); // centre
    monitor.midi(0xe0, 0x7f, 0x7f, device); // top
    monitor.midi(0xe0, 0x00, 0x00, device); // bottom
    monitor.midi(0xa0, 60, 33, device);
    monitor.midi(0xd0, 20, 0, device);
    monitor.midi(0xc0, 5, 0, device);
    monitor.midi(0xf8, 0, 0, device);
    const [channel, key, bottom, top, centre, cc] = monitor.recent();
    expect(cc).toMatchObject({ kind: 'cc', cc: 64, value: 127, ch: 3, src: { kind: 'device', name: 'KeyStep 37' } });
    expect(centre).toMatchObject({ kind: 'bend', value: 0 });
    expect(top).toMatchObject({ kind: 'bend', value: 1 });
    expect(bottom).toMatchObject({ kind: 'bend', value: -1 });
    expect(key).toMatchObject({ kind: 'touch', k: 60, value: 33 });
    expect(channel).toMatchObject({ kind: 'touch', value: 20 });
    expect(channel.k).toBeUndefined();
    expect(monitor.recent()).toHaveLength(6);
  });

  it('falls back to the device the router knows by port when the message carries no name', () => {
    const { monitor } = make();
    monitor.attach();
    monitor.midi(0xb0, 1, 10, { id: 'dev-1', name: null });
    monitor.midi(0xb0, 1, 10, { id: 'other', name: null });
    expect(monitor.recent().map((m) => m.src)).toEqual([{ kind: 'device' }, { kind: 'device', name: 'KeyStep 37' }]);
  });

  it('is bounded, newest first, and hands the same array until a message arrives', () => {
    const { monitor } = make();
    monitor.attach();
    for (let i = 0; i < CAPACITY + 20; i += 1) monitor.midi(0xb0, 1, i % 128, device);
    const recent = monitor.recent();
    expect(recent).toHaveLength(CAPACITY);
    expect(recent[0].value).toBe((CAPACITY + 19) % 128);
    expect(monitor.recent()).toBe(recent);
  });

  it('gives a note the source of the head message of its key, a little before, and none for a generated one', () => {
    const { monitor, advance } = make();
    monitor.attach();
    monitor.change(on('a', 60, 'midi:dev-1'));
    advance(100);
    monitor.change(on('b', 64, 'room:peer-1'));
    // A note of key 60 that began 40 ms after the message, an echo of it a second later, and a key nobody played.
    expect(monitor.sourceOf(60, 1040)).toEqual({ kind: 'device', name: 'KeyStep 37' });
    expect(monitor.sourceOf(60, 1000 + MATCH_BEFORE_MS + 1)).toBeUndefined();
    expect(monitor.sourceOf(60, 2100)).toBeUndefined();
    expect(monitor.sourceOf(64, 1100)).toEqual({ kind: 'room', name: 'Sam' });
    expect(monitor.sourceOf(67, 1050)).toBeUndefined();
    // A note cannot begin well before the message that would have started it.
    expect(monitor.sourceOf(64, 1100 - 200)).toBeUndefined();
  });

  it('keeps a held note\'s source through a controller sweep, and says when anything has been heard', () => {
    const { monitor } = make();
    const detach = monitor.attach();
    expect(monitor.seen()).toBe(false);
    monitor.change(on('a', 60, 'midi:dev-1'));
    expect(monitor.seen()).toBe(true);
    for (let i = 0; i < 200; i += 1) monitor.midi(0xb0, 1, i % 128, device);
    expect(monitor.recent().some((m) => m.kind === 'on')).toBe(false);
    expect(monitor.sourceOf(60, 1000)).toEqual({ kind: 'device', name: 'KeyStep 37' });
    detach();
    expect(monitor.seen()).toBe(false);
  });
});
