/**
 * Chord's panel and its Keys screen (the GUI design, turn 3): three groups, one width in every state,
 * the Set knob loading its set as one batch, and the screen's taps and readouts.
 */
import { describe, expect, it, vi } from 'vitest';
import chordModule from '../../../../src/audio/modules/midi-effects/chord/latest';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import { FACTORY_SETS, cellKey } from '../../../../src/audio/modules/midi-effects/chord/v1/shapes';
import type { ModuleScreenSceneFrame } from 'plantasia.space-design/react/module-components';
import type { PanelContext } from '../../../../src/audio/modules/schema';

type Values = Record<string, number | string>;
const props = (values: Values, options = {}) => modulePanelProps(chordModule as never, values, { captures: true, ...options });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const groupsOf = (values: Values): any[] => props(values).groups ?? [];
const FRAME = { half: 2.4, unit: 60 } as unknown as ModuleScreenSceneFrame;
const C_MAJOR: PanelContext = { tonality: { root: 0, scale: 'major' } };

describe('Chord: the panel', () => {
  it('has Chord, Voicing and Strum, and as many controls whichever the source', () => {
    for (const values of [{}, { source: 'inKey' }] as Values[]) {
      const groups = groupsOf(values);
      expect(groups.map((g) => g.title)).toEqual(['Chord', 'Voicing', 'Strum']);
      expect(groups.map((g) => g.controls.length + (g.hero ? 1 : 0))).toEqual([2, 3, 1]);
    }
  });

  it('shares one slot between Set and Shape, and shows Capture only with Set', () => {
    const set = groupsOf({})[0];
    const key = groupsOf({ source: 'inKey' })[0];
    expect([set.hero!.id, ...set.controls.map((c: { id: string }) => c.id)]).toEqual(['notes', 'chordSet']);
    expect([key.hero!.id, ...key.controls.map((c: { id: string }) => c.id)]).toEqual(['notes', 'shape']);
    // One switch is the mode itself, several a list.
    const modes = (g: { modes?: { id: string } | Array<{ id: string }> }) => [g.modes ?? []].flat().map((m) => m.id);
    expect(modes(set)).toEqual(['source', 'capture']);
    expect(modes(key)).toEqual(['source']);
    // A host that follows no held notes (the module embed) offers no Capture.
    const embed = modulePanelProps(chordModule as never, {}, {}).groups[0] as { modes?: { id: string } | Array<{ id: string }> };
    expect(modes(embed)).toEqual(['source']);
  });

  it('names the sets on the knob, Custom last; the strum foot reads 0 ms', () => {
    const control = (values: Values, id: string) => groupsOf(values).flatMap((g) => [...(g.hero ? [g.hero] : []), ...g.controls]).find((c: { id: string }) => c.id === id);
    const set = control({}, 'chordSet');
    expect(set.format(0)).toBe('Triads');
    expect(set.format(FACTORY_SETS.length)).toBe('Custom');
    expect(control({}, 'strum').format(1)).toBe('0 ms');
    expect(control({}, 'strum').format(25)).toBe('25 ms');
  });

  it('loads a set as one batch: its 72 cells and the knob', () => {
    const batch = vi.fn();
    const single = vi.fn();
    const set = (props({}, { onParamCommit: single, onParamsCommit: batch }).groups ?? [])[0].controls[0];
    set.onValueCommit!(2);
    expect(single).not.toHaveBeenCalled();
    expect(batch).toHaveBeenCalledTimes(1);
    const values = batch.mock.calls[0][0];
    expect(values.chordSet).toBe(2);
    expect(values[cellKey(0, 4)]).toBe(FACTORY_SETS[2].chords[0][4]);
    expect(Object.keys(values)).toHaveLength(73);
  });
});

describe('Chord: Keys', () => {
  const screen = (values: Values, context: PanelContext = C_MAJOR, extra = {}) => chordModule.screen(values, { context, ...extra });

  it('loads as a bypass: Level 0 % says only the played note sounds', () => {
    expect(screen({}).stateLabel).toBe('Level 0 % · played note only');
    expect(screen({}).state).toBe('neutral');
  });

  it('idle, shows the chord being edited at full level, and names its notes', () => {
    const s = screen({ level: 50, editChord: 2 });
    expect(s.stateLabel).toBe('Editing D · tap keys');
    expect(s.readouts![0].value).toBe('D3 F3 A3');
  });

  it('follows the note reaching it, and counts the lanes against 16 with Voices lowered', () => {
    const context: PanelContext = { ...C_MAJOR, notesIn: [{ k: 64, v: 100, age: 0.2, t: 0.1 }], lanes: { voices: 5, upstream: 1, was: 8 } };
    const s = screen({ level: 80 }, context);
    expect(s.readouts![0].value).toBe('E3 G3 B3');
    expect(s.readouts![1].value).toBe('15 of 16 lanes · Voices 8 → 5');
    expect(s.stateLabel).toBe('Playing E');
  });

  it('In key names the shape and the tonality', () => {
    expect(screen({ level: 80, source: 'inKey', shape: 1 }).stateLabel).toBe('Seventh in C major');
  });

  it('Capture armed says what to hold', () => {
    expect(screen({ level: 80, capture: 'on', editChord: 4 }).stateLabel).toBe('Capture · hold a chord for E');
  });

  it("is played: a key plays, its Shift-tap edits the chord as one batch, a cell plays its chord and picks it", () => {
    const batch = vi.fn();
    const single = vi.fn();
    const onAudition = vi.fn();
    const s = screen({ level: 80 }, C_MAJOR, { onParamCommit: single, onParamsCommit: batch, onAudition });
    const taps = typeof s.taps === 'function' ? s.taps(FRAME) : s.taps ?? [];
    const b3 = taps.find((t) => t.label.startsWith('Play B3.'))!;
    expect(b3.plays).toBe(true);
    b3.onTap();
    expect(onAudition).toHaveBeenLastCalledWith(71, expect.any(Number));
    expect(batch).not.toHaveBeenCalled();
    b3.onAlt!();
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0][0]).toMatchObject({ [cellKey(0, 3)]: 11, chordSet: FACTORY_SETS.length });
    // Another chord plays, and brings the keys back to following it: one step.
    taps.find((t) => t.label === 'Play the chord on G and edit it')!.onTap();
    expect(batch).toHaveBeenLastCalledWith({ editChord: 7, octave: 0 });
    expect(onAudition).toHaveBeenLastCalledWith(67, expect.any(Number));
  });

  it('in Set, steps the keys an octave with the arrows under them, as far as a tap can add a note', () => {
    const at = (values: Values, context: PanelContext = C_MAJOR) => {
      const batch = vi.fn();
      const single = vi.fn();
      const s = screen({ level: 80, ...values }, context, { onParamCommit: single, onParamsCommit: batch });
      const taps = typeof s.taps === 'function' ? s.taps(FRAME) : s.taps ?? [];
      const art = typeof s.art === 'function' ? s.art({ width: 497, height: 290 } as never) : s.art;
      const tap = (label: string) => taps.find((t) => t.label === label)!.onTap();
      const edit = (key: string) => taps.find((t) => t.label.startsWith(`Play ${key}.`))!.onAlt!();
      return { labels: taps.map((t) => t.label), range: art?.tags?.[0]?.t, tap, edit, batch, single };
    };
    // On C the keys already reach two octaves over the key: up has nothing more to add.
    const now = at({});
    expect(now.range).toBe('C3 – B4');
    expect(now.labels).not.toContain('Keys an octave up');
    now.tap('Keys an octave down');
    expect(now.single).toHaveBeenCalledWith('octave', -1);
    // Down, notes under the key can be added; the keys stay where they are (the step moves with the chord's foot).
    const down = at({ octave: -1 });
    expect(down.range).toBe('C2 – B3 · −1 oct');
    down.edit('C2');
    expect(down.batch.mock.calls[0][0]).toMatchObject({ octave: 0 });
    expect(at({ octave: -2 }).labels).not.toContain('Keys an octave down');
    expect(at({ octave: -4 }).range).toBe(at({ octave: -2 }).range);
    // On G, up reaches the notes two octaves over G.
    const g = at({ editChord: 7 });
    expect(g.labels).toContain('Keys an octave up');
    expect(at({ editChord: 7, octave: 1 }).labels).toContain('Play G5. Shift-tap or hold to add it to the chord on G');
    // While a note plays the keys follow it: no arrows.
    expect(at({ octave: -1 }, { ...C_MAJOR, notesIn: [{ k: 64, v: 100, age: 0.2, t: 0.1 }] }).labels.some((l) => l.startsWith('Keys an octave'))).toBe(false);
  });

  it('without a batch commit, picking a chord stays one step', () => {
    const single = vi.fn();
    const s = screen({ level: 80, octave: -1 }, C_MAJOR, { onParamCommit: single });
    const taps = typeof s.taps === 'function' ? s.taps(FRAME) : s.taps ?? [];
    taps.find((t) => t.label === 'Play the chord on G and edit it')!.onTap();
    expect(single.mock.calls).toEqual([['editChord', 7]]);
  });

  it('draws two octaves of the screens\' keyboard on every device, as wide as the set\'s cells', () => {
    const keysOf = (device: 'phone' | 'desktop') => {
      const s = screen({}, { ...C_MAJOR, device });
      const items = typeof s.scene === 'function' ? s.scene(FRAME) : [];
      return items.filter((item) => 'rect' in item && item.fill === 'fg' && item.fillOp === 0.9) as unknown as { rect: number[] }[];
    };
    // Two octaves and the C above them.
    for (const device of ['phone', 'desktop'] as const) expect(keysOf(device)).toHaveLength(15);
    const items = (() => { const s = screen({}, C_MAJOR); return typeof s.scene === 'function' ? s.scene(FRAME) : []; })();
    const cells = items.filter((item) => 'rect' in item && (item as unknown as { rect: number[] }).rect[1] === 0.72) as unknown as { rect: number[] }[];
    const keys = keysOf('desktop');
    expect(keys[0].rect[0]).toBeCloseTo(cells[0].rect[0] - 0.012, 6);
    expect(keys[keys.length - 1].rect[2]).toBeCloseTo(cells[cells.length - 1].rect[2] + 0.012, 6);
  });
});
