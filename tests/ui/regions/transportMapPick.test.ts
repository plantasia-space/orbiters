// @vitest-environment jsdom
/**
 * The header's transport in the Studio's map mode: with a toggle picked, play, stop, loop and REC are
 * targets for it (a touch maps it, or lets it go when that toggle already flips the button) and never
 * play. With an axis picked, or outside map mode, the buttons play as always.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { StageSlotsContext, type StageSlots, type StageTransportMapping } from '../../../src/ui/react/regions/stageSlots';
import { Transport } from '../../../src/ui/react/regions/Transport';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

function mount(transport: StageTransportMapping | null) {
  const context = createEngineContext({ parameterManager: new ParameterManager() } as unknown as Parameters<typeof createEngineContext>[0]);
  const slots: StageSlots = {
    studio: false,
    bodies: { picked: 'world', pick: vi.fn(), enabled: () => true },
    mapping: { armed: transport !== null, toggles: true, picked: { kind: 'toggle', axis: 'x' }, pick: vi.fn(), rename: vi.fn(), ...(transport ? { transport } : {}) },
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(h(EngineProvider, { value: context }, h(StageSlotsContext.Provider, { value: slots }, h(Transport)))));
  const badges = () => [...container.querySelectorAll('[data-testid="badge"]')];
  const bodies = () => [...container.querySelectorAll('.orbiters-react-ui__transport-pick-body')];
  return { container, badges, bodies };
}

/** A Studio's mapping with a recognisable badge per button, and records of what the play UI asks. */
function studio(offering: boolean) {
  const menu = vi.fn();
  const pressed = vi.fn();
  const mapping: StageTransportMapping = {
    overlay: (key) => (offering ? h('button', { 'data-testid': 'badge', onClick: () => pressed(key) }, key) : null),
    onMenu: (key, event) => {
      event.preventDefault();
      menu(key);
    },
    menu: null,
  };
  return { mapping, menu, pressed };
}

describe('the header transport in map mode', () => {
  it('lays the Studio\'s badge over play, stop, loop and REC while map mode offers them, their buttons inert', () => {
    const { mapping, pressed } = studio(true);
    const { badges, bodies } = mount(mapping);
    expect(badges()).toHaveLength(4);
    expect(bodies().every((body) => body.hasAttribute('inert'))).toBe(true);
    act(() => { (badges()[2] as HTMLElement).click(); });
    expect(pressed).toHaveBeenCalledWith('loop');
    act(() => { (badges()[3] as HTMLElement).click(); });
    expect(pressed).toHaveBeenCalledWith('rec');
  });

  it('leaves the buttons live when map mode is not offering', () => {
    const { mapping } = studio(false);
    const { badges, bodies } = mount(mapping);
    expect(badges()).toHaveLength(0);
    expect(bodies().some((body) => body.hasAttribute('inert'))).toBe(false);
  });

  it('hands a right-click on a button to the Studio\'s menu', () => {
    const { mapping, menu } = studio(false);
    const { container } = mount(mapping);
    const stop = container.querySelectorAll('.orbiters-react-ui__transport-pick')[1];
    act(() => { stop.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    expect(menu).toHaveBeenCalledWith('stop');
  });

  it('is the plain buttons without a Studio', () => {
    const { container } = mount(null);
    expect(container.querySelectorAll('.orbiters-react-ui__transport-pick')).toHaveLength(0);
  });
});
