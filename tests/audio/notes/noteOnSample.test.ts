// @vitest-environment node
/**
 * A note lands on its sample.
 *
 * FAUST reads a control once per `compute()`. The worklet runtime splits the block at every timed
 * message, so a gate edge posted for frame F is heard at F, not at the next block. That behaviour
 * lives in @grame/faustwasm's generated runtime, which `npm run faust:build` recaptures from
 * whatever version is installed — hence the exact pin, and this test against the committed output.
 */
import pkg from '../../../package.json';
import installed from '@grame/faustwasm/package.json';
import { describe, it, expect } from 'vitest';

import noteTest from '../../../src/audio/modules/engines/faust/generated/noteTest.js';
import { BLOCK, createOfflineWorklet, firstSound } from './offlineWorklet';

const lane = (name: string, index: number) => `/noteTest/lanes/${name}${index}`;

function strike(worklet: ReturnType<typeof createOfflineWorklet>, index: number, key: number, frame: number) {
  worklet.post({ type: 'param', data: { path: lane('key', index), value: key }, frame });
  worklet.post({ type: 'param', data: { path: lane('vel', index), value: 100 }, frame });
  worklet.post({ type: 'param', data: { path: lane('gate', index), value: 1 }, frame });
}

describe('a note on its sample', () => {
  it.each([
    ['mid-block', 3 * BLOCK + 37],
    ['on a block edge', 4 * BLOCK],
    ['on the last frame of a block', 5 * BLOCK - 1],
  ])('sounds from the frame it was posted for (%s)', (_, frame) => {
    const worklet = createOfflineWorklet(noteTest);
    strike(worklet, 0, 69, frame);
    const [left, right] = worklet.render(8 * BLOCK);
    expect(firstSound(left)).toBe(frame);
    expect(firstSound(right)).toBe(frame);
  });

  it('times each note of a chord on its own sample', () => {
    const frames = [300, 301, 555];
    const render = (count: number) => {
      const worklet = createOfflineWorklet(noteTest);
      frames.slice(0, count).forEach((frame, index) => strike(worklet, index, 60 + 4 * index, frame));
      return worklet.render(8 * BLOCK)[0];
    };
    // Each note's onset is where the chord with it first differs from the chord without it.
    for (let count = 1; count <= frames.length; count += 1) {
      const without = render(count - 1);
      const withIt = render(count);
      const diff = withIt.map((sample, i) => sample - without[i]);
      expect(firstSound(diff)).toBe(frames[count - 1]);
    }
  });

  it('starts the release on the note-off frame', () => {
    const off = 2000;
    const render = (withOff: boolean) => {
      const worklet = createOfflineWorklet(noteTest);
      strike(worklet, 0, 57, 0);
      if (withOff) worklet.post({ type: 'param', data: { path: lane('gate', 0), value: 0 }, frame: off });
      return worklet.render(24 * BLOCK)[0];
    };
    const held = render(false);
    const released = render(true);
    expect(firstSound(released.map((sample, i) => sample - held[i]))).toBe(off);
  });

  it('runs on the exact faustwasm version it was captured from', () => {
    const pinned = pkg.devDependencies['@grame/faustwasm'];
    expect(pinned, 'a range would let a clean install recapture a different runtime').toMatch(/^\d+\.\d+\.\d+$/);
    expect(installed.version).toBe(pinned);
  });
});
