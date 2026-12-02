// @vitest-environment jsdom
/**
 * A realm voice booting into an embedding host that has no canvas of its own.
 *
 * With the 3D off a realm builds no compositor, so it has no canvas to lend its voices. Inside this
 * app that goes unnoticed — the page carries a `#canvas3D` for the lone-orbiter case and the
 * fallback finds it. An embedding host (the feed's realm) has no such element, and the voice used to
 * throw on construction, before it could show anything at all.
 *
 * The scene controller only STORES the element in this mode: a realm voice never renders through its
 * own canvas, and turning the 3D back on hands it the realm's renderer instead. So the fix is an
 * element, and this pins that it is one — and that a LONE orbiter, which really does need a drawing
 * surface, still says so rather than silently drawing nowhere.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const constructedWith: Loose[] = [];

vi.mock('../../src/world/WorldSceneController', () => ({
  WorldSceneController: class {
    declare renderer: Loose;
    declare camera: Loose;
    declare scene: Loose;
    declare canvas: Loose;
    constructor(canvas: Loose) {
      constructedWith.push(canvas);
      if (!canvas) throw new Error('[WorldSceneController] canvas element is required');
      this.canvas = canvas;
      this.scene = { add: vi.fn(), remove: vi.fn() };
      this.camera = {};
      this.renderer = null;
    }
    setSceneProfile() {}
    addRenderCallback() { return () => {}; }
    dispose() {}
  },
}));

let createOrbitersApp: Loose;

beforeEach(async () => {
  constructedWith.length = 0;
  document.body.innerHTML = '';
  window.localStorage.clear();
  window.history.replaceState({}, '', '/orbiter?performance=1');
  vi.resetModules();
  ({ createOrbitersApp } = await import('../../src/orbitersApp'));
});

afterEach(() => {
  window.history.replaceState({}, '', '/orbiter');
});

/**
 * A full boot needs a real WebGL stack and a real audio graph, so these stop at the question that
 * matters — WHAT the scene controller was handed. Both cases run the same resolution; only the
 * answer differs, and a later failure inside a jsdom boot says nothing about it either way.
 */
function bootAndCaptureCanvas(options: Loose) {
  let error: Loose = null;
  try {
    createOrbitersApp({
      canvasEl: null,
      mountChrome: false,
      installLifecycle: false,
      eventBus: new EventTarget(),
      ...options,
    });
  } catch (err) {
    error = err;
  }
  return { canvas: constructedWith[0], error };
}

describe('a realm voice in a host page with no canvas of its own', () => {
  it('is given an element to hold rather than being refused one', () => {
    // Exactly the feed realm's shape: the mode is on, so the realm handed over no canvas, and the
    // host page has no `#canvas3D` to fall back on.
    expect(document.getElementById('canvas3D')).toBeNull();

    const { canvas, error } = bootAndCaptureCanvas({
      voiceId: 'feed::0',
      sharedRenderer: null,
      sharedRealm: true,
      uiContainer: document.createElement('div'),
    });

    expect(canvas).toBeInstanceOf(HTMLCanvasElement);
    // Never mounted: it is a handle the controller keeps, not a surface anything draws on.
    expect(canvas.isConnected).toBe(false);
    // Whatever else a jsdom boot runs into, it is no longer the canvas.
    expect(String(error?.message ?? '')).not.toMatch(/canvas element is required/);
  });

  it('still refuses to boot a LONE orbiter with no canvas anywhere', () => {
    // A single orbiter owns its renderer and really does need a drawing surface. Papering over that
    // would leave someone looking at a blank page with nothing said.
    const { canvas, error } = bootAndCaptureCanvas({ voiceId: 'solo', sharedRealm: false });

    expect(canvas).toBeNull();
    expect(error?.message).toMatch(/canvas element is required/);
  });
});
