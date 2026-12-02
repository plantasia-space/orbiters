/**
 * The built-in tables as floats: the layout `wavetable.dsp` reads, and the renderer that fills it
 * from the recipes (`recipes.ts`). Pure: `scripts/build-wavetables.ts` writes the result to
 * `wavetables.f32`, which is committed, and a test renders it again and compares the bytes.
 *
 * One table is one soundfile part:
 *
 *   frame f (0 … 8; 8 repeats 7, so the read of frame k + 1 never needs a `min`)
 *     mip m (0 … 8): harmonics ≤ 256 / 2^m, one cycle of L_m cells and one guard cell (cell 0
 *     again, so the read of cell i + 1 never needs a `min` either)
 *
 *   offset(f, m) = f · FRAME_CELLS + MIP_AT[m]
 *
 * Every frame of a table is scaled by the same factor (its loudest frame at mip 0 peaks at 0.9), so a
 * table has no level jump across its frames or its mips.
 */
import { FRAMES, H_MAX, WAVETABLES, type Frame, type TableRecipe } from './recipes';

/** Frames stored a table: the eight, and the last again (the guard frame). */
export const STORED_FRAMES = FRAMES + 1;
/** Mips a frame: m keeps harmonics ≤ 256 / 2^m (256 … 1). */
export const MIPS = 9;
/** The harmonics mip m keeps. */
export const mipHarmonics = (m: number) => H_MAX >> m;
/**
 * Mip m's cycle length: 8 cells per harmonic at least (linear reads' images ≈ −36 dB of the harmonic),
 * 512 at least: a table whose top harmonics are as loud as its first (Drawbars, a narrow Pulse) then
 * reads at 16 × or more where it uses mips 2 … 8, and its images stay under −60 dB (measured).
 */
export const mipLength = (m: number) => Math.max(512, 8 * mipHarmonics(m));
/** Where mip m starts in a frame. */
export const MIP_AT: readonly number[] = Object.freeze(
  Array.from({ length: MIPS }, (_, m) => Array.from({ length: m }, (__, j) => mipLength(j) + 1).reduce((a, b) => a + b, 0)),
);
/** A frame's cells: every mip's cycle and its guard cell. */
export const FRAME_CELLS = MIP_AT[MIPS - 1] + mipLength(MIPS - 1) + 1;
/** A table's cells (one soundfile part). */
export const TABLE_FLOATS = STORED_FRAMES * FRAME_CELLS;
/** Where a frame's mip starts in its table. */
export const cellAt = (frame: number, mip: number) => frame * FRAME_CELLS + MIP_AT[mip];
/** The loudest frame's peak at mip 0. */
export const PEAK = 0.9;

/** One cycle of a frame, harmonics ≤ `top`, `length` cells, in double precision. */
export function renderCycle(f: Frame, top: number, length: number): Float64Array {
  const out = new Float64Array(length);
  for (let h = 1; h <= top; h += 1) {
    const a = f.amp[h];
    if (!a) continue;
    const w = (2 * Math.PI * h) / length;
    const p = f.phase[h];
    for (let n = 0; n < length; n += 1) out[n] += a * Math.sin(w * n + p);
  }
  return out;
}

/** A table's floats, in the layout above. */
export function renderTable(recipe: TableRecipe): Float32Array {
  const frames = Array.from({ length: FRAMES }, (_, k) => recipe.frame(k / (FRAMES - 1)));
  const cycles = frames.map((f) => Array.from({ length: MIPS }, (_, m) => renderCycle(f, mipHarmonics(m), mipLength(m))));
  const peak = Math.max(...cycles.map((mips) => mips[0].reduce((top, x) => Math.max(top, Math.abs(x)), 0)));
  const scale = peak > 0 ? PEAK / peak : 0;
  const out = new Float32Array(TABLE_FLOATS);
  for (let f = 0; f < STORED_FRAMES; f += 1) {
    const mips = cycles[Math.min(f, FRAMES - 1)];
    for (let m = 0; m < MIPS; m += 1) {
      const cycle = mips[m];
      const at = cellAt(f, m);
      for (let n = 0; n < cycle.length; n += 1) out[at + n] = cycle[n] * scale;
      out[at + cycle.length] = cycle[0] * scale;
    }
  }
  return out;
}

/** Every built-in table, one after the other, in `WAVETABLES`' order. */
export function renderAll(recipes: readonly TableRecipe[] = WAVETABLES): Float32Array {
  const out = new Float32Array(recipes.length * TABLE_FLOATS);
  recipes.forEach((recipe, i) => out.set(renderTable(recipe), i * TABLE_FLOATS));
  return out;
}

/** FNV-1a over a table's bytes, as hex: what the committed manifest pins. */
export function tableHash(floats: Float32Array): string {
  const bytes = new Uint8Array(floats.buffer, floats.byteOffset, floats.byteLength);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) h = Math.imul(h ^ bytes[i], 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}
