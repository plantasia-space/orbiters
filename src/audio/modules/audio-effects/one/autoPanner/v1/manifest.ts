import { freezeManifest, type ModuleManifest } from '../../../../schema';

/**
 * One bipolar knob, no Output section: the Auto-panner's core with every choice made (MODULE_DESIGN_STANDARD.md
 * §3's one-knob exception). Left: the Chop, hard left and right on the beat; right: the Drift, a slow
 * sway across the stereo field. The same on every body: a panner adds no wet copy for a Moon to double.
 */
export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.oneAutoPanner',
  version: '1.1.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Auto-panner',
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
          // Bipolar, 0 is off, bit for bit: it loads as a bypass. One axis goes from the Chop through
          // the still sound to the Drift.
          min: -100, max: 100, default: 0, step: 0.01, precision: 0,
          curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center', detent: 0.02, marks: [0] },
          mapping: { min: -70, equilibrium: 0, max: 70 },
          description: 'Right: the sound drifts slowly across the stereo field. Left: it jumps from side to side on the beat. The bass stays in the centre, and the level stays where it was.',
        },
      ],
    },
  ],

  // The Visual step's position scene: it reads the parameters, not a wet tap.
  // The screen's one control: its number, Amount (module design laws, law 5).
  screen: { topLeft: 'amount', single: true },
  scene: 'position',

  render: 'faust',
  dsp: {
    file: 'oneAutoPanner.dsp',
    controls: { amount: 'amount' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
