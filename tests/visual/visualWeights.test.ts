import { describe, expect, it } from 'vitest';

import { SCENE_CATALOG } from '../../src/visual/scene/catalog';
import { HEAVIEST_VISUAL, REFERENCE_MODULE, visualWeight, weighedVisualModules } from '../../src/visual/visualWeights';

describe('visual module weights', () => {
  it('weighs every visual module the picker offers', () => {
    // The tests' stand-in module is not one an author can pick.
    const offered = SCENE_CATALOG.list().map(({ manifest }) => manifest.id).filter((id) => id !== 'ps.testGlow');
    expect(offered.filter((id) => visualWeight(id) === null)).toEqual([]);
    // And nothing the catalog no longer has.
    expect(weighedVisualModules().filter((id) => !offered.includes(id))).toEqual([]);
  });

  it('is relative to its reference module', () => {
    expect(visualWeight(REFERENCE_MODULE)).toBe(1);
    expect(HEAVIEST_VISUAL).toBeGreaterThanOrEqual(1);
    expect(visualWeight('ps.nothing')).toBeNull();
  });
});
