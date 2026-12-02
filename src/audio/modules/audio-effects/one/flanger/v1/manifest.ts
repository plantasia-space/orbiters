import { freezeManifest, type ModuleManifest } from '../../../../schema';

/**
 * One bipolar knob, no Output section: the Flanger's core with every choice made (MODULE_DESIGN_STANDARD.md
 * §3's one-knob exception). Right: the Jet, a slow sweep that rings more as it grows; left: the Hollow,
 * a quicker, hollow sweep. On a Moon it turns wet only by itself: the engine sets `wetOnly` from where
 * the slot sits (a context control, not a parameter).
 */
export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.oneFlanger',
  version: '1.1.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Flanger',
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
          // Bipolar, 0 is off, bit for bit: it loads as a bypass. One axis sweeps from the Hollow
          // through dry into the Jet.
          min: -100, max: 100, default: 0, step: 0.01, precision: 0,
          curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center', detent: 0.02, marks: [0] },
          mapping: { min: -70, equilibrium: 0, max: 70 },
          description: 'Right: a slow, sweeping whoosh, like a jet passing; more rings more. Left: a quicker, hollow sweep, like talking through a tube. The bass stays clean, and the level stays where it was.',
        },
      ],
    },
  ],

  // The Visual step's wobble scene: it reads the parameters, not a wet tap.
  // The screen's one control: its number, Amount (module design laws, law 5).
  screen: { topLeft: 'amount', single: true },
  scene: 'wobble',

  render: 'faust',
  dsp: {
    file: 'oneFlanger.dsp',
    controls: { amount: 'amount' },
  },
  // On a Moon the World side carries the dry: the unit returns the flange alone (Amount 0 = a bypass: the dry passes until the effect comes in).
  context: [{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }],
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
