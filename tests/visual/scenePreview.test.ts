import { describe, expect, it, vi } from 'vitest';

import { resolveSceneCost } from '../../src/visual/scene/cost';
import { createPreviewStage, type PreviewTarget, type Stage } from '../../src/visual/scene/previewStage';
import type { SceneFrame, SceneModuleDefinition } from '../../src/visual/scene/types';
import testGlowModule from '../../src/visual/modules/testGlow/v1';

function harness(preset = 'MID') {
  const renders = vi.fn();
  const pose = vi.fn();
  const fakeStage: Stage = {
    renderer: { domElement: {} as HTMLCanvasElement, render: renders, setSize: vi.fn(), setPixelRatio: vi.fn(), dispose: vi.fn() },
    scene: { name: '', visible: true, parent: null, add: vi.fn(), remove: vi.fn() },
    camera: {},
    canvas: { overlay: { name: '', visible: true, parent: null, add: vi.fn(), remove: vi.fn() }, element: () => null, bodyRadius: () => 1 },
    pose,
    dispose: vi.fn(),
  };
  const createStage = vi.fn(() => fakeStage);
  const state = { preset };
  // The next frame, run by hand.
  const queued: (() => void)[] = [];
  const stage = createPreviewStage({ createStage, schedule: (run) => queued.push(run) });
  const frame = () => queued.splice(0).forEach((run) => run());
  const voice = () => ({ sceneRuntime: { cost: () => resolveSceneCost(state.preset, false) } });
  const card = (scene: Record<string, number> = { amount: 80, size: 1.6 }): PreviewTarget => ({
    canvas: { width: 170, height: 110, getContext: () => ({ clearRect: vi.fn(), drawImage: vi.fn() }) } as unknown as HTMLCanvasElement,
    definition, scene: () => scene, device: () => ({}), voice,
  });
  return { stage, renders, pose, createStage, state, frame, queued, card };
}

const disposed = vi.fn();
const frames: SceneFrame[] = [];
const update = vi.fn((frame: SceneFrame) => { frames.push({ ...frame, audio: { ...frame.audio } }); });
const definition: SceneModuleDefinition = { ...testGlowModule, create: vi.fn(() => ({ update, dispose: disposed })) };

describe('the Scene previews', () => {
  it('draw a still, once per frame however often a card asks, and leave nothing mounted', () => {
    const h = harness();
    const a = h.card();
    h.stage.still(a);
    h.stage.still(a);
    h.stage.still(a);
    expect(h.renders).not.toHaveBeenCalled();
    h.frame();
    expect(h.renders).toHaveBeenCalledTimes(1);
    expect(disposed).toHaveBeenCalledTimes(1);
    // Two cards asking in one frame: one pass, a still each.
    h.stage.still(h.card());
    h.stage.still(h.card());
    expect(h.queued).toHaveLength(1);
    h.frame();
    expect(h.renders).toHaveBeenCalledTimes(3);
    expect(h.createStage).toHaveBeenCalledTimes(1);
  });

  it('show one fixed moment: the same frame for the same values, posed, at the card\'s quality', () => {
    const h = harness('HIGH');
    frames.length = 0;
    h.stage.still(h.card({ amount: 80, size: 1.6 }));
    h.frame();
    h.stage.still(h.card({ amount: 80, size: 1.6 }));
    h.frame();
    expect(frames[0]).toEqual(frames[1]);
    expect(h.pose).toHaveBeenCalledTimes(2);
    expect(definition.create).toHaveBeenLastCalledWith(expect.anything(), 'high');
    // Another value changes that value only.
    h.stage.still(h.card({ amount: 80, size: 2.4 }));
    h.frame();
    expect({ ...frames[2], scene: frames[0].scene }).toEqual(frames[0]);
    expect(frames[2].scene).toEqual({ amount: 80, size: 2.4 });
  });

  it('drop a card\'s pending still when it goes away', () => {
    const h = harness();
    const a = h.card();
    h.stage.still(a);
    h.stage.forget(a.canvas);
    h.frame();
    expect(h.renders).not.toHaveBeenCalled();
  });
});

describe('the page preview stage', () => {
  it('is one stage for every card, gone with the last', async () => {
    const { acquireScenePreview } = await import('../../src/visual/scene/previewStage');
    const a = acquireScenePreview();
    const b = acquireScenePreview();
    expect(b.stage).toBe(a.stage);
    a.release();
    a.release();
    const c = acquireScenePreview();
    expect(c.stage).toBe(b.stage);
    b.release();
    c.release();
    const d = acquireScenePreview();
    expect(d.stage).not.toBe(a.stage);
    d.release();
  });
});
