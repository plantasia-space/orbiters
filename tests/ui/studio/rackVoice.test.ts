import { describe, expect, it, vi } from 'vitest';

import { createRackVoice, voiceRouting } from '../../../src/ui/react/studio/rack/rackVoice';
import type { RackDimension } from '../../../src/ui/react/studio/rack/stageRack';

const NONE = { x: { mappings: [] }, y: { mappings: [] }, z: { mappings: [] } };
const dimension = (rack: RackDimension['sound']['rack'], enabled = true): RackDimension => ({ id: 'I', enabled, sound: { rack }, visual: { rack: [], panels: [] }, axes: NONE, toggles: [] });
const bit = (slotId: string, params: Record<string, number | string> = {}) => ({ slotId, moduleId: 'ps.bitcrusher', moduleVersion: '1.0.0', params });

function fakeVoice() {
  const chains: Record<string, { slotId: string; moduleId: string; params?: Record<string, number | string>; bypass?: number }[]> = {};
  const voice = {
    getChains: () => chains,
    setChain: vi.fn(async (id: string, slots: typeof chains[string]) => void (chains[id] = slots)),
    setParam: vi.fn(),
    setClips: vi.fn(),
    setPattern: vi.fn(),
    setScenes: vi.fn(),
    setAsset: vi.fn(),
  };
  return { voice, chains };
}

describe('the voice playing the rack', () => {
  it("hands a Drum Sequencer's beats with its chain, then each change, and an undo back to none as its default", () => {
    const { voice, chains } = fakeVoice();
    const rack = createRackVoice(voice);
    const drums = (pattern?: object) => ({ slotId: 'd', moduleId: 'ps.drumSequencer', moduleVersion: '1.0.0', params: {}, ...(pattern ? { pattern } : {}) });
    const edited = { v: 1, beats: [{ bars: 1, hits: [[0, 2, 100, 100, 1, 0]] }] };
    rack.play('EW::II', dimension([drums()] as never));
    expect(chains['EW::II'][0]).not.toHaveProperty('pattern');
    rack.play('EW::II', dimension([drums(edited)] as never));
    expect(voice.setPattern).toHaveBeenLastCalledWith('EW::II', 'd', edited);
    rack.play('EW::II', dimension([drums()] as never));
    expect(voice.setPattern).toHaveBeenLastCalledWith('EW::II', 'd', null);
    expect(voice.setChain).toHaveBeenCalledTimes(1);
  });

  it("runs a dimension's sound rack at its module's defaults and the rack's values", () => {
    const { voice, chains } = fakeVoice();
    createRackVoice(voice).play('EW::I', dimension([bit('a', { drive: 12 })]));
    expect(chains['EW::I']).toHaveLength(1);
    expect(chains['EW::I'][0].params).toMatchObject({ drive: 12, resolution: 24 });
  });

  it('writes a changed value as one parameter, not a new chain', () => {
    const { voice } = fakeVoice();
    const rack = createRackVoice(voice);
    rack.play('EW::I', dimension([bit('a')]));
    rack.play('EW::I', dimension([bit('a', { drive: 6 })]));
    expect(voice.setChain).toHaveBeenCalledTimes(1);
    expect(voice.setParam).toHaveBeenCalledWith('EW::I', 'a', 'drive', 6);
  });

  it('hands nothing over when its own sound rack did not change', () => {
    const { voice } = fakeVoice();
    const rack = createRackVoice(voice);
    rack.play('EW::I', dimension([bit('a')]));
    rack.play('EW::I', dimension([bit('a')]));
    expect(voice.setChain).toHaveBeenCalledTimes(1);
    expect(voice.setParam).not.toHaveBeenCalled();
  });

  it('runs a new chain for a new structure, keeping the power of the slots it still runs', () => {
    const { voice, chains } = fakeVoice();
    const rack = createRackVoice(voice);
    rack.play('EW::I', dimension([bit('a')]));
    chains['EW::I'][0].bypass = 1;
    rack.play('EW::I', dimension([bit('b'), bit('a')]));
    expect(voice.setChain).toHaveBeenCalledTimes(2);
    expect(chains['EW::I'].map((slot) => [slot.slotId, slot.bypass])).toEqual([['b', undefined], ['a', 1]]);
  });

  it('runs a module its manifest keeps off a Moon bypassed there: kept, never heard; on the Star as stored', () => {
    const { voice, chains } = fakeVoice();
    const rack = createRackVoice(voice);
    const limiter = { slotId: 'l', moduleId: 'ps.limiter', moduleVersion: '1.0.0', params: {} };
    rack.play('moon:I', dimension([bit('a'), limiter] as never));
    expect(chains['moon:I'].map((slot) => [slot.slotId, slot.bypass])).toEqual([['a', undefined], ['l', 1]]);
    rack.play('star:I', dimension([limiter] as never));
    expect(chains['star:I'][0].bypass).toBeUndefined();
  });

  it('runs nothing for a dimension that is off, or absent', () => {
    const { voice, chains } = fakeVoice();
    const rack = createRackVoice(voice);
    rack.play('EW::I', dimension([bit('a')], false));
    rack.play('EW::II', null);
    expect(chains).toEqual({ 'EW::I': [], 'EW::II': [] });
  });

  it('gives a parameter the rack value back once no axis drives it', () => {
    const { voice } = fakeVoice();
    const rack = createRackVoice(voice);
    const mapped = { ...NONE, x: { mappings: [{ module: 'a', parameter: 'drive', min: 0, equilibrium: 6, max: 24, curveLow: 'lin', curveHigh: 'lin' }] } };
    rack.play('EW::I', { ...dimension([bit('a', { drive: 3 })]), axes: mapped } as RackDimension);
    rack.play('EW::I', dimension([bit('a', { drive: 3 })]));
    expect(voice.setParam).toHaveBeenCalledTimes(1);
    expect(voice.setParam).toHaveBeenCalledWith('EW::I', 'a', 'drive', 3);
  });

  it('hands a forgotten dimension over whole', () => {
    const { voice } = fakeVoice();
    const rack = createRackVoice(voice);
    rack.play('EW::I', dimension([bit('a')]));
    rack.forget('EW::I');
    rack.play('EW::I', dimension([bit('a')]));
    expect(voice.setChain).toHaveBeenCalledTimes(2);
  });
});

describe('voiceRouting', () => {
  it("puts the rack's I / II / III on the voice's dimensions by index", () => {
    expect(voiceRouting([['I'], ['II', 'III']], ['EW::I', 'EW::II', 'EW::III'])).toEqual([['EW::I'], ['EW::II', 'EW::III']]);
  });

  it('drops a rack dimension the voice lacks, and a stage left empty', () => {
    expect(voiceRouting([['I', 'II'], ['III']], ['EW::I', 'EW::II'])).toEqual([['EW::I', 'EW::II']]);
  });
});
