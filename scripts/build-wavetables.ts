/**
 * Render the Wavetable Synth's built-in tables (src/audio/wavetables/recipes.ts) to the committed
 * `wavetables.f32` and its manifest `wavetables.json`. Run after a recipe is added:
 *
 *   npx tsx scripts/build-wavetables.ts
 *
 * Never on a device: `Math.sin` is not the same across engines, and every room peer must play the
 * same floats. A test renders again and compares the bytes.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { FRAME_CELLS, MIP_AT, MIPS, STORED_FRAMES, TABLE_FLOATS, mipLength, renderAll, tableHash } from '../src/audio/wavetables/build';
import { WAVETABLES } from '../src/audio/wavetables/recipes';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/audio/wavetables');
const all = renderAll();
writeFileSync(path.join(dir, 'wavetables.f32'), new Uint8Array(all.buffer));
const manifest = {
  version: 1,
  tableFloats: TABLE_FLOATS,
  frames: STORED_FRAMES,
  frameCells: FRAME_CELLS,
  mips: Array.from({ length: MIPS }, (_, m) => ({ at: MIP_AT[m], length: mipLength(m) })),
  tables: WAVETABLES.map((recipe, i) => ({ key: recipe.key, hash: tableHash(all.subarray(i * TABLE_FLOATS, (i + 1) * TABLE_FLOATS)) })),
};
writeFileSync(path.join(dir, 'wavetables.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`${WAVETABLES.length} tables, ${(all.byteLength / 1024 / 1024).toFixed(2)} MB`);
