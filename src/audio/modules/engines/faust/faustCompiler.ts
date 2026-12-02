/**
 * The dynamic compile path: a rack description to a FAUST artifact, in the
 * browser: a voice on save, and a head rack's note chain while editing
 * (`noteHead.ts`).
 *
 * ## Why this file is lazy, and stays lazy
 *
 * libfaust is **5.4 MB** (3.1 MB wasm + 2.3 MB data + glue) plus a ~101 kB
 * compiler bundle. Nothing here is imported until someone actually composes a
 * voice or a note chain, so editing effects and instruments, listening and
 * every room join stay on the static path and never fetch a byte of it. That is the whole point of the split — see
 * `faustArtifact.ts`.
 *
 * Measured: a 9-module voice compiles in **148 ms** to a **23.7 kB** artifact —
 * smaller than the 38.9 kB the same nine modules occupy as standalone units,
 * because composition shares code rather than multiplying it. 148 ms is a save,
 * not a keystroke.
 *
 * ## Where the compile runs: open, and recorded only here
 *
 * An earlier note said the browser compile was temporary: the release compile
 * would move to the backend and this path would go. The edit runtime now needs
 * it for note chains (`noteHead.ts`), and whether export, or a play runtime
 * that composes every module into one program, compiles here too is not
 * settled. Until it is:
 * - the browser compile path stays, lazy, and loads only for a note chain or a save;
 * - its assets (`public/faust/`) are gitignored and emitted before every dev server and build
 *   (`npm run faust:build -- --compiler-only`, package.json `predev` / `prebuild`), so this app's
 *   Studio and its own builds serve them. Without them a note chain never builds and the dimension
 *   keeps its last head: silent, with no error a listener sees;
 * - a host that embeds the engine (`src/multi`) serves none: how play mode gets a note chain
 *   (likely compiled ahead, with no compiler in the page) is decided with the release step.
 * `scripts/faust-build.mjs` and `.gitignore` point here; change all three together.
 *
 * ## Why the assets are fetched rather than bundled
 *
 * @grame/faustwasm imports node's `path`/`url` at top level, so it cannot be
 * bundled for a browser as published. `npm run faust:build` emits a stubbed,
 * browser-safe bundle plus libfaust's three files into `public/faust/`, and this
 * loads them by URL — the same shape as the Basis transcoder
 * (`src/multi/index.ts:27-28`) and the Signalsmith engine
 * (`stretchPlayer.ts:88-103`), both of which take a URL for the same reason: the
 * import must survive Vite here and webpack in Entangled Worlds.
 *
 * The base is configurable because a host app may not serve this app's origin.
 */

import {
  assertFaustArtifact, collectParamAddresses, type FaustArtifact, type FaustDspMeta,
} from './faustArtifact';
import { buildVoiceProgram, voiceCacheKey, type VoiceSlot } from 'entangled-worlds-orbiters-shared/faust';
import { DSP_LIBRARIES } from './generated/dsp-sources.js';

// Types only: the package itself is never bundled (see above); its browser build is fetched by URL.
type FaustWasm = typeof import('@grame/faustwasm');
export type LoadedCompiler = { libFaust: InstanceType<FaustWasm['LibFaust']>; compiler: InstanceType<FaustWasm['FaustCompiler']>; faustwasm: FaustWasm };

/** A composed voice: the artifact, plus what it was built from and how long it took. */
export type VoiceArtifact = FaustArtifact & { cacheKey: string; source: string; compileMs: number };

/** libfaust's options for a composed program; part of a kept program's stamp (`noteHead.ts`). */
export const COMPILE_OPTIONS = '-I / -ftz 2';

const DEFAULT_BASE = '/faust/';
let assetBase = DEFAULT_BASE;

/** Point the loader at wherever `public/faust/` is actually served from. */
export function setFaustCompilerBase(base?: string | null): void {
  assetBase = String(base || DEFAULT_BASE).replace(/\/?$/, '/');
}

let compilerPromise: Promise<LoadedCompiler> | null = null;

/**
 * Load libfaust. Memoised: one 5.4 MB fetch per session, however many voices
 * are compiled. A failure is not cached, so a save that failed on a flaky
 * network can be retried.
 */
export function loadFaustCompiler(): Promise<LoadedCompiler> {
  if (compilerPromise) return compilerPromise;

  compilerPromise = (async () => {
    // Absolute URLs: Vite's dev server appends `?import` to a same-origin `/…` dynamic import and then
    // refuses to serve a public/ file as a module (`@vite-ignore` doesn't stop it); a full URL it leaves alone.
    const asset = (file: string) => new URL(`${assetBase}${file}`, globalThis.location?.href).href;
    const faustwasm: FaustWasm = await import(/* @vite-ignore */ /* webpackIgnore: true */ asset('compiler.js'));
    const { instantiateFaustModuleFromFile, LibFaust, FaustCompiler } = faustwasm;
    const libFaustModule = await instantiateFaustModuleFromFile(asset('libfaust-wasm.js'));
    const libFaust = new LibFaust(libFaustModule);
    return { libFaust, compiler: new FaustCompiler(libFaust), faustwasm };
  })();

  compilerPromise.catch(() => { compilerPromise = null; });
  return compilerPromise;
}

/**
 * Put the per-module `.dsp` sources on libfaust's virtual filesystem so
 * `component("x.dsp")` can resolve them. They are small and already shipped for
 * the edit runtime, so this costs nothing beyond a few string writes.
 */
function mountSources(libFaust: LoadedCompiler['libFaust'], sources: Record<string, string>): void {
  Object.entries(sources).forEach(([fileName, source]) => {
    libFaust.fs().writeFile(`/${fileName}`, source);
  });
  // Our own libraries (`ps_time.lib`) sit beside the standard ones, where `scripts/faust-build.mjs`
  // puts them too: a module imports them the same way in both compile paths.
  Object.entries(DSP_LIBRARIES).forEach(([fileName, source]) => {
    libFaust.fs().writeFile(`/usr/share/faust/${fileName}`, source);
  });
}

/**
 * Compile a composed voice program to an artifact. `slots` is the ordered rack chain; `sources`
 * maps each dsp file name to its Faust source. `loaded` is libfaust already in hand: the audio
 * benchmark loads it in Node and compiles through here, so it measures this exact path.
 */
export async function compileVoiceArtifact(
  { slots, sources, voiceName }: { slots?: readonly VoiceSlot[]; sources?: Record<string, string>; voiceName?: string } = {},
  loaded?: LoadedCompiler,
): Promise<VoiceArtifact> {
  const cacheKey = voiceCacheKey(slots);
  const name = voiceName ?? cacheKey;
  const source = buildVoiceProgram({ voiceName: name, slots });

  const { libFaust, compiler, faustwasm } = loaded ?? await loadFaustCompiler();
  mountSources(libFaust, sources ?? {});

  const generator = new faustwasm.FaustMonoDspGenerator();
  const started = performance.now();
  // `-I /` resolves component() against the mounted sources; `-ftz 2` flushes
  // denormals in the generated code, which a decaying tail would otherwise fall
  // into at many times its normal cost on the 2016 MacBook Pro.
  await generator.compile(compiler, name, source, COMPILE_OPTIONS);
  const compileMs = performance.now() - started;

  const { factory } = generator;
  if (!factory) throw new Error(`[faustCompiler] ${name} did not compile`);
  const dspMeta: FaustDspMeta = JSON.parse(factory.json);

  let binary = '';
  factory.code.forEach((byte) => { binary += String.fromCharCode(byte); });

  return assertFaustArtifact({
    processorName: factory.shaKey,
    dspName: name,
    dspMeta,
    paramAddresses: collectParamAddresses(dspMeta.ui),
    wasmBase64: btoa(binary),
    sampleSize: dspMeta.compile_options.includes('-double') ? 8 : 4,
    cacheKey,
    source,
    compileMs,
  });
}
