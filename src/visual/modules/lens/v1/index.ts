// The Lens's effect: it draws nothing, it holds the voice's one camera lens (the canvas lends it) and
// asks how far it opens and slides. Width and Shift are scaled by Amount and by presence (its Input's
// level by its React, and the transport), so with React up the lens breathes with the sound. At rest
// it asks nothing and the lens is the scene's own.

import type { SceneQuality } from '../../../scene/cost';
import type { SceneCanvas, SceneEffect, SceneFrame, SceneModuleDefinition } from '../../../scene/types';
import { MODULE_MANIFEST } from './manifest';

/** A move below this is none: presence eases out and never quite reaches 0, and the lens must come to rest. */
const INVISIBLE = 0.002;

const moveOf = (knob: unknown, scale: number) => {
  const move = (Number(knob) / 100 || 0) * scale;
  return Math.abs(move) < INVISIBLE ? 0 : move;
};

function create(canvas: SceneCanvas, _quality: SceneQuality): SceneEffect {
  const claim = canvas.lens?.()?.claim() ?? null;
  return {
    update(frame: SceneFrame) {
      if (!claim) return;
      const scale = (Number(frame.scene.amount) / 100) * frame.presence;
      claim.set(moveOf(frame.scene.width, scale), moveOf(frame.scene.shift, scale));
    },
    dispose() {
      claim?.release();
    },
  };
}

const lensModule: SceneModuleDefinition = Object.freeze({ manifest: MODULE_MANIFEST, create });
export default lensModule;
