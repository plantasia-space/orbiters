// @vitest-environment node
/**
 * The Wavetable Synth's built-in tables: the committed floats are exactly what the recipes render
 * (every room peer plays the same bytes), the layout is the one wavetable.dsp reads, frame 0 is the
 * tamest wave, and each mip keeps only the harmonics it should.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { FRAME_CELLS, MIP_AT, MIPS, PEAK, STORED_FRAMES, TABLE_FLOATS, cellAt, mipHarmonics, mipLength, renderAll, renderTable, tableHash } from '../../../src/audio/wavetables/build';
import { FRAMES, H_MAX, WAVETABLES, WAVETABLE_KEYS } from '../../../src/audio/wavetables/recipes';
import { WAVETABLE_FLOATS, wavetablesMessage } from '../../../src/audio/wavetables/load';
import { SAMPLES_URL, WAVETABLES_URL, samplesFloats, samplesProblem, soundfileOf } from '../../../src/audio/modules/engines/faust/samplesProcessor';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(here, '../../../src/audio/wavetables');
const committed = (() => {
  const bytes = readFileSync(path.join(dir, 'wavetables.f32'));
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
})();
const manifest = JSON.parse(readFileSync(path.join(dir, 'wavetables.json'), 'utf8'));
const lib = readFileSync(path.resolve(here, '../../../src/audio/modules/engines/faust/lib/ps_wavetable.lib'), 'utf8');

/** One cycle's harmonic amplitudes 1 … n (a plain DFT). */
function harmonics(cycle: Float32Array, n: number): number[] {
  return Array.from({ length: n }, (_, k) => {
    const h = k + 1;
    let re = 0;
    let im = 0;
    for (let i = 0; i < cycle.length; i += 1) {
      re += cycle[i] * Math.cos((2 * Math.PI * h * i) / cycle.length);
      im += cycle[i] * Math.sin((2 * Math.PI * h * i) / cycle.length);
    }
    return (2 * Math.hypot(re, im)) / cycle.length;
  });
}
const cycleOf = (table: Float32Array, frame: number, mip: number) => table.subarray(cellAt(frame, mip), cellAt(frame, mip) + mipLength(mip));

describe('the built-in tables', () => {
  it('are exactly the committed bytes, each table pinned by its hash', () => {
    const rendered = renderAll();
    expect(rendered.length).toBe(committed.length);
    expect(Buffer.from(rendered.buffer).equals(Buffer.from(committed.buffer))).toBe(true);
    expect(manifest.tables.map((t: { key: string }) => t.key)).toEqual([...WAVETABLE_KEYS]);
    WAVETABLES.forEach((_, i) => {
      expect(tableHash(committed.subarray(i * TABLE_FLOATS, (i + 1) * TABLE_FLOATS)), manifest.tables[i].key).toBe(manifest.tables[i].hash);
    });
  });

  it('only grow at the end: the first sixteen keys never move', () => {
    expect(WAVETABLE_KEYS.slice(0, 16)).toEqual([
      'sineSaw', 'sawSquare', 'pulse', 'triSaw', 'resonant', 'comb', 'metal', 'phase',
      'vowels', 'choir', 'throat', 'whistle', 'drawbars', 'epiano', 'clav', 'glass',
    ]);
  });

  it('are laid out as wavetable.dsp reads them', () => {
    expect([STORED_FRAMES, MIPS, FRAME_CELLS, TABLE_FLOATS]).toEqual([9, 9, 6665, 59985]);
    expect(lib).toContain(`FRAME = ${FRAME_CELLS};`);
    expect(lib).toContain(`waveform{${MIP_AT.join(', ')}}`);
    expect(lib).toContain(`waveform{${Array.from({ length: MIPS }, (_, m) => mipLength(m)).join(', ')}}`);
    expect(manifest.frameCells).toBe(FRAME_CELLS);
  });

  it('carry a guard cell after every cycle and a guard frame after the last', () => {
    for (const recipe of WAVETABLES) {
      const table = renderTable(recipe);
      for (let f = 0; f < STORED_FRAMES; f += 1) {
        for (let m = 0; m < MIPS; m += 1) expect(table[cellAt(f, m) + mipLength(m)]).toBe(table[cellAt(f, m)]);
      }
      expect(table.subarray(cellAt(8, 0), cellAt(9, 0))).toEqual(table.subarray(cellAt(7, 0), cellAt(8, 0)));
    }
  });

  it('peak at 0.9 on their loudest frame, one factor for every frame (no level jump across Position)', () => {
    for (const recipe of WAVETABLES) {
      const table = renderTable(recipe);
      const peaks = Array.from({ length: FRAMES }, (_, k) => cycleOf(table, k, 0).reduce((m, x) => Math.max(m, Math.abs(x)), 0));
      expect(Math.max(...peaks), recipe.key).toBeCloseTo(PEAK, 5);
    }
  });

  it('keep only their mip\'s harmonics: mip m stops at 256 / 2^m', () => {
    // Sine → Saw's last frame has harmonics 1 … 128; mip 4 keeps 16.
    const table = renderTable(WAVETABLES[0]);
    const amps = harmonics(cycleOf(table, 7, 4), 24);
    expect(mipHarmonics(4)).toBe(16);
    expect(amps[15]).toBeGreaterThan(0.01);
    for (let h = 17; h <= 24; h += 1) expect(amps[h - 1]).toBeLessThan(1e-5);
    expect(mipHarmonics(0)).toBe(H_MAX);
  });

  it('start tame: the default table\'s first frame is a pure sine', () => {
    const amps = harmonics(cycleOf(renderTable(WAVETABLES[0]), 0, 0), 8);
    expect(amps.slice(1).every((a) => a < 1e-5 * amps[0])).toBe(true);
  });
});

describe('the tables reach the node through the samples layer', () => {
  it('is found by its soundfile url, beside the Sampler\'s', () => {
    expect(soundfileOf([{ items: [{ type: 'soundfile', url: "{'ps.wavetable'}" }] }])).toBe(WAVETABLES_URL);
    expect(soundfileOf([{ type: 'soundfile', url: "{'ps.sampler'}" }])).toBe(SAMPLES_URL);
    expect(soundfileOf([{ type: 'hslider' }])).toBeNull();
  });

  it('fits a node exactly: one part a table, no tables part', () => {
    const message = wavetablesMessage(committed, 48000);
    expect(message.starts.length).toBe(WAVETABLES.length);
    expect(message.tables.length).toBe(0);
    expect(WAVETABLE_FLOATS).toBe(samplesFloats(committed.length, WAVETABLES_URL));
    expect(samplesProblem(message, WAVETABLE_FLOATS, 48000, WAVETABLES_URL)).toBeNull();
    expect(samplesProblem(message, WAVETABLE_FLOATS - 1, 48000, WAVETABLES_URL)).toBe('larger than the node holds');
    // The Sampler's rules hold for its own url: the same message lacks its tables part.
    expect(samplesProblem(message, WAVETABLE_FLOATS * 2, 48000, SAMPLES_URL)).toBe('tables of the wrong size');
  });
});
