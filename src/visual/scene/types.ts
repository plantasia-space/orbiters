// What a visual module is in code, and what it draws on (visual_design_standard.md, "Visual modules",
// "Runtime rules"). The world's scene and the preview stage both hand a module the same canvas, so the
// preview and the production layer render the same module.

import type { ParamValues } from '../../rack/types';
import type { SceneModuleManifest } from '../modules/schema';
import type { SceneQuality } from './cost';
import type { LensHandle } from './lensHandle';
import type { RingHandle } from './ringHandle';

/**
 * The world elements a scene module may modulate (tier 0), each one the voice's own. Absent from a
 * world → null, and the module summons a stand-in in `overlay` instead.
 */
export type SceneElement = 'body' | 'moons' | 'shell' | 'glow' | 'ring';

/** The slice of a three.js `Object3D` the runtime and the canvases touch. */
export interface Object3DLike {
  name: string;
  visible: boolean;
  parent: Object3DLike | null;
  add(child: unknown): unknown;
  remove(child: unknown): unknown;
}

/** What a scene module draws on: the world's elements and a mount point for what it summons. */
export interface SceneCanvas {
  /** Its stand-ins go here; it removes and disposes them itself. */
  readonly overlay: Object3DLike;
  /** The element as the world has it now, or null. Re-asked each frame: a world rebuild replaces them. */
  element(name: SceneElement): Object3DLike | null;
  /** The body's radius in scene units, for sizing stand-ins around it. */
  bodyRadius(): number;
  /**
   * The voice's frame pass, for an effect that changes how the whole frame is drawn (the grit group):
   * one per voice, the same from every body. Absent when the host draws without one.
   */
  framePass?(): SceneFramePass | null;
  /** The voice's one Ring, for the Ring module: the World's canvas lends it. Absent elsewhere. */
  ring?(): RingHandle | null;
  /** The voice's one camera lens, for the Lens module: the same from every body. Absent when the host lends none. */
  lens?(): LensHandle | null;
}

/** How dirty the frame is drawn, by kind, as one effect asks (each 0 … 1; 0 everywhere = untouched). */
export interface FrameGrit {
  crush: number;
  clip: number;
  fold: number;
  /** Block size (px) and colour steps per channel while crushed. */
  pixelSize: number;
  levels: number;
  /** Toward grey, 0 … 1. */
  mono: number;
  /** The room blur one effect asks around its body; absent, none. */
  room?: FrameRoom | null;
}

/**
 * The room a body sits in, let go: the sky around the body smears outward and the stars pull into
 * streaks, while the body itself stays sharp. The effect keeps the object and changes it in place: the
 * pass reads where the body is when it draws.
 */
export interface FrameRoom {
  /** How far the room is let go, 0 … 1 (0 = untouched). */
  depth: number;
  /** The body's centre in the scene's world space, and its radius: sharp inside it. */
  at: { x: number; y: number; z: number };
  radius: number;
  /** Blur samples per pixel in the smeared ring. */
  taps: number;
  /** How far past the body's edge the smear takes to reach full depth, in frame heights. */
  falloff: number;
}

/** One effect's hold on the frame pass: what it asks, until it lets go. */
export interface FramePassChannel {
  set(grit: Readonly<FrameGrit>): void;
  release(): void;
}

/** The voice's one frame pass: its effects compose in it, the strongest of each kind. */
export interface SceneFramePass {
  claim(): FramePassChannel;
}

/** One grain its instrument was born with, as the engine reports it (times on the audio clock). */
export interface SceneGrain {
  /** When it starts sounding, on the audio clock (seconds; may be a little ahead of now). */
  time: number;
  /** Where in the track it reads, 0…1. */
  positionNorm: number;
  durationSec: number;
  /** −1 (left) … 1 (right). */
  pan: number;
  /** Playback rate: 0.5 an octave down, 2 an octave up. */
  pitch: number;
  reversed: boolean;
}

/** A grain tap's reading: the grains born since the last read, and the audio clock now. */
export interface SceneGrains {
  nowSec: number;
  grains: readonly SceneGrain[];
}

/** What a visual module hears of its Input, each 0 … 1, eased: the level, and each stereo side. */
export interface SceneAudio {
  level: number;
  left: number;
  right: number;
}

/**
 * One frame for a mounted effect. The object is reused every frame: read it, never keep it.
 * `presence` (0…1) is everything that shows but the module's own Amount:
 * `(1 − react + react × level) × gate`, the gate being the transport, eased (1 while the slot shows
 * stopped). What shows is its Amount times this. At rest (presence or Amount 0) the effect shows nothing.
 */
export interface SceneFrame {
  nowSec: number;
  dtSec: number;
  presence: number;
  /** Its dimension is the one on show (a World's Ring draws only then). */
  showing: boolean;
  /** Its Input's reading (the World's group, the Moon's or the Star). Zeros with no Input. Reused: never keep it. */
  audio: Readonly<SceneAudio>;
  /**
   * A linked module only (one that draws its instrument's events): the grains its instrument was born
   * with since the last frame, else empty. `audioNowSec` is the audio clock at the read, so a grain's
   * `time` lands on `nowSec + (time − audioNowSec)`.
   */
  grains: readonly SceneGrain[];
  audioNowSec: number;
  /** The module's own knobs as they run: Amount and its look knobs (defaults filled in). */
  scene: Readonly<ParamValues>;
  /** A linked module only: its instrument's merged params, as they run. Empty otherwise. */
  device: Readonly<ParamValues>;
}

/** A mounted scene effect. `update` runs on the scene's one clock; nothing allocates per frame. */
export interface SceneEffect {
  update(frame: SceneFrame): void;
  /** Full teardown: geometry, materials, stand-ins, and anything it changed on the world put back. */
  dispose(): void;
}

/** A scene module: its manifest, and how it mounts on a canvas at a quality the cost resolver chose. */
export interface SceneModuleDefinition {
  manifest: SceneModuleManifest;
  create(canvas: SceneCanvas, quality: SceneQuality): SceneEffect;
  /**
   * The Studio preview has no sound: before each preview frame a linked module fills the frame's
   * signal (its grains) with a stand-in made from its instrument's params, so the card shows what the
   * knobs do. A module whose look needs no signal leaves it out.
   */
  preview?(frame: SceneFrame): void;
}
