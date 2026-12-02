/**
 * What each visual module costs to draw next to the others: a weight relative to one reference module
 * (Lo-fi = 1), from `dev/visual-weights` (one module alone at its defaults, fully shown, on the stand-in
 * world at 1280 × 720, milliseconds a frame over the bare stage). A comparison between modules, not a
 * load: what the visuals take on this device is read live (`visualLoad`).
 *
 * Machine-dependent in absolute terms, stable in proportion: on the computer the table was measured on,
 * the reference adds about 0.05 ms a frame and the heaviest about 0.2 ms. A module that adds less than
 * the measure can tell from nothing (under 0.01 ms) weighs 0.
 */
export const REFERENCE_MODULE = 'ps.loFi';

const WEIGHTS: Readonly<Record<string, number>> = Object.freeze({
  // Moves or recolours what the scene already draws: nothing more to draw.
  'ps.ring': 0,
  'ps.lens': 0,
  // A few small shapes.
  'ps.grainDisk': 0,
  'ps.glow': 0.3,
  // The frame drawn back through a shader, once.
  'ps.loFi': 1,
  // The same, reading the frame many times a pixel.
  'ps.blur': 4,
});

/** A module's weight; null for one that was never measured. */
export const visualWeight = (moduleId: string): number | null => WEIGHTS[moduleId] ?? null;

/** The heaviest weight in the table: what a bar is drawn against. */
export const HEAVIEST_VISUAL = Math.max(...Object.values(WEIGHTS));

/** Every module id that has a weight: the test that no module is left out reads this. */
export const weighedVisualModules = (): readonly string[] => Object.keys(WEIGHTS);
