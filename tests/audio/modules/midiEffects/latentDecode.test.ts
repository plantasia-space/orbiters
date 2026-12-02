// @vitest-environment node
/**
 * The Latent Generator's decoding (the training repo's, ported): made-up model outputs in, the loop out.
 * The same spot plays the same loop; Temperature 0 % is the most likely loop; a hold never follows a
 * rest; the drums' threshold follows Density, and above 50 % hits are drawn against the field.
 */
import { describe, it, expect } from 'vitest';
import {
  HOLD, REST, decodeDrums, decodeMelody, decodeTokens, densityThreshold, isMinorMask, latentZ, lineVelocities, melodyTemperature,
  quantizeAxis, seedOf, tokenKey, tokenNotes,
} from '../../../../src/audio/modules/midi-effects/latentGenerator/v1/decode';
import { scaleMask } from '../../../../src/sync/tonality';
import { snap } from '../../../../src/audio/notes/noteMath';

const STEPS = 32;
const LANES = 9;
const BINS = 8;

/** Onsets: a kick every beat (0.95), a ghost snare everywhere (0.3); bins peaked at 5 (velocity) and 4 (timing). */
function drums() {
  const onset = new Float32Array(STEPS * LANES);
  const velocity = new Float32Array(STEPS * LANES * BINS);
  const offset = new Float32Array(STEPS * LANES * BINS);
  for (let s = 0; s < STEPS; s += 1) {
    onset[s * LANES] = s % 4 === 0 ? 0.95 : 0.05;
    onset[s * LANES + 1] = 0.3;
    for (let c = 0; c < LANES; c += 1) {
      for (let b = 0; b < BINS; b += 1) {
        velocity[(s * LANES + c) * BINS + b] = b === 5 ? 0.65 : 0.05;
        offset[(s * LANES + c) * BINS + b] = b === 4 ? 0.65 : 0.05;
      }
    }
  }
  return { onset, velocity, offset, steps: STEPS, classes: LANES, bins: BINS };
}

describe('Latent decoding · position and seed', () => {
  it('quantizes the axes to 1/256 of the range and scales them to ±2.5 σ', () => {
    expect([-100, -50, 0, 33.3, 100, 140].map(quantizeAxis)).toEqual([-128, -64, 0, 43, 128, 128]);
    expect(Array.from(latentZ([128, -64], 3))).toEqual([2.5, -1.25, 0]);
  });

  it('seeds by text, the same everywhere', () => {
    expect(seedOf('model:builtin/a/b|0,0,0|1')).toBe(seedOf('model:builtin/a/b|0,0,0|1'));
    expect(seedOf('model:builtin/a/b|0,0,0|1')).not.toBe(seedOf('model:builtin/a/b|0,0,0|2'));
  });
});

describe('Latent decoding · drums', () => {
  it('plays the model\'s own hits up to 50 %: onset at least 0.5 at Density 0, the most likely velocity', () => {
    const hits = decodeDrums(drums(), {}, { temperature: 50, density: 0, variation: 1 }, 1);
    expect(hits.map(([s, lane]) => [s, lane])).toEqual(Array.from({ length: 8 }, (_, i) => [i * 4, 0]));
    // Velocity bin 5 → (5.5 / 8) × 127; timing bin 4 → +1/16 of a step.
    expect(hits[0]).toEqual([0, 0, 87, 0.063]);
  });

  it('follows Density: 0.1 at +100 %, 0.9 at −100 %', () => {
    expect([100, 0, -100].map(densityThreshold)).toEqual([0.09999999999999998, 0.5, 0.9]);
    const busy = decodeDrums(drums(), {}, { temperature: 0, density: 100, variation: 1 }, 1);
    expect(busy.filter(([, lane]) => lane === 1)).toHaveLength(STEPS); // the ghost snare
    expect(decodeDrums(drums(), {}, { temperature: 0, density: -100, variation: 1 }, 1)).toHaveLength(8);
  });

  it('draws the timing in towards the grid below 50 %: straight at 0 %', () => {
    expect(decodeDrums(drums(), {}, { temperature: 0, density: 0, variation: 1 }, 1)[0][3]).toBe(0);
    expect(decodeDrums(drums(), {}, { temperature: 25, density: 0, variation: 1 }, 1)[0][3]).toBe(0.031);
  });

  it('above 50 % draws hits against the field it ships, the same for the same seed, and Variation shifts it', () => {
    const field = Array.from({ length: STEPS }, () => Array.from({ length: LANES }, () => 0.2));
    const decoding = { onset: { variation: 'sample', sample: { field } } };
    const loose = decodeDrums(drums(), decoding, { temperature: 100, density: 0, variation: 1 }, 7);
    // Every snare (0.3) beats the field (0.2): the ghost notes play.
    expect(loose.filter(([, lane]) => lane === 1)).toHaveLength(STEPS);
    expect(decodeDrums(drums(), decoding, { temperature: 100, density: 0, variation: 1 }, 7)).toEqual(loose);
    expect(decodeDrums(drums(), decoding, { temperature: 100, density: 0, variation: 2 }, 7)).not.toEqual(loose);
    for (const [, , v, off] of loose) {
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(127);
      expect(Math.abs(off)).toBeLessThanOrEqual(0.5);
    }
  });
});

describe('Latent decoding · melody', () => {
  const VOCAB = 86;
  /** Every step: rest most likely, then hold, then a token per step. */
  function probs(top: (s: number) => number) {
    const p = new Float32Array(STEPS * VOCAB).fill(0.001);
    for (let s = 0; s < STEPS; s += 1) p[s * VOCAB + top(s)] = 0.9;
    return p;
  }

  it('takes the most likely token at Temperature 0, never a hold after a rest or at step 0', () => {
    const p = probs((s) => (s % 2 ? HOLD : 2 + s));
    const tokens = decodeTokens(p, STEPS, VOCAB, 0, 1);
    expect(tokens[0]).toBe(2);
    expect(tokens[1]).toBe(HOLD);
    const rests = decodeTokens(probs((s) => (s % 2 ? HOLD : REST)), STEPS, VOCAB, 0, 1);
    for (let s = 0; s < STEPS; s += 1) if (s === 0 || rests[s - 1] === REST) expect(rests[s]).not.toBe(HOLD);
  });

  it('maps Temperature to the sampling temperature: 50 % is the tuned 0.8', () => {
    expect([0, 50, 100].map((t) => melodyTemperature(t))).toEqual([0, 0.8, 1.6]);
  });

  it('turns tokens into notes that last until the next token that isn\'t a hold', () => {
    expect(tokenNotes([2, HOLD, HOLD, REST, 5, 6, HOLD])).toEqual([[0, 3, 2], [4, 1, 5], [5, 2, 6]]);
  });

  it('decodes the same notes for the same seed, velocities from the accent profile', () => {
    const p = probs((s) => (s % 4 ? HOLD : 2 + s));
    const decoding = { temperature: 0.8, velocity: { accent_profile_16th: Array.from({ length: 16 }, (_, i) => (i % 4 ? 0.6 : 1)) } };
    const a = decodeMelody(p, STEPS, VOCAB, decoding, { temperature: 50, accent: 100 }, 9);
    expect(decodeMelody(p, STEPS, VOCAB, decoding, { temperature: 50, accent: 100 }, 9)).toEqual(a);
    const flat = decodeMelody(p, STEPS, VOCAB, decoding, { temperature: 0, accent: 0 }, 9);
    expect(flat.every(([, , , v]) => v === 92)).toBe(true);
  });

  it('accents the downbeats (accent 100 %) within 30 … 127', () => {
    const v = lineVelocities([[0, 4], [1, 1]], [1, 0.5], 100, 3);
    expect(v[0]).toBeGreaterThan(v[1]);
    for (const x of v) expect(x).toBeGreaterThanOrEqual(30);
  });

  it('keys a token on the major or natural-minor template from C3 + root, then onto the scale', () => {
    // Octave 0, degree 2 (the third), natural: E3 in C major, E♭3 in C minor.
    const third = 2 + 2 * 3 + 1;
    expect(tokenKey(third, 0, false, 0)).toBe(52);
    expect(tokenKey(third, 0, true, 0)).toBe(51);
    // In D, an octave up.
    expect(tokenKey(third, 2, false, 1)).toBe(66);
    // A pentatonic Orbiter: the fourth (F) moves to the scale note below (E).
    const fourth = 2 + 3 * 3 + 1;
    const mask = scaleMask('majorPentatonic');
    expect(tokenKey(fourth, 0, false, 0, (k) => snap('down', 0, mask, k).key)).toBe(52);
    expect(isMinorMask(scaleMask('minor'))).toBe(true);
    expect(isMinorMask(scaleMask('major'))).toBe(false);
  });
});
