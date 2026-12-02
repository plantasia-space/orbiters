import * as THREE from 'three';
import { createSky, normalizeSkyParams, parseWorldSky, type Sky, type SkyParams, type WorldSky } from 'entangled-worlds-orbiters-shared/sky';
import { skyFileUrl, skyLookOf, skyPlanetOf } from './skyFile';

/**
 * @file src/world/SceneSpace.ts
 * @description The ONE owner of this voice's scene background: the real night sky.
 *
 * The sky is the stars as seen from the world's host star (Earth's sky for a world with no catalogue
 * planet), drawn by the shared package's sky (`entangled-worlds-orbiters-shared/sky`): the stars in
 * one draw, the Milky Way's glow baked once and shared per renderer, the constellation figures. The
 * file comes from the backend (`skyFile.ts`); this module owns WHETHER a sky is up, which one, and
 * how much of it a device draws.
 *
 * It shows only once both halves are known: the 3D is on (`applySpaceBackground`) and the world is
 * known (`setSkyWorld`). Showing Earth's sky while a world loads would fetch a file the scene throws
 * away a moment later.
 *
 * Disabling RELEASES: the star buffer, the glow's share and the materials go back through the
 * renderer that is still standing, synchronously, because the caller gives that renderer up next.
 */

/** Stars and glow detail a device draws: a phone or the light graphics profile gets fewer, softer. */
const PHONE = { maxStars: 15000, nebulaSize: 256 };
const DESKTOP = { maxStars: Infinity, nebulaSize: 512 };

/** What the scene shows behind the stars. Not `null`: the renderer clears transparent, not black. */
const BLACK = new THREE.Color(0x000000);

interface SpaceState {
  /** The 3D is on and the voice is not going away. */
  enabled: boolean;
  renderer: THREE.WebGLRenderer | null;
  /** The light graphics profile: stars kept, glow off. */
  light: boolean;
  /** Which sky: the world's planet, null for Earth's; undefined until a world is known. */
  planet: string | null | undefined;
  /** The world's saved look, as stored (normalised on use). */
  look: unknown;
  sky: Sky | null;
  /** What the live sky was built for, so a change of renderer or detail rebuilds it. */
  built: { renderer: THREE.WebGLRenderer; nebulaSize: number; planet: string | null } | null;
  /** Bumped on every change, so a file that lands after a newer change is not applied. */
  ticket: number;
}

const states = new WeakMap<THREE.Scene, SpaceState>();

function stateOf(scene: THREE.Scene): SpaceState {
  let state = states.get(scene);
  if (!state) {
    state = { enabled: false, renderer: null, light: false, planet: undefined, look: null, sky: null, built: null, ticket: 0 };
    states.set(scene, state);
  }
  return state;
}

function budgetOf(light: boolean) {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return light || coarse ? PHONE : DESKTOP;
}

function paramsOf(state: SpaceState): SkyParams {
  const params = normalizeSkyParams({ ...(state.look as object | null), source: 'world' });
  params.count = Math.min(params.count, budgetOf(state.light).maxStars);
  if (state.light) params.nebula = 0;
  return params;
}

// One fetch per sky file for the page's life: every voice on the same world shares it. A planet with
// no file is remembered as none (Earth's sky then); a failed fetch is forgotten, so the next asks again.
const files = new Map<string, Promise<WorldSky | null>>();

function loadSkyFile(planet: string | null): Promise<WorldSky | null> {
  const url = skyFileUrl(planet);
  if (!url) return Promise.resolve(null);
  let pending = files.get(url);
  if (!pending) {
    pending = fetch(url)
      .then((res) => {
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`sky file ${res.status}`);
        return res.arrayBuffer().then(parseWorldSky);
      })
      .catch((error) => {
        console.warn('[SceneSpace] No sky file', url, error);
        files.delete(url);
        return null;
      });
    files.set(url, pending);
  }
  return pending;
}

async function loadSky(planet: string | null): Promise<WorldSky | null> {
  return (planet ? await loadSkyFile(planet) : null) ?? loadSkyFile(null);
}

/**
 * Keep the sky where a background is. The world's spin is applied to the whole SCENE, so every child
 * of the scene turns with the planet; the stars must not. Its world matrix stays the identity and
 * three is told not to derive it (its children still follow it). The sky's shaders drop translation,
 * so it sits at infinity wherever the camera goes.
 */
function pin(object: THREE.Object3D): void {
  object.matrixAutoUpdate = false;
  object.matrixWorldAutoUpdate = false;
  object.matrixWorld.identity();
}

function drop(scene: THREE.Scene, state: SpaceState): void {
  if (!state.sky) return;
  scene.remove(state.sky.object);
  state.sky.dispose();
  state.sky = null;
  state.built = null;
}

/** The world's author turned its sky off: it has none, and nothing is fetched or drawn for it. */
const skyOff = (look: unknown): boolean => (look as { enabled?: unknown } | null)?.enabled === false;

function sync(scene: THREE.Scene, state: SpaceState): void {
  const ticket = ++state.ticket;
  const { renderer, planet } = state;
  if (!state.enabled || !renderer || skyOff(state.look)) {
    drop(scene, state);
    return;
  }
  if (planet === undefined) return;
  const { nebulaSize } = budgetOf(state.light);
  if (state.built && (state.built.renderer !== renderer || state.built.nebulaSize !== nebulaSize)) drop(scene, state);
  if (state.sky && state.built?.planet === planet) {
    state.sky.setParams(paramsOf(state));
    return;
  }
  void loadSky(planet).then((world) => {
    if (state.ticket !== ticket || !world) return;
    if (!state.sky) {
      state.sky = createSky(renderer, paramsOf(state), { world, nebulaSize });
      pin(state.sky.object);
      scene.add(state.sky.object);
    } else {
      state.sky.setWorld(world);
      state.sky.setParams(paramsOf(state));
    }
    state.built = { renderer, nebulaSize, planet };
  });
}

/**
 * Put the sky up, or take it down. Taking it down is synchronous: the caller gives up the renderer
 * right after this, and three.js has to free the sky's buffers through a context that is still alive.
 *
 * @param options `renderer` is the one that will draw the sky — a voice in a realm shares its realm's,
 *   so it is read from the controller rather than held. `light` is the light graphics profile.
 */
export function applySpaceBackground(
  scene: THREE.Scene | null | undefined,
  { enabled, renderer, light }: { enabled?: boolean; renderer?: THREE.WebGLRenderer | null; light?: boolean } = {},
): void {
  if (!scene) return;
  const state = stateOf(scene);
  state.enabled = Boolean(enabled);
  state.renderer = enabled ? (renderer ?? null) : null;
  if (light !== undefined) state.light = light;
  // Black, never `null`, on and off. The renderer is built with `alpha: true`, so a scene with no
  // background clears to nothing and the page shows through the canvas — on a light chrome preset
  // that flashes white while the 3D goes down or the sky file loads.
  scene.background = BLACK;
  sync(scene, state);
}

/** The world this scene shows: its host star's sky (Earth's with no planet) in its saved look. */
export function setSkyWorld(scene: THREE.Scene | null | undefined, world: unknown): void {
  if (!scene) return;
  const state = stateOf(scene);
  state.planet = skyPlanetOf(world);
  state.look = skyLookOf(world);
  sync(scene, state);
}

/** The light graphics profile keeps the stars and drops the glow. */
export function setSkyLight(scene: THREE.Scene | null | undefined, light: boolean): void {
  if (!scene) return;
  const state = stateOf(scene);
  if (state.light === light) return;
  state.light = light;
  sync(scene, state);
}

/**
 * Per frame, before the scene renders: the clock, and the height this draw covers — a realm cell's in
 * CSS px, or null for the whole canvas — so the stars keep their size at any resolution and in any
 * cell. A scene with no sky pays one map lookup.
 */
export function updateSky(scene: THREE.Scene, nowSec: number, renderer: THREE.WebGLRenderer, cellHeightCss: number | null): void {
  const sky = states.get(scene)?.sky;
  if (!sky) return;
  sky.update(nowSec, cellHeightCss === null ? renderer.domElement.height : cellHeightCss * renderer.getPixelRatio());
}
