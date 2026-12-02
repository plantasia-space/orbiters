import { describe, it, expect } from 'vitest';
import { valueSources, glideBodySources, tapTempo } from '../../src/sync/keypadSources';
import { nearestOctave } from '../../src/sync/bodyTempo';

const bodies = [{ id: 'minimumCosmicLfo', label: 'Cosmic LFO', hz: 0.64 }];
const lengths = [{ label: '1/8', beats: 0.5 }, { label: '1 Bar', beats: 4 }];
const musical = { label: 'Musical' };
const at120 = 500; // ms per beat at 120 BPM

describe('nearestOctave', () => {
  it('moves by octaves to the one nearest', () => {
    expect(nearestOctave(1, 3)).toBe(4);
    expect(nearestOctave(10, 2.4)).toBe(2.5);
  });
  it('keeps the number as-is without a usable reference', () => {
    expect(nearestOctave(1562.5, 0)).toBe(1562.5);
  });
  it('folds into the range by octaves', () => {
    expect(nearestOctave(40000, 0, 0, 30000)).toBe(20000);
  });
  it('is null for an unusable number or a range with no positive number', () => {
    expect(nearestOctave(0, 1)).toBeNull();
    expect(nearestOctave(NaN, 1)).toBeNull();
    expect(nearestOctave(5, 1, -500, -10)).toBeNull();
  });
});

describe('valueSources', () => {
  it('a tempo offers the tap pad first, when asked; other units never', () => {
    const tap = { label: 'Tap', icon: 'time' };
    const s = valueSources({ unit: 'BPM', bodies, lengths, msPerBeat: at120, musical, tap });
    expect(s.map(x => x.id)).toEqual(['tap', 'minimumCosmicLfo']);
    expect(s[0].tap?.(500)).toBe(120);
    expect(valueSources({ unit: 'BPM', bodies, lengths, msPerBeat: at120, musical }).map(x => x.id)).toEqual(['minimumCosmicLfo']);
    expect(valueSources({ unit: 'ms', bodies, lengths, msPerBeat: at120, musical, tap }).some(x => x.id === 'tap')).toBe(false);
  });
  it('a tap gap gives its tempo, none for an unusable gap', () => {
    expect(tapTempo(250)).toBe(240);
    expect(tapTempo(0)).toBeNull();
    expect(tapTempo(NaN)).toBeNull();
  });

  it('a tempo gets the bodies only, no lengths', () => {
    const s = valueSources({ unit: 'BPM', bodies, lengths, msPerBeat: at120, musical });
    expect(s.map((x) => x.id)).toEqual(['minimumCosmicLfo']);
    expect(s[0].resolve!(120)).toBe(153.6);
    expect(s[0].stepFactor).toBe(2);
  });
  it('a tempo lands even when the typed number is 0, and stays in the parameter range', () => {
    const [s] = valueSources({ unit: 'BPM', bodies, lengths, msPerBeat: at120, musical });
    expect(s.resolve!(0)).toBe(153.6);
    const [narrow] = valueSources({ unit: 'BPM', bodies: [{ id: 'b', label: 'B', hz: 2.5 }], lengths, msPerBeat: at120, musical, min: 20, max: 300 });
    expect(narrow.resolve!(500)).toBe(300);
    const [far] = valueSources({ unit: 'BPM', bodies: [{ id: 'b', label: 'B', hz: 2.6 }], lengths, msPerBeat: at120, musical, min: 20, max: 300 });
    expect(far.resolve!(999)).toBe(156);
  });
  it('a time in ms gets the lengths at the tempo and the body period', () => {
    const s = valueSources({ unit: 'ms', bodies, lengths, msPerBeat: at120, musical });
    expect(s[0].options).toEqual([{ label: '1/8', value: 250 }, { label: '1 Bar', value: 2000 }]);
    expect(s[1].resolve!(1500)).toBe(1562.5);
  });
  it('a rate gets the inverse length and the body rate', () => {
    const s = valueSources({ unit: 'Hz', bodies, lengths, msPerBeat: at120, musical });
    expect(s[0].options![0]).toEqual({ label: '1/8', value: 4 });
    expect(s[1].resolve!(2)).toBe(2.56);
  });
  it('leaves out lengths outside the range, and lengths without a tempo', () => {
    expect(valueSources({ unit: 'ms', bodies: [], lengths, msPerBeat: at120, musical, max: 1000 })[0].options)
      .toEqual([{ label: '1/8', value: 250 }]);
    expect(valueSources({ unit: 'ms', bodies: [], lengths, msPerBeat: null, musical })).toEqual([]);
  });
  it('dB, degrees, no unit and inherited names get no source', () => {
    for (const unit of ['dB', '°', '%', null, 'constructor', 'toString']) {
      expect(valueSources({ unit, bodies, lengths, msPerBeat: at120, musical })).toEqual([]);
    }
  });
});

describe('glideBodySources', () => {
  it('is the body period near the glide set, within the glide range', () => {
    const [s] = glideBodySources(bodies, 30000);
    expect(s.resolve!(0)).toBe(1562.5);
    expect(s.resolve!(5000)).toBe(6250);
    expect(s.resolve!(1e6)).toBe(25000);
  });
  it('skips a body without a rate', () => {
    expect(glideBodySources([{ id: 'x', label: 'X', hz: 0 }], 30000)).toEqual([]);
  });
});
