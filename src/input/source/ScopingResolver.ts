/**
 * @file src/input/source/ScopingResolver.ts
 * @description Single source of truth for "which stack / dimension is active".
 *
 * Before this, the input sources each hand-rolled their own `getScopedContext()` that read
 * the same `window.__orbitersWorldMode` global with subtly different fallback chains. This
 * consolidates that resolution into one pure helper so the seam is defined once.
 * SensorsController delegates here; MIDIController keeps its own variant (with extra
 * stack/DOM fallbacks) until it joins the seam.
 *
 * No mutation, no DOM writes — it only reads the world-mode controller and returns the resolved
 * scope.
 */

import { voiceRegistry } from '../../voice/VoiceRegistry';

/** The active scope an input source pushes into. */
export interface ScopedContext {
  /** The active stack, e.g. `deck-i`. Never null — falls back to {@link DEFAULT_STACK_ID}. */
  stackId: string;
  /** The active dimension id, or null when nothing is active and no fallback resolved one. */
  dimensionId: string | null;
}

/** The slice of the world-mode controller the scope resolution reads. */
export interface ModeControllerLike {
  modes?: {
    edit?: {
      activeStackId?: string | null;
      activeDimensionId?: string | null;
    } | null;
  } | null;
  /** Legacy accessor some controllers expose instead of `modes.edit.activeDimensionId`. */
  getActiveDimensionId?: () => string | null | undefined;
}

export interface ResolveScopeOptions {
  /**
   * The world-mode controller. Defaults to the active voice's `worldMode` (from the voice
   * registry) when omitted; pass `null` explicitly (or any value) to override — useful for tests/SSR.
   */
  modeController?: ModeControllerLike | null;
}

/** The stack id used when the world-mode controller has no active stack. */
export const DEFAULT_STACK_ID = 'deck-i';

/** Read the active voice's world-mode controller (null when no voice is active). */
function defaultModeController(): ModeControllerLike | null {
  return (voiceRegistry.getActive()?.worldMode as ModeControllerLike | undefined) ?? null;
}

/**
 * Resolve the active `{ stackId, dimensionId }` scope.
 *
 * Resolution order for `dimensionId`:
 *   1. `modeController.modes.edit.activeDimensionId`
 *   2. `modeController.getActiveDimensionId()` (if it's a function)
 * Neither: null.
 */
export function resolveScopedContext(options: ResolveScopeOptions = {}): ScopedContext {
  const modeController =
    'modeController' in options ? options.modeController : defaultModeController();
  const editMode = modeController?.modes?.edit ?? null;
  const stackId = editMode?.activeStackId ?? DEFAULT_STACK_ID;

  let dimensionId: string | null = null;
  if (editMode?.activeDimensionId) {
    dimensionId = editMode.activeDimensionId;
  } else if (typeof modeController?.getActiveDimensionId === 'function') {
    dimensionId = modeController.getActiveDimensionId() ?? null;
  }

  return { stackId, dimensionId };
}
