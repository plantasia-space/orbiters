// @vitest-environment jsdom
/**
 * A dimension switched off is off everywhere: it leaves the list the keys, MIDI, the selector and
 * the play capabilities read, it can't be made active, and if it was the active one the last one
 * still on takes over.
 */
import { describe, expect, it } from 'vitest';
import { ParameterManager } from '../../src/core/ParameterManager';
import { OrbitersEditMode } from '../../src/orbiter/edit/OrbitersEditMode';

function editMode() {
  const mode = new OrbitersEditMode({ parameterManager: new ParameterManager(), voiceId: 'V' });
  const ids = mode.getAvailableDimensions().map((d: { id: string }) => d.id);
  return { mode, ids };
}

describe('dimensions switched off in the edit mode', () => {
  it('offers only the first ones switched on, and all of them again when cleared', () => {
    const { mode, ids } = editMode();
    expect(ids.length).toBeGreaterThanOrEqual(3);
    mode.setEnabledDimensionCount(1);
    expect(mode.getAvailableDimensions().map((d: { id: string }) => d.id)).toEqual([ids[0]]);
    mode.setEnabledDimensionCount(null);
    expect(mode.getAvailableDimensions().map((d: { id: string }) => d.id)).toEqual(ids);
  });

  it('refuses to make an off dimension active', () => {
    const { mode, ids } = editMode();
    mode.setEnabledDimensionCount(2);
    expect(mode.setActiveDimension(ids[2])).toBe(false);
    expect(mode.getActiveDimensionId()).not.toBe(ids[2]);
  });

  it('moves the active dimension to the last one on when it is switched off', () => {
    const { mode, ids } = editMode();
    mode.setActiveDimension(ids[2]);
    mode.setEnabledDimensionCount(2);
    expect(mode.getActiveDimensionId()).toBe(ids[1]);
  });
});
