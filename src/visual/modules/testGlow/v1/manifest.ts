// Test glow: the tests' stand-in for a visual module a sound module suggests (the brightness group:
// filters, EQ), which no real module is yet. Only a test run offers it; it draws the Glow's halo.

import type { SceneModuleManifest } from '../../schema';

export const MODULE_MANIFEST: SceneModuleManifest = Object.freeze({
  id: 'ps.testGlow',
  version: '1.0.0',
  domain: 'visual',
  kind: 'scene',
  type: 'Test glow',
  label: null,
  group: 'brightness',
  hint: 'A halo grows around the planet',
  groups: Object.freeze([
    Object.freeze({
      id: 'main',
      caption: 'Glow',
      params: Object.freeze([
        Object.freeze({
          key: 'amount', caption: 'Amount', unit: '%', type: 'float',
          min: 0, max: 100, default: 60, step: 1, precision: 0,
          curve: 'lin', display: 'percent', reactivity: 'live',
          // At rest, the designed look; the axis sweeps from nothing to full.
          mapping: Object.freeze({ min: 0, equilibrium: 60, max: 100 }),
          description: 'How bright the halo is: 60 % is its designed look, 0 shows nothing.',
        }),
        Object.freeze({
          key: 'size', caption: 'Size', unit: '×', type: 'float',
          min: 1, max: 3, default: 1.6, step: 0.01, precision: 2,
          curve: 'lin', display: null, reactivity: 'live',
          mapping: Object.freeze({ min: 1, equilibrium: 1.6, max: 3 }),
          description: 'How far the halo reaches around the body.',
        }),
      ]),
    }),
  ]),
}) as unknown as SceneModuleManifest;
