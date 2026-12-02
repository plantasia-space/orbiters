/**
 * The Latent Generator's decoder: onnxruntime-web in a worker, so a model never runs on the main
 * thread or the audio thread (SPEC §3.1). The page hands it the runtime's and each model's bytes (it
 * keeps them on the device); the worker runs a model at a position and turns its outputs into the loop
 * (`decode.ts`), which goes back to the page.
 *
 * One thread: models this small gain nothing from more, and threads would need cross-origin isolation.
 */
import * as ort from 'onnxruntime-web/wasm';
import {
  decodeDrums, decodeMelody, latentZ, type DrumHit, type DrumsDecoding, type MelodyDecoding, type MelodyNote,
} from '../modules/midi-effects/latentGenerator/v1/decode';
import {
  drawTokens, stepLines, stepNames, voiceSeed, type LineDecoding, type StepFunction, type VoiceDraw, type VoiceSpec,
} from '../modules/midi-effects/latentGenerator/v1/voices';

export type DecoderRequest =
  | { type: 'runtime'; wasm: ArrayBuffer }
  | { type: 'model'; hash: string; bytes: ArrayBuffer }
  | {
    type: 'decode';
    id: number;
    hash: string;
    kind: 'drums' | 'melody';
    /** The quantized axes, −128 … 128 each. */
    q: number[];
    dims: number;
    steps: number;
    /** Drums: lanes; melody: tokens. */
    width: number;
    bins?: number;
    /** Melody: [1, 0] major, [0, 1] minor. */
    mode?: [number, number];
    decoding: Record<string, unknown>;
    knobs: { temperature: number; density: number; variation: number; accent: number };
    seed: number;
  }
  | {
    type: 'decode';
    id: number;
    hash: string;
    kind: 'voices';
    q: number[];
    dims: number;
    /** The window, in 16ths. */
    steps: number;
    mode: [number, number];
    voices: VoiceSpec[];
    /** The model's inputs and their shapes (a step function's `state` among them). */
    inputs: Record<string, number[]>;
    decoding: Record<string, unknown>;
    /** Only Temperature reaches the model's draws; the other knobs apply to its reply, on the page. */
    temperature: number;
    seed: number;
  };

export type DecoderReply =
  | { type: 'decoded'; id: number; kind: 'voices'; voices: Record<string, VoiceDraw> }
  | { type: 'decoded'; id: number; kind: 'drums'; hits: DrumHit[] }
  | { type: 'decoded'; id: number; kind: 'melody'; notes: MelodyNote[] }
  | { type: 'failed'; id: number; reason: string };

let runtime: Promise<void> | null = null;
let wasmBinary: ArrayBuffer | null = null;
const sessions = new Map<string, Promise<ort.InferenceSession>>();
const models = new Map<string, ArrayBuffer>();

function ready(): Promise<void> {
  if (!runtime) {
    if (!wasmBinary) return Promise.reject(new Error('no runtime yet'));
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = wasmBinary;
    runtime = Promise.resolve();
  }
  return runtime;
}

function session(hash: string): Promise<ort.InferenceSession> {
  let pending = sessions.get(hash);
  if (!pending) {
    const bytes = models.get(hash);
    if (!bytes) return Promise.reject(new Error('model not handed over'));
    pending = ready().then(() => ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ['wasm'] }));
    sessions.set(hash, pending);
    pending.catch(() => sessions.delete(hash));
  }
  return pending;
}

type VoicesRequest = Extract<DecoderRequest, { kind: 'voices' }>;

const int64 = (values: readonly number[], dims: number[]) => new ort.Tensor('int64', BigInt64Array.from(values.map((v) => BigInt(v))), dims);

/**
 * Every voice of a voices model at one point. A step-function model runs once per 16th: each line's
 * drawn token goes back as `prev`, `state_out` as `state`; drums and chords are read from the first
 * run (they are the same at every step). Any other runs once.
 */
async function decodeVoices(request: VoicesRequest): Promise<DecoderReply> {
  const model = await session(request.hash);
  const { voices, steps, temperature } = request;
  const z = new ort.Tensor('float32', latentZ(request.q, request.dims), [1, request.dims]);
  // Only what the graph declares: a voices model without major / minor (drums alone) takes no mode.
  const modeFeed: Record<string, ort.Tensor> = model.inputNames.includes('mode') ? { mode: new ort.Tensor('float32', Float32Array.from(request.mode), [1, 2]) } : {};
  const fn = request.decoding.step_function as StepFunction | undefined;
  const names = stepNames(fn);
  const lines = voices.filter((v) => v.kind === 'line');
  const decodingOf = (voice: VoiceSpec) => (request.decoding[voice.id] ?? {}) as LineDecoding;
  let first: ort.InferenceSession.OnnxValueMapType | null = null;
  const stepped: Record<string, number[]> = {};
  if (model.inputNames.includes(names.step)) {
    // The lines in `prev`'s order: the manifest's when it names every line once, else the voices' own.
    const named = fn?.prev?.order ?? [];
    const order = named.length === lines.length && lines.every((v) => named.includes(v.id))
      ? named.map((id) => lines.find((v) => v.id === id)!) : lines;
    const shape = request.inputs[names.state] ?? [order.length, 1, 64];
    let state: ort.Tensor = new ort.Tensor('float32', new Float32Array(shape.reduce((a, b) => a * b, 1)), shape);
    const runs = Number(fn?.runs_per_window) || steps;
    const tokens = await stepLines(async (step, prev) => {
      const out = await model.run({ z, ...modeFeed, [names.step]: int64([step], [1]), [names.prev]: int64(prev, [1, prev.length]), [names.state]: state });
      if (step === 0) first = out;
      state = out[names.stateOut] as ort.Tensor;
      return order.map((v) => out[v.outputs.probs].data as Float32Array);
    }, order.map((v) => ({
      id: v.id, vocab: v.vocab?.size ?? 86, start: fn?.prev?.start_tokens?.[v.id] ?? v.vocab?.size ?? 86,
      decoding: decodingOf(v), seed: voiceSeed(request.seed, v.id),
    })), runs, temperature);
    order.forEach((v, i) => { stepped[v.id] = tokens[i]; });
  } else {
    first = await model.run({ z, ...modeFeed });
  }
  const out = first as ort.InferenceSession.OnnxValueMapType | null;
  const tensor = (voice: VoiceSpec, role: string) => out?.[voice.outputs[role]] as ort.Tensor | undefined;
  const drawn: Record<string, VoiceDraw> = {};
  for (const voice of voices) {
    const seed = voiceSeed(request.seed, voice.id);
    if (voice.kind === 'drums') {
      const onset = tensor(voice, 'onset');
      const velocity = tensor(voice, 'velocity');
      const offset = tensor(voice, 'offset');
      if (!onset || !velocity || !offset) continue;
      // [1, steps, classes] and [1, steps, classes, bins]: the tensors say their own shape.
      drawn[voice.id] = {
        kind: 'drums', onset: onset.data as Float32Array, velocity: velocity.data as Float32Array, offset: offset.data as Float32Array,
        steps: onset.dims[1], classes: onset.dims[2], bins: velocity.dims[3] ?? 8,
      };
      continue;
    }
    if (stepped[voice.id]) {
      drawn[voice.id] = { kind: 'line', tokens: stepped[voice.id] };
      continue;
    }
    // A one-shot voice: [1, steps, vocab] (chords one per beat). A step function's line missing from its
    // loop has one step's probabilities only: no loop for it.
    const probs = tensor(voice, 'probs');
    if (!probs || probs.dims.length < 3) continue;
    const [, n, vocab] = probs.dims;
    const tokens = drawTokens(probs.data as Float32Array, n, vocab, decodingOf(voice), temperature, seed);
    drawn[voice.id] = voice.kind === 'chords' ? { kind: 'chords', tokens, stepsPerBeat: Math.max(1, Math.round(steps / n)) } : { kind: 'line', tokens };
  }
  return { type: 'decoded', id: request.id, kind: 'voices', voices: drawn };
}

async function decode(request: Extract<DecoderRequest, { type: 'decode' }>): Promise<DecoderReply> {
  if (request.kind === 'voices') return decodeVoices(request);
  const run = await session(request.hash);
  const feeds: Record<string, ort.Tensor> = { z: new ort.Tensor('float32', latentZ(request.q, request.dims), [1, request.dims]) };
  if (request.kind === 'melody') feeds.mode = new ort.Tensor('float32', Float32Array.from(request.mode ?? [1, 0]), [1, 2]);
  const out = await run.run(feeds);
  if (request.kind === 'drums') {
    const bins = request.bins ?? 8;
    const hits = decodeDrums(
      { onset: out.onset.data as Float32Array, velocity: out.velocity.data as Float32Array, offset: out.offset.data as Float32Array, steps: request.steps, classes: request.width, bins },
      request.decoding as DrumsDecoding, request.knobs, request.seed,
    );
    return { type: 'decoded', id: request.id, kind: 'drums', hits };
  }
  const notes = decodeMelody(out.probs.data as Float32Array, request.steps, request.width, request.decoding as MelodyDecoding, request.knobs, request.seed);
  return { type: 'decoded', id: request.id, kind: 'melody', notes };
}

self.onmessage = (event: MessageEvent<DecoderRequest>) => {
  const request = event.data;
  if (request.type === 'runtime') wasmBinary = request.wasm;
  else if (request.type === 'model') models.set(request.hash, request.bytes);
  else {
    decode(request).then(
      (reply) => self.postMessage(reply),
      (error: unknown) => self.postMessage({ type: 'failed', id: request.id, reason: error instanceof Error ? error.message : String(error) } satisfies DecoderReply),
    );
  }
};
