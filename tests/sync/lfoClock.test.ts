import { describe, it, expect } from 'vitest';
import { advance, cyclesAt, draw, edgeAt, foldHz, inRange, land, shapeAt, shapeStop, syncedAt, valueAt, worldHz } from '../../src/sync/lfoClock';

describe('the LFO clock', () => {
  it('counts an hour of a fast rate to the cycle', () => {
    const at = cyclesAt(7.25, 3600);
    expect(at.cycle).toBe((7.25 * 3600) % 65536);
    expect(at.phase).toBeCloseTo(0, 9);
    expect(cyclesAt(0.5, 1.5).phase).toBeCloseTo(0.75, 9);
  });

  it('syncs a cycle to n / d beats from beat 0', () => {
    const at = syncedAt(3, 4, 2.625);
    expect(at.cycle).toBe(3);
    expect(at.phase).toBeCloseTo(0.5, 9);
  });

  it('runs free at its rate, counting its own wraps', () => {
    const lfo = { phase: 0.9, cycle: 4 };
    advance(lfo, 2, 0.1);
    expect(lfo.phase).toBeCloseTo(0.1, 9);
    expect(lfo.cycle).toBe(5);
  });

  it('turning the rate bends its speed and never moves its phase', () => {
    const lfo = { phase: 0.3, cycle: 0 };
    advance(lfo, 1, 0.1);
    advance(lfo, 4, 0);
    expect(lfo.phase).toBeCloseTo(0.4, 9);
  });

  it('on a shared clock it is pulled onto the target and takes its count', () => {
    const lfo = land({ phase: 0, cycle: 0 }, { phase: 0.2, cycle: 9 });
    const target = { phase: 0.2, cycle: 9 };
    // The target sits 0.1 ahead: the phasor speeds up, never past 1.5× its speed, until it lands.
    lfo.phase = 0.1;
    for (let i = 0; i < 600; i += 1) {
      target.phase = (0.2 + (i + 1) / 60) % 1;
      target.cycle = 9 + Math.floor(0.2 + (i + 1) / 60);
      const before = lfo.phase;
      advance(lfo, 1, 1 / 60, target);
      const moved = (lfo.phase - before + 1) % 1;
      expect(moved).toBeLessThanOrEqual(1.5 / 60 + 1e-12);
    }
    expect(Math.abs(lfo.phase - target.phase)).toBeLessThan(1e-6);
    expect(lfo.cycle).toBe(target.cycle);
  });

  it('carries the count across a wrap the phasor and its target are on either side of', () => {
    const lfo = { phase: 0.99, cycle: 3 };
    advance(lfo, 0, 0, { phase: 0.01, cycle: 4 });
    expect(lfo.cycle).toBe(3);
  });

  it('draws the Shape knob\'s stops as the modules do, from 0 rising', () => {
    expect(shapeAt(shapeStop('sine'), 0)).toBe(0);
    expect(shapeAt(shapeStop('sine'), 0.25)).toBeCloseTo(1, 9);
    expect(shapeAt(shapeStop('triangle'), 0)).toBeCloseTo(0, 9);
    expect(shapeAt(shapeStop('triangle'), 0.25)).toBeCloseTo(1, 9);
    expect(shapeAt(shapeStop('rampUp'), 0)).toBe(-1);
    expect(shapeAt(shapeStop('rampDown'), 0)).toBe(1);
    expect(shapeAt(shapeStop('square'), 0.25)).toBe(1);
    expect(shapeAt(shapeStop('square'), 0.75)).toBe(-1);
    expect(shapeAt(shapeStop('random'), 0.3, 0, 0.75)).toBe(0.5);
  });

  it('between two stops the Shape is their blend', () => {
    const half = (shapeStop('triangle') + shapeStop('rampUp')) / 2;
    expect(shapeAt(half, 0.1)).toBeCloseTo((shapeAt(shapeStop('triangle'), 0.1) + shapeAt(shapeStop('rampUp'), 0.1)) / 2, 12);
  });

  it('no stop jumps: a square\'s edge, a ramp\'s drop and a random step take 4 ms', () => {
    const e = edgeAt(5); // 5 Hz: 4 ms is 0.02 of a cycle
    expect(e).toBeCloseTo(0.02, 12);
    // The square crosses zero in the middle of its edge and is flat outside it.
    expect(shapeAt(shapeStop('square'), 0, e)).toBeCloseTo(0, 12);
    expect(shapeAt(shapeStop('square'), e / 4, e)).toBeCloseTo(0.5, 12);
    expect(shapeAt(shapeStop('square'), e / 2, e)).toBeCloseTo(1, 12);
    // The ramp's drop: 1 where it starts, −1 at the cycle's end.
    expect(shapeAt(shapeStop('rampUp'), 1 - e, e)).toBeCloseTo(1, 9);
    expect(shapeAt(shapeStop('rampUp'), 1 - e / 2, e)).toBeCloseTo(0, 9);
    // Random glides from the last cycle's value to this one's over the edge.
    expect(shapeAt(shapeStop('random'), 0.3, e, 1, 0, e / 2)).toBeCloseTo(0, 12);
    expect(shapeAt(shapeStop('random'), 0.3, e, 1, 0, e)).toBeCloseTo(1, 12);
  });

  it('a random draw is a number in [0, 1), the same for the same room, slot and cycle', () => {
    const a = draw(77, 3, 12);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(1);
    expect(draw(77, 3, 12)).toBe(a);
    expect(draw(77, 3, 13)).not.toBe(a);
  });

  it('a value is the shape at phase + start times the amplitude, put in a range around its middle', () => {
    const value = valueAt({ hz: 1, shape: shapeStop('sine'), amplitude: 0.5, start: 0.25 }, { phase: 0, cycle: 0 });
    expect(value).toBeCloseTo(0.5, 9);
    expect(inRange(value, 0, 100)).toBeCloseTo(75, 9);
    expect(inRange(2, 0, 100)).toBe(100);
  });

  it('folds a rate by octaves into the range, never clamping it to a rate that is no octave of it', () => {
    expect(foldHz(5, 0.001, 21)).toBe(5);
    expect(foldHz(100, 0.001, 21)).toBe(12.5);
    expect(foldHz(-100, 0.001, 21)).toBe(12.5);
    expect(foldHz(0.0001, 0.001, 21)).toBeCloseTo(0.0016, 9);
    expect(foldHz(0, 0.001, 21)).toBeNull();
    expect(foldHz(Number.NaN, 0.001, 21)).toBeNull();
  });

  it('a World rate steps in octaves: ×½ and ×2 move it, folded at the ends', () => {
    expect(worldHz(3, 0, 0.05, 20)).toBe(3);
    expect(worldHz(3, 1, 0.05, 20)).toBe(6);
    expect(worldHz(3, -2, 0.05, 20)).toBe(0.75);
    // Past the top it folds back: 3 × 2^3 = 24 → 12.
    expect(worldHz(3, 3, 0.05, 20)).toBe(12);
  });
});
