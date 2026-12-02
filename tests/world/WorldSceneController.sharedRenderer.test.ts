// @vitest-environment jsdom
/**
 * WorldSceneController `sharedRenderer` mode (the multi-orbiter compositor seam).
 *
 * Single-orbiter (no sharedRenderer) constructs a real THREE.WebGLRenderer, which jsdom can't back, so
 * that path is browser-verified. This pins the SHARED path (renderer injected, no WebGL): the controller
 * borrows the renderer, never owns the loop / resize / window globals, and never disposes what it borrowed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WorldSceneController, type SceneFrameClock } from '../../src/world/WorldSceneController';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- fakes of the renderer and the window slots the controller publishes
type Loose = any;
/** The window slots the controller publishes (or must not). */
const win = window as Loose;

function fakeSharedRenderer() {
  return {
    domElement: document.createElement('canvas'),
    setViewport: vi.fn(),
    setScissor: vi.fn(),
    setScissorTest: vi.fn(),
    render: vi.fn(),
    dispose: vi.fn(),
    setSize: vi.fn(),
    setPixelRatio: vi.fn(),
    shadowMap: { enabled: true },
    info: { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } },
  } as Loose;
}

let canvas: HTMLCanvasElement;
beforeEach(() => {
  canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
});
afterEach(() => {
  delete win.__EW_RENDERER;
  delete win.__orbitersSetViewportInset;
  delete win.__orbitersFrameStats;
  canvas.remove();
});

describe('WorldSceneController — sharedRenderer mode', () => {
  it('borrows the renderer and installs NONE of the single-orbiter realm globals', () => {
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared });

    expect(c.renderer).toBe(shared);
    expect(c._ownsRenderer).toBe(false);
    // The compositor owns these — a borrowed-renderer voice must not touch them.
    expect(win.__EW_RENDERER).toBeUndefined();
    expect(win.__orbitersSetViewportInset).toBeUndefined();
    c.dispose();
  });

  // Frame stats are the deliberate exception to "a borrowed-renderer voice installs no globals": a
  // room with several voices is the case most worth measuring, and it is exactly the case where
  // nobody owns the renderer. One voice takes the readout for the realm; the rest stay quiet.
  it('lets ONE voice publish the realm frame stats, and hands them back on dispose', () => {
    const first = new WorldSceneController(canvas, { sharedRenderer: fakeSharedRenderer() });
    expect(win.__orbitersFrameStats).toBeDefined();
    const claimed = win.__orbitersFrameStats;

    const second = new WorldSceneController(canvas, { sharedRenderer: fakeSharedRenderer() });
    // Not overwritten — N voices publishing the same realm's frame rate is N copies of one number.
    expect(win.__orbitersFrameStats).toBe(claimed);

    second.dispose();
    expect(win.__orbitersFrameStats).toBe(claimed);

    first.dispose();
    // Released, so a room whose first tile is removed does not lose its readout for good.
    expect(win.__orbitersFrameStats).toBeUndefined();
  });

  it('measures the realm frame rate from the compositor’s per-frame call', () => {
    const c = new WorldSceneController(canvas, { sharedRenderer: fakeSharedRenderer() });
    const rect = { x: 0, y: 0, width: 100, height: 100 };
    c.renderViewport(rect);
    c.renderViewport(rect);
    c.renderViewport(rect);
    expect(win.__orbitersFrameStats.sampleCount).toBeGreaterThan(0);
    c.dispose();
  });

  // Regression: switching performance mode in a multi-orbiter view left the planet stretched into an
  // oval, in both directions. The profile switch was re-fitting the renderer and the camera from the
  // CANVAS box — which in a shared realm is the whole realm canvas, not this voice's cell — and the
  // compositor only re-supplies the cell aspect on a layout change, so the wrong aspect stuck.
  it('stopping and restarting the 3D does NOT resize the borrowed renderer or refit the camera', () => {
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared });
    c.setViewportSize(400, 300);
    const aspectBefore = c.camera.aspect;

    expect(c.setSceneProfile('off')).toBe(true);

    expect(c.camera.aspect).toBe(aspectBefore);
    expect(shared.setSize).not.toHaveBeenCalled();
    expect(shared.setPixelRatio).not.toHaveBeenCalled();
    // The shadow map is realm-wide too — one voice must not turn it off for its siblings.
    expect(shared.shadowMap.enabled).toBe(true);
    // Borrowed, so giving it up must not dispose it — the siblings are still drawing with it.
    expect(shared.dispose).not.toHaveBeenCalled();

    // ...and the realm handing it back must not stomp any of that either.
    expect(c.setSceneProfile('full', { sharedRenderer: shared })).toBe(true);
    expect(c.renderer).toBe(shared);
    expect(c.camera.aspect).toBe(aspectBefore);
    expect(shared.setSize).not.toHaveBeenCalled();
    c.dispose();
  });

  it('refuses to build a renderer of its own when the realm has not handed one back', () => {
    // Left to fall through, the voice would create a second context on the realm's canvas and start
    // its own loop against it — one voice drawing over the whole realm.
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared });
    c.setSceneProfile('off');

    c.setSceneProfile('full');

    expect(c.renderer).toBeNull();
    expect(c.sceneProfile).toBe('off');
    c.dispose();
  });

  it('keeps the post-pass slot when the 3D stops, without disposing a pass it does not own', () => {
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared });
    const pass = { render: vi.fn(), dispose: vi.fn() };
    c.setPostPass(pass);

    c.setSceneProfile('off');

    // Its owner (the voice's frame pass) installed it while an effect holds it: it stays for the
    // 3D's return, and only its owner frees it.
    expect(c._postPass).toBe(pass);
    expect(pass.dispose).not.toHaveBeenCalled();
    c.dispose();
  });

  it('renderViewport runs the per-frame callbacks then scissor-renders this voice into the rect', () => {
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared });
    const cb = vi.fn();
    c.addRenderCallback(cb);

    const rect = { x: 10, y: 20, width: 300, height: 400 };
    c.renderViewport(rect);

    expect(cb).toHaveBeenCalledTimes(1);
    expect(shared.setViewport).toHaveBeenCalledWith(10, 20, 300, 400);
    expect(shared.setScissor).toHaveBeenCalledWith(10, 20, 300, 400);
    expect(shared.setScissorTest).toHaveBeenCalledWith(true);
    expect(shared.render).toHaveBeenCalledWith(c.scene, c.camera);
    c.dispose();
  });

  it('renderViewport is a no-op while paused (setRenderActive(false)) or disposed', () => {
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared });

    c.setRenderActive(false); // shared mode: flips the flag, no rAF to cancel
    expect(c.renderActive).toBe(false);
    c.renderViewport({ x: 0, y: 0, width: 100, height: 100 });
    expect(shared.render).not.toHaveBeenCalled();

    c.setRenderActive(true);
    c.renderViewport({ x: 0, y: 0, width: 100, height: 100 });
    expect(shared.render).toHaveBeenCalledTimes(1);

    c.dispose();
    c.renderViewport({ x: 0, y: 0, width: 100, height: 100 });
    expect(shared.render).toHaveBeenCalledTimes(1); // still once — disposed is inert
  });

  it('passes the frame clock to callbacks: reused object, clamped dt, reset on pause', () => {
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared });
    const frames: { ref: SceneFrameClock; nowSec: number; dtSec: number }[] = [];
    // Retaining the object across frames is exactly what callers must NOT do —
    // this test does it deliberately to pin the reuse contract.
    c.addRenderCallback((frame) => frames.push({ ref: frame, nowSec: frame.nowSec, dtSec: frame.dtSec }));

    const nowSpy = vi.spyOn(performance, 'now');
    nowSpy.mockReturnValue(1000);
    c.renderViewport({ x: 0, y: 0, width: 100, height: 100 });
    nowSpy.mockReturnValue(1016);
    c.renderViewport({ x: 0, y: 0, width: 100, height: 100 });
    // A 2s gap (backgrounded tab) is clamped to 0.5s.
    nowSpy.mockReturnValue(3016);
    c.renderViewport({ x: 0, y: 0, width: 100, height: 100 });

    expect(frames[0].dtSec).toBe(0); // first frame has no predecessor
    expect(frames[0].nowSec).toBeCloseTo(1, 6);
    expect(frames[1].dtSec).toBeCloseTo(0.016, 6);
    expect(frames[2].dtSec).toBe(0.5);
    // One reused object — no per-frame allocation.
    expect(frames[1].ref).toBe(frames[0].ref);

    // Pause resets the clock: the first resumed frame reports dt 0, not the pause.
    c.setRenderActive(false);
    c.setRenderActive(true);
    nowSpy.mockReturnValue(9000);
    c.renderViewport({ x: 0, y: 0, width: 100, height: 100 });
    expect(frames[3].dtSec).toBe(0);

    nowSpy.mockRestore();
    c.dispose();
  });

  it('setViewportSize re-aspects the camera to the cell', () => {
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared });
    c.setViewportSize(800, 400);
    expect(c.camera.aspect).toBeCloseTo(2);
    c.dispose();
  });

  it('dispose does NOT dispose the borrowed renderer (the compositor owns it)', () => {
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared });
    c.dispose();
    expect(shared.dispose).not.toHaveBeenCalled();
  });
});

/**
 * The readout is how the mode is checked on the machine it exists for. A black viewport looks
 * identical whether we stopped rendering or merely drew nothing, and only this says which — so it has
 * to keep reporting in the mode it reports on, and it must not be left frozen on the last frame
 * before the toggle, which would answer its own question wrongly.
 */
describe('the fps overlay with the 3D off', () => {
  it('says the 3D is off rather than showing the last frame it saw', () => {
    const shared = fakeSharedRenderer();
    shared.info.memory.geometries = 12;
    const c = new WorldSceneController(canvas, { sharedRenderer: shared, showFpsOverlay: true });
    // A frame's worth of numbers, so there is something stale to be left behind.
    c.renderViewport({ x: 0, y: 0, width: 10, height: 10 });
    c.renderViewport({ x: 0, y: 0, width: 10, height: 10 });

    c.setSceneProfile('off');

    const text = document.querySelector('body')!.textContent;
    expect(text).toContain('3D OFF');
    expect(text).toContain('CONTEXT none');
    expect(text).toContain('LOOP none');
    expect(text).not.toContain('FPS');
    c.dispose();
  });

  it('zeroes the allocation counts, which is the evidence the scene was released not hidden', () => {
    const shared = fakeSharedRenderer();
    shared.info.memory.geometries = 12;
    shared.info.memory.textures = 7;
    const c = new WorldSceneController(canvas, { sharedRenderer: shared, showFpsOverlay: true });
    c.renderViewport({ x: 0, y: 0, width: 10, height: 10 });
    c.renderViewport({ x: 0, y: 0, width: 10, height: 10 });

    c.setSceneProfile('off');

    expect(document.querySelector('body')!.textContent).toContain('GEO 0  TEX 0');
    c.dispose();
  });

  it('reports the frame numbers again once the realm hands the renderer back', () => {
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared, showFpsOverlay: true });
    c.setSceneProfile('off');

    c.setSceneProfile('full', { sharedRenderer: shared });

    const text = document.querySelector('body')!.textContent;
    expect(text).not.toContain('3D OFF');
    expect(text).toContain('FPS');
    c.dispose();
  });
});

describe('the frame stats handle with the 3D off', () => {
  it('reports the profile, so tooling can tell "stopped" from "drawing nothing"', () => {
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared });

    c.setSceneProfile('off');

    expect(win.__orbitersFrameStats?.sceneProfile).toBe('off');
    expect(win.__orbitersFrameStats?.fps).toBe(0);
    c.dispose();
  });
});

describe('no renderer means no drawing', () => {
  it('refuses to render a viewport once the 3D is off', () => {
    const shared = fakeSharedRenderer();
    const c = new WorldSceneController(canvas, { sharedRenderer: shared });
    c.setSceneProfile('off');

    c.renderViewport({ x: 0, y: 0, width: 10, height: 10 });

    expect(shared.render).not.toHaveBeenCalled();
    expect(shared.setScissorTest).not.toHaveBeenCalled();
    c.dispose();
  });
});

describe('booting straight into the mode', () => {
  it('paints the readout at boot, because that path never TRANSITIONS into the mode', () => {
    // Regression found on a real page: with `?performance=1` the profile is already 'off' when the
    // overlay is created, so nothing ever repaints it and it sat on its "FPS --" placeholder — the
    // readout saying nothing about the one thing it exists to answer.
    const c = new WorldSceneController(canvas, {
      sharedRenderer: fakeSharedRenderer(),
      sceneProfile: 'off',
      showFpsOverlay: true,
    });

    expect(document.querySelector('[data-role="fps-overlay"]')!.textContent).toContain('3D OFF');
    c.dispose();
  });
});
