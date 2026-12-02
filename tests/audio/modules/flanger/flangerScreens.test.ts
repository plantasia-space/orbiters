/**
 * The Flanger's Ring station and the One Flanger's Jellyfish: within the picture budget (12 paths,
 * 120 items) in every state, at every width and phase; the words and readouts the design gives; the
 * bass cap where the low cut is; the crossing in Through-zero; the send on a Moon.
 */
import { describe, it, expect } from 'vitest';
import { flangeState, flangerScreen, peaks, stationScene } from '../../../../src/audio/modules/audio-effects/flanger/v1/screen';
import { flangeWord, oneFlangerScreen } from '../../../../src/audio/modules/audio-effects/one/flanger/v1/screen';
import flangerModule from '../../../../src/audio/modules/audio-effects/flanger/latest';
import { panelBank } from '../lfoBankFixture';
import type { ParamValues } from '../../../../src/audio/modules/schema';

/** A screen's scene as items: a frame function drawn at a One panel's width. */
const sceneOf = (s: { scene?: unknown }) => (typeof s.scene === 'function' ? s.scene({ half: 1.05, unit: 115 }) : s.scene) as Record<string, unknown>[];


/** Paths the screen merges its scene into (one per look) and its items: the picture budget. */
const budget = (scene: readonly Record<string, unknown>[]) => ({
  items: scene.length,
  paths: new Set(scene.map((item) => JSON.stringify([item.ink, item.fill, item.w, item.op, item.fillOp, item.dash]))).size,
});
const MOON = { mix: 100 };
const DEFAULTS = Object.fromEntries(flangerModule.manifest.groups.flatMap((group) => group.params).map((param) => [param.key, param.default]));

describe('the Ring station', () => {
  it('stays within 12 paths and 120 items at its busiest, at any width and phase', () => {
    const cases = [DEFAULTS, { ...DEFAULTS, lowCut: 300 }, MOON, { ...MOON, feedback: 85, time: 2, depth: 70 }, { ...MOON, feedback: -70 },
      { ...MOON, lowCut: 300 }, { ...MOON, lowCut: 1000, feedback: -95, time: 0.2, depth: 100 }, { ...MOON, mode: 'throughZero', time: 3, depth: 80 },
      { ...MOON, mode: 'throughZero', lowCut: 400, feedback: 95 }, { ...MOON, time: 5, depth: 100, phase: 180 }];
    for (const values of cases) {
      for (const half of [0.7, 1.05, 1.9]) {
        for (const ph of [0, 0.13, 0.25, 0.5, 0.77]) {
          const { items, paths } = budget(stationScene(values, half, ph).scene as never);
          expect(items, JSON.stringify({ values, half, ph })).toBeLessThanOrEqual(120);
          expect(paths, JSON.stringify({ values, half, ph })).toBeLessThanOrEqual(12);
        }
      }
    }
  });

  it('names the flange as the design says', () => {
    expect(flangerScreen(DEFAULTS).stateLabel).toBe('Dry · 0 %');
    expect(flangerScreen(DEFAULTS).state).toBe('neutral');
    expect(flangerScreen(MOON).stateLabel).toBe('Swirl');
    expect(flangerScreen({ ...MOON, feedback: 85 }).stateLabel).toBe('Jet');
    expect(flangerScreen({ ...MOON, feedback: -70 }).stateLabel).toBe('Hollow');
    expect(flangerScreen({ ...MOON, mode: 'throughZero' }).stateLabel).toBe('Through-zero');
    expect(flangerScreen(MOON, { bypassed: true }).stateLabel).toBe('Bypassed');
  });

  it('reads short, one-line readouts: Feedback (the number), then the sweep or the band kept dry', () => {
    expect(flangerScreen(MOON).readouts).toEqual([{ label: 'Feedback', value: '50 %', tone: 'accent' }, { label: 'Sweep', value: '0.60–2.40 ms' }]);
    expect(flangerScreen({ ...MOON, mode: 'throughZero' }).readouts?.[1]).toEqual({ label: 'Sweep', value: '±0.60 ms · 5 ms late' });
    expect(flangerScreen({ ...MOON, lowCut: 300 }).readouts?.[1]).toEqual({ label: 'Dry under', value: '300 Hz' });
  });

  it('at the crossing in Through-zero that side\'s spokes are gone; the other side keeps its own', () => {
    // The left read sits on the late dry where its sine crosses 0 (phase 0); at Phase 90° the right one
    // is at its furthest.
    const values = { ...MOON, mode: 'throughZero', time: 3, depth: 80 };
    const { crossing, scene } = stationScene(values, 1.05, 0);
    expect(crossing).toBe(true);
    const spokes = scene.filter((item) => item.ink === 'fg' && item.w === 1 && item.op === 0.8);
    const tipX = (item: (typeof spokes)[number]) => (item.pts as readonly (readonly [number, number])[])[1][0];
    expect(spokes.filter((item) => tipX(item) < 0)).toEqual([]);
    expect(spokes.filter((item) => tipX(item) > 0).length).toBeGreaterThan(0);
    expect(flangerScreen(values).stateLabel).toBe('Through-zero');
  });

  it('draws no spoke under the low cut, and the cap in their place', () => {
    const spokes = (values: ParamValues) => stationScene(values, 1.05, 0.2).scene.filter((item) => item.w === 1 && item.op === 0.8).length;
    const cap = (values: ParamValues) => stationScene(values, 1.05, 0.2).scene.filter((item) => item.w === 1.6).length;
    expect(cap(MOON)).toBe(0);
    expect(cap({ ...MOON, lowCut: 300 })).toBe(1);
    const s = flangeState({ ...MOON, lowCut: 1000 }, 0.2);
    const kept = [s.dL, s.dR].flatMap((d) => peaks(d, false)).filter((f) => f >= 1000).length;
    expect(spokes({ ...MOON, lowCut: 1000 })).toBe(kept);
    expect(spokes({ ...MOON, lowCut: 1000 })).toBeLessThan(spokes(MOON));
  });

  it('turns the hub with the unit\'s own phase while it plays, and rests otherwise', () => {
    const scene = (options: Parameters<typeof flangerScreen>[1]) => JSON.stringify((flangerScreen(MOON, options).scene as (f: { half: number }) => unknown)({ half: 1.05 }));
    expect(scene({ playing: true, readings: { lfo: 0.6 } })).not.toBe(scene({}));
    expect(scene({ playing: false, readings: { lfo: 0.6 } })).toBe(scene({}));
  });

  it('sweeps the line on the LFO it reads (its Shape at its Depth), stands at Time with it off, and draws nothing for a non-finite read instead of hanging', () => {
    const square = { lfoBank: panelBank({ '1x': { rateIn: 'hz', hz: 1, shape: 0.6 } }) };
    // A square a quarter cycle in: at its top, Time · 2^(2 · Depth).
    expect(flangeState({ ...MOON, depth: 50 }, 0.25, square).dL).toBeCloseTo(1.2 * 2, 6);
    expect(flangeState({ ...MOON, depth: 50, lfoOn: 'off' }, 0.25, square).dL).toBeCloseTo(1.2, 9);
    expect(peaks(Number.NaN, false)).toEqual([]);
    expect(() => flangerScreen(MOON, { playing: true, readings: { lfo: Number.NaN } })).not.toThrow();
  });
});

describe('the Jellyfish', () => {
  const AMOUNTS = [0, 10, 25, 50, 75, 100, -10, -40, -100];

  it('stays within 12 paths and 120 items', () => {
    for (const amount of AMOUNTS) {
      for (const body of ['world', 'moon'] as const) {
        for (const lfo of [0, 0.3, 0.71]) {
          const screen = oneFlangerScreen({ amount }, { playing: true, readings: { level: 0.8, lfo }, context: { body } });
          const { items, paths } = budget(sceneOf(screen));
          expect(items).toBeLessThanOrEqual(120);
          expect(paths).toBeLessThanOrEqual(12);
        }
      }
    }
  });

  it('names its sides Hollow · Off · Swirl · Jet, and Send on a Moon', () => {
    expect([-30, 0, 25, 50, 100].map(flangeWord)).toEqual(['Hollow', 'Off', 'Swirl', 'Jet', 'Jet']);
    expect(oneFlangerScreen({ amount: 60 }, { context: { body: 'moon' } }).stateLabel).toBe('Send · Jet');
    expect(oneFlangerScreen({ amount: 0 }, { context: { body: 'moon' } }).stateLabel).toBe('Send · Off');
  });

  it('has no readouts: its one control is the number, Amount', () => {
    for (const amount of [-100, 0, 100]) expect(oneFlangerScreen({ amount }).readouts).toEqual([]);
  });

  it('at 0 the bell is small, still and has no tendrils', () => {
    const screen = oneFlangerScreen({ amount: 0 }, { playing: true, readings: { level: 0, lfo: 0.4 } });
    expect(screen.state).toBe('neutral');
    expect((sceneOf(screen)).filter((item) => item.curve && !item.close)).toEqual([]);
  });
});
