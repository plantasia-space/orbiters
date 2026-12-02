// @vitest-environment jsdom
/**
 * A missing visual layer takes only itself down.
 *
 * The failure this pins down: offline, a world's cloud texture could not be fetched. The textured
 * build threw, play mode fell back to the plain sphere — and handed it the SAME surface options,
 * clouds on and the same cloud URL. The plain sphere fetched the missing texture again, threw again,
 * and the card loaded with no planet at all.
 *
 * The world manager here stands in for the shared builders. By default it behaves like them: a cloud
 * texture that cannot be fetched costs the clouds and keeps the planet. With `cloudsThrow` it is the
 * worst case play mode must still survive: the cloud failure throws out of the whole build.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

vi.mock('../../src/config/performanceMode', () => ({
  isPerformanceModeEnabled: () => false,
}));
const moons = vi.hoisted(() => ({ fail: false, setups: 0 }));
vi.mock('entangled-worlds-orbiters-shared/moons', () => ({
  MoonsManager: class {
    group = {};
    async setAmount() {
      moons.setups += 1;
      if (moons.fail) throw new TypeError('Failed to fetch');
    }
    dispose() {}
  },
}));

let OrbitersPlayMode: Loose;
beforeEach(async () => {
  vi.resetModules();
  moons.fail = false;
  moons.setups = 0;
  ({ OrbitersPlayMode } = await import('../../src/orbiter/play/OrbitersPlayMode'));
});

const SURFACE = 'https://example.test/surface.ktx2';
const CLOUDS = 'https://example.test/clouds.ktx2';

/** @param missing the URLs that cannot be fetched. */
function build({ missing = [] as string[], cloudsThrow = false } = {}) {
  const children: Loose[] = [];
  const scene = {
    add: vi.fn((obj: Loose) => children.push(obj)),
    remove: vi.fn(),
    getObjectByName: (name: string) => children.find((c) => c.name === name),
    traverse: vi.fn(),
  };
  const fetched: string[] = [];
  const fetchLayer = (url: string | undefined) => {
    if (!url) return true;
    fetched.push(url);
    return !missing.includes(url);
  };
  const setMode = vi.fn(async (mode: number, options: Loose) => {
    // The surface texture: a failure is contained by the builder, the sphere is drawn without it.
    if (mode === 1) fetchLayer(options.textureUrl);
    // The clouds: a failure throws out of the whole build.
    const clouds = Boolean(options.cloudsEnabled) && fetchLayer(options.cloudsTextureUrl);
    if (options.cloudsEnabled && !clouds && cloudsThrow) throw new TypeError('Failed to fetch');
    children.push({ name: 'planet', mode, clouds });
    if (clouds) children.push({ name: 'worldCloudShell' });
  });
  const disposeCurrent = vi.fn();
  const mode = new OrbitersPlayMode({
    worldManager: { setMode, disposeCurrent, renderer: {}, flags: {} },
    scene,
    is3dOff: () => false,
  });
  const context = {
    scene,
    graphicsPreference: 'high',
    trackData: {
      entangledWorld: {
        metadata: {
          textureURL: SURFACE,
          sphere: { radius: 1 },
          clouds: { enabled: true, textureUrl: CLOUDS },
          moons: { count: 2, textureUrl: 'https://example.test/moon.ktx2' },
        },
      },
    },
  };
  const planet = () => children.find((c) => c.name === 'planet');
  return { mode, setMode, context, planet, fetched, disposeCurrent };
}

describe('when the cloud texture cannot be fetched', () => {
  it('keeps the textured planet, without clouds, in one build', async () => {
    const { mode, context, planet, setMode, fetched } = build({ missing: [CLOUDS] });

    await expect(mode.activate(context)).resolves.toBe(true);

    expect(planet()).toEqual(expect.objectContaining({ mode: 1, clouds: false }));
    expect(setMode).toHaveBeenCalledTimes(1);
    expect(fetched.filter((url) => url === CLOUDS)).toHaveLength(1);
  });

  it('still leaves a planet in the scene when the cloud layer throws TypeError(\'Failed to fetch\')', async () => {
    const { mode, context, planet, disposeCurrent, fetched } = build({ missing: [CLOUDS], cloudsThrow: true });

    await expect(mode.activate(context)).resolves.toBe(true);

    expect(planet()).toBeDefined();
    expect(disposeCurrent).not.toHaveBeenCalled();
    // The plain sphere fallback does not ask for the missing texture again.
    expect(fetched.filter((url) => url === CLOUDS)).toHaveLength(1);
  });

  it('reports the clouds as off in the render state', async () => {
    const { mode, context } = build({ missing: [CLOUDS] });

    await mode.activate(context);

    expect((window as Loose).__orbitersWorldRenderState).toEqual(expect.objectContaining({ cloudsEnabled: false }));
  });

  it('reports drawn clouds as on (control)', async () => {
    const { mode, context } = build();

    await mode.activate(context);

    expect((window as Loose).__orbitersWorldRenderState).toEqual(expect.objectContaining({ cloudsEnabled: true }));
  });

  it('a superseded activation does not retry over the newer card\'s world', async () => {
    // The stale activation's cloud failure lands after a newer one installed its world. A retry
    // would be a fresh `setMode` and replace that world, even though the retry itself succeeds.
    const { mode, context, setMode } = build();
    let failFirst: Loose;
    setMode.mockImplementationOnce(() => new Promise((_, reject) => { failFirst = reject; }));

    const first = mode.activate(context);
    await mode.activate(context);
    const callsAfterNewer = setMode.mock.calls.length;

    failFirst(new TypeError('Failed to fetch'));
    await expect(first).resolves.toBe(true);

    expect(setMode).toHaveBeenCalledTimes(callsAfterNewer);
  });
});

describe('the plain sphere', () => {
  it('gets cloudsEnabled: false and no cloud URL after the textured attempt fails', async () => {
    // The plain sphere must be dependency-free, not a copy of the options that just failed.
    const setMode = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(undefined);
    const { mode, context } = build();
    mode.worldManager.setMode = setMode;

    await expect(mode.activate(context)).resolves.toBe(true);

    expect(setMode).toHaveBeenCalledTimes(2);
    const [plainMode, plainOptions] = setMode.mock.calls[1];
    expect(plainMode).toBe(3);
    expect(plainOptions.cloudsEnabled).toBe(false);
    expect(plainOptions.cloudsTextureUrl).toBeUndefined();
    expect(plainOptions.textureUrl).toBeUndefined();
  });
});

describe('when the moons cannot be built', () => {
  it('keeps the planet, with clouds and texture as saved', async () => {
    moons.fail = true;
    const { mode, context, planet, setMode } = build();

    await expect(mode.activate(context)).resolves.toBe(true);

    expect(planet()).toEqual(expect.objectContaining({ mode: 1, clouds: true }));
    expect(setMode).toHaveBeenCalledTimes(1);
    expect(moons.setups).toBe(1);
  });
});
