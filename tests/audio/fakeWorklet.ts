/**
 * Tests run without Web Audio, so `new AudioWorkletNode(context, name, options)` has no constructor.
 * Importing this installs one that asks the (fake) context to build the node: a test's fake context
 * gives itself a `createAudioWorkletNode(name, options)` that returns its recording fake.
 */
interface WorkletBuilder {
  createAudioWorkletNode(name: string, options?: AudioWorkletNodeOptions): unknown;
}

class FakeAudioWorkletNode {
  constructor(context: WorkletBuilder, name: string, options?: AudioWorkletNodeOptions) {
    return context.createAudioWorkletNode(name, options) as FakeAudioWorkletNode;
  }
}

(globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = FakeAudioWorkletNode;
