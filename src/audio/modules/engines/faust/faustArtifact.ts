/**
 * The one shape both compile paths produce, and the only shape the host
 * consumes.
 *
 * FAUST offers two ways to reach a running instance (its docs call them static
 * and dynamic), and Orbiters needs both — but not where the names suggest:
 *
 * * **Edit runtime → static.** It chains *catalogue* modules, every one of them
 *   known at build time. `scripts/faust-build.mjs` compiles them and commits the
 *   result, so the app never loads a compiler to edit.
 * * **Play runtime → compiled per voice.** It composes *the user's* rack into one
 *   program with `component()`. Nobody knows that rack until the author builds
 *   it, so it cannot be precompiled — `faustCompiler.ts` compiles it on save.
 *
 * The mode that sounds like it needs a compiler does not; the "optimized" one
 * does. But a compiled voice is a pure function of the stored rack description,
 * so it is compiled once and cached: authors compile, **listeners and rooms only
 * ever fetch a finished artifact**, which is FAUST's light static case on the
 * path almost every session takes.
 *
 * Hence this file. Three producers, one consumer, one shape:
 *
 * | Producer | Feeds | Compiler |
 * | -- | -- | -- |
 * | `scripts/faust-build.mjs`, per module | edit runtime | build time |
 * | `scripts/faust-build.mjs`, composed presets | play runtime | build time |
 * | `faustCompiler.ts`, from a rack description | play runtime, then cached | on save |
 *
 * `faustHost.ts` cannot tell them apart, which is the point: where an artifact
 * came from is a decision that can change without touching the runtime.
 */

import { collectParamAddresses, type FaustDspMeta, type FaustUiItem } from 'entangled-worlds-orbiters-shared/faust';
import { FRONT_META } from './frontProcessor';

export type { FaustDspMeta, FaustUiItem };
export { collectParamAddresses };

export interface FaustArtifact {
  /** Faust's sha key; the `registerProcessor` name. */
  processorName: string;
  /** Human-readable name, for errors and diagnostics. */
  dspName: string;
  /** Faust's metadata: the UI tree, inputs, outputs. */
  dspMeta: FaustDspMeta;
  /** Fully-qualified control addresses, in Faust's order. */
  paramAddresses: string[];
  /**
   * The processor name its compiled DSP is cached under, when that is another artifact's: the same
   * program registered again with other AudioParams (`withFixedControls`), so the wasm isn't compiled twice.
   */
  wasmOf?: string;
  /** The compiled DSP, when the artifact carries it (a browser compile, a test). */
  wasmBase64?: string;
  /**
   * The compiled DSP, fetched on first use: a catalog module's artifact carries only its metadata,
   * so the wasm of a module no rack runs is never downloaded.
   */
  loadWasm?: () => Promise<string>;
  /** 4 for a single-precision build, 8 for -double. */
  sampleSize: 2 | 4 | 8;
  /**
   * A head played as two programs in one processor (`chainArtifacts`): its note modules, then its
   * instrument. The artifact's own metadata is then the two read as one, and it carries no wasm.
   */
  chain?: { notes: FaustArtifact; instrument: FaustArtifact };
}

const REQUIRED = ['processorName', 'dspName', 'dspMeta', 'sampleSize'] as const;

/**
 * Reject a malformed artifact where it is cheap to diagnose. A bad artifact
 * otherwise surfaces as `registerProcessor` failing, or as Chrome's
 * "invoking user-supplied constructor failed" — neither of which names the
 * field that was wrong.
 */
export function assertFaustArtifact<T extends FaustArtifact>(artifact: T): T {
  for (const key of REQUIRED) {
    if (artifact?.[key] === undefined || artifact[key] === null) {
      throw new Error(`[faustArtifact] missing "${key}" (${artifact?.dspName ?? 'unnamed'})`);
    }
  }
  if (artifact.chain) {
    assertFaustArtifact(artifact.chain.notes);
    assertFaustArtifact(artifact.chain.instrument);
  } else if (typeof artifact.wasmBase64 !== 'string' && typeof artifact.loadWasm !== 'function') {
    throw new Error(`[faustArtifact] missing "wasmBase64" or "loadWasm" (${artifact.dspName})`);
  }
  const { inputs, outputs } = artifact.dspMeta;
  if (!Number.isFinite(inputs) || !Number.isFinite(outputs)) {
    throw new Error(`[faustArtifact] ${artifact.dspName}: dspMeta has no inputs/outputs`);
  }
  return artifact;
}

/**
 * A head's two programs as one artifact: the note modules (their outputs are the lanes) and the
 * instrument (its inputs are those lanes), played one after the other in one processor
 * (`frontProcessor.ts`).
 *
 * To everything outside the processor it is one program: no inputs, the instrument's outputs, every
 * control of both. Both declare the same name, so their controls sit under one root, at the
 * addresses the same chain has composed as a single program.
 */
export function chainArtifacts(notes: FaustArtifact, instrument: FaustArtifact): FaustArtifact {
  assertFaustArtifact(notes);
  assertFaustArtifact(instrument);
  if (notes.dspMeta.inputs !== 0 || notes.dspMeta.outputs !== instrument.dspMeta.inputs) {
    throw new Error(`[faustArtifact] ${notes.dspName}: ${notes.dspMeta.outputs} lanes signals out, the instrument takes ${instrument.dspMeta.inputs}`);
  }
  if (notes.sampleSize !== instrument.sampleSize) throw new Error(`[faustArtifact] ${notes.dspName}: the two programs differ in sample size`);
  const [front, back] = [notes.dspMeta.ui, instrument.dspMeta.ui];
  // One root group each, the same one: its items in signal order.
  const oneRoot = front.length === 1 && back.length === 1 && front[0].label === back[0].label && front[0].items && back[0].items;
  const ui = oneRoot ? [{ ...back[0], items: [...front[0].items!, ...back[0].items!] }] : [...front, ...back];
  const dspMeta: FaustDspMeta = { ...instrument.dspMeta, inputs: 0, ui, [FRONT_META]: true };
  return assertFaustArtifact({
    processorName: `${notes.processorName}_${instrument.processorName}`,
    dspName: instrument.dspName,
    dspMeta,
    paramAddresses: collectParamAddresses(ui),
    sampleSize: instrument.sampleSize,
    chain: { notes, instrument },
  });
}

/** The artifact's compiled DSP: carried, or fetched once. */
export async function artifactWasm(artifact: FaustArtifact): Promise<string> {
  if (typeof artifact.wasmBase64 === 'string') return artifact.wasmBase64;
  if (typeof artifact.loadWasm === 'function') return artifact.loadWasm();
  throw new Error(`[faustArtifact] ${artifact.dspName} has no compiled DSP`);
}

/**
 * The `faustData` header the generated worklet runtime reads.
 *
 * Derived, never stored: the build step used to capture this string from
 * @grame/faustwasm, but a voice compiled in the browser has no such capture to
 * copy. Deriving it means one code path produces it for both, so a build-time
 * artifact and a browser-compiled one cannot drift.
 *
 * The exact text matches what @grame/faustwasm emits (FaustDspGenerator.ts:387).
 * `tests/audio/modules/engines/faust/faustHost.test.ts` pins it against the committed build output.
 */
export function buildFaustDataSource(artifact: FaustArtifact): string {
  const faustData = {
    processorName: artifact.processorName,
    dspName: artifact.dspName,
    dspMeta: artifact.dspMeta,
    poly: false,
  };
  return '\n// DSP name and JSON string for DSP are generated\n'
    + `const faustData = ${JSON.stringify(faustData)};`;
}

export function decodeWasm(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
