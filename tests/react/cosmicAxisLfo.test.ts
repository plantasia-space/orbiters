// @vitest-environment jsdom
/**
 * A Cosmic column IS its LFO: the axis is the direct mapping of its own (dimension I's X reads 1cX,
 * dimension II's Y 2cY) and has no input to pick another. The hexagon names it; nothing else in the
 * stack offers a choice of LFO.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ParameterManager } from '../../src/core/ParameterManager';
import { createEngineContext } from '../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../src/ui/react/engine/EngineContext';
import { OrbitersEditMode } from '../../src/orbiter/edit/OrbitersEditMode';
import { CosmicAxisStack, CosmicEnableToggle } from '../../src/ui/react/regions/CosmicLfoPanel';

let pm: ParameterManager;
let engine: ReturnType<typeof createEngineContext>;
let root: Root | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // The hexagon's lib label measures itself; jsdom has no ResizeObserver.
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});

beforeEach(() => {
  pm = new ParameterManager();
  new OrbitersEditMode({ worldManager: {} as never, parameterManager: pm as never }).registerParameters();
  engine = createEngineContext({
    parameterManager: pm,
    midiController: { registerMidiLearnTarget: () => {}, unregisterMidiLearnTarget: () => {} },
  } as never);
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = undefined;
  document.body.innerHTML = '';
});

function mount(element: ComponentType<{ axis: 'x' | 'y' | 'z' }>, axis: 'x' | 'y' | 'z'): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(createElement(EngineProvider, { value: engine } as never, createElement(element as never, { axis }))));
  return container;
}

describe('a Cosmic column reads its own LFO', () => {
  it('the hexagon names the axis\'s own LFO in the active dimension: 1cX, 2cY (never cX)', () => {
    pm.setActiveDimension('EW::I');
    expect(mount(CosmicEnableToggle, 'x').textContent).toBe('1cX');
    act(() => root!.unmount());
    pm.setActiveDimension('EW::II');
    expect(mount(CosmicEnableToggle, 'y').textContent).toBe('2cY');
  });

  it('the stack offers no LFO to pick: the axis has no input', () => {
    pm.setActiveDimension('EW::I');
    const stack = mount(CosmicAxisStack, 'x');
    const named = [...stack.querySelectorAll('button')].filter((button) => /\dc[XYZ]/.test(button.textContent ?? ''));
    expect(named).toHaveLength(0);
    expect(stack.querySelector('[aria-label="x LFO input"]')).toBeNull();
    expect(pm.getParameter('x-lfo-input')).toBeFalsy();
  });
});
