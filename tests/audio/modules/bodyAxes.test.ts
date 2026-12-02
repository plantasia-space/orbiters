// Body axes: a Star dimension's knob for each axis of every World and Moon dimension that is on, each
// named by the target a Star mapping onto it writes (`world.I`, parameter `x`); and where it may sit.
import { describe, expect, it } from 'vitest';
import { axesLayoutFor, bodyAxisKey, bodyAxesPanel, parseBodyAxisKey } from '../../../src/audio/modules/audio-effects/bodyAxes/latest';
import { modulePanelProps } from '../../../src/audio/modules/panel';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';

describe('Body axes', () => {
  it('is a module the catalog takes', () => {
    expect(MODULE_CATALOG.rejected.filter((entry) => entry.id === 'ps.bodyAxes')).toEqual([]);
    expect(MODULE_CATALOG.get('ps.bodyAxes')?.kind).toBe('effect');
  });

  it('names a body axis knob by the mapping it takes, and nothing else', () => {
    expect(bodyAxisKey('moon.II', 'y')).toBe('moon_II_y');
    expect(parseBodyAxisKey('moon_II_y')).toEqual({ ref: 'moon.II', body: 'moon', dimensionId: 'II', axis: 'y' });
    expect(parseBodyAxisKey('worldLevel')).toBeNull();
    expect(parseBodyAxisKey('star_I_x')).toBeNull();
    expect(parseBodyAxisKey('world_IV_x')).toBeNull();
    expect(parseBodyAxisKey('world_I_w')).toBeNull();
  });

  it('shows X Y Z across, a row per dimension that is on, up to six (eighteen knobs)', () => {
    const groups = modulePanelProps(bodyAxesPanel(['I', 'II', 'III'], ['I', 'II', 'III']), {}).groups;
    expect(groups.map((g) => g.id)).toEqual(['world-axes', 'moon-axes']);
    const world = groups[0];
    expect(world.rows).toBe(3);
    expect(world.controls.map((c) => c.id).slice(0, 4)).toEqual(['world_I_x', 'world_I_y', 'world_I_z', 'world_II_x']);
    expect(groups.reduce((n, g) => n + g.controls.length, 0)).toBe(18);
    // Each an axis's knob: the compass rose, rest in the middle, read in degrees.
    const knob = world.controls[0];
    expect(knob).toMatchObject({ rose: true, origin: 'center', value: 0.5 });
    expect(knob.format?.(0.75)).toBe('90°');
  });

  it('drops a body with no dimension on, and keeps one definition per set of dimensions', () => {
    const groups = modulePanelProps(bodyAxesPanel(['I'], []), {}).groups;
    expect(groups.map((g) => g.id)).toEqual(['world-axes']);
    expect(groups[0].rows).toBe(1);
    expect(bodyAxesPanel(['I'], [])).toBe(bodyAxesPanel(['I'], []));
  });
});

describe("Body axes' layout", () => {
  it('takes the 64 px knob wherever its rows fit, the 38 px trim only where they do not', () => {
    // One row fits every drawer; two from a mid-size one; three only in the tallest.
    expect(axesLayoutFor(240, 1).knob).toBe('knob');
    expect(axesLayoutFor(240, 2).knob).toBe('knob-s');
    expect(axesLayoutFor(300, 2).knob).toBe('knob');
    expect(axesLayoutFor(357, 3).knob).toBe('knob-s');
    expect(axesLayoutFor(400, 3).knob).toBe('knob');
    expect(modulePanelProps(bodyAxesPanel(['I'], ['I'], { knob: 'knob', rows: 3 }), {}).groups[0].controls[0].kind).toBe('knob');
  });

  it('puts the rows the drawer has no room for at the right in the same group, never out of sight', () => {
    // The smallest drawer (240, less the chain's scrollbar) holds two rows of the trim, not three.
    expect(axesLayoutFor(230, 3)).toEqual({ knob: 'knob-s', rows: 2 });
    expect(axesLayoutFor(357, 3)).toEqual({ knob: 'knob-s', rows: 3 });
    const groups = modulePanelProps(bodyAxesPanel(['I', 'II', 'III'], ['I', 'II'], axesLayoutFor(230, 3)), {}).groups;
    // One group a body: the World's III at the right of its I, over II; the Moon's two fit as rows.
    expect(groups.map((g) => g.id)).toEqual(['world-axes', 'moon-axes']);
    expect(groups.map((g) => [g.rows, g.cols])).toEqual([[undefined, 6], [2, undefined]]);
    expect(groups[0].controls.map((c) => c.id)).toEqual([
      'world_I_x', 'world_I_y', 'world_I_z', 'world_III_x', 'world_III_y', 'world_III_z',
      'world_II_x', 'world_II_y', 'world_II_z',
    ]);
    expect(groups.reduce((n, g) => n + g.controls.length, 0)).toBe(15);
  });
});
