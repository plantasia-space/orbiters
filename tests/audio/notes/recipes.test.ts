// @vitest-environment node
/**
 * The recipes file: what the release step compiles an Orbiter's programs from. The Studio sends its
 * fingerprint with a release; the step fetches `faust/sources-<fingerprint>.json` from this app and
 * checks the content against the name. So the committed fingerprint, the file's name and a fresh
 * hash of what this build composes from must be one value.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readRecipes, recipesFileName, recipesFingerprint } from 'entangled-worlds-orbiters-shared/faust';
import { DSP_SOURCES, DSP_LIBRARIES, FAUSTWASM_VERSION } from '../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { SOURCES_FINGERPRINT } from '../../../src/audio/modules/engines/faust/generated/sources-fingerprint.js';
import { COMPILE_OPTIONS } from '../../../src/audio/modules/engines/faust/faustCompiler';
import { HEAD_RUNTIME_VERSION } from '../../../src/audio/modules/engines/faust/headRuntime';

const PUBLIC = 'public/faust';

describe('the recipes file', () => {
  it('is named by a hash of what this build composes from', async () => {
    // Stale after a source, a library, the compiler or the runtime version changed:
    // npm run faust:build -- --compiler-only
    expect(await recipesFingerprint({ sources: DSP_SOURCES, libraries: DSP_LIBRARIES, faust: FAUSTWASM_VERSION, options: COMPILE_OPTIONS, runtime: HEAD_RUNTIME_VERSION })).toBe(SOURCES_FINGERPRINT);
  });

  // Emitted before every dev server and build (`predev`, `prebuild`), not committed.
  it.skipIf(!existsSync(PUBLIC))('is published alone, under its name, with that content', async () => {
    const files = readdirSync(PUBLIC).filter((file: string) => file.startsWith('sources-'));
    expect(files).toEqual([recipesFileName(SOURCES_FINGERPRINT)]);
    const recipes = readRecipes(JSON.parse(readFileSync(`${PUBLIC}/${files[0]}`, 'utf8')));
    expect(recipes).not.toBeNull();
    expect(await recipesFingerprint(recipes!)).toBe(SOURCES_FINGERPRINT);
    expect(recipes!.sources).toEqual(DSP_SOURCES);
  });
});
