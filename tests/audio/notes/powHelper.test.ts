/**
 * The compiled DSP's `pow`: the wasm helper bound in place of the JavaScript import must return the
 * very float `Math.pow` returned, for the whole exponents it multiplies out and for all the others.
 */
import { describe, expect, it } from 'vitest';
import FAUST_WORKLET_RUNTIME from '../../../src/audio/modules/engines/faust/generated/_runtime.js';
import { powf } from '../../../src/audio/modules/engines/faust/powHelper';

/** What the DSP got before: JavaScript's pow on the two floats, rounded back to a float. */
const reference = (x: number, y: number) => Math.fround(Math.pow(Math.fround(x), Math.fround(y)));

const EDGES = [
  0, -0, 1, -1, 2, -2, 0.5, 0.1, -0.1, 1e-45, -1e-45, 1.17549435e-38, 1e-30, 1e-20, 1e-10, 1e10, 1e19, 1e20, -1e20,
  3.4028234663852886e38, -3.4028234663852886e38, Infinity, -Infinity, NaN,
];

/** Floats across the whole range, both signs, from a fixed seed. */
function floats(count: number): number[] {
  let s = 12345;
  const next = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  return Array.from({ length: count }, () => Math.fround((next() * 2 - 1) * 2 ** Math.round(next() * 80 - 40)));
}

describe('the pow helper', () => {
  it.each([2, 3, 4])('gives the float Math.pow gave for a whole exponent of %i', (y) => {
    const different = [...EDGES, ...floats(200_000)].filter((x) => !Object.is(powf(x, y), reference(x, y)));
    expect(different).toEqual([]);
  });

  it('hands every other exponent to Math.pow', () => {
    for (const y of [0, 1, 0.5, 2.5, -1, -2, 5, 1 / 12, NaN, Infinity]) {
      for (const x of [...EDGES, ...floats(200)]) expect(Object.is(powf(x, y), reference(x, y))).toBe(true);
    }
  });

  it('is what the shared runtime binds for the DSP', () => {
    expect(FAUST_WORKLET_RUNTIME).toContain('_powf: __psWorklet.powf,');
    expect(FAUST_WORKLET_RUNTIME).not.toContain('_powf: Math.pow,');
  });
});
