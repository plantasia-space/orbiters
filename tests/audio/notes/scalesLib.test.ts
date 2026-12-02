// @vitest-environment node
/** `ps_scales.lib` is SCALES (src/sync/tonality.ts) as masks: one list, in one order. */
import { describe, it, expect } from 'vitest';
import { scalesLibSource } from '../../../src/audio/modules/engines/faust/scalesLib';

interface NodeFs { readFileSync(file: string, encoding: 'utf8'): string; writeFileSync(file: string, text: string): void }

const FILE = 'src/audio/modules/engines/faust/lib/ps_scales.lib';

describe('ps_scales.lib', () => {
  it('is written from SCALES', async () => {
    const id = 'node:fs';
    const fs = await import(/* @vite-ignore */ id) as NodeFs;
    const path = `${process.cwd()}/${FILE}`;
    if (process.env.UPDATE_SCALES_LIB) fs.writeFileSync(path, scalesLibSource());
    expect(fs.readFileSync(path, 'utf8'), 'run UPDATE_SCALES_LIB=1 npx vitest run tests/audio/notes/scalesLib.test.ts').toBe(scalesLibSource());
  });
});
