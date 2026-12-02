/**
 * The committed FAUST worklet runtime, run in Node: a fake AudioWorkletGlobalScope around the real
 * processor, rendered block by block. What the browser harness proves by ear, this proves by sample.
 *
 * Only what the runtime reads of the scope exists here — `registerProcessor`,
 * `AudioWorkletProcessor` with its port, `sampleRate` and `currentFrame` — so a runtime that starts
 * to need more fails loudly rather than rendering against a stub.
 */
import FAUST_WORKLET_RUNTIME from '../../../src/audio/modules/engines/faust/generated/_runtime.js';
import { buildFaustDataSource, decodeWasm, type FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';
import { FRONT_OPTION } from '../../../src/audio/modules/engines/faust/frontProcessor';

export const BLOCK = 128;

type Listener = (event: { data: unknown }) => void;

/** A MessagePort that delivers synchronously, so a test decides exactly when a message arrives. */
class FakePort {
  listeners: Listener[] = [];
  sent: unknown[] = [];
  addEventListener(_type: 'message', listener: Listener): void { this.listeners.push(listener); }
  removeEventListener(_type: 'message', listener: Listener): void {
    this.listeners = this.listeners.filter((l) => l !== listener);
  }
  start(): void {}
  close(): void {}
  postMessage(data: unknown): void { this.sent.push(data); }
  deliver(data: unknown): void { this.listeners.forEach((listener) => listener({ data })); }
}

interface Processor {
  port: FakePort;
  process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean;
}

export interface OfflineWorklet {
  /** Post a message to the processor, as `node.port.postMessage` would. */
  post(message: unknown): void;
  /** Render `frames` (a whole number of blocks); returns each output channel. */
  render(frames: number): Float32Array[];
  /** The frame the next block starts on. */
  readonly currentFrame: number;
  readonly sampleRate: number;
  readonly processor: Processor;
}

type ProcessorClass = new (options: unknown) => Processor;

/** Decoded audio, as faustwasm's `soundfile` loader takes it: channels and their rate. */
export interface SampleData {
  sampleRate: number;
  audioBuffer: Float32Array[];
}

export interface OfflineWorkletOptions {
  sampleRate?: number;
  /** For a DSP with `soundfile`s: decoded audio by the soundfile's url, copied in as the node is built. */
  soundfiles?: Record<string, SampleData>;
  /** More `processorOptions`, as the host passes them (a Sampler's capacity). */
  processorOptions?: Record<string, unknown>;
}

/** Load `artifact` into a fresh scope and construct its processor. */
export function createOfflineWorklet(artifact: FaustArtifact, { sampleRate = 48000, soundfiles, processorOptions }: OfflineWorkletOptions = {}): OfflineWorklet {
  const registered = new Map<string, ProcessorClass>();
  const scope = {
    sampleRate,
    currentFrame: 0,
    currentTime: 0,
    registerProcessor: (name: string, ctor: ProcessorClass) => { registered.set(name, ctor); },
    AudioWorkletProcessor: class { port = new FakePort(); },
  };

  // The runtime reads its globals from `globalThis`; lend them for the evaluation and every block.
  const lend = <T>(run: () => T): T => {
    const saved = new Map<string, PropertyDescriptor | undefined>();
    for (const key of Object.keys(scope)) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, {
        configurable: true,
        get: () => scope[key as keyof typeof scope],
      });
    }
    try {
      return run();
    } finally {
      saved.forEach((descriptor, key) => {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete (globalThis as Record<string, unknown>)[key];
      });
    }
  };

  // Synchronous on purpose: an artifact that fetches its wasm is loaded by the caller first.
  // A head played as two programs: the instrument is the processor's own, the note modules its front.
  const factoryOf = (program: FaustArtifact) => {
    if (typeof program.wasmBase64 !== 'string') throw new Error(`[offlineWorklet] ${program.dspName} carries no wasm`);
    return { module: new WebAssembly.Module(decodeWasm(program.wasmBase64)), json: JSON.stringify(program.dspMeta), poly: false };
  };
  const factory = factoryOf(artifact.chain?.instrument ?? artifact);
  const front = artifact.chain ? { [FRONT_OPTION]: factoryOf(artifact.chain.notes) } : {};
  const source = buildFaustDataSource(artifact) + FAUST_WORKLET_RUNTIME;
  lend(() => {
    // The scope's registry of names is per realm in a browser; here it lives on globalThis.
    delete (globalThis as { __faustRegisteredProcessors?: unknown }).__faustRegisteredProcessors;
    new Function(source)();
  });
  const Ctor = registered.get(artifact.processorName);
  if (!Ctor) throw new Error(`[offlineWorklet] ${artifact.dspName} did not register`);

  const processor = lend(() => new Ctor({
    processorOptions: {
      name: artifact.processorName,
      factory: { ...factory, ...(soundfiles ? { soundfiles } : {}) },
      ...front,
      sampleSize: artifact.sampleSize,
      ...processorOptions,
    },
  }));

  const { inputs: inCount, outputs: outCount } = artifact.dspMeta;
  return {
    post: (message) => lend(() => processor.port.deliver(message)),
    render(frames) {
      if (frames % BLOCK !== 0) throw new Error('[offlineWorklet] render whole blocks');
      const out = Array.from({ length: outCount }, () => new Float32Array(frames));
      for (let at = 0; at < frames; at += BLOCK) {
        const input = Array.from({ length: inCount }, () => new Float32Array(BLOCK));
        const output = Array.from({ length: outCount }, () => new Float32Array(BLOCK));
        lend(() => processor.process([input], [output], {}));
        output.forEach((channel, c) => out[c].set(channel, at));
        scope.currentFrame += BLOCK;
        scope.currentTime = scope.currentFrame / sampleRate;
      }
      return out;
    },
    get currentFrame() { return scope.currentFrame; },
    sampleRate,
    processor,
  };
}

/** The index of the first sample whose magnitude exceeds `floor`, or -1. */
export function firstSound(channel: Float32Array, floor = 0): number {
  for (let i = 0; i < channel.length; i += 1) if (Math.abs(channel[i]) > floor) return i;
  return -1;
}
