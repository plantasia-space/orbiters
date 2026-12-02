// @vitest-environment node
/**
 * The FAUST host seam.
 *
 * These cover the contracts the browser harness cannot assert cheaply: that the
 * generated build output has the shape the runtime expects, that registration
 * and construction are correctly ordered and correctly cached, and that the
 * effect wears the ordinary rack factory contract.
 *
 * The audible behaviour — signal through the worklet, automation, disposal,
 * three voices — is proved in `harnesses/faust-harness.html`, which needs a real
 * AudioWorklet and so cannot run here.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import '../../../fakeWorklet';

import GENERATED, {
  PROCESSOR_NAME, DSP_META, PARAM_ADDRESSES, WASM_BASE64, SAMPLE_SIZE,
} from '../../../../../src/audio/modules/engines/faust/generated/faustTestGain.js';
import DSP_SOURCES from '../../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import {
  assertFaustArtifact, buildFaustDataSource, collectParamAddresses,
  type FaustArtifact,
} from '../../../../../src/audio/modules/engines/faust/faustArtifact';
import {
  buildVoiceProgram, voiceCacheKey, slotGroupId, composedParamAddress,
} from 'entangled-worlds-orbiters-shared/faust';
import FAUST_WORKLET_RUNTIME from '../../../../../src/audio/modules/engines/faust/generated/_runtime.js';
import {
  registerFaustModule, registerFaustModules, createFaustNode,
  isFaustModuleRegistered, getFaustParam, disposeFaustNode, type FaustContext,
} from '../../../../../src/audio/modules/engines/faust/faustHost';

/** What the fake builds in place of an AudioWorkletNode. */
interface FakeWorkletNode {
  name: string;
  options: AudioWorkletNodeOptions;
  parameters: Map<string, { value: number; setValueAtTime: Mock }>;
  port: { postMessage: Mock; close: Mock };
  connect: Mock;
  disconnect: Mock;
}

interface FakeContext {
  added: string[];
  built: Array<{ name: string; options: AudioWorkletNodeOptions }>;
  audioWorklet: { addModule(url: string): Promise<void> };
  /** What the fake `AudioWorkletNode` constructor (fakeWorklet.ts) builds through. */
  createAudioWorkletNode(name: string, options: AudioWorkletNodeOptions): FakeWorkletNode;
}

/** A context with a worklet registry: only what the host is allowed to use. */
function createFakeContext(): FakeContext & FaustContext {
  const context: FakeContext = {
    added: [],
    built: [],
    audioWorklet: { async addModule(url) { context.added.push(url); } },
    createAudioWorkletNode(name, options) {
      context.built.push({ name, options });
      return {
        name,
        options,
        parameters: new Map(PARAM_ADDRESSES.map((a) => [a, { value: 1, setValueAtTime: vi.fn() }])),
        port: { postMessage: vi.fn(), close: vi.fn() },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
    },
  };
  // Its nodes stand in for AudioWorkletNodes: the only point where the fake meets the host's types.
  return context as unknown as FakeContext & FaustContext;
}

beforeEach(() => {
  // jsdom-free environment: the host uses these three browser globals.
  globalThis.atob = (b64: string) => Buffer.from(b64, 'base64').toString('binary');
  globalThis.Blob = class { parts: BlobPart[] | undefined; constructor(parts?: BlobPart[]) { this.parts = parts; } } as unknown as typeof Blob;
  globalThis.URL.createObjectURL = () => 'blob:faust-test';
  globalThis.URL.revokeObjectURL = () => {};
});

describe('generated build output', () => {
  it('carries everything the worklet needs, and nothing that needs a compiler', () => {
    expect(PROCESSOR_NAME).toMatch(/^[0-9a-f]{64}$/);
    expect(DSP_META.inputs).toBe(2);
    expect(DSP_META.outputs).toBe(2);
    expect(SAMPLE_SIZE).toBe(4);
    expect(WASM_BASE64.length).toBeGreaterThan(0);
    expect(GENERATED.dspName).toBe('faustTestGain');
  });

  it('compiles to real wasm', () => {
    const bytes = Buffer.from(WASM_BASE64, 'base64');
    // \0asm
    expect([...bytes.subarray(0, 4)]).toEqual([0x00, 0x61, 0x73, 0x6d]);
  });

  it('names every control by its full Faust address', () => {
    expect(PARAM_ADDRESSES).toEqual(['/faustTestGain/gain']);
  });

  it('reassembles into the worklet source Faust would have registered', () => {
    // The build splits Faust's generated source into a per-module header and a
    // shared runtime, and the host re-derives the header. If either drifts, the
    // processor code is malformed and every module fails at registerProcessor.
    // `scripts/faust-build.mjs` asserts the derived header byte-for-byte against
    // the real one at build time; this pins the join.
    const header = buildFaustDataSource(GENERATED);
    expect(header).toContain('const faustData = {');
    expect(header).toContain(PROCESSOR_NAME);
    expect(header + FAUST_WORKLET_RUNTIME).toContain('registerProcessor');
    expect(FAUST_WORKLET_RUNTIME).toContain('class');
  });

  it('keeps the shared runtime shared — it must not carry DSP-specific data', () => {
    // The one-copy scheme (81 kB once, not once per module) rests on this.
    expect(FAUST_WORKLET_RUNTIME).not.toContain('faustTestGain');
    expect(FAUST_WORKLET_RUNTIME).not.toContain(PROCESSOR_NAME);
  });

  it('smooths in the .dsp, never in the host', () => {
    // A host-side smoother is per-runtime code and would drift between the edit
    // runtime and the compiled play runtime. si.smoo is inherited by both.
    expect(DSP_SOURCES['faustTestGain.dsp']).toContain('si.smoo');
    expect(buildFaustDataSource(GENERATED)).not.toContain('setTargetAtTime');
  });

  it('ships the .dsp text, so one authored source feeds both runtimes', () => {
    // The play runtime composes these with component(). If the sources were not
    // shipped there would be a second implementation of every module.
    expect(Object.keys(DSP_SOURCES)).toContain('faustTestGain.dsp');
  });

  it('is a valid artifact', () => {
    expect(() => assertFaustArtifact(GENERATED)).not.toThrow();
    expect(collectParamAddresses(DSP_META.ui)).toEqual(PARAM_ADDRESSES);
  });

  it('rejects a malformed artifact by naming the missing field', () => {
    expect(() => assertFaustArtifact({ ...GENERATED, wasmBase64: undefined } as unknown as FaustArtifact))
      .toThrow(/wasmBase64/);
    expect(() => assertFaustArtifact({ ...GENERATED, dspMeta: {} } as unknown as FaustArtifact))
      .toThrow(/inputs\/outputs/);
  });
});

describe('registration', () => {
  it('refuses a context without AudioWorklet support', async () => {
    const offline = { sampleRate: 48000 };
    await expect(registerFaustModule(offline as unknown as FaustContext, GENERATED)).rejects.toThrow(/AudioWorklet/);
  });

  it('registers once per context, however many times it is asked', async () => {
    const context = createFakeContext();
    await registerFaustModules(context, [GENERATED, GENERATED]);
    await registerFaustModule(context, GENERATED);
    expect(context.added).toHaveLength(1);
    expect(isFaustModuleRegistered(context, GENERATED)).toBe(true);
  });

  it('registers separately per context', async () => {
    const a = createFakeContext();
    const b = createFakeContext();
    await registerFaustModule(a, GENERATED);
    expect(isFaustModuleRegistered(b, GENERATED)).toBe(false);
    await registerFaustModule(b, GENERATED);
    expect(b.added).toHaveLength(1);
  });

  it('does not cache a failure — a retry must be able to succeed', async () => {
    const context = createFakeContext();
    let attempt = 0;
    context.audioWorklet.addModule = async (url) => {
      attempt += 1;
      if (attempt === 1) throw new Error('network');
      context.added.push(String(url));
    };
    await expect(registerFaustModule(context, GENERATED)).rejects.toThrow('network');
    expect(isFaustModuleRegistered(context, GENERATED)).toBe(false);
    await registerFaustModule(context, GENERATED);
    expect(isFaustModuleRegistered(context, GENERATED)).toBe(true);
  });
});

describe('node construction', () => {
  it('fails loudly rather than returning a silent node', () => {
    const context = createFakeContext();
    expect(() => createFaustNode(context, GENERATED)).toThrow(/not registered/);
  });

  it('is synchronous once registered, so a chain can build it synchronously', async () => {
    const context = createFakeContext();
    await registerFaustModule(context, GENERATED);
    const node = createFaustNode(context, GENERATED);
    expect(node).toBeDefined();
    expect(context.built).toHaveLength(1);
  });

  it('declares the channel layout the DSP actually has', async () => {
    const context = createFakeContext();
    await registerFaustModule(context, GENERATED);
    createFaustNode(context, GENERATED);
    const { name, options } = context.built[0];
    expect(name).toBe(PROCESSOR_NAME);
    expect(options.channelCount).toBe(2);
    expect(options.outputChannelCount).toEqual([2]);
    expect(options.channelCountMode).toBe('explicit');
  });

  it('hands the worklet a compiled module, not bytes', async () => {
    // createSyncMonoDSPInstance calls `new WebAssembly.Instance(factory.module)`.
    // Passing `code` instead is the failure that reads only as
    // "invoking user-supplied constructor failed".
    const context = createFakeContext();
    await registerFaustModule(context, GENERATED);
    createFaustNode(context, GENERATED);
    const { factory } = context.built[0].options.processorOptions;
    expect(factory.module).toBeInstanceOf(WebAssembly.Module);
    expect(factory.code).toBeUndefined();
    expect(JSON.parse(factory.json).inputs).toBe(2);
  });
});

describe('disposal', () => {
  it('tells the processor to stop, not just the graph to forget it', async () => {
    const context = createFakeContext();
    await registerFaustModule(context, GENERATED);
    const node = createFaustNode(context, GENERATED);
    disposeFaustNode(node);
    expect(node.port.postMessage).toHaveBeenCalledWith({ type: 'destroy' });
    expect(node.disconnect).toHaveBeenCalled();
    // Closing our end first would swallow the destroy message.
    expect(node.port.close).not.toHaveBeenCalled();
  });

  it('is safe on a null node', () => {
    expect(() => disposeFaustNode(null)).not.toThrow();
  });
});

describe('a control\'s address', () => {
  it('resolves to a real AudioParam on the node', async () => {
    const context = createFakeContext();
    await registerFaustModule(context, GENERATED);
    const node = createFaustNode(context, GENERATED);
    expect(PARAM_ADDRESSES).toContain('/faustTestGain/gain');
    const param = getFaustParam(node, '/faustTestGain/gain');
    expect(typeof param!.setValueAtTime).toBe('function');
    expect(getFaustParam(node, '/nope')).toBeNull();
  });
});

describe('composing a voice program (the play runtime\'s source)', () => {
  const slots = [{ dspFileName: 'faustTestGain.dsp' }, { dspFileName: 'faustTestGain.dsp' }];

  it('wraps every slot in its own group', () => {
    // Without this, two instances of the same module collapse into ONE control
    // and Faust does not warn: the slots would move together. The group is also
    // the per-slot identity a single compiled program was said to lack.
    const source = buildVoiceProgram({ voiceName: 'psVoice', slots });
    expect(source).toContain('hgroup("s0", component("faustTestGain.dsp"))');
    expect(source).toContain('hgroup("s1", component("faustTestGain.dsp"))');
    expect(source).toContain('declare name "psVoice";');
  });

  it('gives each slot a distinct, index-stable address', () => {
    expect(slotGroupId(0)).toBe('s0');
    expect(composedParamAddress('psVoice', 1, 'gain')).toBe('/psVoice/s1/gain');
    expect(slotGroupId(0)).not.toBe(slotGroupId(1));
    expect(() => slotGroupId(-1)).toThrow();
  });

  it('refuses source it would have to interpolate blindly', () => {
    expect(() => buildVoiceProgram({ voiceName: 'a"; process = 0; //', slots })).toThrow(/unsafe/);
    expect(() => buildVoiceProgram({ voiceName: 'v', slots: [{ dspFileName: '../evil.dsp' }] }))
      .toThrow(/unsafe/);
    expect(() => buildVoiceProgram({ voiceName: 'v', slots: [] })).toThrow(/at least one slot/);
  });

  it('keys the cache on rack shape and order — nothing else', () => {
    const a = [{ dspFileName: 'x.dsp' }, { dspFileName: 'y.dsp' }];
    const b = [{ dspFileName: 'y.dsp' }, { dspFileName: 'x.dsp' }];
    expect(voiceCacheKey(a)).toBe(voiceCacheKey([...a]));
    expect(voiceCacheKey(a)).not.toBe(voiceCacheKey(b));
    // A knob turn writes into the running unit; it must never recompile.
    // (`reactivity: 'live'` versus `'structural'`.)
    const withValues = [{ dspFileName: 'x.dsp', value: 0.9 }, { dspFileName: 'y.dsp', value: 0.1 }];
    expect(voiceCacheKey(withValues)).toBe(voiceCacheKey(a));
  });
});
