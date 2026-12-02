import { describe, expect, it } from 'vitest';

import {
  DEFAULT_LFO_VALUES,
  dimensionCount,
  effectiveInput,
  extractBodyRates,
  kickWrite,
  lfoAt,
  lfoHome,
  lfoName,
  lfoParam,
  lfosOf,
  octaveRange,
  parseLfoParam,
  rateHz,
  rateInWrites,
  rateInsOf,
  recordOfValues,
  valuesOfRecord,
} from '../../src/input/lfoBankModel';
import { LFO_RATES } from '../../src/sync/lfoClock';

describe('the LFO bank model', () => {
  it('names nine LFOs, each at home on its axis in its World dimension', () => {
    expect(lfoHome('2y')).toEqual({ axis: 'y', dimensionId: 'EW::II' });
    expect(lfoAt('z', 'EW::III')).toBe('3z');
    expect(lfoAt('x', 'moon:I')).toBeNull();
    expect(lfoName('2y')).toBe('2cY');
    expect(parseLfoParam(lfoParam('y', 'rate-in'))).toEqual({ axis: 'y', field: 'rate-in' });
    expect(parseLfoParam('y-cosmic-shape')).toBeNull();
  });

  it('runs on its Hz, a Beats rate folded into range, a body ×2 per octave, or Hz for a body the World lacks', () => {
    const tempo = { bpm: 174, beatsPerBar: 4 };
    expect(rateHz({ ...DEFAULT_LFO_VALUES, rateIn: 'hz', hz: 3 }, null, tempo)).toBe(3);
    const beats = (id: string) => LFO_RATES.findIndex((rate) => rate.id === id);
    expect(rateHz({ ...DEFAULT_LFO_VALUES, rateIn: 'beats', beats: beats('1 bar') }, null, tempo)).toBeCloseTo(174 / 60 / 4, 9);
    // 1/32 at 174 BPM asks 23.2 Hz: the same note an octave down, never clamped onto 21.
    expect(rateHz({ ...DEFAULT_LFO_VALUES, rateIn: 'beats', beats: beats('1/32') }, null, tempo)).toBeCloseTo(174 / 60 * 8 / 2, 9);
    expect(rateHz({ ...DEFAULT_LFO_VALUES, rateIn: 'beats', hz: 0.5 }, null, null)).toBe(0.5);
    expect(rateHz({ ...DEFAULT_LFO_VALUES, rateIn: 'mass', octave: -1 }, { mass: 0.5 }, null)).toBe(0.25);
    expect(rateHz({ ...DEFAULT_LFO_VALUES, rateIn: 'mass', hz: 0.7 }, { minimumCosmicLfo: 0.5 }, null)).toBe(0.7);
  });

  it('steps a body an octave at a time inside the range, and halves or doubles Hz', () => {
    expect(octaveRange(1)).toEqual({ lowest: -9, highest: 4 });
    expect(kickWrite({ ...DEFAULT_LFO_VALUES, rateIn: 'mass', octave: 4 }, 1, { mass: 1 })).toBeNull();
    expect(kickWrite({ ...DEFAULT_LFO_VALUES, rateIn: 'mass', octave: 4 }, -1, { mass: 1 })).toEqual({ field: 'octave', value: 3 });
    expect(kickWrite({ ...DEFAULT_LFO_VALUES, rateIn: 'hz', hz: 3 }, 1, null)).toEqual({ field: 'hz', value: 6 });
    // Past the top it would fold back onto the rate it is on: nothing to write.
    expect(kickWrite({ ...DEFAULT_LFO_VALUES, rateIn: 'hz', hz: 16 }, 1, null)).toBeNull();
    expect(kickWrite({ ...DEFAULT_LFO_VALUES, rateIn: 'beats' }, 1, null)).toBeNull();
  });

  it('picking Hz keeps the rate heard; picking a body starts at its own value', () => {
    expect(rateInWrites({ ...DEFAULT_LFO_VALUES, rateIn: 'mass', octave: 2 }, 'hz', 0.8)).toEqual([['hz', 0.8], ['rate-in', 0]]);
    expect(rateInWrites({ ...DEFAULT_LFO_VALUES, rateIn: 'mass', octave: 2 }, 'frequencyCpd', 0.8)).toEqual([['octave', 0], ['rate-in', 4]]);
    expect(rateInWrites({ ...DEFAULT_LFO_VALUES, rateIn: 'hz' }, 'beats', 0.8)).toEqual([['rate-in', 1]]);
  });

  it('offers the bodies the World carries, folded into range, and the whole list before it speaks', () => {
    expect(extractBodyRates({ frequencySources: { mass: 40, minimumCosmicLfo: 0, frequencyCpd: 'n/a' } })).toEqual({ mass: 20, minimumCosmicLfo: 0.001 });
    expect(extractBodyRates({ exoplanetData: { currentExoplanet: { minimum_cosmic_lfo: 0.002 } } })).toEqual({ minimumCosmicLfo: 0.002 });
    expect(extractBodyRates({})).toBeNull();
    expect(rateInsOf({ mass: 1 })).toEqual(['mass', 'hz', 'beats']);
    expect(rateInsOf(null)).toHaveLength(6);
  });

  it('stores a Beats rate by name, and reads a name it does not know as the default', () => {
    const values = { ...DEFAULT_LFO_VALUES, beats: 7 };
    expect(recordOfValues(values).beats).toBe('1/8D');
    expect(valuesOfRecord(recordOfValues(values))).toEqual(values);
    expect(valuesOfRecord({ ...recordOfValues(values), beats: '1/2T' }).beats).toBe(DEFAULT_LFO_VALUES.beats);
  });
});

describe('only the LFOs of the dimensions that exist', () => {
  it('offers dimension n\'s X Y Z for each dimension the World has', () => {
    expect(lfosOf(1)).toEqual(['1x', '1y', '1z']);
    expect(lfosOf(2)).toEqual(['1x', '1y', '1z', '2x', '2y', '2z']);
    expect(lfosOf(3)).toHaveLength(9);
    // None said is all of them; out of range is clamped.
    expect([dimensionCount(null), dimensionCount(0), dimensionCount(5), dimensionCount(2.2)]).toEqual([3, 1, 3, 2]);
  });

  it('a connection reads what it stores while that dimension exists, else its own place\'s, never rewritten', () => {
    expect(effectiveInput('3y', '1x', 3)).toBe('3y');
    expect(effectiveInput('3y', '1x', 2)).toBe('1x');
    expect(effectiveInput('3y', '2x', 2)).toBe('2x');
    expect(effectiveInput('1z', '3x', 1)).toBe('1z');
    // The count is the body with the most: a Moon's III on a World of one makes three, so the Moon
    // module there reads its own dimension's LFO; it never falls back onto another dimension's.
    expect(effectiveInput('3x', '3x', 3)).toBe('3x');
    expect(effectiveInput('2y', '3x', 3)).toBe('2y');
    // A place past the counted dimensions (its body's dimension switched off while its panel shows)
    // reads the same axis of the last one: always an LFO on offer.
    expect(effectiveInput('3x', '3x', 1)).toBe('1x');
    expect(effectiveInput('3z', '3y', 2)).toBe('2y');
    expect(lfosOf(2)).toContain(effectiveInput('3z', '3y', 2));
  });
});
