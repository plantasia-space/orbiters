// @vitest-environment jsdom
/**
 * Where the Moon's and the Star's axes stand is the parameter manager's alone, as the World's: nothing
 * is saved of it, so the rack is never read for it and a live move (a hand, MIDI, a Star axis) leaves
 * the rack alone.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { RackVoiceSync } from '../../../src/ui/react/studio/sound/ModulesDock';
import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { startingRack } from '../../../src/ui/react/studio/rack/stageRack';
import { BUS_DIMENSION_IDS } from '../../../src/audio/mainBus';
import { withBodies, docWithBodies } from '../../fixtures/withBodies';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

const WORLD = ['EW::I', 'EW::II', 'EW::III'];

async function studio(edit: (rack: ReturnType<typeof startingRack>) => void = () => undefined) {
  const parameterManager = new ParameterManager();
  for (const axis of ['x', 'y', 'z']) {
    parameterManager.addMultidimensionalParameter(axis, WORLD, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
    parameterManager.addMultidimensionalParameter(axis, BUS_DIMENSION_IDS, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
  }
  const engine = { setModuleChain: vi.fn(async () => true), setModuleParam: vi.fn(), setModuleBypass: vi.fn(), setMixer: vi.fn(), setMoon: vi.fn(), setBusRouting: vi.fn(async () => true) };
  const dimensionProvider = {
    getAvailableDimensions: () => WORLD.map((id) => ({ id, label: id })),
    getActiveDimensionId: () => 'EW::I',
    setActiveDimension: () => undefined,
  };
  const context = createEngineContext({
    parameterManager, audioEngineProvider: () => engine, dimensionProvider,
  } as unknown as Parameters<typeof createEngineContext>[0]);
  const rack = withBodies(startingRack());
  edit(rack);
  const session = createStudioSession({ initialDoc: { ...docWithBodies('Test'), rack }, persist: vi.fn() });
  root = createRoot(document.createElement('div'));
  await act(async () => {
    root!.render(h(EngineProvider, { value: context }, h(RackVoiceSync, { session })));
  });
  return { parameterManager, session };
}

describe('the Moon and the Star axes are the parameter manager\'s', () => {
  it('stay at rest when the Studio opens', async () => {
    const { parameterManager } = await studio();
    expect(parameterManager.getDimensionValue('x', 'moon:I')).toBe(0);
    expect(parameterManager.getDimensionValue('z', 'star:II')).toBe(0);
  });

  it('let a Star axis that drives a Moon axis put it where the Star says', async () => {
    const { parameterManager } = await studio((rack) => {
      rack.bodies.star!.dimensions[0].axes.y.mappings = [{ module: 'moon.I', parameter: 'x', min: 0, equilibrium: 0.5, max: 0.75, curveLow: 'lin', curveHigh: 'lin' }];
    });
    parameterManager.setDimensionValue('y', 'star:I', 180, 'midi', 1);
    expect(parameterManager.getDimensionValue('x', 'moon:I')).toBe(90);
  });

  it('move live without touching the rack', async () => {
    const { parameterManager, session } = await studio();
    const rack = session.getDoc().rack;
    parameterManager.setDimensionValue('x', 'moon:I', -45, 'midi', 1);
    expect(parameterManager.getDimensionValue('x', 'moon:I')).toBe(-45);
    expect(session.getDoc().rack).toBe(rack);
  });
});
