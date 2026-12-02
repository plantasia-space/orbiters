/**
 * Warm a program up before its node exists: run it here, off the audio thread, until V8 has compiled it.
 *
 * V8 compiles a wasm function only when it is first called, and optimises it later still, on a budget
 * of calls. A `WebAssembly.Module` keeps that code for every instance, in every thread it is sent to.
 * So a head whose node is built straight away pays both on the audio thread: its first block carried
 * a lazy compile of 282–486 ms, then ~6 s at 99 % until the optimised code arrived, and every Orbiter
 * on the page cut out meanwhile (measured in Chrome on an M1). Run here first, the same module reaches the
 * audio thread compiled: no lazy compile there, and no glitch (the same lab).
 *
 * The program runs on its own instance and memory, with silent inputs and default controls: only the
 * code is shared, never a value. It runs in slices with a yield between them, so the page keeps
 * answering, and one program at a time, so two heads loading together don't stack.
 *
 * Best effort: a program that can't be run here is built as before.
 */
import { powf } from './powHelper';
import { soundfileOf } from './samplesProcessor';

/** Blocks run in all: enough for V8 to optimise the compute loop (the lab's 0.6 s on the M1). */
const WARM_BLOCKS = 200;
/** Frames per block, as the worklet renders them. */
const BLOCK = 128;
/** The longest one slice runs before the page gets a turn. */
const SLICE_MS = 4;

/** Each module's warm-up, run or under way: a second head of the same program waits on the first's. */
const warmed = new WeakMap<WebAssembly.Module, Promise<void>>();
/** One program at a time: each waits for the one before. */
let queue: Promise<void> = Promise.resolve();

/** The program as the worklet's runtime takes it (`faustHost.ts`, `factoryOf`). */
export interface WarmProgram {
  module: WebAssembly.Module;
  /** Faust's metadata: `size` (the DSP's bytes), `inputs`, `outputs`. */
  dspMeta: { inputs: number; outputs: number; [field: string]: unknown };
  sampleSize: number;
}

/** What a FAUST program imports, as the worklet's runtime gives it (`createWasmImport`). */
const MATH: Record<string, (...args: number[]) => number> = {
  _abs: Math.abs, _fabs: Math.abs, _fmod: (x, y) => x % y, _remainder: (x, y) => x - Math.round(x / y) * y,
  _max_: Math.max, _min_: Math.min, _isnan: (x) => Number(Number.isNaN(x)), _isinf: (x) => Number(!Number.isFinite(x)),
  _copysign: (x, y) => (Math.sign(x) === Math.sign(y) ? x : -x), _powf: powf,
};

function importFunction(name: string): (...args: number[]) => number {
  if (MATH[name]) return MATH[name];
  // `_sinf` and `_sin`, `_max_f` and `_max_`: the float version is the double one.
  const double = name.endsWith('f') ? name.slice(0, -1) : name;
  if (MATH[double]) return MATH[double];
  const math = (Math as unknown as Record<string, unknown>)[double.slice(1)];
  return typeof math === 'function' ? (math as (...args: number[]) => number) : () => 0;
}

const pages = (bytes: number) => Math.ceil(bytes / 65536);

async function instantiate(program: WarmProgram, bytesNeeded: number): Promise<{ exports: Record<string, unknown>; memory: WebAssembly.Memory }> {
  let imported: WebAssembly.Memory | null = null;
  const env: Record<string, unknown> = { memoryBase: 0, tableBase: 0 };
  for (const { module, name, kind } of WebAssembly.Module.imports(program.module)) {
    if (module !== 'env') continue;
    if (kind === 'function') env[name] = importFunction(name);
    else if (kind === 'memory') env[name] = imported = new WebAssembly.Memory({ initial: Math.max(100, pages(bytesNeeded)) });
    else if (kind === 'table') env[name] = new WebAssembly.Table({ initial: 0, element: 'anyfunc' });
  }
  const instance = await WebAssembly.instantiate(program.module, { env } as WebAssembly.Imports);
  const memory = imported ?? (instance.exports.memory as WebAssembly.Memory);
  return { exports: instance.exports as Record<string, unknown>, memory };
}

/**
 * A turn for the page between slices. A message, not a timer: a hidden tab runs timers once a second
 * at most, and a head loading behind one would wait minutes. One channel for every turn.
 */
let turns: { post: () => void; waiting: Array<() => void> } | null = null;
const turn = () => new Promise<void>((resolve) => {
  if (!turns) {
    const { port1, port2 } = new MessageChannel();
    const waiting: Array<() => void> = [];
    port1.onmessage = () => waiting.shift()?.();
    turns = { post: () => port2.postMessage(null), waiting };
  }
  turns.waiting.push(resolve);
  turns.post();
});

async function run(program: WarmProgram, sampleRate: number): Promise<void> {
  const { inputs, outputs } = program.dspMeta;
  const size = Number(program.dspMeta.size);
  if (!Number.isInteger(size) || size < 0) throw new Error(`the program's metadata has no size`);
  const sampleSize = program.sampleSize;
  // The worklet runtime's layout (`initMemory`): the DSP at 0, then the channel pointers, then the channels.
  const $inputs = size;
  const $outputs = $inputs + inputs * 4;
  const $channels = $outputs + outputs * 4;
  const end = $channels + (inputs + outputs) * BLOCK * sampleSize;
  const { exports, memory } = await instantiate(program, end);
  if (memory.buffer.byteLength < end) memory.grow(pages(end - memory.buffer.byteLength));
  const heap = new Int32Array(memory.buffer);
  for (let channel = 0; channel < inputs + outputs; channel += 1) {
    heap[($inputs >> 2) + channel] = $channels + channel * BLOCK * sampleSize;
  }
  const init = exports.init as (dsp: number, rate: number) => void;
  const compute = exports.compute as (dsp: number, count: number, ins: number, outs: number) => void;
  init(0, sampleRate);
  let done = 0;
  while (done < WARM_BLOCKS) {
    const until = performance.now() + SLICE_MS;
    do {
      compute(0, BLOCK, $inputs, $outputs);
      done += 1;
    } while (done < WARM_BLOCKS && performance.now() < until);
    if (done < WARM_BLOCKS) await turn();
  }
}

/**
 * Warm each program once (a module already warm costs nothing). Resolves when they have run, or
 * failed to; never rejects. `wanted` is asked when a program's turn comes: a head replaced while it
 * waited (a chain edited again) isn't warmed, and the ones behind it don't wait for it.
 *
 * A program that plays a soundfile (the Sampler, the Wavetable Synth) reads it through memory only the
 * worklet's runtime sets up: it isn't run here, and warms on the audio thread as before.
 */
export function warmPrograms(programs: readonly WarmProgram[], sampleRate: number, wanted: () => boolean = () => true): Promise<void> {
  return Promise.all(programs.map((program) => {
    let warm = warmed.get(program.module);
    if (!warm) {
      if (soundfileOf(program.dspMeta.ui as Parameters<typeof soundfileOf>[0])) warm = Promise.resolve();
      else {
        warm = queue.then(() => {
          if (wanted()) return run(program, sampleRate);
          // Not run: a later head with the same program warms it.
          warmed.delete(program.module);
          return undefined;
        }).catch((error) => {
          console.warn('[headWarmup] the program could not be warmed here; its node warms it up instead', error);
        });
        queue = warm;
      }
      warmed.set(program.module, warm);
    }
    return warm;
  })).then(() => {});
}
