/**
 * A compiled DSP made smaller, computing exactly what it did: Binaryen tidying the locals of the
 * wasm FAUST emits.
 *
 * FAUST's wasm keeps a local for every value and never reuses one, and it emits a whole program,
 * every note voice, as one `compute` function. Safari never optimises a wasm function over 100 000
 * bytes: a program past that line stays on its baseline tier for good, three to five times the cost.
 * The same program comes out of here 25 … 30 % smaller (the Wavetable Synth at 8 voices: 102 → 74 kB),
 * bit for bit the same output.
 *
 * Only the passes that tidy locals. Binaryen's general optimisation (`-O1`, `-O2`) is no smaller and
 * made the optimised code slower in V8: the effects by 25 … 95 %, the instruments by up to 14 %
 * (Node, CPU time, the two alternated in one process). These four measured the same speed as the
 * untouched program.
 *
 * Build time only (`scripts/faust-build.mjs`, the bench with `--shrink`, the tests that compare a
 * fresh compile with a committed artifact): Binaryen is never shipped to a browser.
 */
import binaryen from 'binaryen';
import { shrinkVersion, shrinkWasm as shrink } from 'entangled-worlds-orbiters-shared/faust';

/** The step itself is shared with the release step, which shrinks an Orbiter's programs the same way. */
export const shrinkWasm = (wasm: Uint8Array): Uint8Array => shrink(binaryen, wasm);

/** What this step is, for the stamp of a program it shrank: another Binaryen or other passes is another program. */
export const SHRINK_VERSION = shrinkVersion(132);

export { largestFunction } from 'entangled-worlds-orbiters-shared/faust';
