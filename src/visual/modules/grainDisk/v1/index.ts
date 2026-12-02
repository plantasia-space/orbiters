// Grain disk's layer: a protoplanetary accretion disk. Each grain the instrument plays condenses as a
// speck of dust at the disk's edge and spirals into the body, landing while it is still bright and
// fading on the surface. One pooled Points cloud: a grain writes its slot's attributes once, and the
// envelope and the motion run in the vertex shader off one time uniform, so a frame sets a handful of
// uniforms and allocates nothing. The constants are the ones tuned on phones for the first version.
//
// Grain → speck: its birth → a speck (plus copies, by Amount) · its length → lifetime and size ·
// where it reads in the track → its angle around the disk · its pan → its height across the disk ·
// its pitch → a lift off the plane and a colour from the Ring's, warmer down, cooler up · reversed →
// it spirals against the flow. Presence (the instrument's Dry/wet, its bypass, the transport) sets
// how much space the disk takes and how fast it turns.

import * as THREE from 'three';
import type { SceneQuality } from '../../../scene/cost';
import type { Object3DLike, SceneCanvas, SceneEffect, SceneFrame, SceneGrain, SceneModuleDefinition } from '../../../scene/types';
import { OVERLAP_CAP } from '../../../../audio/modules/instruments/granular/v1/overlay';
import { MODULE_MANIFEST } from './manifest';

/** The pool, sized for the steady worst case: Granular caps Density × Size at 6, so the live specks
 *  stay under 6 × Linger (≤ 4) × the copies (≤ 5) = 120. A burst after a stalled frame writes at most
 *  the pool, newest first. */
const POOL: Readonly<Record<SceneQuality, number>> = { low: 128, mid: 128, high: 256 };
/** The most copies of one grain, per quality: more copies read as more dust, GPU points are cheap. */
const MAX_COPIES: Readonly<Record<SceneQuality, number>> = { low: 2, mid: 3, high: 5 };
/** Amount's designed look: at it, the disk is exactly the tuned first version. */
const AMOUNT_LOOK = 0.7;
/** Hue deviation (turns) of the pitch colours around the Ring's colour: close to it, never it. */
const HUE_DEVIATION = 0.07;
/** Below this presence nothing new is spawned. */
const SILENT = 0.002;

const VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uRadius;
  uniform float uReach;
  uniform float uSize;
  attribute float aBirth;
  attribute float aLife;
  attribute float aAngle;
  attribute float aPan;
  attribute float aPitch;
  attribute float aReversed;
  attribute float aSeed;
  varying float vEnv;
  varying float vPitch;

  const float PI = 3.141592653589793;

  void main() {
    float age = uTime - aBirth;
    float lifeN = aLife > 0.0 ? clamp(age / aLife, 0.0, 1.0) : 1.0;
    // The grain's envelope, mirrored: a quick swell in, an ease out.
    float env = sin(lifeN * PI);
    env *= step(0.0, age) * (1.0 - step(1.0, lifeN));
    vEnv = env;
    vPitch = clamp((log2(aPitch) + 1.0) * 0.5, 0.0, 1.0); // 0.5x..2x -> 0..1

    float dir = aReversed > 0.5 ? -1.0 : 1.0;
    float pitchLift = (vPitch - 0.5) * 0.9;

    // The disk takes more space as presence grows. Motion runs on a slowed clock; the envelope and
    // the lifetime stay on the grain's own time.
    float grow = 0.4 + uIntensity * 1.6;
    float motionAge = age * 0.35;

    // Travel ends at ~70 % of the life, so a speck lands while still bright and fades on the surface
    // (finishing both together makes every arrival invisible). The source ring hugs the body.
    float outer = 1.06 + (0.015 + grow * 0.325) * uReach;
    float travelN = clamp(lifeN * 1.45, 0.0, 1.0);
    float travel = 1.0 - (1.0 - travelN) * (1.0 - travelN);
    float radius = mix(outer, 1.06, travel);
    float angle = aAngle + dir * motionAge * (0.9 + aSeed * 0.6);
    float thickness = (0.15 + grow * 0.45) * uReach;
    vec3 pos = vec3(cos(angle) * radius, aPan * thickness + pitchLift * 0.5, sin(angle) * radius);

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    // uRadius keeps the sprite in proportion to the body (gl_PointSize ignores the group's scale).
    float sizePx = (14.0 + aLife * 90.0) * (0.35 + env * 0.65) * (0.6 + uIntensity * 0.9) * uSize;
    gl_PointSize = sizePx * uRadius * (3.2 / max(0.5, -mvPosition.z));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;
  uniform vec3 uLowColor;
  uniform vec3 uHighColor;
  varying float vEnv;
  varying float vPitch;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv) * 2.0;
    float alpha = smoothstep(1.0, 0.0, d);
    alpha *= alpha * vEnv;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(mix(uLowColor, uHighColor, vPitch), alpha);
  }
`;

/** A repeatable 0…1 from a number: the copies' jitter, so the same grains draw the same cloud. */
const hash = (n: number) => {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

type ColorLike = { r: number; g: number; b: number };
type WithMaterial = Object3DLike & { material?: { color?: ColorLike }; children?: WithMaterial[] };

/** The Ring's line colour: the first child material with a colour. */
function ringColorOf(ring: Object3DLike | null): ColorLike | null {
  const children = (ring as WithMaterial | null)?.children ?? [];
  for (const child of children) if (child.material?.color) return child.material.color;
  return null;
}

function create(canvas: SceneCanvas, quality: SceneQuality): SceneEffect {
  const size = POOL[quality];
  const maxCopies = MAX_COPIES[quality];
  const geometry = new THREE.BufferGeometry();
  const attribute = (fill = 0) => new THREE.BufferAttribute(new Float32Array(size).fill(fill), 1);
  const aBirth = attribute(-1e3);
  const aLife = attribute();
  const aAngle = attribute();
  const aPan = attribute();
  const aPitch = attribute(1);
  const aReversed = attribute();
  const aSeed = attribute();
  const written = [aBirth, aLife, aAngle, aPan, aPitch, aReversed, aSeed];
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(size * 3), 3));
  Object.entries({ aBirth, aLife, aAngle, aPan, aPitch, aReversed, aSeed }).forEach(([name, a]) => geometry.setAttribute(name, a));

  const uniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 0 },
    uRadius: { value: 1 },
    uReach: { value: 1 },
    uSize: { value: 1 },
    // Until a Ring lends its colour (a Moon, the Star, the preview): ember → ice.
    uLowColor: { value: new THREE.Color(1.0, 0.55, 0.25) },
    uHighColor: { value: new THREE.Color(0.45, 0.8, 1.0) },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  // Positions live in the shader: the CPU bounds (all zeros) would cull the cloud off-centre.
  points.frustumCulled = false;
  // One slowly turning group: the stream's birth direction keeps travelling even when the playhead
  // barely moves. Its scale maps the layer (body radius 1) onto the body.
  const group = new THREE.Group();
  group.name = 'sceneGrainDisk';
  group.visible = false;
  group.add(points);
  canvas.overlay.add(group);

  let cursor = 0;
  let lastEndSec = -Infinity;
  const appliedColor = { r: NaN, g: NaN, b: NaN };

  function write(grain: SceneGrain, birth: number, copy: number, lifeSec: number) {
    const i = cursor;
    cursor = (cursor + 1) % size;
    // Copies jitter around the real grain, so Amount reads at once; seeded by the grain, so the same
    // grains always draw the same cloud.
    const seed = grain.time * 997 + copy * 13.37;
    const jitter = copy > 0 ? 1 : 0;
    aBirth.array[i] = birth + jitter * hash(seed) * 0.04;
    aLife.array[i] = lifeSec;
    aAngle.array[i] = (grain.positionNorm ?? 0) * Math.PI * 2 + jitter * (hash(seed + 1) * 2 - 1) * 0.25;
    aPan.array[i] = (grain.pan || 0) + jitter * (hash(seed + 2) * 2 - 1) * 0.3;
    aPitch.array[i] = grain.pitch || 1;
    aReversed.array[i] = grain.reversed ? 1 : 0;
    aSeed.array[i] = hash(seed + 3);
  }

  /** One upload per attribute for what a frame wrote: `count` slots from `start`, two ranges when it wrapped. */
  function upload(start: number, count: number) {
    for (const a of written) {
      if (count >= size) a.addUpdateRange(0, size);
      else if (start + count <= size) a.addUpdateRange(start, count);
      else {
        a.addUpdateRange(start, size - start);
        a.addUpdateRange(0, start + count - size);
      }
      a.needsUpdate = true;
    }
  }

  /** The pitch colours, two derivations of the Ring's colour; compared first, so a frame costs three compares. */
  function follow(color: ColorLike | null) {
    if (!color || (color.r === appliedColor.r && color.g === appliedColor.g && color.b === appliedColor.b)) return;
    appliedColor.r = color.r;
    appliedColor.g = color.g;
    appliedColor.b = color.b;
    // Lightness diverges too, so the gradient survives a white Ring.
    uniforms.uLowColor.value.setRGB(color.r, color.g, color.b).offsetHSL(-HUE_DEVIATION, 0.1, -0.08);
    uniforms.uHighColor.value.setRGB(color.r, color.g, color.b).offsetHSL(HUE_DEVIATION, 0.1, 0.14);
  }

  return {
    update(frame: SceneFrame) {
      const amount = Math.max(0, Number(frame.scene.amount) / 100 || 0);
      const presence = frame.presence;
      uniforms.uIntensity.value = presence;
      if (amount > 0 && presence > SILENT && frame.grains.length > 0) {
        const lifeScale = Number(frame.scene.linger) || 2.4;
        // At the designed Amount, the tuned count: 2 at a whisper, up to 5 fully wet.
        const copies = Math.min(maxCopies, Math.max(1, Math.round((2 + presence * 3) * (amount / AMOUNT_LOOK))));
        const start = cursor;
        let count = 0;
        // Newest last: after a stalled frame, more than the pool holds keeps the newest, and a grain
        // whose speck has already faded is skipped.
        for (let g = 0; g < frame.grains.length && count < size; g += 1) {
          const grain = frame.grains[frame.grains.length - 1 - g];
          const birth = frame.nowSec + (grain.time - frame.audioNowSec);
          const lifeSec = Math.max(0.05, grain.durationSec || 0.1) * lifeScale;
          if (birth + lifeSec <= frame.nowSec) continue;
          for (let c = 0; c < copies && count < size; c += 1, count += 1) write(grain, birth, c, lifeSec);
          if (birth + lifeSec > lastEndSec) lastEndSec = birth + lifeSec;
        }
        if (count > 0) upload(start, count);
      }
      // Hidden once the last speck has faded: no draw, no work.
      const visible = amount > 0 && frame.nowSec < lastEndSec;
      group.visible = visible;
      if (!visible) return;
      const radius = canvas.bodyRadius();
      group.scale.setScalar(radius);
      uniforms.uRadius.value = radius;
      uniforms.uTime.value = frame.nowSec;
      uniforms.uReach.value = Number(frame.scene.reach) || 1;
      uniforms.uSize.value = amount / AMOUNT_LOOK;
      follow(ringColorOf(canvas.element('ring')));
      // Still at rest, turning faster as the grains take over.
      group.rotation.y += Math.min(0.1, Math.max(0, frame.dtSec)) * presence * 0.2;
    },
    dispose() {
      canvas.overlay.remove(group);
      group.remove(points);
      geometry.dispose();
      material.dispose();
    },
  };
}

// The preview's stand-in grains, made from the instrument's params: deterministic per index, so a
// still and a live card show the same cloud. One reused list; the preview draws at most 30 a second.
const PREVIEW_MAX_DENSITY = 30;
const previewGrains: SceneGrain[] = Array.from({ length: 32 }, () => ({ time: 0, positionNorm: 0, durationSec: 0.1, pan: 0, pitch: 1, reversed: false }));
const previewList: SceneGrain[] = [];
const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

function preview(frame: SceneFrame) {
  const device = frame.device;
  const durationSec = Math.max(0.02, num(device.grainSize, 120) / 1000);
  // As the instrument plays it: Density × Size is capped at its overlap cap, then the card's own cap.
  const density = Math.min(PREVIEW_MAX_DENSITY, OVERLAP_CAP / durationSec, Math.max(0.5, num(device.grainDensity, 12)));
  const pitch = 2 ** (num(device.grainPitch, 0) / 12);
  const spread = Math.min(1, Math.max(0, num(device.grainSpread, 30) / 100));
  const reverse = Math.min(1, Math.max(0, num(device.grainReverse, 0) / 100));
  const now = frame.audioNowSec;
  const from = Math.floor((now - frame.dtSec) * density) + 1;
  const to = Math.floor(now * density);
  previewList.length = 0;
  for (let k = Math.max(from, to - previewGrains.length + 1); k <= to; k += 1) {
    const grain = previewGrains[previewList.length];
    grain.time = k / density;
    // Walking slowly round the disk, as a playhead would.
    grain.positionNorm = (k * 0.013 + hash(k) * 0.08) % 1;
    grain.durationSec = durationSec;
    grain.pan = (hash(k + 0.5) * 2 - 1) * spread;
    grain.pitch = pitch;
    grain.reversed = hash(k + 0.25) < reverse;
    previewList.push(grain);
  }
  frame.grains = previewList;
  // The card shows the instrument as it sounds now: Dry/wet sets how present the disk is.
  frame.presence = Math.min(1, Math.max(0, num(device.mix, 75) / 100));
}

const grainDiskModule: SceneModuleDefinition = Object.freeze({ manifest: MODULE_MANIFEST, create, preview });
export default grainDiskModule;
