// @vitest-environment node
// A module chain as running units: built per slot, kept while the slot stays, disposed when it goes.
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import '../../../fakeWorklet';

import {
  createModuleInserts, controlValue, BYPASS_FADE_S, SWAP_FADE_S, type InsertSlot,
} from '../../../../../src/audio/modules/engines/faust/moduleInserts';
import type { ModuleDefinition, ParamValues } from '../../../../../src/audio/modules/schema';
import bitcrusherModule, { BITCRUSHER_MANIFEST } from '../../../../../src/audio/modules/audio-effects/bitcrusher/latest';
import multimodeFilterModule from '../../../../../src/audio/modules/audio-effects/multimodeFilter/latest';
import faustTestTimeModule from '../../../../../src/audio/modules/audio-effects/faustTestTime/latest';
import oneReverbModule from '../../../../../src/audio/modules/audio-effects/one/reverb/latest';
import type { MusicalTimeFeed } from '../../../../../src/audio/modules/engines/faust/musicalTimeFeed';
import { PS_TIME_OPTION, type TransportMessage } from '../../../../../src/audio/modules/engines/faust/musicalTime';

interface FakeParam {
  value: number;
  cancelScheduledValues: Mock;
  setValueAtTime: Mock<(v: number) => void>;
  linearRampToValueAtTime: Mock<(v: number) => void>;
}

/** Where a fake node sends its output: `connect` adds an edge, `disconnect` drops one (or all). */
interface FakeEdges {
  outputs: Set<object>;
  connect: Mock<(to: object) => void>;
  disconnect: Mock<(to?: object) => void>;
}

interface FakeGain extends FakeEdges {
  gain: FakeParam;
}

/** What the fake builds in place of an AudioWorkletNode. */
interface FakeWorkletNode extends FakeEdges {
  name: string;
  options: AudioWorkletNodeOptions;
  parameters: Map<string, { setValueAtTime: Mock }>;
  port: { postMessage: Mock };
}

interface FakeContext {
  built: FakeWorkletNode[];
  gains: FakeGain[];
  currentTime: number;
  createGain: () => FakeGain;
  audioWorklet: { addModule(): Promise<void> };
  state?: string;
  createAudioWorkletNode(name: string, options: AudioWorkletNodeOptions): FakeWorkletNode;
}

/** An AudioParam that records its automation and tracks its value. */
function fakeParam(value: number): FakeParam {
  const param: FakeParam = {
    value,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn((v: number) => { param.value = v; }),
    linearRampToValueAtTime: vi.fn((v: number) => { param.value = v; }),
  };
  return param;
}

function fakeEdges(): FakeEdges {
  const outputs = new Set<object>();
  return {
    outputs,
    connect: vi.fn((to: object) => { outputs.add(to); }),
    disconnect: vi.fn((to?: object) => { if (to) outputs.delete(to); else outputs.clear(); }),
  };
}

/**
 * A fake audio context: what the host and the inserts use, plus a clock. Keeps every node it made.
 * It has no `state` until a test starts it, so a chain there swaps without a fade.
 */
function fakeContext(): FakeContext {
  const built: FakeWorkletNode[] = [];
  const gains: FakeGain[] = [];
  return {
    built,
    gains,
    currentTime: 1,
    createGain: () => {
      const gain = { gain: fakeParam(1), ...fakeEdges() };
      gains.push(gain);
      return gain;
    },
    audioWorklet: { async addModule() {} },
    createAudioWorkletNode(name, options) {
      const addresses = [...bitcrusherModule.dsp.paramAddresses, ...multimodeFilterModule.dsp.paramAddresses, ...oneReverbModule.dsp.paramAddresses];
      const parameters = new Map(addresses.map((a) => [a, { setValueAtTime: vi.fn() }]));
      const node = { name, options, parameters, port: { postMessage: vi.fn() }, ...fakeEdges() };
      built.push(node);
      return node;
    },
  };
}

beforeEach(() => {
  globalThis.atob = (b64: string) => Buffer.from(b64, 'base64').toString('binary');
  globalThis.Blob = class { parts: BlobPart[] | undefined; constructor(parts?: BlobPart[]) { this.parts = parts; } } as unknown as typeof Blob;
  globalThis.URL.createObjectURL = () => 'blob:faust-test';
  globalThis.URL.revokeObjectURL = () => {};
});

/** The fake stands in for the audio context: its gains and nodes for the Web Audio ones. */
const asContext = (context: FakeContext): BaseAudioContext => context as unknown as BaseAudioContext;

const resolve = (moduleId: string) => (moduleId === bitcrusherModule.id ? bitcrusherModule : null);
const slot = (slotId: string, params: ParamValues = {}): InsertSlot => ({ slotId, moduleId: 'ps.bitcrusher', params });

describe('controlValue', () => {
  it('sends an enum as its option index and anything else as is', () => {
    expect(controlValue(BITCRUSHER_MANIFEST, 'mode', 'wrap')).toBe(2);
    expect(controlValue(BITCRUSHER_MANIFEST, 'mix', 100)).toBe(100);
  });
});

/** The chain's own stage: the first four gains the inserts make (input, wet, dry, output). */
const stageOf = (context: FakeContext) => {
  const [input, wet, dry, output] = context.gains;
  return { input, wet, dry, output };
};

/**
 * A unit as the fake saw it built: its node, then its four gains (input, wet, dry, output), in the
 * order it makes them, after the stage's four.
 */
const unitsOf = (context: FakeContext) => context.built.map((node, i) => {
  const [input, wet, dry, output] = context.gains.slice(4 + i * 4, 8 + i * 4);
  return { node, input, wet, dry, output };
});
type BuiltUnit = ReturnType<typeof unitsOf>[number];

/** The nodes the stage's wet path runs through, in order: each unit by its node. */
const wiredOf = (context: FakeContext): FakeWorkletNode[] => {
  const stage = stageOf(context);
  const units = unitsOf(context);
  const path: FakeWorkletNode[] = [];
  let from: FakeEdges = stage.input;
  for (;;) {
    const unit = units.find((u) => from.outputs.has(u.input));
    if (!unit) break;
    path.push(unit.node);
    from = unit.output;
  }
  expect(from.outputs.has(stage.wet)).toBe(true);
  return path;
};

const destroyCount = (node: FakeWorkletNode) =>
  node.port.postMessage.mock.calls.filter(([message]) => (message as { type?: string })?.type === 'destroy').length;

/** Still processing: its bypass crossfade wired around a node that was never destroyed. */
const intact = (unit: BuiltUnit) => destroyCount(unit.node) === 0
  && unit.input.outputs.has(unit.node) && unit.input.outputs.has(unit.dry)
  && unit.node.outputs.has(unit.wet) && unit.wet.outputs.has(unit.output) && unit.dry.outputs.has(unit.output);

/** Gone: destroyed once, and nothing it owns sends anywhere. */
const released = (unit: BuiltUnit) => destroyCount(unit.node) === 1
  && [unit.node, unit.input, unit.wet, unit.dry, unit.output].every((n) => n.outputs.size === 0);

describe('createModuleInserts', () => {
  it('builds one unit per slot in order, and writes every value (defaults for the rest)', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    expect(await inserts.sync([slot('a', { resolution: 8, mode: 'fold' }), slot('b')])).toBe(true);
    const nodes = context.built;
    expect(wiredOf(context)).toEqual(nodes);
    expect(nodes[0].parameters.get('/bitcrusher/resolution')!.setValueAtTime).toHaveBeenCalledWith(8, 1);
    expect(nodes[0].parameters.get('/bitcrusher/mode')!.setValueAtTime).toHaveBeenCalledWith(0, 1);
    expect(nodes[1].parameters.get('/bitcrusher/mix')!.setValueAtTime).toHaveBeenCalledWith(100, 1);
  });

  it('is one stage from its creation: an empty chain passes the signal straight through', () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    const stage = stageOf(context);
    expect(inserts.stage).toEqual({ input: stage.input, output: stage.output });
    expect(stage.input.outputs.has(stage.wet) && stage.wet.outputs.has(stage.output)).toBe(true);
    expect([stage.wet.gain.value, stage.dry.gain.value]).toEqual([1, 0]);
  });

  it('keeps a slot that stays, disposes one that goes once wired past it, and skips unknown modules', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    await inserts.sync([slot('a'), slot('b')]);
    const [a, b] = unitsOf(context);
    await inserts.sync([slot('b'), { slotId: 'x', moduleId: 'ps.unknown' }]);
    expect(wiredOf(context)).toEqual([b.node]);
    expect(released(a)).toBe(true);
    expect(intact(b)).toBe(true);
    expect(context.built).toHaveLength(2);
  });

  it('leaves the running chain untouched when a unit fails to build', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    await inserts.sync([slot('a')]);
    const [a] = context.built;
    const create = context.createAudioWorkletNode.bind(context);
    let calls = 0;
    context.createAudioWorkletNode = (name, options) => {
      calls += 1;
      if (calls === 2) throw new Error('no worklet');
      return create(name, options);
    };
    await expect(inserts.sync([slot('b'), slot('c')])).rejects.toThrow('no worklet');
    const [b] = context.built.slice(-1);
    expect(b.port.postMessage).toHaveBeenCalledWith({ type: 'destroy' });
    expect(a.port.postMessage).not.toHaveBeenCalled();
    expect(wiredOf(context)).toEqual([a]);
    expect(inserts.setParam('a', 'drive', 3)).toBe(true);
  });

  it('writes one value to a running slot, and reports a slot that runs nothing', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    await inserts.sync([slot('a')]);
    const [a] = context.built;
    expect(inserts.setParam('a', 'drive', 12)).toBe(true);
    expect(a.parameters.get('/bitcrusher/drive')!.setValueAtTime).toHaveBeenLastCalledWith(12, 1);
    expect(inserts.setParam('nope', 'drive', 12)).toBe(false);
  });

  it('builds a slot with the values it holds when the build lands, not when it was asked for', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    const wanted = slot('a', { drive: 0 });
    const pending = inserts.sync([wanted]);
    // A knob moves while the unit is still registering: the stored value is replaced in place.
    expect(inserts.setParam('a', 'drive', 24)).toBe(false);
    wanted.params = { ...wanted.params, drive: 24 };
    await pending;
    const [node] = context.built;
    expect(node.parameters.get('/bitcrusher/drive')!.setValueAtTime).toHaveBeenLastCalledWith(24, 1);
  });

  it('drops a sync overtaken by a newer one', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    const first = inserts.sync([slot('a')]);
    const second = inserts.sync([slot('a'), slot('b')]);
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(wiredOf(context)).toHaveLength(2);
  });

  it('disposes every unit and unplugs its stage', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    await inserts.sync([slot('a'), slot('b')]);
    inserts.dispose();
    unitsOf(context).forEach((unit) => expect(released(unit)).toBe(true));
    Object.values(stageOf(context)).forEach((gain) => expect(gain.outputs.size).toBe(0));
  });

  it('wraps each unit in its bypass: processing, wet x1 and dry x0', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    await inserts.sync([slot('a')]);
    const [a] = unitsOf(context);
    expect(intact(a)).toBe(true);
    expect([a.wet.gain.value, a.dry.gain.value]).toEqual([1, 0]);
  });

  it('fades a running slot to dry and back, linearly and exactly to each end', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    await inserts.sync([slot('a')]);
    const [{ wet, dry }] = unitsOf(context);
    expect(inserts.setBypass('a', 1)).toBe(true);
    expect(wet.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 1 + BYPASS_FADE_S);
    expect(dry.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 1 + BYPASS_FADE_S);
    inserts.setBypass('a', 0);
    expect(wet.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 1 + BYPASS_FADE_S);
    expect(dry.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 1 + BYPASS_FADE_S);
    expect(inserts.setBypass('nope', 1)).toBe(false);
  });

  it('builds a bypassed slot already dry, with no fade in', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    await inserts.sync([{ ...slot('a'), bypass: 1 }]);
    const [{ wet, dry }] = unitsOf(context);
    expect([wet.gain.value, dry.gain.value]).toEqual([0, 1]);
    expect(wet.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
  });

  it('keeps a slot bypassed across a sync of the chain', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    const a = { ...slot('a'), bypass: 1 };
    await inserts.sync([a]);
    await inserts.sync([a, slot('b')]);
    const [{ wet }] = unitsOf(context);
    expect(wet.gain.value).toBe(0);
  });
});

describe('a chain swap while the context runs', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout'] }); });
  afterEach(() => { vi.useRealTimers(); });

  /** Let every pending promise settle (setImmediate stays real). */
  const settle = () => new Promise<void>((done) => { setImmediate(done); });

  /** Move the audio clock and the timers on together, as a running context does. */
  const play = async (context: FakeContext, seconds: number) => {
    context.currentTime += seconds;
    await vi.advanceTimersByTimeAsync(seconds * 1000 + 2);
    await settle();
  };

  /** A running chain [a, b], ready to swap: built before the context started, so with no fade. */
  const running = async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    await inserts.sync([slot('a'), slot('b')]);
    context.state = 'running';
    const stage = stageOf(context);
    stage.wet.gain.linearRampToValueAtTime.mockClear();
    stage.dry.gain.linearRampToValueAtTime.mockClear();
    return { context, inserts, stage, units: unitsOf(context) };
  };

  it('fades to dry, rewires only once dry, then fades back, without a hard reconnect under the signal', async () => {
    const { context, inserts, stage, units: [a, b] } = await running();
    const probe = {};
    b.output.connect(probe as AudioNode);
    const done = inserts.sync([slot('b'), slot('a')]);
    await settle();

    // The fade to dry is on its way; the chain is still wired as it was.
    expect(stage.wet.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 1 + SWAP_FADE_S);
    expect(stage.dry.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 1 + SWAP_FADE_S);
    expect(wiredOf(context)).toEqual([a.node, b.node]);

    // Halfway there, still not rewired.
    await play(context, SWAP_FADE_S / 2);
    expect(wiredOf(context)).toEqual([a.node, b.node]);

    // Dry: rewired in the new order, and on its way back from dry.
    await play(context, SWAP_FADE_S / 2);
    expect(await done).toBe(true);
    expect(wiredOf(context)).toEqual([b.node, a.node]);
    const back = 1 + SWAP_FADE_S;
    expect(stage.wet.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, back + SWAP_FADE_S);
    expect(stage.dry.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, back + SWAP_FADE_S);
    // The dry path never leaves the stage, and the units and their probes stay as they were.
    expect(stage.input.outputs.has(stage.dry) && stage.dry.outputs.has(stage.output)).toBe(true);
    expect(intact(a) && intact(b)).toBe(true);
    expect(b.output.outputs.has(probe)).toBe(true);
  });

  it('adds and removes through dry too, disposing what left only after the rewire', async () => {
    const { context, inserts, stage, units: [a, b] } = await running();
    const done = inserts.sync([slot('a'), slot('c')]);
    await settle();
    const [, , c] = unitsOf(context);
    expect(intact(b)).toBe(true);
    expect(wiredOf(context)).toEqual([a.node, b.node]);
    await play(context, SWAP_FADE_S);
    expect(await done).toBe(true);
    expect(wiredOf(context)).toEqual([a.node, c.node]);
    expect(released(b)).toBe(true);
    expect(stage.wet.gain.linearRampToValueAtTime).toHaveBeenCalledTimes(2);
  });

  it('does not fade a chain whose shape is unchanged (values, bypass)', async () => {
    const { inserts, stage } = await running();
    expect(await inserts.sync([slot('a', { drive: 12 }), { ...slot('b'), bypass: 1 }])).toBe(true);
    expect(stage.wet.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
    expect(stage.dry.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
  });

  it('writes a value moved during the fade to the unit that lands', async () => {
    const { context, inserts } = await running();
    const c = slot('c', { drive: 0 });
    const done = inserts.sync([slot('a'), c]);
    await settle();
    c.params = { ...c.params, drive: 30 };
    await play(context, SWAP_FADE_S);
    await done;
    const [, , cUnit] = unitsOf(context);
    expect(cUnit.node.parameters.get('/bitcrusher/drive')!.setValueAtTime).toHaveBeenLastCalledWith(30, 1 + SWAP_FADE_S);
  });

  it('lands the newest chain when a swap overtakes one mid-fade, and brings the stage back', async () => {
    const { context, inserts, stage, units: [a, b] } = await running();
    const first = inserts.sync([slot('b'), slot('a'), slot('c')]);
    await settle();
    await play(context, SWAP_FADE_S / 2);
    // Back to the shape that is wired: the stage is on its way to dry, so it still has to come back.
    const second = inserts.sync([slot('a'), slot('b')]);
    await play(context, SWAP_FADE_S);
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(wiredOf(context)).toEqual([a.node, b.node]);
    expect(stage.wet.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, expect.any(Number));
    expect(stage.dry.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, expect.any(Number));
    // What the overtaken swap built never ran, and is gone.
    const [, , c] = unitsOf(context);
    expect(released(c)).toBe(true);
  });

  it('reuses what an overtaken swap built rather than building it again', async () => {
    const { context, inserts } = await running();
    const first = inserts.sync([slot('a'), slot('c')]);
    await settle();
    const second = inserts.sync([slot('c'), slot('a')]);
    await play(context, SWAP_FADE_S);
    await play(context, SWAP_FADE_S);
    expect([await first, await second]).toEqual([false, true]);
    const [a, b, c] = unitsOf(context);
    expect(context.built).toHaveLength(3);
    expect(wiredOf(context)).toEqual([c.node, a.node]);
    expect(released(b)).toBe(true);
  });

  it('brings a held stage back when the swap that overtook it fails to build', async () => {
    const { context, inserts, stage, units: [a, b] } = await running();
    const first = inserts.sync([slot('b'), slot('a')]);
    await settle();
    context.createAudioWorkletNode = () => { throw new Error('no worklet'); };
    const second = inserts.sync([slot('a'), slot('c')]);
    await expect(second).rejects.toThrow('no worklet');
    await play(context, SWAP_FADE_S);
    expect(await first).toBe(false);
    expect(wiredOf(context)).toEqual([a.node, b.node]);
    expect(stage.wet.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, expect.any(Number));
  });

  it('swaps at once when the context is not running (nothing plays, its clock stands still)', async () => {
    const { context, inserts, stage, units: [a, b] } = await running();
    context.state = 'suspended';
    expect(await inserts.sync([slot('b'), slot('a')])).toBe(true);
    expect(wiredOf(context)).toEqual([b.node, a.node]);
    expect(stage.wet.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
    expect([stage.wet.gain.value, stage.dry.gain.value]).toEqual([1, 0]);
  });

  it('releases everything when the voice is disposed mid-fade', async () => {
    const { context, inserts } = await running();
    const done = inserts.sync([slot('c')]);
    await settle();
    inserts.dispose();
    await play(context, SWAP_FADE_S);
    expect(await done).toBe(false);
    unitsOf(context).forEach((unit) => expect(released(unit)).toBe(true));
  });
});

describe('three voices swapping modules live', () => {
  /** A second effect on the same code, so a slot can change module (a replace) without a new artifact. */
  const other = { ...bitcrusherModule, id: 'ps.other' };
  const resolveBoth = (moduleId: string) => (moduleId === other.id ? other : resolve(moduleId));

  const voice = () => {
    const context = fakeContext();
    return { context, inserts: createModuleInserts({ context: asContext(context), resolve: resolveBoth }) };
  };

  it('each voice keeps what stays, releases what goes, and leaves nothing behind on dispose', async () => {
    const voices = [voice(), voice(), voice()];
    const chain = [slot('a'), slot('b'), slot('c')];
    await Promise.all(voices.map(({ inserts }) => inserts.sync(chain)));
    // What a caller hangs off a slot's output (a meter, a spectrum probe).
    const probe = {};
    voices.forEach(({ context }) => unitsOf(context).forEach((unit) => unit.output.connect(probe as AudioNode)));
    const [aOf, bOf, cOf] = [0, 1, 2].map((i) => (v: number) => unitsOf(voices[v].context)[i]);

    // At once, one swap per voice: replace b's module, reorder the chain, remove b.
    const swaps = await Promise.all([
      voices[0].inserts.sync([slot('a'), { ...slot('b'), moduleId: other.id }, slot('c')]),
      voices[1].inserts.sync([slot('c'), slot('a'), slot('b')]),
      voices[2].inserts.sync([slot('a'), slot('c')]),
    ]);
    expect(swaps).toEqual([true, true, true]);
    expect(voices.map(({ context }) => context.built.length)).toEqual([4, 3, 3]);

    for (const v of [0, 1, 2]) {
      const [a, b, c] = [aOf(v), bOf(v), cOf(v)];
      expect(intact(a) && intact(c)).toBe(true);
      expect(a.output.outputs.has(probe) && c.output.outputs.has(probe)).toBe(true);
      // Reordered, b stays; replaced or removed, it is released.
      expect(v === 1 ? intact(b) : released(b)).toBe(true);
    }
    expect(wiredOf(voices[1].context)).toEqual([cOf(1).node, aOf(1).node, bOf(1).node]);
    expect(wiredOf(voices[0].context)[1]).toBe(unitsOf(voices[0].context)[3].node);
    expect(wiredOf(voices[2].context)).toHaveLength(2);

    voices.forEach(({ inserts }) => inserts.dispose());
    for (const { context } of voices) {
      unitsOf(context).forEach((unit) => expect(released(unit)).toBe(true));
    }
  });

  it('builds nothing for a swap overtaken, or disposed, while its code registers', async () => {
    const { context, inserts } = voice();
    const overtaken = inserts.sync([slot('a'), slot('b')]);
    const latest = inserts.sync([slot('a')]);
    expect(await overtaken).toBe(false);
    expect(await latest).toBe(true);
    expect(context.built).toHaveLength(1);
    const pending = inserts.sync([slot('a'), slot('b')]);
    inserts.dispose();
    expect(await pending).toBe(false);
    expect(context.built).toHaveLength(1);
    unitsOf(context).forEach((unit) => expect(released(unit)).toBe(true));
  });
});

describe('a structural parameter while the context runs', () => {
  const resolveFilter = (moduleId: string) => (moduleId === multimodeFilterModule.id ? (multimodeFilterModule as ModuleDefinition) : resolve(moduleId));
  const typeOf = (node: FakeWorkletNode) => node.parameters.get(`/${multimodeFilterModule.dsp.dspName}/${multimodeFilterModule.manifest.dsp!.controls.type}`)!;

  const running = async (bypass = 0) => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve: resolveFilter });
    await inserts.sync([{ slotId: 'f', moduleId: multimodeFilterModule.id, params: {}, bypass }]);
    context.state = 'running';
    const [unit] = unitsOf(context);
    unit.wet.gain.linearRampToValueAtTime.mockClear();
    unit.dry.gain.linearRampToValueAtTime.mockClear();
    typeOf(unit.node).setValueAtTime.mockClear();
    return { context, inserts, unit };
  };

  it('lands through the bypass: to dry, the value the moment it is dry, then back', async () => {
    const { inserts, unit } = await running();
    expect(inserts.setParam('f', 'type', 'hp')).toBe(true);
    const dry = 1 + BYPASS_FADE_S;
    expect(unit.wet.gain.linearRampToValueAtTime.mock.calls).toEqual([[0, dry], [1, dry + BYPASS_FADE_S]]);
    expect(unit.dry.gain.linearRampToValueAtTime.mock.calls).toEqual([[1, dry], [0, dry + BYPASS_FADE_S]]);
    expect(typeOf(unit.node).setValueAtTime).toHaveBeenCalledTimes(1);
    expect(typeOf(unit.node).setValueAtTime.mock.calls[0][1]).toBe(dry);
  });

  it('comes back to where a half-bypassed slot was', async () => {
    const { inserts, unit } = await running(0.5);
    inserts.setParam('f', 'type', 'hp');
    const back = 1 + 2 * BYPASS_FADE_S;
    expect(unit.wet.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.5, back);
    expect(unit.dry.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.5, back);
  });

  it('lands a second switch with the first, never while the unit is heard', async () => {
    const { context, inserts, unit } = await running();
    inserts.setParam('f', 'type', 'hp');
    context.currentTime += BYPASS_FADE_S / 2;
    inserts.setParam('f', 'type', 'bp');
    const dry = 1 + BYPASS_FADE_S;
    // Both at the dry moment (the later write wins there); the fade is not restarted.
    expect(typeOf(unit.node).setValueAtTime.mock.calls.map(([, at]) => at)).toEqual([dry, dry]);
    expect(unit.wet.gain.linearRampToValueAtTime).toHaveBeenCalledTimes(2);
  });

  it('keeps a switch on its way to dry when the power moves, and comes back to the new bypass', async () => {
    const { context, inserts, unit } = await running();
    inserts.setParam('f', 'type', 'hp');
    context.currentTime += BYPASS_FADE_S / 2;
    unit.wet.gain.cancelScheduledValues.mockClear();
    inserts.setBypass('f', 0.25);
    const dry = 1 + BYPASS_FADE_S;
    // Only the way back is replaced: what comes after the dry moment.
    expect(unit.wet.gain.cancelScheduledValues).toHaveBeenCalledWith(dry + BYPASS_FADE_S / 2);
    expect(unit.wet.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.75, dry + BYPASS_FADE_S);
    expect(unit.dry.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.25, dry + BYPASS_FADE_S);
  });

  it('keeps a switch on its way to dry when the chain is handed over again unchanged', async () => {
    const { context, inserts, unit } = await running();
    inserts.setParam('f', 'type', 'hp');
    context.currentTime += BYPASS_FADE_S / 2;
    await inserts.sync([{ slotId: 'f', moduleId: multimodeFilterModule.id, params: { type: 'hp' } }]);
    const dry = 1 + BYPASS_FADE_S;
    expect(typeOf(unit.node).setValueAtTime.mock.calls.map(([, at]) => at)).toEqual([dry, dry]);
  });

  it('writes at once when nothing plays, when the slot is fully bypassed, and for a live parameter', async () => {
    for (const setup of [
      async () => { const r = await running(); r.context.state = 'suspended'; return r; },
      () => running(1),
    ]) {
      const { inserts, unit } = await setup();
      inserts.setParam('f', 'type', 'hp');
      expect(typeOf(unit.node).setValueAtTime.mock.calls[0][1]).toBe(1);
      expect(unit.wet.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
    }
    const { inserts, unit } = await running();
    inserts.setParam('f', 'cutoff', 800);
    // A live switch (one a toggle can flip) glides in its own DSP: it never goes through the bypass.
    inserts.setParam('f', 'slope', '24');
    expect(unit.wet.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
  });
});

describe('a fade cut short', () => {
  it('goes on from where it was: held natively where the context can', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    await inserts.sync([slot('a')]);
    const [{ wet }] = unitsOf(context);
    const hold = vi.fn();
    (wet.gain as unknown as { cancelAndHoldAtTime: Mock }).cancelAndHoldAtTime = hold;
    inserts.setBypass('a', 1);
    expect(hold).toHaveBeenCalledWith(1);
    expect(wet.gain.cancelScheduledValues).not.toHaveBeenCalled();
  });

  it('goes on from the value read before cancelling, where the hold is not native', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    await inserts.sync([slot('a')]);
    const [{ wet }] = unitsOf(context);
    // Half way through a fade; cancelling it drops the param back to where the fade began.
    wet.gain.value = 0.5;
    wet.gain.cancelScheduledValues.mockImplementation(() => { wet.gain.value = 1; });
    inserts.setBypass('a', 1);
    expect(wet.gain.setValueAtTime).toHaveBeenLastCalledWith(0.5, 1);
  });
});

describe('a swap overtaken mid-fade', () => {
  it('disposes what it built when the swap that took it over fails', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const context = fakeContext();
      const inserts = createModuleInserts({ context: asContext(context), resolve });
      await inserts.sync([slot('a')]);
      context.state = 'running';
      const first = inserts.sync([slot('a'), slot('b')]);
      await new Promise<void>((done) => { setImmediate(done); });
      // The next swap reuses b, then fails building c.
      const create = context.createAudioWorkletNode.bind(context);
      context.createAudioWorkletNode = () => { throw new Error('no worklet'); };
      await expect(inserts.sync([slot('a'), slot('b'), slot('c')])).rejects.toThrow('no worklet');
      context.createAudioWorkletNode = create;
      context.currentTime += SWAP_FADE_S;
      await vi.advanceTimersByTimeAsync(50);
      expect(await first).toBe(false);
      const [a, b] = unitsOf(context);
      expect(intact(a)).toBe(true);
      expect(released(b)).toBe(true);
      expect(wiredOf(context)).toEqual([a.node]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('disposes what it built for a slot the newer swap fills with another module', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const other = { ...bitcrusherModule, id: 'ps.other' };
      const context = fakeContext();
      const inserts = createModuleInserts({ context: asContext(context), resolve: (id) => (id === other.id ? other : resolve(id)) });
      await inserts.sync([slot('a')]);
      context.state = 'running';
      const first = inserts.sync([slot('a'), slot('b')]);
      await new Promise<void>((done) => { setImmediate(done); });
      const second = inserts.sync([slot('a'), { ...slot('b'), moduleId: other.id }]);
      context.currentTime += 2 * SWAP_FADE_S;
      await vi.advanceTimersByTimeAsync(100);
      expect([await first, await second]).toEqual([false, true]);
      const [, bitcrusherB, otherB] = unitsOf(context);
      expect(released(bitcrusherB)).toBe(true);
      expect(intact(otherB)).toBe(true);
      inserts.dispose();
      unitsOf(context).forEach((unit) => expect(released(unit)).toBe(true));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('musical time', () => {
  const transport: TransportMessage = {
    epoch: 3, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 12, beatsPerSec: 2, loop: null, atFrame: 480000, tempoBpm: 120, bar: { n: 4, d: 1 },
  };

  it('builds a unit with the transport in force, feeds it while it runs, and stops when it leaves', async () => {
    const context = fakeContext();
    const detach = vi.fn();
    const feed = { current: () => transport, lfoBank: () => null, attach: vi.fn(() => detach), update: vi.fn(), dispose: vi.fn() };
    const inserts = createModuleInserts({
      context: asContext(context),
      resolve: (moduleId) => (moduleId === faustTestTimeModule.id ? faustTestTimeModule : null),
      musicalTime: feed as unknown as MusicalTimeFeed,
    });
    await inserts.sync([{ slotId: 'a', moduleId: faustTestTimeModule.id }]);
    const [node] = context.built;
    expect((node.options.processorOptions as Record<string, unknown>)[PS_TIME_OPTION]).toEqual(transport);
    expect(feed.attach).toHaveBeenCalledWith(node, faustTestTimeModule.dsp.dspMeta);
    await inserts.sync([]);
    expect(detach).toHaveBeenCalledTimes(1);
  });
});

describe('placement context', () => {
  const place = (body: 'world' | 'moon' | 'star') => ({ body, dimension: 'I', stage: 0, stageWidth: 1, tap: body === 'moon' ? 'post' as const : null });
  const reverbSlot: InsertSlot = { slotId: 'r', moduleId: oneReverbModule.id, params: { amount: 40 } };
  const wetOnlyWrites = (node: FakeWorkletNode) => node.parameters.get('/oneReverb/wetOnly')!.setValueAtTime.mock.calls.map(([value]) => value);

  it('a unit built on a Moon starts wet only; moved to the World, it is sent again', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve: (id) => (id === oneReverbModule.id ? oneReverbModule : null) });
    inserts.setPlacement(place('moon'));
    await inserts.sync([reverbSlot]);
    const [node] = context.built;
    expect(wetOnlyWrites(node)).toEqual([1]);
    inserts.setPlacement(place('world'));
    expect(wetOnlyWrites(node)).toEqual([1, 0]);
    // A value written to the slot leaves the context alone.
    inserts.setParam('r', 'amount', 60);
    expect(wetOnlyWrites(node)).toEqual([1, 0]);
  });

  it('a module without context controls gets nothing extra', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve });
    inserts.setPlacement(place('moon'));
    await inserts.sync([slot('a')]);
    const writes = [...context.built[0].parameters.values()].reduce((n, p) => n + p.setValueAtTime.mock.calls.length, 0);
    expect(writes).toBe(bitcrusherModule.manifest.groups.flatMap((g) => g.params).length);
  });
});

describe('the LFO bank\'s dimensions', () => {
  const resolveFilter = ((id: string) => (id === multimodeFilterModule.id ? multimodeFilterModule : null)) as never;
  const inputWrites = (node: FakeWorkletNode) => node.parameters.get('/multimodeFilter/lfoInput')!.setValueAtTime.mock.calls.map(([value]) => value);
  const place = (dimension: string) => ({ body: 'world' as const, dimension, stage: 0, stageWidth: 1 });

  it('an LFO input of a dimension that doesn\'t exist is heard as the slot\'s place\'s, and as stored once it exists', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve: resolveFilter });
    inserts.setPlacement(place('I'));
    inserts.setLfoDimensions(1);
    await inserts.sync([{ slotId: 'm', moduleId: multimodeFilterModule.id, params: { lfoInput: '3y' } }]);
    const [node] = context.built;
    // 1cX (index 0) while the World has one dimension; 3cY (index 7) once dimension III is back.
    expect(inputWrites(node)).toEqual([0]);
    inserts.setLfoDimensions(3);
    expect(inputWrites(node)).toEqual([0, 7]);
    inserts.setParam('m', 'lfoInput', '2z');
    expect(inputWrites(node).at(-1)).toBe(5);
    inserts.setLfoDimensions(1);
    expect(inputWrites(node).at(-1)).toBe(0);
  });

  it('a slot of dimension II reads 2cX while dimension III is gone', async () => {
    const context = fakeContext();
    const inserts = createModuleInserts({ context: asContext(context), resolve: resolveFilter });
    inserts.setPlacement(place('II'));
    inserts.setLfoDimensions(2);
    await inserts.sync([{ slotId: 'm', moduleId: multimodeFilterModule.id, params: { lfoInput: '3y' } }]);
    expect(inputWrites(context.built[0])).toEqual([3]);
  });
});

