/**
 * @file src/perf/probes/observers.ts
 * @description What ResizeObserver and MutationObserver callbacks cost the page: how many run, how
 * many records they get, and the time spent inside them (their forced layouts included).
 *
 * Diagnostic only: it wraps both constructors for the whole page, so the observers it measures run
 * a little slower than they would bare. It must install before anything builds an observer (the
 * app's boot, before React mounts); observers built earlier are not seen.
 */
import { perfCount, perfSample } from '../perf';

type Callback<R> = (records: R[], observer: unknown) => void;

function wrap<R>(name: string, Original: new (callback: Callback<R>) => unknown) {
  return class extends (Original as new (callback: Callback<R>) => object) {
    constructor(callback: Callback<R>) {
      perfCount(`observer.${name}.created`);
      super((records: R[], observer: unknown) => {
        const start = performance.now();
        try {
          callback(records, observer);
        } finally {
          perfCount(`observer.${name}.callbacks`);
          perfCount(`observer.${name}.records`, records.length);
          perfSample(`observer.${name}.ms`, performance.now() - start);
        }
      });
    }
  };
}

export function installObserverProbe(): void {
  if (typeof window === 'undefined') return;
  if (typeof window.ResizeObserver === 'function') {
    window.ResizeObserver = wrap('resize', window.ResizeObserver) as unknown as typeof ResizeObserver;
  }
  if (typeof window.MutationObserver === 'function') {
    window.MutationObserver = wrap('mutation', window.MutationObserver) as unknown as typeof MutationObserver;
  }
}
