import { describe, it, expect } from 'vitest';
import { bodyTempo } from '../../src/sync/bodyTempo';

describe('bodyTempo', () => {
  it('takes the octave nearest the tempo playing', () => {
    // 0.01 Hz → 2.4 BPM raw; nearest octave to 120 is 153.6 (76.8 is further in octaves).
    expect(bodyTempo(0.01, 120)).toBe(153.6);
    expect(bodyTempo(0.01, 80)).toBe(76.8);
  });

  it('moves only by octaves, so a rate already on the tempo stays', () => {
    expect(bodyTempo(0.5, 120)).toBe(120);
    expect(bodyTempo(0.5, 60)).toBe(60);
  });

  it('refuses unusable input', () => {
    expect(bodyTempo(0, 120)).toBeNull();
    expect(bodyTempo(Number.NaN, 120)).toBeNull();
  });

  it("without a usable reference, keeps the body's own octave inside the range", () => {
    expect(bodyTempo(1, 0)).toBe(240);
    expect(bodyTempo(0.01, -5)).toBe(2.4);
  });
});
