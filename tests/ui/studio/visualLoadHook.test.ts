// @vitest-environment jsdom
/**
 * The load meter's Visuals reading in the Studio: it rides the scene's frame clock once the scene is
 * there, reads it about once a second, drops it when the tab is hidden, and lets go on unmount.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DrawProbe, SceneClock, SceneFrames } from '../../../src/visual/scene/runtime';
import type { VisualReading } from '../../../src/ui/react/studio/load/LoadMeter';

type OnFrame = (clock: SceneClock) => void;
const callbacks = new Set<OnFrame>();
let probe: DrawProbe | null = null;
const clock: SceneFrames = {
  addRenderCallback: (callback) => { callbacks.add(callback); },
  removeRenderCallback: (callback) => { callbacks.delete(callback); },
  setDrawProbe: (next) => { probe = next; },
};
let frames: SceneFrames | null = null;
let drawing: { modules: string[]; on: number } | null = null;
const scene = { previewVoice: () => null, frames: () => frames, drawing: () => drawing };
vi.mock('../../../src/ui/react/engine/EngineContext', () => ({ useEngineScene: () => scene }));

const { useVisualLoad } = await import('../../../src/ui/react/studio/load/LoadMeter');

let seen: VisualReading | null = null;
function Probe() {
  seen = useVisualLoad(true);
  return null;
}

let now = 0;
/** The scene draws for `ms` at `frameMs` a frame, and the meter's clock moves with it. */
function draw(frameMs: number, ms: number) {
  act(() => {
    for (let t = 0; t < ms; t += frameMs) {
      now += frameMs;
      for (const callback of callbacks) callback({ nowSec: now / 1000, dtSec: frameMs / 1000 });
      vi.advanceTimersByTime(frameMs);
    }
  });
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  frames = null;
  drawing = null;
  probe = null;
  seen = null;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  callbacks.clear();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the Visuals reading of the load meter', () => {
  it('waits for the scene, then reads how this device draws it', () => {
    act(() => root!.render(h(Probe)));
    expect(seen).toBeNull();
    expect(callbacks.size).toBe(0);

    // The scene is built after the Studio opened.
    frames = clock;
    act(() => { vi.advanceTimersByTime(1000); });
    expect(callbacks.size).toBe(1);

    draw(16, 2100);
    expect(seen!.step).toBe('light');

    // A heavy scene visibly moves it.
    draw(40, 6000);
    expect(seen!.step).toBe('tooHeavy');
  });

  it('fills with the share of a frame the scene takes, and says which modules draw', () => {
    frames = clock;
    drawing = { modules: ['ps.scene.glow'], on: 3 };
    act(() => root!.render(h(Probe)));
    draw(1000 / 60, 2100);
    // Smooth, and nothing timed yet.
    expect(seen).toMatchObject({ step: 'light', share: null, modules: ['ps.scene.glow'], on: 3 });

    // The scene got heavier without dropping a frame: the reading moves all the same.
    for (let i = 0; i < 5; i += 1) probe!.onDraw(9, 140, 52000);
    draw(1000 / 60, 1100);
    expect(seen).toMatchObject({ step: 'medium', fps: 60, calls: 140, triangles: 52000 });
    expect(seen!.share).toBeCloseTo(0.54);
  });

  it('drops the reading when the scene stops drawing or the tab is hidden', () => {
    frames = clock;
    act(() => root!.render(h(Probe)));
    draw(16, 2100);
    expect(seen).not.toBeNull();

    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    draw(16, 1100);
    expect(seen).toBeNull();
    hidden.mockReturnValue(false);
    draw(16, 1100);
    expect(seen).not.toBeNull();

    // No frames at all: the 3D is off, or the Studio sits idle behind something.
    act(() => { now += 3000; vi.advanceTimersByTime(3000); });
    expect(seen).toBeNull();
  });

  it('lets go of the frame clock when the Studio closes', () => {
    frames = clock;
    act(() => root!.render(h(Probe)));
    expect(callbacks.size).toBe(1);
    expect(probe).not.toBeNull();
    act(() => root!.unmount());
    root = null;
    expect(callbacks.size).toBe(0);
    expect(probe).toBeNull();
  });
});
