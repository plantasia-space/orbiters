// @vitest-environment jsdom
/**
 * The stage's axes follow the body the Studio edits: with a Moon or Star dimension picked, the
 * stage's knob, its value and the monitor are that dimension's (`moon:I`), not the World's active one.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../../src/core/ParameterManager';
import { createEngineContext } from '../../../src/ui/react/engine/createEngineContext';
import { EngineProvider } from '../../../src/ui/react/engine/EngineContext';
import { useParameter } from '../../../src/ui/react/parameters';
import { useVoiceNames } from '../../../src/ui/react/regions/CrossMonitor';
import { StageSlotsContext, type StageSlots } from '../../../src/ui/react/regions/stageSlots';
import { BUS_DIMENSION_IDS } from '../../../src/audio/mainBus';
import { NO_VOICE_AXES } from '../../../src/audio/modules/axisNames';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

const WORLD = ['EW::I', 'EW::II', 'EW::III'];

type Seen = { voice: ReturnType<typeof useVoiceNames>; x: ReturnType<typeof useParameter> };

function mount(axesDimension?: string) {
  const parameterManager = new ParameterManager();
  parameterManager.addMultidimensionalParameter('x', WORLD, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
  parameterManager.addMultidimensionalParameter('x', BUS_DIMENSION_IDS, 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
  const dimensionProvider = {
    getAvailableDimensions: () => WORLD.map((id) => ({ id, label: id })),
    getActiveDimensionId: () => 'EW::I',
    setActiveDimension: () => undefined,
  };
  const context = createEngineContext({ parameterManager, dimensionProvider } as unknown as Parameters<typeof createEngineContext>[0]);
  const slots: StageSlots = { studio: false, bodies: { picked: 'moon', pick: vi.fn(), enabled: () => true }, axesDimension };
  const seen = {} as Seen;
  // The stage knob's own binding: the Studio's pinned dimension, as XYZControls hands it.
  function Probe() {
    seen.voice = useVoiceNames();
    seen.x = useParameter('x', { priority: 2, dimensionId: seen.voice.dimensionId === 'moon:I' ? 'moon:I' : undefined });
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root!.render(h(EngineProvider, { value: context }, h(StageSlotsContext.Provider, { value: slots }, h(Probe)))));
  return { parameterManager, modules: context.modules, seen };
}

describe('the stage axes in the Studio', () => {
  it("follow a picked Moon dimension: its mappings, its value, and a turn lands there", () => {
    const { parameterManager, modules, seen } = mount('moon:I');
    const axes = { ...NO_VOICE_AXES, names: { x: 'Wash' } };
    act(() => modules.setAxes('moon:I', axes));
    expect(seen.voice.dimensionId).toBe('moon:I');
    expect(seen.voice.axes.names).toEqual({ x: 'Wash' });
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
    act(() => seen.x.onCommit(90));
    expect(parameterManager.getDimensionValue('x', 'moon:I')).toBe(90);
    expect(parameterManager.getDimensionValue('x', 'EW::I')).toBe(0);
    now.mockRestore();
  });

  it("follow the World's active dimension when no Moon or Star one is picked", () => {
    const { seen } = mount(undefined);
    expect(seen.voice.dimensionId).toBe('EW::I');
  });
});
