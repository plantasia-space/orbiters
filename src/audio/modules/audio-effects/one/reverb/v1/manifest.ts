import { freezeManifest, type ModuleManifest } from '../../../../schema';

/**
 * One bipolar knob, no Output section: the Reverb's core with every choice made (MODULE_DESIGN_STANDARD.md
 * §3's one-knob exception). On a Moon it turns fully wet by itself: the engine sets `wetOnly` from
 * where the slot sits (a context control, not a parameter).
 */
export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.oneReverb',
  version: '1.0.1',
  domain: 'sound',
  kind: 'effect',
  type: 'Reverb',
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
          // Bipolar, 0 is off, bit for bit: it loads as a bypass. Up: a room into a hall; down: a
          // bright plate into a bloom. One axis can sweep from one character through dry to the other.
          min: -100, max: 100, default: 0, step: 0.01, precision: 0,
          curve: 'lin', display: null, reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -70, equilibrium: 0, max: 70 },
          description: 'Up: a close room that opens into a long, darker hall. Down: a bright plate that blooms out of a growing gap. 0 is off; the level stays where it was.',
        },
      ],
    },
  ],

  // The Visual step's reverb scene: it reads a meter on the wet path (audio effects standard §2).
  // The screen's one control: its number, Amount (module design laws, law 5).
  screen: { topLeft: 'amount', single: true },
  scene: 'space',
  wetExport: true,

  render: 'faust',
  dsp: {
    file: 'oneReverb.dsp',
    controls: { amount: 'amount' },
  },
  // On a Moon the World side carries the dry: the unit returns the wet alone (Amount 0 = a bypass: the dry passes until the effect comes in).
  context: [{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }],
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
