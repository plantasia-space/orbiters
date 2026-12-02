import { lfoGroup, outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

// Chorus — spec: ps-fe/planning/audio-modules/audio-effects/chorus/SPEC.md. Modulated short delays,
// Classic (two voices in antiphase) or Ensemble (three voices and a shimmer), swayed by one of the
// Orbiter's nine LFOs (its rate, Shape and Depth shared with whatever else reads it), and a Low cut
// that splits: below it the sound stays dry. Three groups: LFO · Colour · Output. As an insert it
// loads as a bypass (Dry/wet 0 %); on a Moon the Studio starts it at 100 %.

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.chorus',
  version: '1.1.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Chorus',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    // The LFO the voices sway on, one of the Orbiter's nine (the tab's hexagon its on/off), Depth large.
    lfoGroup({
      hero: 'depth',
      own: [{
        key: 'depth', caption: 'Depth', unit: '%', type: 'float',
        min: 0, max: 100, default: 50, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
        mapping: { min: 20, equilibrium: 50, max: 90 },
        description: 'How far the copies drift from the sound, after the LFO\'s own Depth. More depth, more movement and detune.',
      }],
    }),
    {
      id: 'colour',
      caption: 'Colour',
      // Mode in the title row: a live two-option toggle (MDS §6.1), toggle-mappable.
      inline: true,
      enums: [
        {
          param: 'mode', toggle: true,
          options: [
            { value: 'classic', text: 'Classic', caption: 'Mode · Classic: two drifting copies, one per side' },
            { value: 'ensemble', text: 'Ensemble', caption: 'Mode · Ensemble: three copies and a shimmer, lusher, like a string machine' },
          ],
        },
      ],
      params: [
        {
          key: 'mode', caption: 'Mode', type: 'enum', default: 'classic', reactivity: 'live',
          description: 'Classic: two drifting copies, one per side. Ensemble: three copies and a shimmer, lusher, like a string machine.',
        },
        {
          key: 'feedback', caption: 'Feedback', unit: '%', type: 'float',
          min: 0, max: 50, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 0, equilibrium: 0, max: 40 },
          description: 'Sends the copies back through the chorus: sharper and a little metallic.',
        },
        {
          key: 'width', caption: 'Width', unit: '%', type: 'float',
          min: 0, max: 100, default: 100, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 0, equilibrium: 100, max: 100 },
          description: 'How wide the chorus spreads. At 0 it stays in the centre.',
        },
        {
          key: 'lowCut', caption: 'Low cut', unit: 'Hz', type: 'float',
          min: 20, max: 1000, default: 20, step: 1, precision: 0, curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 20, equilibrium: 20, max: 400, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Keeps everything below this frequency out of the chorus, so the bass stays clean and centred.',
        },
      ],
    },
    // Dry/wet loads at 0 %: a bypass on an insert. On a Moon the Studio writes 100 %.
    outputGroup({ mix: { default: 0 } }),
  ],

  // The Visual step's wobble scene: it reads the parameters, so no wet export.
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'depth', topRight: 'lfoOn', bottomLeft: 'mix', bottomRight: 'mode', crosshairs: [{ x: 'width', y: 'feedback' }] },
  scene: 'wobble',

  render: 'faust',
  dsp: {
    file: 'chorus.dsp',
    controls: {
      mode: 'mode', lfoInput: 'lfoInput', lfoOn: 'lfoOn', depth: 'depth',
      feedback: 'feedback', width: 'width', lowCut: 'lowCut', mix: 'mix', trim: 'trim',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
