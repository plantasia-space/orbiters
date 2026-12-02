// @vitest-environment node
/**
 * Write arbitration — the single "simultaneous window" rule.
 *
 * ParameterManager arbitrates every value write (flat param, active dimension, named dimension)
 * with ONE rule: a write landing within 50ms of the previous accepted write is "simultaneous",
 * and a simultaneous write only lands if it carries a higher priority (a lower number) than the
 * previous write, or comes from the same controller that wrote last. Outside the window every
 * write lands. These tests pin that rule on both the flat and the multidimensional paths so the
 * shared decision cannot drift per entry point.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ParameterManager } from '../../src/core/ParameterManager';

const DIMS = ['EW::I', 'EW::II', 'EW::III'];
const controllerA = { name: 'A' };
const controllerB = { name: 'B' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});

afterEach(() => {
  vi.useRealTimers();
});

function flatPM() {
  const pm = new ParameterManager();
  pm.addParameter('volume', 0.5, 0, 1, false, 'linear');
  return pm;
}

describe('flat parameter writes (setRawValue)', () => {
  it('accepts a same-controller write inside the 50ms window', () => {
    const pm = flatPM();
    pm.setRawValue('volume', 0.6, controllerA, 5);
    vi.advanceTimersByTime(10);
    pm.setRawValue('volume', 0.7, controllerA, 5);
    expect(pm.getRawValue('volume')).toBeCloseTo(0.7, 6);
  });

  it('rejects a lower-priority (higher number) write from another controller inside the window', () => {
    const pm = flatPM();
    pm.setRawValue('volume', 0.6, controllerA, 5);
    vi.advanceTimersByTime(10);
    pm.setRawValue('volume', 0.2, controllerB, 6);
    expect(pm.getRawValue('volume')).toBeCloseTo(0.6, 6);
  });

  it('rejects an equal-priority write from another controller inside the window', () => {
    const pm = flatPM();
    pm.setRawValue('volume', 0.6, controllerA, 5);
    vi.advanceTimersByTime(10);
    pm.setRawValue('volume', 0.2, controllerB, 5);
    expect(pm.getRawValue('volume')).toBeCloseTo(0.6, 6);
  });

  it('accepts a higher-priority (lower number) write from another controller inside the window', () => {
    const pm = flatPM();
    pm.setRawValue('volume', 0.6, controllerA, 5);
    vi.advanceTimersByTime(10);
    pm.setRawValue('volume', 0.2, controllerB, 1);
    expect(pm.getRawValue('volume')).toBeCloseTo(0.2, 6);
  });

  it('accepts any write once the window has passed', () => {
    const pm = flatPM();
    pm.setRawValue('volume', 0.6, controllerA, 1);
    vi.advanceTimersByTime(50);
    pm.setRawValue('volume', 0.2, controllerB, 9);
    expect(pm.getRawValue('volume')).toBeCloseTo(0.2, 6);
  });

  it('does not let a rejected write refresh the window state', () => {
    const pm = flatPM();
    pm.setRawValue('volume', 0.6, controllerA, 5);
    vi.advanceTimersByTime(40);
    pm.setRawValue('volume', 0.2, controllerB, 9); // rejected — must not claim the window
    vi.advanceTimersByTime(20); // 60ms after the ACCEPTED write
    pm.setRawValue('volume', 0.3, controllerB, 9);
    expect(pm.getRawValue('volume')).toBeCloseTo(0.3, 6);
  });
});

describe('dimension writes (setDimensionValue) share the same rule', () => {
  function dimPM() {
    const pm = new ParameterManager();
    pm.addMultidimensionalParameter('x', DIMS, 0, -180, 180, {});
    return pm;
  }

  it('accepts a same-controller write inside the window', () => {
    const pm = dimPM();
    pm.setDimensionValue('x', 'EW::I', 10, controllerA, 5);
    vi.advanceTimersByTime(10);
    pm.setDimensionValue('x', 'EW::I', 20, controllerA, 5);
    expect(pm.getDimensionValue('x', 'EW::I')).toBeCloseTo(20, 6);
  });

  it('rejects a lower-priority write from another controller inside the window', () => {
    const pm = dimPM();
    pm.setDimensionValue('x', 'EW::I', 10, controllerA, 5);
    vi.advanceTimersByTime(10);
    pm.setDimensionValue('x', 'EW::I', -40, controllerB, 6);
    expect(pm.getDimensionValue('x', 'EW::I')).toBeCloseTo(10, 6);
  });

  it('arbitrates per dimension — another dimension is a separate window', () => {
    const pm = dimPM();
    pm.setDimensionValue('x', 'EW::I', 10, controllerA, 1);
    vi.advanceTimersByTime(10);
    pm.setDimensionValue('x', 'EW::II', -40, controllerB, 9);
    expect(pm.getDimensionValue('x', 'EW::II')).toBeCloseTo(-40, 6);
  });
});

describe('a write says whether it was taken', () => {
  it('answers true when accepted — even unchanged — and false when gated or out-prioritised', () => {
    const manager = new ParameterManager();
    manager.addMultidimensionalParameter('s', ['d1'], 0, 0, 1, { isBidirectional: true });
    manager.addParameter('flat', 0, 0, 1, true, 'linear', (v) => v, (v) => v);
    const peer = { id: 'peer' };
    const hand = { id: 'hand' };

    expect(manager.setDimensionValue('s', 'd1', 1, peer, 0)).toBe(true);
    // Same instant, lower priority, already at 1: the value cannot tell this refusal apart.
    expect(manager.setDimensionValue('s', 'd1', 1, hand, 2, { notifyIfUnchanged: true })).toBe(false);
    expect(manager.setRawValue('flat', 1, hand, 2)).toBe(true);
    manager.setWriteGate(() => false);
    expect(manager.setRawValue('flat', 0, hand, 2)).toBe(false);
    expect(manager.setDimensionValue('missing', 'd1', 1, hand, 2)).toBe(false);
  });
});
