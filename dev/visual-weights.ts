/**
 * What every visual module costs to draw, one at its defaults and fully shown, on the stand-in world
 * the Studio's previews use, at a screen's size: milliseconds a frame over the bare stage, and a weight
 * relative to the reference module (= 1). Feeds the visual weight table (`src/visual/visualWeights.ts`).
 *
 *   npm run dev, then open /dev/visual-weights.html (the table is also on `window.__visualWeights`)
 *
 * Frames are drawn back to back, not one per screen refresh, and the run ends by reading a pixel back,
 * which waits for the graphics chip: the time is the drawing's, not the display's. Machine-dependent in
 * absolute terms, stable in proportion. The fastest run counts: load on the machine only ever adds time.
 */
import { SCENE_CATALOG, sceneValues } from '../src/visual/scene/catalog';
import { createStage } from '../src/visual/scene/previewStage';
import type { VoiceFramePass } from '../src/visual/scene/framePass';
import type { SceneEffect, SceneFrame, SceneModuleDefinition } from '../src/visual/scene/types';
import { REFERENCE_MODULE } from '../src/visual/visualWeights';

const SIZE = { width: 1280, height: 720, pixelRatio: 1.25 };
const QUALITY = 'mid';
const WARM_UP = 30;
const FRAMES = 240;
const RUNS = 7;
const STEP_SEC = 1 / 60;

const stage = createStage(SIZE);
const gl = (stage.renderer as unknown as { getContext(): WebGLRenderingContext }).getContext();
const pixel = new Uint8Array(4);
const frame: SceneFrame = {
  nowSec: 0, dtSec: STEP_SEC, presence: 1, showing: true, audio: Object.freeze({ level: 1, left: 1, right: 0.5 }),
  grains: [], audioNowSec: 0, scene: {}, device: {},
};

/** `frames` frames with `effect` (or the bare stage), drawn back to back and waited for; ms a frame. */
function run(definition: SceneModuleDefinition | null, effect: SceneEffect | null, frames: number): number {
  const pass = stage.canvas.framePass?.() as Partial<VoiceFramePass> | null | undefined;
  const started = performance.now();
  for (let i = 0; i < frames; i += 1) {
    frame.nowSec += STEP_SEC;
    frame.audioNowSec = frame.nowSec;
    frame.grains = [];
    // A linked module makes its own stand-in from its instrument's params.
    definition?.preview?.(frame);
    effect?.update(frame);
    if (pass?.render) pass.render(stage.renderer, stage.scene, stage.camera, null);
    else stage.renderer.render(stage.scene, stage.camera);
  }
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  return (performance.now() - started) / frames;
}

function measure(definition: SceneModuleDefinition | null): number {
  frame.scene = definition ? sceneValues(definition, undefined) : {};
  frame.device = {};
  const effect = definition ? definition.create(stage.canvas, QUALITY) : null;
  try {
    stage.pose();
    run(definition, effect, WARM_UP);
    let best = Infinity;
    for (let i = 0; i < RUNS; i += 1) best = Math.min(best, run(definition, effect, FRAMES));
    return best;
  } finally {
    effect?.dispose();
  }
}

const modules = SCENE_CATALOG.list();
const bare = measure(null);
const rows = modules.map((definition) => ({
  id: definition.manifest.id,
  type: definition.manifest.type,
  // Never under what the bare stage takes: a module adds work, the rest is the noise of the measure.
  ms: Math.max(0, measure(definition) - bare),
}));
const reference = rows.find((row) => row.id === REFERENCE_MODULE)?.ms || 1;
const table = rows
  .map((row) => ({ ...row, weight: Math.round((row.ms / reference) * 10) / 10 }))
  .sort((a, b) => a.weight - b.weight);

const lines = [
  `stage ${SIZE.width} × ${SIZE.height} @${SIZE.pixelRatio}, quality ${QUALITY}, ${FRAMES} frames × ${RUNS} runs (fastest)`,
  `bare stage  ${bare.toFixed(3)} ms a frame`,
  '',
  ...table.map((row) => `${row.id.padEnd(16)} ${row.type.padEnd(12)} +${row.ms.toFixed(3)} ms   × ${row.weight.toFixed(1)}`),
];
(window as unknown as { __visualWeights?: unknown }).__visualWeights = { bare, table };
document.getElementById('visual-weights')!.textContent = lines.join('\n');
stage.dispose();
