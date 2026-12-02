// @vitest-environment jsdom
/**
 * The stage in the Studio's map mode: the Orbiter's own knobs and toggles pick what the Mappings
 * device maps. A touch, a wheel or Enter picks; nothing turns the knob or flips the toggle. Outside
 * map mode they play as always.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { StageSlotsContext, type StageMapping, type StageSlots } from '../../../src/ui/react/regions/stageSlots';
import { XYZControls } from '../../../src/ui/react/regions/XYZControls';
import { InfoPanelStoreProvider } from '../../../src/ui/react/regions/InfoPanelStoreContext';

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

const WORLD = ['EW::I', 'EW::II', 'EW::III'];

function mount(mapping: Partial<StageMapping> & { armed: boolean }) {
  const parameterManager = new ParameterManager();
  for (const axis of ['x', 'y', 'z']) {
    parameterManager.addMultidimensionalParameter(axis, WORLD, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    parameterManager.addMultidimensionalParameter(`${axis}-toggle`, WORLD, 0, 0, 1, { scope: 'DIMENSION' });
  }
  const dimensionProvider = {
    getAvailableDimensions: () => WORLD.map((id) => ({ id, label: id })),
    getActiveDimensionId: () => 'EW::I',
    setActiveDimension: () => undefined,
  };
  const context = createEngineContext({ parameterManager, dimensionProvider } as unknown as Parameters<typeof createEngineContext>[0]);
  const pick = vi.fn();
  const rename = vi.fn();
  const slots: StageSlots = {
    studio: false,
    bodies: { picked: 'world', pick: vi.fn(), enabled: () => true },
    mapping: { toggles: true, picked: { kind: 'axis', axis: 'x' }, pick, rename, ...mapping },
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(h(EngineProvider, { value: context }, h(InfoPanelStoreProvider, null, h(StageSlotsContext.Provider, { value: slots }, h(XYZControls))))));
  const zone = (kind: 'axis' | 'toggle', axis: string) => container.querySelector(`[data-axis="${axis}"] [data-map-pick="${kind}"]`);
  return { container, parameterManager, pick, rename, zone };
}

describe('the stage in the Studio\'s map mode', () => {
  it('offers every axis and toggle, the picked one marked', () => {
    const { container, zone } = mount({ armed: true });
    expect(container.querySelectorAll('[data-map-pick="axis"]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-map-pick="toggle"]')).toHaveLength(3);
    expect(zone('axis', 'x')?.hasAttribute('data-map-picked')).toBe(true);
    expect(zone('axis', 'y')?.hasAttribute('data-map-picked')).toBe(false);
  });

  it('picks with a touch, a wheel or Enter, and never turns the knob', () => {
    const { parameterManager, pick, zone } = mount({ armed: true });
    const knob = zone('axis', 'y')!.querySelector('[data-slot="knob"]')!;
    expect(knob).not.toBeNull();
    act(() => { knob.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
    expect(pick).toHaveBeenLastCalledWith('axis', 'y');
    act(() => { knob.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })); });
    act(() => { knob.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); });
    expect(parameterManager.getDimensionValue('y', 'EW::I')).toBe(0);
    act(() => { zone('toggle', 'z')!.firstElementChild!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    expect(pick).toHaveBeenLastCalledWith('toggle', 'z');
    expect(parameterManager.getDimensionValue('z-toggle', 'EW::I')).toBe(0);
  });

  it('offers no toggles where the dimension has none', () => {
    const { container } = mount({ armed: true, toggles: false });
    expect(container.querySelectorAll('[data-map-pick="toggle"]')).toHaveLength(0);
  });

  it('is gone outside map mode: no selectors, names read-only', () => {
    const { container } = mount({ armed: false });
    expect(container.querySelectorAll('[data-map-pick]')).toHaveLength(0);
    expect(container.querySelector('.orbiters-react-ui__axis-name[data-editable]')).toBeNull();
  });
});
