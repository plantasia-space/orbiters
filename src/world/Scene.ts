// src/Scene.ts

/**
 * @file Scene.ts
 * @version 2.0.0
 * @autor 𝐵𝓇𝓊𝓃𝒶 𝒢𝓊𝒶𝓇𝓃𝒾𝑒𝓇𝒾
 * @license MIT
 * @date 2024-12-08
 * @description World scene helpers: sphere/moon construction, camera automation, and the
 * oscilloscope overlay draw helpers. The renderer and its loop are owned by
 * `WorldSceneController`; register per-frame work through its `addRenderCallback`.
 */

import * as THREE from 'three';
import { EARTH_RADIUS_UNITS } from 'entangled-worlds-orbiters-shared/world';

import { getPlaybackState } from "../config/Constants";
import type { ParameterManager } from '../core/ParameterManager';
import type { GraphicsPreset } from '../config/performance';
import type { CameraFocus } from './cameraFocus';
import type { RingOscilloscope } from './Ring';

/** The oscilloscope helpers take the voice's own, or nothing (a missing one is inert). */
type Oscilloscope = RingOscilloscope | null | undefined;

/** What the camera automation needs of the scene controller (`WorldSceneController`). */
export interface CameraAutomationHost {
  camera: THREE.PerspectiveCamera;
  scene?: THREE.Scene | null;
  controls?: { target?: THREE.Vector3 } | null;
  /** Set each frame: true while the camera travels between bodies. */
  cameraTravelling?: boolean;
  addRenderCallback(callback: (frame?: { dtSec?: number } | null) => void): unknown;
  removeRenderCallback?(callback: (frame?: { dtSec?: number } | null) => void): unknown;
}

/** The parameters the camera reads its axes from. */
export type CameraParameters = Pick<ParameterManager, 'getNormalizedValue' | 'subscribe'> & Partial<Pick<ParameterManager, 'unsubscribe'>>;

/** A scene as the world and play mode leave it: what this module reads from `userData`. */
interface WorldSceneData {
  moonGroup?: THREE.Object3D;
  worldRoot?: THREE.Object3D;
  worldRadius?: unknown;
  hostStarFocus?: (out: THREE.Vector3, fov: number, aspect: number) => number;
}

const isCameraDebugEnabled = () =>
  typeof window !== 'undefined' && Boolean((window as Window & { __DEBUG_CAMERA__?: unknown }).__DEBUG_CAMERA__);

const cameraDebugLog = (...args: unknown[]) => {
  if (isCameraDebugEnabled()) {
    console.log('[CameraAutomation]', ...args);
  }
};

// ---------- Configurable Parameters ----------
// Min/max camera radius for zoom control
const CAMERA_RADIUS_MIN       = 1;
const CAMERA_RADIUS_MAX       = 4;

// ---------- Moon focus ----------
// The camera is the orbiter's point of view: focusing a moon moves the CENTRE of
// its orbit from the world's origin to the moon. Always the first moon — the
// world is guaranteed to have one, so instance 0 always resolves.
const MOON_FOCUS_INSTANCE = 0;
// Orbit distance while focused, expressed in MOON radii — a moon is only 1–4% of
// the planet's radius, so the world's own 1–4 unit range would leave it a speck.
// The z macro slides between these two, exactly as it slides the world's range.
// CALIBRATION KNOBS: raise for a wider shot, lower to sit closer to the moon.
const MOON_ORBIT_RADII_NEAR = 7;    // z at max (closest)
const MOON_ORBIT_RADII_FAR  = 18;   // z at min (widest)
// The near plane clips anything closer than 0.1 units, so a very small moon's
// "closest" distance is floored to keep the moon in front of it, not inside it.
// This floor — not the range above — is what actually limits how close we can get
// to a small moon; shrink it and the near plane starts eating the moon.
const MOON_NEAR_CLEARANCE = 0.02;
// ---------- Travel between bodies ----------
// A trip is a small transfer orbit, not a straight dolly: it eases in and out (smootherstep: speed
// and acceleration 0 at both ends), arcs out from the bodies on the way, turns round the orbit as it
// goes, and never passes through the world. All of it is a few multiplications a frame.
// How long a trip takes: a short hop to the moon at the least, longer the farther it goes.
const TRAVEL_SECONDS_MIN = 2.5;
const TRAVEL_SECONDS_MAX = 4;
const TRAVEL_SECONDS_PER_UNIT = 0.075;
// How far the path arcs out mid-way, as a share of the trip's length (0 at both ends).
const TRAVEL_ARC = 0.25;
// How far the camera turns round its orbit over a whole trip.
const TRAVEL_SWING = THREE.MathUtils.degToRad(45);
// While travelling, the camera never comes closer to the world's centre than this many times its
// outer radius (`scene.userData.worldRadius`, published by play mode; the default world's until then).
const WORLD_CLEARANCE_RADII = 1.6;

// ---------- Star focus ----------
// Focusing the Star moves the orbit's centre to the star system's barycenter, so a binary or trinary
// is circled whole. The distance is the one that frames the whole system (the star publishes it,
// see `resolveStarFocus`), scaled by the z macro between these two factors.
const STAR_FRAMING_FAR  = 1.35;  // z at min (widest)
const STAR_FRAMING_NEAR = 0.75;  // z at max (closest)

const worldRotationSpeed = THREE.MathUtils.degToRad(0.72);   // radians per second
const moonOrbitSpeed     = THREE.MathUtils.degToRad(.0266);  // radians per second

const clampDeltaSeconds = (deltaSeconds: number) => {
  if (!Number.isFinite(deltaSeconds)) return 0;
  if (deltaSeconds <= 0) return 0;
  return Math.min(deltaSeconds, 0.5); // cap to avoid large jumps after tab inactivity
};

const ensureMoonGroup = (scene: THREE.Scene | null): THREE.Object3D | null => {
  if (!scene || !scene.isScene) return null;
  // The cache must be re-validated, not just type-checked: the moon field is
  // REBUILT (old group disposed and detached, a new one added) whenever the moon
  // count or texture changes, so a cached group that has left the scene is a dead
  // object — still an Object3D, but drawn by nobody. Anything reading it (the
  // orbit animation, the camera's focus centre) would be following a ghost.
  const cached = (scene.userData as WorldSceneData | undefined)?.moonGroup;
  if (cached?.isObject3D && cached.parent === scene) {
    return cached;
  }
  const found = typeof scene.getObjectByName === 'function'
    ? scene.getObjectByName('moonsGroup')
    : null;
  if (found?.isObject3D) {
    scene.userData = scene.userData || {};
    scene.userData.moonGroup = found;
    return found;
  }
  return null;
};

// Scratch for reading the focused moon — module-level and reused, so following a
// moon every frame allocates nothing.
const moonMatrix = new THREE.Matrix4();
const moonLocalPosition = new THREE.Vector3();
const moonQuaternion = new THREE.Quaternion();
const moonScale = new THREE.Vector3();

/**
 * World position + radius of the moon the camera focuses (instance 0 of the
 * world's moon field — both moon builders produce one `moonsGroup` holding one
 * InstancedMesh).
 *
 * Read fresh every frame rather than snapshotted once: the moon group keeps
 * rotating, so a frozen centre would let the moon drift straight out of frame.
 *
 * @param outPosition - Receives the moon's world position.
 * @returns The moon's world radius in scene units; 0 when there is no moon.
 */
export const resolveMoonFocus = (scene: THREE.Scene | null, outPosition: THREE.Vector3): number => {
  const moonGroup = ensureMoonGroup(scene);
  // A loop, not `find`: this runs every frame (the camera's Moon focus, a Scene on the Moon).
  let mesh: THREE.InstancedMesh | null = null;
  const children = moonGroup?.children;
  for (let i = 0; children && i < children.length && !mesh; i += 1) if ((children[i] as THREE.InstancedMesh).isInstancedMesh) mesh = children[i] as THREE.InstancedMesh;
  if (!mesh || mesh.count <= MOON_FOCUS_INSTANCE) return 0;
  // Ancestors first: the moon group is re-rotated every frame, and the renderer
  // only refreshes world matrices at draw time — reading a stale one would make
  // the camera follow where the moon WAS.
  mesh.updateWorldMatrix(true, false);
  mesh.getMatrixAt(MOON_FOCUS_INSTANCE, moonMatrix);
  moonMatrix.decompose(moonLocalPosition, moonQuaternion, moonScale);
  outPosition.copy(moonLocalPosition).applyMatrix4(mesh.matrixWorld);
  if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
  const geometryRadius = mesh.geometry.boundingSphere?.radius ?? 0;
  return geometryRadius * moonScale.x;
};

/**
 * Barycenter + framing distance of the host star system, when the world shows one. The star lives
 * in play mode's `PlayModeStar`, which publishes a reader on the scene (`userData.hostStarFocus`)
 * for exactly this; read fresh every frame for the same reason as the moon — the scene turns.
 *
 * @param outPosition - Receives the barycenter's world position.
 * @returns The camera distance that frames the whole system; 0 when there is no star.
 */
const resolveStarFocus = (scene: THREE.Scene | null, outPosition: THREE.Vector3, camera: THREE.PerspectiveCamera): number => {
  const focus = (scene?.userData as WorldSceneData | undefined)?.hostStarFocus;
  if (typeof focus !== 'function') return 0;
  const distance = focus(outPosition, camera.fov, camera.aspect);
  return Number.isFinite(distance) && distance > 0 ? distance : 0;
};

const applyWorldAnimation = (scene: THREE.Scene | null, deltaSeconds: number) => {
  const delta = clampDeltaSeconds(deltaSeconds);
  if (!scene?.isScene || delta === 0) {
    return;
  }

  const target = (scene.userData as WorldSceneData | undefined)?.worldRoot?.isObject3D
    ? (scene.userData as WorldSceneData).worldRoot!
    : scene;

  if (worldRotationSpeed !== 0 && target?.isObject3D) {
    target.rotation.y += worldRotationSpeed * delta;
  }

  const moonGroup = ensureMoonGroup(scene);
  if (moonGroup) {
    const relativeSpeed = moonOrbitSpeed - worldRotationSpeed;
    if (relativeSpeed !== 0) {
      moonGroup.rotation.y += relativeSpeed * delta;
    }
  }
};

// The oscilloscope is owned per-voice (one `RingOscilloscope` per orbiter voice,
// stored on its VoiceContext as `voice.oscilloscope`). These overlay/draw helpers operate on the
// PASSED instance — the boot path and render loop hand in the voice's own oscilloscope, the
// active-voice consumers resolve `voiceRegistry.getActive()?.oscilloscope`. Optional chaining keeps a
// missing instance inert (no crash) rather than reaching for a module singleton.
export const updateOrbitColor = (oscilloscope: Oscilloscope) => oscilloscope?.updateOrbitColor();
export const ensureOscilloscopeOverlay = (oscilloscope: Oscilloscope, targetScene: THREE.Object3D | null = null) =>
  oscilloscope?.ensureOverlay(targetScene);
export const updateOscilloscopePerformanceProfile = (oscilloscope: Oscilloscope, profile: Partial<GraphicsPreset> | null) =>
  oscilloscope?.setPerformanceProfile(profile);
export const drawRing = (oscilloscope: Oscilloscope, amplitude: number) => oscilloscope?.draw(amplitude);
export const isRingEnabled = (oscilloscope: Oscilloscope) => oscilloscope?.enabled;
export const destroyOscilloscopeOverlay = (oscilloscope: Oscilloscope) => oscilloscope?.destroy();

export function configureCameraAutomation(
  controller: CameraAutomationHost,
  parameterManager: CameraParameters,
  resolvePlaybackState: () => string = getPlaybackState,
  resolveCameraFocus: () => CameraFocus = () => 'world',
  // Called when the chosen body is not there (no moon, no star) with the body to go back to (the one
  // the camera was on), so the body switcher never shows a body the camera is not on.
  resetCameraFocus: (body: CameraFocus) => void = () => {},
  // The Moon or Star dimension whose X, Y and Z turn the camera while it is on that body, or null for
  // the World's active dimension (`resolveCameraAxes`, the screen gesture's too).
  resolveCameraAxes: () => string | null | undefined = () => null,
): () => void {
  if (!controller?.camera) {
    throw new Error('[Scene] configureCameraAutomation requires a controller with a camera');
  }
  if (!parameterManager) {
    throw new Error('[Scene] configureCameraAutomation requires a ParameterManager');
  }

  const camera = controller.camera;
  const paramManager = parameterManager;

  const baseForward = new THREE.Vector3(0, 0, 1);
  const baseUp = new THREE.Vector3(0, 1, 0);
  const baseRight = new THREE.Vector3(1, 0, 0);
  const worldUp = new THREE.Vector3(0, 1, 0);
  const orbitQuat = new THREE.Quaternion();
  const tempQuat = new THREE.Quaternion();
  const currentForward = new THREE.Vector3();
  const currentUp = new THREE.Vector3();
  const currentRight = new THREE.Vector3();
  const initialDirection = camera.position.clone().normalize();
  orbitQuat.setFromUnitVectors(baseForward, initialDirection);

  let azimuthSpeed = 0;
  let polarSpeed = 0;
  let currentRadius = camera.position.length();
  let targetRadius = currentRadius;
  let isAnimating = false;
  let frameCounter = 0;

  // The centre of the orbit. The world's origin until a moon is focused — which
  // is why the camera behaves exactly as it always has when nothing is focused.
  const orbitCentre = new THREE.Vector3();
  const moonCentre = new THREE.Vector3();
  const starCentre = new THREE.Vector3();
  // How much of the orbit belongs to the moon and to the star (the world has the rest). A pick starts
  // ONE trip from where the blends are now to the picked body's (1 for it, 0 for the other), eased
  // over its own time (its length sets it); a pick mid-way starts a new trip from there, so it never swings
  // back towards a body it is leaving. Every point of a trip lies between two states whose blends sum
  // to at most 1, so they never sum past it, and the camera visibly TRAVELS from one body to another
  // while it keeps orbiting.
  let moonBlend = 0;
  let starBlend = 0;
  // `arc` is this trip's own arc height; `lift` is the arc the camera was on when it was picked (a
  // pick mid-way), which fades out over the new trip instead of dropping at once.
  const trip = { fromMoon: 0, fromStar: 0, toMoon: 0, toStar: 0, progress: 1, eased: 1, seconds: TRAVEL_SECONDS_MIN, arc: 0, lift: 0 };
  const tripTarget = new THREE.Vector3();
  let arcLift = 0;
  // How close a travelling camera may come to the world's centre (0 = no limit: at rest the camera is
  // where its body's orbit and the z axis put it).
  let worldClearance = 0;
  // The last body the camera could go to, where a pick of a missing one leaves it.
  let reachedFocus: CameraFocus = 'world';
  // The star's last framing distance, held while the camera eases back from a star that is gone (a
  // card swap to a starless world, the star disposed): falling back to the world's radius at once
  // would snap the camera in from the system's range while its centre is still travelling home.
  let lastStarOrbitRadius = 0;
  // The same for the moon: a moon gone mid-trip (or under the camera) keeps its distance while the
  // camera travels home.
  let lastMoonOrbitRadius = 0;
  let orbitRadius = currentRadius;
  // The z macro as 0..1, DERIVED from the radius it already sets rather than
  // stored beside it — one knob, one source of truth. The moon's own (much
  // smaller) distance range is driven by the same value.
  const zoomNorm = () => THREE.MathUtils.clamp(
    (CAMERA_RADIUS_MAX - targetRadius) / (CAMERA_RADIUS_MAX - CAMERA_RADIUS_MIN),
    0,
    1,
  );

  // X turns the orbit round, Y over, Z dollies: the World's active dimension's axes, or the picked
  // Moon or Star dimension's while the camera is on that body — the same three moves on every body.
  // A dimension without the axis yet keeps the move it had.
  const readAxis: Record<string, (dimensionId: string | null) => void> = {
    x: (dimensionId) => {
      const normalizedX = paramManager.getNormalizedValue('x', dimensionId);
      if (normalizedX == null) return;
      azimuthSpeed = (normalizedX - 0.5) * 0.01;
      cameraDebugLog('Param x changed', { normalizedX, azimuthSpeed });
    },
    y: (dimensionId) => {
      const normalizedY = paramManager.getNormalizedValue('y', dimensionId);
      if (normalizedY == null) return;
      polarSpeed = -(normalizedY - 0.5) * 0.003;
      cameraDebugLog('Param y changed', { normalizedY, polarSpeed });
    },
    z: (dimensionId) => {
      const normZ = paramManager.getNormalizedValue('z', dimensionId);
      if (normZ == null) return;
      targetRadius = THREE.MathUtils.lerp(CAMERA_RADIUS_MAX, CAMERA_RADIUS_MIN, normZ);
      cameraDebugLog('Param z changed', { normalizedZ: normZ, targetRadius });
    },
  };
  // The body dimension the axes are read from: null = the World's active one. Each source has its own
  // subscriptions, so a value reaches the camera only when it changes, on any body.
  const AXES = ['x', 'y', 'z'];
  let axesSource: string | null = null;
  for (const axis of AXES) {
    paramManager.subscribe({ onParameterChanged: () => { if (axesSource === null) readAxis[axis](null); } }, axis);
  }
  let bodyAxes: [{ onParameterChanged: () => void }, string][] = [];
  const followAxes = (source: string | null) => {
    for (const [controller, axis] of bodyAxes) paramManager.unsubscribe?.(controller, axis);
    bodyAxes = [];
    axesSource = source;
    if (source !== null) {
      for (const axis of AXES) {
        const controller = { onParameterChanged: () => { if (axesSource === source) readAxis[axis](source); } };
        paramManager.subscribe(controller, axis, Infinity, source);
        bodyAxes.push([controller, axis]);
      }
    }
    for (const axis of AXES) readAxis[axis](source);
  };

  // The orbit is centred on `orbitCentre`, not on the origin — that one vector is
  // the whole of moon focus. With it at (0,0,0) this is the placement the scene
  // has always done.
  const updateCameraPlacement = () => {
    currentForward.copy(baseForward).applyQuaternion(orbitQuat).normalize();
    camera.position.copy(currentForward).multiplyScalar(orbitRadius).add(orbitCentre);
    // Never through the world (its centre is the origin): a trip that would cross it slides round it.
    const fromWorld = worldClearance > 0 ? camera.position.length() : Infinity;
    if (fromWorld < worldClearance) {
      if (fromWorld > 1e-6) camera.position.multiplyScalar(worldClearance / fromWorld);
      else camera.position.copy(currentForward).multiplyScalar(worldClearance);
    }
    currentUp.copy(baseUp).applyQuaternion(orbitQuat).normalize();
    camera.up.copy(currentUp);
    camera.lookAt(orbitCentre);
    // The camera-as-input-source reads its azimuth / polar / dolly from
    // `camera.position - controls.target`. Leaving the target at the origin while
    // the camera orbits a MOON would read the whole focus travel as one enormous
    // dolly-and-swing gesture and modulate whatever is mapped to it — a visual
    // choice must never change the sound. The orbit's centre IS the target.
    if (controller.controls?.target) {
      controller.controls.target.copy(orbitCentre);
    }
  };

  updateCameraPlacement();

  const onFrame = (frame?: { dtSec?: number } | null) => {
    // The scene controller's frame clock is already inactivity-clamped.
    applyWorldAnimation(controller.scene ?? null, frame?.dtSec ?? 0);

    // On the Moon or the Star, the picked dimension's axes (`resolveCameraAxes` in cameraFocus.ts).
    const source = resolveCameraAxes() ?? null;
    if (source !== axesSource) followAxes(source);

    // Gate the camera orbit on THIS voice's playback, not the realm-global state. In the multi-stage
    // collection view every voice shares one realm, so a global getPlaybackState() made all cameras
    // animate the moment any voice played; the caller injects a per-voice resolver so only the voice
    // that is actually playing animates. Single-orbiter passes no resolver and reads the global as before.
    const playbackState = resolvePlaybackState();

    if (playbackState === 'playing') {
      if (!isAnimating) {
        isAnimating = true;
      }

      if (azimuthSpeed !== 0) {
        tempQuat.setFromAxisAngle(worldUp, azimuthSpeed);
        orbitQuat.premultiply(tempQuat);
      }

      if (polarSpeed !== 0) {
        currentRight.copy(baseRight).applyQuaternion(orbitQuat).normalize();
        if (currentRight.lengthSq() > 1e-10) {
          tempQuat.setFromAxisAngle(currentRight, polarSpeed);
          orbitQuat.premultiply(tempQuat);
        }
      }

      currentRadius += (targetRadius - currentRadius) * 0.1;

      frameCounter += 1;
      if (frameCounter % 120 === 0) {
        const euler = new THREE.Euler().setFromQuaternion(orbitQuat, 'YXZ');
        cameraDebugLog('Frame state', {
          yawDeg: THREE.MathUtils.radToDeg(euler.y),
          pitchDeg: THREE.MathUtils.radToDeg(euler.x),
          radius: currentRadius,
        });
      }
    } else if (isAnimating) {
      isAnimating = false;
    }

    // Focus travel runs whether or not the transport is playing: the camera must
    // be able to move to the moon on a stopped orbiter, and while it is out there
    // the moon keeps orbiting, so the centre has to be re-read every frame.
    const focus = resolveCameraFocus();
    const scene = controller.scene ?? null;
    const moonRadius = focus === 'moon' || moonBlend > 0 ? resolveMoonFocus(scene, moonCentre) : 0;
    const starDistance = focus === 'star' || starBlend > 0 ? resolveStarFocus(scene, starCentre, camera) : 0;
    // A body that is not there (no moon, no star) is not a place to go: the camera stays on the body
    // it was on (the world, or a moon a pick of a missing star must not take it away from).
    const moonTarget = focus === 'moon' && moonRadius > 0 ? 1 : 0;
    const starTarget = focus === 'star' && starDistance > 0 ? 1 : 0;
    if ((focus === 'moon' && !moonTarget) || (focus === 'star' && !starTarget)) {
      resetCameraFocus(reachedFocus !== focus ? reachedFocus : 'world');
    } else {
      reachedFocus = focus;
    }
    if (moonTarget !== trip.toMoon || starTarget !== trip.toStar) {
      // From where the orbit's centre is now to the picked body's: the trip's length sets its time
      // and how far it arcs out.
      tripTarget.set(0, 0, 0);
      if (moonTarget) tripTarget.copy(moonCentre);
      if (starTarget) tripTarget.copy(starCentre);
      const length = orbitCentre.distanceTo(tripTarget);
      Object.assign(trip, {
        fromMoon: moonBlend, fromStar: starBlend, toMoon: moonTarget, toStar: starTarget, progress: 0, eased: 0,
        seconds: THREE.MathUtils.clamp(TRAVEL_SECONDS_MIN + length * TRAVEL_SECONDS_PER_UNIT, TRAVEL_SECONDS_MIN, TRAVEL_SECONDS_MAX),
        arc: length * TRAVEL_ARC,
        lift: arcLift,
      });
    }
    // Arrived: nothing to ease until the next pick.
    const travelling = trip.progress < 1;
    // The camera input source reads the camera's motion; a trip is the view moving, not a gesture,
    // so it reads nothing while one runs (a visual choice must never change the sound).
    controller.cameraTravelling = travelling;
    if (travelling) {
      const worldRadius = Number((scene?.userData as WorldSceneData | undefined)?.worldRadius);
      worldClearance = (worldRadius > 0 ? worldRadius : EARTH_RADIUS_UNITS) * WORLD_CLEARANCE_RADII;
      trip.progress = Math.min(1, trip.progress + clampDeltaSeconds(frame?.dtSec ?? 0) / trip.seconds);
      const eased = THREE.MathUtils.smootherstep(trip.progress, 0, 1);
      // Turning round the orbit as it goes: the swing follows the same curve, so it too starts and
      // ends at rest.
      tempQuat.setFromAxisAngle(worldUp, TRAVEL_SWING * (eased - trip.eased));
      orbitQuat.premultiply(tempQuat);
      trip.eased = eased;
      arcLift = trip.lift * (1 - eased) + trip.arc * Math.sin(Math.PI * eased);
      moonBlend = THREE.MathUtils.lerp(trip.fromMoon, trip.toMoon, eased);
      starBlend = THREE.MathUtils.lerp(trip.fromStar, trip.toStar, eased);
    } else {
      arcLift = 0;
      worldClearance = 0;
    }

    // Centre and distance travel together: as the orbit's centre slides out to the
    // moon, the camera closes in from the world's range to the moon's much smaller
    // one — so it arrives genuinely NEAR the moon, with the planet looming behind.
    // The star is the same move the other way: out to the barycenter, far enough back to hold it all.
    orbitCentre.set(0, 0, 0).addScaledVector(moonCentre, moonBlend).addScaledVector(starCentre, starBlend);
    if (moonRadius > 0) {
      lastMoonOrbitRadius = Math.max(
        camera.near + moonRadius + MOON_NEAR_CLEARANCE,
        moonRadius * THREE.MathUtils.lerp(MOON_ORBIT_RADII_FAR, MOON_ORBIT_RADII_NEAR, zoomNorm()),
      );
    } else if (moonBlend === 0) {
      lastMoonOrbitRadius = 0;
    }
    const moonOrbitRadius = lastMoonOrbitRadius > 0 ? lastMoonOrbitRadius : currentRadius;
    if (starDistance > 0) {
      lastStarOrbitRadius = starDistance * THREE.MathUtils.lerp(STAR_FRAMING_FAR, STAR_FRAMING_NEAR, zoomNorm());
    } else if (starBlend === 0) {
      lastStarOrbitRadius = 0;
    }
    const starOrbitRadius = lastStarOrbitRadius > 0 ? lastStarOrbitRadius : currentRadius;
    orbitRadius = currentRadius * (1 - moonBlend - starBlend)
      + moonOrbitRadius * moonBlend
      + starOrbitRadius * starBlend
      + arcLift;
    updateCameraPlacement();
  };

  // The scene controller's loop is the ONE loop and the one frame-clock
  // source — camera automation requires it (no private-RAF fallback).
  controller.addRenderCallback(onFrame);
  return () => controller.removeRenderCallback?.(onFrame);
}
