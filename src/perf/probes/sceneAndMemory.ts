/**
 * @file src/perf/probes/sceneAndMemory.ts
 * @description The 3D side and the heap, read when a snapshot is taken.
 *
 * The scene already measures itself: `WorldSceneController` keeps a rolling frame window and the
 * renderer's counters on `window.__orbitersFrameStats` (the `?fps=1` overlay paints the same
 * object). This reads that object rather than timing frames a second time. The heap is Chromium's
 * `performance.memory`: deprecated and approximate, so it is only a trend between two snapshots.
 */
import { perfReader } from '../perf';

interface FrameStats {
  fps: number;
  frameTimeMs: number;
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  sceneProfile?: unknown;
}

export function installSceneAndMemoryProbes(): void {
  perfReader('scene', () => {
    const stats = (window as unknown as { __orbitersFrameStats?: FrameStats }).__orbitersFrameStats;
    if (!stats) return { available: false };
    const { fps, frameTimeMs, calls, triangles, geometries, textures, sceneProfile } = stats;
    return { available: true, fps, frameTimeMs, calls, triangles, geometries, textures, sceneProfile };
  });
  perfReader('memory', () => {
    const memory = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
    if (!memory) return { available: false };
    return { available: true, usedMB: Math.round(memory.usedJSHeapSize / 1048576), totalMB: Math.round(memory.totalJSHeapSize / 1048576) };
  });
}
