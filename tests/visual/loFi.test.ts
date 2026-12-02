import { describe, expect, it, vi } from 'vitest';

import { SCENE_CATALOG, exposedParams, sceneValues } from '../../src/visual/scene/catalog';
import { CLEAN_GRIT, CLEAN_LEVELS, createFramePass } from '../../src/visual/scene/framePass';
import { resolveSceneCost, sceneMounts } from '../../src/visual/scene/cost';
import type { FrameGrit, SceneCanvas, SceneFrame } from '../../src/visual/scene/types';
import { validateSceneManifest } from '../../src/visual/modules/schema';
import loFi from '../../src/visual/modules/loFi/v1';
import { MODULE_CATALOG } from '../../src/audio/modules/catalog';

/** Every kind of dirt off: a test turns up the ones it looks at. */
const CLEAN = { crush: 0, blocks: 0, clip: 0, fold: 0 };

function frameOf(values: Partial<SceneFrame> = {}, knobs: Record<string, number> = {}): SceneFrame {
  return {
    nowSec: 10, dtSec: 1 / 60, presence: 1, showing: true, audio: { level: 0, left: 0, right: 0 }, grains: [], audioNowSec: 0,
    scene: { ...sceneValues(loFi, {}), ...CLEAN, ...knobs }, device: {}, ...values,
  };
}

/** A canvas lending a frame pass that records what each channel asks. */
function canvasOf() {
  const install = vi.fn();
  const pass = createFramePass({ install });
  const asked: FrameGrit[] = [];
  const claim = pass.claim.bind(pass);
  pass.claim = () => {
    const channel = claim();
    return { set: (g) => { asked.push({ ...g }); channel.set(g); }, release: () => channel.release() };
  };
  const canvas: SceneCanvas = { overlay: { name: 'o', visible: true, parent: null, add: vi.fn(), remove: vi.fn() }, element: () => null, bodyRadius: () => 1, framePass: () => pass };
  return { canvas, pass, install, asked, last: () => asked[asked.length - 1] ?? CLEAN_GRIT };
}

/** One frame of a fresh effect at these values: what it asked of the pass. */
function picture(values: Partial<SceneFrame> = {}, knobs: Record<string, number> = {}) {
  const { canvas, last } = canvasOf();
  const effect = loFi.create(canvas, 'mid');
  effect.update(frameOf(values, knobs));
  const result = last();
  effect.dispose();
  return result;
}

describe('the Lo-fi visual module', () => {
  it('is a valid visual module of the grit group, with its own knobs, and tier 1: nothing mounts on the low preset', () => {
    expect(validateSceneManifest(loFi.manifest)).toEqual({ ok: true, errors: [] });
    expect(SCENE_CATALOG.forGroup('grit')).toBe(loFi);
    expect(sceneValues(loFi, {})).toEqual({ amount: 70, crush: 50, blocks: 35, clip: 0, fold: 0, grey: 0 });
    // Its card shows three; the rest stay mappable in its full view.
    expect(exposedParams(loFi).map((param) => param.key)).toEqual(['amount', 'crush', 'blocks', 'grey']);
    expect(sceneMounts(resolveSceneCost('LOW', false), 'grit')).toBe(false);
    expect(sceneMounts(resolveSceneCost('MID', false), 'grit')).toBe(true);
  });

  it('shows at its designed look as it arrives: it needs no sound module to break the picture', () => {
    const { canvas, last } = canvasOf();
    const effect = loFi.create(canvas, 'mid');
    effect.update({ ...frameOf(), scene: sceneValues(loFi, {}) });
    expect(last()).toMatchObject({ crush: 0.5, clip: 0, fold: 0, pixelSize: 2, levels: Math.round(CLEAN_LEVELS - (CLEAN_LEVELS - 4) * 0.5) });
    effect.dispose();
  });

  it('leaves the frame untouched with every knob at 0, without presence, or at Amount 0', () => {
    const { canvas, pass, asked } = canvasOf();
    const effect = loFi.create(canvas, 'high');
    effect.update(frameOf());
    effect.update(frameOf({ presence: 0 }, { crush: 100, clip: 100 }));
    effect.update(frameOf({}, { fold: 100, amount: 0 }));
    // Presence easing out never quite reaches 0: what is left is none.
    effect.update(frameOf({ presence: 0.0004 }, { crush: 100, clip: 100 }));
    // Never told anything but clean.
    expect(asked).toEqual([]);
    expect(pass.dirty()).toBe(false);
  });

  it('gives each knob its own picture: Crush → colour steps, Blocks → blocks, Clip, Fold', () => {
    const full = { amount: 70 };
    expect(picture({}, { ...full, crush: 100 })).toMatchObject({ crush: 1, clip: 0, fold: 0, pixelSize: 1, levels: 4 });
    expect(picture({}, { ...full, blocks: 100 })).toMatchObject({ crush: 1, clip: 0, fold: 0, pixelSize: 4, levels: CLEAN_LEVELS });
    expect(picture({}, { ...full, clip: 100 })).toMatchObject({ crush: 0, clip: 1, fold: 0, pixelSize: 1, levels: CLEAN_LEVELS });
    expect(picture({}, { ...full, fold: 100 })).toMatchObject({ crush: 0, clip: 0, fold: 1 });
  });

  it('scales with Amount and presence, and each knob changes only its own part', () => {
    // At the designed Amount the picture is as dirty as its knob says.
    const base = picture({}, { clip: 50 });
    expect(base.clip).toBeCloseTo(0.5, 6);
    // Amount scales the dirt (70 % is the designed look) and nothing else.
    const more = picture({}, { clip: 50, amount: 100 });
    expect(more.clip).toBeCloseTo(base.clip * (100 / 70), 6);
    expect({ ...more, clip: 0 }).toEqual({ ...base, clip: 0 });
    // Grey only drains the colour, by the dirt.
    const grey = picture({}, { clip: 50, grey: 100 });
    expect(grey.mono).toBeCloseTo(base.clip, 6);
    expect({ ...grey, mono: 0 }).toEqual(base);
    // Presence (its Input's level by its React, and the transport) scales it like Amount.
    expect(picture({ presence: 0.5 }, { clip: 50 }).clip).toBeCloseTo(base.clip * 0.5, 6);
  });

  it('tells the pass only of a change, and lets go of it at dispose', () => {
    const { canvas, pass, install, asked } = canvasOf();
    const effect = loFi.create(canvas, 'mid');
    expect(install).toHaveBeenLastCalledWith(pass);
    const dirty = frameOf({}, { fold: 100 });
    effect.update(dirty);
    effect.update(dirty);
    expect(asked).toHaveLength(1);
    expect(pass.dirty()).toBe(true);
    effect.dispose();
    expect(pass.dirty()).toBe(false);
    expect(install).toHaveBeenLastCalledWith(null);
  });

  it('draws nothing where the host lends no frame pass', () => {
    const canvas: SceneCanvas = { overlay: { name: 'o', visible: true, parent: null, add: vi.fn(), remove: vi.fn() }, element: () => null, bodyRadius: () => 1 };
    const effect = loFi.create(canvas, 'mid');
    expect(() => effect.update(frameOf({}, { clip: 100 }))).not.toThrow();
    effect.dispose();
  });
});

describe('the voice frame pass', () => {
  it('composes its channels, the strongest of each kind, and draws straight while clean', () => {
    const install = vi.fn();
    const pass = createFramePass({ install });
    const a = pass.claim();
    const b = pass.claim();
    expect(install).toHaveBeenCalledTimes(1);
    const renderer = { render: vi.fn() };
    pass.render(renderer, 'scene', 'camera', null);
    expect(renderer.render).toHaveBeenCalledWith('scene', 'camera');
    a.set({ ...CLEAN_GRIT, crush: 0.4, levels: 10, pixelSize: 3 });
    b.set({ ...CLEAN_GRIT, clip: 0.8, crush: 0.2, levels: 20, pixelSize: 2 });
    expect(pass.dirty()).toBe(true);
    a.release();
    // b alone now: its own crush, levels and blocks.
    b.set({ ...CLEAN_GRIT, clip: 0.8 });
    expect(pass.dirty()).toBe(true);
    b.release();
    b.release();
    expect(pass.dirty()).toBe(false);
    expect(install).toHaveBeenLastCalledWith(null);
    expect(install).toHaveBeenCalledTimes(2);
  });
});

describe('the grit devices', () => {
  it('suggest Lo-fi and lend it nothing: it is no half of theirs', () => {
    for (const id of ['ps.bitcrusher', 'ps.saturator', 'ps.waveshaper', 'ps.oneSaturator']) {
      const definition = MODULE_CATALOG.get(id);
      expect(SCENE_CATALOG.forGroup(definition?.manifest.scene), id).toBe(loFi);
      expect(definition, id).not.toHaveProperty('sceneGrit');
    }
  });
});
