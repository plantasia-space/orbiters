import { updateDefaultLights } from 'entangled-worlds-orbiters-shared/core';
// A namespace import: the layout sizes are newer than the pinned package (2.10.0), and a named
// import of a missing export fails the build. See `moonFloorOf`.
import * as sharedMoons from 'entangled-worlds-orbiters-shared/moons';

const { MoonsManager } = sharedMoons;
import { EARTH_RADIUS_UNITS } from 'entangled-worlds-orbiters-shared/world';
import { isPerformanceModeEnabled } from '../../config/performanceMode';
import { PlayModeStar } from './setupStar';
import { setSkyWorld } from '../../world/SceneSpace';
// Which files a world draws with is one question with one answer — an offline download asks it too,
// before anything is drawn, and a second copy of these candidate lists would let the two diverge.
import {
  extractPreview,
  resolveCloudsTextureUrl,
  resolveMoonsTextureUrl,
  resolveTextureUrl,
} from '../../world/worldTextureUrls';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

function toHexInt(hex: Loose) {
  if (typeof hex === 'number') return hex >>> 0;
  if (typeof hex !== 'string') return undefined;
  const clean = hex.trim().replace(/^#/, '');
  if (!clean) return undefined;
  const parsed = Number.parseInt(clean, 16);
  return Number.isFinite(parsed) ? (parsed >>> 0) : undefined;
}

/** The world's saved lighting (from before the star lit the scene), under either home. */
function savedLighting(metadata: Loose = {}, preview: Loose = {}) {
  return preview.lighting || metadata.lighting || {};
}

/**
 * Night-side self-glow for the moons while the star lights the scene: low, so their dark sides read
 * (the generator's own default is tuned for the old flat, all-round light).
 */
const STAR_LIT_MOON_EMISSIVE_LIFT = 0.05;
/** The shared moons' own default glow, for a scene the star does not light. */
const UNLIT_MOON_EMISSIVE_LIFT = 0.18;

/**
 * The star is the scene's light: its key and fill take over from the flat white hemisphere, which is
 * switched off so the planet shows a day and a night side, and the ambient drops to the one that
 * pairs with the star (`apply` resolves it from the world's saved lighting, new keys raw, old ones
 * through the library's legacy mapping). Without a lighting star — the 3D staged without it, or a
 * shared package that predates it — the hemisphere stays as it always was.
 */
function applyStarLighting(scene: Loose, lit: Loose, moonsManager: Loose) {
  if (!scene) return;
  if (!lit) {
    updateDefaultLights(scene, { hemisphere: true });
    // The moons' own glow back to the unlit default (a reused manager keeps the star-lit lift).
    moonsManager?.setEmissiveLift?.(UNLIT_MOON_EMISSIVE_LIFT);
    return;
  }
  updateDefaultLights(scene, { hemisphere: false, ambientIntensity: lit.ambient });
  moonsManager?.setEmissiveLift?.(STAR_LIT_MOON_EMISSIVE_LIFT);
}

function applyLighting(scene: Loose, metadata: Loose = {}, preview: Loose = {}) {
  const lighting = savedLighting(metadata, preview);
  const ambient = lighting.ambientIntensity ?? lighting.ambient ?? 1;
  const diffuse = lighting.diffuseIntensity ?? lighting.diffuse ?? 1;
  const color = lighting.lightColor ?? lighting.color ?? '#ffffff';
  const direction = lighting.lightDirection ?? lighting.direction ?? { x: 1, y: 1, z: 1 };

  const safeDirection =
    direction && typeof direction === 'object'
      ? {
          x: Number.isFinite(direction.x) ? direction.x : 1,
          y: Number.isFinite(direction.y) ? direction.y : 1,
          z: Number.isFinite(direction.z) ? direction.z : 1,
        }
      : { x: 1, y: 1, z: 1 };

  // The lights belong to THIS voice's scene. Addressing them without it updated whichever scene was
  // ensured last, so in a multi-voice realm one voice's lighting landed on another's world.
  if (!scene) {
    console.warn('[OrbitersPlayMode] No scene — skipping lighting.');
    return;
  }
  updateDefaultLights(scene, {
    ambientIntensity: ambient,
    diffuseIntensity: diffuse,
    lightColor: color,
    lightDirection: safeDirection,
  });
}

function applyFlags(worldManager: Loose, metadata: Loose = {}, preview: Loose = {}) {
  const flags = {
    ...(metadata.flags || {}),
    ...(preview.flags || {}),
  };
  if (worldManager && typeof worldManager.setFlags === 'function' && Object.keys(flags).length) {
    worldManager.setFlags(flags);
  }
}

/**
 * How far out the shared moons reach beyond their orbit radius: the largest moon plus half the
 * orbit's scatter, from the moons package itself. Null while the pinned package predates those
 * exports — the orbit is then drawn as saved (drop this guard with the dependency bump).
 */
function moonReachOf() {
  // `in` first: asking a module namespace for a name it lacks is the whole question here.
  if (!('MOON_MAX_RADIUS' in sharedMoons) || !('MOON_ORBIT_SCATTER' in sharedMoons)) return null;
  const { MOON_MAX_RADIUS, MOON_ORBIT_SCATTER } = sharedMoons;
  if (typeof MOON_MAX_RADIUS !== 'number' || typeof MOON_ORBIT_SCATTER !== 'number') return null;
  return MOON_MAX_RADIUS + MOON_ORBIT_SCATTER / 2;
}

/** Clear space between the planet's shell and the nearest moon, as a fraction of the planet radius. */
const MOON_CLEARANCE = 0.1;

/**
 * The world's scene sizes — one answer for the moons and for the star's bounds, which must keep the
 * star system clear of both. The planet is its saved radius (the shared builders' default when
 * unset) inside its glow shell, when the world sets one.
 *
 * The moons' orbit is the saved one, pushed out ONLY when it would put a moon inside the planet or
 * its glow: at least the shell + the largest moon + the orbit's scatter + a little clear space. A
 * world saved within Entangled Worlds' ranges (planet ≤ 0.55, glow ≤ 1.6, orbit 1.5) never reaches
 * that floor, so it is drawn exactly as saved; only an out-of-range or hand-edited save moves.
 */
export function sceneSizesOf(world: Loose, preview: Loose = {}, surfaceOptions: Loose = {}) {
  const metadata = world?.metadata || {};
  const previewMoons = preview.moons || metadata.moons || {};
  let moonCount = 0;
  if (typeof previewMoons.count === 'number') {
    moonCount = previewMoons.count;
  } else if (typeof world?.moonAmount === 'number') {
    moonCount = world.moonAmount;
  } else if (typeof metadata.moonAmount === 'number') {
    moonCount = metadata.moonAmount;
  }
  const planetRadius = typeof surfaceOptions.sphereRadius === 'number' && surfaceOptions.sphereRadius > 0
    ? surfaceOptions.sphereRadius
    : EARTH_RADIUS_UNITS;
  const glowScale = surfaceOptions.glow !== false && typeof surfaceOptions.glowScale === 'number'
    ? surfaceOptions.glowScale
    : null;
  const shell = planetRadius * Math.max(1, glowScale ?? 1);
  const reach = moonReachOf();
  const minOrbit = reach === null ? 0 : shell + reach + MOON_CLEARANCE * planetRadius;
  const saved = previewMoons.orbitRadius ?? metadata?.moons?.orbitRadius ?? 1.5;
  const moonOrbitRadius = Math.max(minOrbit, Number.isFinite(saved) ? saved : 1.5);
  return { moonCount, planetRadius, glowScale, moonOrbitRadius };
}

/** What the star must stay clear of: the planet (with its glow shell) and the moons' orbit. */
function starSceneBoundsOf(sizes: Loose) {
  const bounds: Loose = {
    planetRadius: sizes.planetRadius,
    moonOrbitRadius: sizes.moonCount > 0 ? sizes.moonOrbitRadius : 0,
  };
  if (sizes.glowScale !== null) bounds.cloudOrGlowScale = sizes.glowScale;
  return bounds;
}

async function setupMoons({
  world, preview, scene, moonsManager, renderer, sizes,
}: Loose) {
  if (!scene) return { moonsManager };

  let manager = moonsManager;
  if (!manager) {
    // Thread this voice's renderer so KTX2 moon textures bind to its context (shared 3.0: no
    // window-global fallback exists).
    manager = new MoonsManager(scene, { renderer });
  }

  const metadata = world?.metadata || {};
  const previewMoons = preview.moons || metadata.moons || {};
  const { moonCount, moonOrbitRadius: orbitRadius } = sizes;

  const resolvedTexture = resolveMoonsTextureUrl(world, preview);
  const moonColor =
    previewMoons.moonColor ||
    previewMoons.color ||
    metadata?.moons?.moonColor ||
    '#ffffff';

  const seed =
    world?.worldId ||
    metadata.worldId ||
    metadata.id ||
    'orbiters-world';

  const options: Loose = {
    seed,
    orbitRadius,
    moonColor,
    useTexture: !!resolvedTexture,
  };
  if (resolvedTexture) {
    options.textureKey = resolvedTexture;
  }

  try {
    await manager.setAmount(moonCount, options);
  } catch (err) {
    console.warn('[OrbitersPlayMode] Failed to configure moons:', err);
  }

  return { moonsManager: manager };
}

export class OrbitersPlayMode {
  /**
   * @param deps `is3dOff` is asked once per activation, at the moment
   *   the world would be built. It is a dependency rather than a module-level read because the scene
   *   profile has ONE owner — the scene profile controller — and this class only builds what that
   *   owner has already decided. The default keeps a play mode constructed without it (edit mode
   *   builds its own loader) reading the same preference as everything else.
   */
  /** Bumped by every `activate` — see the note there. Only the newest activation may touch the scene. */
  #activation = 0;
  declare star: PlayModeStar | null;
  declare moonsManager: Loose;
  declare lastContext: Loose;
  declare isActive: boolean;
  declare is3dOff: () => boolean;
  declare onWorldHydrated: ((...args: Loose[]) => Loose) | undefined;
  declare scene: Loose;
  declare worldManager: Loose;

  /**
   * @param [opts.frames] The voice's
   *   frame loop (`WorldSceneController`). Without one there is no host star: a star that is never
   *   ticked would sit frozen, so a builder that passes none draws none.
   * @param [opts.getMainLevel] The voice's main output level (linear gain), read once
   *   per drawn frame to pulse the star.
   */
  constructor({ worldManager, scene, onWorldHydrated, is3dOff, frames, getMainLevel }: { worldManager?: Loose; scene?: Loose; onWorldHydrated?: ((...args: Loose[]) => Loose); is3dOff?: () => boolean; frames?: { addRenderCallback: ((...args: Loose[]) => Loose); removeRenderCallback: ((...args: Loose[]) => Loose); }; getMainLevel?: () => number; } = {}) {
    this.worldManager = worldManager;
    this.scene = scene;
    this.onWorldHydrated = onWorldHydrated;
    this.is3dOff = typeof is3dOff === 'function' ? is3dOff : isPerformanceModeEnabled;
    this.isActive = false;
    this.lastContext = null;
    this.moonsManager = null;
    this.star = frames ? new PlayModeStar({ frames, getMainLevel }) : null;
  }

  async refresh(context: Loose) {
    return this.activate(context);
  }

  async activate(context: Loose = {}) {
    this.isActive = true;
    this.lastContext = context;
    // Which activation this is. `activate` awaits the network (textures, moons) and card swaps arrive
    // faster than those resolve, so two can be in flight at once — and the LOSER must not act on the
    // scene it comes back to. `WorldManager.setMode` already carries its own token for the world it
    // builds; this covers the teardown below, which reaches for `disposeCurrent()` directly and would
    // otherwise let a superseded activation's late failure dispose the world the NEWER one just
    // installed, leaving the current card with no world at all.
    const activation = ++this.#activation;
    const supersededActivation = () => activation !== this.#activation;

    const world = context.trackData?.entangledWorld || context.entangledWorld;
    if (!world) {
      console.warn('[OrbitersPlayMode] Missing entangled world data – skipping shared renderer.');
      return false;
    }
    // Which sky: recorded even with the 3D off, so it is the right one when the 3D comes back.
    setSkyWorld(this.scene || context.scene, world);

    // With the 3D off there is nothing to build, and building it anyway is not a harmless waste — it
    // is the cost that shows up as the audio breaking. The planet's texture is fetched and decoded,
    // the moons' compressed textures are transcoded, geometry is uploaded; all of it on the main
    // thread, and all of it for a scene no renderer will ever draw. This is also what made adding a
    // voice cut the sound for about a second, because a new voice does exactly this work.
    //
    // `lastContext` is still recorded above, so turning the 3D back on rebuilds from the same world
    // data that was in force here, without going back to the network for it.
    if (this.is3dOff()) {
      return true;
    }

    // The preference above says whether the 3D is WANTED. This says whether it is POSSIBLE, and they
    // are not the same question — which is what made a card in a room die rather than load.
    //
    // The renderer belongs to `WorldSceneController` and the preference to the scene profile
    // controller, and the two can legitimately disagree for a moment: a realm voice asked for the 3D
    // back before its compositor exists is left with no renderer (`#build3d` returns early rather
    // than building a second context over the realm's), while the preference already reads "on".
    // Every world builder below needs the real renderer — the texture loaders THROW without it — so
    // building here threw out of the world, out of `setMode`, and out of session bootstrap, taking
    // the whole card with it: audio loaded, nothing playable, and in a room the deck barrier released
    // on a load that had failed.
    //
    // A missing renderer is not an error, it is "there is nothing to draw with yet". Treated as such
    // it degrades exactly like the no-3D mode — the card loads, plays, and acks — and the world is
    // rebuilt from `lastContext` when the renderer arrives, the same way turning the 3D back on does.
    if (!this.worldManager?.renderer) {
      console.warn(
        '[OrbitersPlayMode] No renderer for this voice yet — loading the card without its world.',
        { hasWorldManager: Boolean(this.worldManager), is3dOff: this.is3dOff() },
      );
      return true;
    }

    const metadata = world.metadata || {};
    const preview = extractPreview(metadata);

    applyLighting(this.scene || context.scene, metadata, preview);
    applyFlags(this.worldManager, metadata, preview);

    const textureUrl = resolveTextureUrl(world, preview);
    const graphicsPreference = context.graphicsPreference || 'high';

    const sphere = preview.sphere || metadata.sphere || {};
    const glow = preview.glow || metadata.glow || {};
    const clouds = preview.clouds || metadata.clouds || {};
    const cloudsTextureUrl = resolveCloudsTextureUrl(world, preview);

    const surfaceOptions = {
      sphereRadius: sphere.radius,
      sphereWidthSegments: sphere.widthSegments,
      sphereHeightSegments: sphere.heightSegments,
      materialRoughness: sphere.materialRoughness ?? sphere.roughness,
      materialMetalness: sphere.materialMetalness ?? sphere.metalness,
      glow: glow.enabled ?? true,
      glowScale: glow.scale,
      glowRimHex: toHexInt(glow.rim ?? glow.rimColor),
      glowFacingHex: toHexInt(glow.facing ?? glow.inner),
      glowBias: glow.bias,
      glowFresnelScale: glow.fresnelScale,
      glowPower: glow.power,
      cloudsEnabled: clouds.enabled ?? false,
      cloudsTextureUrl,
      cloudsColor: toHexInt(clouds.color),
      cloudsOpacity: clouds.opacity,
      cloudsSpeed: clouds.speed,
    };

    const runMoonsSetup = async () => {
      // Checked on the way in AND on the way out. `setupMoons` transcodes textures over the network,
      // so a card swap lands inside it routinely — and `this.moonsManager` is the VOICE's, not this
      // activation's. A superseded activation writing it would hang the previous card's moons on the
      // world the newer one just built.
      if (supersededActivation()) return;
      const result = await setupMoons({
        world,
        preview,
        renderer: this.worldManager?.renderer,
        scene: this.scene || context.scene,
        moonsManager: this.moonsManager,
        sizes: sceneSizesOf(world, preview, surfaceOptions),
      });
      if (supersededActivation()) return;
      this.moonsManager = result.moonsManager;
    };

    const isRecoverableTextureError = (err: Loose) => {
      const message = `${err?.message || err || ''}`.toLowerCase();
      const isDomLoadError =
        typeof Event !== 'undefined'
        && err instanceof Event
        && err.type === 'error';
      const isFetchFailure =
        (err instanceof TypeError && message === 'failed to fetch')
        || (err?.name === 'NetworkError');
      return (
        isDomLoadError ||
        isFetchFailure ||
        message.includes('missing ktx 2.0 identifier') ||
        message.includes('ktx2') ||
        message.includes('basisu') ||
        message.includes('texture') ||
        message.includes('image bitmap')
      );
    };

    // What the plain sphere is allowed to fail on. Wider than `isRecoverableTextureError` because by
    // this point the suspect is usually the RENDERER rather than any one texture — a voice without one
    // fails in the loaders and in three.js itself, and those read as WebGL/context errors.
    //
    // PHRASES, not bare words. Matching "renderer" or "context" anywhere in a message also catches
    // ordinary programming errors — `Cannot read properties of undefined (reading 'renderer')` from a
    // bug in the surface options, or anything mentioning `AudioContext` on its way out of the moons —
    // and turning one of those into a world-less card that acks READY to the room is precisely the
    // outcome this branch is scoped to avoid.
    const isDrawingError = (err: Loose) => {
      if (isRecoverableTextureError(err)) return true;
      const message = `${err?.message || err || ''}`.toLowerCase();
      return (
        message.includes('requires the owning renderer') ||
        message.includes('webglrenderer') ||
        message.includes('webgl context') ||
        message.includes('context lost') ||
        message.includes('createcontext')
      );
    };

    // A missing optional layer costs only that layer, and the shared builders own that: a surface,
    // cloud or moon texture that cannot be loaded leaves the world without it rather than failing the
    // build. What can still fail a textured build is the drawing itself (a texture the renderer cannot
    // take), and then the fallback is the plain sphere with NOTHING to fetch — clouds off, no cloud
    // URL — never a copy of the options that just failed, which would ask for the same assets again.
    const plainSphere = { mode: 3 as const, options: { ...surfaceOptions, cloudsEnabled: false, cloudsTextureUrl: undefined } };
    const attempts: Array<{ mode: 1 | 3; options: Loose }> = textureUrl
      ? [{ mode: 1, options: { textureUrl, ...surfaceOptions } }, plainSphere]
      : [{ mode: 3, options: surfaceOptions }];
    if (!textureUrl) console.warn('[OrbitersPlayMode] No texture URL in world data — rendering the plain sphere.');

    // The LAST attempt is the only one allowed to give up. A drawing that cannot be built is not a
    // reason to lose the card: the audio, the session and the controls are all already there, and the
    // player would rather have a plain orbiter than an error. Letting this throw is what turned a
    // texture problem into a dead card and, in a room, into a deck barrier released on a load that
    // never completed — see the renderer note at the top of `activate`.
    //
    // Scoped, not blanket: a failure that is NOT about drawing still propagates, because hiding one
    // behind a card that looks loaded is how a broken session gets acked to the rest of the room as
    // ready. A textured attempt falls through only on a texture failure; a plain-sphere attempt on any
    // drawing failure, as it always has.
    let activeMode: Loose = null;
    for (const [i, { mode, options }] of attempts.entries()) {
      // A retry is a NEW `setMode`, with a newer token than the world a newer activation may have
      // installed while this one was failing — so it would replace that world. Stop here instead.
      if (i > 0 && supersededActivation()) return true;
      try {
        await this.worldManager.setMode(mode, options);
        await runMoonsSetup();
        activeMode = mode;
        break;
      } catch (err) {
        const canFallBack = mode === 1 ? isRecoverableTextureError(err) : isDrawingError(err);
        if (!canFallBack) throw err;
        if (i === attempts.length - 1) {
          console.error(
            '[OrbitersPlayMode] Plain sphere fallback failed too — loading the card without its world:',
            err,
          );
        } else {
          console.warn('[OrbitersPlayMode] Texture mode failed, using normal sphere fallback:', err);
        }
      }
    }

    if (activeMode === null) {
      // ...unless a newer activation has taken over meanwhile, in which case the world now standing
      // is ITS world, and this one has no business disposing it.
      if (supersededActivation()) return true;
      // Take the OLD world down before giving up. `WorldManager.setMode` only disposes the outgoing
      // world once a new one has been built, and a card swap re-enters play mode through `refresh()`
      // — which never calls `deactivate()`. So without this the player is left looking at the
      // PREVIOUS card's planet and moons while hearing the new session, with nothing on screen
      // saying anything is wrong. An empty centre is the honest picture of what happened.
      await this.#shedWorld(context);
      // No world was built, so there is no render state to report and nothing to hydrate from. Said
      // once, plainly, because "the card is up but the planet is not" is otherwise indistinguishable
      // from the no-3D mode when you are reading a log after the fact.
      console.warn('[OrbitersPlayMode] Card loaded without a world.', { textureUrl });
      return true;
    }

    // The world is built; everything past here PUBLISHES it — a window-global other code reads back,
    // and the hydration callback the rest of the voice reacts to. A superseded activation announcing
    // its card here would describe a world that is not on screen, so it stops instead. (What it did
    // build is disposed by the newer activation's own `setMode`, which never adopted it.)
    if (supersededActivation()) return true;

    // After the planet, never instead of it. `apply` never throws; what it returns says whether the
    // star now lights the scene.
    const scene = this.scene || context.scene;
    // The world's outer radius (its glow included), for the camera to travel round, never through.
    if (scene?.userData) {
      const { planetRadius, glowScale } = sceneSizesOf(world, preview, surfaceOptions);
      scene.userData.worldRadius = planetRadius * Math.max(1, glowScale ?? 1);
    }
    const lighting = savedLighting(metadata, preview);
    const lit = await this.star?.apply({
      world,
      preview,
      scene: this.scene || context.scene,
      renderer: this.worldManager?.renderer,
      planetRadius: typeof surfaceOptions.sphereRadius === 'number' ? surfaceOptions.sphereRadius : EARTH_RADIUS_UNITS,
      lighting,
      bounds: starSceneBoundsOf(sceneSizesOf(world, preview, surfaceOptions)),
      quality: graphicsPreference,
      isStale: supersededActivation,
    });
    if (supersededActivation()) return true;
    applyStarLighting(scene, lit ?? null, this.moonsManager);

    if (typeof window !== 'undefined') {
      (window as { __orbitersWorldRenderState?: unknown }).__orbitersWorldRenderState = {
        graphicsPreference,
        activeMode,
        textureUrl,
        glowEnabled: surfaceOptions.glow !== false,
        // What is drawn, not what was asked for: the builders drop clouds whose texture did not load.
        cloudsEnabled: Boolean(scene?.getObjectByName?.('worldCloudShell')),
      };
    }

    this.onWorldHydrated?.({ ...context, mode: activeMode, textureUrl });
    return true;
  }

  /**
   * Take this voice's world out of the scene — the planet and the moons both. Shared by `deactivate`
   * and by the give-up branch of `activate`, which needs exactly the same teardown for a different
   * reason: there, no new world could be built, and the outgoing one would otherwise stay up.
   */
  async #shedWorld(context: Loose = null) {
    this.worldManager?.disposeCurrent?.();

    const fallbackContext = context || this.lastContext || {};
    const scene = this.scene || fallbackContext.scene;
    if (scene && this.moonsManager?.group) {
      scene.remove(this.moonsManager.group);
    }
    if (this.moonsManager) {
      await this.moonsManager.setAmount(0);
    }
    // Dropped, not kept for next time. A moons manager is bound to the renderer it was built with —
    // that is how its compressed textures get transcoded — and the renderer does not survive the 3D
    // being turned off. Reusing this one after a rebuild would bind the new world's moons to a
    // context that no longer exists.
    this.moonsManager = null;
    // Same reason as the moons: the star is bound to the renderer that is going away.
    this.star?.dispose();
  }

  /**
   * The voice is going away. Its world goes with its scene, but the star's GPU resources live on the
   * renderer, which in a realm is the compositor's and outlives the voice — so they are freed here.
   * Also invalidates any activation still in flight, so a late one cannot build a star afterwards.
   */
  disposeStar() {
    this.#activation += 1;
    this.star?.dispose();
  }

  /** @param {object | null} [context] */
  async deactivate(context: Loose | null = null) {
    if (!this.isActive) return;
    this.isActive = false;
    // Leaving play mode invalidates any activation still in flight, for the same reason a newer
    // activation does: an in-flight one resolving after this would build moons into a scene that has
    // moved on — onto edit mode's world, which the author is in the middle of using.
    this.#activation += 1;
    await this.#shedWorld(context);
  }

  setActiveDimension() {
    return false;
  }
}

export default OrbitersPlayMode;
