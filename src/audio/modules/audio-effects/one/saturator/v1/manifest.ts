import { freezeManifest, type ModuleManifest } from '../../../../schema';

/**
 * One knob, no Output section: the level is compensated and the fade-in makes Amount its own
 * dry/wet. One-knob modules are the one exception to "effects end with the Output section"
 * (MODULE_DESIGN_STANDARD.md §3).
 */
export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.oneSaturator',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Saturator',
  label: null,                         // no fantasy name: the module is its real type (header)
  category: 'one',

  groups: [
    {
      id: 'amount',
      caption: '',                     // the knob is the whole panel: no title
      hero: 'amount',
      params: [
        {
          key: 'amount', caption: 'Amount', unit: '%', type: 'float',
          min: 0, max: 100, default: 25, step: 0.01, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 20, equilibrium: 0, max: 80 },
          description: 'Warmth, then a little crunch: the saturation fades in, then the drive rises, the level is kept. 0 % is off.',
        },
      ],
    },
  ],

  scene: 'grit',
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'oneSaturator.dsp',
    controls: { amount: 'amount' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
