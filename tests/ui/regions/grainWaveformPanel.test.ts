// @vitest-environment jsdom
/**
 * The grains over the waveform follow the grain instrument's Panel 2D: off, the layer holds no
 * subscription to the engine's grains (no work at all); on, it listens.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const listeners = new Set<() => void>();
const state = { panelOn: true };
const modules = {
  subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
  getChains: () => ({ I: [{ slotId: 'g', moduleId: 'ps.granular' }] }),
  getAxes: () => ({ I: { panels: [{ slotId: 'g', on: state.panelOn, show: 'screen' }] } }),
};
const dims = { subscribe: () => () => {}, active: () => 'I', list: () => [{ id: 'I' }] };
const source = { addGrainListener: vi.fn(() => vi.fn()), peekParams: () => ({ positionSpray: 0 }) };
const grains = { observe: (listener: (s: typeof source | null) => void) => { listener(source); return () => {}; } };

vi.mock('../../../src/ui/react/engine/EngineContext', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useEngineModules: () => modules,
  useEngineDims: () => dims,
  useEngineGrains: () => grains,
}));

const { GrainWaveformLayer } = await import('../../../src/ui/react/regions/GrainWaveformLayer');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('the grains over the waveform', () => {
  it('listen only while the grain instrument\'s Panel 2D is on', () => {
    state.panelOn = false;
    root = createRoot(document.body.appendChild(document.createElement('div')));
    act(() => root!.render(h(GrainWaveformLayer, { pxPerSec: 100 })));
    expect(source.addGrainListener).not.toHaveBeenCalled();

    state.panelOn = true;
    act(() => listeners.forEach((l) => l()));
    expect(source.addGrainListener).toHaveBeenCalledTimes(1);
    const unsubscribe = source.addGrainListener.mock.results[0].value;

    state.panelOn = false;
    act(() => listeners.forEach((l) => l()));
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
