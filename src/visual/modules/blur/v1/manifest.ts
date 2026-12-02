// Blur: the room the body sits in, let go, as a visual module. The sky around the body smears outward
// and the stars pull into streaks; the body itself stays sharp. A dimension's visual rack holds it on a
// World, a Moon or the Star. A reverb suggests it (the space group), and it stays the author's after
// that: it reads no reverb. It arrives listening to its body's sound at full Sensitivity, so it breathes
// with what plays and shows nothing in silence. Amount sets how much, Room how far the room is let go, Reach how far out
// from the body the blur builds, and the dimension's axes map all three.

import type { SceneModuleManifest } from '../../schema';

const percent = (key: string, caption: string, range: { min: number; max: number }, rest: number, description: string) => Object.freeze({
  key, caption, unit: '%', type: 'float',
  min: range.min, max: range.max, default: rest, step: 1, precision: 0,
  curve: 'lin', display: 'percent', reactivity: 'live',
  // At rest, the designed look.
  mapping: Object.freeze({ min: range.min, equilibrium: rest, max: range.max }),
  description,
});

export const MODULE_MANIFEST: SceneModuleManifest = Object.freeze({
  id: 'ps.blur',
  version: '1.0.0',
  domain: 'visual',
  kind: 'scene',
  type: 'Blur',
  label: null,
  group: 'space',
  hint: 'The sky around the body blurs with the sound',
  // It shows only as loud as its Sound input: a silent room has no picture.
  react: 100,
  groups: Object.freeze([
    Object.freeze({
      id: 'main',
      caption: 'Blur',
      params: Object.freeze([
        percent('amount', 'Amount', { min: 0, max: 100 }, 100, 'How much the sky blurs: 0 shows nothing.'),
        percent('room', 'Room', { min: 0, max: 100 }, 50, 'The size of the room: a small one smears a little even at full sound, a long one lets go completely.'),
        percent('reach', 'Reach', { min: 10, max: 60 }, 30, 'How far out from the body the blur takes to build: low keeps it tight around the body, high spreads it across the sky.'),
      ]),
    }),
  ]),
}) as unknown as SceneModuleManifest;
