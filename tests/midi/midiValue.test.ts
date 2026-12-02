/**
 * A control position in the shape its control keeps: a knob's `{ value, normalized }`, a switch's
 * boolean, a param's number, and a raw value off an element's own range.
 */
import { describe, it, expect } from 'vitest';
import { elementRawValue, scopedStateValue } from '../../src/input/midi/engine/value';

const input = { rawValue: 40, normalizedValue: 0.4, boolValue: true };

describe('scoped state', () => {
  it('keeps each control in its own shape', () => {
    expect(scopedStateValue({ componentType: 'knob', defaultValue: { value: 0 } }, input, 7)).toEqual({ value: 40, normalized: 0.4, _timestamp: 7 });
    expect(scopedStateValue({ componentType: 'switch', defaultValue: false }, input)).toBe(true);
    expect(scopedStateValue({ componentType: 'toggle' }, { ...input, boolValue: false })).toBe(false);
    expect(scopedStateValue({ componentType: 'param', defaultValue: 0 }, input)).toBe(40);
    expect(scopedStateValue({ defaultValue: [1, 2] }, input)).toEqual([1, 2]);
    expect(scopedStateValue({ defaultValue: { mode: 'a', normalized: 0 } }, input, 7)).toEqual({ mode: 'a', value: 40, normalized: 0.4, _timestamp: 7 });
    expect(scopedStateValue(null, input)).toBeUndefined();
    // A template that is an array carrying a value is a knob's shape, as it always was.
    expect(scopedStateValue({ defaultValue: Object.assign([1, 2], { value: 0 }) }, input, 7)).toEqual({ value: 40, normalized: 0.4, _timestamp: 7 });
  });

  it('never stores a value that is not a number where a number belongs', () => {
    expect(scopedStateValue({ componentType: 'param', defaultValue: 0 }, { ...input, rawValue: NaN })).toBe(0);
    expect(scopedStateValue({ componentType: 'knob' }, { ...input, rawValue: NaN, normalizedValue: NaN }, 1)).toEqual({ value: 0, normalized: 0, _timestamp: 1 });
  });
});

describe('an element without a range in its descriptor', () => {
  it('reads across its own range, else what it holds, else the position', () => {
    expect(elementRawValue({ min: 10, max: 20 }, 0.5)).toBe(15);
    expect(elementRawValue({ getAttribute: (n: string) => (n === 'min' ? '0' : '4') }, 0.25)).toBe(1);
    expect(elementRawValue({ value: 3 }, 0.5)).toBe(3);
    expect(elementRawValue({ value: '2' }, 0.5)).toBe(2);
    expect(elementRawValue(null, 0.5)).toBe(0.5);
  });
});
