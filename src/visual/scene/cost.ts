// The one cost resolver for scene effects (visual_design_standard.md, "Enablement — two layers, one
// resolver"). The graphics preset and performance mode decide, before anything mounts, what may mount
// and at what quality. No effect reads the preset: it is handed its quality at mount, and a change
// remounts it.

import { SCENE_GROUP_SPECS, type SceneGroup } from '../sceneGroups';

export type SceneQuality = 'low' | 'mid' | 'high';

export interface SceneCost {
  /** False: nothing mounts (performance mode). */
  mount: boolean;
  /** The highest tier that mounts: the low preset keeps to tier 0, what the scene already draws. */
  maxTier: 0 | 1;
  quality: SceneQuality;
}

const QUALITY: Readonly<Record<string, SceneQuality>> = { LOW: 'low', MID: 'mid', HIGH: 'high' };

/**
 * @param preset The active graphics preset key (`LOW` | `MID` | `HIGH`); anything else reads as mid.
 * @param performanceMode Performance mode on: no scene effect mounts.
 */
export function resolveSceneCost(preset: string | null | undefined, performanceMode: boolean): SceneCost {
  const quality = QUALITY[preset ?? ''] ?? 'mid';
  return Object.freeze({
    mount: !performanceMode,
    maxTier: quality === 'low' ? 0 : 1,
    quality,
  });
}

/** Whether a group's effect mounts at this cost. */
export const sceneMounts = (cost: SceneCost, group: SceneGroup): boolean => cost.mount && SCENE_GROUP_SPECS[group].tier <= cost.maxTier;
