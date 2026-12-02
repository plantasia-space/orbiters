// @vitest-environment node
/**
 * The Spiral never runs away: white noise into Feedback 95 % at every Shift near the
 * pair's band edges (0, 0 after a sweep, ±0.01, ±1 Hz) and at its ends (±5 000 Hz), Time 1 ms and 1 s,
 * at 48 and 96 kHz. Every sample stays finite and the last tenth's peak stays within 2× the first's,
 * far under the fault guard. Without the loop's band limit (10 Hz forward, 0.45·SR back) it grew from
 * 0.33 to 4e25 in 40 s near Shift 0. Its own file, so it runs beside the other tests.
 *
 * One minute per case by default (the runaway took 40 s to show); the spec's full ten minutes with
 * `FS_LOOP_MINUTES=10 npx vitest run tests/audio/modules/frequencyShifter/frequencyShifterLoop.test.ts`
 * (32 cases, ~7 min on an M1 Max; passed 2026-10-06).
 */
import { describe, it, expect, beforeAll } from 'vitest';

import SHIFTER from '../../../../src/audio/modules/engines/faust/generated/frequencyShifter.js';
import { artifactWasm, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { BLOCK, allFinite, noise, unitOf } from './shifterHarness';

let unit: Awaited<ReturnType<typeof unitOf>>;
beforeAll(async () => {
  unit = await unitOf(await WebAssembly.compile(Buffer.from(await artifactWasm(SHIFTER as FaustArtifact), 'base64')), SHIFTER as FaustArtifact);
});

const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
/** 'swept': from +5 000 Hz down to 0 over the first 2 s, then held at 0. */
const SHIFTS = [0, 'swept', 0.01, -0.01, 1, -1, 5000, -5000] as const;
const SECONDS = 60 * Math.max(1, Number(process.env.FS_LOOP_MINUTES) || 1);
/** Ten windows: the first's peak against the last's. */
const WINDOW = SECONDS / 10;

describe('the Spiral at Feedback 95 %', () => {
  it.each([
    [48000, 1], [48000, 1000], [96000, 1], [96000, 1000],
  ])(`at %i Hz, Time %i ms: ${SECONDS / 60} minute(s) of white noise stay finite and never grow, at every Shift`, async (sampleRate, timeMs) => {
    const chunks = [noise(sampleRate, 0.5, 21), noise(sampleRate, 0.5, 22), noise(sampleRate, 0.5, 23)];
    for (const shift of SHIFTS) {
      const u = await unit({ mix: 100, feedback: 95, timeMs, shift: shift === 'swept' ? 5000 : shift }, sampleRate);
      const peaks: number[] = [];
      let window = 0;
      for (let s = 0; s < SECONDS; s++) {
        let l: Float32Array;
        let r: Float32Array;
        if (shift === 'swept' && s < 2) {
          // Block by block, as an axis writes it.
          const outL = new Float32Array(sampleRate);
          const outR = new Float32Array(sampleRate);
          for (let start = 0; start < sampleRate; start += BLOCK) {
            u.set('shift', 5000 * (1 - Math.min(1, (s * sampleRate + start) / (2 * sampleRate))));
            const [bl, br] = u.render(chunks[s % 3].subarray(start, start + BLOCK), chunks[(s + 1) % 3].subarray(start, start + BLOCK));
            outL.set(bl, start);
            outR.set(br, start);
          }
          [l, r] = [outL, outR];
        } else {
          [l, r] = u.render(chunks[s % 3], chunks[(s + 1) % 3]);
        }
        expect(allFinite(l, r), `Shift ${shift}, second ${s}`).toBe(true);
        window = Math.max(window, peak(l), peak(r));
        if (s % WINDOW === WINDOW - 1) {
          peaks.push(window);
          window = 0;
        }
      }
      expect(peaks[9] / peaks[0], `Shift ${shift}`).toBeLessThan(2);
      expect(Math.max(...peaks), `Shift ${shift}`).toBeLessThan(8);
    }
  }, 900_000);
});
