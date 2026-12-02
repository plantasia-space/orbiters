import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

import { createSceneCatalog, SCENE_CATALOG, sceneValues } from '../../src/visual/scene/catalog';
import { resolveSceneCost } from '../../src/visual/scene/cost';
import { createSceneRuntime, type SceneClock, type SceneDevice, type SceneSlot } from '../../src/visual/scene/runtime';
import type { SceneCanvas, SceneFrame, SceneGrain, SceneModuleDefinition } from '../../src/visual/scene/types';
import { validateSceneManifest } from '../../src/visual/modules/schema';
import grainDisk from '../../src/visual/modules/grainDisk/v1';

const grain = (time: number, extra: Partial<SceneGrain> = {}): SceneGrain => ({
  time, positionNorm: 0.25, durationSec: 0.1, pan: 0, pitch: 1, reversed: false, ...extra,
});

function frameOf(values: Partial<SceneFrame> = {}): SceneFrame {
  return {
    nowSec: 10, dtSec: 1 / 60, presence: 1, showing: true, audio: { level: 0, left: 0, right: 0 }, grains: [], audioNowSec: 100,
    scene: sceneValues(grainDisk, {}), device: {}, ...values,
  };
}

function canvasOf() {
  const overlay = new THREE.Group();
  const canvas: SceneCanvas = { overlay, element: () => null, bodyRadius: () => 2 };
  return { canvas, overlay };
}

const diskOf = (overlay: THREE.Group) => overlay.getObjectByName('sceneGrainDisk') as THREE.Group | undefined;
const births = (overlay: THREE.Group) => {
  const points = diskOf(overlay)!.children[0] as THREE.Points;
  return Array.from((points.geometry.getAttribute('aBirth') as THREE.BufferAttribute).array as Float32Array).filter((b) => b > -1e3);
};

describe('the grain disk scene module', () => {
  it('is a valid scene module, and the one the granular group offers', () => {
    expect(validateSceneManifest(grainDisk.manifest).ok).toBe(true);
    expect(SCENE_CATALOG.forGroup('granular')).toBe(grainDisk);
    const defaults = sceneValues(grainDisk, {});
    expect(defaults).toEqual({ amount: 70, reach: 1, linger: 2.4 });
  });

  it('lands each grain on the scene clock, with copies by Amount, and hides once the last speck fades', () => {
    const { canvas, overlay } = canvasOf();
    const effect = grainDisk.create(canvas, 'high');
    // Born 0.05 s ahead on the audio clock → 0.05 s ahead on the scene clock.
    effect.update(frameOf({ grains: [grain(100.05)] }));
    const landed = births(overlay);
    // At the designed Amount, fully present: 2 + 3 = 5 copies (the high cap).
    expect(landed).toHaveLength(5);
    expect(landed[0]).toBeCloseTo(10.05, 5);
    expect(diskOf(overlay)!.visible).toBe(true);
    expect(diskOf(overlay)!.scale.x).toBe(2);
    // Life = 0.1 s × Linger 2.4 (+ the copies' jitter): long gone two seconds later.
    effect.update(frameOf({ nowSec: 12 }));
    expect(diskOf(overlay)!.visible).toBe(false);
    effect.dispose();
    expect(diskOf(overlay)).toBeUndefined();
  });

  it('caps the copies by quality, and draws nothing at Amount 0 or without presence', () => {
    const mid = canvasOf();
    grainDisk.create(mid.canvas, 'mid').update(frameOf({ grains: [grain(100)] }));
    expect(births(mid.overlay)).toHaveLength(3);

    const none = canvasOf();
    const silent = grainDisk.create(none.canvas, 'high');
    silent.update(frameOf({ grains: [grain(100)], scene: { ...sceneValues(grainDisk, {}), amount: 0 } }));
    silent.update(frameOf({ grains: [grain(100)], presence: 0 }));
    expect(births(none.overlay)).toHaveLength(0);
    expect(diskOf(none.overlay)!.visible).toBe(false);
  });

  it('after a stalled frame keeps the newest grains within the pool, and skips the ones already faded', () => {
    const { canvas, overlay } = canvasOf();
    const effect = grainDisk.create(canvas, 'mid');
    // A grain long faded (born 10 s ago), then 64 one-second grains, 3 copies each, into a pool of 128.
    const burst = [grain(90), ...Array.from({ length: 64 }, (_, i) => grain(99 + i / 64, { durationSec: 1 }))];
    effect.update(frameOf({ grains: burst }));
    const landed = births(overlay);
    expect(landed).toHaveLength(128);
    // The newest 43 grains are in (the last only partly); the oldest of the burst and the faded one are not.
    expect(Math.min(...landed)).toBeGreaterThan(9.3);
    expect(Math.max(...landed)).toBeGreaterThan(9.98);
  });

  it('draws the same cloud from the same grains', () => {
    const one = canvasOf();
    const two = canvasOf();
    grainDisk.create(one.canvas, 'high').update(frameOf({ grains: [grain(100)] }));
    grainDisk.create(two.canvas, 'high').update(frameOf({ grains: [grain(100)] }));
    expect(births(one.overlay)).toEqual(births(two.overlay));
  });

  it('previews stand-in grains from the instrument\'s params, the same each time', () => {
    const a = frameOf({ audioNowSec: 3, dtSec: 0.5, device: { grainDensity: 12, grainSize: 200, mix: 50 } });
    grainDisk.preview!(a);
    const first = a.grains.map((g) => ({ ...g }));
    // 12 a second for half a second.
    expect(first).toHaveLength(6);
    expect(first[0].durationSec).toBeCloseTo(0.2);
    expect(a.presence).toBeCloseTo(0.5);
    const b = frameOf({ audioNowSec: 3, dtSec: 0.5, device: { grainDensity: 12, grainSize: 200, mix: 50 } });
    grainDisk.preview!(b);
    expect(b.grains).toEqual(first);
    // Density is capped for the card, and by the instrument's overlap cap (6 / 0.5 s = 12 a second).
    const dense = frameOf({ audioNowSec: 3, dtSec: 1, device: { grainDensity: 80 } });
    grainDisk.preview!(dense);
    expect(dense.grains.length).toBeLessThanOrEqual(30);
    const long = frameOf({ audioNowSec: 3, dtSec: 1, device: { grainDensity: 30, grainSize: 500 } });
    grainDisk.preview!(long);
    expect(long.grains).toHaveLength(12);
  });
});

describe('the scene runtime and grains', () => {
  function setup() {
    const callbacks = new Set<(clock: SceneClock) => void>();
    const frames = { addRenderCallback: vi.fn((cb) => callbacks.add(cb)), removeRenderCallback: vi.fn((cb) => callbacks.delete(cb)) };
    const canvas = { overlay: { name: 'world', visible: true, parent: null, add: vi.fn(), remove: vi.fn() }, element: () => null, bodyRadius: () => 1 } as SceneCanvas;
    const seen: { grains: readonly SceneGrain[]; audioNowSec: number }[] = [];
    const definition: SceneModuleDefinition = {
      manifest: { ...grainDisk.manifest, id: 'ps.diskRecorder' },
      create: () => ({ update: (frame) => { seen.push({ grains: [...frame.grains], audioNowSec: frame.audioNowSec }); }, dispose: () => {} }),
    };
    const state = { playing: true };
    const runtime = createSceneRuntime({
      frames, canvases: { world: canvas, moon: canvas, star: canvas }, catalog: createSceneCatalog([definition]),
      cost: () => resolveSceneCost('MID', false), playing: () => state.playing,
    });
    const reading = { nowSec: 50, grains: [grain(50.02)] };
    const tap = { read: vi.fn(() => reading), dispose: vi.fn() };
    const devices = new Map<string, SceneDevice>([['g', { params: { mix: 75 } }]]);
    const source = { device: (slotId: string) => devices.get(slotId), grainTap: vi.fn(() => tap) };
    const tick = () => { for (const cb of [...callbacks]) cb({ nowSec: 1, dtSec: 0.1 }); };
    const slot: SceneSlot = { slotId: 'world.I.visual.1', on: true, moduleId: 'ps.diskRecorder', moduleVersion: '1.0.0', params: {}, link: 'g' };
    return { runtime, source, tap, seen, state, tick, slot };
  }

  it('hands a linked module the grains its instrument was born with since the last frame, and none while stopped', () => {
    const h = setup();
    h.runtime.setScenes('I', [h.slot], h.source);
    expect(h.source.grainTap).toHaveBeenCalledWith('g');
    h.tick();
    expect(h.seen.at(-1)).toEqual({ grains: [grain(50.02)], audioNowSec: 50 });
    h.state.playing = false;
    h.tick();
    expect(h.seen.at(-1)).toEqual({ grains: [], audioNowSec: 0 });
    h.runtime.setScenes('I', [], h.source);
    expect(h.tap.dispose).toHaveBeenCalledTimes(1);
  });
});
