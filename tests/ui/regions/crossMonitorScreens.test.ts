// @vitest-environment jsdom
// Play's monitor draws the Panels that are on, in their order, row by row over the knobs, each screen
// with the same live feeds as the Studio's panel: a MIDI effect's screen there sees the notes the head
// plays and the Orbiter's tonality, not a still picture.
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { MonitorGrid, MonitorProvider } from '../../../src/ui/react/regions/CrossMonitor';
import { InfoPanelStoreProvider } from '../../../src/ui/react/regions/InfoPanelStoreContext';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { NO_VOICE_AXES } from '../../../src/audio/modules/axisNames';
import { moduleScreenProps } from '../../../src/audio/modules/panel';
import type { ModuleScreenOptions } from '../../../src/audio/modules/schema';

vi.mock('../../../src/audio/modules/panel', async (original) => {
  const actual = await original<typeof import('../../../src/audio/modules/panel')>();
  return { ...actual, moduleScreenProps: vi.fn(actual.moduleScreenProps) };
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * The Engine Monitor as the stage mounts it: the columns over the knobs' row. jsdom lays nothing out, so the room is given: a 1440 × 900 stage, the row 1100 px wide at its foot (three columns).
 */
function mount(context: ReturnType<typeof createEngineContext>) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const box = this.classList.contains('orbiters-react-ui__xyz-row') ? { top: 700, width: 1100, height: 180 }
      : this.classList.contains('orbiters-react-ui__monitor-stack') ? { top: 400, width: 354, height: 288 }
        : { top: 0, width: 1440, height: 900 };
    return { x: 0, y: box.top, left: 0, right: box.width, bottom: box.top + box.height, ...box, toJSON: () => ({}) } as DOMRect;
  });
  host = document.createElement('div');
  host.className = 'orbiters-react-ui';
  document.body.appendChild(host);
  root = createRoot(host);
  const stage = h(InfoPanelStoreProvider, null,
    h(MonitorProvider, null, h('div', { className: 'orbiters-react-ui__xyz-row' }, h(MonitorGrid))));
  act(() => root!.render(h(EngineProvider, { value: context }, stage)));
  return host;
}

const WORLD = ['EW::I', 'EW::II', 'EW::III'];
/** Each slot's Panel on, showing its screen, in this order. */
const panels = (...slotIds: string[]) => slotIds.map((slotId) => ({ slotId, on: true, show: 'screen' as const }));

describe("play's monitor screens", () => {
  it("hand a MIDI effect's screen the notes reaching it", async () => {
    vi.useFakeTimers();
    const scale = MODULE_CATALOG.get('ps.scale')!;
    const scaleCalls = () => vi.mocked(moduleScreenProps).mock.calls.filter(([definition]) => definition === scale);
    const parameterManager = new ParameterManager();
    parameterManager.addMultidimensionalParameter('x', WORLD, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    const dimensionProvider = {
      getAvailableDimensions: () => WORLD.map((id) => ({ id, label: id })),
      getActiveDimensionId: () => 'EW::I',
      setActiveDimension: () => undefined,
    };
    // The head struck E3 a moment ago.
    const audioEngine = { recentNotes: () => [{ key: 64, velocity: 100, at: performance.now() - 50 }] };
    const context = createEngineContext({ parameterManager, dimensionProvider, audioEngineProvider: () => audioEngine } as unknown as Parameters<typeof createEngineContext>[0]);
    void context.modules.setChain('EW::I', [{ slotId: 's', moduleId: 'ps.scale', params: {} }]);
    context.modules.setAxes('EW::I', {
      ...NO_VOICE_AXES,
      panels: panels('s'),
      mappings: { ...NO_VOICE_AXES.mappings, x: [{ module: 's', parameter: 'transpose', min: -12, max: 5, equilibrium: 0 }] },
    } as never);
    mount(context);
    expect(scaleCalls().length).toBeGreaterThan(0);
    await act(async () => { vi.advanceTimersByTime(250); });
    const calls = scaleCalls();
    const options = calls[calls.length - 1][2] as ModuleScreenOptions | undefined;
    expect(options?.context?.notesIn?.map((note) => note.k)).toEqual([64]);
    expect(options?.context?.tonality).toBeDefined();
  });

  it("hand a MIDI effect's screen the notes the program's tap before it reports, over the head's", async () => {
    vi.useFakeTimers();
    const scale = MODULE_CATALOG.get('ps.scale')!;
    const scaleCalls = () => vi.mocked(moduleScreenProps).mock.calls.filter(([definition]) => definition === scale);
    const parameterManager = new ParameterManager();
    parameterManager.addMultidimensionalParameter('x', WORLD, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    const dimensionProvider = {
      getAvailableDimensions: () => WORLD.map((id) => ({ id, label: id })),
      getActiveDimensionId: () => 'EW::I',
      setActiveDimension: () => undefined,
    };
    // The keys struck E3; the tap after the entry saw C#3 (what really reached the first module).
    const at = performance.now() - 50;
    const audioEngine = {
      recentNotes: () => [{ key: 64, velocity: 1, at }],
      hopNotes: (_dimension: string, place: 'in' | number) => (place === 'in' ? { sounding: [], recent: [{ key: 61, velocity: 1, at }] } : null),
    };
    const context = createEngineContext({ parameterManager, dimensionProvider, audioEngineProvider: () => audioEngine } as unknown as Parameters<typeof createEngineContext>[0]);
    void context.modules.setChain('EW::I', [{ slotId: 's', moduleId: 'ps.scale', params: {} }]);
    context.modules.setAxes('EW::I', {
      ...NO_VOICE_AXES,
      panels: panels('s'),
      mappings: { ...NO_VOICE_AXES.mappings, x: [{ module: 's', parameter: 'transpose', min: -12, max: 5, equilibrium: 0 }] },
    } as never);
    mount(context);
    await act(async () => { vi.advanceTimersByTime(250); });
    const calls = scaleCalls();
    const options = calls[calls.length - 1][2] as ModuleScreenOptions | undefined;
    expect(options?.context?.notesIn?.map((note) => note.k)).toEqual([61]);
  });

  it("hand a MIDI effect after a generator the notes from the generator's tap", async () => {
    vi.useFakeTimers();
    const scale = MODULE_CATALOG.get('ps.scale')!;
    const scaleCalls = () => vi.mocked(moduleScreenProps).mock.calls.filter(([definition]) => definition === scale);
    const parameterManager = new ParameterManager();
    parameterManager.addMultidimensionalParameter('x', WORLD, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    const dimensionProvider = {
      getAvailableDimensions: () => WORLD.map((id) => ({ id, label: id })),
      getActiveDimensionId: () => 'EW::I',
      setActiveDimension: () => undefined,
    };
    // The Arpeggiator (slot 0) played G3; the main thread alone could not know it.
    const at = performance.now() - 50;
    const audioEngine = {
      recentNotes: () => [{ key: 60, velocity: 1, at }],
      hopNotes: (_dimension: string, place: 'in' | number) => (place === 0 ? { sounding: [], recent: [{ key: 67, velocity: 1, at }] } : null),
    };
    const context = createEngineContext({ parameterManager, dimensionProvider, audioEngineProvider: () => audioEngine } as unknown as Parameters<typeof createEngineContext>[0]);
    void context.modules.setChain('EW::I', [{ slotId: 'a', moduleId: 'ps.arpeggiator', params: {} }, { slotId: 's', moduleId: 'ps.scale', params: {} }] as never);
    context.modules.setAxes('EW::I', {
      ...NO_VOICE_AXES,
      panels: panels('s'),
      mappings: { ...NO_VOICE_AXES.mappings, x: [{ module: 's', parameter: 'transpose', min: -12, max: 5, equilibrium: 0 }] },
    } as never);
    mount(context);
    await act(async () => { vi.advanceTimersByTime(250); });
    const calls = scaleCalls();
    const options = calls[calls.length - 1][2] as ModuleScreenOptions | undefined;
    expect(options?.context?.notesIn?.map((note) => note.k)).toEqual([67]);
  });

  it('keep the notes while an axis moves a MIDI effect before it every frame', async () => {
    vi.useFakeTimers();
    const pitch = MODULE_CATALOG.get('ps.pitch')!;
    const pitchCalls = () => vi.mocked(moduleScreenProps).mock.calls.filter(([definition]) => definition === pitch);
    const parameterManager = new ParameterManager();
    parameterManager.addMultidimensionalParameter('x', WORLD, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    const dimensionProvider = {
      getAvailableDimensions: () => WORLD.map((id) => ({ id, label: id })),
      getActiveDimensionId: () => 'EW::I',
      setActiveDimension: () => undefined,
    };
    const audioEngine = { recentNotes: () => [{ key: 60, velocity: 100, at: performance.now() - 50 }] };
    const context = createEngineContext({ parameterManager, dimensionProvider, audioEngineProvider: () => audioEngine } as unknown as Parameters<typeof createEngineContext>[0]);
    const chainAt = (transpose: number) => context.modules.setChain('EW::I', [
      { slotId: 's', moduleId: 'ps.scale', params: { followTonality: 'own', scale: 'chromatic', transpose } },
      { slotId: 'p', moduleId: 'ps.pitch', params: {} },
    ] as never);
    void chainAt(0);
    context.modules.setAxes('EW::I', {
      ...NO_VOICE_AXES,
      panels: panels('s', 'p'),
      mappings: { ...NO_VOICE_AXES.mappings, x: [{ module: 'p', parameter: 'semitones', min: -12, max: 12, equilibrium: 0 }] },
    } as never);
    mount(context);
    // Scale's Transpose moves every frame for a third of a second.
    for (let frame = 1; frame <= 20; frame += 1) {
      await act(async () => {
        void chainAt(frame % 2);
        vi.advanceTimersByTime(16);
      });
    }
    const calls = pitchCalls();
    const options = calls[calls.length - 1][2] as ModuleScreenOptions | undefined;
    expect(options?.context?.notesIn?.length).toBe(1);
  });

  it('show the Panels that are on, in their order, row by row, mapped or not, each as it says', async () => {
    vi.useFakeTimers();
    const parameterManager = new ParameterManager();
    parameterManager.addMultidimensionalParameter('x', WORLD, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    const dimensionProvider = {
      getAvailableDimensions: () => WORLD.map((id) => ({ id, label: id })),
      getActiveDimensionId: () => 'EW::I',
      setActiveDimension: () => undefined,
    };
    const context = createEngineContext({ parameterManager, dimensionProvider, audioEngineProvider: () => null } as unknown as Parameters<typeof createEngineContext>[0]);
    void context.modules.setChain('EW::I', [
      { slotId: 'a', moduleId: 'ps.arpeggiator', params: {} },
      { slotId: 'n', moduleId: 'ps.subtractive', params: {} },
      { slotId: 'f', moduleId: 'ps.multimodeFilter', params: {} },
    ] as never);
    // No axis maps anything: the Panels alone say what shows. The filter first, the Arpeggiator, the synth as its (no) lines.
    context.modules.setAxes('EW::I', { ...NO_VOICE_AXES, panels: [...panels('f', 'a'), { slotId: 'n', on: true, show: 'mapping' }] } as never);
    const stage = mount(context);
    await act(async () => { vi.advanceTimersByTime(50); });
    const column = (at: number) => `.orbiters-react-ui__monitor-column[data-column="${at}"]`;
    expect(stage.querySelectorAll(`${column(0)} [data-slot="module-screen"]`)).toHaveLength(1);
    expect(stage.querySelectorAll(`${column(1)} .orbiters-react-ui__monitor-screen[data-generator]`)).toHaveLength(1);
    // Each picture says which module it is, over it: a screen's and the generator's alike.
    const title = (at: number) => stage.querySelector(`${column(at)} .orbiters-react-ui__monitor-screen-title`)?.textContent;
    expect(title(0)).toBe('Multimode filter');
    expect(title(1)).toBe('Arpeggiator');
    // Set to Mapping with nothing mapped: its place still reads, by its name.
    expect(stage.querySelector(`${column(2)} .orbiters-react-ui__monitor-note`)?.textContent).toBe(MODULE_CATALOG.get('ps.subtractive')!.manifest.type);
    // Moved first and the filter off: the generator takes the first place, the filter none.
    await act(async () => {
      context.modules.setAxes('EW::I', { ...NO_VOICE_AXES, panels: [...panels('a', 'n'), { slotId: 'f', on: false, show: 'screen' }] } as never);
      vi.advanceTimersByTime(50);
    });
    expect(stage.querySelectorAll(`${column(0)} .orbiters-react-ui__monitor-screen[data-generator]`)).toHaveLength(1);
    expect(stage.querySelectorAll(`${column(1)} [data-slot="module-screen"]`)).toHaveLength(1);
    // Its place stays empty: nothing drawn there.
    expect(stage.querySelectorAll(`${column(2)} .orbiters-react-ui__monitor-screen, ${column(2)} .orbiters-react-ui__monitor-cell`)).toHaveLength(0);
  });
});
