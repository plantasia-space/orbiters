/**
 * @file src/ui/react/regions/voiceDimension.ts
 * @description Small hooks on the dimension play shows, for surfaces that need no more of play's
 * monitor than that (the waveform's grains): which dimension it is, and whether its grain instrument's
 * Panel 2D is on.
 */
import { useSyncExternalStore } from 'react';

import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { useEngineDims, useEngineModules } from '../engine/EngineContext';
import { useEngineSubscription } from '../engine/useEngineSubscription';
import { SCENE_CATALOG } from '../../../visual/scene/catalog';
import { useStageSlots } from './stageSlots';

/** The dimension play shows: in the Studio, a Moon or Star dimension picked; otherwise the World's active one. */
export function useVoiceDimension(): string | null {
  const dims = useEngineDims();
  useEngineSubscription(dims);
  const pinned = useStageSlots()?.axesDimension;
  return pinned ?? dims.active() ?? dims.list()[0]?.id ?? null;
}

/**
 * Whether play shows the grains of the active dimension's grain instrument: its Panel 2D is on (or
 * the dimension has none). A boolean read from the store, so axis-driven frames re-render nothing.
 */
export function useGrainsShown(): boolean {
  const modules = useEngineModules();
  const dimensionId = useVoiceDimension();
  return useSyncExternalStore(modules.subscribe, () => {
    if (!dimensionId) return true;
    const slot = modules.getChains()[dimensionId]?.find((s) => {
      const scene = MODULE_CATALOG.get(s.moduleId)?.manifest.scene;
      return SCENE_CATALOG.forGroup(scene)?.manifest.link === 'grains';
    });
    return !slot || (modules.getAxes()[dimensionId]?.panels.find((panel) => panel.slotId === slot.slotId)?.on ?? true);
  });
}

