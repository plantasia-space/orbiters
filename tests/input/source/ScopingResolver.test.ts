import { describe, it, expect } from 'vitest';
import {
  resolveScopedContext,
  DEFAULT_STACK_ID,
} from '../../../src/input/source/ScopingResolver';

/**
 * Characterization tests for the consolidated scope resolution (the world-mode controller's
 * active stack and dimension).
 *
 * `modeController` is passed explicitly everywhere so the tests don't depend on the active voice's
 * `worldMode` (the voice registry default).
 */

describe('resolveScopedContext — base resolve (SensorsController behaviour)', () => {
  it('falls back to deck-i / null when no controller is present', () => {
    expect(resolveScopedContext({ modeController: null })).toEqual({
      stackId: DEFAULT_STACK_ID,
      dimensionId: null,
    });
  });

  it('reads activeStackId and activeDimensionId off modes.edit', () => {
    const modeController = {
      modes: { edit: { activeStackId: 'deck-ii', activeDimensionId: 'EW::I' } },
    };
    expect(resolveScopedContext({ modeController })).toEqual({
      stackId: 'deck-ii',
      dimensionId: 'EW::I',
    });
  });

  it('defaults the stack to deck-i when edit mode has no activeStackId', () => {
    const modeController = { modes: { edit: { activeDimensionId: 'EW::II' } } };
    expect(resolveScopedContext({ modeController })).toEqual({
      stackId: DEFAULT_STACK_ID,
      dimensionId: 'EW::II',
    });
  });

  it('falls back to getActiveDimensionId() when activeDimensionId is absent', () => {
    const modeController = {
      modes: { edit: { activeStackId: 'deck-i' } },
      getActiveDimensionId: () => 'EW::III',
    };
    expect(resolveScopedContext({ modeController }).dimensionId).toBe('EW::III');
  });

  it('prefers activeDimensionId over getActiveDimensionId()', () => {
    const modeController = {
      modes: { edit: { activeDimensionId: 'EW::I' } },
      getActiveDimensionId: () => 'EW::SHOULD-NOT-WIN',
    };
    expect(resolveScopedContext({ modeController }).dimensionId).toBe('EW::I');
  });

  it('normalizes an undefined getActiveDimensionId() result to null', () => {
    const modeController = {
      modes: { edit: { activeStackId: 'deck-i' } },
      getActiveDimensionId: () => undefined,
    };
    expect(resolveScopedContext({ modeController }).dimensionId).toBeNull();
  });

  it('resolves no dimension when nothing is active', () => {
    const modeController = { modes: { edit: { activeStackId: 'deck-i' } } };
    expect(resolveScopedContext({ modeController }).dimensionId).toBeNull();
  });
});
