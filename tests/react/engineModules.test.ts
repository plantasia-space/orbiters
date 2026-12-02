// @vitest-environment jsdom
/**
 * The `modules` EngineContext surface: the voice's module chains. It holds the wanted chains, so
 * an engine that shows up later (the first play, a voice rebuilt with a new track) gets every one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ParameterManager } from '../../src/core/ParameterManager';
import { createEngineContext, type RawAudioEngine, type RawTransportController } from '../../src/ui/react/engine/createEngineContext';
import { perfSample } from '../../src/perf/perf';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

// A catalog with a module that has structural parameters.
vi.mock('../../src/audio/modules/catalog', async () => {
  const { createModuleRegistry } = await import('../../src/audio/modules/registry');
  const bitcrusher = (await import('../../src/audio/modules/audio-effects/bitcrusher/latest')).default;
  const filters = (await import('../../src/audio/modules/audio-effects/filters/latest')).default;
  const MODULE_CATALOG = createModuleRegistry([bitcrusher, filters]);
  return { MODULE_CATALOG, default: MODULE_CATALOG };
});

// A perf build, so the swap timing is recorded (the counters are spies; nothing reads them).
vi.mock('../../src/perf/perf', async (importOriginal) => ({
  ...(await importOriginal()),
  PERF_BUILD: true,
  perfCount: vi.fn(),
  perfSample: vi.fn(),
  perfExpose: vi.fn(() => () => {}),
}));

// The transport's state event (TransportControl dispatches it on the voice's event bus).
const TRANSPORT_STATE_CHANGE_EVENT = 'orbiters:transport-state-change';
const fakeEngine = () => ({ setModuleChain: vi.fn(async (): Promise<boolean | void> => {}), setModuleParam: vi.fn(), setModuleBypass: vi.fn() });
const slot = (slotId: Loose, params: Loose = {}) => ({ slotId, moduleId: 'ps.bitcrusher', params });
const play = () => window.dispatchEvent(new CustomEvent(TRANSPORT_STATE_CHANGE_EVENT, { detail: { state: 'playing' } }));

let pm: Loose;
beforeEach(() => {
  pm = new ParameterManager();
  vi.mocked(perfSample).mockClear();
});

describe('modules surface', () => {
  it('routes the dimensions on the running engine and on every engine built later', async () => {
    const withRouting = () => ({ ...fakeEngine(), setDimensionRouting: vi.fn(async () => true) });
    let engine = withRouting();
    const { modules } = createEngineContext({ parameterManager: pm, audioEngineProvider: () => engine as unknown as RawAudioEngine });
    await modules.setChain('EW::I', [slot('a')]);
    const stages = [['EW::I'], ['EW::II', 'EW::III']];
    modules.setRouting(stages);
    expect(engine.setDimensionRouting).toHaveBeenLastCalledWith(stages);
    engine = withRouting(); // a rebuilt voice
    play();
    await Promise.resolve();
    expect(engine.setDimensionRouting).toHaveBeenLastCalledWith(stages);
    modules.setRouting(null);
    expect(engine.setDimensionRouting).toHaveBeenLastCalledWith(null);
  });

  it('keeps a chain set before the engine exists and runs it once one shows up', async () => {
    let engine: Loose = null;
    const { modules } = createEngineContext({ parameterManager: pm, audioEngineProvider: () => engine as unknown as RawAudioEngine });
    await modules.setChain('EW::I', [slot('a')]);
    expect(modules.available()).toBe(false);
    expect(modules.getChains()).toEqual({ 'EW::I': [slot('a')] });
    engine = fakeEngine();
    play();
    await Promise.resolve();
    expect(engine.setModuleChain).toHaveBeenCalledWith('EW::I', [slot('a')]);
  });

  it('gives a new engine every chain, not just the one being set', async () => {
    let engine = fakeEngine();
    const { modules } = createEngineContext({ parameterManager: pm, audioEngineProvider: () => engine as unknown as RawAudioEngine });
    await modules.setChain('EW::I', [slot('a')]);
    engine = fakeEngine(); // a rebuilt voice
    await modules.setChain('EW::II', [slot('b')]);
    expect(engine.setModuleChain).toHaveBeenCalledWith('EW::I', [slot('a')]);
    expect(engine.setModuleChain).toHaveBeenCalledWith('EW::II', [slot('b')]);
  });

  it('keeps each value in the wanted chain, so a later engine starts from it', async () => {
    let engine: Loose = null;
    const { modules } = createEngineContext({ parameterManager: pm, audioEngineProvider: () => engine as unknown as RawAudioEngine });
    await modules.setChain('EW::I', [slot('a', { drive: 0 })]);
    modules.setParam('EW::I', 'a', 'drive', 18);
    expect(modules.getChains()['EW::I'][0].params!.drive).toBe(18);
    engine = fakeEngine();
    modules.setParam('EW::I', 'a', 'drive', 20);
    await Promise.resolve();
    expect(engine.setModuleChain).toHaveBeenCalledWith('EW::I', [slot('a', { drive: 20 })]);
    expect(engine.setModuleParam).toHaveBeenCalledWith('EW::I', 'a', 'drive', 20);
  });

  it('takes a structural parameter while the voice plays (the unit fades it in), so the rack and the sound agree', async () => {
    const engine = fakeEngine();
    const transportController = { isPlaying: () => true, getState: () => 'playing' };
    const { modules } = createEngineContext({ parameterManager: pm, audioEngineProvider: () => engine as unknown as RawAudioEngine, transportController: transportController as unknown as RawTransportController });
    const filters = { slotId: 'f', moduleId: 'ps.filters', params: { slope: '24', position: 0 } };
    await modules.setChain('EW::I', [filters]);
    modules.setParam('EW::I', 'f', 'slope', '12');
    expect(modules.getChains()['EW::I'][0].params).toEqual({ slope: '12', position: 0 });
    expect(engine.setModuleParam).toHaveBeenCalledWith('EW::I', 'f', 'slope', '12');
  });

  it('hands out copies, so a reader cannot change what runs', async () => {
    const { modules } = createEngineContext({ parameterManager: pm });
    await modules.setChain('EW::I', [slot('a', { drive: 1 })]);
    modules.getChains()['EW::I'][0].params!.drive = 99;
    // The next snapshot is taken from what runs, which the reader never touched.
    modules.setBypass('EW::I', 'a', 0);
    expect(modules.getChains()['EW::I'][0].params!.drive).toBe(1);
  });

  it('times a swap from build to rewire, only for a chain that landed', async () => {
    const engine = fakeEngine();
    const { modules } = createEngineContext({ parameterManager: pm, audioEngineProvider: () => engine as unknown as RawAudioEngine });
    // A first engine's catch-up also registers the modules' code: not a swap.
    engine.setModuleChain.mockResolvedValue(true);
    await modules.setChain('EW::I', [slot('a')]);
    expect(perfSample).not.toHaveBeenCalled();
    await modules.setChain('EW::I', [slot('a'), slot('b')]);
    expect(perfSample).toHaveBeenCalledTimes(1);
    expect(perfSample).toHaveBeenCalledWith('modules.setChain.ms', expect.any(Number));
    // Overtaken by a newer chain, or failed: it never ran, so it is not timed.
    engine.setModuleChain.mockResolvedValueOnce(false);
    await modules.setChain('EW::I', [slot('b')]);
    engine.setModuleChain.mockRejectedValueOnce(new Error('no worklet'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await modules.setChain('EW::I', [slot('a')]);
    warn.mockRestore();
    expect(perfSample).toHaveBeenCalledTimes(1);
  });

  it('keeps a bypass on the wanted slot and fades the running one', async () => {
    let engine: Loose = null;
    const { modules } = createEngineContext({ parameterManager: pm, audioEngineProvider: () => engine as unknown as RawAudioEngine });
    await modules.setChain('EW::I', [slot('a')]);
    modules.setBypass('EW::I', 'a', 1);
    expect(modules.getChains()['EW::I'][0].bypass).toBe(1);
    engine = fakeEngine();
    modules.setBypass('EW::I', 'a', 0);
    await Promise.resolve();
    expect(engine.setModuleChain).toHaveBeenCalledWith('EW::I', [{ ...slot('a'), bypass: 0 }]);
    expect(engine.setModuleBypass).toHaveBeenCalledWith('EW::I', 'a', 0);
  });
});
