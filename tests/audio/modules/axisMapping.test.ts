import { describe, expect, it } from 'vitest';
import {
  NO_MAPPINGS,
  addMapping,
  drivenValue,
  fitToParam,
  keepSlots,
  mappingTravel,
  ownerOf,
  type AxisMapping,
} from '../../../src/audio/modules/axisMapping';
import type { NumberParam } from '../../../src/audio/modules/schema';

const cutoff: NumberParam = { key: 'cutoff', caption: 'Cutoff', type: 'float', min: 20, max: 20000, default: 1000, reactivity: 'live' } as NumberParam;
const bits: NumberParam = { key: 'bits', caption: 'Resolution', type: 'int', min: 1, max: 24, default: 8, step: 1, reactivity: 'live' } as NumberParam;

const map = (over: Partial<AxisMapping> = {}): AxisMapping => ({
  module: 's1', parameter: 'drive', min: 0, equilibrium: 10, max: 30, curveLow: 'lin', curveHigh: 'lin', ...over,
});

describe('drivenValue', () => {
  it('puts the parameter at min, equilibrium and max at −180°, 0° and +180°', () => {
    expect(drivenValue(map(), -180)).toBe(0);
    expect(drivenValue(map(), 0)).toBe(10);
    expect(drivenValue(map(), 180)).toBe(30);
    expect(drivenValue(map(), 90)).toBe(20);
  });

  it('bends each half by its own curve', () => {
    expect(drivenValue(map({ curveHigh: 'exp' }), 90)).toBe(15); // 10 + 20 × 0.5²
    expect(drivenValue(map({ curveHigh: 'log' }), 90)).toBeCloseTo(10 + 20 * Math.SQRT1_2);
    expect(drivenValue(map({ curveLow: 'exp' }), -90)).toBe(2.5); // 0 + 10 × 0.5²
  });

  it('inverts when min is above max, and never runs past the ends', () => {
    expect(drivenValue(map({ min: 30, max: 0, equilibrium: 15 }), 180)).toBe(0);
    expect(drivenValue(map(), 400)).toBe(30);
  });
});

describe('mappingTravel', () => {
  it('spans everything the axis sweeps through, the equilibrium included', () => {
    // 20 ← 0 → 80: at rest the parameter sits at 0, below both ends.
    expect(mappingTravel({ min: 20, equilibrium: 0, max: 80 })).toEqual([0, 80]);
    expect(mappingTravel({ min: -12, equilibrium: 0, max: -36 })).toEqual([-36, 0]);
    expect(mappingTravel({ min: 50, equilibrium: 100, max: 0 })).toEqual([0, 100]);
    expect(mappingTravel({ min: 2, equilibrium: 4, max: 8 })).toEqual([2, 8]);
  });
});

describe('fitToParam', () => {
  it('keeps a driven value inside the range and on the step', () => {
    expect(fitToParam(7.6, bits)).toBe(8);
    expect(fitToParam(40, bits)).toBe(24);
    expect(fitToParam(15.37, cutoff)).toBe(20);
  });
});

describe('mappings', () => {
  it('adds a parameter at its full range, equilibrium at its default, linear', () => {
    const next = addMapping(NO_MAPPINGS, 'x', 's1', cutoff);
    expect(next.x).toEqual([{ module: 's1', parameter: 'cutoff', min: 20, equilibrium: 1000, max: 20000, curveLow: 'lin', curveHigh: 'lin' }]);
    expect(ownerOf(next, 's1', 'cutoff')).toBe('x');
  });

  it('gives a parameter one owner: a second claim, or the same one again, changes nothing', () => {
    const once = addMapping(NO_MAPPINGS, 'x', 's1', cutoff);
    expect(addMapping(once, 'y', 's1', cutoff)).toBe(once);
    expect(addMapping(once, 'x', 's1', cutoff)).toBe(once);
    // The same parameter in another slot is another parameter.
    expect(addMapping(once, 'y', 's2', cutoff).y).toHaveLength(1);
  });

  it('drops mappings onto slots that left the chain', () => {
    const two = addMapping(addMapping(NO_MAPPINGS, 'x', 's1', cutoff), 'y', 's2', bits);
    const kept = keepSlots(two, new Set(['s2']));
    expect(kept.x).toEqual([]);
    expect(kept.y).toHaveLength(1);
    expect(keepSlots(two, new Set(['s1', 's2']))).toBe(two);
  });
});
