/**
 * Safari never optimises a wasm function over 100 000 bytes: a program past that line stays on its
 * baseline tier, three to five times the cost. FAUST emits a whole program as one `compute`, so a
 * committed artifact's largest function is held under the line here, with room to spare.
 */
import { describe, expect, it } from 'vitest';
import { decodeWasm } from '../../../../../src/audio/modules/engines/faust/faustArtifact';
import { largestFunction } from '../../../../../scripts/shrinkWasm';

const generated = import.meta.glob<{ WASM_BASE64?: string }>('../../../../../src/audio/modules/engines/faust/generated/*.js');
/** Under Safari's 100 000 with a margin: a module that reaches this needs a look before it ships. */
const CEILING = 90_000;

describe('committed FAUST artifacts', () => {
  it('keep their largest function under the size Safari still optimises', async () => {
    const sizes: { file: string; bytes: number }[] = [];
    for (const [file, load] of Object.entries(generated)) {
      const { WASM_BASE64 } = await load();
      if (WASM_BASE64) sizes.push({ file, bytes: largestFunction(decodeWasm(WASM_BASE64)) });
    }
    expect(sizes.length).toBeGreaterThan(40);
    expect(sizes.filter(({ bytes }) => bytes > CEILING)).toEqual([]);
  }, 60_000);
});
