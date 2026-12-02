import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEngineContext } from '../../src/ui/react/engine/createEngineContext';
import { ParameterManager } from '../../src/core/ParameterManager';

const slot = (slotId: string, params: Record<string, number> = {}) => ({ slotId, moduleId: 'ps.bitcrusher', params });

describe('the modules surface as the one copy of the chains', () => {
  let modules: ReturnType<typeof createEngineContext>['modules'];
  beforeEach(() => {
    ({ modules } = createEngineContext({ parameterManager: new ParameterManager() } as unknown as Parameters<typeof createEngineContext>[0]));
  });

  it('hands out one snapshot until something changes', async () => {
    await modules.setChain('EW::I', [slot('a', { drive: 0 })]);
    const first = modules.getChains();
    expect(modules.getChains()).toBe(first);
    modules.setParam('EW::I', 'a', 'drive', 12);
    expect(modules.getChains()).not.toBe(first);
    expect(modules.getChains()['EW::I'][0].params?.drive).toBe(12);
  });

  it('tells its listeners at once of an edit', async () => {
    const listener = vi.fn();
    modules.subscribe(listener);
    await modules.setChain('EW::I', [slot('a')]);
    modules.setParam('EW::I', 'a', 'drive', 3);
    modules.setBypass('EW::I', 'a', 1);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('keeps an unchanged slot the same object across snapshots', async () => {
    await modules.setChain('EW::I', [slot('a', { drive: 0 }), slot('b', { drive: 0 })]);
    const [a, b] = modules.getChains()['EW::I'];
    modules.setParam('EW::I', 'b', 'drive', 5);
    const [a2, b2] = modules.getChains()['EW::I'];
    expect(a2).toBe(a);
    expect(b2).not.toBe(b);
  });

  it('keeps a monitor control (an Audition) on its running slot through a rebuilt chain, and forgets it with the slot', async () => {
    const utility = (slotId: string) => ({ slotId, moduleId: 'ps.utility', params: { width: 100 } });
    await modules.setChain('EW::I', [utility('u')]);
    modules.setMonitor('EW::I', 'u', 'bassAudition', 'on', 'off');
    expect(modules.getChains()['EW::I'][0].params?.bassAudition).toBe('on');
    // The rack hands the chain again (another slot added): the rack never carried it, the voice keeps it.
    await modules.setChain('EW::I', [utility('u'), slot('a')]);
    expect(modules.getChains()['EW::I'][0].params).toEqual({ width: 100, bassAudition: 'on' });
    // Another module in its place, then the Utility back: off again.
    await modules.setChain('EW::I', [slot('u')]);
    await modules.setChain('EW::I', [utility('u')]);
    expect(modules.getChains()['EW::I'][0].params?.bassAudition).toBeUndefined();
  });

  it('turns every monitor back to rest when the Studio\'s modules close', async () => {
    await modules.setChain('EW::I', [{ slotId: 'u', moduleId: 'ps.utility', params: {} }]);
    modules.setMonitor('EW::I', 'u', 'soloSide', 'on', 'off');
    modules.clearMonitors();
    expect(modules.getChains()['EW::I'][0].params?.soloSide).toBe('off');
    await modules.setChain('EW::I', [{ slotId: 'u', moduleId: 'ps.utility', params: {} }]);
    expect(modules.getChains()['EW::I'][0].params?.soloSide).toBeUndefined();
  });
});
