/**
 * The dimensions wired in stages: stages in series, the dimensions in a stage in parallel (the same
 * input, summed into the next stage). The ladder is one dimension per stage.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { parallelTrimDb, routableStages, sameRouting, seriesRouting } from '../../src/audio/dimensionRouting';
import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';

// Plain objects stand in for audio nodes; the fade reads the context's state.
const context = { state: 'suspended', currentTime: 0 };
vi.mock('../../src/audio/audioContextBoot', () => ({
  getAudioContext: () => context,
  getInstalledAudioContextInfo: () => null,
}));

type Node = {
  name: string;
  out: Set<Node>;
  connect(dst: Node): Node;
  disconnect(dst?: Node): void;
  gain: { value: number; cancelScheduledValues(): void; setValueAtTime(): void; linearRampToValueAtTime: ReturnType<typeof vi.fn> };
};
const node = (name: string): Node => {
  const n: Node = {
    name,
    out: new Set(),
    connect(dst) { n.out.add(dst); return dst; },
    disconnect(dst) { if (dst === undefined) n.out.clear(); else n.out.delete(dst); },
    gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime: vi.fn((v: number) => { n.gain.value = v; }) },
  };
  return n;
};
const names = (n: Node) => [...n.out].map((o) => o.name).sort();

/** A chain's Channel, at rest: never soloed. */
const idleStrip = () => ({ soloed: () => false, setGates: vi.fn(), setDirectTarget: vi.fn() });

// A stand-in reaching into the adapter's own fields.
type Adapter = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** An adapter with a source stage, a body fader and three dimension stages, as the ladder wires them. */
function voice() {
  const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
  const dims = ['EW::I', 'EW::II', 'EW::III'];
  const chains = new Map(dims.map((id) => [id, { dimensionId: id, inputGain: node(`${id}.in`), outputGain: node(`${id}.out`), strip: idleStrip() }]));
  Object.assign(adapter, {
    playback: null,
    normalizationGain: node('norm'),
    inputLevelGain: node('input'),
    bodyLevelGain: node('body'),
    masterGain: null,
    _inputStageTarget: null,
    _dimensionChains: chains,
    _dimensionOrder: dims,
    _dimensionRouting: null,
    _rewireGeneration: 0,
  });
  adapter._rewireGlobalChain();
  const [I, II, III] = dims.map((id) => chains.get(id)!);
  return { adapter, input: adapter.inputLevelGain as Node, I, II, III };
}

describe('routableStages', () => {
  it('keeps the dimensions the engine has, each once, and drops stages left empty', () => {
    const has = (id: string) => id !== 'EW::IV';
    expect(routableStages([['EW::I'], ['EW::IV'], ['EW::II', 'EW::I', 'EW::III']], has)).toEqual([['EW::I'], ['EW::II', 'EW::III']]);
  });

  it('trims each of n parallel dimensions by 1/n: −6 dB each for two, nothing alone', () => {
    expect(parallelTrimDb(1)).toBe(0);
    expect(parallelTrimDb(2)).toBeCloseTo(-6.02, 2);
    expect(parallelTrimDb(3)).toBeCloseTo(-9.54, 2);
  });

  it('is the ladder for one dimension per stage', () => {
    expect(seriesRouting(['a', 'b'])).toEqual([['a'], ['b']]);
    expect(sameRouting([['a'], ['b']], seriesRouting(['a', 'b']))).toBe(true);
    expect(sameRouting([['a', 'b']], [['a'], ['b']])).toBe(false);
    expect(sameRouting(null, null)).toBe(true);
  });
});

describe('setDimensionRouting', () => {
  afterEach(() => {
    context.state = 'suspended';
    vi.useRealTimers();
  });

  it('wires the ladder by default: source → I → II → III → body', () => {
    const { input, I, II, III } = voice();
    expect(names(input)).toEqual(['EW::I.in']);
    expect(names(I.outputGain)).toEqual(['EW::II.in']);
    expect(names(II.outputGain)).toEqual(['EW::III.in']);
    expect(names(III.outputGain)).toEqual(['body']);
  });

  it('runs a stage in parallel: I → II + III, both summed into the body', async () => {
    const { adapter, input, I, II, III } = voice();
    const alone = I.inputGain.gain.value;
    expect(await adapter.setDimensionRouting([['EW::I'], ['EW::II', 'EW::III']])).toBe(true);
    // Each parallel one takes −6 dB at its input level; the one alone keeps the stage headroom.
    expect(I.inputGain.gain.value).toBe(alone);
    expect(II.inputGain.gain.value).toBeCloseTo(alone / 2, 6);
    expect(III.inputGain.gain.value).toBeCloseTo(alone / 2, 6);
    expect(names(input)).toEqual(['EW::I.in']);
    expect(names(I.outputGain)).toEqual(['EW::II.in', 'EW::III.in']);
    expect(names(II.outputGain)).toEqual(['body']);
    expect(names(III.outputGain)).toEqual(['body']);
  });

  it('feeds every dimension of a stage from every one before it: I + II → III', async () => {
    const { adapter, input, I, II, III } = voice();
    await adapter.setDimensionRouting([['EW::I', 'EW::II'], ['EW::III']]);
    expect(names(input)).toEqual(['EW::I.in', 'EW::II.in']);
    expect(names(I.outputGain)).toEqual(['EW::III.in']);
    expect(names(II.outputGain)).toEqual(['EW::III.in']);
    expect(names(III.outputGain)).toEqual(['body']);
  });

  it('takes a dimension no stage holds out of the path, and goes back to the ladder on null', async () => {
    const { adapter, input, I, II, III } = voice();
    await adapter.setDimensionRouting([['EW::I'], ['EW::II']]);
    expect(names(I.outputGain)).toEqual(['EW::II.in']);
    expect(names(II.outputGain)).toEqual(['body']);
    expect(III.outputGain.out.size).toBe(0);
    await adapter.setDimensionRouting([['EW::I', 'EW::II', 'EW::III']]);
    expect(names(input)).toEqual(['EW::I.in', 'EW::II.in', 'EW::III.in']);
    await adapter.setDimensionRouting(null);
    expect(names(input)).toEqual(['EW::I.in']);
    expect(III.inputGain.gain.value).toBe(I.inputGain.gain.value);
    expect(names(I.outputGain)).toEqual(['EW::II.in']);
    expect(names(III.outputGain)).toEqual(['body']);
  });

  it('does nothing for the routing it already runs', async () => {
    const { adapter } = voice();
    expect(await adapter.setDimensionRouting([['EW::I'], ['EW::II']])).toBe(true);
    expect(await adapter.setDimensionRouting([['EW::I'], ['EW::II']])).toBe(false);
  });

  it('while playing, fades the outputs out, rewires only once silent, and fades them back', async () => {
    vi.useFakeTimers();
    context.state = 'running';
    const { adapter, I, II, III } = voice();
    const done = adapter.setDimensionRouting([['EW::I'], ['EW::II', 'EW::III']]);
    for (const chain of [I, II, III]) expect(chain.outputGain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 0.02);
    // Still the ladder while the fade runs.
    expect(names(I.outputGain)).toEqual(['EW::II.in']);
    await vi.advanceTimersByTimeAsync(30);
    expect(await done).toBe(true);
    expect(names(I.outputGain)).toEqual(['EW::II.in', 'EW::III.in']);
    for (const chain of [I, II, III]) expect(chain.outputGain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 0.02);
  });

  it('lands only the newest routing when one overtakes another mid-fade', async () => {
    vi.useFakeTimers();
    context.state = 'running';
    const { adapter, input, I } = voice();
    const first = adapter.setDimensionRouting([['EW::I'], ['EW::II', 'EW::III']]);
    await vi.advanceTimersByTimeAsync(10);
    const second = adapter.setDimensionRouting([['EW::I', 'EW::II', 'EW::III']]);
    await vi.advanceTimersByTimeAsync(30);
    expect([await first, await second]).toEqual([false, true]);
    expect(names(input)).toEqual(['EW::I.in', 'EW::II.in', 'EW::III.in']);
    expect(names(I.outputGain)).toEqual(['body']);
    expect(I.outputGain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 0.02);
  });
});
