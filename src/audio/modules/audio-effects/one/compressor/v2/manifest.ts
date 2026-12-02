import { freezeManifest, type ModuleManifest } from '../../../../schema';

/**
 * One knob, no Output section: everything else is automatic. One-knob modules are the one exception
 * to "effects end with the Output section" (MODULE_DESIGN_STANDARD.md §3).
 */
export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.oneCompressor',
  version: '2.0.0',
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
          min: -100, max: 100, default: 0, step: 0.01, precision: 0,
          curve: 'lin', display: null, reactivity: 'live', knob: { origin: 'center' },
          // Bipolar: a character per side, 0 the bypass; the default mapping sweeps both.
          mapping: { min: -100, equilibrium: 0, max: 100 },
          description: 'Right: Glue, the mix sits tighter: threshold, ratio and attack move together. Left: Lift, a hard compressor blended under the dry, so quiet detail comes up and transients stay whole. The level is kept; 0 is off.',
        },
      ],
    },
  ],

  // The screen's one control: its number, Amount (module design laws, law 5).
  screen: { topLeft: 'amount', single: true },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'oneCompressorV2.dsp',
    controls: { amount: 'amount' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
