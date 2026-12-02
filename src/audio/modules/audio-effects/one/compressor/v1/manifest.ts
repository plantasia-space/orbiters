import { freezeManifest, type ModuleManifest } from '../../../../schema';

/**
 * One knob, no Output section: everything else is automatic. One-knob modules are the one exception
 * to "effects end with the Output section" (MODULE_DESIGN_STANDARD.md §3).
 */
export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.oneCompressor',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Compressor',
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
          min: 0, max: 100, default: 30, step: 0.01, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 20, equilibrium: 0, max: 80 },
          description: 'How hard it glues the mix: threshold, ratio and attack move together, the level is kept. 0 % is off.',
        },
      ],
    },
  ],

  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'oneCompressor.dsp',
    controls: { amount: 'amount' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
