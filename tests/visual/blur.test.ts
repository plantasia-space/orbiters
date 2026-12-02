import { describe, expect, it, vi } from 'vitest';

import { SCENE_CATALOG, sceneValues } from '../../src/visual/scene/catalog';
import { resolveSceneCost, sceneMounts } from '../../src/visual/scene/cost';
import { createFramePass } from '../../src/visual/scene/framePass';
import type { FrameGrit, FrameRoom, SceneCanvas, SceneElement, SceneFrame } from '../../src/visual/scene/types';
import { validateSceneManifest } from '../../src/visual/modules/schema';
import { MODULE_CATALOG } from '../../src/audio/modules/catalog';
import blurModule from '../../src/visual/modules/blur/v1';

describe('the Blur visual module', () => {
  /** A long frame: what it follows has arrived. */
  const frameOf = (knobs = {}, values: Partial<SceneFrame> = {}): SceneFrame => ({
    nowSec: 1, dtSec: 10, presence: 1, showing: true, audio: { level: 0, left: 0, right: 0 }, grains: [], audioNowSec: 0,
    scene: { ...sceneValues(blurModule, {}), ...knobs }, device: {}, ...values,
  });
  const glowOf = (rim = 2) => ({ name: 'worldTextureGlow', visible: true, parent: null, add: vi.fn(), remove: vi.fn(), material: { uniforms: { fresnelScale: { value: rim } } } });
  /** A canvas whose frame pass shows the room the Blur asks of it: one object, changed in place. */
  const setup = (elements: Partial<Record<SceneElement, unknown>> = {}, { radius = 2, quality = 'mid' as 'low' | 'mid' | 'high', at = [3, 4, 5] } = {}) => {
    const install = vi.fn();
    const pass = createFramePass({ install });
    const asked: FrameGrit[] = [];
    const released = vi.fn();
    const claim = pass.claim.bind(pass);
    pass.claim = () => {
      const channel = claim();
      return { set: (grit) => { asked.push(grit); channel.set(grit); }, release: () => { released(); channel.release(); } };
    };
    const overlay = {
      name: 'o', visible: true, parent: null, add: vi.fn(), remove: vi.fn(),
      getWorldPosition: (target: { x: number; y: number; z: number }) => Object.assign(target, { x: at[0], y: at[1], z: at[2] }),
    };
    const canvas: SceneCanvas = { overlay, element: (name) => (elements[name] ?? null) as never, bodyRadius: () => radius, framePass: () => pass };
    const effect = blurModule.create(canvas, quality);
    /** The room as it is now (a copy: the Blur keeps changing its own). */
    const room = (): FrameRoom | null => {
      const live = asked[0]?.room;
      return live ? { ...live, at: { x: live.at.x, y: live.at.y, z: live.at.z } } : null;
    };
    return { pass, install, asked, released, overlay, canvas, effect, room };
  };

  it('is a valid visual module of the space group, for any body, which the reverbs suggest', () => {
    expect(validateSceneManifest(blurModule.manifest)).toEqual({ ok: true, errors: [] });
    expect(SCENE_CATALOG.get('ps.blur')).toBe(blurModule);
    expect(blurModule.manifest).toMatchObject({ type: 'Blur', group: 'space' });
    expect(blurModule.manifest.bodies).toBeUndefined();
    expect(sceneValues(blurModule, {})).toEqual({ amount: 100, room: 50, reach: 30 });
    expect(SCENE_CATALOG.forGroup('space')).toBe(blurModule);
    expect(MODULE_CATALOG.list().filter((definition) => definition.manifest.scene === 'space').map((definition) => definition.manifest.id).sort())
      .toEqual(['ps.oneReverb', 'ps.reverb']);
  });

  it('arrives listening to its body at full Sensitivity: a silent room has no picture', () => {
    expect(blurModule.manifest.react).toBe(100);
  });

  it('mounts on every graphics preset, and goes with the 3D in performance mode', () => {
    expect(sceneMounts(resolveSceneCost('LOW', false), 'space')).toBe(true);
    expect(sceneMounts(resolveSceneCost('HIGH', true), 'space')).toBe(false);
  });

  it('adds nothing to the scene: it holds a channel of the frame pass, clean until it is heard', () => {
    const { overlay, install, pass } = setup();
    expect(overlay.add).not.toHaveBeenCalled();
    expect(install).toHaveBeenCalledWith(pass);
    expect(pass.dirty()).toBe(false);
  });

  it('lets the room go around its body: where it is, how big, how far', () => {
    const { effect, room, pass } = setup({}, { radius: 2, at: [3, 4, 5] });
    effect.update(frameOf());
    expect(pass.dirty()).toBe(true);
    expect(room()).toMatchObject({ at: { x: 3, y: 4, z: 5 }, radius: 2, taps: 10 });
    expect(room()!.depth).toBeCloseTo(0.35 + 0.5 * 0.65);
    expect(room()!.falloff).toBeCloseTo(0.3);
  });

  it('changes only its own part with each knob', () => {
    const { effect, room } = setup();
    effect.update(frameOf());
    const rest = room()!;

    effect.update(frameOf({ room: 100 }));
    expect(room()).toEqual({ ...rest, depth: expect.closeTo(1) });
    effect.update(frameOf({ room: 0 }));
    expect(room()).toEqual({ ...rest, depth: expect.closeTo(0.35) });

    effect.update(frameOf({ reach: 60 }));
    expect(room()).toEqual({ ...rest, depth: expect.closeTo(rest.depth), falloff: expect.closeTo(0.6) });

    effect.update(frameOf({ amount: 50 }));
    expect(room()).toEqual({ ...rest, depth: expect.closeTo(rest.depth / 2) });
  });

  it('spends fewer samples on a lower graphics preset', () => {
    for (const [quality, taps] of [['low', 6], ['mid', 10], ['high', 14]] as const) {
      const { effect, room } = setup({}, { quality });
      effect.update(frameOf());
      expect(room()!.taps).toBe(taps);
    }
  });

  it('follows what it hears up quickly and lets it go slowly', () => {
    const { effect, room } = setup();
    effect.update(frameOf({}, { dtSec: 0.08 }));
    const rising = room()!.depth;
    expect(rising).toBeCloseTo((1 - Math.exp(-1)) * 0.675);
    effect.update(frameOf({}, { dtSec: 10 }));
    const full = room()!.depth;
    effect.update(frameOf({}, { dtSec: 0.08, presence: 0 }));
    expect(room()!.depth).toBeGreaterThan(full * 0.9);
    effect.update(frameOf({}, { dtSec: 0.9, presence: 0 }));
    expect(room()!.depth).toBeLessThan(full * 0.4);
  });

  it('hands the frame back untouched at Amount 0, in silence, and when it goes', () => {
    const { effect, pass, room, install, released } = setup();
    effect.update(frameOf());
    effect.update(frameOf({ amount: 0 }));
    expect(room()!.depth).toBe(0);
    expect(pass.dirty()).toBe(false);

    effect.update(frameOf());
    effect.update(frameOf({}, { presence: 0 }));
    expect(pass.dirty()).toBe(false);

    effect.update(frameOf());
    effect.dispose();
    expect(released).toHaveBeenCalledTimes(1);
    expect(pass.dirty()).toBe(false);
    expect(install).toHaveBeenLastCalledWith(null);
  });

  it('asks the pass once and then only changes its room: a frame allocates nothing', () => {
    const { effect, asked } = setup();
    for (let i = 0; i < 5; i += 1) effect.update(frameOf({ room: i * 20 }));
    expect(asked).toHaveLength(1);
  });

  it('shows nothing while its body is not in the scene', () => {
    const { effect, overlay, pass } = setup();
    overlay.visible = false;
    effect.update(frameOf());
    expect(pass.dirty()).toBe(false);
    overlay.visible = true;
    effect.update(frameOf());
    expect(pass.dirty()).toBe(true);
  });

  it('leaves the frame clean while at rest, and takes more to wake than to sleep', () => {
    const { effect, pass } = setup();
    effect.update(frameOf({}, { presence: 0 }));
    effect.update(frameOf({}, { presence: 0.01 }));
    expect(pass.dirty()).toBe(false);
    effect.update(frameOf({}, { presence: 0.03 }));
    expect(pass.dirty()).toBe(true);
    // Awake, it stays awake down to the floor.
    effect.update(frameOf({}, { presence: 0.01 }));
    expect(pass.dirty()).toBe(true);
    effect.update(frameOf({}, { presence: 0.001 }));
    expect(pass.dirty()).toBe(false);
  });

  it("breathes a World's rim glow with the room, and puts it back exactly", () => {
    const glow = glowOf(2);
    const { effect } = setup({ glow });
    effect.update(frameOf({ room: 100 }));
    expect(glow.material.uniforms.fresnelScale.value).toBeCloseTo(2 * (1 + 2.4));
    effect.update(frameOf({ amount: 0 }));
    expect(glow.material.uniforms.fresnelScale.value).toBe(2);
    effect.update(frameOf());
    effect.dispose();
    expect(glow.material.uniforms.fresnelScale.value).toBe(2);
  });

  it('leaves alone a glow the World does not show', () => {
    const glow = glowOf(2);
    glow.visible = false;
    const { effect } = setup({ glow });
    effect.update(frameOf());
    expect(glow.material.uniforms.fresnelScale.value).toBe(2);
  });

  it('lets go of a glow a rebuild replaced, and holds the new one from its own look', () => {
    const first = glowOf(2);
    const second = glowOf(3);
    const elements: Partial<Record<SceneElement, unknown>> = { glow: first };
    const { effect } = setup(elements);
    effect.update(frameOf({ room: 100 }));
    elements.glow = second;
    effect.update(frameOf({ room: 100 }));
    expect(first.material.uniforms.fresnelScale.value).toBe(2);
    expect(second.material.uniforms.fresnelScale.value).toBeCloseTo(3 * 3.4);
    effect.dispose();
    expect(second.material.uniforms.fresnelScale.value).toBe(3);
  });

  it('shares a glow between Blurs: the deepest shows, and the last to go puts it back', () => {
    const glow = glowOf(2);
    const one = setup({ glow });
    const two = setup({ glow });
    one.effect.update(frameOf({ room: 100 }));
    two.effect.update(frameOf({ room: 0 }));
    expect(glow.material.uniforms.fresnelScale.value).toBeCloseTo(2 * 3.4);
    one.effect.dispose();
    expect(glow.material.uniforms.fresnelScale.value).toBeCloseTo(2 * (1 + 0.35 * 2.4));
    two.effect.dispose();
    expect(glow.material.uniforms.fresnelScale.value).toBe(2);
  });

  it('is harmless on a canvas with no frame pass', () => {
    const overlay = { name: 'o', visible: true, parent: null, add: vi.fn(), remove: vi.fn() };
    const effect = blurModule.create({ overlay, element: () => null, bodyRadius: () => 1 }, 'mid');
    expect(() => { effect.update(frameOf()); effect.dispose(); }).not.toThrow();
  });
});

describe("the frame pass's room", () => {
  it('draws the deepest room asked, and is clean when none is', () => {
    const pass = createFramePass({ install: vi.fn() });
    const base: FrameGrit = { crush: 0, clip: 0, fold: 0, pixelSize: 1, levels: 32, mono: 0 };
    const shallow = { depth: 0.2, at: { x: 0, y: 0, z: 0 }, radius: 1, taps: 6, falloff: 0.3 };
    const one = pass.claim();
    const two = pass.claim();
    expect(pass.dirty()).toBe(false);
    one.set({ ...base, room: shallow });
    expect(pass.dirty()).toBe(true);
    two.set({ ...base, room: { ...shallow, depth: 0 } });
    expect(pass.dirty()).toBe(true);
    one.set({ ...base, room: { ...shallow, depth: 0 } });
    expect(pass.dirty()).toBe(false);
    // A room too shallow to move a pixel is not drawn; the pass reads a room as its effect changes it.
    const live = { ...shallow, depth: 0.002 };
    one.set({ ...base, room: live });
    expect(pass.dirty()).toBe(false);
    live.depth = 0.5;
    expect(pass.dirty()).toBe(true);
    one.release();
    two.release();
  });
});
