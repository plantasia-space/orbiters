/**
 * @file src/perf/probes/mainThread.ts
 * @description The main thread's health: every frame's duration, the long tasks and long animation
 * frames that blocked it (with the scripts behind them where the browser says), and how long an
 * input waited to be painted. Everything the UI and the engine's main-thread work cost ends up here.
 *
 * Long animation frames and event timing are Chromium's; each is asked for only where the browser
 * lists it, and a snapshot says which ones ran.
 */
import { perfCount, perfOnReset, perfReader, perfSample } from '../perf';

/** A frame this much over the 60 Hz budget is one the eye can lose. */
const DROPPED_MS = 1000 / 60 * 1.5;

const supported = (type: string) =>
  typeof PerformanceObserver !== 'undefined' && (PerformanceObserver.supportedEntryTypes ?? []).includes(type);

/** The scripts long animation frames blame, summed by source, for the snapshot's top list. */
const blame = new Map<string, number>();

interface LoafScript {
  sourceURL?: string;
  sourceFunctionName?: string;
  invoker?: string;
  duration: number;
}

function scriptKey(script: LoafScript): string {
  const file = (script.sourceURL ?? '').split('?')[0].split('/').slice(-2).join('/');
  return `${script.sourceFunctionName || script.invoker || '?'} @ ${file || '?'}`;
}

export function installMainThreadProbe(): void {
  let last = 0;
  const tick = (now: number) => {
    if (last) {
      const frame = now - last;
      perfSample('frame.ms', frame);
      if (frame > DROPPED_MS) perfCount('frame.dropped');
    }
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  // A reset starts the next interval fresh, not from a frame measured before it.
  perfOnReset(() => {
    last = 0;
    blame.clear();
  });

  const observed: string[] = [];
  if (supported('longtask')) {
    observed.push('longtask');
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        perfCount('longtask.count');
        perfSample('longtask.ms', entry.duration);
      }
    }).observe({ type: 'longtask' });
  }
  if (supported('long-animation-frame')) {
    observed.push('long-animation-frame');
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { blockingDuration?: number; scripts?: LoafScript[] })[]) {
        perfCount('loaf.count');
        perfSample('loaf.ms', entry.duration);
        perfSample('loaf.blockingMs', entry.blockingDuration ?? 0);
        for (const script of entry.scripts ?? []) blame.set(scriptKey(script), (blame.get(scriptKey(script)) ?? 0) + script.duration);
      }
    }).observe({ type: 'long-animation-frame', buffered: false });
  }
  // Every pointer move, from the input to the start of the next frame that can show it: what a
  // finger dragging a knob feels, for fast moves as well as slow ones.
  window.addEventListener('pointermove', (event) => {
    const at = event.timeStamp;
    requestAnimationFrame((frameStart) => perfSample('input.pointer.toFrameMs', Math.max(0, frameStart - at)));
  }, { capture: true, passive: true });
  if (supported('event')) {
    observed.push('event');
    // The browser's own account of the slow ones (it reports nothing under 16 ms): input to paint,
    // and how long the input waited before its handlers ran.
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { processingStart: number; processingEnd: number })[]) {
        const kind = entry.name.startsWith('pointer') || entry.name.startsWith('mouse') || entry.name.startsWith('touch') ? 'pointer' : entry.name;
        perfSample(`input.${kind}.slowMs`, entry.duration);
        perfSample(`input.${kind}.slowDelayMs`, entry.processingStart - entry.startTime);
      }
    }).observe({ type: 'event', durationThreshold: 16, buffered: false } as PerformanceObserverInit);
  }

  perfReader('main', () => ({
    observed,
    topScripts: [...blame]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([script, ms]) => ({ script, ms: Math.round(ms * 10) / 10 })),
  }));
}
