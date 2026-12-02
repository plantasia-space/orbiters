import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chainSlots, createChain } from '../../../src/modules/chain';

const mocks = vi.hoisted(() => ({
  input: { connect: vi.fn(), disconnect: vi.fn() }, output: { connect: vi.fn(), disconnect: vi.fn() },
  effects: { sync: vi.fn(), dispose: vi.fn(), setParam: vi.fn(), setBypass: vi.fn() },
  heads: { sync: vi.fn(), dispose: vi.fn(), setParam: vi.fn(), setBypass: vi.fn(), noteOn: vi.fn(), noteOff: vi.fn() },
  time: { dispose: vi.fn(), update: vi.fn(), setLfoBank: vi.fn() },
}));
vi.mock('../../../src/audio/modules/engines/faust/moduleInserts', () => ({
  createModuleInserts: () => ({ ...mocks.effects, stage: { input: mocks.input, output: mocks.output }, setPlacement: vi.fn(), outputOf: () => null }),
}));
vi.mock('../../../src/audio/modules/engines/faust/noteHeads', () => ({
  createNoteHeads: () => ({ ...mocks.heads, target: () => mocks.heads, setTonality: vi.fn(), outputOf: () => null }),
}));
vi.mock('../../../src/audio/modules/engines/faust/musicalTimeFeed', () => ({ createMusicalTimeFeed: () => ({ ...mocks.time }) }));

const context = () => ({ currentTime: 0, sampleRate: 48000, resume: vi.fn(), suspend: vi.fn(), close: vi.fn() });
const audioContext = (value: ReturnType<typeof context>) => value as unknown as AudioContext;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.effects.sync.mockResolvedValue(true); mocks.heads.sync.mockResolvedValue(true);
  mocks.effects.setParam.mockReturnValue(false); mocks.effects.setBypass.mockReturnValue(false);
});

describe('caller-owned module chain', () => {
  it('does not create sources, connect to destination or change the caller context state', async () => {
    const caller = context(); const core = createChain(audioContext(caller), { modules: ['delay'] });
    await core.ready;
    expect(core.context).toBe(caller); expect(core.input).toBe(mocks.input); expect(core.output).toBe(mocks.output);
    expect(mocks.output.connect).not.toHaveBeenCalled();
    core.dispose(); core.dispose();
    expect(caller.resume).not.toHaveBeenCalled(); expect(caller.suspend).not.toHaveBeenCalled(); expect(caller.close).not.toHaveBeenCalled();
    expect(mocks.effects.dispose).toHaveBeenCalledTimes(1); expect(mocks.heads.dispose).toHaveBeenCalledTimes(1);
  });
  it('rejects failed construction and disposes everything it owns', async () => {
    mocks.heads.sync.mockResolvedValue(false);
    const core = createChain(audioContext(context()), { modules: ['velocity', 'sampler'] });
    await expect(core.ready).rejects.toThrow('note chain did not build');
    expect(mocks.effects.dispose).toHaveBeenCalledTimes(1); expect(mocks.heads.dispose).toHaveBeenCalledTimes(1);
    expect(mocks.time.dispose).toHaveBeenCalledTimes(1);
  });
  it('does not dispose a caller musical-time feed', async () => {
    const core = createChain(audioContext(context()), { modules: ['delay'], musicalTime: mocks.time as never });
    await core.ready; core.dispose(); expect(mocks.time.dispose).not.toHaveBeenCalled();
  });
  it('validates an entire parameter batch before writing any unit', async () => {
    const core = createChain(audioContext(context()), { modules: ['noteEcho', 'noteEcho', 'sampler'], set: { '3.polyphony': '4' } });
    await core.ready; vi.clearAllMocks();
    expect(() => core.setParams({ '3': { polyphony: 8 } })).toThrow();
    expect(core.slots[2].params?.polyphony).toBe(4); expect(mocks.heads.setParam).not.toHaveBeenCalled();
    core.setParams({ '1': { repeats: 3 }, '3': { polyphony: 2 } });
    expect(core.slots[0].params?.repeats).toBe(3); expect(core.slots[2].params?.polyphony).toBe(2);
    core.dispose();
  });
  it('keeps an LFO bank of its own: a slot\'s bank controls turn the LFO it reads, and its units hear it', async () => {
    const core = createChain(audioContext(context()), { modules: ['subtractive'] });
    await core.ready;
    // Its units hear the bank from the start: on the tempo (no World, no body to run on).
    expect(mocks.time.setLfoBank).toHaveBeenLastCalledWith(expect.objectContaining({ '0.sync': 1 }));
    expect(core.lfoBank().rateIns).toEqual(['hz', 'beats']);
    expect(() => core.setParam('1', 'bank:lfo.rate-in', 'hz')).not.toThrow();
    core.setParam('1', 'bank:lfo.hz', 3);
    expect(core.lfoBank().lfos['1x']).toMatchObject({ rateIn: 'hz', hz: 3 });
    expect(mocks.time.setLfoBank).toHaveBeenLastCalledWith(expect.objectContaining({ '0.sync': 0, '0.hz': 3 }));
    // An input switched in the same batch: the bank key turns the LFO it now reads.
    core.setParams({ '1': { lfoInput: '2y', 'bank:lfo.shape': 0.5 } });
    expect(core.slots[0].params?.lfoInput).toBe('2y');
    expect(core.slots[0].params).not.toHaveProperty('bank:lfo.shape');
    expect(core.lfoBank().lfos['2y'].shape).toBe(0.5);
    expect(core.lfoBank().lfos['1x'].shape).toBe(0);
    // Never a slot parameter: nothing reaches the units as one.
    expect(mocks.heads.setParam.mock.calls.some(([, , key]) => String(key).startsWith('bank:'))).toBe(false);
    core.dispose();
  });
  it('applies the bank keys asked at creation (a slot\'s params and the URL\'s set), on the LFO each slot reads', async () => {
    const feed = { ...mocks.time, setLfoBank: vi.fn() };
    const core = createChain(audioContext(context()), {
      modules: [{ slotId: '1', moduleId: 'ps.subtractive', params: { 'bank:lfo.shape': 0.25 } }], musicalTime: feed as never,
      set: { '1.bank:lfo.hz': '3', '1.bank:lfo.rate-in': 'hz', '1.lfoInput': '3z' },
    });
    await core.ready;
    expect(core.lfoBank().lfos['3z']).toMatchObject({ rateIn: 'hz', hz: 3, shape: 0.25 });
    expect(core.lfoBank().lfos['1x'].shape).toBe(0);
    expect(feed.setLfoBank).toHaveBeenLastCalledWith(expect.objectContaining({ '8.sync': 0, '8.hz': 3 }));
    core.dispose();
  });
  it('a chain on a passed-in feed reads and turns the bank of the chain that owns the feed, never resets it', async () => {
    const feed = { ...mocks.time, setLfoBank: vi.fn() };
    const owner = createChain(audioContext(context()), { modules: ['subtractive'], musicalTime: feed as never });
    await owner.ready;
    owner.setParams({ '1': { 'bank:lfo.rate-in': 'hz', 'bank:lfo.hz': 5 } });
    const calls = feed.setLfoBank.mock.calls.length;
    const source = createChain(audioContext(context()), { modules: [{ slotId: 'source', moduleId: 'ps.subtractive' }], musicalTime: feed as never });
    await source.ready;
    // Nothing sent back to the defaults; the source reads the owner's LFO.
    expect(feed.setLfoBank.mock.calls.length).toBe(calls);
    expect(source.lfoBank().lfos['1x']).toMatchObject({ rateIn: 'hz', hz: 5 });
    source.setParam('source', 'bank:lfo.hz', 7);
    expect(owner.lfoBank().lfos['1x'].hz).toBe(7);
    source.dispose(); owner.dispose();
  });
  it('a write from any chain on a shared bank tells every chain on it; a joining chain\'s creation keys never overwrite the owner\'s bank', async () => {
    const feed = { ...mocks.time, setLfoBank: vi.fn() };
    const owner = createChain(audioContext(context()), { modules: ['subtractive'], musicalTime: feed as never });
    await owner.ready;
    owner.setParams({ '1': { 'bank:lfo.rate-in': 'hz', 'bank:lfo.hz': 5 } });
    const source = createChain(audioContext(context()), {
      modules: [{ slotId: 'source', moduleId: 'ps.subtractive', params: { 'bank:lfo.shape': 0.75 } }], musicalTime: feed as never,
      set: { '1.bank:lfo.hz': '9' },
    });
    await source.ready;
    expect(owner.lfoBank().lfos['1x']).toMatchObject({ hz: 5, shape: 0 });
    const heard = vi.fn();
    const off = owner.subscribe(heard);
    const before = owner.version();
    source.setParam('source', 'bank:lfo.shape', 0.5);
    expect(heard).toHaveBeenCalled();
    expect(owner.version()).toBeGreaterThan(before);
    // A disposed chain hears nothing more.
    off();
    source.dispose();
    const after = owner.version();
    const sourceAfter = source.version();
    owner.setParam('1', 'bank:lfo.hz', 6);
    // Its own write is told once, not once by the bank and once more by `setParams`.
    expect(owner.version()).toBe(after + 1);
    expect(source.version()).toBe(sourceAfter);
    owner.dispose();
  });
  it('replays values changed during compilation and keeps simultaneous chain asset identities separate', async () => {
    let resolve!: (value: boolean) => void;
    mocks.heads.sync.mockImplementationOnce(() => new Promise<boolean>((done) => { resolve = done; }));
    const first = createChain(audioContext(context()), { modules: ['sampler'] });
    await Promise.resolve(); first.setParam('1', 'polyphony', 4); resolve(true); await first.ready;
    expect(mocks.heads.setParam).toHaveBeenCalledWith(first.dimension, '1', 'polyphony', 4);
    const second = createChain(audioContext(context()), { modules: ['sampler'] }); await second.ready;
    expect(first.dimension).not.toBe(second.dimension); first.dispose(); second.dispose();
  });
  it('forwards notes to the composed head and rejects non-finite bypass', async () => {
    const core = createChain(audioContext(context()), { modules: ['velocity', 'sampler'] }); await core.ready;
    const note = { id: 'test', pitch: 60, velocity: 0.8, time: 0, source: 'test' };
    core.noteOn(note); expect(mocks.heads.noteOn).toHaveBeenCalledWith(note);
    expect(() => core.setBypass('1', NaN)).toThrow('finite'); core.dispose();
  });
  it('rejects invalid host values without resetting or partially writing parameters', async () => {
    const core = createChain(audioContext(context()), { modules: ['delay'], set: { mix: '40' } }); await core.ready;
    for (const value of [NaN, Infinity, -1, 101, 'bad', true]) {
      vi.clearAllMocks();
      expect(() => core.setParams({ '1': { feedback: 20, mix: value } })).toThrow('invalid value');
      expect(core.slots[0].params?.mix).toBe(40);
      expect(mocks.effects.setParam).not.toHaveBeenCalled(); expect(mocks.heads.setParam).not.toHaveBeenCalled();
    }
    expect(() => core.setParam('1', 'sync', 'bad')).toThrow();
    expect(() => core.setParam('1', 'division', 1.5)).toThrow();
    core.dispose();
  });
  it('rejects malformed URL overrides instead of overwriting an explicit value with a default', () => {
    for (const mix of ['NaN', 'Infinity', '', '-1', '101', 'bad']) {
      expect(() => chainSlots([{ slotId: 'delay', moduleId: 'ps.delay', params: { mix: 40 } }], { mix })).toThrow();
    }
    expect(() => chainSlots(['delay'], { nope: '1' })).toThrow('unknown parameter');
  });
  it('keeps disposal cancellation observable without an unhandled rejecting promise', async () => {
    let resolve!: (value: boolean) => void;
    mocks.effects.sync.mockImplementationOnce(() => new Promise<boolean>((done) => { resolve = done; }));
    const core = createChain(audioContext(context()), { modules: ['delay'] });
    core.dispose(); resolve(true);
    await new Promise((done) => setTimeout(done, 0));
    await expect(core.ready).rejects.toThrow('disposed');
  });
});
