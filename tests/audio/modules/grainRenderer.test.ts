// @vitest-environment node
// Granular's grain renderer, as it runs inside the time-stretch worklet: it reads the engine's PCM
// without copying or changing it, costs nothing at 0 %, repeats itself, and keeps to its budget.
import { describe, it, expect } from 'vitest';
import engineSource from '../../../src/audio/playback/vendor/signalsmithStretchEngine.js';
import { GrainRenderer, type GrainEvent } from '../../../src/audio/modules/instruments/granular/v1/grainRenderer';
import { GRAIN_POOL, OVERLAP_CAP, grainEdits } from '../../../src/audio/modules/instruments/granular/v1/overlay';
import { installEngineOverlays } from '../../../src/audio/playback/stretchOverlay';

const RATE = 48000;
const BLOCK = 128;

function ramp(frames = RATE * 4) {
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    left[i] = Math.sin(i * 0.01);
    right[i] = Math.cos(i * 0.013);
  }
  return [[left, right]];
}

function block(value = 0) {
  return [new Float32Array(BLOCK).fill(value), new Float32Array(BLOCK).fill(value)];
}

/** Renders `blocks` quanta from `startSec` at the transport's rate; returns the outputs and events. */
function run(renderer: GrainRenderer, pcm: Float32Array[][], blocks: number, { startSec = 1, rate = 1, dry = 0 } = {}) {
  const outputs: Float32Array[][] = [];
  for (let i = 0; i < blocks; i += 1) {
    const output = block(dry);
    renderer.process(output, pcm, startSec + (i * BLOCK * rate) / RATE, true, rate, i * BLOCK / RATE);
    outputs.push(output);
  }
  return outputs;
}

function renderer(settings = {}) {
  const events: GrainEvent[] = [];
  const r = new GrainRenderer(RATE, (batch) => events.push(...batch), GRAIN_POOL, OVERLAP_CAP);
  r.setParams(settings);
  return { r, events };
}

describe('the grain renderer', () => {
  it('at 0 % leaves the player\'s output untouched and spawns nothing', () => {
    const { r, events } = renderer({ mix: 0 });
    const [output] = run(r, ramp(), 1, { dry: 0.5 });
    expect(output[0].every((sample) => sample === 0.5)).toBe(true);
    expect(events).toEqual([]);
  });

  it('crossfades the player into the grains and never changes the PCM', () => {
    const pcm = ramp();
    const copy = Float32Array.from(pcm[0][0]);
    const { r, events } = renderer({ mix: 1 });
    const outputs = run(r, pcm, 400, { dry: 1 });
    // Settled at 100 %, none of the player's constant 1 is left.
    const tail = outputs[outputs.length - 1][0];
    expect(Math.max(...tail.map((sample) => Math.abs(sample - 1)))).toBeGreaterThan(0.05);
    expect(events.length).toBeGreaterThan(0);
    expect(pcm[0][0]).toEqual(copy);
  });

  it('is seeded: the same values make the same cloud, and a reset starts it over', () => {
    const a = renderer({ mix: 1, spraySec: 0.2, reverse: 0.5, spread: 1 });
    const b = renderer({ mix: 1, spraySec: 0.2, reverse: 0.5, spread: 1 });
    const pcm = ramp();
    const first = run(a.r, pcm, 200);
    expect(run(b.r, pcm, 200)).toEqual(first);
    a.r.reset();
    a.events.length = 0;
    run(a.r, pcm, 200);
    expect(a.events.map((event) => event.positionSec)).toEqual(b.events.map((event) => event.positionSec));
  });

  it('a reversed grain at the track\'s end never reads past it', () => {
    const { r } = renderer({ mix: 1, reverse: 1, hold: 1, position: 1, spraySec: 0 });
    const outputs = run(r, ramp(RATE / 2), 50);
    expect(outputs.every((output) => output.every((channel) => channel.every(Number.isFinite)))).toBe(true);
  });

  it('a grain pitched up or reversed near an end still ends on its envelope, never cut', () => {
    for (const settings of [{ semitones: 24, reverse: 0 }, { semitones: 12, reverse: 1 }]) {
      const { r } = renderer({ mix: 1, hold: 1, position: 1, spraySec: 0, sizeSec: 0.2, ...settings });
      let cut = false;
      for (let block = 0; block < 400; block += 1) {
        const before = r.live.slice(0, r.liveCount).map((grain) => [grain, grain.age] as const);
        r.process([new Float32Array(128), new Float32Array(128)], ramp(RATE), 1, true, 1, block * 128 / RATE);
        for (const [grain, age] of before) {
          if (!r.live.slice(0, r.liveCount).includes(grain) && age + 128 < grain.duration) cut = true;
        }
      }
      expect(cut).toBe(false);
    }
  });

  it('a loop wrap in Hold lets the grains sound on and the travelling pointer keep going', () => {
    const { r } = renderer({ mix: 1, hold: 1, position: 0.25, seek: 0.5 });
    run(r, ramp(), 100, { startSec: 2 });
    const live = r.liveCount;
    const pointer = r.pointerSec;
    run(r, ramp(), 1, { startSec: 0.5 }); // the transport wraps its loop
    expect(r.liveCount).toBeGreaterThanOrEqual(live);
    expect(r.pointerSec).toBeGreaterThan(pointer);
  });

  it('a seek or a loop wrap starts the random sequence over', () => {
    const { r, events } = renderer({ mix: 1, spraySec: 0.3 });
    const pcm = ramp();
    run(r, pcm, 50, { startSec: 1 });
    const firstSpawn = events[0].positionSec - 1;
    events.length = 0;
    run(r, pcm, 1, { startSec: 3 }); // a jump of two seconds
    expect(events[0].positionSec - 3).toBeCloseTo(firstSpawn, 3);
  });

  it('caps the overlap at 6 and never sounds more than the pool', () => {
    const { r, events } = renderer({ mix: 1, density: 80, sizeSec: 0.5 });
    run(r, ramp(), Math.round(RATE / BLOCK) * 2);
    // Two seconds at 80 /s × 500 ms: the cap lowers density to 6 / 0.5 = 12 /s.
    expect(events.length).toBeGreaterThanOrEqual(23);
    expect(events.length).toBeLessThanOrEqual(25);
    expect(r.liveCount).toBeLessThanOrEqual(OVERLAP_CAP + 1);
    const stress = renderer({ mix: 1, density: 80, sizeSec: 0.02 });
    stress.r.overlapCap = 1000;
    stress.r.setParams({ sizeSec: 0.5 });
    run(stress.r, ramp(), 200);
    expect(stress.r.liveCount).toBeLessThanOrEqual(GRAIN_POOL);
  });

  it('pans at constant power per channel: the centre plays both sides at unity', () => {
    const { r } = renderer({ mix: 1, spread: 1 });
    run(r, ramp(), 60);
    for (let i = 0; i < r.liveCount; i += 1) {
      const grain = r.live[i];
      const peak = 1 / Math.sqrt(Math.max(1, 12 * 0.12));
      expect(grain.gainLeft ** 2 + grain.gainRight ** 2).toBeCloseTo(2 * peak * peak, 6);
    }
    const centre = renderer({ mix: 1, spread: 0 });
    run(centre.r, ramp(), 10);
    expect(centre.r.live[0].gainLeft).toBeCloseTo(centre.r.live[0].gainRight, 9);
  });

  it('Follow reads at the playhead; Hold at Position while the track plays on', () => {
    const follow = renderer({ mix: 1, spraySec: 0 });
    run(follow.r, ramp(), 1, { startSec: 2 });
    expect(follow.events[0].positionSec).toBeCloseTo(2, 2);
    const hold = renderer({ mix: 1, spraySec: 0, hold: 1, position: 0.25 });
    run(hold.r, ramp(), 1, { startSec: 2 });
    expect(hold.events[0].positionSec).toBeCloseTo(1, 2); // 25 % of a 4 s track
  });

  it('Seek adds to the rate the pointer rides: the transport\'s in Follow, none in Hold', () => {
    const follow = renderer({ mix: 1, spraySec: 0, seek: 1, density: 2, sizeSec: 0.05 });
    run(follow.r, ramp(RATE * 8), Math.round(RATE / BLOCK), { startSec: 1, rate: 1 });
    // One second at transport 1 + seek 1: the pointer is two seconds on, the playhead one.
    expect(follow.r.pointerSec).toBeCloseTo(3, 1);
    const hold = renderer({ mix: 1, spraySec: 0, hold: 1, position: 0.5, seek: -0.5 });
    run(hold.r, ramp(), Math.round(RATE / BLOCK), { startSec: 1 });
    expect(hold.r.pointerSec).toBeCloseTo(1.5, 1);
  });

  it('paused, the grains stop and the player is left as it is', () => {
    const { r } = renderer({ mix: 1 });
    run(r, ramp(), 20);
    const output = block(0.25);
    r.process(output, ramp(), 1, false, 1, 0);
    expect(r.liveCount).toBe(0);
    expect(output[0][0]).toBe(0.25);
  });
});

describe('the grain overlay', () => {
  it('installs into the unchanged vendor source', () => {
    const source = installEngineOverlays(engineSource, { Granular: grainEdits() });
    expect(source).toContain('const GrainRendererImpl = class');
    expect(source).toContain('this.grains = new GrainRendererImpl(sampleRate');
    expect(source).toContain('setGrainParams: params =>');
    expect(source).toContain('this.grains.process(outputList[0], this.audioBuffers, grainPlayheadSec');
    expect(source).toContain("if (id == 'grains')");
  });

  it('ships a class that stands alone: its source text builds a working renderer', () => {
    // eslint-disable-next-line no-new-func
    const Standalone = new Function(`return ${GrainRenderer.toString()};`)() as typeof GrainRenderer;
    const events: GrainEvent[] = [];
    const r = new Standalone(RATE, (batch: GrainEvent[]) => events.push(...batch), GRAIN_POOL, OVERLAP_CAP);
    r.setParams({ mix: 1 });
    run(r, ramp(), 50);
    expect(events.length).toBeGreaterThan(0);
  });
});
