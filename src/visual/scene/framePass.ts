// The voice's frame pass: one owner for every effect that changes how the picture is DRAWN rather than
// what is in it (Lo-fi's dirt, the Blur's room). A voice has one post-pass slot, so the effects that
// want it compose here as channels of one shader and one draw: each mounted effect claims a channel and
// the pass draws the strongest of each kind. Several in one voice (a Lo-fi on the World, a Blur on the
// Moon) make one picture instead of fighting over the slot.
//
// The frame is always drawn straight to the screen first, exactly as without the pass. While a channel
// is dirty, the pixels just drawn (the voice's cell) are copied into a texture and drawn back over
// themselves through the shader: what the effect reads is what the eye saw, every material's colour and
// the antialiasing included. At rest that copy and that draw do not happen. The slot is held only while
// a channel is claimed, and the texture exists only while one is dirty.

import * as THREE from 'three';
import type { FrameGrit, FramePassChannel, FrameRoom, SceneFramePass } from './types';

/** Colour steps a clean picture keeps: high enough to be invisible. */
export const CLEAN_LEVELS = 32;
export const CLEAN_GRIT: Readonly<FrameGrit> = Object.freeze({ crush: 0, clip: 0, fold: 0, pixelSize: 1, levels: CLEAN_LEVELS, mono: 0 });
/** A room shallower than this moves no pixel (the shader's own floor): it is not drawn. */
const ROOM_FLOOR = 0.0025;
/** The Bayer cell, px. */
const DITHER_SCALE = 2;

// The blur's sample count is bounded by a constant: GLSL ES 1.0 cannot loop to a uniform.
const MAX_TAPS = 16;

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Bayer 4x4 by recursion, not a lookup table: a dynamically indexed array is what GLSL ES 1.0 cannot
// be trusted with across phone drivers. No precision line: three injects the device's.
const FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform vec2 uResolution;
  uniform float uCrush;
  uniform float uClip;
  uniform float uFold;
  uniform float uPixelSize;
  uniform float uLevels;
  uniform float uDitherScale;
  uniform float uMono;
  uniform float uRoom;      // 0..1: how far the room is let go
  uniform vec2 uCenter;     // the body's centre, in UV
  uniform float uInner;     // the body's own edge, in frame heights: sharp inside this
  uniform float uFalloff;   // how far past the edge the smear reaches full depth
  uniform float uTaps;      // active blur samples (<= MAX_TAPS)
  uniform float uAspect;    // cell aspect, so the smear is round on any cell
  varying vec2 vUv;

  // Crush: snapped to its block's centre, so a block takes one colour (the picture loses resolution
  // as the sound loses sample rate). A one-pixel block reads the texel it would have read anyway.
  vec4 crushedSample(vec2 uv) {
    float block = max(uPixelSize, 1.0);
    vec2 px = floor(uv * uResolution / block) * block + block * 0.5;
    return texture2D(tDiffuse, px / uResolution);
  }

  float bayer2(vec2 a) {
    a = floor(a);
    return fract(a.x / 2.0 + a.y * a.y * 0.75);
  }
  float bayer4(vec2 a) {
    return bayer2(0.5 * a) * 0.25 + bayer2(a);
  }

  void main() {
    // The body stays sharp. The smear only begins past the body's own edge and deepens outward from
    // there: the room is blurred, not the world. uInner is its projected radius, so this holds at any zoom.
    vec2 toCenter = vUv - uCenter;
    toCenter.x *= uAspect;
    float radius = length(toCenter);
    toCenter.x /= max(uAspect, 0.0001);
    float reach = uRoom * 0.2 * smoothstep(uInner, uInner + uFalloff, radius);

    // The frame as drawn on screen: the clip, the fold and the colour steps work on what the eye saw.
    vec4 texel;
    if (reach < 0.0005) {
      // Inside the body, and everywhere while no room is let go: one read, no taps. The samples are
      // only ever spent on the ring of sky around the body.
      texel = crushedSample(vUv);
    } else {
      vec4 sum = vec4(0.0);
      float weight = 0.0;
      for (int i = 0; i < ${MAX_TAPS}; i++) {
        float fi = float(i);
        if (fi >= uTaps) break;
        float t = fi / max(uTaps - 1.0, 1.0);   // 0 = this pixel, 1 = fully pulled in
        float w = 1.0 - t * 0.75;               // later taps count for less: a tail, not an edge
        sum += crushedSample(vUv - toCenter * reach * t) * w;
        weight += w;
      }
      texel = sum / max(weight, 0.0001);
    }
    vec3 colour = texel.rgb;
    float luma;

    // Clip: driven hot until the highlights flatten against the rail; colour gets louder with the
    // drive, as a distorted sound gains harmonics. Nothing is quantised.
    if (uClip > 0.0) {
      vec3 hot = colour * (1.0 + uClip * 3.0);
      vec3 clipped = hot / (1.0 + hot * uClip);
      clipped = min(clipped * (1.0 + uClip * 0.6), vec3(1.0));
      luma = dot(clipped, vec3(0.2126, 0.7152, 0.0722));
      clipped = mix(vec3(luma), clipped, 1.0 + uClip * 0.8);
      colour = mix(colour, clamp(clipped, 0.0, 1.0), uClip);
    }

    // Fold: past the top the ramp turns back down instead of pinning, so bright surfaces solarise into
    // bands. Black stays black: a fold of the empty sky is a fold of nothing.
    if (uFold > 0.0) {
      vec3 driven = colour * (1.0 + uFold * 2.2);
      vec3 folded = 1.0 - abs(1.0 - fract(driven * 0.5) * 2.0);
      colour = mix(colour, folded, uFold);
    }

    luma = dot(colour, vec3(0.2126, 0.7152, 0.0722));
    colour = mix(colour, vec3(luma), uMono);

    // Crush: few colour steps, the ordered dither riding the quantisation so the steps break into a
    // pattern instead of banding.
    // It comes in with the crush, so a hint of it is a hint of dither, never the whole pattern at once.
    if (uCrush > 0.0) {
      float threshold = bayer4(gl_FragCoord.xy / max(uDitherScale, 1.0)) - 0.5;
      float levels = max(floor(uLevels), 2.0) - 1.0;
      vec3 stepped = clamp(floor(colour * levels + threshold + 0.5) / levels, 0.0, 1.0);
      colour = mix(colour, stepped, clamp(uCrush * 4.0, 0.0, 1.0));
    }

    // Alpha rides along: a voice's cell can be transparent where nothing is drawn (the embed). The copy
    // is premultiplied, so no colour may exceed its alpha (a bright halo on a transparent edge).
    gl_FragColor = vec4(min(colour, vec3(texel.a)), texel.a);
  }
`;

interface Rect { x: number; y: number; width: number; height: number }
/** Left open: the preview stage and the tests hand the pass partial stand-in renderers. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Renderer = any;

/** The camera, as the room blur places its body on the screen. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Camera = any;

export interface VoiceFramePass extends SceneFramePass {
  /**
   * Draws the voice's frame, then (while dirty) the pass over it, inside the viewport the caller set:
   * its cell in a shared realm (`rect`, which the viewport already holds), else the whole canvas.
   */
  render(renderer: Renderer, scene: unknown, camera: Camera, rect: Rect | null): void;
  /** Some channel is dirty now (tests, the perf probe). */
  dirty(): boolean;
  dispose(): void;
}

/**
 * @param host.install Puts the pass in the voice's post-pass slot (null takes it out): called on the
 *        first claim and after the last release.
 * @param host.retain Keeps its texture past the last release, until `dispose` (the preview stage, whose
 *        effect claims and lets go for every still).
 */
export function createFramePass(host: { install(pass: VoiceFramePass | null): void; retain?: boolean }): VoiceFramePass {
  const channels = new Set<FrameGrit>();
  const now: FrameGrit = { ...CLEAN_GRIT };
  /** The rooms asked, as a plain list for the draw: each effect changes its own in place. */
  let rooms: FrameRoom[] = [];
  let gpu: ReturnType<typeof createGpu> | null = null;
  let disposed = false;

  const combine = () => {
    Object.assign(now, CLEAN_GRIT);
    rooms = [];
    for (const grit of channels) {
      if (grit.room) rooms.push(grit.room);
      now.crush = Math.max(now.crush, grit.crush);
      now.clip = Math.max(now.clip, grit.clip);
      now.fold = Math.max(now.fold, grit.fold);
      now.pixelSize = Math.max(now.pixelSize, grit.pixelSize);
      now.levels = Math.min(now.levels, grit.levels);
      now.mono = Math.max(now.mono, grit.mono);
    }
  };
  /** The deepest room that shows now, or null: read at each draw, with nothing allocated. */
  const deepest = () => {
    let room: FrameRoom | null = null;
    for (let i = 0; i < rooms.length; i += 1) if (rooms[i].depth > (room ? room.depth : ROOM_FLOOR)) room = rooms[i];
    return room;
  };
  const dirty = () => now.crush > 0 || now.clip > 0 || now.fold > 0 || now.mono > 0 || deepest() !== null;

  const pass: VoiceFramePass = {
    claim(): FramePassChannel {
      const own: FrameGrit = { ...CLEAN_GRIT };
      channels.add(own);
      if (channels.size === 1 && !disposed) host.install(pass);
      let released = false;
      return {
        set(grit) {
          if (released) return;
          Object.assign(own, grit);
          combine();
        },
        release() {
          if (released) return;
          released = true;
          channels.delete(own);
          combine();
          if (channels.size > 0) return;
          if (!disposed) host.install(null);
          if (host.retain) return;
          gpu?.dispose();
          gpu = null;
        },
      };
    },
    render(renderer, scene, camera) {
      renderer.render(scene, camera);
      if (dirty()) (gpu ??= createGpu()).apply(renderer, now, deepest(), camera);
    },
    dirty,
    dispose() {
      disposed = true;
      channels.clear();
      combine();
      gpu?.dispose();
      gpu = null;
    },
  };
  return pass;
}

/** The copied frame, the quad and its shader: built on the first dirty frame, freed when the last channel goes. */
function createGpu() {
  let frame = new THREE.FramebufferTexture(1, 1);
  const uniforms = {
    tDiffuse: { value: frame },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uCrush: { value: 0 },
    uClip: { value: 0 },
    uFold: { value: 0 },
    uPixelSize: { value: 1 },
    uLevels: { value: CLEAN_LEVELS },
    uDitherScale: { value: DITHER_SCALE },
    uMono: { value: 0 },
    uRoom: { value: 0 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uInner: { value: 0 },
    uFalloff: { value: 0.3 },
    uTaps: { value: 8 },
    uAspect: { value: 1 },
  };
  const centre = new THREE.Vector3();
  const edge = new THREE.Vector3();
  const material = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms, depthTest: false, depthWrite: false });
  const geometry = new THREE.PlaneGeometry(2, 2);
  const quadScene = new THREE.Scene().add(new THREE.Mesh(geometry, material));
  const quadCamera = new THREE.Camera();
  // Scratch: the draw allocates nothing.
  const viewport = new THREE.Vector4();
  const corner = new THREE.Vector2();

  return {
    /** Over the frame just drawn: its pixels (the viewport: the voice's cell, or the whole canvas) through the shader. */
    apply(renderer: Renderer, grit: Readonly<FrameGrit>, room: Readonly<FrameRoom> | null, camera: Camera) {
      // The viewport as the renderer applied it, in drawing-buffer pixels (its own scaling and rounding).
      renderer.getCurrentViewport(viewport);
      corner.set(viewport.x, viewport.y);
      const width = Math.max(1, viewport.z);
      const height = Math.max(1, viewport.w);
      if (width !== uniforms.uResolution.value.x || height !== uniforms.uResolution.value.y) {
        frame.dispose();
        frame = new THREE.FramebufferTexture(width, height);
        uniforms.tDiffuse.value = frame;
        uniforms.uResolution.value.set(width, height);
      }
      uniforms.uCrush.value = grit.crush;
      uniforms.uClip.value = grit.clip;
      uniforms.uFold.value = grit.fold;
      uniforms.uPixelSize.value = grit.pixelSize;
      uniforms.uLevels.value = grit.levels;
      uniforms.uMono.value = grit.mono;
      // A body behind the camera has no place on the screen: its room is not drawn this frame.
      if (room && centre.set(room.at.x, room.at.y, room.at.z).applyMatrix4(camera.matrixWorldInverse).z >= 0) room = null;
      uniforms.uRoom.value = room ? room.depth : 0;
      if (room) {
        // Where the body is, and how big, on this frame's screen: measured at the draw, since the
        // camera moves every frame. One radius along the camera's right is its silhouette edge.
        const aspect = width / height;
        centre.set(room.at.x, room.at.y, room.at.z);
        edge.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(room.radius).add(centre);
        centre.project(camera);
        edge.project(camera);
        uniforms.uCenter.value.set(centre.x * 0.5 + 0.5, centre.y * 0.5 + 0.5);
        uniforms.uInner.value = Math.hypot((edge.x - centre.x) * 0.5 * aspect, (edge.y - centre.y) * 0.5);
        uniforms.uFalloff.value = Math.max(0.01, room.falloff);
        uniforms.uTaps.value = Math.min(MAX_TAPS, Math.max(2, Math.round(room.taps)));
        uniforms.uAspect.value = aspect;
      }

      // The viewport and the scissor stay as the caller set them (the cell, in a shared realm). No
      // clear: the frame being copied is the one drawn under it, and a sibling's cell is beside it.
      const autoClear = renderer.autoClear;
      try {
        renderer.copyFramebufferToTexture(frame, corner);
        renderer.autoClear = false;
        renderer.render(quadScene, quadCamera);
      } finally {
        renderer.autoClear = autoClear;
      }
    },
    dispose() {
      frame.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
