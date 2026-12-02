// Lo-fi's effect: it adds nothing to the world, it changes how the voice's frame is drawn, through one
// channel of the voice's frame pass. Each of its knobs is one kind of dirt with its own picture: Crush
// → few colour steps broken by an ordered dither, Blocks → blocks, Clip → hot pinned highlights, Fold →
// solarised bands.
//
// Amount and presence (its Input's level by its React, and the transport) scale it all: at presence 0
// the frame is clean and the pass draws it straight.

import type { SceneQuality } from '../../../scene/cost';
import { CLEAN_LEVELS } from '../../../scene/framePass';
import type { FrameGrit, SceneCanvas, SceneEffect, SceneFrame, SceneModuleDefinition } from '../../../scene/types';
import { MODULE_MANIFEST } from './manifest';

/** Amount's designed look: at it, the picture is the tuned first version. */
const AMOUNT_LOOK = 70;
/** Block size (drawing-buffer px) and colour steps per channel at full crush. */
const PIXEL_SIZE = 4;
const LEVELS = 4;
/** Dirt below this is none: presence eases out and never quite reaches 0, and the pass must go clean. */
const INVISIBLE = 0.002;

const unit = (x: number) => (x > 0 ? (x < 1 ? x : 1) : 0);

/** One kind of dirt, 0 … 1: its knob, scaled by Amount and presence. */
const dirtOf = (knob: unknown, scale: number) => {
  const dirt = unit((Number(knob) / 100 || 0) * scale);
  return dirt < INVISIBLE ? 0 : dirt;
};

function create(canvas: SceneCanvas, _quality: SceneQuality): SceneEffect {
  const channel = canvas.framePass?.()?.claim() ?? null;
  const asked: FrameGrit = { crush: 0, clip: 0, fold: 0, pixelSize: 1, levels: CLEAN_LEVELS, mono: 0 };
  // What the pass was last told: it hears only of a change.
  const told: FrameGrit = { ...asked };

  return {
    update(frame: SceneFrame) {
      if (!channel) return;
      const scale = (Number(frame.scene.amount) / AMOUNT_LOOK) * frame.presence;
      const steps = dirtOf(frame.scene.crush, scale);
      const blocks = dirtOf(frame.scene.blocks, scale);
      asked.crush = Math.max(steps, blocks);
      asked.clip = dirtOf(frame.scene.clip, scale);
      asked.fold = dirtOf(frame.scene.fold, scale);
      // Whole pixels and whole steps: a fractional block shimmers as it sweeps, a fractional step
      // count never reaches white.
      asked.pixelSize = Math.round(1 + (PIXEL_SIZE - 1) * blocks);
      asked.levels = Math.round(CLEAN_LEVELS - (CLEAN_LEVELS - LEVELS) * steps);
      asked.mono = unit(Number(frame.scene.grey) / 100) * Math.max(asked.crush, asked.clip, asked.fold);
      if (asked.crush === told.crush && asked.clip === told.clip && asked.fold === told.fold
        && asked.pixelSize === told.pixelSize && asked.levels === told.levels && asked.mono === told.mono) return;
      Object.assign(told, asked);
      channel.set(asked);
    },
    dispose() {
      channel?.release();
    },
  };
}

const loFiModule: SceneModuleDefinition = Object.freeze({ manifest: MODULE_MANIFEST, create });
export default loFiModule;
