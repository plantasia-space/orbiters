/**
 * The Star's fixed targets (a World or Moon axis, the Main mix) take one Star mapping in all: the drawer
 * locks one that another Star dimension holds, by an axis or a toggle.
 */
import { describe, expect, it } from 'vitest';
import { startingRack, starHolderOf, type Rack } from '../../../src/ui/react/studio/rack/stageRack';
import { withBodies } from '../../fixtures/withBodies';

const mapping = (module: string, parameter: string) => ({ module, parameter, min: -180, equilibrium: 0, max: 180, curve: 'linear' }) as never;

function withStar(edit: (rack: Rack) => void): Rack {
  const rack = structuredClone(withBodies(startingRack())) as Rack;
  edit(rack);
  return rack;
}

describe('starHolderOf', () => {
  it('names the other Star dimension and the axis that hold a World axis, and none for its own', () => {
    const rack = withStar((r) => { r.bodies.star!.dimensions[0].axes.y.mappings.push(mapping('world.I', 'x')); });
    expect(starHolderOf(rack, 'II', 'world.I', 'x')).toEqual({ dimension: 'I', axis: 'y', by: 'axis' });
    expect(starHolderOf(rack, 'I', 'world.I', 'x')).toBeNull();
    expect(starHolderOf(rack, 'II', 'world.I', 'y')).toBeNull();
  });

  it('counts a toggle that holds it', () => {
    const rack = withStar((r) => { r.bodies.star!.dimensions[0].toggles[0].z.mappings.push({ module: 'mixer', parameter: 'worldMute', value: 'on' } as never); });
    expect(starHolderOf(rack, 'III', 'mixer', 'worldMute')).toEqual({ dimension: 'I', axis: 'z', by: 'toggle' });
  });
});
