import { describe, expect, it } from 'vitest';
import {
  busDimensionId,
  createMainBus,
  levelGain,
  mixerValues,
  panValue,
  parseBusDimensionId,
  MIXER_DEFAULTS,
  type BusStage,
  type MainBusContext,
} from '../../src/audio/mainBus';

/** A node of a fake graph: its gain (or 1) and where it connects. */
interface FakeNode {
  name: string;
  gain: { value: number; cancelScheduledValues(): void; setValueAtTime(): void; linearRampToValueAtTime(v: number): void };
  pan: FakeNode['gain'];
  out: Set<FakeNode>;
  connect(to: FakeNode): void;
  disconnect(to?: FakeNode): void;
}

function fakeParam(value: number) {
  const param = {
    value,
    cancelScheduledValues() {},
    setValueAtTime() {},
    linearRampToValueAtTime(v: number) { param.value = v; },
  };
  return param;
}

function fakeNode(name: string): FakeNode {
  const node: FakeNode = {
    name,
    gain: fakeParam(1),
    pan: fakeParam(0),
    out: new Set(),
    connect(to) { node.out.add(to); },
    disconnect(to) {
      if (to) node.out.delete(to);
      else node.out.clear();
    },
  };
  return node;
}

/** A suspended context: every change lands at once, no fades wait. */
function fakeContext(): MainBusContext {
  let n = 0;
  return {
    createGain: () => fakeNode(`gain${n++}`) as unknown as GainNode,
    createStereoPanner: () => fakeNode(`pan${n++}`) as unknown as StereoPannerNode,
    currentTime: 0,
    state: 'suspended',
  };
}

/** What reaches `to` from `from`: the sum over every path of the product of its gains (pan ignored). */
function transfer(from: FakeNode, to: FakeNode, seen = new Set<FakeNode>()): number {
  if (from === to) return 1;
  if (seen.has(from)) return 0;
  let total = 0;
  for (const next of from.out) total += from.gain.value * transfer(next, to, new Set([...seen, from]));
  return total;
}

/** A module chain's stage whose effect is a gain of `g`. */
function stage(name: string, g: number): BusStage & { node: FakeNode } {
  const node = fakeNode(name);
  node.gain.value = g;
  return { input: node as unknown as AudioNode, output: node as unknown as AudioNode, node };
}

const nodes = (bus: ReturnType<typeof createMainBus>) => ({
  input: bus.input as unknown as FakeNode,
  output: bus.output as unknown as FakeNode,
});

/**
 * A World dimension's send into Moon dimension `dimension` (its Channel's, in the voice),
 * here tapping the World as it reaches the bus, at `g`.
 */
function sendTo(bus: ReturnType<typeof createMainBus>, dimension: string, g = 1): FakeNode {
  const send = fakeNode(`send${dimension}`);
  send.gain.value = g;
  (bus.input as unknown as FakeNode).connect(send);
  send.connect(bus.moonInput(dimension) as unknown as FakeNode);
  return send;
}

describe('mixer math', () => {
  it('a level at the floor is off', () => {
    expect(levelGain(0)).toBe(1);
    expect(levelGain(-60)).toBe(0);
    expect(levelGain(-6)).toBeCloseTo(0.501, 3);
  });

  it('pan −50…+50 is −1…+1', () => {
    expect(panValue(-50)).toBe(-1);
    expect(panValue(25)).toBe(0.5);
    expect(panValue(200)).toBe(1);
  });

  it('sparse stored params fill from the defaults', () => {
    expect(mixerValues({ moonLevel: -12 })).toEqual({ ...MIXER_DEFAULTS, moonLevel: -12 });
    expect(mixerValues(null)).toEqual(MIXER_DEFAULTS);
    expect(mixerValues({ moonLevel: 'x' })).toEqual(MIXER_DEFAULTS);
  });
});

describe('bus dimension ids', () => {
  it('names a Moon or Star dimension and reads it back', () => {
    expect(busDimensionId('moon', 'II')).toBe('moon:II');
    expect(parseBusDimensionId('star:I')).toEqual({ body: 'star', dimension: 'I' });
    expect(parseBusDimensionId('dim-1')).toBeNull();
    expect(parseBusDimensionId('world:I')).toBeNull();
  });
});

describe('createMainBus', () => {
  it('lends one tap per body group: the World and the Moon as they enter the sum, the Star as heard', async () => {
    const bus = createMainBus(fakeContext());
    const { input } = nodes(bus);
    /** What a probe on a tap reads of the World's sound: everything up to the node, and its own gain. */
    const heard = (source: 'world' | 'moon' | 'star') => {
      const node = bus.taps[source] as unknown as FakeNode;
      return transfer(input, node) * node.gain.value;
    };
    bus.setMixer({ worldLevel: -6, moonLevel: 0 });
    await bus.setRouting('star', [['I']]);
    await bus.attach('star', 'I', stage('comp', 0.5), 1);
    // The World after its level, before the Star; the Star after its chain; no Moon, no Moon sound.
    expect(heard('world')).toBeCloseTo(levelGain(-6), 6);
    expect(heard('star')).toBeCloseTo(levelGain(-6) * 0.5, 6);
    expect(heard('moon')).toBe(0);
    // A Moon with a module, fed by a send: its group is its return, after the Moon's level.
    bus.setMoon(true);
    await bus.setRouting('moon', [['I']]);
    await bus.attach('moon', 'I', stage('verb', 0.25), 1);
    sendTo(bus, 'I');
    expect(heard('moon')).toBeCloseTo(0.25, 6);
    expect(heard('world')).toBeCloseTo(levelGain(-6), 6);
    expect(heard('star')).toBeCloseTo((levelGain(-6) + 0.25) * 0.5, 6);
    // The same nodes for the bus's life: a probe hung on one keeps reading through a rewire.
    const before = { ...bus.taps };
    await bus.setRouting('star', []);
    expect(bus.taps).toEqual(before);
  });

  it('at rest (no Moon, empty Star, default mixer) passes the World through unchanged', () => {
    const bus = createMainBus(fakeContext());
    const { input, output } = nodes(bus);
    expect(transfer(input, output)).toBe(1);
  });

  it('runs the Star chain in its stages between the mix and the output', async () => {
    const bus = createMainBus(fakeContext());
    const { input, output } = nodes(bus);
    await bus.setRouting('star', [['I']]);
    await bus.attach('star', 'I', stage('comp', 0.5), 1);
    expect(transfer(input, output)).toBe(0.5);
    // Two in parallel: each takes 1/2 at its input, the sum is the average.
    await bus.attach('star', 'II', stage('dist', 1), 1);
    await bus.setRouting('star', [['I', 'II']]);
    expect(transfer(input, output)).toBeCloseTo(0.75, 6);
    // Out of every stage: the Star is empty again, a pass-through.
    await bus.setRouting('star', []);
    expect(transfer(input, output)).toBe(1);
  });

  it('an empty Moon returns nothing; one with a module returns in parallel', async () => {
    const bus = createMainBus(fakeContext());
    const { input, output } = nodes(bus);
    bus.setMixer({ moonLevel: 0 });
    bus.setMoon(true);
    sendTo(bus, 'I');
    await bus.setRouting('moon', [['I']]);
    expect(bus.moonSounds()).toBe(false);
    expect(transfer(input, output)).toBe(1);
    await bus.attach('moon', 'I', stage('reverb', 0.5), 1);
    expect(bus.moonSounds()).toBe(true);
    expect(transfer(input, output)).toBe(1.5);
  });

  it('a send at Off stops what goes in and keeps the return, so a tail rings out; back up, it returns', async () => {
    const bus = createMainBus(fakeContext());
    const { input, output } = nodes(bus);
    bus.setMixer({ moonLevel: 0 });
    bus.setMoon(true);
    const send = sendTo(bus, 'I');
    await bus.setRouting('moon', [['I']]);
    const reverb = stage('reverb', 1);
    await bus.attach('moon', 'I', reverb, 1);
    send.gain.value = 0;
    // Nothing more reaches the Moon…
    expect(transfer(input, output)).toBe(1);
    // …but its return is still wired: what the reverb holds still reaches the output.
    expect(bus.moonSounds()).toBe(true);
    expect(transfer(reverb.node, output)).toBe(1);
    send.gain.value = 0.5;
    expect(transfer(input, output)).toBe(1.5);
  });

  it('an emptied Moon still disconnects, whatever the sends', async () => {
    const bus = createMainBus(fakeContext());
    const { output } = nodes(bus);
    bus.setMixer({ moonLevel: 0 });
    bus.setMoon(true);
    sendTo(bus, 'I', 0);
    await bus.setRouting('moon', [['I']]);
    const reverb = stage('reverb', 1);
    await bus.attach('moon', 'I', reverb, 1);
    await bus.attach('moon', 'I', null, 0);
    expect(bus.moonSounds()).toBe(false);
    expect(transfer(reverb.node, output)).toBe(0);
  });

  it('hears nothing but the sends: a new Moon with none is silent', async () => {
    const bus = createMainBus(fakeContext());
    const { input, output } = nodes(bus);
    bus.setMixer({ moonLevel: 0 });
    bus.setMoon(true);
    await bus.setRouting('moon', [['I']]);
    await bus.attach('moon', 'I', stage('reverb', 1), 1);
    expect(bus.moonSounds()).toBe(true);
    expect(transfer(input, output)).toBe(1);
  });

  it('a Moon input is heard while its dimension is on, whatever its stage, and kept across the Moon going and coming back', async () => {
    const bus = createMainBus(fakeContext());
    const { input, output } = nodes(bus);
    bus.setMixer({ moonLevel: 0 });
    bus.setMoon(true);
    const into = bus.moonInput('II');
    sendTo(bus, 'II');
    await bus.attach('moon', 'I', stage('reverb', 1), 1);
    await bus.attach('moon', 'II', stage('delay', 1), 1);
    // II after I: the send goes into II mid-chain, at its full share.
    await bus.setRouting('moon', [['I'], ['II']]);
    expect(transfer(input, output)).toBe(2);
    // Side by side: whole too (its own input; no 1/n share in the Moon, its Channels balance it).
    await bus.setRouting('moon', [['I', 'II']]);
    expect(transfer(input, output)).toBe(2);
    // II switched off: nothing it is sent reaches the Moon.
    await bus.setRouting('moon', [['I']]);
    expect(transfer(input, output)).toBe(1);
    await bus.setRouting('moon', [['I'], ['II']]);
    bus.setMoon(false);
    await Promise.resolve();
    expect(transfer(input, output)).toBe(1);
    bus.setMoon(true);
    await Promise.resolve();
    expect(bus.moonInput('II')).toBe(into);
    expect(transfer(input, output)).toBe(2);
  });

  it('a send into a later Moon dimension runs on through the stages after it', async () => {
    const bus = createMainBus(fakeContext());
    const { input, output } = nodes(bus);
    bus.setMixer({ moonLevel: 0 });
    bus.setMoon(true);
    sendTo(bus, 'II');
    await bus.attach('moon', 'I', stage('reverb', 1), 1);
    await bus.attach('moon', 'II', null, 0);
    await bus.attach('moon', 'III', stage('delay', 0.5), 1);
    await bus.setRouting('moon', [['I'], ['II'], ['III']]);
    // Into II (straight through), then III halves it: World 1 + Moon 0.5.
    expect(transfer(input, output)).toBeCloseTo(1.5, 6);
  });

  it('the World and Moon levels set the mix: each group of its body, the floor is off', async () => {
    const bus = createMainBus(fakeContext());
    const { input, output } = nodes(bus);
    bus.setMixer({ moonLevel: 0, worldLevel: -60 });
    bus.setMoon(true);
    sendTo(bus, 'I');
    await bus.setRouting('moon', [['I']]);
    await bus.attach('moon', 'I', stage('reverb', 0.25), 1);
    expect(transfer(input, output)).toBe(0.25);
    bus.setMixer({ worldLevel: 0, moonLevel: -60 });
    expect(transfer(input, output)).toBe(1);
  });

  it('a soloed Moon dimension returns directly into the Moon level', () => {
    const bus = createMainBus(fakeContext());
    const { input, output } = nodes(bus);
    bus.setMixer({ moonLevel: 0 });
    const direct = bus.moonDirect as unknown as FakeNode;
    // Nothing but the dry World until something feeds the direct way.
    expect(transfer(input, output)).toBe(1);
    sendTo(bus, 'I');
    (bus.moonInput('I') as unknown as FakeNode).connect(direct);
    expect(transfer(input, output)).toBe(2);
  });

  it('the Star\'s side-by-side dimensions still share its one input 1/n each', async () => {
    const bus = createMainBus(fakeContext());
    const { input, output } = nodes(bus);
    await bus.attach('star', 'I', null, 0);
    await bus.attach('star', 'II', null, 0);
    await bus.setRouting('star', [['I', 'II']]);
    expect(transfer(input, output)).toBeCloseTo(1, 6);
  });

  it('taking the Moon away leaves the World alone', async () => {
    const bus = createMainBus(fakeContext());
    const { input, output } = nodes(bus);
    bus.setMixer({ moonLevel: 0 });
    bus.setMoon(true);
    await bus.setRouting('moon', [['I']]);
    await bus.attach('moon', 'I', stage('reverb', 1), 1);
    bus.setMoon(false);
    await Promise.resolve();
    expect(bus.hasMoon()).toBe(false);
    expect(transfer(input, output)).toBe(1);
  });
});

describe('createMainBus while the context runs (rewires fade)', () => {
  const running = (): MainBusContext => ({ ...fakeContext(), state: 'running' });
  const settle = () => new Promise((done) => setTimeout(done, 60));

  it("a Moon rewire and a Star rewire in the same moment both land", async () => {
    const bus = createMainBus(running());
    const { input, output } = nodes(bus);
    bus.setMixer({ moonLevel: 0 });
    bus.setMoon(true);
    sendTo(bus, 'I');
    void bus.setRouting('moon', [['I']]);
    void bus.attach('moon', 'I', stage('reverb', 1), 1);
    void bus.setRouting('star', [['I']]);
    void bus.attach('star', 'I', stage('comp', 0.5), 1);
    await settle();
    expect(bus.moonSounds()).toBe(true);
    // (1 dry + 1 Moon) through a Star at 0.5, each fade back at full.
    expect(transfer(input, output)).toBeCloseTo(1, 6);
  });

  it('a Moon asked for again while it fades out stays', async () => {
    const bus = createMainBus(running());
    bus.setMixer({ moonLevel: 0 });
    bus.setMoon(true);
    void bus.setRouting('moon', [['I']]);
    void bus.attach('moon', 'I', stage('reverb', 1), 1);
    await settle();
    bus.setMoon(false);
    bus.setMoon(true);
    await settle();
    expect(bus.hasMoon()).toBe(true);
    expect(bus.moonSounds()).toBe(true);
  });

  it('a Moon taken away with its routing cleared in the same moment is gone', async () => {
    const bus = createMainBus(running());
    const { input, output } = nodes(bus);
    bus.setMixer({ moonLevel: 0 });
    bus.setMoon(true);
    void bus.setRouting('moon', [['I']]);
    void bus.attach('moon', 'I', stage('reverb', 1), 1);
    await settle();
    // As the voice hands a rack without a Moon: the Moon, then its (empty) routing.
    bus.setMoon(false);
    void bus.setRouting('moon', []);
    await settle();
    expect(bus.hasMoon()).toBe(false);
    expect(bus.moonSounds()).toBe(false);
    expect(transfer(input, output)).toBe(1);
    // And it can come back.
    bus.setMoon(true);
    await settle();
    expect(bus.hasMoon()).toBe(true);
  });

  it('a Moon chain that lands before its Moon is there when the Moon comes', async () => {
    const bus = createMainBus(running());
    const { input, output } = nodes(bus);
    bus.setMixer({ moonLevel: 0 });
    void bus.setRouting('moon', [['I']]);
    void bus.attach('moon', 'I', stage('reverb', 1), 1);
    sendTo(bus, 'I');
    bus.setMoon(true);
    await settle();
    expect(bus.moonSounds()).toBe(true);
    expect(transfer(input, output)).toBe(2);
  });
});
