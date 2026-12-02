/**
 * The host star in play mode: which worlds get one, what it looks like (author over catalogue over
 * defaults), and that a missing star library means no star rather than a broken play mode.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import {
  PlayModeStar,
  isStarFlagEnabled,
  meterLevel,
  resolveStarParams,
  stellarDataOf,
  stellarInputOf,
  starLightingOf,
  HOST_STAR_FOCUS_KEY,
  HOST_STAR_TEMPERATURE_KEY,
  subscribeHostStar,
  type StarLib,
  type StarParams,
} from '../../src/orbiter/play/setupStar';

// A stand-in (its values are arbitrary, not the library's) with the library's documented contract: `normalizeStarParams(raw, base)` keeps each
// valid number of `raw` and falls back to `base` (default: Sun-like) per field; the stellar mapping
// returns only the fields the data supports.
const DEFAULTS: StarParams = { temperatureK: 5778, radius: 0.6, luminosity: 0.5, azimuth: 0, elevation: 0, distance: 10 };
const fakeLib = {
  normalizeStarParams(raw: unknown, base: StarParams = DEFAULTS): StarParams {
    const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const out: StarParams = { ...base };
    for (const key of Object.keys(DEFAULTS)) {
      const v = src[key];
      if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
    }
    return out;
  },
  starParamsFromStellarData(data: unknown): StarParams {
    const d = (data ?? {}) as Record<string, unknown>;
    const out: StarParams = {};
    if (typeof d.starTeffK === 'number') out.temperatureK = d.starTeffK;
    if (typeof d.starRadiusRsun === 'number') out.radius = d.starRadiusRsun * 0.6;
    return out;
  },
};

const worldWith = (astronomical_body: unknown) => ({ metadata: { step_one: { astronomical_body } } });
const M_DWARF = worldWith({ starTeffK: 3000, starRadiusRsun: 0.2 });

describe('resolveStarParams', () => {
  it('every world has a star, whatever an old saved `enabled` says', () => {
    for (const preview of [{}, null, { star: { enabled: false } }, { star: { enabled: true } }, { star: { enabled: 'yes' } }]) {
      expect(resolveStarParams(fakeLib, { world: M_DWARF, preview })).toMatchObject({ temperatureK: 3000 });
    }
  });

  it('derives a world’s star from its stellar data', () => {
    const p = resolveStarParams(fakeLib, { world: M_DWARF, preview: {} });
    expect(p).toMatchObject({ temperatureK: 3000, radius: 0.2 * 0.6, luminosity: 0.5, azimuth: 0 });
  });

  it('keeps the author’s saved values over the stellar data, field by field', () => {
    const preview = { star: { enabled: true, temperatureK: 9000, azimuth: -40 } };
    const p = resolveStarParams(fakeLib, { world: M_DWARF, preview });
    // Author wins where they set a value; the catalogue fills the rest; defaults fill what neither has.
    expect(p).toMatchObject({ temperatureK: 9000, azimuth: -40, radius: 0.2 * 0.6, luminosity: 0.5 });
  });

  it('a malformed saved field falls through to the stellar data, not to the default', () => {
    const preview = { star: { enabled: true, temperatureK: null, radius: 'big' } };
    const p = resolveStarParams(fakeLib, { world: M_DWARF, preview });
    expect(p).toMatchObject({ temperatureK: 3000, radius: 0.2 * 0.6 });
  });

  it('with no stellar data the star is the Sun-like default', () => {
    for (const world of [{}, null, { metadata: {} }, worldWith(null)]) {
      expect(resolveStarParams(fakeLib, { world, preview: { star: { enabled: true } } })).toEqual(
        DEFAULTS,
      );
    }
  });

  it('reads the stellar record under either name', () => {
    const body = { starTeffK: 4000 };
    expect(stellarDataOf(worldWith(body))).toBe(body);
    expect(stellarDataOf({ metadata: { step_one: { astronomicalBody: body } } })).toBe(body);
    expect(stellarDataOf({})).toBeNull();
  });
});

describe('the stellar record and the camera placement', () => {
  it('passes the planet name and the system’s star count / circumbinary flag through', () => {
    const world = worldWith({ starTeffK: 5000, astronomicalBody: 'BEBOP-2 (AB)b', sy_snum: 2, cb_flag: 1, other: 'x' });
    expect(stellarInputOf(world)).toMatchObject({
      starTeffK: 5000,
      astronomicalBody: 'BEBOP-2 (AB)b',
      starCount: 2,
      circumbinary: 1,
    });
    // The whole record travels, so fields the library learns later need no change here.
    expect(stellarInputOf(world)).toHaveProperty('other', 'x');
    expect(stellarInputOf(worldWith({ starCount: 3, circumbinary: true }))).toMatchObject({ starCount: 3, circumbinary: true });
    expect(stellarInputOf({})).toBeNull();
  });

  const view = { fovDeg: 45, aspect: 1.6, cameraDistance: 2, planetRadius: 0.5 };
  const placing = {
    ...fakeLib,
    defaultStarPlacement: vi.fn(() => ({ azimuth: 21, elevation: 12 })),
  };

  it('frames the star for this camera when the author left azimuth / elevation unset', () => {
    const p = resolveStarParams(placing, { world: M_DWARF, preview: {}, view });
    expect(p).toMatchObject({ azimuth: 21, elevation: 12, temperatureK: 3000 });
    expect(placing.defaultStarPlacement).toHaveBeenCalledWith(
      expect.objectContaining({ ...view, starRadius: 0.2 * 0.6, distance: 10 }),
    );
  });

  it('the author’s own direction wins, field by field', () => {
    const one = resolveStarParams(placing, { world: M_DWARF, preview: { star: { enabled: true, azimuth: -50 } }, view });
    expect(one).toMatchObject({ azimuth: -50, elevation: 12 });
    placing.defaultStarPlacement.mockClear();
    const both = resolveStarParams(placing, {
      world: M_DWARF,
      preview: { star: { enabled: true, azimuth: -50, elevation: 5 } },
      view,
    });
    expect(both).toMatchObject({ azimuth: -50, elevation: 5 });
    expect(placing.defaultStarPlacement).not.toHaveBeenCalled();
  });

  it('without a camera (or an older library) the library default direction stands', () => {
    expect(resolveStarParams(placing, { world: {}, preview: {} })).toMatchObject({ azimuth: 0, elevation: 0 });
    expect(resolveStarParams(fakeLib, { world: {}, preview: {}, view })).toMatchObject({ azimuth: 0 });
  });
});

describe('the star flag', () => {
  const memoryStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    } as unknown as Storage;
  };

  it('is on by default, and VITE_STAR=0 turns it off', () => {
    expect(isStarFlagEnabled({ search: '', storage: memoryStorage(), buildFlag: undefined })).toBe(true);
    expect(isStarFlagEnabled({ search: '', storage: memoryStorage(), buildFlag: '0' })).toBe(false);
  });

  it('the URL wins and is remembered for the next load', () => {
    const storage = memoryStorage();
    expect(isStarFlagEnabled({ search: '?star=1', storage })).toBe(true);
    expect(isStarFlagEnabled({ search: '', storage })).toBe(true);
    expect(isStarFlagEnabled({ search: '?star=0', storage, buildFlag: '1' })).toBe(false);
    expect(isStarFlagEnabled({ search: '', storage, buildFlag: '1' })).toBe(false);
  });

  it('the build flag turns it on when nothing else says', () => {
    expect(isStarFlagEnabled({ search: '', storage: memoryStorage(), buildFlag: '1' })).toBe(true);
  });
});

describe('meterLevel', () => {
  it('maps main output gain to 0..1 on a dB scale', () => {
    expect(meterLevel(0)).toBe(0);
    expect(meterLevel(Number.NaN)).toBe(0);
    expect(meterLevel(1)).toBe(1);
    expect(meterLevel(2)).toBe(1);
    expect(meterLevel(10 ** (-18 / 20))).toBeCloseTo(0.5, 5);
    expect(meterLevel(10 ** (-60 / 20))).toBe(0);
  });
});

class FakeManager {
  static made: FakeManager[] = [];
  params: StarParams | null = null;
  levels: number[] = [];
  ticks: number[] = [];
  disposed = false;
  constructor(
    readonly scene: unknown,
    { renderer }: { renderer: unknown },
  ) {
    this.renderer = renderer;
    FakeManager.made.push(this);
  }
  readonly renderer: unknown;
  setParams(p: StarParams) {
    this.params = p;
  }
  setLevel(v: number) {
    this.levels.push(v);
  }
  cameras: unknown[] = [];
  lighting: Record<string, unknown>[] = [];
  tick(t: number, camera?: unknown) {
    this.ticks.push(t);
    this.cameras.push(camera);
  }
  setLighting(patch: Record<string, unknown>) {
    this.lighting.push(patch);
  }
  bounds: unknown[] = [];
  setSceneBounds(b: unknown) {
    this.bounds.push(b);
  }
  dispose() {
    this.disposed = true;
  }
  getFocus(out?: { center: { x: number; y: number; z: number }; radius: number }) {
    const f = out ?? { center: { x: 0, y: 0, z: 0 }, radius: 0 };
    f.center = { x: 9, y: 3, z: -6 };
    f.radius = 1.5;
    return f;
  }
}

const lib = {
  ...fakeLib,
  StarManager: FakeManager,
  DEFAULT_STAR_LIGHTING: { intensity: 1, fill: 0.35, tint: null },
  // Stand-in for the library's legacy rule (its own tests pin the real numbers): ambient 0.3 by
  // default, a saved ambientIntensity halved.
  lightingFromLegacy: (l: { ambientIntensity?: unknown; diffuseIntensity?: unknown; lightColor?: unknown } | null) => ({
    ambient: typeof l?.ambientIntensity === 'number' ? l.ambientIntensity / 2 : 0.3,
    ...(typeof l?.diffuseIntensity === 'number' ? { intensity: l.diffuseIntensity } : {}),
    ...(l?.lightColor != null ? { tint: l.lightColor } : {}),
  }),
  framingDistance: (radius: number, fovDeg: number, aspect: number) => radius * 4 + fovDeg / 100 + aspect / 1000,
} as unknown as StarLib;

function frameSource() {
  const callbacks = new Set<(f: { nowSec: number }) => void>();
  return {
    callbacks,
    addRenderCallback: (cb: (f: { nowSec: number }) => void) => void callbacks.add(cb),
    removeRenderCallback: (cb: (f: { nowSec: number }) => void) => void callbacks.delete(cb),
    frame: (nowSec: number) => callbacks.forEach((cb) => cb({ nowSec })),
  };
}

describe('PlayModeStar', () => {
  beforeEach(() => {
    FakeManager.made = [];
  });

  const starred = { star: { enabled: true } };

  it('builds a star bound to this voice’s scene + renderer and ticks it with the main level', async () => {
    const frames = frameSource();
    const star = new PlayModeStar({ frames, getMainLevel: () => 1, load: async () => lib, isFlagEnabled: () => true });
    const scene = new THREE.Scene();
    const renderer = {};
    await star.apply({ world: M_DWARF, preview: starred, scene, renderer });

    const [m] = FakeManager.made;
    // Inside an anchor in this scene that undoes the world's spin.
    expect((m.scene as { parent: unknown }).parent).toBe(scene);
    expect(m.renderer).toBe(renderer);
    expect(m.params).toMatchObject({ temperatureK: 3000 });
    frames.frame(12.5);
    expect(m.levels).toEqual([1]);
    expect(m.ticks).toEqual([12.5]);
  });

  it('reuses the star across worlds on the same renderer, rebuilds it on a new one', async () => {
    const frames = frameSource();
    const star = new PlayModeStar({ frames, load: async () => lib, isFlagEnabled: () => true });
    const scene = new THREE.Scene();
    await star.apply({ world: M_DWARF, preview: starred, scene, renderer: 'a' });
    await star.apply({ world: {}, preview: starred, scene, renderer: 'a' });
    expect(FakeManager.made).toHaveLength(1);
    expect(FakeManager.made[0].params).toEqual(DEFAULTS);

    await star.apply({ world: {}, preview: starred, scene, renderer: 'b' });
    expect(FakeManager.made).toHaveLength(2);
    expect(FakeManager.made[0].disposed).toBe(true);
    expect(frames.callbacks.size).toBe(1);
  });

  it('staging it off, no renderer, or dispose() takes it down and stops ticking', async () => {
    const frames = frameSource();
    let on = true;
    const star = new PlayModeStar({ frames, load: async () => lib, isFlagEnabled: () => on });
    await star.apply({ world: M_DWARF, preview: starred, scene: new THREE.Scene(), renderer: {} });
    on = false;
    await star.apply({ world: M_DWARF, preview: {}, scene: new THREE.Scene(), renderer: {} });
    on = true;
    expect(FakeManager.made[0].disposed).toBe(true);
    expect(frames.callbacks.size).toBe(0);

    await star.apply({ world: M_DWARF, preview: starred, scene: new THREE.Scene(), renderer: null });
    expect(FakeManager.made).toHaveLength(1);

    await star.apply({ world: M_DWARF, preview: starred, scene: new THREE.Scene(), renderer: {} });
    star.dispose();
    star.dispose();
    expect(FakeManager.made[1].disposed).toBe(true);
    expect(star.manager).toBeNull();
    expect(frames.callbacks.size).toBe(0);
  });

  it('an old saved `enabled: false` still gets its star', async () => {
    const star = new PlayModeStar({ frames: frameSource(), load: async () => lib, isFlagEnabled: () => true });
    await star.apply({ world: M_DWARF, preview: { star: { enabled: false } }, scene: new THREE.Scene(), renderer: {} });
    expect(star.manager).not.toBeNull();
  });

  it('publishes the system’s focus on the scene for the camera, and withdraws it on dispose', async () => {
    const star = new PlayModeStar({ frames: frameSource(), load: async () => lib, isFlagEnabled: () => true });
    const scene = new THREE.Scene();
    await star.apply({ world: M_DWARF, preview: starred, scene, renderer: {} });
    const focus = scene.userData[HOST_STAR_FOCUS_KEY] as (o: unknown, f: number, a: number) => number;
    let copied: unknown = null;
    const distance = focus({ copy: (v: unknown) => (copied = v) }, 45, 2);
    expect(copied).toEqual({ x: 9, y: 3, z: -6 });
    expect(distance).toBeCloseTo(1.5 * 4 + 0.45 + 0.002, 6);
    star.dispose();
    expect(scene.userData[HOST_STAR_FOCUS_KEY]).toBeUndefined();
  });

  it('publishes the star’s temperature on the scene, and says when it changes or goes', async () => {
    const star = new PlayModeStar({ frames: frameSource(), load: async () => lib, isFlagEnabled: () => true });
    const scene = new THREE.Scene();
    const renderer = {};
    const heard: unknown[] = [];
    const unsubscribe = subscribeHostStar((changed) => heard.push(changed));
    await star.apply({ world: M_DWARF, preview: {}, scene, renderer });
    const temperature = scene.userData[HOST_STAR_TEMPERATURE_KEY] as () => number;
    expect(temperature()).toBe(3000);
    expect(heard).toEqual([scene]);

    // The same star on the next world: a new temperature is said, the same one is not.
    await star.apply({ world: M_DWARF, preview: { star: { temperatureK: 9000 } }, scene, renderer });
    expect(temperature()).toBe(9000);
    await star.apply({ world: M_DWARF, preview: { star: { temperatureK: 9000 } }, scene, renderer });
    expect(heard).toEqual([scene, scene]);

    star.dispose();
    expect(scene.userData[HOST_STAR_TEMPERATURE_KEY]).toBeUndefined();
    expect(temperature()).toBe(0);
    expect(heard).toEqual([scene, scene, scene]);
    unsubscribe();
  });

  it('frames the default placement against the loop’s camera', async () => {
    const placement = vi.fn(() => ({ azimuth: 30, elevation: 14 }));
    const frames = { ...frameSource(), camera: { fov: 45, aspect: 1.5, position: { length: () => 2 } } };
    const star = new PlayModeStar({
      frames,
      load: async () => ({ ...lib, defaultStarPlacement: placement }) as unknown as StarLib,
      isFlagEnabled: () => true,
    });
    await star.apply({ world: {}, preview: {}, scene: new THREE.Scene(), renderer: {}, planetRadius: 0.7 });
    expect(placement).toHaveBeenCalledWith(expect.objectContaining({ fovDeg: 45, aspect: 1.5, cameraDistance: 2, planetRadius: 0.7 }));
    expect(FakeManager.made[0].params).toMatchObject({ azimuth: 30, elevation: 14 });
  });

  it('staged off (?star=0) there is no star and the library is never loaded', async () => {
    const load = vi.fn(async () => lib);
    const star = new PlayModeStar({ frames: frameSource(), load, isFlagEnabled: () => false });
    await star.apply({ world: M_DWARF, preview: {}, scene: new THREE.Scene(), renderer: {} });
    expect(load).not.toHaveBeenCalled();
  });

  it('a superseded activation leaves the star alone', async () => {
    const star = new PlayModeStar({ frames: frameSource(), load: async () => lib, isFlagEnabled: () => true });
    await star.apply({ world: M_DWARF, preview: {}, scene: new THREE.Scene(), renderer: {}, isStale: () => true });
    expect(FakeManager.made).toHaveLength(0);
  });

  it('no library means no star, and nothing throws', async () => {
    const frames = frameSource();
    const star = new PlayModeStar({ frames, load: async () => null, isFlagEnabled: () => true });
    await expect(star.apply({ world: M_DWARF, preview: starred, scene: new THREE.Scene(), renderer: {} })).resolves.toBeNull();
    expect(star.manager).toBeNull();
    expect(frames.callbacks.size).toBe(0);
  });
});

describe('loadStarLib when the package has no star', () => {
  afterEach(() => {
    vi.doUnmock('entangled-worlds-orbiters-shared/star');
    vi.restoreAllMocks();
  });

  it('resolves null and warns once, however often it is asked', async () => {
    vi.resetModules();
    vi.doMock('entangled-worlds-orbiters-shared/star', () => {
      throw new Error('Missing "./star" specifier');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { loadStarLib, PlayModeStar: FreshStar } = await import('../../src/orbiter/play/setupStar');

    await expect(loadStarLib()).resolves.toBeNull();
    await expect(loadStarLib()).resolves.toBeNull();
    const star = new FreshStar({ frames: frameSource(), isFlagEnabled: () => true });
    await star.apply({ world: M_DWARF, preview: {}, scene: new THREE.Scene(), renderer: {} });
    expect(star.manager).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('PlayModeStar when the star cannot be built', () => {
  it('warns, leaves nothing behind, and does not throw', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const frames = frameSource();
    const broken = {
      ...fakeLib,
      StarManager: class extends FakeManager {
        setParams() {
          throw new Error('no WebGL');
        }
      },
    } as unknown as StarLib;
    const star = new PlayModeStar({ frames, load: async () => broken, isFlagEnabled: () => true });
    await expect(star.apply({ world: M_DWARF, preview: {}, scene: new THREE.Scene(), renderer: {} })).resolves.toBeNull();
    expect(star.manager).toBeNull();
    expect(frames.callbacks.size).toBe(0);
    expect(FakeManager.made.at(-1)?.disposed).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('the star does not turn with the world', () => {
  it('its anchor undoes the scene’s spin every frame, and leaves with the star', async () => {
    const frames = frameSource();
    const star = new PlayModeStar({ frames, load: async () => lib, isFlagEnabled: () => true });
    const scene = new THREE.Scene();
    await star.apply({ world: {}, preview: {}, scene, renderer: {} });
    const anchor = FakeManager.made.at(-1)!.scene as { parent: unknown; updateWorldMatrix(parents: boolean, children: boolean): void; getWorldQuaternion(q: unknown): void };
    scene.rotation.y = 1.2;
    frames.frame(1);
    anchor.updateWorldMatrix(true, false);
    const q = new THREE.Quaternion();
    anchor.getWorldQuaternion(q);
    expect(q.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6);
    star.dispose();
    expect(anchor.parent).toBeNull();
    expect(scene.children).toHaveLength(0);
  });
});

// The real library, when this checkout resolves it (a linked shared package); the installed version
// may predate it, and then these are skipped rather than failed.
const realStar = (await import('entangled-worlds-orbiters-shared/star').catch(() => null)) as
  | (StarLib & { normalizeStarParams(raw: unknown, base?: StarParams): StarParams })
  | null;
const realReadsBinaries = Boolean(
  realStar && 'distantCompanion' in realStar.normalizeStarParams({}),
);

describe.skipIf(!realReadsBinaries)('stellar records through the real library', () => {
  const params = (body: Record<string, unknown>) =>
    resolveStarParams(realStar!, { world: worldWith(body), preview: {} })!;
  const host = { starName: 'Test', starTeffK: 5200, starRadiusRsun: 0.9, starMassMsun: 0.9 };

  it('an S-type binary is one system star plus a distant companion', () => {
    const p = params({
      ...host,
      starBinary: { orbit: 'S', hostComponent: 'A', hostMassMsun: 0.9, companionMassMsun: 0.4, separationAu: 300, eccentricity: null, higherOrder: false, source: 'thebault' },
    });
    expect(p.multiplicity).toBe(1);
    expect(p.distantCompanion).toBe(true);
  });

  it('a P-type binary is a close pair of two', () => {
    const p = params({
      ...host,
      starBinary: { orbit: 'P', hostComponent: null, hostMassMsun: 0.9, companionMassMsun: 0.5, separationAu: 0.2, eccentricity: 0.1, higherOrder: false, source: 'thebault' },
    });
    expect(p.multiplicity).toBe(2);
    expect(p.distantCompanion).toBe(false);
  });

  it('age, metallicity and a detected disc reach the library', () => {
    const young = params({ ...host, starAgeGyr: 0.2, starMetallicity: 0.1, starDetectedDisc: 'Imaging' });
    const old = params({ ...host, starAgeGyr: 9 });
    expect(young.disc).toBeGreaterThan(0);
    expect(young.activity as number).toBeGreaterThan(old.activity as number);
  });
});

describe('the star lights the scene', () => {
  beforeEach(() => {
    FakeManager.made = [];
  });

  it('maps the world’s saved lighting onto the star, from the defaults up, and says it lights', async () => {
    const star = new PlayModeStar({ frames: frameSource(), load: async () => lib, isFlagEnabled: () => true });
    const scene = new THREE.Scene();
    const lit = await star.apply({ world: {}, preview: {}, scene, renderer: 'r', lighting: { diffuseIntensity: 1.6, lightColor: '#ffeedd', ambientIntensity: 0.5 } });
    expect(lit).toEqual({ ambient: 0.25 });
    expect(FakeManager.made[0].lighting.at(-1)).toEqual({ intensity: 1.6, fill: 0.35, tint: '#ffeedd' });
    // The next world reuses the star but not the previous world's lighting.
    await star.apply({ world: {}, preview: {}, scene, renderer: 'r', lighting: {} });
    expect(FakeManager.made).toHaveLength(1);
    expect(FakeManager.made[0].lighting.at(-1)).toEqual({ intensity: 1, fill: 0.35, tint: null });
  });

  it('a library whose star does not light reports no light, so the host keeps its own', async () => {
    const { lightingFromLegacy: _l, ...unlit } = lib as unknown as Record<string, unknown>;
    const star = new PlayModeStar({ frames: frameSource(), load: async () => unlit as unknown as StarLib, isFlagEnabled: () => true });
    await expect(star.apply({ world: {}, preview: {}, scene: new THREE.Scene(), renderer: {} })).resolves.toBeNull();
    expect(star.manager).not.toBeNull();
  });

  it('ticks with the loop’s camera, so the fill follows the view', async () => {
    const camera = { fov: 45, aspect: 1, position: { length: () => 2 } };
    const frames = { ...frameSource(), camera };
    const star = new PlayModeStar({ frames, load: async () => lib, isFlagEnabled: () => true });
    await star.apply({ world: {}, preview: {}, scene: new THREE.Scene(), renderer: {} });
    frames.frame(3);
    expect(FakeManager.made[0].cameras).toEqual([camera]);
  });

  const fromLib = lib as unknown as Parameters<typeof starLightingOf>[0];

  it('legacy keys go only through the library’s mapping', () => {
    expect(starLightingOf(fromLib, { ambientIntensity: 0.8, diffuseIntensity: 2, lightColor: '#abcdef', lightDirection: { x: 1 } })).toEqual({
      lighting: { intensity: 2, fill: 0.35, tint: '#abcdef' },
      ambient: 0.4,
    });
    expect(starLightingOf(fromLib, null)).toEqual({ lighting: { intensity: 1, fill: 0.35, tint: null }, ambient: 0.3 });
  });

  it('new keys are read raw and win over their legacy ones', () => {
    const saved = { ambient: 0.07, intensity: 1.4, fill: 0.9, tint: '#ff0000', ambientIntensity: 0.8, diffuseIntensity: 2, lightColor: '#abcdef' };
    expect(starLightingOf(fromLib, saved)).toEqual({ lighting: { intensity: 1.4, fill: 0.9, tint: '#ff0000' }, ambient: 0.07 });
    // A new tint of null (none) still wins over a legacy colour.
    expect(starLightingOf(fromLib, { tint: null, lightColor: '#abcdef' }).lighting.tint).toBeNull();
  });
});

const realMapsAmbient = typeof (realStar?.lightingFromLegacy?.(null) as { ambient?: unknown } | undefined)?.ambient === 'number';

describe.skipIf(!realMapsAmbient)('saved lighting through the real library', () => {
  it('the old default ambient maps to the star’s default; a new raw ambient wins', () => {
    const real = realStar as unknown as Parameters<typeof starLightingOf>[0] & { DEFAULT_AMBIENT: number };
    expect(starLightingOf(real, { ambientIntensity: 0.6 }).ambient).toBeCloseTo(real.DEFAULT_AMBIENT, 10);
    expect(starLightingOf(real, {}).ambient).toBe(real.DEFAULT_AMBIENT);
    expect(starLightingOf(real, { ambientIntensity: 0.6, ambient: 0.2 }).ambient).toBe(0.2);
  });
});

describe('the star keeps clear of the planet’s system', () => {
  beforeEach(() => {
    FakeManager.made = [];
  });

  it('hands each world’s scene bounds to the star, on build and on every world after', async () => {
    const star = new PlayModeStar({ frames: frameSource(), load: async () => lib, isFlagEnabled: () => true });
    const scene = new THREE.Scene();
    const small = { planetRadius: 0.24, moonOrbitRadius: 1.5 };
    const large = { planetRadius: 0.55, moonOrbitRadius: 0, cloudOrGlowScale: 1.6 };
    await star.apply({ world: {}, preview: {}, scene, renderer: 'r', bounds: small });
    await star.apply({ world: {}, preview: {}, scene, renderer: 'r', bounds: large });
    await star.apply({ world: {}, preview: {}, scene, renderer: 'r' });
    expect(FakeManager.made).toHaveLength(1);
    expect(FakeManager.made[0].bounds).toEqual([small, large, null]);
  });
});
