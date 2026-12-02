import { describe, expect, it, vi } from 'vitest';

import { SCENE_CATALOG, sceneValues } from '../../src/visual/scene/catalog';
import { resolveSceneCost, sceneMounts } from '../../src/visual/scene/cost';
import { createLensHandle, lensSwing, type LensSwing } from '../../src/visual/scene/lensHandle';
import type { SceneCanvas, SceneFrame } from '../../src/visual/scene/types';
import { validateSceneManifest } from '../../src/visual/modules/schema';
import { MODULE_CATALOG } from '../../src/audio/modules/catalog';
import lensModule from '../../src/visual/modules/lens/v1';

const SWING: LensSwing = { wideDeg: 20, narrowDeg: 14, shiftFrac: 0.12 };

/** The voice's camera as the scene set it: a landscape frame, an inset already on its film. */
const cameraOf = () => ({
  fov: 45, filmOffset: 3, aspect: 2, filmGauge: 35,
  getFilmWidth() { return this.filmGauge * Math.min(this.aspect, 1); },
  updateProjectionMatrix: vi.fn(),
});

describe('the voice\'s camera lens', () => {
  it('opens by its wide swing and closes by its narrow one', () => {
    const camera = cameraOf();
    const claim = createLensHandle(camera, () => SWING).claim();
    claim.set(1, 0);
    expect(camera.fov).toBe(65);
    claim.set(-0.5, 0);
    expect(camera.fov).toBe(38);
    expect(camera.filmOffset).toBe(3);
  });

  it('slides the picture by a share of the frame, the other way from the side asked', () => {
    const camera = cameraOf();
    const claim = createLensHandle(camera, () => SWING).claim();
    claim.set(0, 1);
    expect(camera.fov).toBe(45);
    expect(camera.filmOffset).toBeCloseTo(3 - 0.12 * 35 * 2 * 2 * Math.tan((45 * Math.PI) / 360));
    const right = camera.filmOffset;
    claim.set(0, -1);
    expect(camera.filmOffset - 3).toBeCloseTo(3 - right);
  });

  it("is the scene's own at rest, written back exactly and then left alone", () => {
    const camera = cameraOf();
    const handle = createLensHandle(camera, () => SWING);
    const claim = handle.claim();
    claim.set(0, 0);
    expect(camera.updateProjectionMatrix).not.toHaveBeenCalled();
    claim.set(0.7, -0.3);
    claim.set(0, 0);
    expect(camera).toMatchObject({ fov: 45, filmOffset: 3 });
    const writes = camera.updateProjectionMatrix.mock.calls.length;
    claim.set(0, 0);
    expect(camera.updateProjectionMatrix).toHaveBeenCalledTimes(writes);
  });

  it('writes only when what is asked changes', () => {
    const camera = cameraOf();
    const claim = createLensHandle(camera, () => SWING).claim();
    claim.set(0.4, 0.2);
    claim.set(0.4, 0.2);
    expect(camera.updateProjectionMatrix).toHaveBeenCalledTimes(1);
  });

  it('measures the slide again when the frame changes shape', () => {
    const camera = cameraOf();
    const claim = createLensHandle(camera, () => SWING).claim();
    claim.set(0, 1);
    const wide = camera.filmOffset;
    camera.aspect = 0.5;
    claim.set(0, 1);
    expect(camera.filmOffset).toBeCloseTo(3 - 0.12 * 35 * 0.5 * 0.5 * 2 * Math.tan((45 * Math.PI) / 360));
    expect(camera.filmOffset).not.toBeCloseTo(wide);
    // At rest a resize is not the lens's business.
    claim.set(0, 0);
    const writes = camera.updateProjectionMatrix.mock.calls.length;
    camera.aspect = 2;
    claim.set(0, 0);
    expect(camera.updateProjectionMatrix).toHaveBeenCalledTimes(writes);
  });

  it('takes the lens the scene has when it becomes its own again', () => {
    const camera = cameraOf();
    const claim = createLensHandle(camera, () => SWING).claim();
    claim.set(1, 0);
    claim.set(0, 0);
    camera.fov = 50;
    claim.set(1, 0);
    expect(camera.fov).toBe(70);
    claim.release();
    expect(camera.fov).toBe(50);
  });

  it('composes its claims by the strongest of each, and puts the lens back when the last lets go', () => {
    const camera = cameraOf();
    const handle = createLensHandle(camera, () => SWING);
    const one = handle.claim();
    const two = handle.claim();
    one.set(0.5, 0);
    two.set(-1, 0.5);
    expect(camera.fov).toBe(45 - 14);
    expect(camera.filmOffset).toBeLessThan(3);
    two.release();
    expect(camera.fov).toBe(55);
    expect(camera.filmOffset).toBe(3);
    one.release();
    expect(camera).toMatchObject({ fov: 45, filmOffset: 3 });
  });

  it('answers more gently on the low preset', () => {
    expect(lensSwing('low')).toEqual({ wideDeg: 14, narrowDeg: 10, shiftFrac: 0.08 });
    expect(lensSwing('mid')).toEqual(SWING);
    expect(lensSwing('high')).toEqual(SWING);
  });

  it('does nothing without a camera', () => {
    const claim = createLensHandle(null, () => SWING).claim();
    expect(() => { claim.set(1, 1); claim.release(); }).not.toThrow();
  });
});

describe('the Lens visual module', () => {
  const frameOf = (knobs = {}, values: Partial<SceneFrame> = {}): SceneFrame => ({
    nowSec: 1, dtSec: 1 / 60, presence: 1, showing: true, audio: { level: 0, left: 0, right: 0 }, grains: [], audioNowSec: 0,
    scene: { ...sceneValues(lensModule, {}), ...knobs }, device: {}, ...values,
  });
  const setup = () => {
    const camera = cameraOf();
    const handle = createLensHandle(camera, () => SWING);
    const overlay = { name: 'o', visible: true, parent: null, add: vi.fn(), remove: vi.fn() };
    const canvas: SceneCanvas = { overlay, element: () => null, bodyRadius: () => 1, lens: () => handle };
    return { camera, overlay, effect: lensModule.create(canvas, 'mid') };
  };

  it('is a valid visual module of its own group, for any body, and no sound module suggests it', () => {
    expect(validateSceneManifest(lensModule.manifest)).toEqual({ ok: true, errors: [] });
    expect(SCENE_CATALOG.get('ps.lens')).toBe(lensModule);
    expect(lensModule.manifest).toMatchObject({ type: 'Lens', group: 'lens' });
    expect(lensModule.manifest.bodies).toBeUndefined();
    expect(lensModule.manifest.react).toBeUndefined();
    expect(sceneValues(lensModule, {})).toEqual({ amount: 100, width: 0, shift: 0 });
    expect(MODULE_CATALOG.list().some((definition) => definition.manifest.scene === 'lens')).toBe(false);
    expect(SCENE_CATALOG.forGroup('position')).toBeNull();
  });

  it('mounts on every graphics preset, and goes with the 3D in performance mode', () => {
    expect(sceneMounts(resolveSceneCost('LOW', false), 'lens')).toBe(true);
    expect(sceneMounts(resolveSceneCost('HIGH', true), 'lens')).toBe(false);
  });

  it('draws nothing, and at its designed look leaves the camera untouched', () => {
    const { camera, overlay, effect } = setup();
    effect.update(frameOf());
    expect(overlay.add).not.toHaveBeenCalled();
    expect(camera).toMatchObject({ fov: 45, filmOffset: 3 });
    expect(camera.updateProjectionMatrix).not.toHaveBeenCalled();
  });

  it('changes only its own part with each knob: Width the field of view, Shift the side', () => {
    const { camera, effect } = setup();
    effect.update(frameOf({ width: 100 }));
    expect(camera).toMatchObject({ fov: 65, filmOffset: 3 });
    effect.update(frameOf({ width: -100 }));
    expect(camera).toMatchObject({ fov: 31, filmOffset: 3 });
    effect.update(frameOf({ shift: 100 }));
    expect(camera.fov).toBe(45);
    expect(camera.filmOffset).toBeLessThan(3);
    effect.update(frameOf({ shift: -100 }));
    expect(camera.filmOffset).toBeGreaterThan(3);
  });

  it('scales both by Amount and by what shows it', () => {
    const { camera, effect } = setup();
    effect.update(frameOf({ width: 100, amount: 50 }));
    expect(camera.fov).toBe(55);
    effect.update(frameOf({ width: 100 }, { presence: 0.25 }));
    expect(camera.fov).toBe(50);
    effect.update(frameOf({ width: 100, shift: 100, amount: 0 }));
    expect(camera).toMatchObject({ fov: 45, filmOffset: 3 });
  });

  it('comes to rest when what shows it has all but gone', () => {
    const { camera, effect } = setup();
    effect.update(frameOf({ width: 100 }));
    effect.update(frameOf({ width: 100 }, { presence: 0.001 }));
    expect(camera).toMatchObject({ fov: 45, filmOffset: 3 });
  });

  it('puts the lens back when it goes', () => {
    const { camera, effect } = setup();
    effect.update(frameOf({ width: 60, shift: -40 }));
    effect.dispose();
    expect(camera).toMatchObject({ fov: 45, filmOffset: 3 });
  });

  it('is harmless on a canvas that lends no lens', () => {
    const overlay = { name: 'o', visible: true, parent: null, add: vi.fn(), remove: vi.fn() };
    const effect = lensModule.create({ overlay, element: () => null, bodyRadius: () => 1 }, 'mid');
    expect(() => { effect.update(frameOf({ width: 100 })); effect.dispose(); }).not.toThrow();
  });
});
