// @vitest-environment jsdom
/**
 * Giving the 3D up, and building it back.
 *
 * The claim this file has to defend is RELEASE, not hide: the sky's buffers are disposed, the ring
 * stops computing an amplitude as well as drawing one, the world's contents are shed and the renderer
 * is given up. A version of this mode that only set `visible = false` would pass a "looks empty" test
 * and keep every byte of GPU memory and every frame of work — which is the entire cost the mode
 * exists to remove.
 *
 * The other claim is ORDER. Contents are released while the renderer is still alive, and the renderer
 * is rebuilt before the contents come back. Reversed, the first leaks and the second binds textures
 * to a context that no longer exists — neither of which shows up as a failure anywhere near here.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stand-ins for the controller, the oscilloscope and the sky texture
type Loose = any;
import { createSceneProfileController } from '../../src/world/sceneProfileController';
import { GRAPHICS_PRESETS } from '../../src/config/performance';

const destroyOscilloscopeOverlay = vi.fn();
const ensureOscilloscopeOverlay = vi.fn();
const updateOscilloscopePerformanceProfile = vi.fn();

vi.mock('../../src/world/Scene', () => ({
  destroyOscilloscopeOverlay: (...a: Loose[]) => destroyOscilloscopeOverlay(...a),
  ensureOscilloscopeOverlay: (...a: Loose[]) => ensureOscilloscopeOverlay(...a),
  updateOscilloscopePerformanceProfile: (...a: Loose[]) => updateOscilloscopePerformanceProfile(...a),
}));

/**
 * The background module is stood in for so this file can read what the seam ASKED for.
 * `SceneSpace.test.ts` covers the owner's own half; here the claim is that the renderer and the
 * quality reach it at all.
 */
const applySpaceBackground = vi.fn();
vi.mock('../../src/world/SceneSpace', () => ({
  applySpaceBackground: (...a: Loose[]) => applySpaceBackground(...a),
}));

/** The last `{ enabled, renderer, light }` the seam asked the background owner for. */
const lastBackgroundRequest = (enabled: boolean) =>
  applySpaceBackground.mock.calls.map(([, options]) => options).filter((o) => o.enabled === enabled).at(-1);

function fakeCubeTexture() {
  return {
    isTexture: true,
    isCubeTexture: true,
    dispose: vi.fn(),
  } as Loose;
}

function makeScene() {
  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  hemi.name = 'ew_HemisphereLight';
  const ambient = new THREE.AmbientLight(0xffffff, 1);
  ambient.name = 'ew_AmbientLight';
  scene.add(hemi);
  scene.add(ambient);
  scene.background = fakeCubeTexture();
  return scene;
}

function build(overrides: Loose = {}) {
  const scene = overrides.scene ?? makeScene();
  /** Every ordered step both halves take, so the sequence itself can be asserted. */
  const order: string[] = [];
  const worldController = {
    isRealmVoice: overrides.isRealmVoice ?? false,
    /** Read live by the seam, the way the real controller republishes it on every profile switch. */
    renderer: overrides.renderer ?? { id: 'renderer' },
    setSceneProfile: vi.fn((profile: string) => order.push(`renderer:${profile}`)),
  } as Loose;
  const shedWorld = vi.fn(async () => { order.push('contents:shed'); });
  let rebuildGate: Promise<void> | null = null;
  const rebuildWorld = vi.fn(async () => {
    if (rebuildGate) await rebuildGate;
    order.push('contents:rebuild');
  });
  const setBackdropVisible = vi.fn((visible: boolean) => { order.push(`backdrop:${visible ? 'on' : 'off'}`); });
  const controller = createSceneProfileController({
    worldController,
    scene,
    oscilloscope: overrides.oscilloscope ?? { id: 'osc', enabled: true },
    getGraphicsProfile: () => overrides.graphicsProfile ?? GRAPHICS_PRESETS.HIGH,
    shedWorld,
    rebuildWorld,
    setBackdropVisible,
  });
  return {
    controller, scene, worldController, shedWorld, rebuildWorld, setBackdropVisible, order,
    /** Hold the rebuild open, the way a real `setMode('play')` holds it open decoding textures. */
    holdRebuild() {
      let release!: () => void;
      rebuildGate = new Promise<void>((resolve) => { release = resolve; });
      return () => { rebuildGate = null; release(); };
    },
  };
}

beforeEach(() => {
  destroyOscilloscopeOverlay.mockReset();
  ensureOscilloscopeOverlay.mockReset();
  updateOscilloscopePerformanceProfile.mockReset();
  applySpaceBackground.mockReset();
});

describe('giving the 3D up', () => {
  it('asks the background owner to take the sky DOWN, and does it while the renderer lives', async () => {
    // Releasing is the owner's job (see `SceneSpace.test.ts`); what this seam has to get right is
    // asking for it BEFORE the renderer is given up, so three.js frees the sky through a context
    // that is still alive.
    const { controller, scene, worldController } = build();

    await controller.apply(true);

    expect(applySpaceBackground).toHaveBeenCalledWith(scene, expect.objectContaining({ enabled: false }));
    expect(applySpaceBackground.mock.invocationCallOrder[0])
      .toBeLessThan(worldController.setSceneProfile.mock.invocationCallOrder[0]);
  });

  it('turns the ring OFF as well as removing it, so nothing computes an amplitude', async () => {
    const oscilloscope = { enabled: true, setEnabled: vi.fn() };
    const { controller } = build({ oscilloscope });

    await controller.apply(true);

    expect(oscilloscope.setEnabled).toHaveBeenCalledWith(false);
    expect(destroyOscilloscopeOverlay).toHaveBeenCalledWith(oscilloscope);
  });

  it('tells the scene controller to stop the 3D', async () => {
    const { controller, worldController } = build();

    await controller.apply(true);

    expect(worldController.setSceneProfile).toHaveBeenCalledWith('off');
  });

  it('sheds the contents BEFORE giving up the renderer', async () => {
    // Reversed, three.js would be asked to free GPU resources through a context that is already gone.
    const { controller, order } = build();

    await controller.apply(true);

    expect(order).toEqual(['contents:shed', 'renderer:off', 'backdrop:on']);
  });

});

describe('building the 3D back', () => {
  it('builds the renderer BEFORE the contents', async () => {
    // The moons bind their compressed textures to a renderer at build time, so it has to be the one
    // that will draw them.
    const { controller, order } = build();
    await controller.apply(true);
    order.length = 0;

    await controller.apply(false);

    expect(order).toEqual(['backdrop:off', 'renderer:full', 'contents:rebuild']);
  });

  it('never has the backdrop and the planet up at once', async () => {
    // They occupy the same space. Going off, the black arrives only once the 3D is released; coming
    // back, it leaves before anything is rebuilt. Read as a timeline, the two are never both on.
    const { controller, order } = build();

    await controller.apply(true);
    await controller.apply(false);

    const backdropUp = order.indexOf('backdrop:on');
    expect(backdropUp).toBeGreaterThan(order.indexOf('renderer:off'));
    expect(order.indexOf('backdrop:off')).toBeLessThan(order.indexOf('renderer:full'));
  });


  it('restores the ring only when it was on, because that is a saved design choice', async () => {
    const oscilloscope = { enabled: false, setEnabled: vi.fn() };
    const { controller } = build({ oscilloscope });

    await controller.apply(true);
    await controller.apply(false);

    expect(ensureOscilloscopeOverlay).not.toHaveBeenCalled();
  });

  it('restores a ring that WAS on', async () => {
    const oscilloscope = { enabled: true, setEnabled: vi.fn() };
    const { controller, scene } = build({ oscilloscope });

    await controller.apply(true);
    await controller.apply(false);

    expect(ensureOscilloscopeOverlay).toHaveBeenCalledWith(oscilloscope, scene);
  });

  it('hands the background owner the renderer this voice draws through', async () => {
    // The sky's buffers and its shared glow bind to ONE WebGL context: the one that draws it.
    const { controller, worldController } = build();
    await controller.apply(true);

    await controller.apply(false);

    expect(lastBackgroundRequest(true).renderer).toBe(worldController.renderer);
  });

  it('reads the renderer at the moment it asks, because a realm swaps the one its voices share', async () => {
    const { controller, worldController } = build({ isRealmVoice: true });
    await controller.apply(true);
    // What a realm does between the two halves: the compositor is rebuilt and the voices are handed
    // the new renderer before their own subscriptions run.
    const rebuilt = { id: 'renderer-after-realm-swap' };
    worldController.renderer = rebuilt;

    await controller.apply(false);

    expect(lastBackgroundRequest(true).renderer).toBe(rebuilt);
  });

  it('asks for the light sky (stars, no glow) on LOW only', async () => {
    const low = build({ graphicsProfile: GRAPHICS_PRESETS.LOW });
    await low.controller.apply(true);
    await low.controller.apply(false);
    expect(lastBackgroundRequest(true).light).toBe(true);

    applySpaceBackground.mockReset();
    const high = build({ graphicsProfile: GRAPHICS_PRESETS.HIGH });
    await high.controller.apply(true);
    await high.controller.apply(false);
    expect(lastBackgroundRequest(true).light).toBe(false);
  });

  it('rebuilds the ring from the real graphics quality, not from what the mode was using', async () => {
    const { controller } = build();

    await controller.apply(true);
    await controller.apply(false);

    expect(updateOscilloscopePerformanceProfile).toHaveBeenCalledWith(
      expect.anything(),
      GRAPHICS_PRESETS.HIGH,
    );
  });
});

describe('a voice in a realm', () => {
  it('leaves the renderer to the realm, which owns the one every voice shares', async () => {
    // A voice switching the shared renderer would be destroying and rebuilding its siblings' too.
    const { controller, worldController, shedWorld } = build({ isRealmVoice: true });

    await controller.apply(true);

    expect(worldController.setSceneProfile).not.toHaveBeenCalled();
    expect(shedWorld).toHaveBeenCalled();
  });

  it('still sheds and rebuilds its OWN scene contents', async () => {
    const { controller, shedWorld, rebuildWorld } = build({ isRealmVoice: true });

    await controller.apply(true);
    await controller.apply(false);

    expect(shedWorld).toHaveBeenCalledTimes(1);
    expect(rebuildWorld).toHaveBeenCalledTimes(1);
  });
});

describe('a switch that lands too late', () => {
  it('sheds a world whose rebuild finished after the mode went off again', async () => {
    // The rebuild is the long half — a real one sits inside `setMode('play')` decoding textures. A
    // toggle back off during that window sheds a world that is not there yet, gives up the renderer
    // and raises the black; then the rebuild lands and puts the world back. Left alone the mode is
    // "off" with a whole scene rendering underneath an opaque backdrop, which is precisely the cost
    // the mode exists to remove — and in a realm nothing else would ever stop it.
    const { controller, shedWorld, order, holdRebuild } = build();
    await controller.apply(true);

    const releaseRebuild = holdRebuild();
    const goingOn = controller.apply(false);
    // Superseded while the rebuild is still open.
    await controller.apply(true);
    releaseRebuild();
    await goingOn;

    // The rebuild did land — and was undone rather than left standing.
    expect(order.filter((s) => s === 'contents:rebuild')).toHaveLength(1);
    expect(order[order.length - 1]).toBe('contents:shed');
    expect(shedWorld).toHaveBeenCalledTimes(3);
  });

  it('leaves an uncontested rebuild alone', async () => {
    const { controller, shedWorld, order } = build();
    await controller.apply(true);
    await controller.apply(false);

    // Nothing superseded it, so nothing undoes it.
    expect(order[order.length - 1]).toBe('contents:rebuild');
    expect(shedWorld).toHaveBeenCalledTimes(1);
  });
});

describe('idempotence', () => {
  it('re-applying the same state does nothing', async () => {
    const { controller, worldController } = build();

    await expect(controller.apply(true)).resolves.toBe(true);
    await expect(controller.apply(true)).resolves.toBe(false);
    expect(worldController.setSceneProfile).toHaveBeenCalledTimes(1);
  });

  it('reports which state it is in', async () => {
    const { controller } = build();

    await controller.apply(true);
    expect(controller.is3dOff).toBe(true);

    await controller.apply(false);
    expect(controller.is3dOff).toBe(false);
  });
});

describe('toggles arriving faster than a rebuild', () => {
  it('does not give up a renderer that a later switch has already asked for', async () => {
    // A toggle is a user gesture and can land mid-rebuild. The superseded half has to stop rather
    // than finish into a scene that has already moved on.
    let releaseShed!: () => void;
    const scene = makeScene();
    const worldController = { isRealmVoice: false, setSceneProfile: vi.fn() } as Loose;
    const controller = createSceneProfileController({
      worldController,
      scene,
      oscilloscope: { enabled: true, setEnabled: vi.fn() } as Loose,
      getGraphicsProfile: () => GRAPHICS_PRESETS.HIGH,
      shedWorld: () => new Promise<void>((resolve) => { releaseShed = resolve; }),
      rebuildWorld: async () => {},
    });

    const going = controller.apply(true);
    // The user changes their mind while the world is still being shed.
    await controller.apply(false);
    releaseShed();
    await going;

    expect(worldController.setSceneProfile).not.toHaveBeenCalledWith('off');
  });
});
