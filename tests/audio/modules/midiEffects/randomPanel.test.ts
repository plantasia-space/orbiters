// @vitest-environment node
/** Random's panel and its screen, Dream (after Méliès), from the definition alone. */
import { describe, it, expect } from 'vitest';
import type { ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import randomModule from '../../../../src/audio/modules/midi-effects/random/latest';
import { lastPair } from '../../../../src/audio/modules/midi-effects/random/v1/screen';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import type { NoteTap, PanelContext } from '../../../../src/audio/modules/schema';
import type { ParamValues } from '../../../../src/rack/types';

const FRAME: ModuleScreenSceneFrame = { half: 2.6, unit: 60 };
const C_MAJOR = { root: 0, scale: 'major' as const };
const tap = (k: number, age = 0.1, t = age): NoteTap => ({ k, v: 100, age, t });
const ids = (props: ReturnType<typeof modulePanelProps>, group: string) => {
  const g = props.groups.find((x) => x.id === group)!;
  const modes = g.modes === undefined ? [] : Array.isArray(g.modes) ? g.modes : [g.modes];
  // The primary (the 88 px hero) is drawn first among the knobs.
  return [...modes.map((m) => m.id), ...(g.hero ? [g.hero.id] : []), ...g.controls.map((c) => c.id)];
};
const sceneOf = (values: ParamValues, context: PanelContext = {}): readonly ModuleScreenSceneItem[] => {
  const screen = randomModule.screen(values, { context });
  return typeof screen.scene === 'function' ? screen.scene(FRAME) : screen.scene ?? [];
};
/** Paths: one per distinct look, as the screen merges them. */
const paths = (scene: readonly ModuleScreenSceneItem[]) => new Set(scene.map((x) => JSON.stringify([x.ink, x.fill, x.w, x.op, x.fillOp, x.dash]))).size;

describe('Random\'s panel', () => {
  it('has Draw and Interval, one Interval place for st and deg, and a picture', () => {
    const off = modulePanelProps(randomModule, {});
    expect(ids(off, 'draw')).toEqual(['mode', 'chance', 'choices']);
    expect(ids(off, 'interval')).toEqual(['sign', 'followTonality', 'semitones']);
    expect(ids(modulePanelProps(randomModule, { followTonality: 'on' }), 'interval')).toEqual(['sign', 'followTonality', 'degrees']);
    expect(off.picture).toBe(true);
  });

  it('lights Draw while the last note was moved, from the taps before and after it', () => {
    const moved = { notesIn: [tap(60)], notesOut: [tap(72)] };
    const flash = (context: PanelContext) => modulePanelProps(randomModule, { chance: 50 }, { context }).groups.find((g) => g.id === 'draw')!.flash;
    expect(flash(moved)).toBe(true);
    expect(flash({ notesIn: [tap(60)], notesOut: [tap(60)] })).toBe(false);
    expect(flash({ notesIn: [tap(60, 0.9)], notesOut: [tap(72, 0.9)] })).toBe(false);
  });
});

describe('Random: in and out, note by note', () => {
  it('pairs the newest note with the note that began with it, a chord by its order', () => {
    expect(lastPair({ notesIn: [tap(60, 0.5, 0.5), tap(64, 0.1, 0.1)], notesOut: [tap(72, 0.5, 0.5), tap(52, 0.1, 0.101)] }))
      .toMatchObject({ k: 64, out: 52 });
    // A chord: the three began together, the newest last.
    expect(lastPair({ notesIn: [tap(60), tap(64), tap(67)], notesOut: [tap(72), tap(52), tap(79)] })).toMatchObject({ k: 67, out: 79 });
    // No tap after it yet: its way out is unknown, and the screen claims nothing.
    expect(lastPair({ notesIn: [tap(60)] })).toMatchObject({ k: 60, out: null });
    const unknown = randomModule.screen({ chance: 50 }, { context: { notesIn: [tap(60)] } });
    expect(unknown.stateLabel).toBe('Random');
    expect(sceneOf({ chance: 50 }, { notesIn: [tap(60)] }).filter((x) => x.ink === 'accent')).toEqual([]);
    expect(lastPair({})).toBeNull();
  });
});

describe('Random\'s screen, Dream', () => {
  it('reads Neutral at rest, the mode once it draws, and the move a note took', () => {
    const rest = randomModule.screen({});
    expect(rest.stateLabel).toBe('Neutral');
    expect(rest.readouts?.map((r) => r.value)).toEqual(['0 %', '± 1 × 12 st']);
    expect(rest.label).toBe('Semitones');
    expect(randomModule.screen({ chance: 35, mode: 'alternate' }).stateLabel).toBe('Alternate');
    const up = randomModule.screen({ chance: 35 }, { context: { notesIn: [tap(48)], notesOut: [tap(60)] } });
    expect(up.stateLabel).toBe('+12 st · C3');
    const deg = randomModule.screen({ chance: 35, followTonality: 'on', degrees: 2, choices: 2 }, { context: { tonality: C_MAJOR, notesIn: [tap(48)], notesOut: [tap(52)] } });
    expect(deg.stateLabel).toBe('+2 deg · E2');
    expect(deg.label).toBe('Degrees · C major');
    expect(randomModule.screen({ chance: 35 }, { context: { notesIn: [tap(48)], notesOut: [tap(48)] } }).stateLabel).toBe('Stayed · C2');
  });

  it('lights the move: the staff and the arc when the note moved, Saturn when it stayed', () => {
    const accent = (values: ParamValues, out: number) => sceneOf(values, { notesIn: [tap(60)], notesOut: [tap(out)] }).filter((x) => x.ink === 'accent');
    // Moved, up or down: the staff and the arc (the big star is filled, no ink).
    expect(accent({ chance: 50 }, 72)).toHaveLength(2);
    expect(accent({ chance: 50 }, 48)).toHaveLength(2);
    // Stayed: Saturn and its ring.
    expect(accent({ chance: 50 }, 60)).toHaveLength(2);
  });

  it('stays within its budget in every state: ≤ 12 paths, ≤ 120 items, 48 moves included', () => {
    const states: [ParamValues, PanelContext][] = [
      [{}, {}],
      [{ chance: 100, choices: 24 }, { notesIn: [tap(60)], notesOut: [tap(84)] }],
      [{ chance: 100, choices: 24, mode: 'alternate' }, { notesIn: [tap(60)], notesOut: [tap(72)] }],
      [{ chance: 100, choices: 24, mode: 'alternate', followTonality: 'on', degrees: 14 }, { tonality: C_MAJOR, notesIn: [tap(60)], notesOut: [tap(60)] }],
      [{ chance: 50, sign: 'up', choices: 3 }, { notesIn: [tap(60, 0.05, 0.05)], notesOut: [tap(96, 0.05, 0.05)] }],
    ];
    for (const [values, context] of states) {
      const scene = sceneOf(values, context);
      expect(scene.length, JSON.stringify(values)).toBeLessThanOrEqual(120);
      expect(paths(scene), JSON.stringify(values)).toBeLessThanOrEqual(12);
    }
  });

  it('holds still unless notes play: no motion with no note, or long after the last', () => {
    const still = (context: PanelContext) => JSON.stringify(sceneOf({ chance: 50 }, context));
    expect(still({})).toBe(still({}));
    const long = { notesIn: [tap(60, 1, 3)], notesOut: [tap(72, 1, 3)] };
    expect(still(long)).toBe(still(long));
  });
});
