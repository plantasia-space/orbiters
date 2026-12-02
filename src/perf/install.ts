/**
 * @file src/perf/install.ts
 * @description Turns the measurement on for this page load, when `?perf=` asks for it, and hands the
 * page's console and the runner (`perf/run.ts`) one object: `window.__orbitersPerf`.
 *
 *   __orbitersPerf.reset()        start a window (what came before is not counted)
 *   __orbitersPerf.snapshot()     everything measured since, as JSON
 *   __orbitersPerf.handle(key)    what the app exposed to drive scenarios (`perfExpose`)
 *   __orbitersPerf.scenario(step, options)   put the app in a state / run a scripted load
 *
 * Call it first thing at boot: the observer probe has to be in place before anything builds one.
 */
import { PERF_DIAG, PERF_MODE, PERF_ON, perfHandle, perfReset, perfSnapshot } from './perf';
import { installAudioProbe } from './probes/audio';
import { installMainThreadProbe } from './probes/mainThread';
import { installObserverProbe } from './probes/observers';
import { installSceneAndMemoryProbes } from './probes/sceneAndMemory';
import { runScenarioStep } from './scenarios';

export interface OrbitersPerf {
  mode: typeof PERF_MODE;
  reset: typeof perfReset;
  snapshot: typeof perfSnapshot;
  handle: typeof perfHandle;
  scenario: typeof runScenarioStep;
}

declare global {
  interface Window {
    __orbitersPerf?: OrbitersPerf;
  }
}

let installed = false;

export function installPerf(): void {
  if (!PERF_ON || installed || typeof window === 'undefined') return;
  installed = true;
  if (PERF_DIAG) installObserverProbe();
  installMainThreadProbe();
  installAudioProbe();
  installSceneAndMemoryProbes();
  perfReset();
  window.__orbitersPerf = { mode: PERF_MODE, reset: perfReset, snapshot: perfSnapshot, handle: perfHandle, scenario: runScenarioStep };
  console.info(`[perf] measuring (${PERF_MODE}); window.__orbitersPerf`);
}
