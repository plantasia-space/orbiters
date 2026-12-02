/**
 * Two programs in one audio processor: a head's note modules, then its instrument.
 *
 * A released head is two compiled programs (`buildHeadPrograms`, in the shared package): the note modules,
 * whose outputs are the note lanes, and the instrument, whose inputs are those lanes. Lanes are three
 * signals a note and sixteen lanes are 48 channels, more than a Web Audio connection carries, so the
 * two can never be two nodes: they run here, one after the other, inside the instrument's processor.
 *
 * The instrument stays the processor's own DSP (the samples layer and the kit's lanes find it where
 * they always did). The note modules are a second DSP, the front. Three things join them:
 *
 * - **Rendering.** The runtime renders a block in slices, one per timed write, so a lane write lands
 *   on its own sample. Each slice renders the front, hands its lanes to the instrument, and renders
 *   the instrument: the same samples one program composed of both would compute.
 * - **Controls.** A control belongs to the program that declares it; a write or a read goes there.
 *   Both programs declare the same name, so their addresses read as one program's.
 * - **Life.** The front starts, stops, clears and ends with the instrument.
 *
 * A program with no front gets its processor back untouched.
 *
 * Runs inside the AudioWorkletGlobalScope: no imports.
 */

/** The front's compiled program, in `processorOptions`: `{ module, json }`, as the runtime's own factory. */
export const FRONT_OPTION = 'psFront';
/** Set on the metadata of a head read as one (`faustArtifact.ts`, `chainArtifacts`): it has a front. */
export const FRONT_META = 'psFront';

/** The mono DSP wrapper, as far as this layer reaches into it (FaustMonoWebAudioDsp in the runtime). */
export interface FrontDsp {
  fDSP: number;
  fAudioInputs: number;
  fAudioOutputs: number;
  fInChannels: Float32Array[];
  fOutChannels: Float32Array[];
  fPathTable: Record<string, number>;
  fOutputsItems?: string[];
  fInstance: { api: { compute(dsp: number, count: number, inputs: number, outputs: number): void; setParamValue(dsp: number, index: number, value: number): void } };
  fRenderSlice: (offset: number, count: number) => void;
  renderBlock(events: unknown, slice: (offset: number, count: number) => void): void;
  setBufferOffset(offset: number): void;
  compute(input: unknown, output: unknown, events?: unknown): boolean;
  updateOutputs(): void;
  setParamValue(path: string, value: number): void;
  getParamValue(path: string): number;
  setOutputParamHandler(handler: (path: string, value: number) => void): void;
  setInputParamHandler(handler: (path: string, value: number) => void): void;
}

/** What the runtime hands its processor factory: the classes that build a DSP from a compiled program. */
export interface FrontDependencies {
  FaustMonoWebAudioDsp: new (instance: unknown, sampleRate: number, sampleSize: number, bufferSize: number) => FrontDsp;
  FaustWasmInstantiator: { createSyncMonoDSPInstance(factory: unknown): unknown };
}

interface FrontProcessor {
  port: MessagePort;
  fDSPCode?: FrontDsp;
  /** The note modules' DSP, for the layers that reach into a DSP themselves (the taps, the transport). */
  fFront?: FrontDsp;
}
type FrontProcessorClass = new (options: { processorOptions?: Record<string, unknown> }) => FrontProcessor;

/** Frames per render quantum. */
const BLOCK = 128;
/** The calls the runtime makes on its DSP for its whole life: the front takes each one first. */
const LIFE = ['init', 'instanceInit', 'instanceClear', 'instanceConstants', 'instanceResetUserInterface', 'start', 'stop', 'destroy'] as const;
/** No input to copy in: the instrument's lanes are written by the front, slice by slice. */
const NO_INPUT = (): void => {};

/**
 * This layer reaches into the runtime's DSP wrapper: the render hook it replaces, the channel views
 * it copies between, the calls it wraps. A runtime that no longer has one of them would build a
 * processor that renders the instrument with silent lanes, or throws on its first block. So every
 * one is checked before anything is replaced, and a missing one fails by name where the head is built
 * (the head is then built the other way, as one program).
 */
function assertRuntime(dsp: FrontDsp, what: string): void {
  const fields = dsp as unknown as Record<string, unknown>;
  const calls = ['fRenderSlice', 'renderBlock', 'setBufferOffset', 'compute', 'updateOutputs', 'setParamValue', 'getParamValue', 'setOutputParamHandler', 'setInputParamHandler', ...LIFE];
  const missing = [
    ...calls.filter((name) => typeof fields[name] !== 'function'),
    ...['fInChannels', 'fOutChannels'].filter((name) => !Array.isArray(fields[name])),
    ...['fDSP', 'fAudioInputs', 'fAudioOutputs'].filter((name) => typeof fields[name] !== 'number'),
    ...(fields.fPathTable && typeof fields.fPathTable === 'object' ? [] : ['fPathTable']),
    ...(typeof dsp.fInstance?.api?.compute === 'function' ? [] : ['fInstance.api.compute']),
  ];
  if (missing.length) throw new Error(`[frontProcessor] the FAUST runtime is not the one this layer was written for: ${what} has no ${missing.join(', ')}`);
}

export function withFront<P>(
  Processor: P,
  dspMeta: { [FRONT_META]?: unknown } | null | undefined,
  dependencies: FrontDependencies | undefined,
  scope: { sampleRate: number } = globalThis as unknown as { sampleRate: number },
): P {
  if (!dspMeta?.[FRONT_META]) return Processor;
  if (!dependencies) throw new Error('[frontProcessor] the runtime gave no DSP classes: a head with a front cannot be built');
  const Base = Processor as unknown as FrontProcessorClass;

  class WithFront extends Base {
    constructor(options: { processorOptions?: Record<string, unknown> }) {
      super(options);
      const factory = options?.processorOptions?.[FRONT_OPTION];
      const dsp = this.fDSPCode;
      if (!factory || !dsp) throw new Error('[frontProcessor] a head with a front needs both of its programs');
      const sampleSize = Number(options.processorOptions?.sampleSize ?? 4);
      const front = new dependencies!.FaustMonoWebAudioDsp(
        dependencies!.FaustWasmInstantiator.createSyncMonoDSPInstance(factory), scope.sampleRate, sampleSize, BLOCK,
      );
      assertRuntime(dsp, 'the instrument');
      assertRuntime(front, 'the note modules');
      if (front.fOutChannels.length !== dsp.fInChannels.length) {
        throw new Error(`[frontProcessor] the note modules put out ${front.fOutChannels.length} signals; the instrument takes ${dsp.fInChannels.length}`);
      }
      this.fFront = front;

      dsp.fRenderSlice = (offset, count) => {
        front.setBufferOffset(offset);
        front.fInstance.api.compute(front.fDSP, count, front.fAudioInputs, front.fAudioOutputs);
        // Read afresh every slice: a grown memory (a sample loaded) rebuilds the instrument's views.
        const from = front.fOutChannels;
        const to = dsp.fInChannels;
        const end = offset + count;
        for (let channel = 0; channel < to.length; channel += 1) {
          if (count === BLOCK) to[channel].set(from[channel]);
          else for (let i = offset; i < end; i += 1) to[channel][i] = from[channel][i];
        }
        dsp.setBufferOffset(offset);
        dsp.fInstance.api.compute(dsp.fDSP, count, dsp.fAudioInputs, dsp.fAudioOutputs);
      };

      // The node has no input (the head reads as a program without one): the runtime would take the
      // instrument's missing input for "not connected yet" and render nothing.
      const compute = dsp.compute.bind(dsp);
      dsp.compute = (_input, output, events) => {
        const playing = compute(NO_INPUT, output, events);
        front.updateOutputs();
        return playing;
      };

      const table = front.fPathTable;
      const fronts = (path: string) => Object.prototype.hasOwnProperty.call(table, path);
      const set = dsp.setParamValue.bind(dsp);
      const get = dsp.getParamValue.bind(dsp);
      dsp.setParamValue = (path, value) => (fronts(path) ? front.setParamValue(path, value) : set(path, value));
      dsp.getParamValue = (path) => (fronts(path) ? front.getParamValue(path) : get(path));
      front.setOutputParamHandler((path, value) => this.port.postMessage({ path, value, type: 'out-param' }));
      front.setInputParamHandler((path, value) => this.port.postMessage({ path, value, type: 'in-param' }));

      const both = dsp as unknown as Record<string, (...args: unknown[]) => void>;
      const first = front as unknown as Record<string, (...args: unknown[]) => void>;
      for (const call of LIFE) {
        const own = both[call].bind(dsp);
        both[call] = (...args) => {
          first[call](...args);
          own(...args);
        };
      }
      // The base started the instrument before the front existed.
      first.start();
    }
  }
  return WithFront as unknown as P;
}
