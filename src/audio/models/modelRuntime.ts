/**
 * The runtime that runs the generator models (onnxruntime-web's WebAssembly, one build file). Its own
 * file so what only needs its address (a collection download) doesn't pull in the decoder.
 */
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

export const MODEL_RUNTIME_URL: string = wasmUrl;
/**
 * What it is kept under on the device: the runtime's own version (package.json's, a test keeps them
 * equal), not the build's hashed file name, so a deploy that rebuilds the app keeps the stored copy.
 */
export const MODEL_RUNTIME_VERSION = '1.30.0';
export const modelRuntimeFile = (): string => `onnxruntime-web-${MODEL_RUNTIME_VERSION}.wasm`;
/** About what it weighs, for a download's size check. */
export const MODEL_RUNTIME_BYTES = 14_300_000;
