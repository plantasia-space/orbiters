/**
 * The musical-time anchor layer inside the worklet: wraps the Faust processor class so a DSP that
 * imports `ps_time.lib` hears the transport, and one that reads the Orbiter's LFO bank
 * (`ps_synth.lib`, `ps_lfo` controls) hears its nine definitions (a `ps-lfo` message, or
 * `processorOptions.psLfo`), written straight into the DSP before the next block.
 *
 * `scripts/faust-build.mjs` bundles it into the shared worklet runtime (through `workletLayer.ts`),
 * so every processor is registered through {@link withMusicalTime}. A DSP without `ps_time` controls gets its processor
 * back untouched and pays nothing.
 *
 * For one that has them:
 * - they are taken out of the AudioParams. The worklet is their only writer; as AudioParams the
 *   runtime would write their defaults back every block;
 * - a `ps-time` port message (or `processorOptions.psTime` at construction) is handed to the
 *   {@link MusicalTimeState};
 * - before each block renders, the anchors it asks for are queued as timed events, which the
 *   runtime applies on their exact frame (it renders up to each one first). Every anchor flips the
 *   tick, which restarts the DSP's sample count.
 */
import {
  MusicalTimeState, isLfoBankValues, isTransportMessage, PS_LFO_MESSAGE_TYPE, PS_LFO_META_KEY, PS_LFO_OPTION, PS_TIME_META_KEY,
  PS_TIME_MESSAGE_TYPE, PS_TIME_OPTION, type Anchor, type LfoBankValues,
} from './musicalTime';

const BLOCK = 128;

interface UiItem {
  address?: string;
  meta?: Array<Record<string, string>>;
  items?: UiItem[];
}

interface ParamDescriptor { name: string }

/** What the wrapper needs of the Faust processor (FaustAudioWorkletProcessor in the runtime). */
interface FaustProcessor {
  port: MessagePort;
  process(inputs: unknown, outputs: unknown, parameters: unknown): boolean;
  atTime(msg: { frame: number }, apply: () => void): void;
  setParamValue(path: string, value: number): void;
}

/** The mono DSP wrapper's internals the direct writer uses (FaustMonoWebAudioDsp in the runtime). */
interface MonoDsp {
  fDSP?: number;
  fPathTable?: Record<string, number>;
  fInstance?: { api?: { setParamValue?: (dsp: number | undefined, index: number, value: number) => void } };
}

type FaustProcessorClass = (new (options: { processorOptions?: Record<string, unknown> }) => FaustProcessor)
  & { parameterDescriptors: ParamDescriptor[] };

/** A DSP's controls tagged `key`, by role: every address, one per slot. */
function taggedControls(ui: readonly UiItem[] | undefined, key: string): Map<string, string[]> {
  const roles = new Map<string, string[]>();
  const walk = (items: readonly UiItem[]): void => items.forEach((item) => {
    if (item.items) walk(item.items);
    if (!item.address) return;
    const role = item.meta?.find((entry) => key in entry)?.[key];
    if (!role) return;
    roles.set(role, [...(roles.get(role) ?? []), item.address]);
  });
  walk(ui ?? []);
  return roles;
}

/** The `ps_time` controls of a DSP, by role (`tick`, `whole`, …): every address, one per slot. */
export const psTimeControls = (ui: readonly UiItem[] | undefined): Map<string, string[]> => taggedControls(ui, PS_TIME_META_KEY);

/** The LFO bank's controls of a DSP (`ps_synth.lib`), by role (`'4.hz'`): every address, one per slot. */
export const psLfoControls = (ui: readonly UiItem[] | undefined): Map<string, string[]> => taggedControls(ui, PS_LFO_META_KEY);

/** The worklet globals the layer reads, current at each call. */
interface WorkletScope { currentFrame: number; sampleRate: number }

/**
 * One control's writer straight into the DSP's memory (a head played as two programs, `frontProcessor.ts`,
 * has it in one of them), or null before the DSP exists. `setParamValue` would also post an `in-param`
 * message to the main thread for every write.
 */
export function dspWriter(processor: unknown, path: string): ((value: number) => void) | null {
  const { fDSPCode, fFront } = processor as { fDSPCode?: MonoDsp; fFront?: MonoDsp };
  const dsp = [fDSPCode, fFront].find((candidate) => Number.isInteger(candidate?.fPathTable?.[path]));
  const set = dsp?.fInstance?.api?.setParamValue;
  if (!dsp || typeof set !== 'function') return null;
  const index = dsp.fPathTable![path];
  return (value) => set.call(dsp.fInstance!.api, dsp.fDSP, index, value);
}

export function withMusicalTime<P extends FaustProcessorClass>(
  Processor: P,
  dspMeta: { ui?: UiItem[] },
  scope: WorkletScope = globalThis as unknown as WorkletScope,
): P {
  const controls = psTimeControls(dspMeta?.ui);
  const lfoControls = psLfoControls(dspMeta?.ui);
  if (controls.size === 0 && lfoControls.size === 0) return Processor;
  const tagged = new Set([...controls.values(), ...lfoControls.values()].flat());
  const at = (role: string): readonly string[] => controls.get(role) ?? [];

  // The base class is only known at runtime, so the subclass is written against the interface.
  const Base = Processor as unknown as new (options: { processorOptions?: Record<string, unknown> }) => FaustProcessor;
  class MusicalTimeProcessor extends Base {
    static get parameterDescriptors(): ParamDescriptor[] {
      return Processor.parameterDescriptors.filter((descriptor) => !tagged.has(descriptor.name));
    }

    private readonly time = new MusicalTimeState();

    private tick = 0;

    /** The LFO bank's definitions not yet written: written before the next block. */
    private lfoBank: LfoBankValues | null = null;

    constructor(options: { processorOptions?: Record<string, unknown> }) {
      super(options);
      const initial = options?.processorOptions?.[PS_TIME_OPTION];
      if (isTransportMessage(initial)) this.time.receive(initial);
      const bank = options?.processorOptions?.[PS_LFO_OPTION];
      if (lfoControls.size && isLfoBankValues(bank)) this.lfoBank = bank;
      this.port.addEventListener('message', (event: MessageEvent) => {
        const data = event.data as { type?: string; message?: unknown; values?: unknown } | null;
        if (data?.type === PS_TIME_MESSAGE_TYPE && isTransportMessage(data.message)) this.time.receive(data.message);
        else if (data?.type === PS_LFO_MESSAGE_TYPE && lfoControls.size && isLfoBankValues(data.values)) this.lfoBank = data.values;
      });
    }

    /** Writes one control. Resolved once, on the first anchor, when the DSP exists. */
    private writer: ((path: string, value: number) => void) | null = null;

    /**
     * Straight into the DSP's memory. `setParamValue` would also post an `in-param` message to the
     * main thread for every write: eleven per anchor, every block, for values nobody displays.
     */
    private resolveWriter(): (path: string, value: number) => void {
      const writers = new Map<string, (value: number) => void>();
      for (const path of tagged) {
        const write = dspWriter(this, path);
        if (!write) return (anyPath, value) => this.setParamValue(anyPath, value);
        writers.set(path, write);
      }
      return (path, value) => writers.get(path)!(value);
    }

    private write(anchor: Anchor): void {
      this.writer ??= this.resolveWriter();
      this.tick = 1 - this.tick;
      const values: Array<[string, number]> = [
        ['whole', anchor.whole], ['frac', anchor.frac], ['rate', anchor.rate], ['running', anchor.running],
        ['epoch', anchor.epoch], ['barN', anchor.barN], ['barD', anchor.barD], ['tick', this.tick],
        ['secW', anchor.secWhole], ['secF', anchor.secFrac], ['shared', anchor.shared],
      ];
      for (const [role, value] of values) for (const path of at(role)) this.writer(path, value);
    }

    process(inputs: unknown, outputs: unknown, parameters: unknown): boolean {
      if (this.lfoBank) {
        // On this block's first frame, as an anchor lands: the runtime applies it once the DSP exists.
        const bank = this.lfoBank;
        this.lfoBank = null;
        this.atTime({ frame: scope.currentFrame }, () => {
          this.writer ??= this.resolveWriter();
          for (const [role, value] of Object.entries(bank)) for (const path of lfoControls.get(role) ?? []) this.writer(path, value);
        });
      }
      if (this.time.started) {
        for (const anchor of this.time.block(scope.currentFrame, BLOCK, scope.sampleRate)) {
          this.atTime({ frame: anchor.frame }, () => this.write(anchor));
        }
      }
      return super.process(inputs, outputs, parameters);
    }
  }
  return MusicalTimeProcessor as unknown as P;
}
