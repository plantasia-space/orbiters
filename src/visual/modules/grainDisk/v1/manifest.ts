// Grain disk: the granular group's scene module. Each grain the instrument plays condenses as a speck
// of dust at the edge of a disk around the body and spirals in, glowing on the surface as it fades.
// Amount sets how much dust each grain makes, Reach how far out the disk starts, Linger how long a
// speck glows.

import type { SceneModuleManifest } from '../../schema';

export const MODULE_MANIFEST: SceneModuleManifest = Object.freeze({
  id: 'ps.grainDisk',
  version: '1.0.0',
  domain: 'visual',
  kind: 'scene',
  type: 'Grain disk',
  label: null,
  group: 'granular',
  hint: 'Each grain spirals into the planet as dust',
  link: 'grains',
  groups: Object.freeze([
    Object.freeze({
      id: 'main',
      caption: 'Disk',
      params: Object.freeze([
        Object.freeze({
          key: 'amount', caption: 'Amount', unit: '%', type: 'float',
          min: 0, max: 100, default: 70, step: 1, precision: 0,
          curve: 'lin', display: 'percent', reactivity: 'live',
          // At rest, the designed look; the axis sweeps from nothing to full.
          mapping: Object.freeze({ min: 0, equilibrium: 70, max: 100 }),
          description: 'How much dust each grain makes, and how large it glows: 70 % is its designed look, 0 shows nothing.',
        }),
        Object.freeze({
          key: 'reach', caption: 'Reach', unit: '×', type: 'float',
          min: 0.6, max: 1.6, default: 1, step: 0.01, precision: 2,
          curve: 'lin', display: null, reactivity: 'live',
          mapping: Object.freeze({ min: 0.6, equilibrium: 1, max: 1.6 }),
          description: 'How far out from the planet the dust starts, and how thick the disk is.',
        }),
        Object.freeze({
          key: 'linger', caption: 'Linger', unit: '×', type: 'float',
          min: 1, max: 4, default: 2.4, step: 0.01, precision: 1,
          curve: 'lin', display: null, reactivity: 'live',
          mapping: Object.freeze({ min: 1, equilibrium: 2.4, max: 4 }),
          description: 'How long each speck glows, as a multiple of its grain\'s length.',
        }),
      ]),
    }),
  ]),
}) as unknown as SceneModuleManifest;
