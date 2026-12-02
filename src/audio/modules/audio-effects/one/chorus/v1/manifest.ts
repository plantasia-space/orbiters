import { freezeManifest, type ModuleManifest } from '../../../../schema';

/**
 * One bipolar knob, no Output section: the Chorus's Classic core with every choice made
 * (MODULE_DESIGN_STANDARD.md §3's one-knob exception). On a Moon it turns fully wet by itself: the
 * engine sets `wetOnly` from where the slot sits (a context control, not a parameter).
 */
export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.oneChorus',
  version: '1.1.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Chorus',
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
          // Bipolar, 0 is off, bit for bit: it loads as a bypass. Right: Sway, slow and wide; left:
          // Shimmer, fast and shallow. One axis can sweep from one character through dry to the other.
          min: -100, max: 100, default: 0, step: 0.01, precision: 0,
          curve: 'lin', display: null, reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -70, equilibrium: 0, max: 70 },
          description: 'Right: the sound gets wider and gently swaying, like two players on one part. Left: it shimmers, fast and glassy. The bass stays clean, and the level stays where it was.',
        },
      ],
    },
  ],

  // The wobble scene binds a rate and a depth; this module has only Amount, and the scene has no
  // way yet to take values derived from it. It offers the scene once that lands.
  // The screen's one control: its number, Amount (module design laws, law 5).
  screen: { topLeft: 'amount', single: true },
  scene: null,

  render: 'faust',
  dsp: {
    file: 'oneChorus.dsp',
    controls: { amount: 'amount' },
  },
  // On a Moon the World side carries the dry: the unit returns the wet alone (Amount 0 = a bypass: the dry passes until the effect comes in).
  context: [{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }],
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
