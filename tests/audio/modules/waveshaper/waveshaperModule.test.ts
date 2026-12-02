/**
 * The Waveshaper as a module: a valid effect in the catalog that loads as a bypass, carries the
 * harmonics alone on a Moon, and reads its values and words as the design gives them; and Flytrap:
 * the traps open with the weights, the flies come Amount % of the time, one stream per unit, eaten
 * once their trap shuts, never jumping while Amount turns, all within the picture's budget.
 */
import { describe, it, expect } from 'vitest';
import waveshaperModule from '../../../../src/audio/modules/audio-effects/waveshaper/latest';
import {
  breathOf, evenOddText, flytrapScene, readoutsOf, rosetteAt, shapeState, waveshaperScreen, weights, wordOf,
} from '../../../../src/audio/modules/audio-effects/waveshaper/v1/screen';
import { validateDefinition, type NumberParam, type ParamValues } from '../../../../src/audio/modules/schema';
import { moonParams } from '../../../../src/audio/modules/sections';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { MODULE_DOCS } from '../../../../src/audio/modules/docsLinks';
import { VISIBLE, VISIT, flyStream, visitAt } from '../../../../src/audio/modules/screenKit';

const { manifest } = waveshaperModule;
const params = manifest.groups.flatMap((group) => group.params) as NumberParam[];
const DEFAULTS: ParamValues = Object.fromEntries(params.map((param) => [param.key, param.default]));
const param = (key: string) => params.find((p) => p.key === key)!;

/** Paths the screen merges its scene into (one per look) and its items: the picture budget. */
const budget = (scene: readonly Record<string, unknown>[]) => ({
  items: scene.length,
  paths: new Set(scene.map((item) => JSON.stringify([item.ink, item.fill, item.w, item.op, item.fillOp, item.dash]))).size,
});
/** The flies drawn in a scene: their dots. */
const fliesIn = (scene: readonly Record<string, unknown>[]) => scene.filter((item) => item.r === 2.2);

/** Runs a picture's stream on a 10 fps clock for `seconds`, returning the scenes. */
function run(values: ParamValues, seconds: number, owner: object = {}, each?: (t: number) => ParamValues) {
  const scenes: ReturnType<typeof flytrapScene>[] = [];
  for (let i = 0; i <= seconds * 10; i++) {
    const t = 100 + i / 10;
    const s = shapeState(each ? each(t) : values);
    const flies = flyStream(owner, t, s.heard, (busy) => [2, 3, 4, 5, 6, 7, 8].filter((n) => s.show[n] >= 0.03)
      .sort((a, b) => s.show[b] - s.show[a] || a - b).find((n) => !busy.has(n)) ?? null);
    scenes.push(flytrapScene(s, 1.05, t, 1, flies));
  }
  return scenes;
}

describe('the Waveshaper module', () => {
  it('is a valid effect in the catalog, with a docs page', () => {
    expect(JSON.stringify(validateDefinition(waveshaperModule).errors)).toBe('[]');
    expect(MODULE_CATALOG.get('ps.waveshaper')?.kind).toBe('effect');
    expect(MODULE_DOCS['ps.waveshaper']).toBe('waveshaper');
    expect(waveshaperModule.readings).toEqual(['level', 'clock']);
  });

  it('loads as a bypass at Amount 0 %; the standard output, Dry/wet at 100 % and Level; on a Moon the input drops out as the harmonics come in', () => {
    expect(DEFAULTS).toEqual({ amount: 0, height: 50, evenOdd: 0, mix: 100, trim: 0 });
    expect(manifest.groups[1].params.map((p) => p.key)).toEqual(['mix', 'trim']);
    // Already fully wet: a Moon changes nothing but the context's wetOnly.
    expect(moonParams(manifest)).toEqual({});
    expect(manifest.context).toEqual([{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }]);
    expect(manifest).toMatchObject({ scene: 'grit', wetExport: false, label: null, type: 'Waveshaper' });
    expect(manifest.dsp?.controls).toEqual({ amount: 'amount', height: 'height', evenOdd: 'evenOdd', mix: 'mix', trim: 'trim' });
  });

  it('every parameter has a tooltip; the default mappings rest on the defaults (Dry/wet on dry, its neutral), Even/odd leaning even', () => {
    for (const p of params) {
      expect(p.description, p.key).toBeTruthy();
      expect(p.mapping?.equilibrium, p.key).toBe(p.key === 'mix' ? 0 : p.default);
    }
    expect(param('amount').mapping).toMatchObject({ min: 30, max: 100 });
    expect(param('height').mapping).toMatchObject({ min: 20, max: 90 });
    expect(param('evenOdd').mapping).toMatchObject({ min: -40, max: 70 });
    expect(param('evenOdd').knob).toMatchObject({ origin: 'center', marks: [0] });
  });

  it('reads its values as the design does, the unit after the value', () => {
    expect([-100, -99.7, -30, 0, 0.4, 30, 99.7, 100].map(evenOddText)).toEqual(['Odd', 'Odd', '−30 %', 'Both', 'Both', '+30 %', 'Even', 'Even']);
    expect(waveshaperModule.formats.amount(60)).toBe('60 %');
  });
});

describe('the weights', () => {
  it('sum to 1; Height 100 % is seven equal, Height 0 an equal 2nd and 3rd, Even/odd one family', () => {
    const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));
    for (const [h, e] of [[0, 0], [50, 0], [100, 100], [30, -60]]) expect(weights(h, e).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    near(weights(100, 0).slice(2), Array(7).fill(1 / 7));
    near(weights(0, 0).slice(2), [0.5, 0.5, 0, 0, 0, 0, 0]);
    near(weights(100, 100).slice(2), [0.25, 0, 0.25, 0, 0.25, 0, 0.25]);
    near(weights(100, -100).slice(2), [0, 1 / 3, 0, 1 / 3, 0, 1 / 3, 0]);
  });
});

describe('Flytrap', () => {
  it('names the shape and reads the harmonics', () => {
    const word = (values: ParamValues) => wordOf(shapeState({ ...DEFAULTS, ...values }));
    expect(word({})).toBe('Off · 0 %');
    expect(word({ amount: 60, mix: 0 })).toBe('Dry · 0 %');
    expect([word({ amount: 50 }), word({ amount: 50, evenOdd: 40 }), word({ amount: 50, evenOdd: -40 }), word({ amount: 50, height: 70 }), word({ amount: 50, height: 25 })])
      .toEqual(['Rich', 'Warm', 'Hollow', 'Bright', 'Round']);
    expect(readoutsOf(shapeState(DEFAULTS))).toEqual([{ label: 'Harmonics', value: 'None' }, { label: '', value: 'Even 52 % · odd 48 %' }]);
    expect(readoutsOf(shapeState({ ...DEFAULTS, amount: 60 }))?.[0]).toEqual({ label: 'Harmonics', value: '2nd – 8th', tone: 'accent' });
    expect(readoutsOf(shapeState({ ...DEFAULTS, amount: 60, height: 0 }))?.[0].value).toBe('2nd – 3rd');
    expect(readoutsOf(shapeState({ ...DEFAULTS, amount: 60, height: 0, evenOdd: 100 }))).toEqual([
      { label: 'Harmonics', value: '2nd', tone: 'accent' }, { label: '', value: 'Even only' },
    ]);
    expect(readoutsOf(shapeState({ ...DEFAULTS, amount: 60, evenOdd: -100 }))?.[1].value).toBe('Odd only');
    const screen = waveshaperScreen(DEFAULTS);
    expect([screen.label, screen.state, screen.stateLabel]).toEqual(['Harmonics', 'neutral', 'Off · 0 %']);
    expect(waveshaperScreen({ ...DEFAULTS, amount: 60 }, { bypassed: true }).stateLabel).toBe('Bypassed');
  });

  it('at Amount 0 shuts every trap and mutes the picture; Amount opens them, Even/odd one side', () => {
    const lobes = (values: ParamValues) => flytrapScene(shapeState({ ...DEFAULTS, ...values }), 1.05, null).filter((item) => item.close && item.w === 1.3);
    expect(lobes({}).every((item) => item.ink === 'muted')).toBe(true);
    expect(lobes({ amount: 60 }).every((item) => item.ink === 'accent')).toBe(true);
    // A little Amount lights the heard traps, barely open: the picture agrees with the readout.
    expect(lobes({ amount: 2 }).every((item) => item.ink === 'accent')).toBe(true);
    // Dry/wet 0: nothing heard, the traps shut too.
    expect(lobes({ amount: 60, mix: 0 }).every((item) => item.ink === 'muted')).toBe(true);
    // Even only: the odd traps (3rd, 5th, 7th: the 2nd, 4th and 6th drawn) stay shut and muted.
    const even = lobes({ amount: 60, evenOdd: 100 });
    expect(even.filter((item) => item.ink === 'muted')).toHaveLength(6);
  });

  it('fills the landscape box: about 0.7 of the height, room on the right, clear of the numeral, at any box width', () => {
    for (const half of [0.7, 0.75, 1.05, 1.33, 1.5, 1.9]) {
      const scene = flytrapScene(shapeState({ ...DEFAULTS, amount: 100, height: 100 }), half, null);
      // The plant: the leaves (1.2) and the traps (1.3, the teeth 1 at 0.85).
      const pts = scene.filter((item) => item.w === 1.2 || item.w === 1.3 || item.op === 0.85).flatMap((item) => item.pts!);
      const label = `half ${half}: k ${rosetteAt(half).k.toFixed(2)}`;
      expect(Math.max(...pts.map((p) => p[0])), label).toBeLessThanOrEqual(half - 0.1);
      // Between the corner words (about 0.08 and 0.92), and as tall as the box allows from half 1.05 on.
      expect(Math.max(...pts.map((p) => p[1])), label).toBeLessThanOrEqual(0.92);
      expect(Math.min(...pts.map((p) => p[1])), label).toBeGreaterThanOrEqual(0.08);
      const span = Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]));
      expect(span, label).toBeGreaterThanOrEqual(half >= 1.05 ? 0.6 : 0.45);
      // It does not stretch with the width.
      if (half >= 1.05) expect(rosetteAt(half).k, label).toBe(rosetteAt(1.05).k);
      // The ground and its tufts inside the picture.
      expect(Math.max(...scene.filter((item) => item.w === 1 && item.op === 0.7).flatMap((item) => item.pts!.map((p) => p[0]))), label).toBeLessThanOrEqual(half);
      // The number (its cells: the filled rects) in the left rail: the plant may run under the rail, never into the number.
      const cells = scene.filter((item) => item.rect).map((item) => item.rect!);
      const [x0, y0, x1, y1] = [Math.min(...cells.map((r) => r[0])), Math.min(...cells.map((r) => r[1])), Math.max(...cells.map((r) => r[2])), Math.max(...cells.map((r) => r[3]))];
      expect(pts.filter((p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1), label).toEqual([]);
    }
  });

  it('stays within 12 paths and 90 items at its busiest, at any width and time', () => {
    const cases: ParamValues[] = [DEFAULTS, { ...DEFAULTS, amount: 100 }, { ...DEFAULTS, amount: 100, height: 100 }, { ...DEFAULTS, amount: 20, evenOdd: -100 }, { ...DEFAULTS, amount: 100, height: 0, evenOdd: 100 }];
    for (const values of cases) {
      for (const scene of run(values, 30)) {
        const { items, paths } = budget(scene as never);
        expect(items).toBeLessThanOrEqual(90);
        expect(paths).toBeLessThanOrEqual(12);
      }
      for (const half of [0.7, 1.9]) {
        const { items, paths } = budget(flytrapScene(shapeState(values), half, null) as never);
        expect(items).toBeLessThanOrEqual(90);
        expect(paths).toBeLessThanOrEqual(12);
      }
    }
  });

  it('has a fly in the picture Amount % of the time, never two at once; Height 0 tops out at two traps\' pace', () => {
    for (const amount of [10, 20, 45, 70, 100]) {
      const scenes = run({ ...DEFAULTS, amount }, 600);
      const shown = scenes.filter((scene) => fliesIn(scene).length > 0).length / scenes.length;
      expect(Math.abs(shown * 100 - amount), `Amount ${amount}: ${(shown * 100).toFixed(1)} %`).toBeLessThan(amount * 0.08 + 1);
      expect(Math.max(...scenes.map((scene) => fliesIn(scene).length))).toBeLessThanOrEqual(1);
    }
    const two = run({ ...DEFAULTS, amount: 100, height: 0 }, 600);
    const shown = two.filter((scene) => fliesIn(scene).length > 0).length / two.length;
    expect(shown).toBeGreaterThan(0.6);
    expect(shown).toBeLessThan(0.72);
  }, 30_000);

  it('eats the fly: once its trap has shut on it, it is never drawn again', () => {
    expect(visitAt(2.3)?.eaten).toBe(false);
    expect(visitAt(2.7)?.eaten).toBe(true);
    expect(visitAt(VISIT + 0.1)).toBeNull();
    // Drawn for VISIBLE: from its first frame to its last, never longer.
    const scenes = run({ ...DEFAULTS, amount: 20 }, 120);
    let run1 = 0;
    let longest = 0;
    for (const scene of scenes) {
      run1 = fliesIn(scene).length ? run1 + 1 : 0;
      longest = Math.max(longest, run1);
    }
    expect(longest / 10).toBeLessThanOrEqual(VISIBLE + 0.1);
    expect(longest).toBeGreaterThan(0);
  });

  it('turning Amount only moves the next send: a drawn fly never jumps', () => {
    const scenes = run(DEFAULTS, 120, {}, (t) => ({ ...DEFAULTS, amount: 10 + 90 * Math.abs(Math.sin(t)) }));
    let last: readonly number[] | null = null;
    let worst = 0;
    for (const scene of scenes) {
      const dot = fliesIn(scene)[0]?.c as readonly number[] | undefined;
      if (dot && last) worst = Math.max(worst, Math.hypot(dot[0] - last[0], dot[1] - last[1]));
      last = dot ?? null;
    }
    // One 10 fps frame of its 1.4 s flight across the screen is under 0.2 plot units.
    expect(worst).toBeLessThan(0.2);
  });

  it('keeps one stream per unit; a clock that steps back starts it again, a pause shifts it', () => {
    const a = {};
    const b = {};
    const pickAny = () => 2;
    expect(flyStream(a, 10, 1, pickAny)).toEqual([]);
    expect(flyStream(a, 10.6, 1, pickAny)).toHaveLength(1);
    expect(flyStream(b, 10.6, 1, pickAny)).toHaveLength(0);
    const before = flyStream(a, 11, 1, pickAny)[0].start;
    // A pause of 20 s: the fly is where it was.
    expect(flyStream(a, 31, 1, pickAny)[0].start).toBeCloseTo(before + 20, 9);
    // The clock back to 2 s (a new voice): a fresh stream.
    expect(flyStream(a, 2, 1, pickAny)).toEqual([]);
  });

  it('is still at rest: no fly, the traps at their own opening', () => {
    const values = { ...DEFAULTS, amount: 60 };
    expect(JSON.stringify(waveshaperScreen(values).scene)).toBe(JSON.stringify(waveshaperScreen(values).scene));
    const rest = (waveshaperScreen(values).scene as (f: { half: number }) => readonly Record<string, unknown>[])({ half: 1.05 });
    expect(fliesIn(rest)).toHaveLength(0);
    // The picture, then the Dry/wet meter.
    const picture = flytrapScene(shapeState(values), 1.05, null);
    expect(JSON.stringify(rest.slice(0, picture.length))).toBe(JSON.stringify(picture));
    expect([breathOf(0), breathOf(1)]).toEqual([0.82, 1]);
  });
});

describe('Flytrap in a running panel', () => {
  it('sends flies from the readings: the clock while playing, gated by the level', () => {
    const values = { ...DEFAULTS, amount: 60 };
    const context = {};
    let seen = 0;
    for (let i = 0; i < 200; i++) {
      const screen = waveshaperScreen(values, { playing: true, context, readings: { level: 0.3, clock: 50 + i / 10 } });
      seen += fliesIn((screen.scene as (f: { half: number }) => readonly Record<string, unknown>[])({ half: 1.05 })).length;
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe('Flytrap between notes', () => {
  it('still sends flies to plucked notes: silence between them holds the stream, never postpones it', () => {
    const values = { ...DEFAULTS, amount: 60 };
    const context = {};
    let seen = 0;
    for (let i = 0; i < 600; i++) {
      // A pluck a second: sounding for 0.3 s, then the meter back at 0.
      const level = i % 10 < 3 ? 0.3 : 0;
      const screen = waveshaperScreen(values, { playing: true, context, readings: { level, clock: 50 + i / 10 } });
      seen += fliesIn((screen.scene as (f: { half: number }) => readonly Record<string, unknown>[])({ half: 1.05 })).length;
    }
    // About Amount of the frames while flies may come (they finish their visit in the gaps).
    expect(seen / 600).toBeGreaterThan(0.3);
  });
});

describe('Flytrap, flies under way', () => {
  it('a fly finishes its visit when a knob shuts its trap; a screen without an owner keeps no stream', () => {
    const context = {};
    const at = (values: ParamValues, i: number) => {
      const screen = waveshaperScreen(values, { playing: true, context, readings: { level: 0.3, clock: 20 + i / 10 } });
      return (screen.scene as (f: { half: number }) => readonly Record<string, unknown>[])({ half: 1.05 });
    };
    const odd = { ...DEFAULTS, amount: 100, height: 0, evenOdd: -100 };
    // The first fly goes to the 3rd's trap, 0.5 s in; at 1 s Even/odd swings to the even side.
    let i = 0;
    for (; i < 10; i++) at(odd, i);
    const even = { ...odd, evenOdd: 100 };
    expect(fliesIn(at(even, i++))).toHaveLength(1);
    expect(fliesIn(at(even, i + 5))).toHaveLength(1);
    const lone = waveshaperScreen(odd, { playing: true, readings: { level: 0.3, clock: 3 } });
    expect(fliesIn((lone.scene as (f: { half: number }) => readonly Record<string, unknown>[])({ half: 1.05 }))).toHaveLength(0);
  });
});
