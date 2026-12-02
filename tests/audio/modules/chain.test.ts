import { describe, expect, it } from 'vitest';
import { chainSlots, checkChain } from '../../../src/modules/chain';
import { parseModuleQuery } from '../../../src/modules/query';
import { laneShares } from '../../../src/audio/modules/laneBudget';

describe('standalone chain', () => {
  it('accepts external audio effects and a complete note head', () => {
    expect(() => checkChain(chainSlots(['delay', 'reverb']))).not.toThrow();
    expect(() => checkChain(chainSlots(['arpeggiator', 'noteEcho', 'sampler', 'delay', 'reverb']))).not.toThrow();
  });
  it('refuses missing instruments, illegal order and too many effects', () => {
    for (const modules of [['noteEcho'], ['delay', 'sampler'], ['sampler', 'sampler'], ['arpeggiator', 'arpeggiator', 'sampler'], ['delay', 'reverb', 'chorus', 'filters']]) {
      expect(() => checkChain(chainSlots(modules))).toThrow();
    }
  });
  it('budgets the whole note head, including two echoes', () => {
    const slots = chainSlots(['noteEcho', 'noteEcho', 'sampler'], { '3.polyphony': '4' });
    expect(laneShares(slots)).toEqual({ '1': 8, '2': 8 });
    expect(() => checkChain(slots)).not.toThrow();
    expect(() => checkChain(chainSlots(['noteEcho', 'noteEcho', 'sampler']))).toThrow();
  });
  it('addresses repeated modules by position and keeps unprefixed links', () => {
    const query = parseModuleQuery(new URLSearchParams('embed=module&module=delay,reverb&set=mix:50,2.mix:40&dev=1'))!;
    expect(query.moduleIds).toEqual(['ps.delay', 'ps.reverb']);
    const slots = chainSlots(query.moduleIds, query.set);
    expect(slots.map((slot) => slot.params?.mix)).toEqual([50, 40]);
    expect(query.dev).toBe(true);
  });
  it('rejects malformed query ids and ignores malformed parameter keys', () => {
    expect(parseModuleQuery(new URLSearchParams('embed=module&module=delay,../x'))).toBeNull();
    expect(parseModuleQuery(new URLSearchParams('embed=module&module=delay,&set=mix:50'))).toBeNull();
    expect(parseModuleQuery(new URLSearchParams('embed=module&module=delay&set=0.mix:1,nope.thing:2,mix:3'))?.set).toEqual({ mix: '3' });
    // An LFO's keys travel too (split at the last colon); a malformed one is dropped.
    expect(parseModuleQuery(new URLSearchParams('embed=module&module=wavetable&set=bank:l1.rate-in:beats,2.bank:lfo.hz:3,bank:l1:4,mix:5'))?.set)
      .toEqual({ 'bank:l1.rate-in': 'beats', '2.bank:lfo.hz': '3', mix: '5' });
  });
  it('keeps explicit source settings when no URL override is present', () => {
    expect(chainSlots([{ slotId: 'pad', moduleId: 'ps.subtractive', params: { attack: 350 } }])[0].params?.attack).toBe(350);
  });
});
