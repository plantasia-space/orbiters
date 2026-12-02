/**
 * @file src/ui/react/regions/usePerformanceMode.ts
 * @description React bridge to the performance-mode preference (`src/config/performanceMode.ts`).
 *
 * The preference module is the single owner — plain JS, because the scene controller and the boot
 * path read it long before React mounts. This hook only subscribes, so the more-menu toggle can show
 * the live state and every orbiter tile in the window flips together from one click.
 */
import { useSyncExternalStore } from 'react';
import {
  isPerformanceModeEnabled,
  subscribePerformanceMode,
} from '../../../config/performanceMode';

function subscribe(onChange: () => void): () => void {
  return subscribePerformanceMode(onChange);
}

export function usePerformanceModeEnabled(): boolean {
  return useSyncExternalStore(subscribe, isPerformanceModeEnabled, () => false);
}
