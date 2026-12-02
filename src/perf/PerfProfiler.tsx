/**
 * @file src/perf/PerfProfiler.tsx
 * @description A React subtree's commits and their time, under a name. Diagnostic only: React
 * times renders in its development and profiling builds, and the Profiler itself costs a little,
 * so with the perf flag off (or in `gate`) this is its children and nothing else.
 */
import { Profiler, type ProfilerOnRenderCallback, type ReactNode } from 'react';
import { PERF_BUILD, PERF_DIAG, perfCount, perfSample } from './perf';

const onRender: ProfilerOnRenderCallback = (id, phase, actualDuration) => {
  perfCount(`react.${id}.commits`);
  if (phase === 'mount') perfCount(`react.${id}.mounts`);
  perfSample(`react.${id}.ms`, actualDuration);
};

export function PerfProfiler({ id, children }: { id: string; children: ReactNode }) {
  if (!PERF_BUILD || !PERF_DIAG) return <>{children}</>;
  return (
    <Profiler id={id} onRender={onRender}>
      {children}
    </Profiler>
  );
}
