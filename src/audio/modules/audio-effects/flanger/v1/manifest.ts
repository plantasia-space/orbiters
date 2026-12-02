import { lfoGroup, outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

// Flanger — spec: ps-fe/planning/audio-modules/audio-effects/flanger/SPEC.md. A stereo flanger: one
// short line per side, its time swept in octaves by one of the Orbiter's nine LFOs (its rate, Shape
// and Depth shared with whatever else reads it), fed back (positive the jet, negative hollow) at a
// held level; Classic or Through-zero; a low cut that keeps the bass out. Three groups: LFO · Comb ·
// Output. An insert first; on a Moon the Studio starts Dry/wet at 100 %. It loads as a bypass
// (Dry/wet 0 %).

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.flanger',
  version: '1.1.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Flanger',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    // The LFO the line sweeps on, one of the Orbiter's nine (the tab's hexagon its on/off).
    lfoGroup({
      own: [
        {
          key: 'depth', caption: 'Depth', unit: '%', type: 'float',
          min: 0, max: 100, default: 50, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 10, equilibrium: 50, max: 100 },
          description: 'How far the sweep travels, after the LFO\'s own Depth. At 0 it stands still on one colour.',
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
      id: 'comb',
      caption: 'Comb',
      // Mode in the title row: how the copy meets the dry, a live two-face flip, toggle-mappable.
      inline: true,
      enum: {
        param: 'mode', toggle: true,
        options: [
          { value: 'classic', text: 'Classic', caption: 'Mode · Classic: the sweep rings above the sound' },
          { value: 'throughZero', text: 'Through-zero', caption: 'Mode · Through-zero: the tape jet, the sweep passes through the sound (adds 5 ms of delay)' },
        ],
      },
      hero: 'feedback',
      params: [
        {
          key: 'mode', caption: 'Mode', type: 'enum', default: 'classic', reactivity: 'live',
          description: 'Classic: the sweep rings above the sound. Through-zero: the tape jet, the sweep passes through the sound and cancels it to a whoosh. Adds 5 ms of delay.',
        },
        {
          key: 'feedback', caption: 'Feedback', unit: '%', type: 'float',
          // Bipolar: positive rings (the jet), negative flips the comb (hollow). Fills from 0.
          min: -95, max: 95, default: 50, step: 0.01, precision: 0,
          curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center', detent: 0.02, marks: [0] },
          mapping: { min: -50, equilibrium: 50, max: 90 },
          description: 'Feeds the sound back through the flanger. More rings with a pitch, like a jet. Below zero it turns hollow.',
        },
        {
          key: 'time', caption: 'Time', unit: 'ms', type: 'float',
          min: 0.2, max: 5, default: 1.2, step: 0.001, precision: 2, curve: 'exp', display: null, reactivity: 'live',
          mapping: { min: 0.4, equilibrium: 1.2, max: 4, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Where the sweep sits. Shorter is higher and brighter, longer is lower and closer to a chorus.',
        },
        {
          key: 'lowCut', caption: 'Low cut', unit: 'Hz', type: 'float',
          min: 20, max: 1000, default: 20, step: 1, precision: 0, curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 20, equilibrium: 20, max: 400, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Keeps everything below this frequency out of the flanger, so the bass stays solid and centred.',
        },
      ],
    },
    // Dry/wet loads at 0 %: a bypass on an insert. On a Moon the Studio writes 100 %.
    outputGroup({
      mix: { default: 0, description: 'Balance between the dry and the swept copy. Around 50 % the sweep is clearest; 100 % is the swept copy alone.' },
    }),
  ],

  // The Visual step's wobble scene: it reads the parameters, not a wet tap.
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'feedback', topRight: 'lfoOn', bottomLeft: 'mix', bottomRight: 'mode', crosshairs: [{ x: 'time', y: 'depth' }] },
  scene: 'wobble',

  render: 'faust',
  dsp: {
    file: 'flanger.dsp',
    controls: {
      lfoInput: 'lfoInput', lfoOn: 'lfoOn', depth: 'depth', phase: 'phase',
      mode: 'mode', feedback: 'feedback', time: 'time', lowCut: 'lowCut', mix: 'mix', trim: 'trim',
    },
  },
  // On a Moon the World side carries the dry, the band under Low cut included: the return leaves it out
  // once the effect is in (Dry/wet 0 % = a bypass: the whole sound passes).
  context: [{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }],
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
