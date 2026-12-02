/**
 * Samples on the audio thread: our layer inside the Faust worklet runtime for a DSP that reads its
 * data through a `soundfile`: the Sampler's instrument, the Wavetable Synth's tables. Each reader has
 * its url in a small registry (`SOUNDFILES`): what its message carries besides the parts. Faust's runtime would load a soundfile's audio while
 * it builds the node; we load it ourselves, after, so an instrument changes under the same node.
 *
 * - **Capacity first.** The main thread knows the instrument's size from its library's manifest and
 *   passes it in `processorOptions` (`psSamples`); the layer grows the DSP's memory once, here, in
 *   the constructor. A later instrument that doesn't fit gets a new node: nothing grows from a
 *   message, and wasm memory never shrinks.
 * - **Silence first.** Faust's empty soundfile is never cleared (it reads stale memory); the layer
 *   points the DSP at its own silent soundfile before the first block, and the node plays silence
 *   until an instrument arrives.
 * - **An atomic swap.** A new instrument fades the output out (≈ 5 ms), points the DSP at the
 *   silence, copies the samples and tables into the region a slice a block (so no block does all the
 *   work), points the DSP at it, clears every voice (the DSP's `instanceClear`: a voice reading across
 *   the swap would jump to the new sample at the same frame), and says `ready` on the port.
 * - **Validated before memory is touched:** float32, the zone count, each zone's length, the total.
 *
 * Mono processors only (every notes head is one); the layer refuses anything else. A DSP with no
 * soundfile gets its processor back untouched.
 *
 * Depends on faustwasm's internals (`fDSPCode`, its `fSoundfiles[].index`, `fFirstCall`, the float32
 * Soundfile struct), pinned with the package and held by tests.
 */

export const SAMPLES_OPTION = 'psSamples';
export const SAMPLES_MESSAGE_TYPE = 'ps-samples';
export const SAMPLES_READY_TYPE = 'ps-samples-ready';

/** The Sampler's soundfile: `soundfile("instrument[url:{'ps.sampler'}]", 1)`. */
export const SAMPLES_URL = 'ps.sampler';
/** The Wavetable Synth's: `soundfile("wavetables[url:{'ps.wavetable'}]", 1)`, one table a part. */
export const WAVETABLES_URL = 'ps.wavetable';

/** Faust's soundfile: at most this many parts and channels. */
export const MAX_PARTS = 256;
const MAX_CHANNELS = 64;
/** The part that holds the tables; zones are parts 0 … TABLE_PART − 1. */
export const TABLE_PART = 255;
/** The tables' layout in their part (sampler.dsp): the zone sets by key · 128 + vel, then roots, then gains. */
export const ROOTS_AT = 128 * 128;
export const GAINS_AT = ROOTS_AT + MAX_PARTS;
export const TABLE_CELLS = GAINS_AT + MAX_PARTS;
/** A zone is at most this long, in seconds. */
export const MAX_ZONE_SECONDS = 20;

/**
 * The soundfiles the layer loads, by url: how many table cells a message carries (in part 255; 0 =
 * none, every part is the reader's) and the longest part, in frames at the context's rate. One
 * soundfile a node: a head reads one of them.
 */
export interface SoundfileKind { tableCells: number; maxPart: (sampleRate: number) => number }
export const SOUNDFILES: Readonly<Record<string, SoundfileKind>> = Object.freeze({
  [SAMPLES_URL]: { tableCells: TABLE_CELLS, maxPart: (rate: number) => MAX_ZONE_SECONDS * rate },
  // A table is a fixed count of cells, whatever the rate.
  [WAVETABLES_URL]: { tableCells: 0, maxPart: () => 1 << 20 },
});
/** The registered url a soundfile's own url names, or null. */
export const soundfileKind = (url: string): string | null => Object.keys(SOUNDFILES).find((known) => url.includes(known)) ?? null;

/** The struct's header: four pointers, then the channel pointers and three tables of one int a part. */
const STRUCT_BYTES = 16 + MAX_CHANNELS * 4 + 3 * MAX_PARTS * 4;
/** Floats copied a block: ≈ 1 MB, so a swap never makes one block do it all. */
const COPY_SLICE = 1 << 18;
/** The swap's fade, in seconds. */
const FADE_SECONDS = 0.005;

/** What the main thread passes at construction: how many floats of audio and tables the node holds. */
export interface SamplesOption { floats: number }

/** An instrument for the node. `audio` holds every zone, one after the other; the tables are sampler.dsp's. */
export interface SamplesMessage {
  type: typeof SAMPLES_MESSAGE_TYPE;
  /** Echoed by `ready`, so the main thread knows which instrument landed. */
  id: string;
  audio: Float32Array;
  /** Each zone's start in `audio` and its length, in frames. */
  starts: Int32Array;
  lengths: Int32Array;
  /** The zones' rate (the context's: the main thread decodes at it). */
  rate: number;
  tables: Float32Array;
}

export interface SamplesReady {
  type: typeof SAMPLES_READY_TYPE;
  id: string;
  /** Null once it plays; otherwise why it doesn't. */
  error: string | null;
}

/** The floats a node needs for `zoneFrames` frames of parts in all: the parts, a silent cell and the url's tables. */
export const samplesFloats = (zoneFrames: number, url: string = SAMPLES_URL) => zoneFrames + 1 + SOUNDFILES[url].tableCells;

/** Why a message can't be an instrument for a node holding `capacity` floats, or null. */
export function samplesProblem(message: SamplesMessage, capacity: number, sampleRate: number, url: string = SAMPLES_URL): string | null {
  const { audio, starts, lengths, tables, rate } = message;
  const kind = SOUNDFILES[url];
  const parts = kind.tableCells ? TABLE_PART : MAX_PARTS;
  if (!(audio instanceof Float32Array) || !(tables instanceof Float32Array)) return 'samples are not float32';
  if (!(starts instanceof Int32Array) || !(lengths instanceof Int32Array) || starts.length !== lengths.length) return 'zone offsets are missing';
  if (starts.length > parts) return `more than ${parts} zones`;
  if (!(rate > 0) || !Number.isFinite(rate)) return 'no sample rate';
  if (tables.length !== kind.tableCells) return 'tables of the wrong size';
  for (let z = 0; z < starts.length; z += 1) {
    if (lengths[z] < 1 || lengths[z] > kind.maxPart(Math.max(rate, sampleRate))) return `zone ${z} is too long`;
    if (starts[z] < 0 || starts[z] + lengths[z] > audio.length) return `zone ${z} is out of the audio`;
  }
  if (samplesFloats(audio.length, url) > capacity) return 'larger than the node holds';
  return null;
}

/** The registered soundfile this DSP reads (its url), or null. */
export function soundfileOf(ui: UiItem[] | null | undefined): string | null {
  const walk = (items: UiItem[]): string | null => {
    for (const item of items) {
      const found = item.items ? walk(item.items) : item.type === 'soundfile' ? soundfileKind(String(item.url ?? '')) : null;
      if (found) return found;
    }
    return null;
  };
  return walk(ui ?? []);
}

/** Does this DSP read the Sampler's soundfile? */
export const readsSamples = (ui: UiItem[] | null | undefined) => soundfileOf(ui) === SAMPLES_URL;

interface UiItem { type?: string; url?: string; items?: UiItem[] }

interface SoundfileItem { url: string; index: number }
interface MonoDsp {
  fInstance: { memory: WebAssembly.Memory };
  fDSP: number;
  fSoundfiles?: SoundfileItem[];
  fFirstCall: boolean;
  instanceClear?(): void;
}

interface FaustProcessor {
  port: MessagePort;
  process(inputs: unknown, outputs: Float32Array[][], parameters: unknown): boolean;
  fDSPCode?: MonoDsp;
}
type FaustProcessorClass = (new (...args: never[]) => unknown) & { parameterDescriptors: unknown[] };

interface WorkletScope { sampleRate: number }

/** A soundfile struct in wasm memory: where it starts, and its tables' addresses. */
interface Struct { ptr: number; lengths: number; rates: number; offsets: number; audio: number }

export function withSamples<P extends FaustProcessorClass>(
  Processor: P,
  dspMeta: { ui?: UiItem[] },
  scope: WorkletScope = globalThis as unknown as WorkletScope,
): P {
  const found = soundfileOf(dspMeta?.ui);
  if (!found) return Processor;
  const url: string = found;
  const kind = SOUNDFILES[url];
  const Base = Processor as unknown as new (options: unknown) => FaustProcessor;

  class SamplesProcessor extends Base {
    /** The silence and the instrument's region, or null when the node was built without a capacity. */
    silence: Struct | null = null;
    region: Struct | null = null;
    capacity = 0;
    /** The soundfile pointer's address in the DSP's memory. */
    pointer = -1;

    /** A swap under way: its message, its phase, how far its copy got. */
    pending: SamplesMessage | null = null;
    phase: 'idle' | 'fading' | 'copying' = 'idle';
    copied = 0;
    gain = 1;

    constructor(options: unknown) {
      super(options);
      const floats = Number(((options as { processorOptions?: Record<string, unknown> } | null)?.processorOptions?.[SAMPLES_OPTION] as SamplesOption | undefined)?.floats);
      const dsp = this.fDSPCode;
      const item = dsp?.fSoundfiles?.find((s) => s.url.includes(url));
      if (!dsp || !item) throw new Error('[samples] a soundfile DSP needs a mono Faust processor');
      this.pointer = dsp.fDSP + item.index;
      // The silence: every part one silent frame. Then the region, sized once.
      const capacity = Number.isFinite(floats) && floats > 0 ? Math.ceil(floats) : 0;
      const bytes = STRUCT_BYTES + 4 + (capacity ? STRUCT_BYTES + capacity * 4 : 0);
      const memory = dsp.fInstance.memory;
      const base = memory.buffer.byteLength;
      memory.grow(Math.ceil(bytes / 65536));
      this.silence = this.struct(base);
      this.layout(this.silence, new Int32Array(MAX_PARTS), new Int32Array(MAX_PARTS).fill(1), scope.sampleRate);
      new Float32Array(memory.buffer, this.silence.audio, 1)[0] = 0;
      if (capacity) {
        this.region = this.struct(base + STRUCT_BYTES + 4);
        this.capacity = capacity;
      }
      this.point(this.silence);

      this.port.addEventListener('message', (event: MessageEvent) => {
        const message = event.data as SamplesMessage | null;
        if (message?.type !== SAMPLES_MESSAGE_TYPE) return;
        const problem = this.region ? samplesProblem(message, this.capacity, scope.sampleRate, url) : 'the node holds no instrument';
        if (problem) {
          this.port.postMessage({ type: SAMPLES_READY_TYPE, id: message.id, error: problem } satisfies SamplesReady);
          return;
        }
        // A newer instrument replaces one still on its way; that one is told so (its waiter ends).
        if (this.pending) this.port.postMessage({ type: SAMPLES_READY_TYPE, id: this.pending.id, error: 'overtaken by a newer instrument' } satisfies SamplesReady);
        this.pending = message;
        if (this.phase === 'copying') this.phase = 'fading';
        if (this.phase === 'idle') this.phase = 'fading';
        this.copied = 0;
      });
    }

    /** A struct at `ptr`: the header, the channel pointers, three tables of one int a part, then its audio. */
    struct(ptr: number): Struct {
      const lengths = ptr + 16 + MAX_CHANNELS * 4;
      const rates = lengths + MAX_PARTS * 4;
      const offsets = rates + MAX_PARTS * 4;
      return { ptr, lengths, rates, offsets, audio: offsets + MAX_PARTS * 4 };
    }

    /** Write a struct's header and tables: every channel reads the one mono buffer. */
    layout(struct: Struct, offsets: Int32Array, lengths: Int32Array, rate: number): void {
      const heap = new Int32Array(this.fDSPCode!.fInstance.memory.buffer);
      const buffers = struct.ptr + 16;
      heap[struct.ptr >> 2] = buffers;
      heap[(struct.ptr + 4) >> 2] = struct.lengths;
      heap[(struct.ptr + 8) >> 2] = struct.rates;
      heap[(struct.ptr + 12) >> 2] = struct.offsets;
      heap.fill(struct.audio, buffers >> 2, (buffers >> 2) + MAX_CHANNELS);
      heap.set(lengths, struct.lengths >> 2);
      heap.fill(Math.round(rate), struct.rates >> 2, (struct.rates >> 2) + MAX_PARTS);
      heap.set(offsets, struct.offsets >> 2);
    }

    point(struct: Struct): void {
      const dsp = this.fDSPCode!;
      new Int32Array(dsp.fInstance.memory.buffer)[this.pointer >> 2] = struct.ptr;
      // The grow detached faustwasm's views of the memory: it rebuilds them on its next block.
      dsp.fFirstCall = true;
    }

    /** One step of a swap, between blocks. */
    advance(): void {
      const message = this.pending!;
      const dsp = this.fDSPCode!;
      if (this.phase === 'fading') {
        if (this.gain > 0) return;
        this.point(this.silence!);
        this.phase = 'copying';
        this.copied = 0;
      }
      const region = this.region!;
      const total = message.audio.length;
      const end = Math.min(total, this.copied + COPY_SLICE);
      new Float32Array(dsp.fInstance.memory.buffer, region.audio + 4, total).set(message.audio.subarray(this.copied, end), this.copied);
      this.copied = end;
      if (end < total) return;
      // The audio is in: the tables after it (when the url has any, in part 255), then the parts. An
      // unused part reads the silent cell at the region's start.
      const tablesAt = 1 + total;
      new Float32Array(dsp.fInstance.memory.buffer, region.audio, 1)[0] = 0;
      const offsets = new Int32Array(MAX_PARTS);
      const lengths = new Int32Array(MAX_PARTS).fill(1);
      for (let z = 0; z < message.starts.length; z += 1) {
        offsets[z] = 1 + message.starts[z];
        lengths[z] = message.lengths[z];
      }
      if (kind.tableCells) {
        new Float32Array(dsp.fInstance.memory.buffer, region.audio + tablesAt * 4, kind.tableCells).set(message.tables);
        offsets[TABLE_PART] = tablesAt;
        lengths[TABLE_PART] = kind.tableCells;
      }
      this.layout(region, offsets, lengths, message.rate);
      this.point(region);
      // Every voice starts silent on the new instrument.
      dsp.instanceClear?.();
      this.pending = null;
      this.phase = 'idle';
      this.port.postMessage({ type: SAMPLES_READY_TYPE, id: message.id, error: null } satisfies SamplesReady);
    }

    /** A step of the swap that throws drops the instrument and says why, rather than stopping the node. */
    step(): void {
      try {
        this.advance();
      } catch (error) {
        const id = this.pending?.id ?? '';
        this.pending = null;
        this.phase = 'idle';
        this.point(this.silence!);
        this.port.postMessage({ type: SAMPLES_READY_TYPE, id, error: `the instrument didn't go in (${String(error)})` } satisfies SamplesReady);
      }
    }

    process(inputs: unknown, outputs: Float32Array[][], parameters: unknown): boolean {
      if (this.phase === 'copying') this.step();
      const playing = super.process(inputs, outputs, parameters);
      // The swap's fade: out while one is waiting, back in once it landed (the voices are silent then).
      const target = this.phase === 'idle' ? 1 : 0;
      if (this.gain !== target || target === 0) {
        const step = 1 / Math.max(1, FADE_SECONDS * scope.sampleRate);
        for (const channel of outputs[0] ?? []) {
          let g = this.gain;
          for (let i = 0; i < channel.length; i += 1) {
            g = target > g ? Math.min(target, g + step) : Math.max(target, g - step);
            channel[i] *= g;
          }
        }
        const frames = outputs[0]?.[0]?.length ?? 128;
        this.gain = target > this.gain ? Math.min(target, this.gain + step * frames) : Math.max(target, this.gain - step * frames);
      }
      if (this.phase === 'fading') this.step();
      return playing;
    }
  }
  return SamplesProcessor as unknown as P;
}
