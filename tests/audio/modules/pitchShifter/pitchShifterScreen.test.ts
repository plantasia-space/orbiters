/**
 * The Pitch shifter's Root & bloom, drawn for the landscape box: within the picture budget (12 paths, 120 items) in every state,
 * at every width and moment; up grows a flower above the ground, down a bulb below it; the words and
 * readouts the design gives; the send on a Moon.
 */
import { describe, it, expect } from 'vitest';
import { intervalName, pitchShifterScreen, rootScene, shiftState, spreadText } from '../../../../src/audio/modules/audio-effects/pitchShifter/v1/screen';
import pitchShifterModule from '../../../../src/audio/modules/audio-effects/pitchShifter/latest';
import type { ParamValues } from '../../../../src/audio/modules/schema';

type Item = Record<string, unknown> & { pts?: readonly (readonly [number, number])[]; c?: readonly [number, number] };
/**
 * Paths the screen merges its scene into and its items: the picture budget. One path per look, with
 * the screen's defaults filled in as it fills them (a heart, the numeral and the dial's hub are one).
 */
const budget = (scene: readonly Item[]) => ({
  items: scene.length,
  paths: new Set(scene.map(({ ink = 'fg', fill = 'none', w = 1, op, fillOp, dash }) =>
    JSON.stringify([ink, fill, w, op ?? (ink === 'muted' ? 0.4 : 1), fillOp ?? (fill === 'muted' ? 0.3 : 1), dash]))).size,
});
const DEFAULTS: ParamValues = Object.fromEntries(pitchShifterModule.manifest.groups.flatMap((group) => group.params).map((param) => [param.key, param.default]));
const scene = (values: ParamValues, half = 0.62, t: number | null = null) => rootScene(shiftState({ ...DEFAULTS, ...values }), half, t) as readonly Item[];
/** The copies' drawn points (the accent right of the frame's column), heights relative to the ground at 0.5. */
const accentYs = (items: readonly Item[], half = 0.62) => items.filter((item) => item.ink === 'accent' && item.pts)
  .flatMap((item) => item.pts!).filter(([x]) => x > -half + 0.4).map(([, y]) => y - 0.5);

describe('Root & bloom', () => {
  it('stays within 12 paths and 120 items at its busiest, at any width and moment', () => {
    const cases: ParamValues[] = [{}, { pitch: 7 }, { pitch: -12 }, { pitch: 24, feedback: 90, spread: 50, window: 10 }, { pitch: -24, feedback: 90, spread: 50, window: 10 },
      { pitch: 5, feedback: 60, spread: 12, window: 20 }, { pitch: -5, feedback: 60, window: 100 }, { fine: 12 }, { spread: 12 }, { pitch: 7, mix: 100 }, { pitch: 7, mix: 0 }];
    for (const values of cases) {
      for (const half of [0.62, 1.05, 1.9]) {
        for (const t of [null, 0, 0.13, 0.37, 1.2]) {
          const { items, paths } = budget(scene(values, half, t));
          expect(items, JSON.stringify({ values, half, t })).toBeLessThanOrEqual(120);
          expect(paths, JSON.stringify({ values, half, t })).toBeLessThanOrEqual(12);
        }
      }
    }
  });

  it('up grows above the ground, down roots below it; at 0 there is no copy', () => {
    expect(Math.min(...accentYs(scene({ pitch: 7 })))).toBeGreaterThanOrEqual(0);
    expect(Math.max(...accentYs(scene({ pitch: -12 })))).toBeLessThanOrEqual(0);
    expect(accentYs(scene({}))).toEqual([]);
    // Higher reaches further: +24 stands taller than +7.
    expect(Math.max(...accentYs(scene({ pitch: 24 })))).toBeGreaterThan(Math.max(...accentYs(scene({ pitch: 7 }))));
  });

  it('with Spread alone, Feedback adds shoots, each standing apart (a few cents sit at the sprout height)', () => {
    // The stems: open accent lines from the seed. Their tips, one per copy (two for the first: Spread).
    // At the narrowest play box with words (the tablet's: half 1.04, 102 px a plot height), between its
    // rails; a narrower one shows fewer shoots rather than overlapping ones or crossing the number.
    const tips = (values: ParamValues, half = 1.04, unit = 102) => new Set((rootScene(shiftState({ ...DEFAULTS, ...values }), half, null, unit) as readonly Item[])
      .filter((item) => item.ink === 'accent' && item.pts && !item.close && item.curve)
      .map((item) => item.pts![item.pts!.length - 1][0].toFixed(3)));
    expect(tips({ spread: 50 }).size).toBe(2);
    expect(tips({ spread: 50, feedback: 60 }).size).toBe(4);
    expect(tips({ spread: 50, feedback: 60 }, 0.75, 142).size).toBe(2);
  });

  it('holds still at rest and moves with the clock while playing', () => {
    expect(scene({ pitch: 7 }, 0.62, null)).toEqual(scene({ pitch: 7 }, 0.62, null));
    expect(scene({ pitch: 7 }, 0.62, 0.1)).not.toEqual(scene({ pitch: 7 }, 0.62, 0.4));
  });

  it('names the shift as the design says', () => {
    const label = (values: ParamValues, body?: 'world' | 'moon') => pitchShifterScreen({ ...DEFAULTS, ...values }, { context: { body } }).stateLabel;
    expect(label({})).toBe('Off');
    expect(label({}, 'moon')).toBe('Send · Off');
    expect(label({ pitch: 7 })).toBe('Up · 5th');
    expect(label({ pitch: -12 })).toBe('Down · octave');
    expect(label({ pitch: 19 })).toBe('Up · octave + 5th');
    expect(label({ fine: 12 })).toBe('Up · cents');
    expect(label({ fine: -12 })).toBe('Down · cents');
    expect(label({ spread: 10 })).toBe('Wide');
    expect(label({ pitch: 7, mix: 0 })).toBe('Dry · 0 %');
    expect(pitchShifterScreen({ ...DEFAULTS, pitch: 7 }, { bypassed: true }).stateLabel).toBe('Bypassed');
    expect(pitchShifterScreen(DEFAULTS).state).toBe('neutral');
    expect(pitchShifterScreen({ ...DEFAULTS, pitch: 7 }).state).toBe('engaged');
  });

  it('reads the interval and the ratio', () => {
    expect(pitchShifterScreen({ ...DEFAULTS, pitch: 7, fine: 12, spread: 8, feedback: 40 }).readouts).toEqual([
      { label: 'Pitch', value: '+7 st +12 ct', tone: 'accent' },
      { label: '', value: '×1.51 · spread ±8.0 ct · window 50 ms · feedback 40 %' },
    ]);
    expect(pitchShifterScreen(DEFAULTS, { context: { body: 'moon' } }).readouts?.[1]).toEqual({ label: '', value: 'the input as it is · window 50 ms' });
    expect(pitchShifterScreen(DEFAULTS).readouts?.[0]).toEqual({ label: 'Pitch', value: '0 st', tone: 'accent' });
  });

  it('names intervals in words, and reads Spread as either side', () => {
    expect([0, 7, -12, 19, -24, 1, 6].map(intervalName)).toEqual(['unison', '5th up', 'octave down', 'octave + 5th up', '2 octaves down', 'minor 2nd up', 'tritone up']);
    expect([0, 2.5, 12].map(spreadText)).toEqual(['Off', '±2.5 ct', '±12 ct']);
    expect(pitchShifterModule.sides.pitch(7)).toBe('5th up');
  });
});
