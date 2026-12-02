import { lfoGroup, outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

// Auto-panner — spec: ps-fe/planning/audio-modules/audio-effects/autoPanner/SPEC.md. An LFO moves the
// sound between left and right at constant power; the LFO is one of the Orbiter's nine (its rate,
// Shape and Depth shared with whatever else reads it); a Low cut that splits keeps the bass centred.
// Three groups: LFO · Colour · Output (Level only: no Dry/wet, Amount is the "how much"). Loads as a
// bypass (Amount 0 %), the same on every body.

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.autoPanner',
  version: '1.1.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Auto-panner',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    // The LFO it reads, one of the Orbiter's nine (the tab's hexagon its on/off), Amount large.
    lfoGroup({
      hero: 'amount',
      own: [{
        key: 'amount', caption: 'Amount', unit: '%', type: 'float',
        min: 0, max: 100, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
        // It starts at its range's end: half an axis moves a little, the other half a lot.
        mapping: { min: 30, equilibrium: 0, max: 100 },
        description: 'How far the sound travels, after the LFO\'s own Depth. At 100 % it goes all the way left and all the way right.',
      }],
    }),
    {
      id: 'colour',
      caption: 'Colour',
      params: [
        {
          key: 'lowCut', caption: 'Low cut', unit: 'Hz', type: 'float',
          min: 20, max: 1000, default: 20, step: 1, precision: 0, curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 20, equilibrium: 20, max: 400, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Keeps everything below this frequency in the centre, so the bass and the kick don\'t swing.',
        },
      ],
    },
    // Level only: a panned copy over the dry would be less Amount with a comb.
    outputGroup({ mix: false }),
  ],

  // The Visual step's position scene (pan → lateral lean): it reads the state, so no wet export.
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'amount', topRight: 'lfoOn', bottomLeft: 'lowCut', crosshairs: [{ x: 'lowCut', y: 'amount' }] },
  scene: 'position',

  render: 'faust',
  dsp: {
    file: 'autoPanner.dsp',
    controls: {
      lfoInput: 'lfoInput', lfoOn: 'lfoOn', amount: 'amount', lowCut: 'lowCut', trim: 'trim',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
