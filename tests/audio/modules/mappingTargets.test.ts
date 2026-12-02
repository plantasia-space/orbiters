import { describe, expect, it } from 'vitest';
import { TARGET_KINDS } from '../../../src/rack/index';
import { captionOf, fixedTargetOf, moduleNameOf } from '../../../src/audio/modules/mappingTargets';

const V = 'world.I.visual.1';
// The dimension's slots, sound and visual: a mapping names either by its id.
const chain = [{ slotId: 'f', moduleId: 'ps.filters' }, { slotId: V, moduleId: 'ps.testGlow' }];

describe('what a mapping target is called', () => {
  it('names each kind as a module reads', () => {
    expect([moduleNameOf(chain, 'f'), moduleNameOf(chain, V), moduleNameOf(chain, 'mixer'), moduleNameOf(chain, 'moon.II')])
      .toEqual(['Filters', 'Test glow', 'Main mix', 'Moon II']);
  });

  it('keeps the ref when nothing holds the module', () => {
    expect([moduleNameOf([], 'gone'), moduleNameOf([], V)]).toEqual(['gone', V]);
  });

  it('captions each kind, and any switch the bypass', () => {
    expect([captionOf(chain, V, 'amount'), captionOf(chain, 'world.I', 'y'), captionOf(chain, 'mixer', 'moonLevel')]).toEqual(['Amount', 'Y', 'Moon']);
    expect(TARGET_KINDS.map((kind) => captionOf(chain, kind === 'slot' ? 'f' : kind === 'visual' ? V : kind === 'bodyAxis' ? 'world.I' : kind, 'bypass'))).toEqual(TARGET_KINDS.map(() => 'Bypass'));
  });
});

describe('the targets no slot holds', () => {
  it('reads a range and a value for the Main mix and a body axis', () => {
    expect(fixedTargetOf('mixer', 'moonLevel')).toMatchObject({ type: 'Main mix', param: { caption: 'Moon' } });
    expect(fixedTargetOf('world.II', 'x')).toMatchObject({ type: 'World II', param: { caption: 'X', min: 0, max: 1 } });
    // The Ring is a visual module: no fixed target.
    expect(fixedTargetOf('ring', 'tilt')).toBeUndefined();
  });

  it('names nothing for a slot, a Scene, or a parameter it does not have', () => {
    expect([fixedTargetOf('f', 'cutoff'), fixedTargetOf('f.scene', 'amount'), fixedTargetOf('mixer', 'gain'), fixedTargetOf('world.I', 'w'), fixedTargetOf('ring', 'bypass')]).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it('starts a body axis at the middle of its travel', () => {
    expect(fixedTargetOf('world.I', 'x')!.start()).toMatchObject({ min: 0, equilibrium: 0.5, max: 1 });
    expect(fixedTargetOf('mixer', 'moonLevel')!.start()).toEqual(expect.objectContaining({ curveLow: 'lin' }));
  });
});
