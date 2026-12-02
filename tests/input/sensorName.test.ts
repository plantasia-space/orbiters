/**
 * The sensors are named as the Cosmic LFO is, by the dimension they are on: `1sX`, `2sY`.
 */
import { describe, expect, it } from 'vitest';
import { sensorName } from '../../src/input/enableParams';
import { WORLD_DIMENSION_KEYS } from '../../src/rack/constants';

describe('sensorName', () => {
  it("numbers a World dimension by its place, as the LFO's name does", () => {
    expect(WORLD_DIMENSION_KEYS.map((id) => sensorName(id, 'x'))).toEqual(['1sX', '2sX', '3sX']);
  });

  it("numbers a Moon's or the Star's dimension by its own numeral", () => {
    expect(sensorName('moon:II', 'y')).toBe('2sY');
    expect(sensorName('star:III', 'z')).toBe('3sZ');
  });

  it('reads a dimension not known yet as the first', () => {
    expect(sensorName(null, 'x')).toBe('1sX');
    expect(sensorName('default', 'z')).toBe('1sZ');
  });
});
