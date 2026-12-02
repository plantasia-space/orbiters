/**
 * @file src/orbiter/play/setupStar.ts
 * @description The world's host star in play mode — the sun its planet orbits, drawn behind it and
 * pulsing with the main output level.
 *
 * WHEN a world shows one: always — every world has at least one star, and it lights the scene. A
 * saved `enabled` is not read (older worlds saved `false` before the star existed). The only ways
 * to have none are the 3D being off (nothing is built at all) and the `star` switch, kept for
 * staging: `?star=0` (remembered; `?star=1` clears it) or `VITE_STAR=0`.
 *
 * WHAT it looks like, highest precedence first: the author's saved values, then values derived from
 * the world's real host-star data (`step_one.astronomical_body`), then the library's Sun-like
 * defaults. Each field falls through on its own, so an author who only moved the star keeps the
 * catalogue's colour and size.
 *
 * The renderer ships in the shared package's `./star` subpath and is loaded LAZILY: a package
 * without that subpath (or a failed chunk) means no star and one warning, never a broken play mode.
 *
 * One `PlayModeStar` per play mode (per voice): its star is bound to that voice's scene and
 * renderer, and ticked from that voice's frame loop — so N orbiters on a page each get their own.
 */

import * as THREE from 'three';
import type { DeviceBag } from '../../config/deviceBag';
import { prefsBag } from '../../config/deviceStorage';

/** The slice of a three.js `Object3D` this module touches. */
interface Object3DLike {
  name: string;
  quaternion: { copy(q: unknown): { invert(): unknown } };
  add(child: Object3DLike): unknown;
  removeFromParent(): unknown;
  userData?: Record<string, unknown>;
}

/** A star's params as the library defines them; opaque here — only the library reads the fields. */
export type StarParams = Record<string, unknown>;

/** The part of a `StarManager` this module drives. */
export interface StarManagerLike {
  readonly scene: unknown;
  readonly renderer: unknown;
  /** The graphics tier it was built for (absent on a library that predates tiers). */
  readonly quality?: string;
  setParams(p: StarParams): void;
  setLevel(v: number): void;
  /** `camera` lets the star's fill light follow the view. */
  tick(timeSec: number, camera?: unknown): void;
  dispose(): void;
  /** How big the planet's system is, so the star system is kept clear of it (null = no bound). */
  setSceneBounds?(bounds: StarSceneBounds | null): void;
  /** The star's own scene lighting (key from the system, fill from the camera side). */
  setLighting?(patch: Record<string, unknown>): void;
  /** The system's barycenter (world space) and a radius that holds every star. Reuses `out`. */
  getFocus?(out?: StarFocus): StarFocus | null;
}

export interface StarFocus {
  center: { x: number; y: number; z: number; copy?: unknown };
  radius: number;
}

/** What the star must never touch: the planet (and its glow shell) and the moons' orbit. */
export interface StarSceneBounds {
  planetRadius: number;
  moonOrbitRadius?: number;
  moonRadius?: number;
  cloudOrGlowScale?: number;
}

/** Where the camera looks from: what the star's default placement is worked out against. */
export interface StarView {
  fovDeg: number;
  aspect: number;
  /** The camera's distance from the planet. */
  cameraDistance: number;
  planetRadius: number;
}

/** The part of `entangled-worlds-orbiters-shared/star` this module uses. */
export interface StarLib {
  StarManager: new (scene: never, opts: { renderer: never; quality?: string }) => StarManagerLike;
  normalizeStarParams(raw: unknown, base?: StarParams): StarParams;
  starParamsFromStellarData(data: unknown): StarParams;
  framingDistance?(radius: number, fovDeg: number, aspect: number, margin?: number): number;
  defaultStarPlacement?(input: StarView & { starRadius?: number; distance?: number }): {
    azimuth: number;
    elevation: number;
  };
  /** Old saved lighting (diffuse, colour) → the star's key intensity and tint. */
  /** Old saved lighting → the star's key intensity / tint and the ambient that goes with them. */
  lightingFromLegacy?(lighting: unknown): Record<string, unknown> & { ambient?: number };
  DEFAULT_STAR_LIGHTING?: Record<string, unknown>;
  /** The ambient that pairs with the star's key + fill. */
  DEFAULT_AMBIENT?: number;
}

/** What `apply` reports when the star lights the scene: the host switches its flat lights down. */
export interface StarLit {
  /** The ambient to pair with the star's key + fill. */
  ambient: number;
}

const STAR_LIGHTING_KEYS = ['intensity', 'fill', 'tint'] as const;

/**
 * A world's saved lighting as the star's. Saves made with star lighting carry `ambient`,
 * `intensity`, `fill`, `tint`, read as they are; older ones carry `ambientIntensity`,
 * `diffuseIntensity`, `lightColor`, `lightDirection`, which go ONLY through the library's
 * `lightingFromLegacy` (the one place that rule lives). A new key wins over its legacy one.
 */
export function starLightingOf(
  lib: Required<Pick<StarLib, 'lightingFromLegacy'>> & Pick<StarLib, 'DEFAULT_STAR_LIGHTING'>,
  lighting: unknown,
): { lighting: Record<string, unknown>; ambient: number } {
  const l = asRecord(lighting) ?? {};
  const { ambient: legacyAmbient, ...legacy } = lib.lightingFromLegacy({
    ambientIntensity: l.ambientIntensity,
    diffuseIntensity: l.diffuseIntensity,
    lightColor: l.lightColor,
    lightDirection: l.lightDirection,
  });
  const current: Record<string, unknown> = {};
  for (const key of STAR_LIGHTING_KEYS) if (key in l && l[key] !== undefined) current[key] = l[key];
  const ambient = finiteNumber(l.ambient) ? Math.max(0, l.ambient as number) : (legacyAmbient as number);
  return { lighting: { ...(lib.DEFAULT_STAR_LIGHTING ?? {}), ...legacy, ...current }, ambient };
}

/** The voice's frame loop (`WorldSceneController`): one clock for both render paths. */
export interface FrameSource {
  addRenderCallback(cb: (frame: { nowSec: number }) => void): void;
  removeRenderCallback(cb: (frame: { nowSec: number }) => void): void;
  /** The voice's camera, when the loop has one: the default placement frames against it. */
  camera?: { fov: number; aspect: number; position: { length(): number } } | null;
}

/**
 * What the camera orbits when the Star is focused, published on the scene for the camera automation
 * (`world/Scene.ts`), which has no handle on the star itself. Writes the barycenter into `outCentre`
 * and returns the orbit distance that frames the whole system, or 0 when there is no star.
 */
export type HostStarFocus = (outCentre: { copy(v: unknown): unknown }, fovDeg: number, aspect: number) => number;
export const HOST_STAR_FOCUS_KEY = 'hostStarFocus';
/**
 * Where the host star system is and how big, for what draws on it (a visual module on the Star):
 * writes its centre, returns its radius (0 when there is none). Published beside the focus reader.
 */
export type HostStarBody = (outCentre: { copy(v: unknown): unknown }) => number;
export const HOST_STAR_BODY_KEY = 'hostStarBody';
/**
 * The temperature (K) of the star this scene shows, the primary's in a double or triple system;
 * 0 when there is none. Published beside the two readers above, for what follows the star's colour
 * from outside the scene.
 */
export type HostStarTemperature = () => number;
export const HOST_STAR_TEMPERATURE_KEY = 'hostStarTemperature';

const hostStarListeners = new Set<(scene: unknown) => void>();

/**
 * Hears every scene whose star was shown, changed or taken away; read the new temperature from the
 * scene (`HOST_STAR_TEMPERATURE_KEY`). Returns the unsubscribe.
 */
export function subscribeHostStar(listener: (scene: unknown) => void): () => void {
  hostStarListeners.add(listener);
  return () => hostStarListeners.delete(listener);
}

function notifyHostStar(scene: unknown): void {
  hostStarListeners.forEach((listener) => {
    try {
      listener(scene);
    } catch {
      // A listener that throws must never cost the card its star.
    }
  });
}

type AnyRecord = Record<string, unknown>;

function asRecord(v: unknown): AnyRecord | null {
  return v && typeof v === 'object' ? (v as AnyRecord) : null;
}

// ─── The flag ──────────────────────────────────────────────────────────────────────────────────
// Same shape as the Studio and offline-downloads flags: the URL wins and is remembered, so the reload
// that follows keeps the choice; the build flag turns it on for everyone.

export const STAR_FLAG_PARAM = 'star';
export const STAR_FLAG_STORAGE_KEY = 'orbiters.star';

function parseFlag(raw: unknown): boolean | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const value = String(raw).toLowerCase();
  return value !== '0' && value !== 'false';
}

export function isStarFlagEnabled({
  search = typeof window !== 'undefined' ? window.location.search : '',
  storage: bag = prefsBag,
  buildFlag = import.meta.env?.VITE_STAR,
}: { search?: string; storage?: Pick<DeviceBag, 'getItem' | 'setItem'> | null; buildFlag?: string } = {}): boolean {
  let fromUrl: boolean | null = null;
  try {
    fromUrl = parseFlag(new URLSearchParams(search || '').get(STAR_FLAG_PARAM));
  } catch {
    fromUrl = null;
  }
  if (fromUrl !== null) {
    try {
      bag?.setItem(STAR_FLAG_STORAGE_KEY, fromUrl ? '1' : '0');
    } catch {
      // A session-only answer is still an answer.
    }
    return fromUrl;
  }
  try {
    const stored = parseFlag(bag?.getItem(STAR_FLAG_STORAGE_KEY));
    if (stored !== null) return stored;
  } catch {
    // Unreadable storage reads as unset.
  }
  // On by default while the star is being tried out on real worlds; `?star=0` (remembered) or
  // VITE_STAR=0 turns it off.
  return parseFlag(buildFlag) !== false;
}

// ─── Params ────────────────────────────────────────────────────────────────────────────────────

/** The world's real host-star record, under either name its era used. */
export function stellarDataOf(world: unknown): AnyRecord | null {
  const stepOne = asRecord(asRecord(asRecord(world)?.metadata)?.step_one);
  return asRecord(stepOne?.astronomical_body) ?? asRecord(stepOne?.astronomicalBody);
}

/**
 * The record as the library reads it: the whole host-star record, so every field the library learns
 * to read (age, metallicity, a detected disc, a known binary companion, the planet name's "(AB)" /
 * "(ABC)" suffix, ...) arrives without a change here. The library ignores what it does not know.
 * Only the two archive-column names it does not read are carried over (`sy_snum` / `cb_flag`).
 */
export function stellarInputOf(world: unknown): AnyRecord | null {
  const r = stellarDataOf(world);
  if (!r) return null;
  return { ...r, starCount: r.starCount ?? r.sy_snum, circumbinary: r.circumbinary ?? r.cb_flag };
}

const finiteNumber = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);

/**
 * The star this world shows. Precedence per field: saved author value → (for
 * azimuth / elevation) a placement framed for this camera → stellar data → library defaults
 * (`normalizeStarParams` completes and clamps at every step, and a saved field that is missing or
 * malformed falls through to the one below instead of to the default).
 */
export function resolveStarParams(
  lib: Pick<StarLib, 'normalizeStarParams' | 'starParamsFromStellarData' | 'defaultStarPlacement'>,
  { world, preview, view }: { world: unknown; preview: unknown; view?: StarView | null },
): StarParams {
  const saved = asRecord(asRecord(preview)?.star) ?? {};
  let base = lib.normalizeStarParams(lib.starParamsFromStellarData(stellarInputOf(world)));
  // The library's default direction knows nothing of this camera — framed for it, the star sits
  // beside the planet instead of behind or on top of it. Only for what the author left unset.
  if (view && lib.defaultStarPlacement && !(finiteNumber(saved.azimuth) && finiteNumber(saved.elevation))) {
    const placement = lib.defaultStarPlacement({
      ...view,
      starRadius: base.radius as number,
      distance: finiteNumber(saved.distance) ? (saved.distance as number) : (base.distance as number),
    });
    base = lib.normalizeStarParams({ azimuth: placement.azimuth, elevation: placement.elevation }, base);
  }
  return lib.normalizeStarParams(saved, base);
}

// ─── Level ─────────────────────────────────────────────────────────────────────────────────────

/** The quietest main output that still lights the star, in dBFS; silence and below read 0. */
const LEVEL_FLOOR_DB = -36;

/**
 * Main output gain (linear, as `AudioEngineAdapter.getAmplitude()` reports it) → 0..1 on a dB
 * scale, the way a meter reads — linear gain would leave ordinary music in the bottom fifth.
 */
export function meterLevel(gain: number): number {
  if (!(gain > 0)) return 0;
  const db = 20 * Math.log10(gain);
  const v = (db - LEVEL_FLOOR_DB) / -LEVEL_FLOOR_DB;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// ─── Loading ───────────────────────────────────────────────────────────────────────────────────

let libPromise: Promise<StarLib | null> | null = null;

/**
 * The library, once per page. A failed import resolves null (and warns once) — the installed shared
 * package may predate the `./star` subpath.
 */
/** A graphics preference in any spelling ('low', 'LOW' …) → the star's tier; anything else → 'mid'. */
export function starTier(v: unknown): 'low' | 'mid' | 'high' {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return s === 'low' || s === 'high' ? s : 'mid';
}

export function loadStarLib(): Promise<StarLib | null> {
  libPromise ??= import('entangled-worlds-orbiters-shared/star').then(
    (mod) => mod as unknown as StarLib,
    (err: unknown) => {
      console.warn('[OrbitersPlayMode] Host star unavailable — playing without it:', err);
      return null;
    },
  );
  return libPromise;
}

// ─── The owner ─────────────────────────────────────────────────────────────────────────────────

export interface PlayModeStarOptions {
  frames: FrameSource;
  /** The voice's main output level, linear gain (0 when silent). Read once per drawn frame. */
  getMainLevel?: () => number;
  load?: () => Promise<StarLib | null>;
  isFlagEnabled?: () => boolean;
}

/** The camera, as the default placement needs it; null when the loop exposes none. */
function viewOf(frames: FrameSource, planetRadius: number | undefined): StarView | null {
  const camera = frames.camera;
  if (!camera || !finiteNumber(camera.fov) || !finiteNumber(camera.aspect)) return null;
  return {
    fovDeg: camera.fov,
    aspect: camera.aspect,
    cameraDistance: camera.position.length(),
    planetRadius: finiteNumber(planetRadius) ? (planetRadius as number) : 0.5,
  };
}

export class PlayModeStar {
  #manager: StarManagerLike | null = null;
  /** The scene the star was put in, and the frame inside it that keeps the star still. */
  #scene: Object3DLike | null = null;
  #anchor: Object3DLike | null = null;
  #lib: StarLib | null = null;
  /** The resolved temperature of the star now shown, K; 0 with no star. */
  #temperatureK = 0;
  readonly #frames: FrameSource;
  readonly #getMainLevel: () => number;
  readonly #load: () => Promise<StarLib | null>;
  readonly #isFlagEnabled: () => boolean;

  readonly #onFrame = (frame: { nowSec: number }): void => {
    const manager = this.#manager;
    if (!manager) return;
    let gain = 0;
    try {
      gain = this.#getMainLevel();
    } catch {
      gain = 0;
    }
    manager.setLevel(meterLevel(gain));
    // The world's spin is applied to the whole scene (see `applyWorldAnimation`), and a planet's
    // spin does not carry its sun around it: the anchor undoes the scene's turn, as the moons'
    // orbit undoes it for theirs, so the star stays where it was placed.
    if (this.#anchor && this.#scene) this.#anchor.quaternion.copy(this.#scene.quaternion).invert();
    manager.tick(frame.nowSec, this.#frames.camera);
  };

  constructor({ frames, getMainLevel = () => 0, load = loadStarLib, isFlagEnabled = isStarFlagEnabled }: PlayModeStarOptions) {
    this.#frames = frames;
    this.#getMainLevel = getMainLevel;
    this.#load = load;
    this.#isFlagEnabled = isFlagEnabled;
  }

  /** The live star manager, or null. */
  get manager(): StarManagerLike | null {
    return this.#manager;
  }

  /**
   * Show this world's star (or none). Never throws. Reuses the live star when scene and renderer are unchanged —
   * a card swap between two starred worlds only rewrites params. `isStale` is asked after the lazy
   * import: a superseded activation leaves the star alone for the newer one to decide.
   */
  async apply({
    world,
    preview,
    scene,
    renderer,
    planetRadius,
    lighting,
    bounds,
    quality,
    isStale = () => false,
  }: {
    world: unknown;
    preview: unknown;
    scene: unknown;
    renderer: unknown;
    /** The planet's radius in scene units (the shared builders' default when unset). */
    planetRadius?: number;
    /** The world's saved (pre-star) lighting: its diffuse and colour become the star's key. */
    lighting?: unknown;
    /** This world's scene sizes; the star's distance is clamped so the system never touches them. */
    bounds?: StarSceneBounds | null;
    /** The session's graphics tier (low | mid | high) — the same one the renderer's profile uses. */
    quality?: string;
    isStale?: () => boolean;
  }): Promise<StarLit | null> {
    const tier = starTier(quality);
    if (!scene || !renderer) {
      this.dispose();
      return null;
    }
    // Decided before the import, so a page staged without the star never loads the library.
    if (!this.#isFlagEnabled()) {
      this.dispose();
      return null;
    }
    const lib = await this.#load();
    if (isStale()) return null;
    const params = lib
      ? resolveStarParams(lib, { world, preview, view: viewOf(this.#frames, planetRadius) })
      : null;
    if (!lib || !params) {
      this.dispose();
      return null;
    }
    const live = this.#manager;
    // A tier change rebuilds (the tier is compiled into the star's shaders); anything else updates in place.
    if (live && this.#scene === scene && live.renderer === renderer && (live.quality ?? tier) === tier) {
      try {
        live.setParams(params);
        live.setSceneBounds?.(bounds ?? null);
        this.#showTemperature(params);
        return this.#light(lib, live, lighting);
      } catch (err) {
        console.warn('[OrbitersPlayMode] Host star failed to update — playing without it:', err);
        this.dispose();
        return null;
      }
    }
    this.dispose();
    try {
      const host = scene as Object3DLike;
      const anchor: Object3DLike = new THREE.Group();
      anchor.name = 'hostStarAnchor';
      host.add(anchor);
      this.#scene = host;
      this.#anchor = anchor;
      const manager = new lib.StarManager(anchor as never, { renderer: renderer as never, quality: tier });
      this.#manager = manager;
      this.#lib = lib;
      this.#frames.addRenderCallback(this.#onFrame);
      manager.setParams(params);
      manager.setSceneBounds?.(bounds ?? null);
      const userData = sceneUserData(scene);
      if (userData) {
        userData[HOST_STAR_FOCUS_KEY] = this.#focus;
        userData[HOST_STAR_BODY_KEY] = this.#body;
        userData[HOST_STAR_TEMPERATURE_KEY] = this.#temperature;
      }
      this.#showTemperature(params);
      return this.#light(lib, manager, lighting);
    } catch (err) {
      // Decoration: a star that cannot be built must never cost the card its world.
      console.warn('[OrbitersPlayMode] Host star failed to build — playing without it:', err);
      this.dispose();
      return null;
    }
  }

  /**
   * The star's key + fill from the world's saved lighting — from the defaults up every time, so a
   * star reused across worlds never keeps the previous world's. Null when this library's star does
   * not light the scene (the host then keeps its own lights).
   */
  #light(lib: StarLib, manager: StarManagerLike, lighting: unknown): StarLit | null {
    const fromLegacy = lib.lightingFromLegacy;
    if (!manager.setLighting || !fromLegacy || typeof fromLegacy(null).ambient !== 'number') return null;
    const resolved = starLightingOf({ ...lib, lightingFromLegacy: fromLegacy }, lighting);
    manager.setLighting(resolved.lighting);
    return { ambient: resolved.ambient };
  }

  /** Take the star out of the scene and free its GPU resources. Idempotent. */
  dispose(): void {
    if (!this.#manager && !this.#anchor) return;
    this.#frames.removeRenderCallback(this.#onFrame);
    const userData = sceneUserData(this.#scene);
    if (userData?.[HOST_STAR_FOCUS_KEY] === this.#focus) delete userData[HOST_STAR_FOCUS_KEY];
    if (userData?.[HOST_STAR_BODY_KEY] === this.#body) delete userData[HOST_STAR_BODY_KEY];
    if (userData?.[HOST_STAR_TEMPERATURE_KEY] === this.#temperature) delete userData[HOST_STAR_TEMPERATURE_KEY];
    const scene = this.#scene;
    this.#manager?.dispose();
    this.#manager = null;
    // The anchor holds no GPU resources of its own — the star's are freed above.
    this.#anchor?.removeFromParent();
    this.#anchor = null;
    this.#scene = null;
    this.#lib = null;
    this.#temperatureK = 0;
    notifyHostStar(scene);
  }

  readonly #temperature: HostStarTemperature = () => this.#temperatureK;

  #showTemperature(params: StarParams): void {
    const next = finiteNumber(params.temperatureK) ? (params.temperatureK as number) : 0;
    if (next === this.#temperatureK) return;
    this.#temperatureK = next;
    notifyHostStar(this.#scene);
  }

  /** Scratch the focus is read into every frame while the Star is focused — no allocation. */
  #focusScratch: StarFocus | null = null;

  readonly #body: HostStarBody = (outCentre) => {
    const focus = this.#manager?.getFocus?.(this.#focusScratch ?? undefined);
    if (!focus || !(focus.radius > 0)) return 0;
    this.#focusScratch = focus;
    outCentre.copy(focus.center);
    return focus.radius;
  };

  readonly #focus: HostStarFocus = (outCentre, fovDeg, aspect) => {
    const manager = this.#manager;
    const framing = this.#lib?.framingDistance;
    if (!manager?.getFocus || !framing) return 0;
    const focus = manager.getFocus(this.#focusScratch ?? undefined);
    if (!focus || !(focus.radius > 0)) return 0;
    this.#focusScratch = focus;
    outCentre.copy(focus.center);
    return framing(focus.radius, fovDeg, aspect);
  };
}

function sceneUserData(scene: unknown): AnyRecord | null {
  const s = asRecord(scene);
  return s ? asRecord(s.userData) : null;
}

