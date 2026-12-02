/**
 * The page's side of the Latent Generator's decoder worker (`latentDecoder.worker.ts`): one worker for
 * the page, started the first time a generator plays. It hands the worker the runtime's bytes and each
 * model's (kept on the device, so both work offline once used) and asks it for loops.
 */
import { readDownloadedFile } from '../../offline/downloadedFile';
import { modelRuntimeKey } from '../../offline/offlineKeys';
import { PLAYED_MODELS_STORE, playedModelKey } from '../../offline/orbiterReleaseFiles';
import { fetchModelFile, type ModelEntry } from './modelLibrary';
import { MODEL_RUNTIME_URL, modelRuntimeFile } from './modelRuntime';
import type { DecoderReply, DecoderRequest } from './latentDecoder.worker';

/** WebAssembly with SIMD (Safari before 16.4 has none): the runtime needs it. */
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
export const canRunModels = (): boolean => {
  try {
    return typeof WebAssembly === 'object' && WebAssembly.validate(SIMD_PROBE) && typeof Worker !== 'undefined';
  } catch {
    return false;
  }
};

let worker: Worker | null = null;
let runtime: Promise<void> | null = null;
const handed = new Map<string, Promise<void>>();
const waiting = new Map<number, (reply: DecoderReply) => void>();
let nextId = 1;

function theWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./latentDecoder.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<DecoderReply>) => {
      const done = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      done?.(event.data);
    };
    // A worker that won't load or dies: every pending decode fails, and the next one starts a new worker.
    worker.onerror = (event) => {
      event.preventDefault?.();
      lose(event.message || 'the decoder stopped');
    };
    worker.onmessageerror = () => lose('the decoder sent what it could not read');
  }
  return worker;
}

/** The runtime's bytes: the device's copy (played before, or downloaded with a collection), else the build's file. */
async function runtimeBytes(): Promise<ArrayBuffer> {
  const store = typeof caches === 'undefined' ? null : await caches.open(PLAYED_MODELS_STORE).catch(() => null);
  const key = playedModelKey(`runtime-${modelRuntimeFile()}`);
  const hit = (store ? await store.match(key) : undefined) ?? await readDownloadedFile(modelRuntimeKey(modelRuntimeFile()));
  if (hit) return hit.arrayBuffer();
  const response = await fetch(MODEL_RUNTIME_URL);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  const bytes = await response.arrayBuffer();
  if (store) void store.put(key, new Response(bytes.slice(0), { headers: { 'Content-Type': 'application/wasm' } })).catch(() => {});
  return bytes;
}

function lose(reason: string) {
  worker?.terminate();
  worker = null;
  runtime = null;
  handed.clear();
  const pending = [...waiting.values()];
  waiting.clear();
  pending.forEach((done) => done({ type: 'failed', id: -1, reason }));
}

function send(request: DecoderRequest, transfer: Transferable[] = []) {
  theWorker().postMessage(request, transfer);
}

/** The runtime and a model in the worker. Rejects when either can't be had (no connection the first time). */
export function prepareModel(entry: ModelEntry): Promise<void> {
  if (!runtime) {
    runtime = runtimeBytes().then((wasm) => send({ type: 'runtime', wasm }, [wasm]));
    runtime.catch(() => { runtime = null; });
  }
  const hash = entry.file.hash;
  let pending = handed.get(hash);
  if (!pending) {
    pending = runtime.then(() => fetchModelFile(hash)).then((bytes) => send({ type: 'model', hash, bytes }, [bytes]));
    handed.set(hash, pending);
    pending.catch(() => handed.delete(hash));
  }
  return pending;
}

type Ask<R> = R extends { type: 'decode' } ? Omit<R, 'type' | 'id'> : never;
export type DecodeAsk = Ask<DecoderRequest>;
export type Decoded = Exclude<DecoderReply, { type: 'failed' }>;

/** A loop at a position: resolves with the worker's reply, rejects with its reason. */
export function decodeLoop(ask: DecodeAsk): Promise<Decoded> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, (reply) => (reply.type === 'failed' ? reject(new Error(reply.reason)) : resolve(reply)));
    send({ type: 'decode', id, ...ask });
  });
}
