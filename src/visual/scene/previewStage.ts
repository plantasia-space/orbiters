// The Scene previews in the Studio's device cards: one shared mini renderer (the old fx harness stage:
// planet, moons, ring, cloud shell, glow) that renders a scene module exactly as the world does, through
// the same SceneCanvas. A preview is a still, never an animation: one frame, at one fixed moment, drawn
// when the card shows or its values change, so a knob changes only what it changes (Reach the disk's
// reach, never where its grains have travelled to). Redraws asked within one frame are drawn once, in
// one pass, and each frame is copied into its card's own 2D canvas. One WebGL context for all previews,
// never one per card.

import * as THREE from 'three';
import { PERF_BUILD, perfSample } from '../../perf/perf';
import type { ParamValues } from '../../rack/types';
import { resolveSceneCost, type SceneCost } from './cost';
import type { Object3DLike, SceneAudio, SceneCanvas, SceneEffect, SceneElement, SceneFrame, SceneModuleDefinition } from './types';
import { createFramePass, type VoiceFramePass } from './framePass';
import { createLensHandle, lensSwing } from './lensHandle';

export const PREVIEW_WIDTH = 170;
export const PREVIEW_HEIGHT = 110;
const MAX_PIXEL_RATIO = 2;
const NO_GRAINS: SceneFrame['grains'] = Object.freeze([]);

/** What a card hands the stage: where to draw, which module, and its values as they run. */
export interface PreviewTarget {
  canvas: HTMLCanvasElement;
  definition: SceneModuleDefinition;
  /** Read each frame: the module's knobs and, linked, its instrument's params (empty otherwise). */
  scene(): Readonly<ParamValues>;
  device(): Readonly<ParamValues>;
  /** The card's voice: the cost its scene runs at (the quality a still is drawn at). */
  voice(): PreviewVoice | null;
}

export interface Stage {
  renderer: { domElement: HTMLCanvasElement; render(scene: unknown, camera: unknown): void; setSize(w: number, h: number, style?: boolean): void; setPixelRatio(r: number): void; dispose(): void };
  scene: Object3DLike;
  camera: unknown;
  /** Its `framePass()`, when it lends one, is what a still is drawn through, as the world's frame is. */
  canvas: SceneCanvas;
  /** Puts the planet and the moons at the preview's one moment. */
  pose(): void;
  dispose(): void;
}

/**
 * The harness stage, as it was: a lo-fi stand-in for a world, small enough to draw beside the scene.
 * `size`: the module weights are measured on the same stand-in at a screen's size (`dev/visual-weights`).
 */
export function createStage(size: { width: number; height: number; pixelRatio: number } | null = null): Stage {
  const width = size?.width ?? PREVIEW_WIDTH;
  const height = size?.height ?? PREVIEW_HEIGHT;
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: false, powerPreference: size ? 'high-performance' : 'low-power' });
  renderer.setPixelRatio(size?.pixelRatio ?? Math.min(globalThis.devicePixelRatio || 1, MAX_PIXEL_RATIO));
  renderer.setSize(width, height, false);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 50);
  camera.position.set(0, 1.4, 4.2);
  camera.lookAt(0, 0, 0);
  scene.add(new THREE.AmbientLight(0x8899bb, 0.5));
  const sun = new THREE.DirectionalLight(0xffeedd, 1.4);
  sun.position.set(3, 2, 2);
  scene.add(sun);

  const disposables: { dispose(): void }[] = [];
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    disposables.push(geometry, material);
    return new THREE.Mesh(geometry, material);
  };

  const planet = mesh(new THREE.SphereGeometry(1, 32, 24), new THREE.MeshStandardMaterial({ color: 0x1c2733, roughness: 0.85, metalness: 0.1 }));
  scene.add(planet);

  // Moons: two per stereo side, on tilted orbits.
  const moonsGroup = new THREE.Group();
  const moons = [
    { side: -1, phase: 0.15, tilt: 0.18, speed: 0.22 },
    { side: 1, phase: 0.65, tilt: -0.12, speed: 0.17 },
    { side: -1, phase: 0.45, tilt: -0.22, speed: 0.13 },
    { side: 1, phase: 0.9, tilt: 0.25, speed: 0.27 },
  ].map((spec) => {
    const moon = mesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshStandardMaterial({ color: 0x9aa4b5, roughness: 0.7, emissive: 0xbfd6ff, emissiveIntensity: 0 }));
    moonsGroup.add(moon);
    return { mesh: moon, spec, radius: 1.9 };
  });
  scene.add(moonsGroup);

  const ring = mesh(new THREE.TorusGeometry(1.45, 0.012, 8, 96), new THREE.MeshStandardMaterial({ color: 0x7f8ba1, roughness: 0.5, emissive: 0x44506a, emissiveIntensity: 0.5 }));
  ring.rotation.x = Math.PI / 2 + (15 * Math.PI) / 180;
  scene.add(ring);

  // Cloud shell and soft glow: invisible until an effect drives them.
  const shell = mesh(new THREE.SphereGeometry(1.16, 32, 24), new THREE.MeshStandardMaterial({ color: 0xaec6e8, transparent: true, opacity: 0, roughness: 1, depthWrite: false }));
  shell.visible = false;
  scene.add(shell);
  const glow = new THREE.Group();
  glow.visible = false;
  scene.add(glow);

  const overlay = new THREE.Group();
  scene.add(overlay);

  const elements: Record<SceneElement, Object3DLike> = { body: planet, moons: moonsGroup, shell, glow, ring };
  // No slot to install in: a still is always drawn through it. It keeps its texture between stills (a
  // still's effect claims and lets go each time).
  const framePass = createFramePass({ install: () => {}, retain: true });
  const lens = createLensHandle(camera, () => lensSwing('mid'));
  return {
    renderer,
    scene,
    camera,
    canvas: { overlay, element: (name) => elements[name], bodyRadius: () => 1, framePass: () => framePass, lens: () => lens },
    pose() {
      planet.rotation.y = 0;
      for (const moon of moons) {
        const angle = moon.spec.phase * Math.PI * 2;
        moon.mesh.position.set(
          Math.cos(angle) * moon.radius * moon.spec.side,
          Math.sin(angle * 0.7) * moon.spec.tilt * moon.radius,
          Math.sin(angle) * moon.radius,
        );
      }
    },
    dispose() {
      framePass.dispose();
      for (const item of disposables) item.dispose();
      renderer.dispose();
    },
  };
}

export interface PreviewStageOptions {
  /** Builds the stage on first use (tests hand a stand-in: there is no WebGL there). */
  createStage?: () => Stage;
  /** Runs the pending draws once (default: on the next animation frame). */
  schedule?: (run: () => void) => void;
}

/** The moment every still shows, in seconds of the stand-in's own clock. */
const STILL_SEC = 3;
/** The stand-in a still hears: a full Input, a little to the left. */
const STILL_AUDIO: Readonly<SceneAudio> = Object.freeze({ level: 1, left: 1, right: 0.5 });

const costOf = (target: PreviewTarget): SceneCost => target.voice()?.sceneRuntime?.cost() ?? resolveSceneCost(null, false);
const nextFrame = (run: () => void) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => run()) : setTimeout(run, 16));

export function createPreviewStage(host: PreviewStageOptions = {}) {
  let stage: Stage | null = null;
  const schedule = host.schedule ?? nextFrame;
  // The cards waiting for a still, the latest target per canvas; drawn together, once.
  const pending = new Map<HTMLCanvasElement, PreviewTarget>();
  let scheduled = false;
  let disposed = false;
  const frame: SceneFrame = { nowSec: 0, dtSec: 0, presence: 1, showing: true, audio: STILL_AUDIO, grains: [], audioNowSec: 0, scene: {}, device: {} };

  const stageOf = () => (stage ??= host.createStage ? host.createStage() : createStage());

  /** One still into `target`'s canvas: its module mounted, one frame at the still's moment, gone. */
  function draw(target: PreviewTarget) {
    const started = PERF_BUILD ? performance.now() : 0;
    const current = stageOf();
    let effect: SceneEffect;
    try {
      effect = target.definition.create(current.canvas, costOf(target).quality);
    } catch (error) {
      console.warn('[scene preview] could not mount', target.definition.manifest.id, error);
      return;
    }
    try {
      current.pose();
      frame.nowSec = STILL_SEC;
      frame.dtSec = STILL_SEC;
      frame.presence = 1;
      frame.audio = STILL_AUDIO;
      frame.grains = NO_GRAINS;
      frame.audioNowSec = STILL_SEC;
      frame.scene = target.scene();
      frame.device = target.device();
      // A linked module makes its own stand-in from its instrument's params.
      target.definition.preview?.(frame);
      effect.update(frame);
      const pass = current.canvas.framePass?.() as Partial<VoiceFramePass> | null | undefined;
      if (pass?.render) pass.render(current.renderer, current.scene, current.camera, null);
      else current.renderer.render(current.scene, current.camera);
      const context = target.canvas.getContext('2d');
      if (context) {
        const { width, height } = target.canvas;
        context.clearRect(0, 0, width, height);
        context.drawImage(current.renderer.domElement, 0, 0, width, height);
      }
    } catch (error) {
      console.warn('[scene preview] stopped', target.definition.manifest.id, error);
    } finally {
      try { effect.dispose(); } catch { /* the stage is ours */ }
      if (PERF_BUILD) perfSample('scene.preview.ms', performance.now() - started);
    }
  }

  function flush() {
    scheduled = false;
    if (disposed) return;
    const targets = [...pending.values()];
    pending.clear();
    for (const target of targets) draw(target);
  }

  return {
    /** Draw `target`'s still on the next frame (asked again before then, it is drawn once, as last asked). */
    still(target: PreviewTarget) {
      if (disposed) return;
      pending.set(target.canvas, target);
      if (scheduled) return;
      scheduled = true;
      schedule(flush);
    },
    /** A card going away: its pending still is dropped. */
    forget(canvas: HTMLCanvasElement) {
      pending.delete(canvas);
    },
    dispose() {
      disposed = true;
      pending.clear();
      stage?.dispose();
      stage = null;
    },
  };
}

export type PreviewStage = ReturnType<typeof createPreviewStage>;


/** The voice a Studio's previews follow: the cost its scene runs at. */
export interface PreviewVoice {
  sceneRuntime?: { cost(): SceneCost } | null;
}

let shared: { stage: PreviewStage; users: number } | null = null;

/**
 * The page's one preview stage, for every card that shows a Scene: built on first use, disposed when
 * the last card lets go. Each card brings its own voice (`PreviewTarget.voice`).
 */
export function acquireScenePreview(): { stage: PreviewStage; release(): void } {
  shared ??= { stage: createPreviewStage(), users: 0 };
  shared.users += 1;
  const held = shared;
  let released = false;
  return {
    stage: held.stage,
    release() {
      if (released) return;
      released = true;
      held.users -= 1;
      if (held.users > 0 || shared !== held) return;
      held.stage.dispose();
      shared = null;
    },
  };
}
