// @vitest-environment node
/**
 * The Plantasia Space site bundles this repo's source through the `./multi` and `./modules` entry
 * points with its own bundler, which does not map `./x.js` to `x.ts` the way TypeScript, Vite,
 * Vitest and esbuild here do for a TypeScript importer. So inside what those entry points reach, a
 * `.js` import must name a JavaScript file that exists: TypeScript is imported without an extension.
 */
import { describe, it, expect } from 'vitest';
import { build } from 'esbuild';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENTRIES = ['src/multi/index.ts', 'src/modules/index.ts'];

describe('what the site bundles', () => {
  it('names every JavaScript import by the file that exists', async () => {
    const { metafile } = await build({
      entryPoints: ENTRIES.map((entry) => path.join(ROOT, entry)),
      absWorkingDir: ROOT,
      bundle: true,
      write: false,
      metafile: true,
      outdir: 'out',
      format: 'esm',
      packages: 'external',
      logLevel: 'silent',
      loader: { '.wasm': 'empty', '.glb': 'empty', '.css': 'empty', '.svg': 'empty', '.png': 'empty' },
    });
    const renamed = Object.entries(metafile.inputs).flatMap(([importer, input]) => input.imports
      .filter((entry) => entry.original && /\.jsx?(\?.*)?$/.test(entry.original) && /\.tsx?$/.test(entry.path))
      .map((entry) => `${importer} imports ${entry.original} (now ${entry.path})`));
    expect(renamed).toEqual([]);
  }, 60_000);
});
