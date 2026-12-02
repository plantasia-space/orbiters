// Lens: the voice's camera lens, as a visual module. A dimension's visual rack holds it when the author
// wants it, on any body; no sound module suggests it. Width opens and closes the field of view, Shift
// slides the picture to one side, Amount scales both, and the dimension's axes map all three. At rest
// (Width and Shift at 0) the lens is the scene's own.

import type { SceneModuleManifest } from '../../schema';

const side = (key: string, caption: string, description: string) => Object.freeze({
  key, caption, unit: '%', type: 'float',
  min: -100, max: 100, default: 0, step: 1, precision: 0,
  curve: 'lin', display: null, reactivity: 'live',
  // The middle is the scene's own lens: a detent there, one way and the other.
  knob: Object.freeze({ origin: 'center', detent: 0.03, marks: Object.freeze([0]) }),
  mapping: Object.freeze({ min: -100, equilibrium: 0, max: 100 }),
  description,
});

export const MODULE_MANIFEST: SceneModuleManifest = Object.freeze({
  id: 'ps.lens',
  version: '1.0.0',
  domain: 'visual',
  kind: 'scene',
  type: 'Lens',
  label: null,
  group: 'lens',
  hint: 'The view opens, closes and slides',
  groups: Object.freeze([
    Object.freeze({
      id: 'main',
      caption: 'Lens',
      params: Object.freeze([
        Object.freeze({
          key: 'amount', caption: 'Amount', unit: '%', type: 'float',
          min: 0, max: 100, default: 100, step: 1, precision: 0,
          curve: 'lin', display: 'percent', reactivity: 'live',
          mapping: Object.freeze({ min: 0, equilibrium: 100, max: 100 }),
          description: 'How far Width and Shift move the lens: at 0 the view is the scene\'s own.',
        }),
        side('width', 'Width', 'The field of view: below 0 the lens closes and the world looms, above it the lens opens and the world pulls back.'),
        side('shift', 'Shift', 'Slides the picture to one side: below 0 to the left, above it to the right.'),
      ]),
    }),
  ]),
}) as unknown as SceneModuleManifest;
