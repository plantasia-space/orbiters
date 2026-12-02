// @vitest-environment jsdom
/**
 * Who owns the sky, and which sky it is.
 *
 * The sky behind a scene is the REAL night sky: the stars seen from the world's host star, from the
 * backend's file for it, or Earth's sky for a world with no planet. Nothing is invented. This module
 * only switches it — up once the 3D is on AND the world is known, down synchronously while the
 * renderer still lives — and the shared package draws it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stand-ins for the shared sky and the renderer
type Loose = any;

const createSky = vi.fn();
vi.mock('entangled-worlds-orbiters-shared/sky', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createSky: (...a: Loose[]) => createSky(...a),
  parseWorldSky: (buffer: Loose) => ({ file: buffer.file }),
}));
vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test/v1' }));

let space: typeof import('../../src/world/SceneSpace');
let fetched: string[];
let missing: Set<string>;

function fakeSky() {
  return {
    object: new THREE.Group(),
    setParams: vi.fn(),
    setWorld: vi.fn(),
    update: vi.fn(),
    dispose: vi.fn(),
  };
}

/** A world release as the app holds one: its host star's planet, and the look its author saved. */
function world(planet: string | null, starfield?: object) {
  return {
    metadata: {
      step_one: { astronomical_body: planet ? { exoplanetId: planet } : {} },
      ...(starfield ? { entangledWorldPreview: { starfield } } : {}),
    },
  };
}

const renderer = { id: 'renderer', getPixelRatio: () => 2, domElement: { height: 900 } } as Loose;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const lastSky = () => createSky.mock.results.at(-1)?.value;

async function shown(planet: string | null, options: { light?: boolean; starfield?: object } = {}) {
  const scene = new THREE.Scene();
  space.setSkyWorld(scene, world(planet, options.starfield));
  space.applySpaceBackground(scene, { enabled: true, renderer, light: options.light });
  await settle();
  return scene;
}

beforeEach(async () => {
  vi.resetModules();
  space = await import('../../src/world/SceneSpace');
  fetched = [];
  missing = new Set();
  createSky.mockReset().mockImplementation(() => fakeSky());
  globalThis.fetch = vi.fn(async (url: string) => {
    fetched.push(url);
    if (missing.has(url)) return { ok: false, status: 404 } as Response;
    return { ok: true, status: 200, arrayBuffer: async () => ({ file: url }) } as unknown as Response;
  }) as Loose;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('which sky', () => {
  it('shows the host star’s sky of the world’s planet', async () => {
    const scene = await shown('pl-1');

    expect(fetched).toEqual(['https://api.test/v1/sky/worlds/pl-1']);
    const [usedRenderer, params, options] = createSky.mock.calls[0];
    expect(usedRenderer).toBe(renderer);
    expect(params.source).toBe('world');
    expect(options.world).toEqual({ file: 'https://api.test/v1/sky/worlds/pl-1' });
    expect(scene.children).toContain(lastSky().object);
    expect(scene.background).toEqual(new THREE.Color(0x000000));
  });

  it('shows Earth’s sky for a world with no planet', async () => {
    await shown(null);

    expect(fetched).toEqual(['https://api.test/v1/sky/earth']);
  });

  it('falls back to Earth’s sky when the host has no file yet', async () => {
    missing.add('https://api.test/v1/sky/worlds/pl-2');
    await shown('pl-2');

    expect(createSky.mock.calls[0][2].world).toEqual({ file: 'https://api.test/v1/sky/earth' });
  });

  it('draws the world’s saved look', async () => {
    await shown('pl-1', { starfield: { brightness: 2, constellations: 0.5 } });

    expect(createSky.mock.calls[0][1]).toMatchObject({ brightness: 2, constellations: 0.5 });
  });

  it('shows no sky, and fetches none, for a world whose author turned its sky off', async () => {
    const scene = await shown('pl-1', { starfield: { enabled: false, brightness: 2 } });

    expect(fetched).toEqual([]);
    expect(createSky).not.toHaveBeenCalled();
    expect(scene.background).toEqual(new THREE.Color(0x000000));
  });

  it('takes the sky down when the next world has it off', async () => {
    const scene = await shown('pl-1');

    space.setSkyWorld(scene, world('pl-1', { enabled: false }));
    await settle();

    expect(lastSky().dispose).toHaveBeenCalled();
  });

  it('fetches a sky file once for every voice that shows it', async () => {
    await shown('pl-1');
    await shown('pl-1');

    expect(fetched).toHaveLength(1);
    expect(createSky).toHaveBeenCalledTimes(2);
  });

  it('swaps the stars, not the sky, when the world changes', async () => {
    const scene = await shown('pl-1');

    space.setSkyWorld(scene, world('pl-3'));
    await settle();

    expect(createSky).toHaveBeenCalledTimes(1);
    expect(lastSky().setWorld).toHaveBeenCalledWith({ file: 'https://api.test/v1/sky/worlds/pl-3' });
  });
});

describe('when it is up', () => {
  it('fetches nothing while the 3D is off', async () => {
    const scene = new THREE.Scene();
    space.setSkyWorld(scene, world('pl-1'));
    space.applySpaceBackground(scene, { enabled: false });
    await settle();

    expect(fetched).toEqual([]);
    expect(scene.background).toEqual(new THREE.Color(0x000000));
  });

  it('waits for the world rather than fetching a sky it would throw away', async () => {
    space.applySpaceBackground(new THREE.Scene(), { enabled: true, renderer });
    await settle();

    expect(fetched).toEqual([]);
  });

  it('takes it down synchronously, while the renderer still lives', async () => {
    const scene = await shown('pl-1');
    const sky = lastSky();

    space.applySpaceBackground(scene, { enabled: false });

    expect(sky.dispose).toHaveBeenCalledTimes(1);
    expect(scene.children).not.toContain(sky.object);
  });

  it('does not put up a file that lands after the sky was taken down', async () => {
    const scene = new THREE.Scene();
    space.setSkyWorld(scene, world('pl-1'));
    space.applySpaceBackground(scene, { enabled: true, renderer });
    space.applySpaceBackground(scene, { enabled: false });
    await settle();

    expect(createSky).not.toHaveBeenCalled();
  });

  it('rebuilds on the renderer it is handed, because a realm swaps the one its voices share', async () => {
    const scene = await shown('pl-1');
    const first = lastSky();

    const rebuilt = { id: 'rebuilt' } as Loose;
    space.applySpaceBackground(scene, { enabled: true, renderer: rebuilt });
    await settle();

    expect(first.dispose).toHaveBeenCalled();
    expect(createSky.mock.calls.at(-1)![0]).toBe(rebuilt);
  });
});

describe('how much of it', () => {
  it('keeps the stars and drops the glow on the light profile', async () => {
    await shown('pl-1', { light: true });

    const [, params, options] = createSky.mock.calls[0];
    expect(params.nebula).toBe(0);
    expect(params.count).toBeLessThanOrEqual(15000);
    expect(options.nebulaSize).toBe(256);
  });

  it('draws the full sky otherwise', async () => {
    await shown('pl-1', { light: false });

    const [, params, options] = createSky.mock.calls[0];
    expect(params.nebula).toBeGreaterThan(0);
    expect(options.nebulaSize).toBe(512);
  });

  it('follows a change of graphics profile', async () => {
    const scene = await shown('pl-1', { light: false });

    space.setSkyLight(scene, true);
    await settle();

    expect(createSky.mock.calls.at(-1)![1].nebula).toBe(0);
  });
});

describe('where it sits', () => {
  it('does not turn with the world, which spins the whole scene', async () => {
    const scene = await shown('pl-1');
    const child = new THREE.Object3D();
    lastSky().object.add(child);

    scene.rotation.y = 1.2;
    scene.updateMatrixWorld(true);

    expect(lastSky().object.matrixWorld.equals(new THREE.Matrix4())).toBe(true);
    expect(child.matrixWorld.equals(new THREE.Matrix4())).toBe(true);
  });

  it('is ticked each frame with the clock and the height it covers, in device pixels', async () => {
    const scene = await shown('pl-1');

    space.updateSky(scene, 12.5, renderer, null);
    space.updateSky(scene, 13, renderer, 300);

    expect(lastSky().update).toHaveBeenNthCalledWith(1, 12.5, 900);
    expect(lastSky().update).toHaveBeenNthCalledWith(2, 13, 600);
  });
});
