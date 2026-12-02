// @vitest-environment jsdom
/**
 * A voice's rack is the voice's: it outlives the interface (mounted again with every session the
 * voice loads), runs with no interface at all, and says when the chains it was handed run.
 */
import { describe, expect, it, vi } from 'vitest';

import { ParameterManager } from '../../src/core/ParameterManager';
import { createEngineContext, releaseEngineContext } from '../../src/ui/react/engine/createEngineContext';
import { createVoiceRack } from '../../src/voice/voiceRack';
import { startingRack } from '../../src/ui/react/studio/rack/stageRack';
import { withBodies } from '../fixtures/withBodies';

const WORLD = ['EW::I', 'EW::II', 'EW::III'];

type Builds = { dimensionId: string; finish: () => void }[];
const makeEngine = (builds: Builds) => ({
  setModuleChain: vi.fn((dimensionId: string, _slots: unknown[]) => new Promise<boolean>((resolve) => {
    builds.push({ dimensionId, finish: () => resolve(true) });
  })),
  setModuleParam: vi.fn(),
  setModuleBypass: vi.fn(),
  setDimensionClip: vi.fn(),
  setDimensionRouting: vi.fn(async () => true),
  // Its track's sink says when it changed (a fallback, a load).
  sources: new Set<() => void>(),
  subscribeInstrumentSource(listener: () => void) {
    this.sources.add(listener);
    return () => this.sources.delete(listener);
  },
});

function voice() {
  const builds: Builds = [];
  const engine = makeEngine(builds);
  let running = engine;
  const listeners = new Set<() => void>();
  /** The voice builds a new engine (a new track, another Orbiter): the rack hears of it. */
  const swapEngine = () => {
    running = makeEngine(builds);
    listeners.forEach((listener) => listener());
    return running;
  };
  const dimensions = {
    getAvailableDimensions: () => WORLD.map((id) => ({ id, label: id })),
    setEnabledDimensionCount: vi.fn(),
  };
  const parameterManager = new ParameterManager();
  const rack = createVoiceRack({
    voiceId: null,
    parameterManager,
    engine: () => running as never,
    scenes: () => null,
    dimensions: () => dimensions,
    transport: { getState: () => 'stopped', isPlaying: () => false, loopActive: () => false },
    act: vi.fn(),
    onEngineChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
  });
  const finishAll = () => builds.splice(0).forEach((build) => build.finish());
  return { rack, engine, dimensions, parameterManager, finishAll, swapEngine };
}

const worldChain = (rack: ReturnType<typeof createVoiceRack>) => rack.modules.getChains()['EW::I'] ?? [];

describe("a voice's rack", () => {
  it('runs the Orbiter it is handed with no interface mounted', () => {
    const { rack, engine, dimensions } = voice();

    rack.play(withBodies(startingRack()), 'o1');

    expect(engine.setModuleChain.mock.calls.map(([id]) => id)).toContain('EW::I');
    expect(dimensions.setEnabledDimensionCount).toHaveBeenLastCalledWith(1);
  });

  it('is settled only once the chains it was handed run', async () => {
    const { rack, finishAll } = voice();
    rack.play(withBodies(startingRack()), 'o1');
    let settled = false;
    const waiting = rack.settled().then(() => { settled = true; });

    await Promise.resolve();
    expect(settled).toBe(false);
    finishAll();
    await waiting;
    expect(settled).toBe(true);
  });

  it('outlives an interface that was replaced: the next one reads and drives the same chains', () => {
    const { rack, engine, parameterManager } = voice();
    rack.play(withBodies(startingRack()), 'o1');
    const first = createEngineContext({ parameterManager, voiceRack: rack } as never);
    const slot = worldChain(rack)[0];

    releaseEngineContext(first);
    const next = createEngineContext({ parameterManager, voiceRack: rack } as never);

    expect(next.modules.getChains()['EW::I']?.map((s) => s.slotId)).toEqual(worldChain(rack).map((s) => s.slotId));
    next.modules.setBypass('EW::I', slot.slotId, 1);
    expect(engine.setModuleBypass).toHaveBeenLastCalledWith('EW::I', slot.slotId, 1);
  });

  it('keeps what the same Orbiter was left with, and starts another one clean', () => {
    const { rack } = voice();
    rack.play(withBodies(startingRack()), 'o1');
    const { slotId } = worldChain(rack)[0];
    rack.modules.setBypass('EW::I', slotId, 1);

    // The same Orbiter again (another audio picked): the module switched off stays off.
    rack.play(withBodies(startingRack()), 'o1');
    expect(worldChain(rack).find((s) => s.slotId === slotId)?.bypass).toBe(1);

    // Another Orbiter, even with modules in the same places: nothing of the last one carries over.
    rack.play(withBodies(startingRack()), 'o2');
    expect(worldChain(rack).find((s) => s.slotId === slotId)?.bypass).toBeUndefined();
  });

  it("tells play which Moon and Star dimensions the Orbiter's rack has on, and forgets them for another Orbiter", () => {
    const { rack } = voice();
    const heard = vi.fn();
    rack.modules.subscribe(heard);

    rack.play(withBodies(startingRack()), 'o1');
    const first = rack.modules.bodyDimensions?.();
    expect(first).toEqual({ moon: ['I'], star: ['I'] });
    expect(heard).toHaveBeenCalled();
    // Another audio for the same Orbiter: the same answer, so what play picked stays.
    rack.play(withBodies(startingRack()), 'o1');
    expect(rack.modules.bodyDimensions?.()).toBe(first);

    rack.play(null, 'o2');
    expect(rack.modules.bodyDimensions?.()).toEqual({ moon: [], star: [] });
  });

  it('hands an Orbiter saved before racks nothing, so its engine still plays its track', () => {
    const { rack, dimensions, swapEngine } = voice();
    rack.play(withBodies(startingRack()), 'o1');

    // The boot: another Orbiter is expected before its engine is built, then played.
    rack.expect('o2');
    const next = swapEngine();
    rack.play(null, 'o2');

    expect(worldChain(rack)).toEqual([]);
    // No chain at all reaches the new engine: an empty one would tell it the voice plays no track.
    expect(next.setModuleChain).not.toHaveBeenCalled();
    expect(dimensions.setEnabledDimensionCount).toHaveBeenLastCalledWith(null);
  });
});

describe("what a voice's instruments hear", () => {
  it("follows the engine: a new one is a change, and its sink's changes reach the listener", () => {
    const { rack, engine, swapEngine } = voice();
    const heard = vi.fn();
    const off = rack.modules.subscribeInstruments(heard);
    engine.sources.forEach((listener) => listener());
    expect(heard).toHaveBeenCalledTimes(1);

    const next = swapEngine();
    expect(heard).toHaveBeenCalledTimes(2);
    expect(engine.sources.size).toBe(0);
    next.sources.forEach((listener) => listener());
    expect(heard).toHaveBeenCalledTimes(3);

    off();
    expect(next.sources.size).toBe(0);
  });
});

describe('a voice loading another Orbiter', () => {
  it('starts clean before its new engine is built: the new engine is handed nothing of the last Orbiter', () => {
    const { rack, engine, swapEngine } = voice();
    rack.play(withBodies(startingRack()), 'o1');
    engine.setModuleChain.mockClear();

    rack.expect('o2');
    const next = swapEngine();

    expect(rack.modules.getChains()).toEqual({});
    // Neither engine is handed anything: an empty chain would tell an engine the voice plays no track.
    expect(engine.setModuleChain).not.toHaveBeenCalled();
    expect(next.setModuleChain).not.toHaveBeenCalled();
  });

  it('the same Orbiter again keeps what it runs', () => {
    const { rack } = voice();
    rack.play(withBodies(startingRack()), 'o1');
    const before = worldChain(rack).map((s) => s.slotId);

    rack.expect('o1');

    expect(worldChain(rack).map((s) => s.slotId)).toEqual(before);
  });
});
