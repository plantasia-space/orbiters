/**
 * One door to the engine: React code reaches the engine only through `EngineContext`. Three files
 * bridge the engine into it (`createEngineContext.ts`, the play capabilities it is backed by, and
 * `resolveEngineSingletons.ts`); every other
 * React file importing an engine singleton or reading an engine global fails here, so a new side door
 * is caught the day it is written, not in the next architecture review.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const REACT_DIRS = ['src/ui/react'];
const BRIDGES = new Set([
  'src/ui/react/engine/createEngineContext.ts',
  'src/ui/react/engine/playCapabilities.ts',
  'src/ui/react/resolveEngineSingletons.ts',
]);

/** Engine modules no component may import (a type-only import is fine: it carries no runtime path). */
const FORBIDDEN_IMPORTS: RegExp[] = [
  /\/voice\/(VoiceRegistry|Deck)(\.js)?$/,
  /\/sync\/(trackSettingsCommit|SyncCoordinator)(\.js)?$/,
  /\/multi\/multiFocusBroadcast(\.js)?$/,
  /\/world\/cameraFocus(\.js)?$/,
  /\/input\/midi\/(midiSliceSource|MIDIController|midiLearnToggle)(\.js)?$/,
  /\/input\/SensorsController(\.js)?$/,
  /\/ui\/Interaction(\.js)?$/,
  /\/Main(\.js)?$/,
  /\/orbitersApp(\.js)?$/,
];

/** Engine globals no component may read. */
const FORBIDDEN_GLOBALS = /window\s*(\)\s*)?(as [^.]+\)\s*)?\.\s*(__orbiters\w*|MIDIControllerInstance|cosmicLFOManager|lfoBank)/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|js|jsx)$/.test(name) && !/\.test\.[jt]sx?$/.test(name) ? [path] : [];
  });
}

/** Code only: comments may name what the boundary forbids. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const files = REACT_DIRS.flatMap((dir) => sourceFiles(join(ROOT, dir)))
  .map((path) => relative(ROOT, path))
  .filter((path) => !BRIDGES.has(path));

describe('the EngineContext boundary', () => {
  it('finds the React sources it guards', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('no React file imports an engine singleton', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const code = stripComments(readFileSync(join(ROOT, file), 'utf8'));
      // Static imports and re-exports (type-only ones carry no runtime path), side-effect imports,
      // and dynamic `import()`.
      const specifiers = [
        ...[...code.matchAll(/^\s*(?:import|export)\s+(type\s+)?[^'"]*?from\s+['"]([^'"]+)['"]/gm)]
          .filter((m) => !m[1])
          .map((m) => m[2]),
        ...[...code.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]),
        ...[...code.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]),
      ];
      for (const specifier of specifiers) {
        if (FORBIDDEN_IMPORTS.some((rule) => rule.test(specifier))) offenders.push(`${file} imports ${specifier}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('no React file reads an engine global', () => {
    const offenders = files.filter((file) => FORBIDDEN_GLOBALS.test(stripComments(readFileSync(join(ROOT, file), 'utf8'))));
    expect(offenders).toEqual([]);
  });
});
