import { describe, expect, it } from 'vitest';

import { LOAD_FULL, LOAD_STEPS, loadStep } from '../../src/audio/modules/loadSteps';
import { FRAME_BUDGET_MS, FRAME_MS_STEPS, SHARE_STEPS, createFrameSampler, frameLoad, shareLoad } from '../../src/visual/visualLoad';

/** `count` frames of `frameMs`, one after the other from `from`; returns the time of the last. */
function draw(sampler: ReturnType<typeof createFrameSampler>, frameMs: number, count: number, from = 0): number {
  let now = from;
  for (let i = 0; i < count; i += 1) {
    now += frameMs;
    sampler.push(frameMs, now);
  }
  return now;
}

describe('visual load', () => {
  it('has a threshold for every step of the sound, in order', () => {
    for (const steps of [SHARE_STEPS, FRAME_MS_STEPS]) {
      expect(steps).toHaveLength(LOAD_STEPS.length);
      expect([...steps]).toEqual([...steps].sort((a, b) => a - b));
    }
  });

  it('puts the share of a frame on the same steps as the sound', () => {
    expect(loadStep(shareLoad(0.1))).toBe('light');
    expect(loadStep(shareLoad(0.5))).toBe('medium');
    expect(loadStep(shareLoad(0.8))).toBe('heavy');
    expect(loadStep(shareLoad(1.2))).toBe('tooHeavy');
    SHARE_STEPS.forEach((share, i) => expect(shareLoad(share)).toBeCloseTo(LOAD_STEPS[i].from));
    // It rises with the work, from the first module on.
    expect(shareLoad(0.2)).toBeGreaterThan(shareLoad(0.1));
  });

  it('puts the time between frames on the same steps as the sound', () => {
    expect(loadStep(frameLoad(1000 / 120))).toBe('light');
    expect(loadStep(frameLoad(1000 / 60))).toBe('light');
    expect(loadStep(frameLoad(1000 / 45))).toBe('medium');
    expect(loadStep(frameLoad(1000 / 35))).toBe('heavy');
    expect(loadStep(frameLoad(1000 / 30))).toBe('tooHeavy');
    FRAME_MS_STEPS.forEach((ms, i) => expect(frameLoad(ms)).toBeCloseTo(LOAD_STEPS[i].from));
  });

  it('keeps heavier comparing as heavier past full', () => {
    expect(frameLoad(60)).toBeGreaterThan(frameLoad(40));
    expect(frameLoad(40)).toBeGreaterThan(LOAD_FULL);
  });

  it('says nothing until it has seen enough frames', () => {
    const sampler = createFrameSampler();
    const now = draw(sampler, 16, 10);
    expect(sampler.read(now)).toBeNull();
    expect(sampler.read(draw(sampler, 16, 40, now))).not.toBeNull();
  });

  it('reads the share of a frame from the timed frames, the middle one', () => {
    const sampler = createFrameSampler();
    const now = draw(sampler, 1000 / 60, 120);
    // Frames are smooth and nothing is timed yet: the load is nothing, and it says so.
    expect(sampler.read(now)).toMatchObject({ fps: 60, workMs: null, share: null, total: 0, step: 'light' });

    for (const ms of [8, 8.5, 30, 8.2, 8.4]) sampler.draw(ms, 120, 45000);
    const reading = sampler.read(now)!;
    expect(reading.workMs).toBeCloseTo(8.4);
    expect(reading.share).toBeCloseTo(8.4 / FRAME_BUDGET_MS);
    expect(reading.step).toBe('medium');
    expect(reading).toMatchObject({ calls: 120, triangles: 45000 });
  });

  it('takes the heavier of the share and the dropped frames', () => {
    const sampler = createFrameSampler();
    const now = draw(sampler, 40, 100);
    sampler.draw(2, 10, 100);
    expect(sampler.read(now)?.step).toBe('tooHeavy');
  });

  it('reads the slow end of the frames, not the average', () => {
    const sampler = createFrameSampler();
    let now = 0;
    // One frame in five is slow: the average is smooth-ish, the eye is not.
    for (let i = 0; i < 100; i += 1) {
      const ms = i % 5 === 0 ? 40 : 16;
      now += ms;
      sampler.push(ms, now);
    }
    const reading = sampler.read(now);
    expect(reading?.slowFrameMs).toBeCloseTo(40);
    expect(reading?.step).toBe('tooHeavy');
  });

  it('forgets old frames: a scene that got lighter reads lighter', () => {
    const sampler = createFrameSampler();
    const now = draw(sampler, 16, 300, draw(sampler, 40, 300));
    expect(sampler.read(now)).toMatchObject({ step: 'light', fps: 63 });
  });

  it('skips the frame that carries no time', () => {
    const sampler = createFrameSampler();
    let now = draw(sampler, 16, 60);
    sampler.push(0, (now += 16));
    expect(sampler.read(now)).toMatchObject({ fps: 63 });
  });

  it('starts over after a pause nobody read through (a hidden tab)', () => {
    const sampler = createFrameSampler();
    let now = draw(sampler, 40, 100);
    sampler.draw(20, 1, 1);
    // A minute hidden: no frames and no reads. The frame that spans it is not a frame.
    sampler.push(500, (now += 60000));
    now = draw(sampler, 16, 60, now);
    expect(sampler.read(now)).toMatchObject({ step: 'light', workMs: null });
    expect(sampler.read(now)?.slowFrameMs).toBeCloseTo(16);
  });

  it('counts frames that keep arriving very slowly: a stall is not a pause', () => {
    const sampler = createFrameSampler();
    let now = draw(sampler, 16, 240);
    for (let i = 0; i < 40; i += 1) sampler.push(500, (now += 500));
    expect(sampler.read(now)).toMatchObject({ step: 'tooHeavy', slow: true });
  });

  it('says when the load is the frames arriving slowly, not the drawing', () => {
    const sampler = createFrameSampler();
    // A phone saving power: 30 frames a second, each cheap to draw.
    const now = draw(sampler, 1000 / 30, 100);
    sampler.draw(2, 10, 100);
    expect(sampler.read(now)).toMatchObject({ slow: true });
    const busy = createFrameSampler();
    const later = draw(busy, 1000 / 60, 100);
    busy.draw(14, 10, 100);
    expect(busy.read(later)).toMatchObject({ slow: false, step: 'heavy' });
  });

  it('drops the reading when the scene stops drawing, and starts over after', () => {
    const sampler = createFrameSampler();
    const now = draw(sampler, 40, 100);
    sampler.draw(12, 1, 1);
    expect(sampler.read(now + 2000)).toBeNull();
    // A few frames after the pause are not yet a reading, and what was read before it is gone.
    const later = draw(sampler, 16, 10, now + 2000);
    expect(sampler.read(later)).toBeNull();
    expect(sampler.read(draw(sampler, 16, 40, later))).toMatchObject({ step: 'light', workMs: null });
  });
});
