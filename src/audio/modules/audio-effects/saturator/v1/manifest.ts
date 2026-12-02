import { outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

// Saturator — spec: ps-fe/planning/audio-modules/audio-effects/saturator/SPEC.md. Analog-style
// saturation: three smooth curves, a Tone low-pass on the saturated signal, level compensated as
// Drive rises. Two groups: Shape · Output.

/** The curves, in the .dsp's order: it reads the option index. */
export const CHARACTERS = Object.freeze([
  { value: 'soft', name: 'Soft' },
  { value: 'warm', name: 'Warm' },
  { value: 'tube', name: 'Tube' },
] as const);
export type Character = (typeof CHARACTERS)[number]['value'];

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.saturator',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Saturator',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'shape',
      caption: 'Shape',
      // Live, three options: never mapped to an axis or a toggle (MDS §6.1's exception, as the
      // Bitcrusher's mode).
      enum: {
        param: 'character',
        options: CHARACTERS.map((c) => ({ value: c.value, icon: c.value, caption: `Character · ${c.name}`, name: c.name })),
      },
      hero: 'drive',
      params: [
        {
          key: 'character', caption: 'Character', type: 'enum', default: 'warm', reactivity: 'live',
          description: 'How it bends the sound: Soft is gentle, Warm rounder and thicker the harder you drive it, Tube lopsided, adding even harmonics. Switches without a click.',
        },
        {
          key: 'drive', caption: 'Drive', unit: 'dB', type: 'float',
          // 0 dB is off: the module loads as a bypass, bit for bit.
          min: 0, max: 40, default: 0, step: 0.5, precision: 1,
          curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 12, equilibrium: 0, max: 36 },
          description: 'Gain into the curve: warmth at first, crunch further up. The level stays where it was. 0 dB is off.',
        },
        {
          key: 'tone', caption: 'Tone', unit: 'Hz', type: 'float',
          min: 500, max: 20000, default: 8000, step: 1, precision: 0,
          curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 6000, equilibrium: 20000, max: 1500, curveLow: 'exp', curveHigh: 'log' },
          description: 'Low-pass on the saturated signal only: lower tames the fizz. The dry is never filtered.',
        },
      ],
    },
    outputGroup({
      mix: { description: 'Balance between the dry and the saturated signal.' },
      trim: { description: 'The module\'s output level, dry included.' },
    }),
  ],

  screen: { topLeft: 'drive', topRight: 'tone', bottomLeft: 'mix', bottomRight: 'character', crosshairs: [{ x: 'tone', y: 'drive' }] },
  scene: 'grit',
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'saturator.dsp',
    controls: { character: 'character', drive: 'drive', tone: 'tone', mix: 'mix', trim: 'trim' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
