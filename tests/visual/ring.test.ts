import { describe, expect, it, vi } from 'vitest';

import { SCENE_CATALOG, sceneValues } from '../../src/visual/scene/catalog';
import { resolveSceneCost, sceneMounts } from '../../src/visual/scene/cost';
import { createRingHandle } from '../../src/visual/scene/ringHandle';
import type { SceneCanvas, SceneFrame } from '../../src/visual/scene/types';
import { validateSceneManifest } from '../../src/visual/modules/schema';
import { MODULE_CATALOG } from '../../src/audio/modules/catalog';
import ringModule from '../../src/visual/modules/ring/v1';

const target = () => ({
  setEnabled: vi.fn(), setCustomColor: vi.fn(), setAmplitudeMultiplier: vi.fn(), setRadiusMultiplier: vi.fn(), setTiltDeg: vi.fn(),
});
const shape = (values = {}) => ({ amplitude: 1, radius: 1, tilt: 15, color: null, ...values });

describe("the voice's Ring handle", () => {
  it('is the Ring every World drew while no record runs it', () => {
    const ring = target();
    const handle = createRingHandle(ring);
    handle.setThemeColor('#ffffff');
    expect(ring.setEnabled).toHaveBeenLastCalledWith(true);
    expect(ring.setTiltDeg).toHaveBeenLastCalledWith(15);
    expect(ring.setCustomColor).toHaveBeenLastCalledWith('#ffffff');
  });

  it('shows only while a module holds it once a record runs it, in its shape and its colour or the look\'s', () => {
    const ring = target();
    const handle = createRingHandle(ring);
    handle.setThemeColor('#ffffff');
    handle.setManaged(true);
    expect(ring.setEnabled).toHaveBeenLastCalledWith(false);
    const claim = handle.claim();
    claim.set(shape({ tilt: -30, amplitude: 2 }));
    expect(ring.setEnabled).toHaveBeenLastCalledWith(true);
    expect(ring.setTiltDeg).toHaveBeenLastCalledWith(-30);
    expect(ring.setAmplitudeMultiplier).toHaveBeenLastCalledWith(2);
    expect(ring.setCustomColor).toHaveBeenLastCalledWith('#ffffff');
    claim.set(shape({ tilt: -30, amplitude: 2, color: '#00ff00' }));
    expect(ring.setCustomColor).toHaveBeenLastCalledWith('#00ff00');
    claim.clear();
    expect(ring.setEnabled).toHaveBeenLastCalledWith(false);
    claim.release();
  });

  it('tells the Ring only of a change', () => {
    const ring = target();
    const handle = createRingHandle(ring);
    handle.setManaged(true);
    const claim = handle.claim();
    claim.set(shape());
    claim.set(shape());
    claim.set(shape());
    expect(ring.setEnabled).toHaveBeenCalledTimes(2);
    expect(ring.setTiltDeg).toHaveBeenCalledTimes(1);
  });

  it('draws the latest module that asks, and falls back to the one before when it lets go', () => {
    const ring = target();
    const handle = createRingHandle(ring);
    handle.setManaged(true);
    const first = handle.claim();
    const second = handle.claim();
    first.set(shape({ radius: 2 }));
    second.set(shape({ radius: 3 }));
    expect(ring.setRadiusMultiplier).toHaveBeenLastCalledWith(3);
    second.release();
    expect(ring.setRadiusMultiplier).toHaveBeenLastCalledWith(2);
    first.release();
    expect(ring.setEnabled).toHaveBeenLastCalledWith(false);
  });
});

describe('the Ring visual module', () => {
  const frameOf = (values: Partial<SceneFrame> = {}, knobs = {}): SceneFrame => ({
    nowSec: 1, dtSec: 1 / 60, presence: 1, showing: true, audio: { level: 0, left: 0, right: 0 }, grains: [], audioNowSec: 0,
    scene: { ...sceneValues(ringModule, {}), ...knobs }, device: {}, ...values,
  });
  const setup = () => {
    const ring = target();
    const handle = createRingHandle(ring);
    handle.setManaged(true);
    const canvas: SceneCanvas = { overlay: { name: 'o', visible: true, parent: null, add: vi.fn(), remove: vi.fn() }, element: () => null, bodyRadius: () => 1, ring: () => handle };
    return { ring, effect: ringModule.create(canvas, 'mid') };
  };

  it('is a valid visual module of its own group, the World\'s alone, with a colour of its own, and no sound module suggests it', () => {
    expect(validateSceneManifest(ringModule.manifest)).toEqual({ ok: true, errors: [] });
    expect(SCENE_CATALOG.get('ps.ring')).toBe(ringModule);
    expect(ringModule.manifest).toMatchObject({ bodies: ['world'], color: true, group: 'ring' });
    expect(sceneValues(ringModule, {})).toEqual({ amount: 100, amplitude: 1, radius: 1, tilt: 15 });
    expect(MODULE_CATALOG.list().some((definition) => definition.manifest.scene === 'ring')).toBe(false);
  });

  it('mounts on every graphics preset, and goes with the 3D in performance mode', () => {
    expect(sceneMounts(resolveSceneCost('LOW', false), 'ring')).toBe(true);
    expect(sceneMounts(resolveSceneCost('HIGH', true), 'ring')).toBe(false);
  });

  it('rests as a still circle while its presence is 0: it stays, only its swing goes', () => {
    const { ring, effect } = setup();
    effect.update(frameOf({ presence: 0 }));
    expect(ring.setEnabled).toHaveBeenLastCalledWith(true);
    expect(ring.setAmplitudeMultiplier).toHaveBeenLastCalledWith(0);
  });

  it('draws the Ring at its knobs while its dimension is on show, and lets go of it otherwise', () => {
    const { ring, effect } = setup();
    effect.update(frameOf({}, { radius: 2, tilt: -20, color: '#00ff00' }));
    expect(ring.setEnabled).toHaveBeenLastCalledWith(true);
    expect(ring.setRadiusMultiplier).toHaveBeenLastCalledWith(2);
    expect(ring.setTiltDeg).toHaveBeenLastCalledWith(-20);
    expect(ring.setCustomColor).toHaveBeenLastCalledWith('#00ff00');
    effect.update(frameOf({ showing: false }));
    expect(ring.setEnabled).toHaveBeenLastCalledWith(false);
    effect.update(frameOf());
    expect(ring.setEnabled).toHaveBeenLastCalledWith(true);
    effect.dispose();
    expect(ring.setEnabled).toHaveBeenLastCalledWith(false);
  });

  it('swings by its Amplitude, scaled by Amount and presence', () => {
    const { ring, effect } = setup();
    effect.update(frameOf({}, { amplitude: 4 }));
    expect(ring.setAmplitudeMultiplier).toHaveBeenLastCalledWith(4);
    effect.update(frameOf({ presence: 0.5 }, { amplitude: 4, amount: 50 }));
    expect(ring.setAmplitudeMultiplier).toHaveBeenLastCalledWith(1);
  });
});
