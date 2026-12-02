/**
 * The committed FAUST build is the build of the sources on disk. The module tests run the
 * committed wasm, so a `.dsp` or `.lib` edited without `npm run faust:build` would otherwise go on
 * testing the old unit. The build writes `dsp-sources.js` in the same run as the wasm, so the
 * sources it carries being the files on disk means the wasm is theirs too.
 */
import { describe, it, expect } from 'vitest';
import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';

// Node's own modules, loaded by name: this project's types don't include Node's.
interface NodeFs {
  readdirSync(dir: string): string[];
  readFileSync(file: string, encoding: 'utf8'): string;
  existsSync(file: string): boolean;
  statSync(file: string): { isDirectory(): boolean };
}
interface NodePath { join(...parts: string[]): string }
const load = <T>(id: string): Promise<T> => import(/* @vite-ignore */ id) as Promise<T>;

/** Every `<kind>/[<family>/]<module>/v<N>/*.dsp`, as `scripts/faust-build.mjs` collects them, by file name. */
async function sourcesOnDisk(): Promise<{ dsp: Record<string, string>; lib: Record<string, string> }> {
  const [fs, path] = await Promise.all([load<NodeFs>('node:fs'), load<NodePath>('node:path')]);
  const modules = path.join(process.cwd(), 'src/audio/modules');
  const dsp: Record<string, string> = {};
  for (const kind of ['instruments', 'audio-effects', 'midi-effects']) {
    const kindDir = path.join(modules, kind);
    if (!fs.existsSync(kindDir)) continue;
    const isDir = (dir: string) => fs.statSync(dir).isDirectory();
    const versionsOf = (dir: string) => fs.readdirSync(dir).filter((name) => /^v\d+$/.test(name) && isDir(path.join(dir, name)));
    // A module is a folder with versions; one without is a family of modules (`one/compressor`).
    const moduleDirs = fs.readdirSync(kindDir).map((name) => path.join(kindDir, name)).filter(isDir).flatMap((dir) => (
      versionsOf(dir).length > 0 ? [dir] : fs.readdirSync(dir).map((name) => path.join(dir, name)).filter(isDir)
    ));
    for (const moduleDir of moduleDirs) {
      for (const version of versionsOf(moduleDir)) {
        const versionDir = path.join(moduleDir, version);
        for (const file of fs.readdirSync(versionDir).filter((name) => name.endsWith('.dsp'))) {
          dsp[file] = fs.readFileSync(path.join(versionDir, file), 'utf8');
        }
      }
    }
  }
  const libDir = path.join(modules, 'engines/faust/lib');
  const lib = Object.fromEntries(fs.readdirSync(libDir).filter((name) => name.endsWith('.lib'))
    .map((name) => [name, fs.readFileSync(path.join(libDir, name), 'utf8')]));
  return { dsp, lib };
}

describe('the committed FAUST build', () => {
  it('is built from the .dsp and .lib files on disk (run npm run faust:build)', async () => {
    const { dsp, lib } = await sourcesOnDisk();
    expect(Object.keys(DSP_SOURCES).sort()).toEqual(Object.keys(dsp).sort());
    for (const [file, text] of Object.entries(dsp)) expect(DSP_SOURCES[file as keyof typeof DSP_SOURCES], file).toBe(text);
    expect(DSP_LIBRARIES).toEqual(lib);
  });
});
