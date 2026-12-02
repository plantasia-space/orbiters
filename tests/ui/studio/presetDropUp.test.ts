// @vitest-environment jsdom
/**
 * The quick preset menu by a preset button: it lists the place's presets, loads the one picked,
 * drops a pick still on its way when the menu shuts, and says when the user's own list can't be read.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { docWithBodies } from '../../fixtures/withBodies';

// A live-linked design library brings its own Radix; the menu is a plain container here (the list in it is real).
vi.mock('plantasia.space-design/react', async (original) => {
  const { createElement } = await import('react');
  const passthrough = ({ children }: { children?: unknown }) => createElement('div', null, children as never);
  return {
    ...(await original<Record<string, unknown>>()),
    DropdownMenu: passthrough,
    DropdownMenuContent: passthrough,
    DropdownMenuTrigger: passthrough,
    Tooltip: passthrough,
    TooltipContent: passthrough,
    TooltipTrigger: passthrough,
  };
});

const library = { id: 'lib', name: 'Library', version: 1 };
let arrive: (preset: unknown) => void = () => {};
vi.mock('../../../src/presets/presetLibrary', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  officialPresets: vi.fn(async () => [{ library, presets: [{ id: 'warm', name: 'Warm', kind: 'module' }] }]),
  officialPreset: vi.fn(() => new Promise((resolve) => { arrive = resolve; })),
}));

const listOrbiterPresets = vi.fn();
vi.mock('../../../src/api/orbiterPresetService', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listOrbiterPresets: (...args: unknown[]) => listOrbiterPresets(...args),
}));

// The rack a preset makes is the rack's own business (tested with the presets); here it is the rack as it is.
vi.mock('../../../src/ui/react/studio/rack/presetTargets', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  loadedRack: (rack: unknown) => ({ rack }),
}));

const { PresetDropUp } = await import('../../../src/ui/react/studio/rack/PresetDropUp');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});

let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLDivElement;
beforeEach(() => {
  listOrbiterPresets.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
});

function setup() {
  const session = createStudioSession({ initialDoc: docWithBodies('Test'), persist: vi.fn() });
  const slotId = session.addModule({ body: 'world', dimension: 'I', moduleId: 'ps.bitcrusher' });
  const replaceRack = vi.spyOn(session, 'replaceRack');
  const onManage = vi.fn();
  const target = { kind: 'module' as const, body: 'world' as const, dimension: 'I' as const, slotId };
  const render = async (open: boolean) => {
    await act(async () => {
      root!.render(h(PresetDropUp, { session, target, onManage, open, onOpenChange: () => {}, children: h('button', null, 'Presets') }));
    });
    // The lists arrive a few promise turns after the menu opens.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  };
  return { replaceRack, onManage, target, render };
}

const item = (name: string) => [...container.querySelectorAll<HTMLElement>('[cmdk-item]')].find((el) => el.textContent?.includes(name));

describe('the preset drop-up', () => {
  it('lists the library and the user presets, and loads the one picked', async () => {
    listOrbiterPresets.mockResolvedValue([{ id: 'mine-1', name: 'My crunch', document: { kind: 'module' } }]);
    const { replaceRack, render } = setup();
    await render(true);
    expect(item('Warm')).toBeTruthy();
    expect(item('My crunch')).toBeTruthy();
    await act(async () => item('Warm')!.click());
    await act(async () => arrive({ kind: 'module' }));
    expect(replaceRack).toHaveBeenCalledTimes(1);
  });

  it('drops a library preset still on its way when the menu shuts', async () => {
    listOrbiterPresets.mockResolvedValue([]);
    const { replaceRack, render } = setup();
    await render(true);
    await act(async () => item('Warm')!.click());
    await render(false);
    await act(async () => arrive({ kind: 'module' }));
    expect(replaceRack).not.toHaveBeenCalled();
  });

  it('says the user list could not be read, instead of an empty library', async () => {
    listOrbiterPresets.mockRejectedValue(new Error('network'));
    const { render } = setup();
    await render(true);
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(container.textContent).not.toContain('No presets saved here yet');
  });

  it('opens the full library for the same place from its last item', async () => {
    listOrbiterPresets.mockResolvedValue([]);
    const { onManage, target, render } = setup();
    await render(true);
    await act(async () => container.querySelector<HTMLElement>('[cmdk-item][data-value="__manage"]')!.click());
    expect(onManage).toHaveBeenCalledWith(target);
  });
});
