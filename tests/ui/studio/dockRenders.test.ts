// @vitest-environment jsdom
/**
 * What one knob move costs the Modules dock: how many times it commits for one preview write, with
 * the real dock, the real Studio session and the voice following the rack.
 */
import { Profiler, act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { ModulesDock, RackVoiceSync } from '../../../src/ui/react/studio/sound/ModulesDock';
import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { TooltipProvider } from 'plantasia.space-design/react';
import { docWithBodies } from '../../fixtures/withBodies';

// A live-linked design library brings its own copy of Radix (and of React behind it); its menus are
// plain containers here. They hold no state the dock's commits depend on.
vi.mock('plantasia.space-design/react', async (original) => {
  const { createElement } = await import('react');
  const passthrough = ({ children }: { children?: unknown }) => createElement('div', null, children as never);
  return {
    ...(await original<Record<string, unknown>>()),
    DropdownMenu: passthrough,
    DropdownMenuContent: passthrough,
    DropdownMenuItem: passthrough,
    DropdownMenuLabel: passthrough,
    DropdownMenuSeparator: passthrough,
    DropdownMenuSub: passthrough,
    DropdownMenuSubContent: passthrough,
    DropdownMenuSubTrigger: passthrough,
    DropdownMenuTrigger: passthrough,
    Tooltip: passthrough,
    TooltipContent: passthrough,
    TooltipProvider: passthrough,
    TooltipTrigger: passthrough,
  };
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  // The module picker's list scrolls its picked row into view; jsdom lays nothing out.
  Element.prototype.scrollIntoView ??= () => {};
  // The library's icons fetch their SVG from the CDN. Over the network the answers land whenever they
  // land, inside a measured move on a slow day; here they answer at once, while the dock mounts.
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>')));
});
afterAll(() => { vi.unstubAllGlobals(); });

const fakeEngine = () => ({
  setModuleChain: vi.fn(async () => true),
  setModuleParam: vi.fn(() => true),
  setModuleBypass: vi.fn(() => true),
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe('the Modules dock under a knob', () => {
  it('commits once per preview write', async () => {
    const engine = fakeEngine();
    // Three dimensions, the first active: the ladder the Studio maps I / II / III onto.
    const dimensionProvider = {
      getAvailableDimensions: () => ['EW::I', 'EW::II', 'EW::III'].map((id) => ({ id, label: id })),
      getActiveDimensionId: () => 'EW::I',
      setActiveDimension: () => undefined,
    };
    const context = createEngineContext({
      parameterManager: new ParameterManager(), audioEngineProvider: () => engine, dimensionProvider: dimensionProvider as never,
    });
    const session = createStudioSession({ initialDoc: docWithBodies('Test'), persist: vi.fn() });
    session.setStep?.('instrument');
    session.selectBody('world');
    const slotId = session.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.bitcrusher' });
    let commits = 0;
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(h(TooltipProvider, null,
        h(EngineProvider, { value: context },
          h(RackVoiceSync, { session }),
          h(Profiler, { id: 'dock', onRender: () => { commits += 1; } }, h(ModulesDock, { drawerRoom: 300, session })))));
    });
    expect(container.querySelector('[data-slot="module-panel"]')).not.toBeNull();
    const presetButton = [...container.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => /bitcrusher.*preset/i.test(button.getAttribute('aria-label') ?? '')) ?? null;
    expect(presetButton).not.toBeNull();
    expect(presetButton!.closest('[data-slot="module-panel"]')?.querySelector('[data-slot="module-panel-header"]')?.getAttribute('data-hint')).toContain('Bitcrusher');

    const turn = async (value: number) => {
      const before = commits;
      await act(async () => {
        session.setModuleParam({ body: 'world', dimension: 'I', slotId, key: 'drive', value }, 'preview');
      });
      return commits - before;
    };
    await turn(3);
    const perMove = [await turn(4), await turn(5), await turn(6)];
    expect(perMove).toEqual([1, 1, 1]);
  });
});

describe('the Rack tab follows the Studio pick', () => {
  it("shows the dimension picked in the Studio, not the engine's active one", async () => {
    // The engine stays on its first dimension throughout.
    const dimensionProvider = {
      getAvailableDimensions: () => ['EW::I', 'EW::II', 'EW::III'].map((id) => ({ id, label: id })),
      getActiveDimensionId: () => 'EW::I',
      setActiveDimension: () => undefined,
    };
    const context = createEngineContext({
      parameterManager: new ParameterManager(), audioEngineProvider: () => fakeEngine(), dimensionProvider: dimensionProvider as never,
    });
    const session = createStudioSession({ initialDoc: docWithBodies('Test'), persist: vi.fn() });
    session.setStep?.('instrument');
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(h(TooltipProvider, null, h(EngineProvider, { value: context }, h(ModulesDock, { drawerRoom: 300, session }))));
    });
    const moduleNames = () => [...container.querySelectorAll('[data-slot="module-panel-header"]')].map((el) => el.textContent ?? '');

    // A Moon with a filter in I and a bitcrusher in II (a new Orbiter's Moon is empty).
    act(() => {
      session.setDimensionEnabled({ body: 'moon', dimension: 'II', enabled: true });
      session.addModule({ body: 'moon', dimension: 'I', moduleId: 'ps.filters' });
      session.addModule({ body: 'moon', dimension: 'II', moduleId: 'ps.bitcrusher' });
    });
    act(() => session.selectBody('moon'));
    act(() => session.selectDimension('II'));
    // A header starts with its module's name (its Replace menu lists the others after it).
    expect(moduleNames().some((name) => /^bitcrusher/i.test(name))).toBe(true);
    expect(moduleNames().some((name) => /^filters/i.test(name))).toBe(false);
  });
});
