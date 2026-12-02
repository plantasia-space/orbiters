/**
 * The Phaser's Moon phases and the One Phaser's Trip to the Moon: within the picture budget (12 paths,
 * 120 items) in every state, at every width and phase; the words and readouts the design gives; the
 * moons fixed in place while their phases roll; a notch tick per real dip; the capsule landing at
 * ±30 % and staying put; and the screens' one frame rate, set by the graphics tier, with the fastest
 * drawn motion at fps / 8.
 */
import { describe, it, expect } from 'vitest';
import { moonsScene, notchesText, phaserScreen, phaserState, readoutsOf } from '../../../../src/audio/modules/audio-effects/phaser/v1/screen';
import { LAND, meliesScene, onePhaserScreen, phaseWord } from '../../../../src/audio/modules/audio-effects/one/phaser/v1/screen';
import phaserModule from '../../../../src/audio/modules/audio-effects/phaser/latest';
import { drawnPhase } from '../../../../src/audio/modules/screenKit';
import { GRAPHICS_PRESETS, pictureFrame, setActiveGraphicsPreset } from '../../../../src/config/performance';
import type { ParamValues } from '../../../../src/audio/modules/schema';
import { panelBank } from '../lfoBankFixture';

/** LFO 1 X free at 4 Hz, as a panel's context carries it. */
const AT4 = { lfoBank: panelBank({ '1x': { rateIn: 'hz', hz: 4 } }) };

/** A screen's scene as items: a frame function drawn at a One panel's width. */
const oneScene = (s: { scene?: unknown }) => (typeof s.scene === 'function' ? s.scene({ half: 1.05, unit: 115 }) : s.scene) as Record<string, unknown>[];


type Item = Record<string, unknown>;
/** Paths the screen merges its scene into (one per look) and its items: the picture budget. */
const budget = (scene: readonly Item[]) => ({
  items: scene.length,
  paths: new Set(scene.map((item) => JSON.stringify([item.ink, item.fill, item.w, item.op, item.fillOp, item.dash]))).size,
});
const DEFAULTS = Object.fromEntries(phaserModule.manifest.groups.flatMap((group) => group.params).map((param) => [param.key, param.default])) as ParamValues;
const WET = { ...DEFAULTS, mix: 50 };
const sceneOf = (values: ParamValues, ph = 0.2, half = 1.05) => moonsScene(phaserState(values, {}, ph), half) as unknown as Item[];
/** The notch ticks: accent strokes 1.6 wide across the horizon. */
const ticks = (scene: Item[]) => scene.filter((item) => item.ink === 'accent' && item.w === 1.6);

describe('Moon phases', () => {
  it('stays within 12 paths and 120 items at its busiest, at any width and phase', () => {
    const cases = [DEFAULTS, WET, { ...WET, notches: 3, feedback: 90, lowCut: 200 }, { ...WET, feedback: -95, notches: 3, depth: 100 },
      { ...DEFAULTS, mix: 100 }, { ...WET, lowCut: 1000 }, { ...WET, phase: 0 }, { ...WET, centre: 4000, depth: 100 }];
    for (const values of cases) {
      for (const half of [0.7, 1.05, 1.9]) {
        for (const ph of [0, 0.13, 0.25, 0.5, 0.77]) {
          const s = phaserState(values, {}, ph, ph > 0.5);
          const { items, paths } = budget(moonsScene(s, half) as never);
          expect(items, JSON.stringify({ values, half, ph })).toBeLessThanOrEqual(120);
          expect(paths, JSON.stringify({ values, half, ph })).toBeLessThanOrEqual(12);
        }
      }
    }
  });

  it('names the phaser as the design says', () => {
    expect(phaserScreen(DEFAULTS).stateLabel).toBe('Dry · 0 %');
    expect(phaserScreen(DEFAULTS).state).toBe('neutral');
    expect(phaserScreen(WET).stateLabel).toBe('Swirl');
    expect(phaserScreen({ ...WET, mix: 100 }).stateLabel).toBe('Vibe');
    expect(phaserScreen({ ...WET, feedback: -40 }).stateLabel).toBe('Hollow');
    expect(phaserScreen({ ...WET, feedback: 70 }).stateLabel).toBe('Ringing');
    expect(phaserScreen(WET, { context: AT4 }).stateLabel).toBe('Throb');
    // The LFO off: the notches stand still, the sweep reads no travel.
    expect(phaserState({ ...WET, lfoOn: 'off' }).cMin).toBe(phaserState({ ...WET, lfoOn: 'off' }).cMax);
    expect(phaserScreen(WET, { bypassed: true }).stateLabel).toBe('Bypassed');
  });

  it('reads Feedback (the number), then the sweep, its real rate when drawn slower, or the band kept dry', () => {
    expect(phaserScreen(WET).readouts).toEqual([{ label: 'Feedback', value: '40 %', tone: 'accent' }, { label: 'Sweep', value: '247 Hz–2.0 kHz' }]);
    expect(readoutsOf(phaserState(WET, AT4, 0.2, true))?.[1]).toEqual({ label: 'Rate 4.0 Hz', value: '247 Hz–2.0 kHz' });
    expect(phaserScreen({ ...WET, lowCut: 300 }).readouts?.[1]).toEqual({ label: 'Dry under', value: '300 Hz' });
    // The break frequency is held at 0.45·SR, as in the .dsp: Centre 4 kHz at Depth 100 % tops out at 21.6 kHz.
    expect(phaserScreen({ ...WET, centre: 4000, depth: 100 }).readouts?.[1]).toEqual({ label: 'Sweep', value: '500 Hz–22 kHz' });
    expect([notchesText(0), notchesText(3)]).toEqual(['1', '4']);
  });

  it('keeps the moons in place while their phases roll', () => {
    const rings = (scene: Item[]) => scene.filter((item) => item.close && (item.ink === 'fg' || item.ink === 'muted') && item.op === 0.8).map((item) => (item.pts as number[][])[0][0]);
    const a = rings(sceneOf(WET, 0.1));
    const b = rings(sceneOf(WET, 0.6));
    expect(a.length).toBe(9);
    expect(b).toEqual(a);
    const lit = (scene: Item[]) => JSON.stringify(scene.filter((item) => item.fill === 'accent' && item.fillOp === 0.85));
    expect(lit(sceneOf(WET, 0.1))).not.toBe(lit(sceneOf(WET, 0.6)));
  });

  it.each([[0, 1], [1, 2], [2, 3], [3, 4]])('at rest a notch tick under each dip: notches index %s, %s ticks', (notches, count) => {
    expect(ticks(sceneOf({ ...WET, depth: 0, feedback: 0, notches }))).toHaveLength(count);
  });

  it('draws no notch tick under the Low cut, the dashed line at the cut, and none at all when dry or at 100 %', () => {
    const all = ticks(sceneOf({ ...WET, depth: 0, feedback: 0, notches: 3 })).length;
    const cut = sceneOf({ ...WET, depth: 0, feedback: 0, notches: 3, lowCut: 300 });
    expect(ticks(cut).length).toBeLessThan(all);
    expect(cut.filter((item) => item.dash === '2 3')).toHaveLength(1);
    expect(ticks(sceneOf(DEFAULTS))).toEqual([]);
    expect(ticks(sceneOf({ ...DEFAULTS, mix: 100 }))).toEqual([]);
  });

  it('moves with the unit\'s own phase while it plays, and rests otherwise', () => {
    const scene = (options: Parameters<typeof phaserScreen>[1]) => JSON.stringify((phaserScreen(WET, options).scene as (f: { half: number }) => unknown)({ half: 1.05 }));
    expect(scene({ playing: true, readings: { lfo: 0.6 } })).not.toBe(scene({}));
    expect(scene({ playing: false, readings: { lfo: 0.6 } })).toBe(scene({}));
  });
});

describe('the screens\' one frame rate', () => {
  it('is set by the graphics tier: 15 / 24 / 30 fps, the fastest drawn motion fps / 8', () => {
    expect(['LOW', 'MID', 'HIGH'].map((key) => pictureFrame(GRAPHICS_PRESETS[key as 'LOW']))).toEqual([
      { fps: 15, ms: 67, ceilingHz: 1.875 }, { fps: 24, ms: 42, ceilingHz: 3 }, { fps: 30, ms: 33, ceilingHz: 3.75 },
    ]);
  });

  it('a picture follows the unit\'s phase up to the ceiling and runs its own clock at the ceiling above it, from where the phase was', () => {
    setActiveGraphicsPreset('LOW');
    const owner = {};
    expect(drawnPhase(owner, 1, 0.3, 10)).toEqual({ ph: 0.3, fast: false });
    // Above the ceiling: the unit's phase is ignored, the clock runs on at 1.875 Hz from 0.3.
    const first = drawnPhase(owner, 8, 0.9, 10.1);
    expect(first.fast).toBe(true);
    expect(first.ph).toBeCloseTo(0.3 + 0.1875, 9);
    const next = drawnPhase(owner, 8, 0.1, 10.2);
    expect(next.ph).toBeCloseTo(0.3 + 0.375, 9);
    // At rest, still.
    expect(drawnPhase(owner, 8, null, 11)).toEqual({ ph: null, fast: true });
    setActiveGraphicsPreset('HIGH');
    expect(drawnPhase({}, 3.5, 0.4, 0).fast).toBe(false);
    setActiveGraphicsPreset('MID');
  });

  it('back under the ceiling it catches up with the unit\'s phase going forward, within about a second, never jumping or running backwards; a stale clock starts from the unit\'s phase', () => {
    setActiveGraphicsPreset('LOW');
    const ceiling = 15 / 8;
    for (const [hz, start] of [[1, 0.5], [0.08, 0.5], [0.08, 0.05]]) {
      const owner = {};
      drawnPhase(owner, 8, 0.0, 0);
      drawnPhase(owner, 8, start, 0.1);               // fast: drawn 0.1875, the unit elsewhere
      let lfo = start;
      let drawn = 0.1875;
      let landed = -1;
      for (let i = 1; i <= 60; i++) {
        lfo = (lfo + hz * 0.05) % 1;
        const next = drawnPhase(owner, hz, lfo, 0.1 + i * 0.05).ph!;
        const step = (next - drawn + 1) % 1;
        expect(step, `hz ${hz}, frame ${i}`).toBeLessThanOrEqual((hz + 0.5 * ceiling) * 0.05 + 1e-9);
        drawn = next;
        if (landed < 0 && Math.abs(drawn - lfo) < 1e-9) landed = i * 0.05;
      }
      expect(landed, `hz ${hz}`).toBeGreaterThan(0);
      expect(landed, `hz ${hz}`).toBeLessThan(1.2);
    }
    const owner = {};
    drawnPhase(owner, 8, 0.3, 0);
    // A second away (stopped), it starts again from the unit's phase.
    expect(drawnPhase(owner, 8, 0.42, 1.5).ph).toBe(0.42);
    setActiveGraphicsPreset('MID');
  });
});

describe('A Trip to the Moon', () => {
  const AMOUNTS = [0, 5, 15, 29, 30, 55, 100, -5, -15, -30, -100];
  const capsule = (scene: Item[]) => scene.filter((item) => item.fill === 'bg');

  it('stays within 12 paths and 120 items', () => {
    for (const amount of AMOUNTS) {
      for (const body of ['world', 'moon'] as const) {
        for (const lfo of [0, 0.3, 0.71]) {
          const screen = onePhaserScreen({ amount }, { playing: true, readings: { level: 0.8, lfo }, context: { body } });
          const { items, paths } = budget(oneScene(screen));
          expect(items, JSON.stringify({ amount, body, lfo })).toBeLessThanOrEqual(120);
          expect(paths, JSON.stringify({ amount, body, lfo })).toBeLessThanOrEqual(12);
        }
      }
    }
  });

  it('names its sides Throb · Off · Swirl, and Send on a Moon', () => {
    expect([-30, 0, 25].map(phaseWord)).toEqual(['Throb', 'Off', 'Swirl']);
    expect(onePhaserScreen({ amount: 60 }, { context: { body: 'moon' } }).stateLabel).toBe('Send · Swirl');
    expect(onePhaserScreen({ amount: -60 }, { context: { body: 'moon' } }).stateLabel).toBe('Send · Throb');
    expect(onePhaserScreen({ amount: 0 }, { context: { body: 'moon' } }).stateLabel).toBe('Send · Off');
  });

  it('has no readouts: its one control is the number, Amount', () => {
    for (const amount of [-100, 0, 100]) expect(onePhaserScreen({ amount }).readouts).toEqual([]);
  });

  it('at 0 there is no capsule and the moon is still', () => {
    const screen = onePhaserScreen({ amount: 0 }, { playing: true, readings: { level: 0, lfo: 0.4 } });
    expect(screen.state).toBe('neutral');
    expect(capsule(oneScene(screen))).toEqual([]);
    expect(JSON.stringify(oneScene(screen))).toBe(JSON.stringify(oneScene(onePhaserScreen({ amount: 0 }))));
  });

  it('the capsule flies in along one line below 30 %, and from the landing it stays exactly where it is, on both sides', () => {
    const tipOf = (amount: number) => (capsule(meliesScene(amount, true, false, 0.2, false))[0].pts as number[][])[0];
    // In flight: closer to the eye as Amount grows, on one line.
    const [a, b, c] = [5, 15, 29].map(tipOf);
    const gap = (p: number[]) => Math.hypot(p[0] - 0.06, p[1] - 0.56);
    expect(gap(a)).toBeGreaterThan(gap(b));
    expect(gap(b)).toBeGreaterThan(gap(c));
    // Landed: the capsule and the socket round it the same at every Amount from 30 to 100 %, either side.
    const landed = (amount: number) => JSON.stringify(meliesScene(amount, true, false, 0.2, false).filter((item) => item.fill === 'bg' || (item.ink === 'fg' && item.w === 1.1 && item.close && (item.pts as unknown[]).length === 14)));
    const at30 = landed(LAND * 100);
    for (const amount of [55, 100, -30, -55, -100]) expect(landed(amount), `Amount ${amount}`).toBe(at30);
  });
});
