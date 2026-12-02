/**
 * Which note heads are compiling, per engine and dimension: one Orbiter's compile never shows on
 * another's panels, and a build clears with its own sync's token, or with none when a newer sync
 * takes the dimension.
 */
import { describe, it, expect, vi } from 'vitest';
import { anyHeadBuilding, clearHeadBuild, headBuilding, onHeadBuilds, setHeadBuild } from '../../../src/audio/modules/engines/faust/headBuilds';

describe('head builds', () => {
  it('marks the chain\'s slots for its own engine only', () => {
    setHeadBuild('voice-a', 'I', 1, ['world.I.sound.1']);
    expect(headBuilding('voice-a', 'I', 'world.I.sound.1')).toBe(true);
    expect(headBuilding(null, 'I', 'world.I.sound.1')).toBe(false);
    expect(anyHeadBuilding(null)).toBe(false);
    expect(anyHeadBuilding('voice-a')).toBe(true);
    clearHeadBuild('voice-a', 'I', 1);
    expect(anyHeadBuilding('voice-a')).toBe(false);
  });

  it('clears with its own token only, or with none for a newer sync', () => {
    const heard = vi.fn();
    const stop = onHeadBuilds(heard);
    setHeadBuild(null, 'I', 2, ['a', 'c']);
    clearHeadBuild(null, 'I', 1);
    expect(headBuilding(null, 'I', 'c')).toBe(true);
    clearHeadBuild(null, 'I');
    expect(anyHeadBuilding(null)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
  });
});
