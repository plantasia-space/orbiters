/**
 * A snapshot of how an Orbiter is being played, captured from and recalled through the voice's
 * parameter manager: a jump lands whole, a glide travels and gives up what another source moves.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../src/core/ParameterManager';
import { BUS_DIMENSION_IDS } from '../../src/audio/mainBus';
import { TOGGLE_PARAMS, toggleParam } from '../../src/audio/modules/toggleDriver';
import { ENABLE_PARAMS, lfoOnParam, sensorEnableParam } from '../../src/input/enableParams';
import { lfoParam } from '../../src/input/lfoBankModel';
import {
  SNAPSHOT_SOURCE, SNAPSHOT_VERSION, capturePlayState, glideTag, isGliding, normalizeSnapshot, recallPlayState, standsAt, stopGlide,
  type SnapshotParams,
} from '../../src/input/playSnapshot';

const WORLD = ['EW::I', 'EW::II', 'EW::III'];
/** An LFO's Hz parameter (LFO n a is axis a's, in World dimension n). */
const hzOf = (axis: string) => lfoParam(axis, 'hz');
const AXES = ['x', 'y', 'z'] as const;
const HAND = { source: 'hand', priority: 2 };

/** A voice's parameters as edit mode registers them: the World's, and the Moon's and the Star's axes and toggles. */
function voice() {
  const pm = new ParameterManager();
  const dimensional = { isBidirectional: true, scope: 'DIMENSION' };
  for (const axis of AXES) {
    pm.addMultidimensionalParameter(axis, WORLD, 0, -180, 180, dimensional);
    pm.addMultidimensionalParameter(axis, BUS_DIMENSION_IDS as string[], 0, -180, 180, dimensional);
    pm.addMultidimensionalParameter(lfoParam(axis, 'hz'), WORLD, 0.01, 0.01, 100, { ...dimensional, scale: 'logarithmic' });
    pm.addMultidimensionalParameter(lfoParam(axis, 'depth'), WORLD, 1, 0, 1, dimensional);
    pm.addMultidimensionalParameter(lfoParam(axis, 'beats'), WORLD, 0, 0, 8, dimensional);
  }
  for (const name of [...TOGGLE_PARAMS, ...ENABLE_PARAMS]) pm.addMultidimensionalParameter(name, WORLD, 0, 0, 1, dimensional);
  for (const name of TOGGLE_PARAMS) pm.addMultidimensionalParameter(name, BUS_DIMENSION_IDS as string[], 0, 0, 1, dimensional);
  return pm as unknown as ParameterManager & SnapshotParams;
}

const set = (pm: SnapshotParams, name: string, dimensionId: string, value: number) =>
  pm.setDimensionValue(name, dimensionId, value, HAND.source, HAND.priority, { updateIntent: 'commit' });
const get = (pm: SnapshotParams, name: string, dimensionId: string) => pm.getDimensionValue(name, dimensionId);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => vi.useRealTimers());

/** Past the parameter manager's simultaneous-write window, so the next write is judged on its own. */
const settle = () => vi.advanceTimersByTime(100);

describe('capturing', () => {
  it('holds every axis, toggle and LFO bank value of all three bodies, and no sensor switch', () => {
    const pm = voice();
    set(pm, 'x', 'EW::II', 90);
    set(pm, 'z', 'star:I', -45);
    set(pm, toggleParam('y', 1), 'moon:II', 1);
    set(pm, lfoOnParam('x'), 'EW::I', 1);
    set(pm, sensorEnableParam('y'), 'EW::I', 1);
    const snapshot = capturePlayState(pm);
    expect(snapshot.version).toBe(SNAPSHOT_VERSION);
    expect(snapshot.dims['EW::II'].x).toBe(90);
    expect(snapshot.dims['star:I'].z).toBe(-45);
    expect(snapshot.dims['moon:II'][toggleParam('y', 1)]).toBe(1);
    expect(snapshot.dims['EW::I'][lfoOnParam('x')]).toBe(1);
    expect(snapshot.dims['EW::I']).not.toHaveProperty(sensorEnableParam('y'));
    expect(Object.keys(snapshot.dims).sort()).toEqual([...WORLD, ...BUS_DIMENSION_IDS].sort());
  });

  it('reads back only what a snapshot holds', () => {
    expect(normalizeSnapshot(null)).toBeNull();
    expect(normalizeSnapshot({ version: 99, dims: {} })).toBeNull();
    expect(normalizeSnapshot({ version: SNAPSHOT_VERSION, dims: { 'EW::I': { x: 10, volume: 3, y: 'up' }, junk: 4 } }))
      .toEqual({ version: SNAPSHOT_VERSION, dims: { 'EW::I': { x: 10 } } });
  });
});

describe('a jump', () => {
  it('puts the voice back where it was, whole', () => {
    const pm = voice();
    set(pm, 'x', 'EW::I', 120);
    set(pm, 'y', 'moon:I', -30);
    set(pm, toggleParam('z'), 'EW::III', 1);
    set(pm, hzOf('x'), 'EW::I', 4);
    const snapshot = capturePlayState(pm);
    set(pm, 'x', 'EW::I', -10);
    set(pm, 'y', 'moon:I', 60);
    set(pm, toggleParam('z'), 'EW::III', 0);
    set(pm, toggleParam('x'), 'star:II', 1);
    set(pm, hzOf('x'), 'EW::I', 9);
    // No settling: a jump lands over a hand's write of the same instant.
    expect(recallPlayState(pm, snapshot)).toMatchObject({ ok: true, gliding: 0 });
    expect(capturePlayState(pm)).toEqual(snapshot);
    expect(isGliding(pm)).toBe(false);
  });

  it('leaves alone an axis a sensor drives, and one whose LFO output it leaves on', () => {
    const pm = voice();
    set(pm, 'x', 'EW::I', 100);
    set(pm, 'y', 'EW::I', 100);
    set(pm, 'z', 'EW::I', 100);
    set(pm, lfoOnParam('y'), 'EW::I', 1);
    const snapshot = capturePlayState(pm);
    settle();
    for (const axis of AXES) set(pm, axis, 'EW::I', 5);
    set(pm, lfoOnParam('y'), 'EW::I', 0);
    set(pm, sensorEnableParam('x'), 'EW::I', 1);
    recallPlayState(pm, snapshot);
    expect(get(pm, 'x', 'EW::I')).toBe(5);
    expect(get(pm, 'y', 'EW::I')).toBe(5);
    expect(get(pm, lfoOnParam('y'), 'EW::I')).toBe(1);
    expect(get(pm, 'z', 'EW::I')).toBe(100);
    expect(get(pm, sensorEnableParam('x'), 'EW::I')).toBe(1);
  });

  it('recalls the LFO bank in every dimension: the bank follows each of them', () => {
    const pm = voice();
    pm.setActiveDimension('EW::I');
    set(pm, hzOf('x'), 'EW::I', 4);
    set(pm, hzOf('x'), 'EW::II', 4);
    set(pm, lfoParam('y', 'beats'), 'EW::III', 6);
    set(pm, lfoOnParam('x'), 'EW::II', 1);
    const snapshot = capturePlayState(pm);
    settle();
    set(pm, hzOf('x'), 'EW::I', 1);
    set(pm, hzOf('x'), 'EW::II', 1);
    set(pm, lfoParam('y', 'beats'), 'EW::III', 7);
    set(pm, lfoOnParam('x'), 'EW::II', 0);
    recallPlayState(pm, snapshot);
    expect(get(pm, hzOf('x'), 'EW::I')).toBe(4);
    expect(get(pm, hzOf('x'), 'EW::II')).toBe(4);
    expect(get(pm, lfoParam('y', 'beats'), 'EW::III')).toBe(6);
    expect(get(pm, lfoOnParam('x'), 'EW::II')).toBe(1);
  });

  it("lands an LFO's Beats rate at once in a glide: a pick from a list does not travel", () => {
    const pm = voice();
    set(pm, lfoParam('x', 'beats'), 'EW::I', 5);
    const snapshot = capturePlayState(pm);
    settle();
    set(pm, lfoParam('x', 'beats'), 'EW::I', 0);
    settle();
    expect(recallPlayState(pm, snapshot, { glideMs: 1000 })).toMatchObject({ ok: true, gliding: 0 });
    expect(get(pm, lfoParam('x', 'beats'), 'EW::I')).toBe(5);
  });

  it('never reads a dimension id off an object', () => {
    const hostile = JSON.parse('{"version":1,"dims":{"__proto__":{"x":5},"constructor":{"x":5}}}');
    expect(recallPlayState(voice(), hostile)).toMatchObject({ ok: true, written: 0 });
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('skips what the voice has no place for', () => {
    const pm = voice();
    const result = recallPlayState(pm, { version: SNAPSHOT_VERSION, dims: { 'EW::IX': { x: 10 }, 'moon:I': { x: 20, 'x-lfo-depth': 0.5 } } });
    expect(result).toEqual({ ok: true, written: 1, gliding: 0, refused: 0 });
    expect(get(pm, 'x', 'moon:I')).toBe(20);
  });

  it('never lands over a room\'s write or a load\'s reset of the same instant: those stay', () => {
    const pm = voice();
    set(pm, 'x', 'EW::I', 100);
    set(pm, 'y', 'EW::I', 100);
    const snapshot = capturePlayState(pm);
    settle();
    set(pm, 'x', 'EW::I', 0);
    set(pm, 'y', 'EW::I', 0);
    settle();
    // A room's remote write, at the top: it lands here as it lands on every other player's.
    pm.setDimensionValue('x', 'EW::I', 7, 'room', 0, { updateIntent: 'commit' });
    expect(recallPlayState(pm, snapshot)).toEqual({ ok: true, written: 1, gliding: 0, refused: 1 });
    expect(get(pm, 'x', 'EW::I')).toBe(7);
    expect(get(pm, 'y', 'EW::I')).toBe(100);
    settle();
    expect(get(pm, 'x', 'EW::I')).toBe(7);
    // And a room's write a moment after the recall lands over it.
    expect(pm.setDimensionValue('y', 'EW::I', 3, 'room', 0, { updateIntent: 'commit' })).not.toBe(false);
    expect(get(pm, 'y', 'EW::I')).toBe(3);
  });

  it('is refused whole when a room holds any of it', () => {
    const pm = voice();
    set(pm, 'x', 'EW::I', 100);
    set(pm, 'x', 'EW::II', 100);
    const snapshot = capturePlayState(pm);
    settle();
    set(pm, 'x', 'EW::I', 0);
    set(pm, 'x', 'EW::II', 0);
    pm.setWriteGate((name: string, source: unknown, dimensionId: string | null) => !(source === SNAPSHOT_SOURCE && name === 'x' && dimensionId === 'EW::II'));
    expect(recallPlayState(pm, snapshot)).toEqual({ ok: false, reason: 'notAllowed' });
    expect(get(pm, 'x', 'EW::I')).toBe(0);
    expect(recallPlayState(pm, 'nope')).toEqual({ ok: false, reason: 'notASnapshot' });
  });
});

describe('a glide and the room', () => {
  it('is refused whole when the room lets the recall land but not travel', () => {
    const pm = voice();
    set(pm, 'x', 'EW::I', 100);
    const snapshot = capturePlayState(pm);
    settle();
    set(pm, 'x', 'EW::I', 0);
    settle();
    pm.setWriteGate((_name: string, source: unknown) => source !== 'snapshot-glide');
    expect(recallPlayState(pm, snapshot, { glideMs: 1000 })).toEqual({ ok: false, reason: 'notAllowed' });
    expect(recallPlayState(pm, snapshot)).toMatchObject({ ok: true, written: 1 });
  });

  it('gives a value up to a room\'s write on the way, and keeps its tag while it travels', () => {
    const pm = voice();
    set(pm, 'x', 'EW::I', 100);
    set(pm, 'y', 'EW::I', 100);
    const snapshot = capturePlayState(pm);
    settle();
    set(pm, 'x', 'EW::I', 0);
    set(pm, 'y', 'EW::I', 0);
    settle();
    recallPlayState(pm, snapshot, { glideMs: 1000, tag: 7 });
    expect(glideTag(pm)).toBe(7);
    // A room's write of x lands between two frames, and stays.
    vi.advanceTimersByTime(40);
    pm.setDimensionValue('x', 'EW::I', 5, 'room', 0, { updateIntent: 'commit' });
    vi.advanceTimersByTime(2000);
    expect(get(pm, 'x', 'EW::I')).toBe(5);
    expect(get(pm, 'y', 'EW::I')).toBe(100);
    expect(glideTag(pm)).toBeUndefined();
  });
});

describe('a glide just after a hand', () => {
  it('still travels when its first frame falls in the hand\'s instant', () => {
    const pm = voice();
    set(pm, 'x', 'EW::I', 100);
    const snapshot = capturePlayState(pm);
    settle();
    set(pm, 'x', 'EW::I', 0);
    recallPlayState(pm, snapshot, { glideMs: 200 });
    vi.advanceTimersByTime(400);
    expect(get(pm, 'x', 'EW::I')).toBe(100);
  });
});

describe('standing at a snapshot', () => {
  it('compares only what a recall would write', () => {
    const pm = voice();
    pm.setActiveDimension('EW::I');
    set(pm, 'x', 'EW::I', 100);
    const snapshot = capturePlayState(pm);
    expect(standsAt(pm, snapshot)).toBe(true);
    settle();
    // An axis a sensor drives: a recall leaves it alone.
    set(pm, sensorEnableParam('y'), 'EW::I', 1);
    set(pm, 'y', 'EW::I', 40);
    expect(standsAt(pm, snapshot)).toBe(true);
    set(pm, 'x', 'EW::I', 5);
    expect(standsAt(pm, snapshot)).toBe(false);
    expect(standsAt(pm, 'nope')).toBe(false);
  });
});

describe('a glide', () => {
  it('yields to any other source, whatever its priority, and travels as a stream a room thins', async () => {
    const { isGeneratorSource } = await import('../../src/input/source/InputRouter');
    const pm = voice();
    set(pm, 'x', 'EW::I', 100);
    const snapshot = capturePlayState(pm);
    settle();
    set(pm, 'x', 'EW::I', 0);
    settle();
    const sources: unknown[] = [];
    pm.subscribe({ onParameterChanged: (_n: string, _v: number, _d: string, meta?: { sourceController: unknown; reason: string }) => { if (meta!.reason === 'value-change') sources.push(meta!.sourceController); } }, 'x', 1, 'EW::I');
    recallPlayState(pm, snapshot, { glideMs: 1000 });
    vi.advanceTimersByTime(200);
    expect(sources.length).toBeGreaterThan(3);
    expect(sources.every(isGeneratorSource)).toBe(true);
    // The assistant's write, far below a hand's priority, a few ms after a glide frame.
    vi.advanceTimersByTime(5);
    expect(pm.setDimensionValue('x', 'EW::I', -7, 'orchidea', 100, { updateIntent: 'commit' })).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(get(pm, 'x', 'EW::I')).toBe(-7);
    expect(isGliding(pm)).toBe(false);
  });

  function gliding() {
    const pm = voice();
    set(pm, 'x', 'EW::I', 100);
    set(pm, 'y', 'EW::I', -100);
    set(pm, toggleParam('x'), 'EW::I', 1);
    set(pm, hzOf('z'), 'EW::I', 16);
    const snapshot = capturePlayState(pm);
    settle();
    set(pm, 'x', 'EW::I', 0);
    set(pm, 'y', 'EW::I', 0);
    set(pm, toggleParam('x'), 'EW::I', 0);
    set(pm, hzOf('z'), 'EW::I', 1);
    settle();
    const result = recallPlayState(pm, snapshot, { glideMs: 1000 });
    return { pm, time: { advance: (ms: number) => vi.advanceTimersByTime(ms) }, result };
  }

  it('flips the switches at once and travels the rest over its time, a speed by ratio', () => {
    const { pm, time, result } = gliding();
    expect(result).toMatchObject({ ok: true, gliding: 3 });
    expect(get(pm, toggleParam('x'), 'EW::I')).toBe(1);
    expect(get(pm, 'x', 'EW::I')).toBe(0);
    time.advance(495);
    expect(get(pm, 'x', 'EW::I')).toBeCloseTo(49.5, 5);
    expect(get(pm, 'y', 'EW::I')).toBeCloseTo(-49.5, 5);
    expect(get(pm, hzOf('z'), 'EW::I')).toBeCloseTo(16 ** 0.495, 3);
    time.advance(5);
    time.advance(500);
    expect(get(pm, 'x', 'EW::I')).toBe(100);
    expect(get(pm, hzOf('z'), 'EW::I')).toBe(16);
    expect(isGliding(pm)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives up a value another source moves, and carries on with the rest', () => {
    const { pm, time } = gliding();
    time.advance(400);
    set(pm, 'x', 'EW::I', -20);
    time.advance(600);
    expect(get(pm, 'x', 'EW::I')).toBe(-20);
    expect(get(pm, 'y', 'EW::I')).toBe(-100);
    expect(isGliding(pm)).toBe(false);
  });

  it('ends where it stands when stopped, or when another recall starts', () => {
    const { pm, time } = gliding();
    time.advance(495);
    expect(stopGlide(pm)).toBe(true);
    time.advance(505);
    expect(get(pm, 'x', 'EW::I')).toBeCloseTo(49.5, 5);
    expect(stopGlide(pm)).toBe(false);

    const again = gliding();
    again.time.advance(500);
    const rest = capturePlayState(voice());
    recallPlayState(again.pm, rest);
    expect(isGliding(again.pm)).toBe(false);
    again.time.advance(500);
    expect(get(again.pm, 'x', 'EW::I')).toBe(0);
    expect(get(again.pm, toggleParam('x'), 'EW::I')).toBe(0);
  });
});
