// @vitest-environment jsdom
/**
 * When the star lights the scene, play mode switches the flat white hemisphere off, drops the ambient
 * to the star's (a world's saved ambient still wins) and lowers the moons' self-glow so night sides
 * read. Without a lighting star the hemisphere stays on.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EARTH_RADIUS_UNITS } from 'entangled-worlds-orbiters-shared/world';
import * as moons from 'entangled-worlds-orbiters-shared/moons';

// The moons' layout sizes, from the package itself (through the mock below, which passes them on).
const { MOON_MAX_RADIUS, MOON_ORBIT_SCATTER } = moons as unknown as Record<string, number>;

const lightPatches: Record<string, unknown>[] = [];
vi.mock('entangled-worlds-orbiters-shared/core', () => ({
  updateDefaultLights: (_scene: unknown, patch: Record<string, unknown>) => lightPatches.push(patch),
}));
const lifts: number[] = [];
const orbits: number[] = [];
vi.mock('entangled-worlds-orbiters-shared/moons', async (importOriginal) => ({
  MOON_MAX_RADIUS: ((await importOriginal()) as Record<string, number>).MOON_MAX_RADIUS,
  MOON_ORBIT_SCATTER: ((await importOriginal()) as Record<string, number>).MOON_ORBIT_SCATTER,
  MoonsManager: class {
    setAmount(_count: number, options: { orbitRadius?: number }) {
      orbits.push(options?.orbitRadius as number);
    }
    setEmissiveLift(v: number) {
      lifts.push(v);
    }
    dispose() {}
  },
}));
let starResult: unknown = null;
const applied: Record<string, unknown>[] = [];
vi.mock('../../src/orbiter/play/setupStar.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  PlayModeStar: class {
    async apply(args: Record<string, unknown>) {
      applied.push(args);
      return starResult;
    }
    dispose() {}
  },
}));

let OrbitersPlayMode: new (opts: Record<string, unknown>) => { activate(ctx: unknown): Promise<unknown> };
beforeEach(async () => {
  vi.resetModules();
  lightPatches.length = 0;
  lifts.length = 0;
  applied.length = 0;
  orbits.length = 0;
  ({ OrbitersPlayMode } = await import('../../src/orbiter/play/OrbitersPlayMode'));
});

async function activate(lighting?: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const scene = { add: vi.fn(), remove: vi.fn(), getObjectByName: () => undefined, traverse: vi.fn() };
  const mode = new OrbitersPlayMode({
    worldManager: { setMode: vi.fn().mockResolvedValue(undefined), disposeCurrent: vi.fn(), renderer: {}, flags: {} },
    scene,
    is3dOff: () => false,
    frames: { addRenderCallback: vi.fn(), removeRenderCallback: vi.fn() },
  });
  await mode.activate({
    scene,
    trackData: { entangledWorld: { metadata: { moons: { count: 2 }, ...(lighting ? { lighting } : {}), ...extra } } },
  });
  return lightPatches.at(-1);
}

describe('play mode lighting with the star', () => {
  it('star-lit: hemisphere off, the ambient the star resolved, low moon glow', async () => {
    starResult = { ambient: 0.07 };
    expect(await activate({ ambientIntensity: 0.9 })).toEqual({ hemisphere: false, ambientIntensity: 0.07 });
    expect(lifts).toEqual([0.05]);
  });

  it('no lighting star: the hemisphere stays on and the moons get their unlit glow back', async () => {
    starResult = null;
    expect(await activate()).toEqual({ hemisphere: true });
    // A reused moons manager may still carry the star-lit lift from the previous world.
    expect(lifts).toEqual([0.18]);
  });
});

describe('the star’s scene bounds', () => {
  it('are the world’s planet radius, glow scale and moon orbit', async () => {
    await activate(undefined, {
      sphere: { radius: 0.55 },
      glow: { enabled: true, scale: 1.6 },
      moons: { count: 12, orbitRadius: 1.2 },
    });
    expect(applied.at(-1)?.bounds).toEqual({ planetRadius: 0.55, moonOrbitRadius: 1.2, cloudOrGlowScale: 1.6 });
  });

  it('no moons, no moon orbit; no glow, no glow scale; the shared default planet when unset', async () => {
    await activate(undefined, { glow: { enabled: false, scale: 1.6 }, moons: { count: 0, orbitRadius: 1.2 } });
    expect(applied.at(-1)?.bounds).toEqual({ planetRadius: EARTH_RADIUS_UNITS, moonOrbitRadius: 0 });
  });
});

describe('moons never inside the planet', () => {
  it('a save within Entangled Worlds’ ranges keeps its orbit exactly', async () => {
    await activate(undefined, { sphere: { radius: 0.55 }, glow: { enabled: true, scale: 1.6 }, moons: { count: 5 } });
    expect(orbits.at(-1)).toBe(1.5);
    await activate(undefined, { sphere: { radius: 0.24 }, moons: { count: 5, orbitRadius: 1.1 } });
    expect(orbits.at(-1)).toBe(1.1);
  });

  it.skipIf(typeof MOON_MAX_RADIUS !== 'number')('a hand-edited save is pushed out past the glow shell, and the star’s bounds see the same orbit', async () => {
    await activate(undefined, { sphere: { radius: 2 }, glow: { enabled: true, scale: 1.2 }, moons: { count: 5, orbitRadius: 1.5 } });
    const orbit = orbits.at(-1)!;
    // Nearest moon (orbit − half the scatter − largest moon) clears the shell by 10% of the planet.
    expect(orbit - MOON_ORBIT_SCATTER / 2 - MOON_MAX_RADIUS).toBeCloseTo(2 * 1.2 + 0.2, 10);
    expect(applied.at(-1)?.bounds).toMatchObject({ moonOrbitRadius: orbit });
  });
});
