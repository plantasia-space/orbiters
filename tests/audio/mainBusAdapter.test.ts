/**
 * The adapter's main bus: built on first use between the World and the OUT fader, and a Moon or Star
 * chain (`moon:I`) runs there, never in a World stage.
 */
import { describe, it, expect, vi } from 'vitest';
import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';

// A stand-in reaching into the adapter's own fields.
type Adapter = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

type Edges = Set<unknown>;
const node = (name: string) => {
  const out: Edges = new Set();
  const param = { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime(v: number) { param.value = v; } };
  return {
    name, out, gain: param, pan: { ...param, value: 0 },
    connect(dst: unknown) { out.add(dst); return dst; },
    disconnect(dst?: unknown) { if (dst === undefined) out.clear(); else out.delete(dst); },
  };
};

vi.mock('../../src/audio/audioContextBoot', () => ({
  getAudioContext: () => ({
    state: 'suspended',
    currentTime: 0,
    createGain: () => node('gain'),
    createStereoPanner: () => node('panner'),
  }),
  getInstalledAudioContextInfo: () => null,
}));

/** An adapter with no World stages: the source stage goes straight to what follows the World. */
function adapter() {
  const a = Object.create(AudioEngineAdapter.prototype) as Adapter;
  a._dimensionChains = new Map();
  a._dimensionInserts = new Map();
  a._moduleInserts = new Map();
  a._instruments = new Map();
  a._dimensionOrder = [];
  a._dimensionRouting = null;
  a._mainBus = null;
  a._busChains = new Map();
  a._busStrips = new Map();
  a._channels = new Map();
  a._busWanted = null;
  a._inputStageTarget = null;
  a.normalizationGain = node('normalization');
  a.inputLevelGain = node('input');
  a.bodyLevelGain = node('out');
  a.playback = {};
  return a;
}

describe('the main bus in the adapter', () => {
  it('is built on first use, between the World and the OUT fader', () => {
    const a = adapter();
    a._rewireGlobalChain();
    const input = a.inputLevelGain as ReturnType<typeof node>;
    expect([...input.out]).toEqual([a.bodyLevelGain]);

    a.setMixer({ crossfade: 50 });
    const bus = a._mainBus as { input: unknown; output: ReturnType<typeof node> };
    expect(bus).toBeTruthy();
    expect([...input.out]).toEqual([bus.input]);
    expect([...bus.output.out]).toEqual([a.bodyLevelGain]);
  });

  it('runs a Moon or Star chain in the bus, not as a World insert', async () => {
    const a = adapter();
    a._rewireGlobalChain();
    const spliced = vi.fn();
    a.setDimensionInserts = spliced;
    const synced = vi.fn(async () => true);
    const stage = { input: node('comp.in'), output: node('comp.out') };
    a._moduleInserts.set('star:I', { stage, sync: synced, setPlacement() {}, dispose() {} });
    a.setBusRouting('star', [['I']]);
    await a.setModuleChain('star:I', [{ slotId: 'star.I.sound.1', moduleId: 'ps.bitcrusher' }]);

    expect(synced).toHaveBeenCalled();
    expect(spliced).not.toHaveBeenCalled();
    // The Star's dimension I is in the path: its trim feeds the chain's stage.
    const trims = [...(a._mainBus as { input: ReturnType<typeof node> }).input.out];
    expect(trims.length).toBeGreaterThan(0);
    expect([...stage.output.out].length).toBe(1);
  });

  it('attaches a chain that landed before there was anywhere to put the bus', async () => {
    const a = adapter();
    const out = a.bodyLevelGain;
    a.bodyLevelGain = null;
    const stage = { input: node('comp.in'), output: node('comp.out') };
    a._moduleInserts.set('star:I', { stage, sync: async () => true, setPlacement() {}, dispose() {} });
    await a.setModuleChain('star:I', [{ slotId: 'star.I.sound.1', moduleId: 'ps.bitcrusher' }]);
    expect(a._mainBus).toBeNull();

    a.bodyLevelGain = out;
    a.setBusRouting('star', [['I']]);
    await new Promise((done) => setTimeout(done, 0));
    expect([...stage.output.out].length).toBe(1);
  });

  it('runs the Moon, the mixer and the routing asked before there was anywhere to put the bus', async () => {
    const a = adapter();
    const out = a.bodyLevelGain;
    a.bodyLevelGain = null;
    a.setMoon(true);
    a.setMixer({ crossfade: 20 });
    a.setBusRouting('moon', [['I']]);
    expect(a._mainBus).toBeNull();

    a.bodyLevelGain = out;
    const stage = { input: node('comp.in'), output: node('comp.out') };
    a._moduleInserts.set('moon:I', { stage, sync: async () => true, setPlacement() {}, dispose() {} });
    await a.setModuleChain('moon:I', [{ slotId: 'moon.I.sound.1', moduleId: 'ps.bitcrusher' }]);
    const bus = a._mainBus as { hasMoon(): boolean; moonSounds(): boolean };
    expect(bus.hasMoon()).toBe(true);
    // The Moon's I is routed and holds a module, so its branch is wired.
    expect(bus.moonSounds()).toBe(true);
  });

  it('tells each chain where it sits, again whenever its routing changes', async () => {
    const a = adapter();
    a._rewireGlobalChain();
    const placed: unknown[] = [];
    const stage = { input: node('rev.in'), output: node('rev.out') };
    a._moduleInserts.set('moon:II', { stage, sync: async () => true, setPlacement: (p: unknown) => placed.push(p), dispose() {} });
    a.setMoon(true);
    a.setBusRouting('moon', [['I'], ['II']]);
    await a.setModuleChain('moon:II', [{ slotId: 'moon.II.sound.1', moduleId: 'ps.oneReverb' }]);
    expect(placed.at(-1)).toEqual({ body: 'moon', dimension: 'II', stage: 1, stageWidth: 1 });
    a.setBusRouting('moon', [['I', 'II']]);
    expect(placed.at(-1)).toEqual({ body: 'moon', dimension: 'II', stage: 0, stageWidth: 2 });
  });
});

