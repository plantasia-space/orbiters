import { freezeManifest, type ModuleManifest } from '../../../../schema';

/**
 * One Limiter: one bipolar knob, no Output section (the One family). The Limiter's core with every
 * choice made: right Loud, left Dense, a fixed −1 dB ceiling.
 */
export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.oneLimiter',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Limiter',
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
          description: 'Right: Loud, the mix gets louder and punchier. Left: Dense, the same push with a slow release and the level kept, so the mix gets thicker, not louder. Past 10 % either way, no peak passes −1 dB; 0 is off.',
        },
      ],
    },
  ],

  // Not on a Moon: a Moon plays beside the World, and the look-ahead's constant delay would comb with it.
  bodies: ['world', 'star'],

  // The screen's one control: its number, Amount (module design laws, law 5).
  screen: { topLeft: 'amount', single: true },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'oneLimiter.dsp',
    controls: { amount: 'amount' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
