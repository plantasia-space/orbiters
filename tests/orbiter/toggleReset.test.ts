// @vitest-environment jsdom
/**
 * A loaded Orbiter starts with its toggles off: they are never saved, so one left on in the last track
 * must not engage the new rack's mappings.
 */
import { describe, expect, it } from 'vitest';
import { ParameterManager } from '../../src/core/ParameterManager';
import { OrbitersEditMode } from '../../src/orbiter/edit/OrbitersEditMode';
import { TOGGLE_PARAMS } from '../../src/audio/modules/toggleDriver';

describe('loading an Orbiter', () => {
  it('turns every toggle off, in every dimension and line', () => {
    const pm = new ParameterManager();
    const dimensionList = [{ id: 'EW::I' }, { id: 'EW::II' }];
    for (const name of TOGGLE_PARAMS) pm.addMultidimensionalParameter(name, dimensionList.map((d) => d.id), 0, 0, 1, { scope: 'DIMENSION' });
    pm.setDimensionValue('x-toggle', 'EW::I', 1, null, Infinity, {});
    pm.setDimensionValue('z-toggle-3', 'EW::II', 1, null, Infinity, {});
    (OrbitersEditMode.prototype as unknown as { _resetToggles(this: unknown): void })._resetToggles.call({ paramManager: pm, dimensionList });
    expect(TOGGLE_PARAMS.flatMap((name) => dimensionList.map((d) => pm.getDimensionValue(name, d.id)))).toEqual(Array(TOGGLE_PARAMS.length * 2).fill(0));
  });
});
