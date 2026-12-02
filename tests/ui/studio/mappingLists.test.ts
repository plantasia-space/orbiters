// @vitest-environment jsdom
/**
 * The two Mappings lists on the same axes: the Instrument step's shows what X drives in the sound,
 * the Visual step's what it drives in the scene.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { ModulesDock } from '../../../src/ui/react/studio/sound/ModulesDock';
import { VisualDock } from '../../../src/ui/react/studio/visuals/VisualDock';
import { createStudioSession, emptyStudioDoc } from '../../../src/ui/react/studio/session/studioSession';
import { TooltipProvider } from 'plantasia.space-design/react';

// jsdom has no WebGL: the device cards' Scene stills draw into nothing here.
vi.mock('../../../src/visual/scene/previewStage', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  acquireScenePreview: () => ({ stage: { still: () => {}, forget: () => {} }, release: () => {} }),
}));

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
    DropdownMenuRadioGroup: passthrough,
    DropdownMenuRadioItem: passthrough,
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
});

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

const rowsOf = (container: Element) => [...container.querySelectorAll('[data-slot="module-axes-row"]')].map((row) => row.textContent ?? '');

describe('the two Mappings lists', () => {
  it("shows the sound's targets in the Instrument step and the scene's in the Visual step", async () => {
    const dimensionProvider = {
      getAvailableDimensions: () => ['EW::I', 'EW::II', 'EW::III'].map((id) => ({ id, label: id })),
      getActiveDimensionId: () => 'EW::I',
      setActiveDimension: () => undefined,
    };
    const context = createEngineContext({
      parameterManager: new ParameterManager(), audioEngineProvider: () => fakeEngine(), dimensionProvider: dimensionProvider as never,
    });
    const session = createStudioSession({ initialDoc: emptyStudioDoc('Test'), persist: vi.fn() });
    session.selectBody('world');
    const at = { body: 'world', dimension: 'I' } as const;
    const slotId = session.addModule({ ...at, moduleId: 'ps.filters' });
    // The sound on X brings the Scene along (on by default).
    session.addAxisMapping({ ...at, axis: 'x', mapping: { module: slotId, parameter: 'position' } });

    const render = async (dock: unknown) => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
      await act(async () => {
        root!.render(h(TooltipProvider, null, h(EngineProvider, { value: context }, dock as never)));
      });
      return container;
    };
    const sound = await render(h(ModulesDock, { drawerRoom: 300, session }));
    expect(rowsOf(sound).join('|')).toMatch(/Position/);
    expect(rowsOf(sound).join('|')).not.toMatch(/Test glow/);
    act(() => root?.unmount());

    const visual = await render(h(VisualDock, { drawerRoom: 300, session }));
    expect(rowsOf(visual)).toHaveLength(1);
    expect(rowsOf(visual)[0]).toMatch(/Amount/);
    expect(rowsOf(visual)[0]).toMatch(/Test glow/);
    expect(rowsOf(visual)[0]).not.toMatch(/Position/);
  // Two whole drawers render: under a full parallel run that takes longer than the default 5 s.
  }, 20_000);
});
