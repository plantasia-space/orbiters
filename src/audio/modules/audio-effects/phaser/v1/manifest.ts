import { lfoGroup, outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

// Phaser — spec: ps-fe/planning/audio-modules/audio-effects/phaser/SPEC.md. A stereo phaser: equal
// all-pass stages per side, their break frequency swept in octaves by one of the Orbiter's nine LFOs
// (its rate, Shape and Depth shared with whatever else reads it), fed back (positive a vowel-like
// peak, negative hollow) at a held level; a Linkwitz-Riley low cut that keeps the bass out. Three
// groups: LFO · Colour · Output. An insert first; on a Moon the Studio starts Dry/wet at 100 %. It
// loads as a bypass (Dry/wet 0 %).

/** The notch counts, in Notches' order (the `.dsp`'s taps after 2, 4, 6 and 8 stages: two stages a notch). */
export const NOTCHES: readonly number[] = Object.freeze([1, 2, 3, 4]);
/** Two notches, the classic four-stage pedal. */
export const DEFAULT_NOTCHES = NOTCHES.indexOf(2);

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.phaser',
  version: '1.1.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Phaser',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    // The LFO the notches sweep on, one of the Orbiter's nine (the tab's hexagon its on/off).
    lfoGroup({
      own: [
        {
          key: 'depth', caption: 'Depth', unit: '%', type: 'float',
          min: 0, max: 100, default: 50, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 15, equilibrium: 50, max: 100 },
          description: 'How far the notches travel, after the LFO\'s own Depth. At 0 they stand still on one colour.',
        },
        {
          key: 'phase', caption: 'Phase', unit: '°', type: 'float', control: 'knob-s',
          min: 0, max: 180, default: 90, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 0, equilibrium: 90, max: 180 },
          description: 'Offsets the right side\'s sweep from the left\'s. More phase, a wider sound; at 0 both sides move together.',
        },
      ],
    }),
    {
      id: 'colour',
      caption: 'Colour',
      hero: 'feedback',
      params: [
        {
          key: 'feedback', caption: 'Feedback', unit: '%', type: 'float',
          // Bipolar: positive rings a vowel-like peak between the notches, negative turns hollow. Fills from 0.
          min: -95, max: 95, default: 40, step: 0.01, precision: 0,
          curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center', detent: 0.02, marks: [0] },
          mapping: { min: -50, equilibrium: 40, max: 85 },
          description: 'Feeds the phaser into itself. More makes a ringing, vowel-like peak; below zero it turns hollow.',
        },
        {
          // Live: all eight stages always run and the knob crossfades between taps in ~30 ms.
          key: 'notches', caption: 'Notches', type: 'int', control: 'stepped',
          min: 0, max: NOTCHES.length - 1, default: DEFAULT_NOTCHES, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: DEFAULT_NOTCHES - 1, equilibrium: DEFAULT_NOTCHES, max: NOTCHES.length - 1 },
          description: 'How many notches sweep through the sound. Two is the classic; four is dense and watery.',
        },
        {
          key: 'centre', caption: 'Centre', unit: 'Hz', type: 'float',
          min: 100, max: 4000, default: 700, step: 1, precision: 0, curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 300, equilibrium: 700, max: 2000, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Where the sweep sits. Lower is darker, higher is airier.',
        },
        {
          key: 'lowCut', caption: 'Low cut', unit: 'Hz', type: 'float',
          min: 20, max: 1000, default: 20, step: 1, precision: 0, curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 20, equilibrium: 20, max: 400, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Keeps everything below this frequency out of the phaser, so the bass stays solid.',
        },
      ],
    },
    // Dry/wet loads at 0 %: a bypass on an insert. On a Moon the Studio writes 100 %.
    outputGroup({
      mix: { default: 0, description: 'Balance between the dry and the phased copy. At 50 % the notches are deepest; 100 % is the shifted copy alone, a soft vibrato.' },
    }),
  ],

  // The Visual step's wobble scene: it reads the parameters, not a wet tap.
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'feedback', topRight: 'lfoOn', bottomLeft: 'mix', bottomRight: 'notches', crosshairs: [{ x: 'centre', y: 'depth' }] },
  scene: 'wobble',

  render: 'faust',
  dsp: {
    file: 'phaser.dsp',
    controls: {
      lfoInput: 'lfoInput', lfoOn: 'lfoOn', depth: 'depth', phase: 'phase',
      feedback: 'feedback', notches: 'notches', centre: 'centre', lowCut: 'lowCut', mix: 'mix', trim: 'trim',
    },
  },
  // On a Moon the World side carries the dry, the band under Low cut included: the return leaves it out.
  context: [{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }],
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
