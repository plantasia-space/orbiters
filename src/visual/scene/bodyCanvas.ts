// A body of the voice's scene as a scene module's canvas: the World, the Moon or the Star, each with an
// overlay that follows the body for what a module summons, hidden while the body is not in the scene.
// The World also lends its own elements, found by the names the shared package gives them. Elements
// are only modulated here, never created or disposed: the world owns them, and a rebuild replaces them,
// so a handle that left the scene is looked up again (at most once a second while absent).

import * as THREE from 'three';
import { resolveMoonFocus } from '../../world/Scene';
import { HOST_STAR_BODY_KEY, type HostStarBody } from '../../orbiter/play/setupStar';
import type { LensHandle } from './lensHandle';
import type { RingHandle } from './ringHandle';
import type { Object3DLike, SceneCanvas, SceneElement, SceneFramePass } from './types';

/** The bodies a visual module draws on: the one its dimension belongs to. */
export type SceneBody = 'world' | 'moon' | 'star';

/** What the World's body offers for following it. */
interface BodyLike extends Object3DLike {
  geometry?: { boundingSphere: { radius: number } | null; computeBoundingSphere(): void };
  getWorldPosition(target: unknown): unknown;
  getWorldScale(target: { x: number; y: number; z: number }): unknown;
}

/** The names the shared package gives each World element; the first found wins. */
const ELEMENT_NAMES: Readonly<Record<SceneElement, readonly string[]>> = {
  body: ['worldTextureSphere', 'worldNormalSphere'],
  moons: ['moonsGroup'],
  shell: ['worldCloudShell'],
  glow: ['worldTextureGlow', 'worldNormalGlow'],
  ring: ['orbitRingGroup'],
};
const REQUERY_SEC = 1;

export interface BodySceneCanvas extends SceneCanvas {
  /** Once a frame, before the effects: re-find what left the scene, put the overlay on the body. */
  sync(nowSec: number): void;
  dispose(): void;
}

const isIn = (object: Object3DLike, root: Object3DLike) => {
  for (let node: Object3DLike | null = object; node; node = node.parent) if (node === root) return true;
  return false;
};

export function createBodySceneCanvas({ body, scene, attach, detach, framePass = null, ring = null, lens = null }: {
  body: SceneBody;
  scene: THREE.Scene;
  attach(group: THREE.Group): void;
  detach(group: THREE.Group): void;
  /** The voice's frame pass: the same one for every body (the frame is the voice's). */
  framePass?: SceneFramePass | null;
  /** The voice's Ring: the World's canvas lends it to the Ring module. */
  ring?: RingHandle | null;
  /** The voice's camera lens: the same one for every body (the camera is the voice's). */
  lens?: LensHandle | null;
}): BodySceneCanvas {
  const overlay = new THREE.Group();
  overlay.name = `sceneEffects.${body}`;
  overlay.visible = false;
  attach(overlay);
  const found = new Map<SceneElement, Object3DLike | null>();
  const askedAt = new Map<SceneElement, number>();
  let now = 0;
  let radius = 0;
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();

  // The World's elements; the Moon and the Star lend none (a module summons what it needs there).
  const element = (name: SceneElement): Object3DLike | null => {
    if (body !== 'world') return null;
    const held = found.get(name);
    if (held && isIn(held, scene)) return held;
    if (now - (askedAt.get(name) ?? -Infinity) < REQUERY_SEC) return null;
    askedAt.set(name, now);
    let next: Object3DLike | null = null;
    for (const id of ELEMENT_NAMES[name]) if ((next = scene.getObjectByName(id) ?? null)) break;
    found.set(name, next);
    return next;
  };

  /** Where the body is now (into `position`) and its radius; 0 when it is not in the scene. */
  const locate = (): number => {
    if (body === 'moon') return resolveMoonFocus(scene, position) as number;
    if (body === 'star') {
      const reader = scene.userData?.[HOST_STAR_BODY_KEY] as HostStarBody | undefined;
      return typeof reader === 'function' ? reader(position) : 0;
    }
    const planet = element('body') as BodyLike | null;
    if (!planet) return 0;
    planet.getWorldPosition(position);
    planet.getWorldScale(scale);
    const geometry = planet.geometry;
    if (geometry && !geometry.boundingSphere) geometry.computeBoundingSphere();
    return (geometry?.boundingSphere?.radius ?? 1) * Math.max(scale.x, scale.y, scale.z);
  };

  return {
    overlay,
    element,
    bodyRadius: () => radius || 1,
    framePass: () => framePass,
    ring: () => (body === 'world' ? ring : null),
    lens: () => lens,
    sync(nowSec) {
      now = nowSec;
      radius = locate();
      overlay.visible = radius > 0;
      // The body's place is the scene's world space, and the scene turns: into the overlay's parent's.
      if (radius > 0) {
        overlay.position.copy(position);
        overlay.parent?.worldToLocal(overlay.position);
      }
    },
    dispose() {
      detach(overlay);
      found.clear();
    },
  };
}
