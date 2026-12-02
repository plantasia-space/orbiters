import { describe, it, expect } from 'vitest';

import { startingRack } from '../../../src/ui/react/studio/rack/stageRack';
import { orbiterLoad, type RackLike } from '../../../src/audio/modules/moduleLoad';

describe('module load of a default Orbiter', () => {
  it('is light, and holds only the player and the channels', () => {
    const load = orbiterLoad(startingRack() as unknown as RackLike);
    expect(load.step).toBe('light');
    expect(load.parts.map((part) => part.moduleId).sort()).toEqual(['ps.channel', 'ps.trackPlayer']);
    // Plumbing, not a choice: none of it is heavy enough to be named in the breakdown.
    expect(Math.max(...load.parts.map((part) => part.weight))).toBeLessThan(3);
  });
});
