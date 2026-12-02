import { describe, expect, it } from 'vitest';
import { valueFromText, type ModuleParam } from '../../../src/audio/modules/schema';

const float = { key: 'level', type: 'float', min: -60, max: 6 } as unknown as ModuleParam;
const int = { key: 'steps', type: 'int', min: 1, max: 32 } as unknown as ModuleParam;
const option = { key: 'shape', type: 'enum' } as unknown as ModuleParam;

describe('valueFromText', () => {
  it('reads a number a model wrote as text, signs and the typographic minus included', () => {
    expect(valueFromText(float, '-6')).toBe(-6);
    expect(valueFromText(float, '−6')).toBe(-6);
    expect(valueFromText(float, '+3')).toBe(3);
    expect(valueFromText(float, ' .5 ')).toBe(0.5);
  });

  it('makes it whole for a whole-number parameter', () => {
    expect(valueFromText(int, '2.6')).toBe(3);
  });

  it('leaves numbers, options, words and unknown parameters as they came', () => {
    expect(valueFromText(float, -6)).toBe(-6);
    expect(valueFromText(option, '2')).toBe('2');
    expect(valueFromText(float, '6 dB')).toBe('6 dB');
    expect(valueFromText(undefined, '3')).toBe('3');
  });
});
