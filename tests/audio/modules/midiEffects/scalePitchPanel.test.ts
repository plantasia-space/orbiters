// @vitest-environment node
/** Scale's and Pitch's panels and screens, from their definitions alone (the Strip and the Stairs). */
import { describe, it, expect, vi } from 'vitest';
import type { ModuleScreenSceneFrame } from 'plantasia.space-design/react/module-components';
import scaleModule from '../../../../src/audio/modules/midi-effects/scale/latest';
import pitchModule from '../../../../src/audio/modules/midi-effects/pitch/latest';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import { scaleMask, type Tonality } from '../../../../src/sync/tonality';

const C_MINOR: Tonality = { root: 0, scale: 'minor' };
const FRAME: ModuleScreenSceneFrame = { half: 2.6, unit: 60 };
const ids = (props: ReturnType<typeof modulePanelProps>, group: string) => {
  const g = props.groups.find((x) => x.id === group)!;
  const modes = g.modes === undefined ? [] : Array.isArray(g.modes) ? g.modes : [g.modes];
  // The primary (the 88 px hero) is drawn first among the knobs.
  return [...modes.map((m) => m.id), ...(g.hero ? [g.hero.id] : []), ...g.controls.map((c) => c.id)];
};

describe('Scale\'s panel', () => {
  it('following, shows the Follow switch and Keys only, captioned with the tonality', () => {
    const props = modulePanelProps(scaleModule, {}, { context: { tonality: C_MINOR } });
    expect(ids(props, 'tonality')).toEqual(['followTonality', 'userScale']);
    const keys = props.groups[0].controls.find((c) => c.id === 'userScale')!;
    expect(keys.label).toBe('Following: C minor');
    expect(keys.keys).toMatchObject({ root: 0, mask: scaleMask('minor'), editable: false });
    expect(props.picture).toBe(true);
  });

  it('with its own scale, shows the picker, Root and Keys; User is editable', () => {
    const own = modulePanelProps(scaleModule, { followTonality: 'off', root: 2, scale: 'dorian' });
    expect(ids(own, 'tonality')).toEqual(['followTonality', 'scale', 'root', 'userScale']);
    expect(own.groups[0].controls.find((c) => c.id === 'userScale')!.label).toBe('D Dorian');
    const user = modulePanelProps(scaleModule, { followTonality: 'off', scale: 'user', userScale: 661 });
    expect(user.groups[0].controls.find((c) => c.id === 'userScale')!.keys).toMatchObject({ mask: 661, editable: true });
  });

  it('choosing User starts from the scale shown', () => {
    const onParamCommit = vi.fn();
    const props = modulePanelProps(scaleModule, { followTonality: 'off', scale: 'dorian' }, { onParamCommit });
    const picker = (props.groups[0].modes as readonly { id?: string; onValueChange?: (v: string) => void }[]).find((m) => m.id === 'scale')!;
    picker.onValueChange!('user');
    expect(onParamCommit.mock.calls).toEqual([['userScale', scaleMask('dorian')], ['scale', 'user']]);
  });

  it('draws the Keys: E3 in C minor lands on E♭3, one semitone down', () => {
    const screen = scaleModule.screen({}, { context: { tonality: C_MINOR, notesIn: [{ k: 64, v: 100, age: 1, t: 1 }] } })!;
    expect(screen.stateLabel).toBe('D♯3');
    expect(screen.readouts?.map((r) => r.value)).toEqual(['−1 st', 'C minor']);
    expect(typeof screen.scene === 'function' && screen.scene(FRAME).length).toBeGreaterThan(13);
    // No scale: nothing moves.
    expect(scaleModule.screen({}, { context: { tonality: { root: 0, scale: null } } })!.stateLabel).toBe('No scale');
  });

  it('a tap on a key plays it; a Shift-tap flips its note into User, never the root, never while following', () => {
    const onParamsCommit = vi.fn();
    const onAudition = vi.fn();
    const values = { followTonality: 'off', scale: 'major' };
    const screen = scaleModule.screen(values, { onParamsCommit, onAudition })!;
    const taps = typeof screen.taps === 'function' ? screen.taps(FRAME) : screen.taps ?? [];
    expect(taps).toHaveLength(13);
    taps[1].onTap();
    expect(onAudition).toHaveBeenCalledWith(61, expect.any(Number));
    expect(taps[0].onAlt).toBeUndefined();
    taps[1].onAlt!();
    expect(onParamsCommit).toHaveBeenCalledWith({ scale: 'user', userScale: scaleMask('major') | 2 });
    const following = scaleModule.screen({ followTonality: 'on' }, { onParamsCommit, onAudition })!;
    const keys = typeof following.taps === 'function' ? following.taps(FRAME) : following.taps ?? [];
    expect(keys.every((t) => !t.onAlt)).toBe(true);
  });
});

describe('Pitch\'s panel', () => {
  it('keeps one Transpose place for both units, and lights Range when Block drops a note', () => {
    const values = { semitones: 24, lowest: 48, range: 24, rangeMode: 'block' };
    const fresh = modulePanelProps(pitchModule, values, { context: { notesIn: [{ k: 64, v: 100, age: 0.1, t: 0.1 }] } });
    expect(ids(fresh, 'pitch')).toEqual(['unit', 'semitones']);
    expect(ids(modulePanelProps(pitchModule, { unit: 'degrees' }), 'pitch')).toEqual(['unit', 'degrees']);
    expect(fresh.groups.find((g) => g.id === 'range')!.flash).toBe(true);
    const later = modulePanelProps(pitchModule, values, { context: { notesIn: [{ k: 64, v: 100, age: 0.9, t: 0.9 }] } });
    expect(later.groups.find((g) => g.id === 'range')!.flash).toBe(false);
  });

  it('reads the shift and the range on the Stairs', () => {
    const screen = pitchModule.screen({ unit: 'degrees', degrees: 2 }, { context: { tonality: C_MINOR, notesIn: [{ k: 60, v: 100, age: 1, t: 1 }] } })!;
    expect(screen.label).toBe('Degrees · C minor');
    expect(screen.readouts?.map((r) => r.value)).toEqual(['+2 deg', 'Fold · C-2 … G8']);
    expect(pitchModule.screen({})!.stateLabel).toBe('Neutral');
  });

  it('routes a note as its unit does: Scale then Pitch', () => {
    const context = { tonality: C_MINOR };
    const afterScale = scaleModule.routeNote({}, context, { key: 64, vel: 100 });
    expect(afterScale).toEqual({ key: 63, vel: 100 });
    expect(pitchModule.routeNote({ semitones: 12 }, context, afterScale!)).toEqual({ key: 75, vel: 100 });
    expect(scaleModule.routeNote({ direction: 'block' }, context, { key: 64, vel: 100 })).toBeNull();
  });
});

describe('Scale\'s names', () => {
  it('are the key menu\'s (en.json), scale for scale', async () => {
    const { SCALE_NAMES } = await import('../../../../src/audio/modules/midi-effects/scale/v1/manifest');
    const en = (await import('../../../../src/i18n/locales/en.json')).default as { [k: string]: unknown };
    const find = (o: unknown): Record<string, string> | null => {
      if (!o || typeof o !== 'object') return null;
      const rec = o as Record<string, unknown>;
      if (rec.tonality && typeof rec.tonality === 'object' && (rec.tonality as Record<string, unknown>).scales) return (rec.tonality as { scales: Record<string, string> }).scales;
      for (const v of Object.values(rec)) { const hit = find(v); if (hit) return hit; }
      return null;
    };
    expect(SCALE_NAMES).toEqual(find(en));
  });
});
