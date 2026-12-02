/**
 * libfaust for Node tests, one per worker, safe in parallel.
 *
 * faustwasm's `instantiateFaustModuleFromFile` writes `libfaust-wasm.mjs` beside the `.js` it is given,
 * imports it and deletes it. Two test files loading at once race on that one file (ENOENT on the
 * unlink). Handing it a private copy of the `.js` in the temp folder, with the `.data` and `.wasm`
 * named explicitly, gives every worker its own `.mjs`.
 */
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { collectParamAddresses, type FaustArtifact } from '../../src/audio/modules/engines/faust/faustArtifact';

// Node's own modules, loaded by name: this project's types don't include Node's.
interface NodeFs { copyFileSync(from: string, to: string): void; mkdtempSync(prefix: string): string }
interface NodePath { join(...parts: string[]): string }
const load = <T>(id: string): Promise<T> => import(/* @vite-ignore */ id) as Promise<T>;

export async function loadLibFaust(fw: typeof FaustWasm): Promise<InstanceType<typeof FaustWasm.LibFaust>> {
  const [{ copyFileSync, mkdtempSync }, { tmpdir }, path] = await Promise.all([
    load<NodeFs>('node:fs'), load<{ tmpdir(): string }>('node:os'), load<NodePath>('node:path'),
  ]);
  const dir = path.join(process.cwd(), 'node_modules/@grame/faustwasm/libfaust-wasm');
  const js = path.join(mkdtempSync(path.join(tmpdir(), 'libfaust-')), 'libfaust-wasm.js');
  copyFileSync(path.join(dir, 'libfaust-wasm.js'), js);
  return new fw.LibFaust(await fw.instantiateFaustModuleFromFile(
    js, path.join(dir, 'libfaust-wasm.data'), path.join(dir, 'libfaust-wasm.wasm'),
  ));
}

/**
 * A compiler with the modules and our libraries mounted as the play runtime mounts them: a program's
 * source in, the artifact a worklet plays out. `name` is the program's name, the root of its addresses.
 */
export async function artifactCompiler(): Promise<(source: string, name?: string) => Promise<FaustArtifact>> {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const compiler = new fw.FaustCompiler(libFaust);
  return async (source, name = 'psVoice') => {
    const generator = new fw.FaustMonoDspGenerator();
    await generator.compile(compiler, name, source, '-I / -ftz 2');
    const factory = generator.factory!;
    const dspMeta = JSON.parse(factory.json);
    return {
      processorName: factory.shaKey, dspName: name, dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
      wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
    };
  };
}
