// @vitest-environment jsdom
/**
 * Play runs an Orbiter's rack through the same hand-off the Studio uses, and an Orbiter opened on
 * its own gets its audio through the voice's own session load.
 */
import { describe, expect, it, vi } from 'vitest';

import { ParameterManager } from '../../src/core/ParameterManager';
import { createEngineContext } from '../../src/ui/react/engine/createEngineContext';
import { PLAY_AUDIO_SOURCE } from '../../src/session/sessionController';
import { createRackHandOff } from '../../src/ui/react/studio/rack/rackVoice';
import { lfoDimensionsOf, startingRack, type Rack } from '../../src/ui/react/studio/rack/stageRack';
import { NO_VOICE_AXES } from '../../src/audio/modules/axisNames';
import { withBodies } from '../fixtures/withBodies';

const WORLD = ['EW::I', 'EW::II', 'EW::III'];

function voice() {
  const modules = {
    getChains: () => ({}),
    setChain: vi.fn(async (_id: string, _slots: unknown[]) => true),
    setParam: vi.fn(),
    setClips: vi.fn(),
    setPattern: vi.fn(),
    setAsset: vi.fn(),
    setScenes: vi.fn(),
    setAxes: vi.fn(),
    setBus: vi.fn(),
    setRouting: vi.fn(),
  };
  const dims = { setEnabledCount: vi.fn() };
  const lfo = { load: vi.fn(), setDimensions: vi.fn() };
  return { modules, dims, lfo, handOff: createRackHandOff({ modules, dims, lfo } as unknown as Parameters<typeof createRackHandOff>[0]) };
}

/** The fixture rack (every body of one dimension) with `body`'s first `count` dimensions switched on. */
function withDimensions(rack: Rack, body: 'world' | 'moon' | 'star', count: number): Rack {
  const target = rack.bodies[body]!;
  const dimensions = target.dimensions.map((d, i) => ({ ...d, enabled: i < count }));
  return { ...rack, bodies: { ...rack.bodies, [body]: { ...target, dimensions } } } as Rack;
}

describe('a rack handed to a voice', () => {
  it('runs each World dimension, the main bus and the wiring', () => {
    const { modules, dims, handOff } = voice();
    const rack = withBodies(startingRack());

    handOff.hand(rack, WORLD);

    const chains = Object.fromEntries(modules.setChain.mock.calls.map(([id, slots]) => [id, slots]));
    // World I holds the fixture's audio player; II and III are off, so they run nothing.
    expect((chains['EW::I'] as { moduleId: string }[]).some((slot) => slot.moduleId === 'ps.trackPlayer')).toBe(true);
    expect(chains['EW::II']).toEqual([]);
    expect(dims.setEnabledCount).toHaveBeenLastCalledWith(1);
    expect(modules.setBus).toHaveBeenCalledTimes(1);
    expect(modules.setRouting).toHaveBeenCalledTimes(1);
  });

  it('handed again unchanged rebuilds no chain and re-wires nothing', () => {
    const { modules, handOff } = voice();
    const rack = withBodies(startingRack());
    handOff.hand(rack, WORLD);
    const built = modules.setChain.mock.calls.length;

    handOff.hand(rack, WORLD);

    expect(modules.setChain.mock.calls.length).toBe(built);
    expect(modules.setRouting).toHaveBeenCalledTimes(1);
  });

  it('let go, nothing drives the voice and every dimension is offered again', () => {
    const { modules, dims, handOff } = voice();
    handOff.hand(withBodies(startingRack()), WORLD);
    modules.setAxes.mockClear();

    handOff.release();

    for (const id of WORLD) expect(modules.setAxes).toHaveBeenCalledWith(id, NO_VOICE_AXES);
    expect(modules.setRouting).toHaveBeenLastCalledWith(null);
    expect(dims.setEnabledCount).toHaveBeenLastCalledWith(null);
  });
});

describe('the LFOs on offer follow the body with the most dimensions', () => {
  it('counts the switched-on dimensions of the World, the Moon and the Star, the most of them', () => {
    const rack = withBodies(startingRack());
    expect(lfoDimensionsOf(rack)).toBe(1);
    expect(lfoDimensionsOf(withDimensions(rack, 'world', 2))).toBe(2);
    // A Moon with three on a World of one: dimension III exists, so 3cX 3cY 3cZ are on offer.
    expect(lfoDimensionsOf(withDimensions(rack, 'moon', 3))).toBe(3);
    expect(lfoDimensionsOf(withDimensions(withDimensions(rack, 'star', 2), 'world', 1))).toBe(2);
    expect(lfoDimensionsOf(null)).toBeNull();
  });

  it('the hand-off tells the bank on every rack it hands, live, and lets go with all', () => {
    const { dims, lfo, handOff } = voice();
    handOff.hand(withBodies(startingRack()), WORLD);
    expect(lfo.setDimensions).toHaveBeenLastCalledWith(1, 1);
    // The Moon gains dimension III while the World keeps one: the World offers one dimension, the bank three.
    handOff.hand(withDimensions(withBodies(startingRack()), 'moon', 3), WORLD.slice(0, 1));
    expect(dims.setEnabledCount).toHaveBeenLastCalledWith(1);
    // Only the World's one dimension has axes that move.
    expect(lfo.setDimensions).toHaveBeenLastCalledWith(3, 1);
    handOff.release();
    expect(lfo.setDimensions).toHaveBeenLastCalledWith(null);
  });
});

describe('an audio picked while an Orbiter plays', () => {
  function info(ids: { trackId: string | null; worldId: string | null; orbiterId: string | null; openedWorldId: string | null }) {
    const eventBus = new EventTarget();
    const loads: unknown[] = [];
    eventBus.addEventListener('orbiters:session-load', (event) => loads.push((event as CustomEvent).detail));
    const context = createEngineContext({
      parameterManager: new ParameterManager(),
      eventBus,
      infoIdsProvider: () => ({ ...ids, rack: null, opensOrbiter: true, audio: null }),
    } as unknown as Parameters<typeof createEngineContext>[0]);
    return { info: context.info, loads };
  }

  it('asks the voice for that audio with the Orbiter and the World it was opened with', () => {
    const { info: surface, loads } = info({ trackId: null, worldId: 'w1', orbiterId: 'o1', openedWorldId: 'w1' });

    surface.playAudio('t9');

    const request = { trackId: 't9', orbiterId: 'o1', entangledWorldId: 'w1' };
    expect(loads).toEqual([{ session: { ...request, requested: request, source: PLAY_AUDIO_SOURCE }, payload: { source: PLAY_AUDIO_SOURCE } }]);
  });

  it('cleared, asks for the Orbiter on its own again', () => {
    const { info: surface, loads } = info({ trackId: 't9', worldId: 'w1', orbiterId: 'o1', openedWorldId: 'w1' });

    surface.playAudio(null);

    expect((loads[0] as { session: { trackId: unknown } }).session.trackId).toBeNull();
  });

  it('does nothing with no Orbiter loaded', () => {
    const { info: surface, loads } = info({ trackId: 't9', worldId: 'w1', orbiterId: null, openedWorldId: null });
    surface.playAudio('t1');
    expect(loads).toEqual([]);
    expect(surface.opensOrbiter()).toBe(true);
  });
});

describe('an audio picked for an Orbiter opened with no World named', () => {
  it('names no World, whatever World the last pick left on show, so each audio shows its own', () => {
    const eventBus = new EventTarget();
    const loads: { session: { entangledWorldId: unknown } }[] = [];
    eventBus.addEventListener('orbiters:session-load', (event) => loads.push((event as CustomEvent).detail));
    const { info } = createEngineContext({
      parameterManager: new ParameterManager(),
      eventBus,
      infoIdsProvider: () => ({ trackId: 't1', worldId: 'world-of-t1', orbiterId: 'o1', rack: null, opensOrbiter: true, openedWorldId: null, audio: null }),
    } as unknown as Parameters<typeof createEngineContext>[0]);

    info.playAudio('t9');

    expect(loads[0].session.entangledWorldId).toBeNull();
  });
});

describe('an engine surface that was replaced', () => {
  /** A voice's bus, an engine that can be swapped, and a surface with one chain handed to it. */
  async function surface() {
    const eventBus = new EventTarget();
    const engines = [{ setModuleChain: vi.fn(async () => true) }, { setModuleChain: vi.fn(async () => true) }];
    const voice = { engine: engines[0] };
    const context = createEngineContext({
      parameterManager: new ParameterManager(),
      eventBus,
      audioEngineProvider: () => voice.engine,
    } as unknown as Parameters<typeof createEngineContext>[0]);
    await context.modules.setChain('EW::I', [{ slotId: 's1', moduleId: 'ps.trackPlayer', params: {} }]);
    /** The voice's next engine arrives and plays. */
    const nextEnginePlays = async () => {
      voice.engine = engines[1];
      eventBus.dispatchEvent(new CustomEvent('orbiters:transport-state-change', { detail: { state: 'playing' } }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    return { context, engines, nextEnginePlays };
  }

  it('while it lives, hands its chains to the next engine', async () => {
    const { engines, nextEnginePlays } = await surface();
    await nextEnginePlays();
    expect(engines[1].setModuleChain).toHaveBeenCalledTimes(1);
  });

  it('once released, hands the next engine nothing', async () => {
    const { releaseEngineContext } = await import('../../src/ui/react/engine/createEngineContext');
    const { context, engines, nextEnginePlays } = await surface();
    releaseEngineContext(context);
    await nextEnginePlays();
    expect(engines[1].setModuleChain).not.toHaveBeenCalled();
  });
});
