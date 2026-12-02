import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { SCENE_CATALOG, sceneValues } from '../../src/visual/scene/catalog';
import { resolveSceneCost, sceneMounts } from '../../src/visual/scene/cost';
import type { SceneCanvas, SceneFrame } from '../../src/visual/scene/types';
import { validateSceneManifest } from '../../src/visual/modules/schema';
import { MODULE_CATALOG } from '../../src/audio/modules/catalog';
import glowModule from '../../src/visual/modules/glow/v1';

interface Halo { visible: boolean; material: { opacity: number }; scale: { x: number } }

describe('the Glow visual module', () => {
  // Its texture is drawn once on a 2D canvas, which the test run has none of.
  beforeAll(() => {
    const context = { createRadialGradient: () => ({ addColorStop: vi.fn() }), fillRect: vi.fn(), fillStyle: null };
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => context }) });
  });
  afterAll(() => vi.unstubAllGlobals());

  const frameOf = (values: Partial<SceneFrame> = {}, knobs = {}): SceneFrame => ({
    nowSec: 1, dtSec: 1 / 60, presence: 1, showing: true, audio: { level: 0, left: 0, right: 0 }, grains: [], audioNowSec: 0,
    scene: { ...sceneValues(glowModule, {}), ...knobs }, device: {}, ...values,
  });
  const setup = (radius = 2) => {
    const held: Halo[] = [];
    const overlay = { name: 'o', visible: true, parent: null, add: vi.fn((child: Halo) => held.push(child)), remove: vi.fn() };
    const canvas: SceneCanvas = { overlay, element: () => null, bodyRadius: () => radius };
    const effect = glowModule.create(canvas, 'mid');
    return { overlay, effect, halo: held[0] };
  };

  it('is a valid visual module of its own group, for any body, and no sound module suggests it', () => {
    expect(validateSceneManifest(glowModule.manifest)).toEqual({ ok: true, errors: [] });
    expect(SCENE_CATALOG.get('ps.glow')).toBe(glowModule);
    expect(glowModule.manifest).toMatchObject({ type: 'Glow', group: 'glow' });
    expect(glowModule.manifest.bodies).toBeUndefined();
    expect(glowModule.manifest.react).toBeUndefined();
    expect(sceneValues(glowModule, {})).toEqual({ amount: 60, size: 1.6 });
    expect(MODULE_CATALOG.list().some((definition) => definition.manifest.scene === 'glow')).toBe(false);
  });

  it('mounts on every graphics preset, and goes with the 3D in performance mode', () => {
    expect(sceneMounts(resolveSceneCost('LOW', false), 'glow')).toBe(true);
    expect(sceneMounts(resolveSceneCost('HIGH', true), 'glow')).toBe(false);
  });

  it('summons one halo around its body, hidden until a frame shows it', () => {
    const { overlay, halo } = setup();
    expect(overlay.add).toHaveBeenCalledTimes(1);
    expect(halo.visible).toBe(false);
  });

  it('is as bright as its Amount and as wide as its Size around the body', () => {
    const { effect, halo } = setup(2);
    effect.update(frameOf());
    expect(halo.visible).toBe(true);
    expect(halo.material.opacity).toBeCloseTo(0.6);
    expect(halo.scale.x).toBeCloseTo(2 * 2 * 1.6);
    effect.update(frameOf({}, { amount: 100, size: 3 }));
    expect(halo.material.opacity).toBeCloseTo(1);
    expect(halo.scale.x).toBeCloseTo(12);
  });

  it('is not drawn at Amount 0, nor while nothing shows it', () => {
    const { effect, halo } = setup();
    effect.update(frameOf());
    effect.update(frameOf({}, { amount: 0 }));
    expect(halo.visible).toBe(false);
    effect.update(frameOf());
    effect.update(frameOf({ presence: 0 }));
    expect(halo.visible).toBe(false);
  });

  it('takes its halo away when it goes', () => {
    const { overlay, effect, halo } = setup();
    effect.dispose();
    expect(overlay.remove).toHaveBeenCalledWith(halo);
  });
});
