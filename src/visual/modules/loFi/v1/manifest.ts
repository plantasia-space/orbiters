// Lo-fi: a visual module of the grit group. The voice's whole frame is badly reproduced: dithered
// colour steps, blocks, hot clipped highlights, solarised folds. Each kind of dirt is its own knob, so
// the author mixes them and maps them: to follow a Saturator, the same axis drives its Drive and
// Lo-fi's Clip. Amount scales it all; Grey drains the colour as the picture breaks.

import type { SceneModuleManifest } from '../../schema';

const knob = (key: string, caption: string, rest: number, sweep: { min: number; max: number }, description: string) => Object.freeze({
  key, caption, unit: '%', type: 'float',
  min: 0, max: 100, default: rest, step: 1, precision: 0,
  curve: 'lin', display: key === 'amount' ? 'percent' : null, reactivity: 'live',
  // At rest, the designed look.
  mapping: Object.freeze({ min: sweep.min, equilibrium: rest, max: sweep.max }),
  description,
});

export const MODULE_MANIFEST: SceneModuleManifest = Object.freeze({
  id: 'ps.loFi',
  version: '1.0.0',
  domain: 'visual',
  kind: 'scene',
  type: 'Lo-fi',
  label: null,
  group: 'grit',
  hint: 'The picture breaks up: steps, blocks, clips and folds',
  // Suggested by a grit device, it breaks more as its body's group gets louder.
  react: 60,
  exposes: Object.freeze(['amount', 'crush', 'blocks', 'grey']),
  groups: Object.freeze([
    Object.freeze({
      id: 'main',
      caption: 'Frame',
      params: Object.freeze([
        knob('amount', 'Amount', 70, { min: 0, max: 100 }, 'How far the picture breaks up: 70 % is its designed look, 0 leaves the picture clean.'),
        knob('crush', 'Crush', 50, { min: 0, max: 100 }, 'How few colour steps are left, broken by a dither: a bit-crushed picture.'),
        knob('blocks', 'Blocks', 35, { min: 0, max: 100 }, 'How large the blocks of the picture are: a picture at a low sample rate.'),
        knob('clip', 'Clip', 0, { min: 0, max: 100 }, 'How hard the highlights pin to white: an overdriven picture.'),
        knob('fold', 'Fold', 0, { min: 0, max: 100 }, 'How far the bright parts fold back into dark bands: a solarised picture.'),
        knob('grey', 'Grey', 0, { min: 0, max: 80 }, 'How much the colour drains as the picture breaks. A clean picture keeps its colour.'),
      ]),
    }),
  ]),
}) as unknown as SceneModuleManifest;
