// The Blur's effect: the room the body sits in. As the sound rings, the sky around the body smears outward
// and the stars pull into streaks; as it dies, the room comes back into focus. The body itself stays
// sharp: the room is blurred, not the world.
//
// It owns no scene object. It changes how the voice's frame is drawn, through one channel of the
// voice's frame pass, so a Blur and a Lo-fi compose in that one shader. A World's own rim glow breathes
// with it, from the value it had when found, put back exactly when the Blur lets go.
//
// What it follows is its Amount times presence (its Input's level by its React, and the transport),
// up quickly and down slowly, so the room breathes with the ring-out and does not flicker on
// transients. Below the floor it hands the frame back untouched and costs nothing. Its room is one
// object the pass reads at each draw, so a frame only changes numbers in it.

import * as THREE from 'three';
import type { SceneQuality } from '../../../scene/cost';
import { CLEAN_GRIT } from '../../../scene/framePass';
import type { FrameGrit, FrameRoom, Object3DLike, SceneCanvas, SceneEffect, SceneFrame, SceneModuleDefinition } from '../../../scene/types';
import { MODULE_MANIFEST } from './manifest';

/** Blur samples per pixel in the smeared ring: the one thing here that costs fill. */
const TAPS: Readonly<Record<SceneQuality, number>> = { low: 6, mid: 10, high: 14 };
/** Below this the room is at rest: the pass is let go and costs nothing. */
const MIN_PRESENCE = 0.004;
/** It takes more to wake than to sleep, so a level hovering at the floor cannot thrash the pass. */
const WAKE_PRESENCE = 0.02;
/** It follows the sound up quickly and lets it go slowly. */
const ATTACK_SEC = 0.08;
const RELEASE_SEC = 0.9;
/** A small room smears a little even at full sound; a long one lets go completely. */
const DEPTH_FLOOR = 0.35;
const DEPTH_FROM_ROOM = 0.65;
/** How far a full room swells the World's rim glow. */
const GLOW_BOOST = 2.4;

const unit = (x: number) => (x > 0 ? (x < 1 ? x : 1) : 0);
/** A glide toward `target` that does not depend on the frame rate. */
const approach = (current: number, target: number, dtSec: number, tau: number) => current + (target - current) * (1 - Math.exp(-dtSec / tau));

type GlowLike = Object3DLike & { material?: { uniforms?: { fresnelScale?: { value: number } } } };
type Placed = Object3DLike & { getWorldPosition?(target: { x: number; y: number; z: number }): unknown };

/** A World's rim glow as the Blurs holding it share it: what it was when first held, and what each asks. */
interface Hold { rest: number; asks: { depth: number }[] }
const holds = new WeakMap<object, Hold>();
const drawGlow = (glow: GlowLike, hold: Hold) => {
  let most = 0;
  for (let i = 0; i < hold.asks.length; i += 1) if (hold.asks[i].depth > most) most = hold.asks[i].depth;
  glow.material!.uniforms!.fresnelScale!.value = hold.rest * (1 + most * GLOW_BOOST);
};
/** The rim glow, when the World shows one this can swell. */
const glowOf = (canvas: SceneCanvas) => {
  const glow = canvas.element('glow') as GlowLike | null;
  return glow?.visible && glow.material?.uniforms?.fresnelScale ? glow : null;
};

function create(canvas: SceneCanvas, quality: SceneQuality): SceneEffect {
  const channel = canvas.framePass?.()?.claim() ?? null;
  const room: FrameRoom = { depth: 0, at: new THREE.Vector3(), radius: 1, taps: TAPS[quality], falloff: 0.3 };
  const asked: FrameGrit = { ...CLEAN_GRIT, room };
  // Asked once: the pass holds the room and reads it as it changes.
  channel?.set(asked);
  let glow: GlowLike | null = null;
  let presence = 0;
  /** At rest: the frame is handed back and the World settled, until the sound speaks again. */
  let idle = true;

  const leaveGlow = () => {
    const hold = glow && holds.get(glow);
    if (!glow || !hold) return;
    hold.asks.splice(hold.asks.indexOf(room), 1);
    drawGlow(glow, hold);
    if (hold.asks.length === 0) holds.delete(glow);
    glow = null;
  };
  /** At rest: nothing asked of the frame, and the World's glow let go (found again on waking). */
  const settle = () => {
    room.depth = 0;
    leaveGlow();
  };

  return {
    update(frame: SceneFrame) {
      if (!channel) return;
      const { scene } = frame;
      // A body that is not in the scene (no Moon in focus, no Star) has no room to let go.
      const heard = canvas.overlay.visible ? unit((Number(scene.amount) / 100) * frame.presence) : 0;
      presence = approach(presence, heard, frame.dtSec, heard > presence ? ATTACK_SEC : RELEASE_SEC);
      const active = idle ? presence > WAKE_PRESENCE : presence > MIN_PRESENCE;
      if (!active) {
        if (!idle) {
          idle = true;
          presence = 0;
          settle();
        }
        return;
      }
      idle = false;

      // How far the room is let go: what is heard, deepened by the room's size.
      room.depth = presence * (DEPTH_FLOOR + unit(Number(scene.room) / 100) * DEPTH_FROM_ROOM);
      room.falloff = Number(scene.reach) / 100;
      // Where the body is now: its overlay follows it. The pass places it on the screen when it draws.
      (canvas.overlay as Placed).getWorldPosition?.(room.at);
      room.radius = canvas.bodyRadius();

      // The World's own rim, as it has it now: a rebuild replaces it, and a lost one is let go.
      const next = glowOf(canvas);
      if (next !== glow) {
        leaveGlow();
        if ((glow = next)) {
          let hold = holds.get(glow);
          if (!hold) holds.set(glow, hold = { rest: glow.material!.uniforms!.fresnelScale!.value, asks: [] });
          hold.asks.push(room);
        }
      }
      if (glow) drawGlow(glow, holds.get(glow)!);
    },
    dispose() {
      room.depth = 0;
      leaveGlow();
      channel?.release();
    },
  };
}

const blurModule: SceneModuleDefinition = Object.freeze({ manifest: MODULE_MANIFEST, create });
export default blurModule;
