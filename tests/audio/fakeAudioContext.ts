/**
 * A stand-in for the native AudioContext in tests with no Web Audio: its nodes record their outgoing
 * connections and their params' last value, so a test can assert the graph a module builds.
 */
export interface FakeParam {
  value: number;
  cancelScheduledValues(): void;
  setValueAtTime(value: number): void;
  linearRampToValueAtTime(value: number): void;
}

export interface FakeNode {
  tag: string;
  out: unknown[];
  disconnected: boolean;
  channelCount: number;
  channelCountMode: string;
  channelInterpretation: string;
  [param: string]: unknown;
  connect(target: unknown): unknown;
  disconnect(target?: unknown): void;
}

export function fakeParam(value = 1): FakeParam {
  const param: FakeParam = {
    value,
    cancelScheduledValues() {},
    setValueAtTime(v) { param.value = v; },
    linearRampToValueAtTime(v) { param.value = v; },
  };
  return param;
}

export function fakeNode(tag: string, params: Record<string, number> = {}): FakeNode {
  const node: FakeNode = {
    tag,
    out: [],
    disconnected: false,
    channelCount: 1,
    channelCountMode: 'max',
    channelInterpretation: 'speakers',
    connect(target) { node.out.push(target); return target; },
    disconnect(target) {
      if (target === undefined) { node.out = []; node.disconnected = true; } else node.out = node.out.filter((t) => t !== target);
    },
  };
  Object.entries(params).forEach(([name, value]) => { node[name] = fakeParam(value); });
  return node;
}

export function fakeAudioContext() {
  const destination = fakeNode('destination');
  return {
    state: 'suspended' as AudioContextState,
    currentTime: 0,
    sampleRate: 48000,
    destination,
    createGain: () => fakeNode('Gain', { gain: 1 }),
    createStereoPanner: () => fakeNode('StereoPanner', { pan: 0 }),
    createChannelSplitter: () => fakeNode('ChannelSplitter'),
    createDynamicsCompressor: () => fakeNode('DynamicsCompressor', { threshold: -24, ratio: 12, knee: 30, attack: 0.003, release: 0.25 }),
    createAnalyser: () => Object.assign(fakeNode('Analyser'), {
      fftSize: 2048,
      smoothingTimeConstant: 0.8,
      getFloatTimeDomainData(samples: Float32Array) { samples.fill(0); },
    }),
    resume: async () => {},
  };
}
