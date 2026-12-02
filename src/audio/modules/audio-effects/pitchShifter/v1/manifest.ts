import { outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

// Pitch shifter — spec: ps-fe/planning/audio-modules/audio-effects/pitchShifter/SPEC.md. A stereo
// delay-line shifter: per side two read heads sweep a short line at the interval's speed, faded in
// and out by a window, fed back for a shimmer. Two groups: Pitch · Output. An insert (a harmony at
// Dry/wet 50 %) or a Moon send (the Studio writes 100 %). Pitch, Fine and Spread at 0 are the input
// itself: it loads as a bypass, on a Moon too; shifted, a Moon returns the copy alone.

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.pitchShifter',
  version: '1.0.1',
  domain: 'sound',
  kind: 'effect',
  type: 'Pitch shifter',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'pitch',
      caption: 'Pitch',
      hero: 'pitch',
      params: [
        {
          // Whole semitones, as the Pitch MIDI effect's Transpose: an axis lands on intervals. 49
          // positions, past the 32 a stepped knob dots: a box would hide the direction and the centre.
          key: 'pitch', caption: 'Pitch', unit: 'st', type: 'int', control: 'stepped',
          min: -24, max: 24, default: 0, step: 1, precision: 0, curve: 'lin', display: 'signed', reactivity: 'live',
          knob: { origin: 'center' },
          mapping: { min: -12, equilibrium: 0, max: 7 },
          description: 'Moves the sound up or down by this many semitones. 12 is an octave, 7 a fifth.',
        },
        {
          key: 'fine', caption: 'Fine', unit: 'ct', type: 'float',
          min: -50, max: 50, default: 0, step: 1, precision: 0, curve: 'lin', display: 'signed', reactivity: 'live',
          knob: { origin: 'center' },
          mapping: { min: -50, equilibrium: 0, max: 25 },
          description: 'Nudges the pitch by cents, a hundredth of a semitone.',
        },
        {
          key: 'spread', caption: 'Spread', unit: 'ct', type: 'float',
          min: 0, max: 50, default: 0, step: 0.1, precision: 1, curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 0, equilibrium: 0, max: 25 },
          description: 'Tunes the left side down and the right side up by this much. A little makes the sound wide and doubled.',
        },
        {
          key: 'window', caption: 'Window', unit: 'ms', type: 'float',
          min: 10, max: 100, default: 50, step: 0.1, precision: 0, curve: 'exp', display: null, reactivity: 'live',
          mapping: { min: 20, equilibrium: 50, max: 100, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Short keeps attacks tight but sounds grainy. Long is smoother but softer and slightly echoed.',
        },
        {
          key: 'feedback', caption: 'Feedback', unit: '%', type: 'float',
          min: 0, max: 90, default: 0, step: 1, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 0, equilibrium: 0, max: 70 },
          description: 'Sends the shifted sound back through, so it rises or falls again with each pass: a shimmer.',
        },
      ],
    },
    // Dry/wet 50 %: on a World the first move of Pitch is a harmony beside the original. Pitch 0 is
    // already the bypass, so it changes nothing until Pitch moves. On a Moon the Studio writes 100 %.
    outputGroup({
      mix: { default: 50, description: 'At 50 % the shifted copy plays beside the original, a harmony; at 100 % it replaces it.' },
    }),
  ],

  // The Visual step's pitch scene: it reads the parameters, not a wet tap.
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'pitch', topRight: 'fine', bottomLeft: 'mix', bottomRight: 'feedback', crosshairs: [{ x: 'spread', y: 'window' }] },
  scene: 'pitch',

  render: 'faust',
  dsp: {
    file: 'pitchShifter.dsp',
    controls: {
      pitch: 'pitch', fine: 'fine', spread: 'spread', window: 'window', feedback: 'feedback', mix: 'mix', trim: 'trim',
    },
  },
  // A Moon is a parallel return: shifted, it returns the copy alone (Pitch, Fine and Spread 0 = a
  // bypass: the dry passes).
  context: [{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }],
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
