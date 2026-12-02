import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TONALITY,
  SCALES,
  followTonality,
  normalizeTonality,
  tonalityIntervals,
} from '../../src/sync/tonality';

describe('tonality — the Orbiter\'s root and scale', () => {
  it('reads any input as a tonality: the root folded into an octave, an unknown scale as none', () => {
    expect(normalizeTonality({ root: 14, scale: 'minor' })).toEqual({ root: 2, scale: 'minor' });
    expect(normalizeTonality({ root: -1, scale: 'nope' })).toEqual({ root: 11, scale: null });
    expect(normalizeTonality(null)).toEqual(DEFAULT_TONALITY);
  });

  it('key sync takes the root, scale sync the scale, each on its own', () => {
    const own = { root: 0, scale: 'minor' as const };
    const source = { root: 7, scale: 'major' as const };
    expect(followTonality(own, source, { key: true, scale: true })).toEqual({ root: 7, scale: 'major' });
    expect(followTonality(own, source, { key: true, scale: false })).toEqual({ root: 7, scale: 'minor' });
    expect(followTonality(own, source, { key: false, scale: true })).toEqual({ root: 0, scale: 'major' });
    expect(followTonality(own, source, { key: false, scale: false })).toEqual(own);
    expect(followTonality(own, null, { key: true, scale: true })).toEqual(own);
  });

  it('a source with no scale sends only its key, whatever the mode', () => {
    const own = { root: 0, scale: 'minorPentatonic' as const };
    expect(followTonality(own, { root: 5, scale: null }, { key: true, scale: true })).toEqual({ root: 5, scale: 'minorPentatonic' });
  });

  it('gives Keys the scale as root + intervals, and nothing without a scale', () => {
    expect(tonalityIntervals({ root: 9, scale: 'minorPentatonic' })).toEqual({ root: 9, intervals: [0, 3, 5, 7, 10] });
    expect(tonalityIntervals({ root: 9, scale: null })).toBeNull();
  });
});

describe('the scale list', () => {
  it('holds each scale as ascending semitones inside one octave, starting on the root', () => {
    for (const intervals of Object.values(SCALES)) {
      expect(intervals[0]).toBe(0);
      expect([...intervals].sort((a, b) => a - b)).toEqual([...intervals]);
      expect(new Set(intervals).size).toBe(intervals.length);
      expect(Math.max(...intervals)).toBeLessThan(12);
    }
  });
});
