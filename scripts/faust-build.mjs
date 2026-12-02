#!/usr/bin/env node
// @ts-check
/**
 * The static half of the FAUST compile path.
 *
 * `src/audio/modules/<kind>/<module>/v<N>/*.dsp` -> committed artifacts, block diagrams, and the
 * assets the *dynamic* half loads lazily.
 *
 *   npm run faust:build
 *
 * ## What it emits, and why each piece exists
 *
 * | Output | For | Committed |
 * | -- | -- | -- |
 * | `src/audio/modules/engines/faust/generated/<name>.js` | one artifact per module — the edit runtime | yes, ~4 kB each |
 * | `src/audio/modules/engines/faust/generated/_runtime.js` | the Faust worklet runtime, one shared copy | yes, ~79 kB |
 * | `src/audio/modules/engines/faust/generated/dsp-sources.js` | the `.dsp` text, for `component()` composition at save time | yes, tiny |
 * | `src/audio/modules/engines/faust/generated/*.d.ts` | the types of each of those, so modules import typed DSP metadata | yes, tiny |
 * | `docs/faust-diagrams/<name>/*.svg` | block diagrams, documentation only (no app code reads them) | yes |
 * | `public/faust/compiler.js` | browser-safe libfaust glue, ~101 kB | no — gitignored, emitted before every dev and build |
 * | `public/faust/libfaust-wasm.*` | libfaust itself, 5.4 MB | no — gitignored, copied here |
 * | `public/faust/sources-<fingerprint>.json` | the recipes file the release step compiles from | no — gitignored, emitted before every dev and build |
 * | `src/audio/modules/engines/faust/generated/sources-fingerprint.js` | that file's name, sent with a release | yes, tiny |
 *
 * The last two let a browser compile a composed voice
 * (`src/audio/modules/engines/faust/faustCompiler.ts`): the edit runtime needs
 * them for a note chain (`noteHead.ts`: a generator, MIDI effects and their
 * instrument are one program, since their note lanes can't travel between
 * nodes). An effects-only or instrument-only rack never loads them.
 * `npm run faust:build -- --compiler-only` emits just these (`predev`, `prebuild`).
 * `npm run faust:build -- --only delay,oneEcho` compiles just those modules (and rewrites
 * dsp-sources.js, which holds every module's text): the full build takes minutes.
 *
 * ## Why generated JS string modules rather than `.wasm` assets
 *
 * `?url` asset imports are Vite-only, and `src/multi` is also webpack-bundled by
 * Entangled Worlds. `src/audio/playback/stretchPlayer.ts:53-63` documents this
 * exact trap for the Signalsmith engine; this follows it. (libfaust is the
 * exception: at 5.4 MB it must stay a separate lazy fetch, so it goes through a
 * configurable URL base like the Basis transcoder.)
 *
 * The generated worklet source is ~82 kB per module and **byte-identical across
 * modules** — it is the Faust runtime, not the DSP. It is emitted once and
 * shared; nine modules cost ~79 kB once, not 9 x 79 kB. The equality is
 * asserted below, not assumed.
 */
import {
  readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync, copyFileSync, existsSync, statSync,
} from 'node:fs';
import { resolveObjectURL } from 'node:buffer';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSync } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
// Modules live by kind; each version folder holds its own .dsp beside its manifest.
const MODULES_DIR = path.join(root, 'src/audio/modules');
const MODULE_KINDS = ['instruments', 'audio-effects', 'midi-effects'];
const ENGINE_DIR = path.join(MODULES_DIR, 'engines/faust');
// Our own Faust libraries (`ps_time.lib`, …): mounted beside the standard ones, so a .dsp imports
// them like any other (`library("ps_time.lib")`) without an include flag.
const LIB_DIR = path.join(ENGINE_DIR, 'lib');
const FAUST_LIB_MOUNT = '/usr/share/faust';
const OUT_DIR = path.join(ENGINE_DIR, 'generated');
// The block diagrams are documentation, not source: no app code imports them, so they live outside `src`.
const SVG_DIR = path.join(root, 'docs/faust-diagrams');
const PUBLIC_DIR = path.join(root, 'public/faust');
const FAUSTWASM = path.join(root, 'node_modules/@grame/faustwasm');

// `-ftz 2` flushes denormals in the generated code: without it a decaying tail
// can fall into denormal range and cost tens of times its normal CPU on the
// 2016 MacBook Pro, which is the machine the budget is set on. The dynamic path
// must pass the same flags — see faustCompiler.js.
const FAUST_ARGS = '-ftz 2';

// --- assets for the browser dynamic path -----------------------------------
// A head rack with a generator or MIDI effect before its instrument is one program compiled in the
// browser (`noteHead.ts`), so wherever the app is served these must be too, or that chain never
// builds and stays silent. They are fetched only for such a chain (`faustCompiler.ts`).
// `--compiler-only` (package.json `predev` / `prebuild`) emits just these, and writes nothing when
// they are there and from this faustwasm.
const LIBFAUST_FILES = ['libfaust-wasm.js', 'libfaust-wasm.data', 'libfaust-wasm.wasm'];
const COMPILER_STAMP = path.join(PUBLIC_DIR, '.faustwasm-version');

function emitBrowserCompiler() {
  const version = JSON.parse(readFileSync(path.join(FAUSTWASM, 'package.json'), 'utf8')).version;
  const complete = ['compiler.js', ...LIBFAUST_FILES].every((file) => existsSync(path.join(PUBLIC_DIR, file)));
  if (complete && existsSync(COMPILER_STAMP) && readFileSync(COMPILER_STAMP, 'utf8') === version) return false;
  mkdirSync(PUBLIC_DIR, { recursive: true });
  // @grame/faustwasm imports node's `path`/`url` at top level, so it cannot be bundled for a browser
  // as published. Stub them: they are only reachable from its node-only file helpers, which a
  // browser never calls.
  const stub = path.join(PUBLIC_DIR, '.node-stub.js');
  writeFileSync(stub, 'export default {};\nexport const join = () => "";\n'
    + 'export const dirname = () => "";\nexport const resolve = () => "";\n'
    + 'export const fileURLToPath = () => "";\n');
  const entry = path.join(PUBLIC_DIR, '.compiler-entry.mjs');
  writeFileSync(entry, 'export { instantiateFaustModuleFromFile, LibFaust, FaustCompiler,\n'
    + '  FaustMonoDspGenerator, FaustSvgDiagrams } from "@grame/faustwasm/dist/esm/index.js";\n');
  try {
    buildSync({
      entryPoints: [entry], bundle: true, minify: true, format: 'esm', platform: 'browser', target: 'esnext',
      alias: { path: stub, url: stub, fs: stub }, outfile: path.join(PUBLIC_DIR, 'compiler.js'), logLevel: 'warning',
    });
  } finally {
    rmSync(entry, { force: true });
    rmSync(stub, { force: true });
  }
  for (const file of LIBFAUST_FILES) copyFileSync(path.join(FAUSTWASM, 'libfaust-wasm', file), path.join(PUBLIC_DIR, file));
  writeFileSync(COMPILER_STAMP, version);
  return true;
}

// --- the recipes file ---------------------------------------------------------
// Everything this build compiles a program from (every .dsp, our libraries, the compiler's version
// and options, the runtime contract), as one file named by a fingerprint of its content. The
// release step fetches it by the fingerprint the Studio sends and compiles an Orbiter's programs
// from exactly that, so the sources stay here and nothing else keeps a copy in step.
//
// From the committed dsp-sources.js, not from the .dsp files: what the page composes from is what a
// release must be compiled from. Both paths emit it, so the fingerprint follows a raised runtime
// version without the minutes of a full build.
// As the page compiles a head (`COMPILE_OPTIONS` in faustCompiler.ts): the sources mounted at `/`.
const HEAD_COMPILE_OPTIONS = `-I / ${FAUST_ARGS}`;
async function emitRecipes() {
  const generated = await import(`${pathToFileURL(path.join(OUT_DIR, 'dsp-sources.js')).href}?at=${Date.now()}`);
  const { recipesFingerprint, recipesFileName } = await import('entangled-worlds-orbiters-shared/faust');
  const { outputFiles } = buildSync({ entryPoints: [path.join(ENGINE_DIR, 'headRuntime.ts')], bundle: true, format: 'esm', write: false, logLevel: 'warning' });
  const { HEAD_RUNTIME_VERSION } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
  const recipes = {
    sources: generated.DSP_SOURCES, libraries: generated.DSP_LIBRARIES, faust: generated.FAUSTWASM_VERSION, options: HEAD_COMPILE_OPTIONS, runtime: HEAD_RUNTIME_VERSION,
  };
  const fingerprint = await recipesFingerprint(recipes);
  mkdirSync(PUBLIC_DIR, { recursive: true });
  // One build, one recipes file: an older one is another build's.
  readdirSync(PUBLIC_DIR).filter((file) => /^sources-[0-9a-f]+\.json$/.test(file)).forEach((file) => rmSync(path.join(PUBLIC_DIR, file)));
  writeFileSync(path.join(PUBLIC_DIR, recipesFileName(fingerprint)), JSON.stringify(recipes));
  /** @param {string} file @param {string} text */
  const write = (file, text) => {
    const target = path.join(OUT_DIR, file);
    if (!existsSync(target) || readFileSync(target, 'utf8') !== text) writeFileSync(target, text);
  };
  write('sources-fingerprint.js', `// GENERATED by scripts/faust-build.mjs — do not edit.
// The name of this build's recipes file (public/faust/sources-<fingerprint>.json): sent with a release.
// Regenerate with: npm run faust:build -- --compiler-only

export const SOURCES_FINGERPRINT = ${JSON.stringify(fingerprint)};
`);
  write('sources-fingerprint.d.ts', `// GENERATED by scripts/faust-build.mjs — do not edit.

/** The fingerprint of this build's recipes file. */
export declare const SOURCES_FINGERPRINT: string;
`);
  return fingerprint;
}

if (process.argv.includes('--compiler-only')) {
  console.log(`[faust-build] browser compiler: ${emitBrowserCompiler() ? 'built' : 'up to date'} (public/faust/)`);
  console.log(`[faust-build] recipes file: public/faust/sources-${await emitRecipes()}.json`);
  if (process.argv.includes('--module-types')) {
    const { rollup } = await import('rollup');
    const { dts } = await import('rollup-plugin-dts');
    const ts = (await import('typescript')).default;
    const declarations = path.join(root, '.module-types');
    const program = ts.createProgram([path.join(root, 'src/modules/public-api.ts')], {
      target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.ReactJSX, allowJs: true, checkJs: false, strict: false, skipLibCheck: true,
      declaration: true, emitDeclarationOnly: true, noEmitOnError: false, resolveJsonModule: true, removeComments: true,
      esModuleInterop: true, rootDir: root, outDir: declarations,
    });
    const emitted = program.emit();
    if (emitted.emitSkipped) throw new Error('module declarations did not emit');
    const bundle = await rollup({
      input: path.join(declarations, 'src/modules/public-api.d.ts'),
      external: (id) => !id.startsWith('.') && !path.isAbsolute(id),
      plugins: [dts()],
    });
    await bundle.write({ file: path.join(root, 'src/modules/index.d.ts'), format: 'es', banner: '// Generated from public-api.ts. Run npm run prepare; do not edit.' });
    await bundle.close();
    rmSync(declarations, { recursive: true, force: true });
  }
  process.exit(0);
}

// Past this many sub-diagrams a module keeps only process.svg (see the block diagrams below).
const MAX_DIAGRAMS = 100;

const RUNTIME_MARKER = '\n// Implementation needed classes of functions\n';

// `class FaustAudioWorkletNode extends AudioWorkletNode` is evaluated when the
// module is imported, so the stub must exist before the import, not before the
// call. Node construction is where we stop: everything we want was already
// handed to `addModule` by then.
const STOP = '__FAUST_BUILD_STOP__';
/** @type {any} */ (globalThis).AudioWorkletNode = class { constructor() { throw new Error(STOP); } };

const faustwasm = await import('@grame/faustwasm/dist/esm/index.js');
const {
  instantiateFaustModuleFromFile, LibFaust, FaustCompiler, FaustMonoDspGenerator, FaustSvgDiagrams,
} = faustwasm;

const libraries = Object.fromEntries(
  (existsSync(LIB_DIR) ? readdirSync(LIB_DIR).filter((f) => f.endsWith('.lib')).sort() : [])
    .map((file) => [file, readFileSync(path.join(LIB_DIR, file), 'utf8')]),
);
/** A libfaust with our libraries mounted. */
async function loadLibFaust() {
  const lib = new LibFaust(await instantiateFaustModuleFromFile(path.join(FAUSTWASM, 'libfaust-wasm/libfaust-wasm.js')));
  Object.entries(libraries).forEach(([file, text]) => lib.fs().writeFile(`${FAUST_LIB_MOUNT}/${file}`, text));
  return lib;
}
const libFaust = await loadLibFaust();

// Every artifact goes through `shrinkWasm.ts` (Binaryen: the same program, a quarter smaller, so a
// large instrument stays under the size past which Safari never optimises a wasm function). It is
// TypeScript and this script runs in plain Node: bundled into the modules cache, then imported.
const SHRINK = path.join(root, 'node_modules', '.cache', 'faust-build', 'shrinkWasm.mjs');
buildSync({
  entryPoints: [path.join(root, 'scripts', 'shrinkWasm.ts')], bundle: true, format: 'esm', platform: 'node',
  external: ['binaryen'], outfile: SHRINK, logLevel: 'warning',
});
const { shrinkWasm } = await import(pathToFileURL(SHRINK).href);
const compiler = new FaustCompiler(libFaust);
// The diagrams draw with their own libfaust: a drawing that aborts takes its instance with it, and
// is replaced, while the compiles go on.
const newDrawer = async () => new FaustSvgDiagrams(new FaustCompiler(await loadLibFaust()));
let svgDiagrams = await newDrawer();

/**
 * The runtime Faust emits, with our layer in it (`workletLayer.ts`): the bundle goes in just before
 * the processor factory, and every processor is registered through `wrapProcessor`.
 *
 * The edits are asserted, not assumed: if Faust ever changes the text they anchor on, the build
 * fails rather than ship a runtime without the layer. The runtime carries the hash of every file
 * the bundle was built from (`sources-sha256`); a test recomputes it, so a stale build fails.
 */
/** @param {string} runtime @returns {string} */
function withWorkletLayer(runtime) {
  const FACTORY = '((dependencies, faustData, register = true) => {';
  const REGISTER = 'registerProcessor(name, Processor);';
  // The compiled DSP's `pow` import (single precision, what we compile): our wasm helper instead of
  // a call out to JavaScript per square (`powHelper.ts`).
  const POW = '_powf: Math.pow,';
  /** @param {string} part */
  const count = (part) => runtime.split(part).length - 1;
  if (count(FACTORY) !== 1) throw new Error('[faust-build] the processor factory is no longer where the worklet layer expects it');
  if (count(REGISTER) !== 1) throw new Error('[faust-build] the processor registration is no longer where the worklet layer expects it');
  if (count(POW) !== 1) throw new Error('[faust-build] the pow import is no longer where the worklet layer expects it');
  const { outputFiles, metafile } = buildSync({
    entryPoints: [path.join(ENGINE_DIR, 'workletLayer.ts')],
    bundle: true,
    format: 'iife',
    globalName: '__psWorklet',
    // AudioWorklet runs in current engines only; class fields stay native.
    target: 'es2022',
    platform: 'neutral',
    write: false,
    metafile: true,
    absWorkingDir: root,
    legalComments: 'none',
  });
  const hash = createHash('sha256');
  Object.keys(metafile.inputs).sort().forEach((input) => hash.update(readFileSync(path.resolve(root, input))));
  const layer = '// Our worklet layer, bundled from src/audio/modules/engines/faust/workletLayer.ts\n'
    + `// sources-sha256: ${hash.digest('hex')}\n${outputFiles[0].text}`;
  return runtime
    .replace(FACTORY, `${layer}\n${FACTORY}`)
    .replace(REGISTER, 'registerProcessor(name, __psWorklet.wrapProcessor(Processor, dspMeta, dependencies));')
    .replace(POW, '_powf: __psWorklet.powf,');
}

/** @typedef {{ items?: FaustUiItem[], address?: string }} FaustUiItem */

/** @param {FaustUiItem[] | null | undefined} ui @returns {string[]} */
function collectAddresses(ui) {
  /** @type {string[]} */
  const out = [];
  /** @param {FaustUiItem[]} items */
  const walk = (items) => items.forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.address) out.push(item.address);
  });
  walk(ui ?? []);
  return out;
}

/**
 * Compile one .dsp and capture the worklet source Faust would have registered.
 * @param {string} name
 * @param {string} source
 */
async function compileOne(name, source) {
  const generator = new FaustMonoDspGenerator();
  await generator.compile(compiler, name, source, FAUST_ARGS);

  /** @type {string | null} */
  let processorSource = null;
  // Only what `createNode` touches before the stubbed node stops it.
  /** @type {any} */
  const captureContext = {
    audioWorklet: {
      addModule: async (/** @type {string} */ url) => { processorSource = await /** @type {Blob} */ (resolveObjectURL(url)).text(); },
    },
  };
  try {
    await generator.createNode(captureContext);
  } catch (error) {
    if (!String(error).includes(STOP)) throw error;
  }
  // Assigned inside the capture callback, which the type-checker cannot follow.
  const captured = /** @type {string | null} */ (processorSource);
  if (!captured) throw new Error(`[faust-build] ${name}: no processor source captured`);

  const at = captured.indexOf(RUNTIME_MARKER);
  if (at === -1) throw new Error(`[faust-build] ${name}: runtime boundary not found`);

  return { generator, header: captured.slice(0, at), runtime: captured.slice(at) };
}

/** @param {string} dspFile */
const banner = (dspFile) => `// GENERATED by scripts/faust-build.mjs — do not edit.
// Source: ${path.relative(root, dspPaths[dspFile])}
// Regenerate with: npm run faust:build
`;

mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(SVG_DIR, { recursive: true });

// Every `<kind>/<module>/v<N>/*.dsp`, and `<kind>/<category>/<module>/v<N>/*.dsp` for a category
// folder (one-knob modules sit in `audio-effects/one/`). File names are the compiled names and the
// keys of dsp-sources.js, so they must be unique across all modules.
/** @type {Record<string, string>} */
const dspPaths = {};
/** @param {string} dir */
const isDir = (dir) => existsSync(dir) && statSync(dir).isDirectory();
/** @param {string} dir */
const versionsOf = (dir) => readdirSync(dir).filter((v) => /^v\d+$/.test(v) && isDir(path.join(dir, v)));
for (const kind of MODULE_KINDS) {
  const kindDir = path.join(MODULES_DIR, kind);
  if (!existsSync(kindDir)) continue;
  const moduleDirs = readdirSync(kindDir).map((name) => path.join(kindDir, name)).filter(isDir).flatMap((dir) => (
    // A folder without versions of its own is a category: its folders are the modules.
    versionsOf(dir).length > 0 ? [dir] : readdirSync(dir).map((name) => path.join(dir, name)).filter(isDir)
  ));
  for (const moduleDir of moduleDirs) {
    for (const versionName of versionsOf(moduleDir)) {
      const versionDir = path.join(moduleDir, versionName);
      for (const file of readdirSync(versionDir).filter((f) => f.endsWith('.dsp'))) {
        if (dspPaths[file]) {
          throw new Error(`[faust-build] duplicate .dsp name ${file}: ${dspPaths[file]} and ${path.join(versionDir, file)}`);
        }
        dspPaths[file] = path.join(versionDir, file);
      }
    }
  }
}
const dspFiles = Object.keys(dspPaths).sort();
if (dspFiles.length === 0) throw new Error(`[faust-build] no .dsp under ${MODULES_DIR}/{${MODULE_KINDS.join(',')}}`);

// `--only a,b`: compile just these modules; the others keep their committed artifacts.
const onlyAt = process.argv.indexOf('--only');
const ONLY = onlyAt > 0 ? new Set(String(process.argv[onlyAt + 1] ?? '').split(',').filter(Boolean)) : null;
const unknown = ONLY ? [...ONLY].filter((name) => !dspFiles.includes(`${name}.dsp`)) : [];
if (ONLY && (ONLY.size === 0 || unknown.length > 0)) {
  throw new Error(`[faust-build] --only takes module names (the .dsp file names): ${unknown.length ? `no ${unknown.join(', ')}` : 'none given'}`);
}
// A library changed since the committed build: every module that imports it (directly or through
// another library) must be in the list, or its committed wasm would no longer be built from the
// sources dsp-sources.js carries.
if (ONLY) {
  /** @type {Record<string, string>} */
  const built = existsSync(path.join(OUT_DIR, 'dsp-sources.js'))
    ? (await import(path.join(OUT_DIR, 'dsp-sources.js'))).DSP_LIBRARIES ?? {}
    : {};
  // Renamed or deleted ones count too: a module still importing the old name must be rebuilt (or fail).
  const changed = [...new Set([...Object.keys(built), ...Object.keys(libraries)])].filter((file) => built[file] !== libraries[file]);
  /** @param {string} text @returns {string[]} */
  const imports = (text) => [...text.matchAll(/library\("([\w.]+\.lib)"\)/g)].map((m) => m[1]);
  /** @param {string} text @param {Set<string>} [seen] @returns {Set<string>} */
  const closure = (text, seen = new Set()) => {
    for (const lib of imports(text)) {
      if (seen.has(lib)) continue;
      seen.add(lib);
      if (libraries[lib]) closure(libraries[lib], seen);
    }
    return seen;
  };
  const missing = dspFiles.map((file) => file.replace(/\.dsp$/, ''))
    .filter((name) => !ONLY.has(name) && changed.some((lib) => closure(readFileSync(dspPaths[`${name}.dsp`], 'utf8')).has(lib)));
  if (missing.length) {
    throw new Error(`[faust-build] ${changed.join(', ')} changed: rebuild every module that imports it too: --only ${[...ONLY, ...missing].join(',')}`);
  }
}

/** @type {string | null} */
let sharedRuntime = null;
/** @type {string | null} */
let sharedRuntimeFrom = null;
let derivedHeaderChecked = false;
const built = [];
/** @type {Record<string, string>} */
const sources = {};

for (const dspFile of dspFiles) {
  const name = dspFile.replace(/\.dsp$/, '');
  const source = readFileSync(dspPaths[dspFile], 'utf8');
  sources[dspFile] = source;
  if (ONLY && !ONLY.has(name)) continue;

  const { generator, header, runtime } = await compileOne(name, source);

  if (sharedRuntime === null) {
    sharedRuntime = runtime;
    sharedRuntimeFrom = dspFile;
  } else if (runtime !== sharedRuntime) {
    // The whole one-copy scheme rests on this. If Faust ever emits a
    // DSP-dependent runtime, fail rather than ship a module wired to the wrong
    // one.
    throw new Error(
      `[faust-build] runtime from ${dspFile} differs from ${sharedRuntimeFrom}; `
      + 'the shared-runtime assumption no longer holds.',
    );
  }

  const { factory } = generator;
  if (!factory) throw new Error(`[faust-build] ${name}: compiled to no factory`);
  const meta = JSON.parse(factory.json);
  const wasm = shrinkWasm(factory.code);

  // The host derives this header rather than storing it, so that a voice
  // compiled in the browser and a module compiled here cannot drift. Check the
  // derivation against what Faust actually emitted, once, here — where the real
  // string is still in hand.
  if (!derivedHeaderChecked) {
    const derived = '\n// DSP name and JSON string for DSP are generated\n'
      + `const faustData = ${JSON.stringify({
        processorName: factory.shaKey, dspName: name, dspMeta: meta, poly: false,
      })};`;
    if (derived !== header) {
      throw new Error(
        '[faust-build] buildFaustDataSource() no longer matches the header Faust emits. '
        + 'Update src/audio/modules/engines/faust/faustArtifact.ts to the new format.',
      );
    }
    derivedHeaderChecked = true;
  }

  writeFileSync(path.join(OUT_DIR, `${name}.js`), `${banner(dspFile)}
export const PROCESSOR_NAME = ${JSON.stringify(factory.shaKey)};
export const DSP_NAME = ${JSON.stringify(name)};

/** Faust's control metadata: the UI tree, and inputs/outputs. */
export const DSP_META = ${JSON.stringify(meta)};

/** Fully-qualified control addresses, in Faust's own order. */
export const PARAM_ADDRESSES = ${JSON.stringify(collectAddresses(meta.ui))};

/** The compiled DSP, handed to the worklet through processorOptions. */
export const WASM_BASE64 = ${JSON.stringify(Buffer.from(wasm).toString('base64'))};

/** 8 for a -double build, 4 otherwise. The worklet needs it to size its heap. */
export const SAMPLE_SIZE = ${meta.compile_options.includes('-double') ? 8 : 4};

/** @type {import('../faustArtifact').FaustArtifact} */
export default {
  processorName: PROCESSOR_NAME,
  dspName: DSP_NAME,
  dspMeta: DSP_META,
  paramAddresses: PARAM_ADDRESSES,
  wasmBase64: WASM_BASE64,
  sampleSize: SAMPLE_SIZE,
};
`);

  // Its types: the artifact shape, with this module's name and control addresses as literals, so a
  // module binding a control by address fails the type check when the .dsp renames it.
  writeFileSync(path.join(OUT_DIR, `${name}.d.ts`), `${banner(dspFile)}
import type { FaustArtifact, FaustDspMeta } from '../faustArtifact';

export declare const PROCESSOR_NAME: string;
export declare const DSP_NAME: ${JSON.stringify(name)};
export declare const DSP_META: FaustDspMeta;
export declare const PARAM_ADDRESSES: readonly [${collectAddresses(meta.ui).map((a) => JSON.stringify(a)).join(', ')}];
export declare const WASM_BASE64: string;
export declare const SAMPLE_SIZE: ${meta.compile_options.includes('-double') ? 8 : 4};

declare const artifact: FaustArtifact & { dspName: typeof DSP_NAME; paramAddresses: typeof PARAM_ADDRESSES; wasmBase64: string };
export default artifact;
`);

  // The same artifact without its wasm, which it fetches on first use (`loadWasm`): what a catalog
  // module imports, so a module no rack runs costs its metadata only. The import names the
  // full file, so the bundler gives the wasm a chunk of its own.
  writeFileSync(path.join(OUT_DIR, `${name}.meta.js`), `${banner(dspFile)}
/** @type {import('../faustArtifact').FaustArtifact} */
export default {
  processorName: ${JSON.stringify(factory.shaKey)},
  dspName: ${JSON.stringify(name)},
  dspMeta: ${JSON.stringify(meta)},
  paramAddresses: ${JSON.stringify(collectAddresses(meta.ui))},
  loadWasm: () => import('./${name}.js').then((generated) => generated.WASM_BASE64),
  sampleSize: ${meta.compile_options.includes('-double') ? 8 : 4},
};
`);
  writeFileSync(path.join(OUT_DIR, `${name}.meta.d.ts`), `${banner(dspFile)}
import type { FaustArtifact } from '../faustArtifact';

declare const artifact: FaustArtifact & {
  dspName: ${JSON.stringify(name)};
  paramAddresses: readonly [${collectAddresses(meta.ui).map((a) => JSON.stringify(a)).join(', ')}];
};
export default artifact;
`);

  // Block diagrams. Faust can only draw these with libfaust in hand, so they are
  // build-time output — never a runtime capability. They make `component()`
  // composition and the send/return routing (`<:`, `:>`) something you can look
  // at rather than argue about.
  const moduleSvgDir = path.join(SVG_DIR, name);
  rmSync(moduleSvgDir, { recursive: true, force: true });
  mkdirSync(moduleSvgDir, { recursive: true });
  // The drawing expands every abstraction the compiler keeps folded: a module written to compile
  // fast (the Arpeggiator's helpers are blocks for that) can be past what it can draw. It keeps none.
  /** @type {Record<string, string>} */
  let all = {};
  try {
    all = svgDiagrams.from(name, source, FAUST_ARGS);
  } catch (error) {
    console.warn(`[faust-build]   ${name}: no block diagram (${String(/** @type {Error} */ (error)?.message ?? error).slice(0, 80)})`);
    svgDiagrams = await newDrawer();
  }
  // A module built from many repeated parts (eight EQ bands draw ~600 sub-diagrams, 11 MB) keeps only
  // its top-level diagram: the rest would bloat the repository without adding a readable picture.
  const svgs = Object.keys(all).length > MAX_DIAGRAMS && all['process.svg'] ? { 'process.svg': all['process.svg'] } : all;
  Object.entries(svgs).forEach(([file, svg]) => {
    writeFileSync(path.join(moduleSvgDir, file), svg);
  });

  built.push({
    name,
    wasm: wasm.length,
    params: collectAddresses(meta.ui),
    svgs: Object.keys(svgs).length,
  });
}
if (sharedRuntime === null) throw new Error('[faust-build] no module was compiled');

writeFileSync(path.join(OUT_DIR, '_runtime.js'), `// GENERATED by scripts/faust-build.mjs — do not edit.
// The Faust AudioWorklet runtime, emitted once and shared by every artifact —
// build-time or browser-compiled alike. Verified byte-identical across all
// compiled .dsp sources at build time; the build fails if that stops being true.
// Carries our worklet layer (withWorkletLayer in scripts/faust-build.mjs).
// Regenerate with: npm run faust:build

export const FAUST_WORKLET_RUNTIME = ${JSON.stringify(withWorkletLayer(sharedRuntime))};

export default FAUST_WORKLET_RUNTIME;
`);

writeFileSync(path.join(OUT_DIR, '_runtime.d.ts'), `// GENERATED by scripts/faust-build.mjs — do not edit.
// Regenerate with: npm run faust:build

export declare const FAUST_WORKLET_RUNTIME: string;
export default FAUST_WORKLET_RUNTIME;
`);

// The .dsp text itself, so the play runtime can mount it on libfaust's virtual
// filesystem and let `component()` resolve it. One authored source, both
// runtimes — a module is authored once, never reimplemented per runtime.
writeFileSync(path.join(OUT_DIR, 'dsp-sources.js'), `// GENERATED by scripts/faust-build.mjs — do not edit.
// The per-module Faust sources, for composing a voice program at save time.
// Regenerate with: npm run faust:build

export const DSP_SOURCES = ${JSON.stringify(sources, null, 2)};

/** Our own Faust libraries, by file name: mounted beside the standard ones before a compile. */
export const DSP_LIBRARIES = ${JSON.stringify(libraries, null, 2)};

/** The @grame/faustwasm that compiled these: part of a kept program's stamp (\`noteHead.ts\`). Written here
 * because faustwasm is a devDependency, absent where a host app installs this package. */
export const FAUSTWASM_VERSION = ${JSON.stringify(JSON.parse(readFileSync(path.join(FAUSTWASM, 'package.json'), 'utf8')).version)};

export default DSP_SOURCES;
`);

writeFileSync(path.join(OUT_DIR, 'dsp-sources.d.ts'), `// GENERATED by scripts/faust-build.mjs — do not edit.
// Regenerate with: npm run faust:build

/** dsp file name → Faust source. */
export declare const DSP_SOURCES: Readonly<Record<${dspFiles.map((f) => JSON.stringify(f)).join(' | ')}, string>>;
/** library file name → Faust source, mounted at ${FAUST_LIB_MOUNT}. */
export declare const DSP_LIBRARIES: Readonly<Record<${Object.keys(libraries).map((f) => JSON.stringify(f)).join(' | ') || 'never'}, string>>;
/** The @grame/faustwasm version that compiled these. */
export declare const FAUSTWASM_VERSION: string;
export default DSP_SOURCES;
`);

// The browser compile path (see emitBrowserCompiler above): every full build brings it up to date too.
emitBrowserCompiler();
const recipesFingerprint = await emitRecipes();

/** @param {number} n */
const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
/** @param {string} p */
const sizeOf = (p) => (existsSync(p) ? readFileSync(p).length : 0);

console.log(`[faust-build] faust ${libFaust.version()}`);
console.log(`[faust-build] recipes file: public/faust/sources-${recipesFingerprint}.json`);
console.log(`[faust-build] shared runtime: ${kb(sharedRuntime.length)} (one copy)`);
for (const b of built) {
  console.log(`[faust-build]   ${b.name}: wasm ${kb(b.wasm)}, ${b.svgs} diagram(s), `
    + `params ${b.params.join(', ')}`);
}
console.log(`[faust-build] browser compiler: public/faust/compiler.js ${kb(sizeOf(path.join(PUBLIC_DIR, 'compiler.js')))}, libfaust ${kb(
  LIBFAUST_FILES.reduce((sum, f) => sum + sizeOf(path.join(PUBLIC_DIR, f)), 0),
)} (gitignored)`);
