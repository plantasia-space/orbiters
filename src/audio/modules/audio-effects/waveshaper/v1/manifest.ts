import { outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

// Waveshaper (Chebyshev) — spec: ps-fe/planning/audio-modules/audio-effects/waveshaper/SPEC.md.
// Adds chosen harmonics, the 2nd to the 8th, drawn by Chebyshev polynomials on the sound's phase,
// so they hold at any level. Two groups: Harmonics · Output (the standard Dry/wet and Level). Any
// rack, an insert; it loads as a bypass (Amount 0 %, Dry/wet at 100 %), on a Moon too, where the
// return carries the harmonics alone once there are any.

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.waveshaper',
  version: '1.0.1',
  domain: 'sound',
  kind: 'effect',
  type: 'Waveshaper',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'harmonics',
      caption: 'Harmonics',
      hero: 'amount',
      params: [
        {
          key: 'amount', caption: 'Amount', unit: '%', type: 'float',
          // 0 % is the input, bit for bit: the module loads as a bypass.
          min: 0, max: 100, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          // Amount starts at its range's end: both directions on the same side, each its own distance.
          mapping: { min: 30, equilibrium: 0, max: 100 },
          description: 'How loud the added harmonics are. At 0 % the sound passes untouched.',
        },
        {
          key: 'height', caption: 'Height', unit: '%', type: 'float',
          min: 0, max: 100, default: 50, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 20, equilibrium: 50, max: 90 },
          description: 'How far up the harmonics reach: low keeps the octave and the fifth above it, high adds the bright ones up to the 8th.',
        },
        {
          key: 'evenOdd', caption: 'Even/odd', unit: '%', type: 'float',
          min: -100, max: 100, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          knob: { origin: 'center', detent: 0.03, marks: [0] },
          // Leans to the even side, the gentler one: not mirrored.
          mapping: { min: -40, equilibrium: 0, max: 70 },
          description: 'Which harmonics: even ones are warm and octave-like, odd ones hollow and reedy. In the middle, both.',
        },
      ],
    },
    outputGroup({
      mix: { description: 'Balance between the dry and the shaped sound. Below 100 % the harmonics come in lower.' },
      trim: { description: 'The module\'s output level, dry included.' },
    }),
  ],

  // The Visual step's grit scene (a saturator, a crusher): it reads the state, not a wet tap.
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'amount', topRight: 'height', bottomLeft: 'mix', bottomRight: 'evenOdd', crosshairs: [{ x: 'evenOdd', y: 'amount' }] },
  scene: 'grit',
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'waveshaper.dsp',
    controls: { amount: 'amount', height: 'height', evenOdd: 'evenOdd', mix: 'mix', trim: 'trim' },
  },
  // On a Moon the World side carries the dry: the return carries the harmonics alone (Amount 0 or
  // Dry/wet 0 % = a bypass: the dry passes until the harmonics come in).
  context: [{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }],
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
