// @vitest-environment node
/**
 * The Delay and the One Echo as modules: valid definitions in the catalog, their panels as the design
 * lays them out (Time with Sync, Repeats with Ping-pong and Freeze, Output; the One Echo's bipolar
 * hero), their readouts, the Moon rules, and their screens within the picture budget.
 */
import { describe, it, expect } from 'vitest';

import delayModule from '../../../../src/audio/modules/audio-effects/delay/latest';
import oneEchoModule from '../../../../src/audio/modules/audio-effects/one/echo/latest';
import { delayOf, delayScreen, relayScene, repeats } from '../../../../src/audio/modules/audio-effects/delay/v1/screen';
import { corridorScene, echoWord, inside, oneEchoScreen } from '../../../../src/audio/modules/audio-effects/one/echo/v1/screen';
import { modulePanelProps, paramFormat } from '../../../../src/audio/modules/panel';
import { moonParams, placementParams } from '../../../../src/audio/modules/sections';
import { contextValue, isNumberParam, validateDefinition, type ModuleParam, type NumberParam } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import type { ParamValues, Placement } from '../../../../src/audio/modules/schema';

const paramOf = (definition: typeof delayModule | typeof oneEchoModule, key: string): NumberParam => {
  const param = definition.manifest.groups.flatMap((group) => group.params as readonly ModuleParam[]).find((p) => p.key === key);
  if (!isNumberParam(param)) throw new Error(`${key} is not a number parameter`);
  return param;
};
const text = (definition: typeof delayModule | typeof oneEchoModule, key: string, value: number) => paramFormat(definition, paramOf(definition, key))(value);
/** Paths the screen merges its scene into (one per look) and its items: the picture budget. */
const budget = (scene: readonly Record<string, unknown>[]) => ({
  items: scene.length,
  paths: new Set(scene.map((item) => JSON.stringify([item.ink, item.fill, item.w, item.op, item.fillOp, item.dash]))).size,
});
const placement = (body: Placement['body']): Placement => ({ body, dimension: 'I', stage: 0, stageWidth: 1 });

describe('the Delay and the One Echo as modules', () => {
  it.each([
    ['Delay', delayModule],
    ['One Echo', oneEchoModule],
  ])('%s is a valid effect in the catalog, with no Scene 3D: its screen is its picture', (_, definition) => {
    expect(validateDefinition(definition).errors).toEqual([]);
    expect(MODULE_CATALOG.get(definition.id)?.kind).toBe('effect');
    expect(definition.manifest).toMatchObject({ scene: null, wetExport: false });
    expect(definition.readings).toEqual(['wetL', 'wetR', 'clock']);
  });

  it('the Delay loads as a bypass, and a Moon starts it at Dry/wet 100 %', () => {
    expect(paramOf(delayModule, 'mix').default).toBe(0);
    expect(moonParams(delayModule.manifest)).toEqual({ mix: 100 });
  });

  it('a World starts an effect that rests at Dry/wet 0 % at 50 %; a Star, and a module without Dry/wet, stay as they are', () => {
    expect(placementParams(delayModule.manifest, 'world')).toEqual({ mix: 50 });
    expect(placementParams(delayModule.manifest, 'star')).toEqual({});
    expect(placementParams(oneEchoModule.manifest, 'world')).toEqual({});
  });

  it('the One Echo is one bipolar knob, 0 by default, turning wet only on a Moon by itself', () => {
    const amount = paramOf(oneEchoModule, 'amount');
    expect(oneEchoModule.manifest.category).toBe('one');
    expect(amount).toMatchObject({ min: -100, max: 100, default: 0, mapping: { min: -70, equilibrium: 0, max: 70 } });
    expect(moonParams(oneEchoModule.manifest)).toEqual({});
    const [wetOnly] = oneEchoModule.manifest.context ?? [];
    expect([contextValue(wetOnly, placement('world')), contextValue(wetOnly, placement('moon')), contextValue(wetOnly, placement('star'))]).toEqual([0, 1, 0]);
  });
});

describe('the panels', () => {
  it('lays out the Delay: Time with Sync, Repeats with Ping-pong and Freeze around Feedback, Output', () => {
    const panel = modulePanelProps(delayModule, {});
    expect(panel).toMatchObject({ name: 'Delay', kind: 'audio-effect' });
    expect(panel.groups.map((group) => group.title)).toEqual(['Time', 'Repeats', 'Output']);
    const [time, repeatsGroup, output] = panel.groups;
    // Synced: the slot shows the rate, as a note value.
    expect(time.controls.map((control) => [control.id, control.kind])).toEqual([['rate', 'stepped']]);
    expect(repeatsGroup.hero?.id).toBe('feedback');
    expect(repeatsGroup.controls.map((control) => control.id)).toEqual(['lowCut', 'highCut']);
    expect(output.controls.map((control) => control.id)).toEqual(['mix', 'trim']);
    // Free: the same slot shows the milliseconds.
    const [free] = modulePanelProps(delayModule, { sync: 'off' }).groups;
    expect(free.controls.map((control) => control.id)).toEqual(['timeMs']);
  });

  it('reads the Delay in its units: 1/8D, 250 ms and 1.2 s, the cuts Off at their ends', () => {
    expect(text(delayModule, 'rate', paramOf(delayModule, 'rate').default)).toBe('1/8D');
    expect(text(delayModule, 'timeMs', 250)).toBe('250 ms');
    expect(text(delayModule, 'timeMs', 1200)).toBe('1.2 s');
    expect(text(delayModule, 'timeMs', 2000)).toBe('2 s');
    expect(text(delayModule, 'feedback', 35)).toBe('35 %');
    expect(text(delayModule, 'lowCut', 20)).toBe('Off');
    expect(text(delayModule, 'lowCut', 180)).toBe('180 Hz');
    expect(text(delayModule, 'highCut', 20000)).toBe('Off');
    expect(text(delayModule, 'highCut', 2500)).toBe('2.5 kHz');
  });

  it('gives the One Echo one bipolar hero: centre origin, a detent and a tick at 0, signed', () => {
    const [group] = modulePanelProps(oneEchoModule, {}).groups;
    expect(group.hero).toMatchObject({ id: 'amount', min: -100, max: 100, origin: 'center', detent: 0.02, marks: [0] });
    expect(group.hero!.format!(45)).toBe('+45 %');
    expect(group.hero!.format!(-30)).toBe('−30 %');
    expect([-40, 0, 20, 80].map(echoWord)).toEqual(['Slap', 'Off', 'Soft', 'Trail']);
  });

  it('every parameter has its tooltip', () => {
    for (const definition of [delayModule, oneEchoModule]) {
      for (const param of definition.manifest.groups.flatMap((group) => group.params as readonly ModuleParam[])) {
        expect(param.description, `${definition.id} ${param.key}`).toBeTruthy();
      }
    }
  });
});

describe('the screens', () => {
  it('the time: synced at the tempo, free in ms, halved into the window', () => {
    expect(delayOf({}, 120)).toMatchObject({ sync: true, sec: 0.375, halved: 0, label: '1/8D' });
    expect(delayOf({ sync: 'off', timeMs: 250 }, 120)).toMatchObject({ sync: false, sec: 0.25, label: '250 ms' });
    expect(delayOf({ rate: 0 }, 40)).toMatchObject({ sec: 1.5, halved: 1 });
    expect(delayScreen({ rate: 0 }, { context: { tempo: 40 } }).readouts?.[0].value).toBe('1/2 · 1.5 s (halved to fit)');
  });

  it('the repeats: Stereo on both sides, Ping-pong left first, down to −36 dB', () => {
    const tone = { dark: 1, thin: 1 };
    expect(repeats(0.375, 0.5, false, false, tone).map((r) => r.side)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(repeats(0.375, 0.5, true, false, tone).slice(0, 3).map((r) => r.side)).toEqual([-1, 1, -1]);
    expect(repeats(0.375, 0.95, false, true, tone)).toHaveLength(12);
    expect(repeats(0.375, 0, false, false, tone)).toHaveLength(1);
  });

  it('name the state as the design says', () => {
    expect(delayScreen({}).stateLabel).toBe('Dry · 0 %');
    expect(delayScreen({ mix: 100 }).stateLabel).toBe('Stereo');
    expect(delayScreen({ mix: 100, pingPong: 'on' }).stateLabel).toBe('Ping-pong');
    expect(delayScreen({ mix: 100, freeze: 'on' }).stateLabel).toBe('Frozen');
    expect(oneEchoScreen({ amount: 0 }).stateLabel).toBe('Off');
    expect(oneEchoScreen({ amount: 30 }).stateLabel).toBe('Soft');
    expect(oneEchoScreen({ amount: 70 }).stateLabel).toBe('Trail');
    expect(oneEchoScreen({ amount: -40 }).stateLabel).toBe('Slap');
    expect(oneEchoScreen({ amount: 70 }, { context: { body: 'moon' } }).stateLabel).toBe('Send · Trail');
    expect(oneEchoScreen({ amount: 0 }, { context: { body: 'moon' } }).stateLabel).toBe('Send · Off');
  });

  it('the One Echo\'s inside values follow SPEC §3 on both sides', () => {
    expect(inside(0)).toMatchObject({ m: 0, feedback: 0.15, highCut: 9000 });
    expect(inside(100)).toMatchObject({ m: 1, feedback: 0.6 });
    expect(inside(100).highCut).toBeCloseTo(2500, 6);
    expect(inside(-50)).toMatchObject({ feedback: 0.1, slapMs: 110, highCut: 12000, lowCut: 120 });
    expect(inside(-100).slapMs).toBe(140);
  });

  it('a bypassed Delay lights nothing, though its unit still reports', () => {
    const lit = (bypassed: boolean) => {
      const screen = delayScreen({ mix: 100, pingPong: 'on' }, { bypassed, playing: true, readings: { wetL: 0.9, wetR: 0.9, clock: 1 } });
      const scene = (screen.scene as (frame: { half: number; unit: number }) => Record<string, unknown>[])({ half: 1.05, unit: 100 });
      return scene.filter((item) => item.pts && item.fill === 'accent' && item.fillOp === undefined).length;
    };
    expect(lit(false)).toBeGreaterThan(0);
    expect(lit(true)).toBe(0);
  });

  it('Dry/wet is the Relay\'s big numeral, faint at 0 %', () => {
    const lit = relayScene({ mix: 73 }, 1.9, 120, null, 0, 0).filter((item) => item.rect && item.fill === 'accent');
    expect(lit.length).toBeGreaterThan(10);
    expect(relayScene({}, 1.9, 120, null, 0, 0).filter((item) => item.rect && item.fill === 'accent')).toHaveLength(0);
  });

  it('the Relay stays within 12 paths and 120 items, at any width, clock and level', () => {
    const cases: ParamValues[] = [{}, { mix: 100 }, { mix: 100, pingPong: 'on', feedback: 95 }, { mix: 60, sync: 'off', timeMs: 1, feedback: 90 },
      { mix: 100, freeze: 'on', pingPong: 'on' }, { mix: 100, lowCut: 600, highCut: 2500, feedback: 80 }, { mix: 100, rate: 11, feedback: 95 }];
    for (const values of cases) {
      for (const [half, t, l, r] of [[1.05, null, 0, 0], [1.9, 3.3, 0.8, 0.1], [0.7, 12.1, 0.1, 0.9]] as const) {
        const { items, paths } = budget(relayScene(values, half, 120, t, l, r) as never);
        expect(items, JSON.stringify(values)).toBeLessThanOrEqual(120);
        expect(paths, JSON.stringify(values)).toBeLessThanOrEqual(12);
      }
    }
  });

  it('the Corridor stays within 12 paths and 120 items, and shows only the rails and the sound at 0', () => {
    for (const amount of [0, 10, 50, 100, -10, -50, -100]) {
      for (const moon of [false, true]) {
        const { items, paths } = budget(corridorScene(amount, 1.05, 120, 2.2, moon, 0.7, 0.4) as never);
        expect(items).toBeLessThanOrEqual(120);
        expect(paths).toBeLessThanOrEqual(12);
      }
    }
    const rest = corridorScene(0, 1.05, 120, null, false, 0, 0);
    // At rest no echo (no closed diamond), nothing lit: only the craft, muted.
    expect(rest.filter((item) => item.pts && item.close)).toHaveLength(0);
    expect(rest.some((item) => item.ink === 'accent' || item.fill === 'accent')).toBe(false);
  });
});
