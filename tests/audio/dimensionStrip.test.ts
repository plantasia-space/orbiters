/**
 * A World dimension's Channel as it sounds: Level, Solo and the sends, wired by the engine
 * between the dimension's chain and its output, the sends into the Moon's inputs.
 */
import { describe, it, expect, vi } from 'vitest';
import { createDimensionStrip, OPEN_GATES, soloGates, stripValues } from '../../src/audio/dimensionStrip';
import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';
import type { MainBusContext } from '../../src/audio/mainBus';

interface FakeNode {
  name: string;
  out: Set<FakeNode>;
  gain: { value: number; cancelScheduledValues(): void; setValueAtTime(): void; linearRampToValueAtTime(v: number): void };
  pan: FakeNode['gain'];
  connect(to: FakeNode): FakeNode;
  disconnect(to?: FakeNode): void;
}
const node = (name: string): FakeNode => {
  const param = { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime(v: number) { param.value = v; } };
  const n: FakeNode = {
    name, out: new Set(), gain: param, pan: { ...param, value: 0 },
    connect(to) { n.out.add(to); return to; },
    disconnect(to) { if (to === undefined) n.out.clear(); else n.out.delete(to); },
  };
  return n;
};

vi.mock('../../src/audio/audioContextBoot', () => ({
  getAudioContext: () => ({ state: 'suspended', currentTime: 0, createGain: () => node('gain'), createStereoPanner: () => node('panner') }),
  getInstalledAudioContextInfo: () => null,
}));

/** What reaches `to` from `from`: the sum over every path of the product of its gains. */
function transfer(from: FakeNode, to: FakeNode, seen = new Set<FakeNode>()): number {
  if (from === to) return 1;
  if (seen.has(from)) return 0;
  let total = 0;
  for (const next of from.out) total += from.gain.value * transfer(next, to, new Set([...seen, from]));
  return total;
}

const context = (): MainBusContext => ({
  createGain: () => node('gain') as unknown as GainNode,
  createStereoPanner: () => node('pan') as unknown as StereoPannerNode,
  currentTime: 0,
  state: 'suspended',
});
const db = (value: number) => 10 ** (value / 20);

describe('soloGates', () => {
  const stages = [['I'], ['II', 'III']];
  it('opens everything with none soloed, and with every one soloed', () => {
    expect([...soloGates(stages, () => false).values()]).toEqual([OPEN_GATES, OPEN_GATES, OPEN_GATES]);
    expect([...soloGates(stages, () => true).values()]).toEqual([OPEN_GATES, OPEN_GATES, OPEN_GATES]);
  });

  it('plays the soloed one and what feeds it; the rest is silent, sends and all', () => {
    const gates = soloGates(stages, (id) => id === 'II');
    expect(gates.get('II')).toEqual({ out: 1, send: 1, direct: 0 });
    // I feeds II: its sound passes, its sends don't (it isn't soloed).
    expect(gates.get('I')).toEqual({ out: 1, send: 0, direct: 0 });
    expect(gates.get('III')).toEqual({ out: 0, send: 0, direct: 0 });
  });

  it('lets a soloed dimension before the last stage out by its direct way', () => {
    const gates = soloGates([['I'], ['II'], ['III']], (id) => id === 'II');
    expect(gates.get('II')).toEqual({ out: 1, send: 1, direct: 1 });
    expect(gates.get('III')).toEqual({ out: 0, send: 0, direct: 0 });
  });

  it('adds several solos up; an earlier soloed one feeds a later one and keeps its sends', () => {
    const gates = soloGates([['I'], ['II'], ['III']], (id) => id === 'I' || id === 'III');
    expect(gates.get('III')).toEqual({ out: 1, send: 1, direct: 0 });
    expect(gates.get('I')).toEqual({ out: 1, send: 1, direct: 0 });
    expect(gates.get('II')).toEqual({ out: 1, send: 0, direct: 0 });
  });

  it('counts a Solo on a dimension out of the routing (switched off) for nothing', () => {
    expect(soloGates([['I'], ['II']], (id) => id === 'III').get('I')).toEqual(OPEN_GATES);
  });
});

describe('the strip', () => {
  /** A chain's deck channel → strip → output, the sends into three Moon inputs. */
  function wired(params = {}) {
    const from = node('deck');
    const to = node('output');
    from.connect(to);
    const moon = { I: node('moon.I'), II: node('moon.II'), III: node('moon.III') } as Record<string, FakeNode>;
    const strip = createDimensionStrip(context(), { from: from as unknown as AudioNode, to: to as unknown as AudioNode });
    strip.setMoonInputs((dimension) => moon[dimension] as unknown as AudioNode);
    strip.setValues(params);
    return { strip, from, to, moon };
  }

  it('reads the stored values sparse: Level 0 dB, Pan centre, Solo and Mute off, Post, every send Off', () => {
    expect(stripValues({})).toEqual({ level: 0, pan: 0, solo: false, mute: false, pre: false, sends: { I: -60, II: -60, III: -60 } });
  });

  it('takes the place of the chain\'s direct edge, Level on the way', () => {
    const { from, to, strip } = wired({ level: -6 });
    expect(transfer(from, to)).toBeCloseTo(db(-6), 6);
    strip.setParam('level', -60);
    expect(transfer(from, to)).toBe(0);
  });

  it('sends nothing by default: the Moon is silent, and no send is even built', () => {
    const { from, moon } = wired();
    expect(Object.values(moon).map((input) => transfer(from, input))).toEqual([0, 0, 0]);
    expect(from.out.size).toBe(1);
  });

  it('sends Post Level by default; Pre keeps sending with Level at −∞', () => {
    const { from, moon, strip } = wired({ sendII: -6 });
    expect(transfer(from, moon.II)).toBeCloseTo(db(-6), 6);
    expect(transfer(from, moon.I)).toBe(0);
    strip.setParam('level', -60);
    expect(transfer(from, moon.II)).toBe(0);
    strip.setParam('tap', 'pre');
    expect(transfer(from, moon.II)).toBeCloseTo(db(-6), 6);
  });

  it('a send turned Off glides shut but stays linked, so what the Moon holds rings out', () => {
    const { from, moon, strip } = wired({ sendI: 0 });
    expect(transfer(from, moon.I)).toBe(1);
    strip.setParam('sendI', -60);
    expect(transfer(from, moon.I)).toBe(0);
    // Still wired: only its gain closed.
    expect([...from.out].length).toBe(2);
    strip.setParam('sendI', 0);
    expect(transfer(from, moon.I)).toBe(1);
  });

  it('silences a dimension Solo leaves out, its sends with it', () => {
    const { from, to, moon, strip } = wired({ sendI: 0 });
    strip.setGates({ out: 0, send: 0, direct: 0 });
    expect(transfer(from, to)).toBe(0);
    expect(transfer(from, moon.I)).toBe(0);
    strip.setGates(OPEN_GATES);
    expect(transfer(from, to)).toBe(1);
  });

  it('silences a muted dimension everywhere, over whatever Solo leaves, and gives it back', () => {
    const { from, to, moon, strip } = wired({ sendI: 0, tap: 'pre' });
    strip.setParam('mute', 'on');
    expect(transfer(from, to)).toBe(0);
    expect(transfer(from, moon.I)).toBe(0);
    // A Solo opening its gates doesn't unmute it.
    strip.setGates(OPEN_GATES);
    expect(transfer(from, to)).toBe(0);
    strip.setParam('mute', 'off');
    expect(transfer(from, to)).toBe(1);
    expect(transfer(from, moon.I)).toBe(1);
    // Stored muted, it starts silent.
    const stored = wired({ mute: 'on' });
    expect(transfer(stored.from, stored.to)).toBe(0);
  });
});

describe('the strip in the adapter', () => {
  // A stand-in reaching into the adapter's own fields.
  type Adapter = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  type Chain = { deckChannel: FakeNode; inputGain: FakeNode; outputGain: FakeNode };

  /** A voice of three World dimensions in series, each with its Channel, and a Moon. */
  function voice() {
    const a = Object.create(AudioEngineAdapter.prototype) as Adapter;
    Object.assign(a, {
      _dimensionChains: new Map(), _dimensionInserts: new Map(), _moduleInserts: new Map(), _instruments: new Map(), _channels: new Map(),
      _dimensionOrder: [], _dimensionRouting: null, _rewireGeneration: 0, _mainBus: null, _busChains: new Map(), _busStrips: new Map(), _busWanted: null,
      _inputStageTarget: null, normalizationGain: node('normalization'), inputLevelGain: node('input'), bodyLevelGain: node('out'), playback: {},
    });
    const ids = ['EW::I', 'EW::II', 'EW::III'];
    ids.forEach((id, i) => {
      (a._channels as Map<string, unknown>).set(id, { slotId: `u${i + 1}`, params: {} });
      a._ensureDimensionChain(id, { rewire: false });
    });
    a._rewireGlobalChain();
    a.setMoon(true);
    const moonReverb = { input: node('reverb'), output: node('reverb') };
    (a._moduleInserts as Map<string, unknown>).set('moon:I', { stage: moonReverb, sync: async () => true, setPlacement() {}, dispose() {} });
    a.setBusRouting('moon', [['I']]);
    const chain = (id: string) => (a._dimensionChains as Map<string, Chain>).get(id)!;
    const bus = a._mainBus as { input: FakeNode; moonInput(d: string): FakeNode };
    return { a, chain, bus, moonReverb };
  }

  it('keeps Level and the sends through a routing change (the rewire fades only the output)', async () => {
    const { a, chain, bus } = voice();
    a.setModuleParam('EW::III', 'u3', 'level', -12);
    a.setModuleParam('EW::III', 'u3', 'sendI', 0);
    const III = chain('EW::III');
    expect(transfer(III.deckChannel, bus.input)).toBeCloseTo(db(-12), 6);
    expect(transfer(III.deckChannel, bus.moonInput('I'))).toBeCloseTo(db(-12), 6);
    await a.setDimensionRouting([['EW::I'], ['EW::II', 'EW::III']]);
    expect(III.outputGain.gain.value).toBe(1);
    expect(transfer(III.deckChannel, bus.input)).toBeCloseTo(db(-12), 6);
    expect(transfer(III.deckChannel, bus.moonInput('I'))).toBeCloseTo(db(-12), 6);
  });

  it('keeps the sends linked when the Moon is taken away and given back', async () => {
    const { a, chain, bus } = voice();
    a.setModuleParam('EW::III', 'u3', 'sendI', 0);
    const into = bus.moonInput('I');
    a.setMoon(false);
    a.setMoon(true);
    expect(bus.moonInput('I')).toBe(into);
    expect(transfer(chain('EW::III').deckChannel, into)).toBe(1);
  });

  it('solos by a written value (a toggle\'s or the panel\'s): a middle dimension leaves directly, every one soloed is none', () => {
    const { a, chain, bus } = voice();
    a.setModuleParam('EW::II', 'u2', 'solo', 'on');
    expect(transfer(chain('EW::II').deckChannel, bus.input)).toBe(1);
    expect(transfer(chain('EW::III').deckChannel, bus.input)).toBe(0);
    // I feeds II.
    expect(transfer(chain('EW::I').deckChannel, chain('EW::II').inputGain)).toBe(1);
    a.setModuleParam('EW::I', 'u1', 'solo', 'on');
    a.setModuleParam('EW::III', 'u3', 'solo', 'on');
    expect(transfer(chain('EW::III').deckChannel, bus.input)).toBe(1);
    expect(transfer(chain('EW::II').deckChannel, chain('EW::III').inputGain)).toBe(1);
  });

  it('closes each Moon dimension with its Moon channel: Level, and a soloed earlier one returns directly', async () => {
    const { a } = voice();
    a.setMixer({ moonLevel: 0 });
    const stages = new Map<string, { input: FakeNode; output: FakeNode }>();
    for (const d of ['I', 'II']) {
      const stage = { input: node(`moon ${d}`), output: node(`moon ${d}`) };
      stage.input.connect(stage.output);
      stages.set(d, stage);
      (a._moduleInserts as Map<string, unknown>).set(`moon:${d}`, { stage, sync: async () => true, setPlacement() {}, dispose() {} });
    }
    await a.setBusRouting('moon', [['I'], ['II']]);
    for (const d of ['I', 'II']) {
      await a.setModuleChain(`moon:${d}`, [
        { slotId: `moon.${d}.sound.1`, moduleId: 'ps.delay', params: {} },
        { slotId: `mc${d}`, moduleId: 'ps.channel', params: d === 'I' ? { level: -6 } : {} },
      ]);
    }
    const bus = a._mainBus as { moonInput(d: string): FakeNode; output: FakeNode };
    // I's send runs I (−6 dB) then II into the return.
    expect(transfer(bus.moonInput('I'), bus.output)).toBeCloseTo(db(-6), 6);
    expect(transfer(bus.moonInput('II'), bus.output)).toBe(1);
    // I soloed: it returns directly, past the muted II; what is sent to II is silent.
    a.setModuleParam('moon:I', 'mcI', 'solo', 'on');
    expect(transfer(bus.moonInput('I'), bus.output)).toBeCloseTo(db(-6), 6);
    expect(transfer(bus.moonInput('II'), bus.output)).toBe(0);
    // Every one soloed is none.
    a.setModuleParam('moon:II', 'mcII', 'solo', 'on');
    expect(transfer(bus.moonInput('II'), bus.output)).toBe(1);
  });
});
