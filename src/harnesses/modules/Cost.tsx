/**
 * What each screen costs (run it on dev and on a branch to compare): each drawn alone in the desktop monitor's box (374 × 145,
 * its plot 105 px), playing, its clock running, at the LOW tier's 15 fps for two seconds. A frame is
 * timed from the tick to its commit (the screen's values and scene built, React's render and the DOM
 * written; not the paint). Nodes are the screen's SVG elements once it has run. One screen at a time.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'plantasia.space-design/react';
import { ModuleScreen, type ModuleScreenProps } from 'plantasia.space-design/react/module-components';
import { moduleScreenProps } from '../../audio/modules/panel';
import type { HarnessModule } from './groups';

const FPS = 15;
const RUN_MS = 2000;
const BOX = { width: 374, plot: 105 } as const;

export interface CostResult { nodes: number; paths: number; mean: number; p95: number }
type Job = { module: HarnessModule };

export function CostTable({ modules }: { modules: readonly HarnessModule[] }) {
  const jobs = useMemo<Job[]>(() => modules.map((module) => ({ module })), [modules]);
  const [results, setResults] = useState<Record<string, CostResult>>({});
  const [running, setRunning] = useState<number | null>(null);
  const key = (job: Job) => job.module.short;
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12 }}>
      <Button size="sm" variant="outline" disabled={running !== null || !jobs.length} onClick={() => { setResults({}); setRunning(0); }}>Measure {jobs.length} screens</Button>
      <span style={{ opacity: 0.7 }}>{running !== null ? `${running + 1} / ${jobs.length} · ${jobs[running]?.module.name}` : 'Desktop box, playing, 15 fps, 2 s each.'}</span>
    </div>
    <table data-cost-table="" style={{ fontSize: 12, borderCollapse: 'collapse' }}>
      <thead><tr>{['Module', 'Nodes', 'Paths', 'Frame (ms, mean / p95)'].map((h) => <th key={h} style={{ textAlign: 'left', padding: '4px 10px', borderBottom: '1px solid var(--border)' }}>{h}</th>)}</tr></thead>
      <tbody>{modules.map((module) => {
        const r = results[module.short];
        return <tr key={module.id} data-module={module.short}>
          <td style={{ padding: '3px 10px' }}>{module.name}</td>
          <td style={{ padding: '3px 10px' }}>{r ? r.nodes : ''}</td>
          <td style={{ padding: '3px 10px' }}>{r ? r.paths : ''}</td>
          <td style={{ padding: '3px 10px' }}>{r ? `${r.mean.toFixed(2)} / ${r.p95.toFixed(2)}` : ''}</td>
        </tr>;
      })}</tbody>
    </table>
    {running !== null && jobs[running] ? <Probe key={key(jobs[running])} job={jobs[running]} onDone={(result) => {
      setResults((was) => ({ ...was, [key(jobs[running])]: result }));
      setRunning(running + 1 < jobs.length ? running + 1 : null);
    }} /> : null}
  </div>;
}

function Probe({ job, onDone }: { job: Job; onDone: (result: CostResult) => void }) {
  const { definition } = job.module;
  const [t, setT] = useState(0);
  const started = useRef(0);
  const times = useRef<number[]>([]);
  const box = useRef<HTMLDivElement | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const screen = useMemo(() => {
    const { side: _side, sideRatio: _ratio, plotHeight: _height, ...main } = moduleScreenProps(definition, {}, { playing: true, readings: { clock: t, lfo: (t * 0.5) % 1 } }) ?? {};
    return main as ModuleScreenProps;
  }, [definition, t]);
  useLayoutEffect(() => {
    if (started.current) times.current.push(performance.now() - started.current);
  }, [t]);
  useEffect(() => {
    const begin = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      if (now - begin > RUN_MS) {
        clearInterval(timer);
        const sorted = [...times.current].sort((a, b) => a - b);
        const svg = box.current?.querySelectorAll('svg *') ?? [];
        done.current({
          nodes: svg.length,
          paths: box.current?.querySelectorAll('svg path').length ?? 0,
          mean: sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length),
          p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
        });
        return;
      }
      started.current = performance.now();
      setT(now / 1000);
    }, 1000 / FPS);
    return () => clearInterval(timer);
  }, []);
  return <div ref={box} style={{ width: BOX.width, outline: '1px dashed var(--border)' }}>
    <ModuleScreen {...screen} label={screen.label ?? definition.manifest.type} plotHeight={BOX.plot} bare readOnly size="m" />
  </div>;
}
