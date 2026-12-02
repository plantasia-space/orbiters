/**
 * Guards the vendored time-stretch engine module against drifting from the
 * installed signalsmith-stretch package. The engine ships as a string module
 * (see scripts/vendor-stretch-engine.ts) so it loads identically under any
 * bundler; if the dependency is bumped without regenerating, the app would
 * silently keep running the old engine.
 *
 * The vendored copy is verbatim upstream; our edits are applied as the worklet
 * loads (src/audio/playback/stretchOverlay.ts). Each edit throws when its anchor
 * is missing, so applying them all here fails the moment a dependency bump
 * moves one.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import vendoredSource, { signalsmithStretchVersion } from '../../src/audio/playback/vendor/signalsmithStretchEngine.js';
import { installEngineOverlays, patchSource } from '../../src/audio/playback/stretchOverlay';
import { grainEdits } from '../../src/audio/modules/instruments/granular/v1/overlay';

// Resolved by path, not require(): the package's exports map only exposes its
// entry point, and the symlinked worktree node_modules is a plain fs read.
const packageDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '..', '..', 'node_modules', 'signalsmith-stretch',
);

describe('vendored signalsmith-stretch engine', () => {
  it('is the installed package source, verbatim', () => {
    const installedSource = readFileSync(join(packageDir, 'SignalsmithStretch.mjs'), 'utf8');
    expect(vendoredSource).toBe(installedSource);
  });

  it('takes every edit the app loads it with', () => {
    const engine = installEngineOverlays(vendoredSource, { Granular: grainEdits() });
    expect(engine).toContain('if (reversedRead) buffers.forEach(buffer => buffer.reverse());');
    expect(engine).toContain('Math.abs(currentMapSegment.rate)');
    // The dispose edit: without it every removed voice's node runs on the audio thread for good.
    expect(engine).toContain('if (this.disposed) return false;');
    expect(engine).toContain('this.disposed = true;');
    expect(engine).toContain('setGrainParams: params => {');
  });

  it('refuses an edit whose anchor is gone, naming it', () => {
    expect(() => patchSource('source', [{ name: 'gone', find: 'missing', replace: '' }], 'Test'))
      .toThrow(/\[Test\] Cannot find "gone"/);
  });

  it('records the installed package version', () => {
    const { version } = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
    expect(signalsmithStretchVersion).toBe(version);
  });
});
