/**
 * The Studio's view of its note heads compiling (`headBuilds.ts`): per slot for a panel, any for
 * the shell's cursor. A UI bound to no voice reads the active one, as the engine context does, and
 * follows it when the focus moves; a UI bound to its own voice listens to the builds alone.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { anyHeadBuilding, headBuilding, onHeadBuilds } from '../../../../audio/modules/engines/faust/headBuilds';
import { useEngine } from '../../engine/EngineContext';
import type { EngineTile } from '../../engine/engineTypes';

function useBuildsOf(tile: EngineTile, followsFocus: boolean) {
  return useCallback((listener: () => void) => {
    const offBuilds = onHeadBuilds(listener);
    const offFocus = followsFocus ? tile.subscribe(listener) : null;
    return () => { offBuilds(); offFocus?.(); };
  }, [tile, followsFocus]);
}

export function useHeadBuilding(dimensionId: string | null | undefined, slotId: string): boolean {
  const { tile, voiceId } = useEngine();
  return useSyncExternalStore(useBuildsOf(tile, voiceId == null), () => !!dimensionId && headBuilding(tile.ownerVoiceId(), dimensionId, slotId));
}

export function useHeadsBuilding(): boolean {
  const { tile, voiceId } = useEngine();
  return useSyncExternalStore(useBuildsOf(tile, voiceId == null), () => anyHeadBuilding(tile.ownerVoiceId()));
}
