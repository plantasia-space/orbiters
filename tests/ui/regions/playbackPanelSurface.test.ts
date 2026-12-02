// @vitest-environment jsdom
/**
 * The Playback region reads the focused dimension's chain to pick its surface. The chains notify
 * once a frame while axes move, so a chain change that keeps the surface must not re-render it.
 */
import { Profiler, act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { PlaybackPanel } from '../../../src/ui/react/regions/PlaybackPanel';

// The surfaces themselves are tested on their own: here, which one shows.
vi.mock('../../../src/ui/react/regions/ArpSurface', () => ({ ArpSurface: () => h('div', { 'data-surface': 'arp' }) }));
// The roll's stand-in draws the surfaces it is handed as plain buttons (the real roll: a title with a dropdown).
type Surfaces = { options: ReadonlyArray<{ value: string; label: string }>; value: string; onChange?: (value: string) => void } | undefined;
const rollPick = (surfaces: Surfaces) => surfaces?.options.map((o) => h('button', { key: o.value, type: 'button', 'data-pick': o.value, onClick: () => surfaces.onChange?.(o.value) }, o.label));
vi.mock('../../../src/ui/react/regions/PianoRollSurface', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/ui/react/regions/PianoRollSurface')>()),
  PianoRollSurface: ({ surfaces }: { surfaces?: Surfaces }) => h('div', { 'data-surface': 'piano' }, rollPick(surfaces)),
  TrackRollSurface: ({ surfaces }: { surfaces?: Surfaces }) => h('div', { 'data-surface': 'waveform' }, rollPick(surfaces)),
}));
vi.mock('../../../src/ui/react/regions/StepsSurface', () => ({ StepsSurface: () => h('div', { 'data-surface': 'steps' }) }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe('PlaybackPanel surface', () => {
  it('mounts, and chain edits that keep the surface commit nothing', async () => {
    const engine = { setModuleChain: vi.fn(async () => true), setModuleParam: vi.fn(() => true), setModuleBypass: vi.fn(() => true) };
    const dimensionProvider = {
      getAvailableDimensions: () => [{ id: 'EW::I', label: 'I' }],
      getActiveDimensionId: () => 'EW::I',
      setActiveDimension: () => undefined,
    };
    const context = createEngineContext({ parameterManager: new ParameterManager(), audioEngineProvider: () => engine, dimensionProvider: dimensionProvider as never });
    // A track instrument from the start: the waveform (a chain without an instrument offers none).
    await context.modules.setChain('EW::I', [{ slotId: 'a', moduleId: 'ps.trackPlayer' }]);
    let commits = 0;
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(h(EngineProvider, { value: context }, h(Profiler, { id: 'p', onRender: () => { commits += 1; } }, h(PlaybackPanel))));
    });
    const settled = commits;
    await act(async () => {
      await context.modules.setChain('EW::I', [{ slotId: 'a', moduleId: 'ps.trackPlayer' }, { slotId: 'b', moduleId: 'ps.bitcrusher' }]);
      for (let i = 0; i < 20; i++) context.modules.setParam('EW::I', 'b', 'bits', 4 + (i % 8));
      await context.modules.setChain('EW::I', [{ slotId: 'a', moduleId: 'ps.granular' }]);
    });
    expect(commits).toBe(settled);
    expect(container.querySelector('[data-ui-react-region="playback"]')).not.toBeNull();
  });

  it('shows the piano roll first and each module surface loaded as tabs, and switches between them', async () => {
    const engine = { setModuleChain: vi.fn(async () => true), setModuleParam: vi.fn(() => true), setModuleBypass: vi.fn(() => true) };
    const dimensionProvider = {
      getAvailableDimensions: () => [{ id: 'EW::I', label: 'I' }],
      getActiveDimensionId: () => 'EW::I',
      setActiveDimension: () => undefined,
    };
    const base = createEngineContext({ parameterManager: new ParameterManager(), audioEngineProvider: () => engine, dimensionProvider: dimensionProvider as never });
    // The playback panel open.
    const panels = { ...base.panels, active: () => 'playback', list: () => [{ id: 'playback', action: 'playback', label: 'Playback' }], subscribe: () => () => undefined };
    const context = { ...base, panels } as typeof base;
    await context.modules.setChain('EW::I', [{ slotId: 'a', moduleId: 'ps.arpeggiator' }, { slotId: 's', moduleId: 'ps.subtractive' }]);
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(h(EngineProvider, { value: context }, h(PlaybackPanel)));
    });
    // The roll draws the surface title itself: the panel hands it every surface, nothing above it.
    expect(container.querySelector('[data-slot="surface-title"]')).toBeNull();
    expect(container.querySelector('[data-surface]')?.getAttribute('data-surface')).toBe('piano');
    const picks = [...container.querySelectorAll('[data-pick]')];
    expect(picks.map((b) => b.textContent)).toEqual(['Piano roll', 'Keys', 'Arpeggiator']);
    await act(async () => {
      (picks[2] as HTMLElement).click();
    });
    expect(container.querySelector('[data-surface]')?.getAttribute('data-surface')).toBe('arp');
    // The Arpeggiator's surface has no row of its own: the title sits above it (a row of tabs here, the
    // box being neither narrow nor tiny), the Arpeggiator's tab pressed.
    const title = container.querySelector('[data-slot="surface-title"]')!;
    expect([...title.querySelectorAll('button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['Piano roll', 'false'], ['Keys', 'false'], ['Arpeggiator', 'true']]);
    // A chain without the generator: the roll and Keys, titled by the roll.
    await act(async () => {
      await context.modules.setChain('EW::I', [{ slotId: 's', moduleId: 'ps.subtractive' }]);
    });
    expect(container.querySelector('[data-slot="surface-title"]')).toBeNull();
    expect([...container.querySelectorAll('[data-pick]')].map((b) => b.textContent)).toEqual(['Piano roll', 'Keys']);
    // Effects only, no instrument: the panel shows nothing (no surface is built), and an instrument
    // added brings it back.
    await act(async () => {
      await context.modules.setChain('EW::I', [{ slotId: 'b', moduleId: 'ps.bitcrusher' }]);
    });
    expect(container.querySelector('[data-surface]')).toBeNull();
    expect(container.querySelector('[data-slot="surface-title"]')).toBeNull();
    await act(async () => {
      await context.modules.setChain('EW::I', [{ slotId: 's', moduleId: 'ps.subtractive' }, { slotId: 'b', moduleId: 'ps.bitcrusher' }]);
    });
    expect(container.querySelector('[data-surface]')?.getAttribute('data-surface')).toBe('piano');
    expect(container.querySelector('[data-surface]')?.getAttribute('data-surface')).toBe('piano');
    container.remove();
  });
});
