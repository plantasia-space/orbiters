// @vitest-environment jsdom
/**
 * The `lfo` EngineContext surface: the voice's LFO bank, read where the parameters do not say it
 * (the rate an LFO runs at, the rate ins this World offers, its bodies' rates), re-read on the bank's
 * change event and a dimension switch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ParameterManager } from '../../src/core/ParameterManager';
import { createEngineContext } from '../../src/ui/react/engine/createEngineContext';
import { LfoBank } from '../../src/input/lfoBank';
import { OrbitersEditMode } from '../../src/orbiter/edit/OrbitersEditMode';

function voice(bus: EventTarget) {
  const pm = new ParameterManager();
  const bank = new LfoBank(pm as never, { eventBus: bus });
  new OrbitersEditMode({ worldManager: {} as never, parameterManager: pm as never }).registerParameters();
  // Past the manager's simultaneous-write window of the registration's own writes.
  vi.advanceTimersByTime(100);
  return { pm, bank };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'performance'] }); });
afterEach(() => { vi.useRealTimers(); });

describe('the lfo surface', () => {
  it("reads the voice's bank: an axis's own LFO, its output, the rate it runs at", () => {
    const bus = new EventTarget();
    const { pm, bank } = voice(bus);
    const { lfo } = createEngineContext({ parameterManager: pm as never, lfoBankProvider: () => bank, eventBus: bus } as never);
    expect(lfo.available()).toBe(true);
    pm.setActiveDimension('EW::II');
    expect(lfo.lfoOf('y')).toBe('2y');
    pm.setActiveDimension('EW::I');
    expect(lfo.lfoOf('y')).toBe('1y');
    pm.setActiveDimension('EW::II');
    pm.setDimensionValue('y-lfo-on', 'EW::II', 1, 'hand', 1, { updateIntent: 'commit' });
    expect(lfo.isOn('y')).toBe(true);
    bank.setWorld({ frequencySources: { minimumCosmicLfo: 0.5 } });
    expect(lfo.rateHz('1x')).toBe(0.5);
    expect(lfo.bodyRates()).toEqual({ minimumCosmicLfo: 0.5 });
    expect(lfo.rateIns()).toEqual(['minimumCosmicLfo', 'hz', 'beats']);
    pm.setDimensionValue('y-lfo-on', 'EW::II', 0, 'hand', 1, { updateIntent: 'commit' });
  });

  it('is unavailable with safe defaults before the voice has its bank', () => {
    const { lfo } = createEngineContext({ parameterManager: new ParameterManager() } as never);
    expect(lfo.available()).toBe(false);
    expect(lfo.lfoOf('z')).toBe('1z');
    expect(lfo.isOn('z')).toBe(false);
    expect(lfo.definition('3z').rateIn).toBe('minimumCosmicLfo');
    expect(lfo.rateIns()).toHaveLength(6);
    expect(() => lfo.load(null)).not.toThrow();
  });

  it("hears its own voice's bank and a dimension switch, not another voice's", () => {
    const busA = new EventTarget();
    const busB = new EventTarget();
    const a = voice(busA);
    const b = voice(busB);
    const { lfo } = createEngineContext({ parameterManager: a.pm as never, lfoBankProvider: () => a.bank, eventBus: busA } as never);
    let heard = 0;
    const off = lfo.subscribe(() => { heard += 1; });
    a.pm.setDimensionValue('x-lfo-on', 'EW::I', 1, 'hand', 1, { updateIntent: 'commit' });
    expect(heard).toBe(1);
    b.pm.setDimensionValue('x-lfo-on', 'EW::I', 1, 'hand', 1, { updateIntent: 'commit' });
    expect(heard).toBe(1);
    document.dispatchEvent(new CustomEvent('orbiters:dimension-changed', { detail: { voiceId: null } }));
    expect(heard).toBe(2);
    off();
    a.pm.setDimensionValue('x-lfo-on', 'EW::I', 0, 'hand', 1, { updateIntent: 'commit' });
    expect(heard).toBe(2);
  });
});
