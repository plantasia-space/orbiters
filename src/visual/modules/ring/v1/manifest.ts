// Ring: the scope ring around the World, as a visual module. A World dimension's visual rack holds it
// when the author wants it; it draws while that dimension is on show. Amount scales how far the sound
// moves it, Amplitude its swing, Radius its size, Tilt its angle (the moons keep their own). Its colour
// is the look's unless it has its own.

import type { SceneModuleManifest } from '../../schema';

export const RING_COLOR_KEY = 'color';

const knob = (key: string, caption: string, unit: string, range: { min: number; max: number }, rest: number, step: number, precision: number, sweep: { min: number; max: number }, description: string) => Object.freeze({
  key, caption, unit, type: 'float',
  min: range.min, max: range.max, default: rest, step, precision,
  curve: 'lin', display: key === 'amount' ? 'percent' : null, reactivity: 'live',
  // At rest, the Ring as every World drew it.
  mapping: Object.freeze({ min: sweep.min, equilibrium: rest, max: sweep.max }),
  description,
});

export const MODULE_MANIFEST: SceneModuleManifest = Object.freeze({
  id: 'ps.ring',
  version: '1.0.0',
  domain: 'visual',
  kind: 'scene',
  type: 'Ring',
  label: null,
  group: 'ring',
  hint: 'The sound drawn as a ring around the World',
  bodies: Object.freeze(['world']),
  color: true,
  groups: Object.freeze([
    Object.freeze({
      id: 'main',
      caption: 'Shape',
      params: Object.freeze([
        knob('amount', 'Amount', '%', { min: 0, max: 100 }, 100, 1, 0, { min: 0, max: 100 }, 'How far the sound moves the ring: at 0 it is a still circle.'),
        knob('amplitude', 'Amplitude', '×', { min: 0, max: 10 }, 1, 0.1, 1, { min: 0, max: 4 }, 'How wide the ring swings with the sound.'),
        knob('radius', 'Radius', '×', { min: 0, max: 5 }, 1, 0.1, 1, { min: 0.5, max: 2 }, 'How far out from the World the ring sits.'),
        knob('tilt', 'Tilt', '°', { min: -45, max: 45 }, 15, 1, 0, { min: -30, max: 45 }, 'The angle of the ring alone; the moons keep theirs.'),
      ]),
    }),
  ]),
}) as unknown as SceneModuleManifest;
