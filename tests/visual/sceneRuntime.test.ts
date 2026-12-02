import { describe, expect, it, vi, type Mock } from 'vitest';

import { createSceneCatalog, SCENE_CATALOG } from '../../src/visual/scene/catalog';
import { resolveSceneCost, sceneMounts } from '../../src/visual/scene/cost';
import { MAX_MOUNTED, createSceneRuntime, type SceneClock, type SceneDevice, type SceneSlot } from '../../src/visual/scene/runtime';
import type { VisualInput } from '../../src/rack/constants';
import type { SceneCanvas, SceneFrame, SceneModuleDefinition } from '../../src/visual/scene/types';
import type { SceneModuleManifest } from '../../src/visual/modules/schema';

const knob = (key: string, max: number, def: number) => ({
  key, caption: key, unit: null, type: 'float', min: 0, max, default: def, step: 0.01, precision: 2,
  curve: 'lin', display: null, reactivity: 'live', mapping: { min: 0, equilibrium: def, max },
});
const manifest = (id: string, group: string, extra: Record<string, unknown> = {}): SceneModuleManifest => ({
  id, version: '1.0.0', domain: 'visual', kind: 'scene', type: id, group, ...extra,
  groups: [{ id: 'main', caption: 'Main', params: [knob('amount', 100, 0), knob('size', 3, 1)] }],
} as unknown as SceneModuleManifest);

/** A visual module that records what it was handed. */
function recorder(id: string, group: string, extra: Record<string, unknown> = {}) {
  const frames: { presence: number; level: number; left: number; right: number; amount: unknown; size: unknown; device: unknown }[] = [];
  const disposed = vi.fn();
  let throwOnUpdate = false;
  const definition: SceneModuleDefinition = {
    manifest: manifest(id, group, extra),
    create: vi.fn(() => ({
      update(frame: SceneFrame) {
        if (throwOnUpdate) throw new Error('boom');
        frames.push({
          presence: frame.presence, level: frame.audio.level, left: frame.audio.left, right: frame.audio.right,
          amount: frame.scene.amount, size: frame.scene.size, device: frame.device,
        });
      },
      dispose: disposed,
    })),
  };
  return { definition, frames, disposed, breakIt: () => { throwOnUpdate = true; } };
}

function harness({ preset = 'MID', performanceMode = false } = {}) {
  const callbacks = new Set<(clock: SceneClock) => void>();
  const frames = { addRenderCallback: vi.fn((cb) => callbacks.add(cb)), removeRenderCallback: vi.fn((cb) => callbacks.delete(cb)) };
  const canvasOf = (name: string) => ({ overlay: { name, visible: true, parent: null, add: vi.fn(), remove: vi.fn() }, element: () => null, bodyRadius: () => 1, sync: vi.fn<(nowSec: number) => void>() }) as SceneCanvas & { sync: Mock<(nowSec: number) => void> };
  const canvases = { world: canvasOf('world'), moon: canvasOf('moon'), star: canvasOf('star') };
  const glow = recorder('ps.glowA', 'brightness');
  const disk = recorder('ps.diskA', 'granular', { link: 'grains' });
  const mist = recorder('ps.mistA', 'space');
  const catalog = createSceneCatalog([glow.definition, disk.definition, mist.definition]);
  const state = { playing: true, preset, performanceMode };
  /** Each body group's level as its analysis reads it, and how often it was opened, read and let go. */
  const levels: Record<VisualInput, number | readonly number[]> = { world: 0, moon: 0, star: 0 };
  const inputs = { opened: [] as VisualInput[], reads: 0, disposed: [] as VisualInput[] };
  const runtime = createSceneRuntime({
    frames, canvases, catalog, cost: () => resolveSceneCost(state.preset, state.performanceMode), playing: () => state.playing,
    input: (source) => {
      inputs.opened.push(source);
      return { read: () => { inputs.reads += 1; return levels[source]; }, dispose: () => { inputs.disposed.push(source); } };
    },
  });
  const devices = new Map<string, SceneDevice>();
  const source = { device: (slotId: string) => devices.get(slotId) };
  const clock = { nowSec: 0, dtSec: 0.1 };
  const tick = (n = 1) => {
    for (let i = 0; i < n; i += 1) {
      clock.nowSec += clock.dtSec;
      for (const cb of [...callbacks]) cb(clock);
    }
  };
  return { runtime, frames, callbacks, devices, source, state, tick, levels, inputs, glow, disk, mist, canvases };
}

const scene = (slotId: string, moduleId: string, on = true, more: Partial<SceneSlot> = {}): SceneSlot => ({ slotId, on, moduleId, moduleVersion: '1.0.0', params: {}, ...more });

describe('the scene runtime', () => {
  it('mounts a visual module while it is on, whatever its sound rack holds, and disposes it when it goes off', () => {
    const h = harness();
    h.runtime.setScenes('I', [scene('v1', 'ps.glowA', false)], h.source);
    expect(h.glow.definition.create).not.toHaveBeenCalled();
    h.runtime.setScenes('I', [scene('v1', 'ps.glowA')], h.source);
    expect(h.runtime.mountedCount()).toBe(1);
    h.runtime.setScenes('I', [scene('v1', 'ps.glowA', false)], h.source);
    expect(h.glow.disposed).toHaveBeenCalledTimes(1);
    expect(h.runtime.mountedCount()).toBe(0);
  });

  it('keeps one render callback on the scene clock while any effect is mounted, and none after', () => {
    const h = harness();
    h.runtime.setScenes('I', [scene('a', 'ps.glowA')], h.source);
    h.runtime.setScenes('II', [scene('b', 'ps.glowA')], h.source);
    expect(h.frames.addRenderCallback).toHaveBeenCalledTimes(1);
    h.runtime.setScenes('I', [], h.source);
    expect(h.callbacks.size).toBe(1);
    h.runtime.setScenes('II', [], h.source);
    expect(h.callbacks.size).toBe(0);
  });

  it("fills its knobs from the module's defaults, then the rack's, then what an axis drives", () => {
    const h = harness();
    h.runtime.setScenes('I', [scene('v1', 'ps.glowA', true, { params: { amount: 40 } })], h.source);
    h.tick();
    expect(h.glow.frames.at(-1)).toMatchObject({ amount: 40, size: 1 });
    h.runtime.setParam('I', 'v1', 'amount', 90);
    h.tick();
    expect(h.glow.frames.at(-1)?.amount).toBe(90);
  });

  it('shows at full with no Input, gated by the transport unless its slot shows while stopped', () => {
    const h = harness();
    h.runtime.setScenes('I', [scene('v1', 'ps.glowA'), scene('v2', 'ps.mistA', true, { stopped: true })], h.source);
    h.tick(40);
    expect(h.glow.frames.at(-1)!.presence).toBeCloseTo(1, 2);
    h.state.playing = false;
    h.tick(40);
    expect(h.glow.frames.at(-1)!.presence).toBeLessThan(0.01);
    expect(h.mist.frames.at(-1)!.presence).toBeCloseTo(1, 2);
    // No Input is read by either.
    expect(h.inputs.opened).toEqual([]);
  });

  it("follows its Input's level by its React: presence = (1 − react + react × level) × gate", () => {
    const h = harness();
    const at = (react: number) => h.runtime.setScenes('I', [scene('v1', 'ps.glowA', true, { input: 'moon', react })], h.source);
    at(100);
    h.tick(40);
    // Silence, React 100 %: nothing shows.
    expect(h.glow.frames.at(-1)!.presence).toBeLessThan(0.01);
    h.levels.moon = 0.25;
    h.tick(60);
    expect(h.glow.frames.at(-1)).toMatchObject({ level: expect.closeTo(0.5, 2), presence: expect.closeTo(0.5, 2) });
    at(50);
    h.tick();
    expect(h.glow.frames.at(-1)!.presence).toBeCloseTo(0.75, 2);
    // React 0: the Input is not read any more, and the module shows at full.
    at(0);
    expect(h.inputs.disposed).toEqual(['moon']);
    h.tick();
    expect(h.glow.frames.at(-1)).toMatchObject({ level: 0, presence: expect.closeTo(1, 2) });
  });

  it('hands on each stereo side of the Input, and one level as both', () => {
    const h = harness();
    h.runtime.setScenes('I', [scene('v1', 'ps.glowA', true, { input: 'star', react: 100 })], h.source);
    h.levels.star = [0.5, 0.1];
    h.tick(60);
    expect(h.glow.frames.at(-1)).toMatchObject({ left: expect.closeTo(1, 2), right: expect.closeTo(0.2, 2), level: expect.closeTo(1, 2) });
    h.levels.star = 0.25;
    h.tick(60);
    expect(h.glow.frames.at(-1)).toMatchObject({ left: expect.closeTo(0.5, 2), right: expect.closeTo(0.5, 2) });
  });

  it('analyses each body group once, shared by every module that listens, only while one does', () => {
    const h = harness();
    const world = { input: 'world' as const, react: 80 };
    h.runtime.setScenes('I', [scene('v1', 'ps.glowA', true, world), scene('v2', 'ps.mistA', true, world)], h.source);
    h.runtime.setScenes('II', [scene('v3', 'ps.glowA', true, { input: 'star', react: 10 })], h.source);
    expect(h.inputs.opened).toEqual(['world', 'star']);
    expect(h.runtime.listening()).toEqual(['world', 'star']);
    h.tick(5);
    // Two sources, read once a frame each, whoever listens.
    expect(h.inputs.reads).toBe(10);
    h.runtime.setScenes('I', [scene('v1', 'ps.glowA', true, world)], h.source);
    expect(h.inputs.disposed).toEqual([]);
    h.runtime.setScenes('I', [], h.source);
    expect(h.inputs.disposed).toEqual(['world']);
    h.runtime.dispose();
    expect(h.inputs.disposed).toEqual(['world', 'star']);
  });

  it("shows a linked module as its instrument sounds, and mounts it only while it is linked", () => {
    const h = harness();
    h.devices.set('g', { params: { mix: 50 } });
    // No link, or a link to a slot the chain does not run: nothing mounts.
    h.runtime.setScenes('I', [scene('v1', 'ps.diskA')], h.source);
    h.runtime.setScenes('I', [scene('v1', 'ps.diskA', true, { link: 'gone' })], h.source);
    expect(h.runtime.mountedCount()).toBe(0);
    h.runtime.setScenes('I', [scene('v1', 'ps.diskA', true, { link: 'g' })], h.source);
    h.tick(40);
    expect(h.disk.frames.at(-1)).toMatchObject({ presence: expect.closeTo(0.5, 2), device: { mix: 50 } });
    h.devices.set('g', { params: { mix: 50 }, bypass: 1 });
    h.tick(40);
    expect(h.disk.frames.at(-1)!.presence).toBeLessThan(0.01);
    // A module that is not linked never reads a device.
    h.runtime.setScenes('II', [scene('v2', 'ps.glowA', true, { link: 'g' })], h.source);
    h.tick();
    expect(h.glow.frames.at(-1)!.device).toEqual({});
  });

  it('mounts six per voice at most, the first in rack order', () => {
    const h = harness();
    const three = (prefix: string) => [1, 2, 3].map((n) => scene(`${prefix}${n}`, 'ps.glowA'));
    h.runtime.setScenes('I', three('a'), h.source);
    h.runtime.setScenes('II', three('b'), h.source);
    h.runtime.setScenes('III', three('c'), h.source);
    expect(h.runtime.mountedCount()).toBe(MAX_MOUNTED);
    // Room again: the ones that waited mount at once, with no edit of their own.
    h.runtime.setScenes('I', [], h.source);
    expect(h.runtime.mountedCount()).toBe(6);
    h.runtime.setScenes('II', [scene('b1', 'ps.glowA'), scene('b2', 'ps.glowA', false), scene('b3', 'ps.glowA')], h.source);
    expect(h.runtime.mountedCount()).toBe(5);
  });

  it('gives the room of an effect that threw to one that waited', () => {
    const h = harness();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.runtime.setScenes('I', [scene('m', 'ps.mistA'), ...[1, 2].map((n) => scene(`a${n}`, 'ps.glowA'))], h.source);
    h.runtime.setScenes('II', [1, 2, 3, 4].map((n) => scene(`b${n}`, 'ps.glowA')), h.source);
    expect(h.runtime.mountedCount()).toBe(MAX_MOUNTED);
    h.mist.breakIt();
    h.tick();
    expect(h.mist.disposed).toHaveBeenCalledTimes(1);
    expect(h.runtime.mountedCount()).toBe(MAX_MOUNTED);
    warn.mockRestore();
  });

  it('takes down an effect that throws, without stopping the others', () => {
    const h = harness();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.runtime.setScenes('I', [scene('f', 'ps.glowA'), scene('g', 'ps.mistA')], h.source);
    h.glow.breakIt();
    expect(() => h.tick(3)).not.toThrow();
    expect(h.glow.disposed).toHaveBeenCalledTimes(1);
    expect(h.mist.frames).toHaveLength(3);
    // Not mounted again by the next rack change.
    h.runtime.setScenes('I', [scene('f', 'ps.glowA'), scene('g', 'ps.mistA')], h.source);
    expect(h.glow.definition.create).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('mounts nothing in performance mode, and only tier 0 on the low preset', () => {
    const h = harness({ performanceMode: true });
    h.devices.set('g', { params: {} });
    const slots = [scene('f', 'ps.glowA'), scene('d', 'ps.diskA', true, { link: 'g' })];
    h.runtime.setScenes('I', slots, h.source);
    expect(h.runtime.mountedCount()).toBe(0);
    h.state.performanceMode = false;
    h.state.preset = 'LOW';
    h.runtime.recost();
    expect(h.runtime.mountedCount()).toBe(1);
    expect(h.glow.definition.create).toHaveBeenLastCalledWith(expect.anything(), 'low');
    h.state.preset = 'HIGH';
    h.runtime.recost();
    expect(h.runtime.mountedCount()).toBe(2);
    expect(h.glow.disposed).toHaveBeenCalledTimes(1);
  });

  it("draws on its dimension's body", () => {
    const h = harness();
    h.runtime.setScenes('moon:I', [scene('f', 'ps.glowA')], h.source, 'moon');
    expect(h.glow.definition.create).toHaveBeenLastCalledWith(h.canvases.moon, 'mid');
    h.runtime.setScenes('moon:I', [scene('f', 'ps.glowA')], h.source, 'star');
    expect(h.glow.definition.create).toHaveBeenLastCalledWith(h.canvases.star, 'mid');
  });

  it('locates only the bodies that hold an effect, each frame', () => {
    const h = harness();
    h.runtime.setScenes('moon:I', [scene('f', 'ps.glowA')], h.source, 'moon');
    h.tick(3);
    expect(h.canvases.moon.sync).toHaveBeenCalledTimes(3);
    expect(h.canvases.world.sync).not.toHaveBeenCalled();
    expect(h.canvases.star.sync).not.toHaveBeenCalled();
  });

  it('lets everything go on dispose', () => {
    const h = harness();
    h.runtime.setScenes('I', [scene('f', 'ps.glowA')], h.source);
    h.runtime.dispose();
    expect(h.glow.disposed).toHaveBeenCalledTimes(1);
    expect(h.callbacks.size).toBe(0);
  });
});

describe('the scene cost and catalogue', () => {
  it('lives on the low preset with stills and tier 0 only', () => {
    expect(resolveSceneCost('LOW', false)).toMatchObject({ mount: true, maxTier: 0, quality: 'low' });
    expect(resolveSceneCost('HIGH', false)).toMatchObject({ maxTier: 1 });
    expect(resolveSceneCost('HIGH', true).mount).toBe(false);
    expect(sceneMounts(resolveSceneCost('LOW', false), 'granular')).toBe(false);
    expect(sceneMounts(resolveSceneCost('MID', true), 'brightness')).toBe(false);
  });

  it("offers the development build's test glow for the brightness group, valid", () => {
    expect(SCENE_CATALOG.forGroup('brightness')?.manifest.id).toBe('ps.testGlow');
    expect(SCENE_CATALOG.resolve('ps.testGlow', '1.2.0')).not.toBeNull();
    expect(SCENE_CATALOG.resolve('ps.testGlow', '2.0.0')).toBeNull();
  });

  it("holds several modules per group; a sound module's suggestion names the group's first", () => {
    const catalog = createSceneCatalog([recorder('ps.a', 'grit').definition, recorder('ps.b', 'grit').definition]);
    expect(catalog.list().map((definition) => definition.manifest.id)).toEqual(['ps.a', 'ps.b']);
    expect(catalog.forGroup('grit')?.manifest.id).toBe('ps.a');
  });
});
