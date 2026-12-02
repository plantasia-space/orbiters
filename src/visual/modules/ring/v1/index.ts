// The Ring's effect: it summons nothing, it holds the voice's one Ring (the canvas lends it) and sets
// its shape while its World dimension is on show. Off show, or unmounted, it lets go: another
// dimension's Ring may draw, or none.
//
// Its swing is its Amplitude scaled by Amount and by presence (its Input's level by its React, and the
// transport): the ring itself always draws the voice's own waveform, so with React at 0 it moves as
// the sound does, and React makes a loud Input swing it wider. Presence scales the swing, never whether
// the Ring is there: stopped, it rests as a still circle in the Studio, as it always has (in play the
// Ring itself hides while nothing plays).

import type { SceneQuality } from '../../../scene/cost';
import type { RingShape } from '../../../scene/ringHandle';
import type { SceneCanvas, SceneEffect, SceneFrame, SceneModuleDefinition } from '../../../scene/types';
import { MODULE_MANIFEST, RING_COLOR_KEY } from './manifest';

function create(canvas: SceneCanvas, _quality: SceneQuality): SceneEffect {
  const claim = canvas.ring?.()?.claim() ?? null;
  const shape: RingShape = { amplitude: 1, radius: 1, tilt: 15, color: null };
  return {
    update(frame: SceneFrame) {
      if (!claim) return;
      if (!frame.showing) return claim.clear();
      const { scene } = frame;
      shape.amplitude = Number(scene.amplitude) * (Number(scene.amount) / 100) * frame.presence;
      shape.radius = Number(scene.radius);
      shape.tilt = Number(scene.tilt);
      const color = scene[RING_COLOR_KEY];
      shape.color = typeof color === 'string' && color ? color : null;
      claim.set(shape);
    },
    dispose() {
      claim?.release();
    },
  };
}

const ringModule: SceneModuleDefinition = Object.freeze({ manifest: MODULE_MANIFEST, create });
export default ringModule;
