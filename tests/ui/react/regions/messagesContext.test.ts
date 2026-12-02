// @vitest-environment jsdom
/**
 * What a MIDI Monitor's screen reads besides the notes: every message at its place and the wheels,
 * the record running only while a Monitor is mounted, and Freeze keeping what the screen showed.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PanelContext } from '../../../../src/audio/modules/schema';

const world = vi.hoisted(() => ({ monitor: null as unknown as import('../../../../src/input/notes/noteMonitor').NoteMonitor, expression: { bend: 0, mod: 0 } }));
vi.mock('../../../../src/input/notes/notePlayer', () => ({
  noteMonitor: () => world.monitor,
  noteRouter: () => ({ expressionAt: () => world.expression }),
}));

import { createNoteMonitor } from '../../../../src/input/notes/noteMonitor';

import { useMessagesContext } from '../../../../src/ui/react/regions/screenFeeds';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.useRealTimers();
});
beforeEach(() => {
  world.monitor = createNoteMonitor({ deviceName: () => 'KeyStep 37' });
  vi.useFakeTimers();
  world.expression = { bend: 0, mod: 0 };
  chains.value = {};
});

const device = { id: 'd', name: 'KeyStep 37' };
const chains = vi.hoisted(() => ({ value: {} as Record<string, { slotId: string; moduleId: string; bypass?: number }[]> }));
const source = { voice: 'v', modules: { getChains: () => chains.value } } as unknown as Parameters<typeof useMessagesContext>[0];
let seen: PanelContext | null = null;

interface Props { enabled: boolean; frozen: boolean; notes: PanelContext | null }
function Probe(props: Props) {
  seen = useMessagesContext(source, props.enabled, 'I', 'mon', props.notes, props.frozen);
  return null;
}
const render = (props: Props) => { act(() => { root!.render(h(Probe, props)); }); };
const tick = (ms = 400) => act(() => { vi.advanceTimersByTime(ms); });

const mount = (props: Props) => {
  root = createRoot(document.createElement('div'));
  render(props);
};

describe('useMessagesContext', () => {
  it('is nothing and records nothing for a module that does not read messages', () => {
    mount({ enabled: false, frozen: false, notes: null });
    act(() => { world.monitor.midi(0xb0, 1, 64, device); });
    tick();
    expect(seen).toBeNull();
    expect(world.monitor.recent()).toEqual([]);
  });

  it('records while mounted and drops the record when it unmounts', () => {
    mount({ enabled: true, frozen: false, notes: null });
    act(() => { world.monitor.midi(0xb0, 1, 64, device); });
    expect(world.monitor.recent()).toHaveLength(1);
    act(() => root!.unmount());
    root = null;
    expect(world.monitor.recent()).toEqual([]);
  });

  it('lists the notes at its place with their head source, and the controllers, bend and pressure that came in', () => {
    world.monitor.attach();
    world.monitor.change({ type: 'on', id: 'a', pitch: 60, velocity: 0.8, source: 'midi:d', destinations: [], beats: [] });
    act(() => { world.monitor.midi(0xb0, 74, 90, device); });
    act(() => { world.monitor.midi(0xe0, 0x7f, 0x7f, device); });
    const notes: PanelContext = { notesIn: [
      { k: 60, v: 102, age: 1, t: 0.02 },
      { k: 64, v: 90, age: 1, t: 0.02, rel: 0.01 },
    ] };
    world.expression = { bend: 1, mod: 0.5 };
    mount({ enabled: true, frozen: false, notes });
    const events = seen!.events!;
    expect(events.map((e) => e.kind).sort()).toEqual(['bend', 'cc', 'off', 'on', 'on'].sort());
    // Key 60 began where a message of the device did; key 64 is nobody's (a generated note).
    expect(events.find((e) => e.kind === 'on' && e.k === 60)!.src).toEqual({ kind: 'device', name: 'KeyStep 37' });
    // No chain known here: no claim about who made it.
    expect(events.find((e) => e.kind === 'on' && e.k === 64)!.src).toBeUndefined();
    expect(events.find((e) => e.kind === 'cc')).toMatchObject({ cc: 74, value: 90 });
    for (let i = 1; i < events.length; i += 1) expect(events[i].age).toBeGreaterThanOrEqual(events[i - 1].age);
    // Bend is the router's semitones (±2) as −1 … 1.
    expect(seen!.expression).toEqual({ bend: 0.5, mod: 0.5, sustain: false });
  });

  it('names the module that made a note no message started, or the clip when none is upstream', () => {
    const notes: PanelContext = { notesIn: [{ k: 72, v: 90, age: 1, t: 0.5 }] };
    const srcOf = () => seen!.events!.find((e) => e.kind === 'on')!.src;
    world.monitor.attach();
    // After Scale then Chord (Monitor between): the nearest note module before it.
    chains.value = { I: [
      { slotId: 's', moduleId: 'ps.scale' }, { slotId: 'c', moduleId: 'ps.chord' }, { slotId: 'mon', moduleId: 'ps.midiMonitor' },
    ] };
    mount({ enabled: true, frozen: false, notes });
    expect(srcOf()).toEqual({ kind: 'module', name: 'Chord' });
    // A bypassed Chord, and another Monitor, are skipped.
    chains.value = { I: [
      { slotId: 's', moduleId: 'ps.scale' }, { slotId: 'c', moduleId: 'ps.chord', bypass: 1 }, { slotId: 'o', moduleId: 'ps.midiMonitor' }, { slotId: 'mon', moduleId: 'ps.midiMonitor' },
    ] };
    render({ enabled: true, frozen: false, notes: { notesIn: [{ k: 72, v: 90, age: 1, t: 0.51 }] } });
    expect(srcOf()).toEqual({ kind: 'module', name: 'Scale' });
    // Nothing upstream: the notes entered the head without a message, as the piano roll's clip does.
    chains.value = { I: [{ slotId: 'mon', moduleId: 'ps.midiMonitor' }] };
    render({ enabled: true, frozen: false, notes: { notesIn: [{ k: 72, v: 90, age: 1, t: 0.52 }] } });
    expect(srcOf()).toEqual({ kind: 'clip' });
    // A note a head message started keeps that message's source.
    world.monitor.change({ type: 'on', id: 'a', pitch: 72, velocity: 1, source: 'keyboard', destinations: [], beats: [] });
    render({ enabled: true, frozen: false, notes: { notesIn: [{ k: 72, v: 90, age: 1, t: 0.01 }] } });
    expect(srcOf()).toEqual({ kind: 'keys' });
  });

  it('keeps a note\'s age growing while the head is quiet, so it stays older than a later controller', () => {
    const notes: PanelContext = { notesIn: [{ k: 60, v: 90, age: 1, t: 4.1, rel: 0.2 }] };
    mount({ enabled: true, frozen: false, notes });
    act(() => { world.monitor.midi(0xb0, 1, 5, device); });
    tick(30000);
    const events = seen!.events!;
    const note = events.find((e) => e.kind === 'on')!;
    // The CC began 30 s ago too; the note began 4.1 s before that, and none of it is "now".
    expect(note.age).toBeGreaterThan(30);
    expect(events.find((e) => e.kind === 'cc')!.age).toBeGreaterThan(29);
    expect(events.find((e) => e.kind === 'cc')!.age).toBeLessThan(note.age);
  });

  it('wakes the screen for a controller that arrives with no note moving', () => {
    mount({ enabled: true, frozen: false, notes: { notesIn: [] } });
    // Nothing has arrived yet: no events, so the screen shows its example.
    expect(seen!.events).toBeUndefined();
    act(() => { world.monitor.midi(0xb0, 64, 127, device); });
    tick();
    expect(seen!.events!.map((e) => e.cc)).toEqual([64]);
    // That controller is the sustain pedal: down, however many messages follow, until it lifts.
    expect(seen!.expression?.sustain).toBe(true);
    act(() => { for (let i = 0; i < 40; i += 1) world.monitor.midi(0xb0, 1, i, device); });
    tick();
    expect(seen!.expression?.sustain).toBe(true);
    act(() => { world.monitor.midi(0xb0, 64, 0, device); });
    tick();
    expect(seen!.expression?.sustain).toBe(false);
  });

  it('Freeze keeps what the screen showed, notes included, while data moves; off catches up', () => {
    const first: PanelContext = { notesIn: [{ k: 60, v: 100, age: 1, t: 1 }] };
    mount({ enabled: true, frozen: false, notes: first });
    act(() => { world.monitor.midi(0xb0, 1, 10, device); });
    tick();
    const before = seen;
    expect(before!.events).toHaveLength(2);

    render({ enabled: true, frozen: true, notes: first });
    expect(seen).toBe(before);
    act(() => { world.monitor.midi(0xb0, 1, 99, device); });
    world.expression = { bend: 2, mod: 1 };
    render({ enabled: true, frozen: true, notes: { notesIn: [{ k: 72, v: 50, age: 1, t: 0 }] } });
    tick(2000);
    expect(seen).toBe(before);
    expect(seen!.notesIn!.map((n) => n.k)).toEqual([60]);

    render({ enabled: true, frozen: false, notes: { notesIn: [{ k: 72, v: 50, age: 1, t: 0 }] } });
    tick();
    expect(seen!.notesIn!.map((n) => n.k)).toEqual([72]);
    expect(seen!.events!.filter((e) => e.kind === 'cc').map((e) => e.value).sort()).toEqual([10, 99]);
    expect(seen!.expression).toEqual({ bend: 1, mod: 1, sustain: false });
  });

  it('Freeze with nothing to show hands the screen an empty record, not a crash', () => {
    mount({ enabled: true, frozen: true, notes: null });
    expect(seen).toMatchObject({ expression: { bend: 0, mod: 0 } });
    expect(seen!.events).toBeUndefined();
  });
});
