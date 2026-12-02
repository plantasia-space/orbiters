import { freezeManifest, type ModuleManifest } from '../../../../schema';

/**
 * One bipolar knob, no Output section: the Delay's core with every choice made (MODULE_DESIGN_STANDARD.md
 * §3's one-knob exception). Right: a dub echo in time with the Orbiter; left: a slapback. On a Moon it
 * turns wet only by itself: the engine sets `wetOnly` from where the slot sits (a context control,
 * not a parameter).
 */
export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.oneEcho',
  version: '1.0.1',
  domain: 'sound',
  kind: 'effect',
  type: 'Echo',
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
          // Bipolar, 0 is off, bit for bit: it loads as a bypass. One axis sweeps from a slapback
          // through dry into a dub trail.
          min: -100, max: 100, default: 0, step: 0.01, precision: 0,
          curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center', detent: 0.02, marks: [0] },
          mapping: { min: -70, equilibrium: 0, max: 70 },
          description: 'Right: echoes in time with the Orbiter, bouncing left and right, from one soft repeat to a long, dark trail. Left: a quick slapback right behind the sound. The level stays where it was.',
        },
      ],
    },
  ],

  // The screen's one control: its top-left number is Amount.
  screen: { topLeft: 'amount', single: true },
  // No Scene 3D: in the Visual step its Panel 2D (its own screen) is its picture.
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'oneEcho.dsp',
    controls: { amount: 'amount' },
  },
  // On a Moon the World side carries the dry: the unit returns its echoes alone (Amount 0 = a bypass: the dry passes until the effect comes in).
  context: [{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }],
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
