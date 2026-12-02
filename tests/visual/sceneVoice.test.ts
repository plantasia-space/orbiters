/**
 * A dimension's visual rack in the voice: the rack hands it beside the chain, and an axis maps a visual
 * slot's knobs through the parameter manager like a sound slot's, into the scene runtime.
 */
import { describe, expect, it, vi } from 'vitest';

import { ParameterManager } from '../../src/core/ParameterManager';
import { createEngineContext } from '../../src/ui/react/engine/createEngineContext';
import { NO_VOICE_AXES } from '../../src/audio/modules/axisNames';
import { createRackVoice } from '../../src/ui/react/studio/rack/rackVoice';
import type { RackDimension } from '../../src/ui/react/studio/rack/stageRack';

const NONE = { x: { mappings: [] }, y: { mappings: [] }, z: { mappings: [] } };
const filters = { slotId: 'f', moduleId: 'ps.filters', moduleVersion: '1.3.0', params: {} };
const V = 'world.I.visual.1';
const glow = (on: boolean, params = {}) => ({ slotId: V, on, moduleId: 'ps.testGlow', moduleVersion: '1.0.0', params });
const dimension = (scene: ReturnType<typeof glow> | null, mapped = false, enabled = true): RackDimension => ({
  id: 'I', enabled, sound: { rack: [filters] },
  visual: { rack: scene ? [scene] : [], panels: [] },
  axes: mapped
    ? { ...NONE, x: { mappings: [{ module: V, parameter: 'amount', min: 0, equilibrium: 0, max: 100, curveLow: 'lin', curveHigh: 'lin' }] } }
    : NONE,
} as unknown as RackDimension);

function voice() {
  const parameterManager = new ParameterManager();
  for (const axis of ['x', 'y', 'z']) {
    parameterManager.addMultidimensionalParameter(axis, ['EW::I'], 0, -180, 180, { isBidirectional: true, scope: 'DIMENSION' });
  }
  const runtime = { setScenes: vi.fn(), setParam: vi.fn() };
  const { modules } = createEngineContext({
    parameterManager, sceneRuntimeProvider: () => runtime,
  } as unknown as Parameters<typeof createEngineContext>[0]);
  return { parameterManager, runtime, modules, rack: createRackVoice(modules) };
}

describe("a dimension's visual rack in the voice", () => {
  it('is handed beside the chain, and again only when it changes', () => {
    const v = voice();
    v.rack.play('EW::I', dimension(glow(false)));
    expect(v.runtime.setScenes).toHaveBeenCalledTimes(1);
    expect(v.runtime.setScenes.mock.calls[0][1]).toEqual([glow(false)]);
    v.rack.play('EW::I', dimension(glow(false)));
    expect(v.runtime.setScenes).toHaveBeenCalledTimes(1);
    v.rack.play('EW::I', dimension(glow(true, { amount: 30 })));
    expect(v.runtime.setScenes).toHaveBeenCalledTimes(2);
    expect(v.runtime.setScenes.mock.calls[1][1][0]).toMatchObject({ on: true, params: { amount: 30 } });
  });

  it('maps its Amount to an axis through the parameter manager', () => {
    const v = voice();
    const rackDimension = dimension(glow(true), true);
    v.rack.play('EW::I', rackDimension);
    v.modules.setAxes('EW::I', { ...NO_VOICE_AXES, mappings: { x: rackDimension.axes.x.mappings, y: [], z: [] } });
    v.parameterManager.setDimensionValue('x', 'EW::I', 180, 'midi', 1);
    expect(v.runtime.setParam).toHaveBeenLastCalledWith('EW::I', V, 'amount', 100);
    // What the card shows is what the scene shows: the driven value.
    expect(v.modules.getScenes()['EW::I'][0].params.amount).toBe(100);
    // A rack change elsewhere keeps the driven value.
    v.rack.play('EW::I', dimension(glow(true, { size: 2 }), true));
    expect(v.runtime.setScenes.mock.calls.at(-1)?.[1][0].params).toMatchObject({ amount: 100, size: 2 });
  });

  it('carries what a slot reacts to, and runs nothing of a dimension that is off', () => {
    const v = voice();
    v.rack.play('EW::I', dimension({ ...glow(true), input: 'star', react: 40, stopped: true } as never));
    expect(v.runtime.setScenes.mock.calls[0][1]).toEqual([{ ...glow(true), input: 'star', react: 40, stopped: true }]);
    v.rack.play('EW::I', dimension(glow(true), false, false));
    expect(v.runtime.setScenes.mock.calls.at(-1)?.[1]).toEqual([]);
  });

  it('gives a knob the rack value back once no axis drives it', () => {
    const v = voice();
    const mapped = dimension(glow(true, { amount: 30 }), true);
    v.rack.play('EW::I', mapped);
    v.modules.setAxes('EW::I', { ...NO_VOICE_AXES, mappings: { x: mapped.axes.x.mappings, y: [], z: [] } });
    v.parameterManager.setDimensionValue('x', 'EW::I', 180, 'midi', 1);
    expect(v.modules.getScenes()['EW::I'][0].params.amount).toBe(100);
    // The mapping goes: the Scenes are handed first, then the axes (as RackVoiceSync does).
    const unmapped = dimension(glow(true, { amount: 30 }));
    v.rack.play('EW::I', unmapped);
    v.modules.setAxes('EW::I', NO_VOICE_AXES);
    expect(v.modules.getScenes()['EW::I'][0].params.amount).toBe(30);
    expect(v.runtime.setParam).toHaveBeenLastCalledWith('EW::I', V, 'amount', 30);
  });

  it("draws a Moon's or a Star's module on its own body", () => {
    const v = voice();
    v.modules.setScenes('moon:I', [glow(true)]);
    expect(v.runtime.setScenes).toHaveBeenLastCalledWith('moon:I', expect.any(Array), expect.anything(), 'moon');
    v.modules.setScenes('star:II', [glow(true)]);
    expect(v.runtime.setScenes).toHaveBeenLastCalledWith('star:II', expect.any(Array), expect.anything(), 'star');
    v.modules.setScenes('EW::I', [glow(true)]);
    expect(v.runtime.setScenes).toHaveBeenLastCalledWith('EW::I', expect.any(Array), expect.anything(), 'world');
  });
});
