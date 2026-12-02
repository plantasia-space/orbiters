import { lfoGroup, outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest, type NumberParam } from '../../../schema';

// Tremolo — spec: ps-fe/planning/audio-modules/audio-effects/tremolo/SPEC.md. An LFO moves the level
// up and down; the peaks stay at the input's level and Depth sets how far it dips. The LFO is one of
// the Orbiter's nine (its rate, Shape and Depth shared with whatever else reads it); Spread lets the
// right side trail the left by up to a quarter of a cycle. Two groups: LFO · Output (Dry/wet, Level).
// Loads as a bypass (Depth 0 %), the same on every body.

const DEPTH: NumberParam = {
  key: 'depth', caption: 'Depth', unit: '%', type: 'float',
  min: 0, max: 100, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
  // It starts at its range's end: half an axis a light shimmer, the other half a full chop.
  mapping: { min: 30, equilibrium: 0, max: 100 },
  description: 'How far the level dips on each pulse, after the LFO\'s own Depth. At 100 % it drops to silence; the peaks stay as loud as the sound.',
};
const SPREAD: NumberParam = {
  key: 'spread', caption: 'Spread', unit: '°', type: 'float',
  min: 0, max: 90, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
  // 0° is its "off": a little shimmer one way, the full quarter cycle the other.
  mapping: { min: 45, equilibrium: 0, max: 90 },
  description: 'Lets the right side\'s pulse trail the left\'s, so the pulse shimmers across the stereo image. At 0° both sides pulse together.',
};

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.tremolo',
  version: '1.1.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Tremolo',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    // The LFO it reads, one of the Orbiter's nine (the tab's hexagon its on/off), Depth large.
    lfoGroup({ own: [DEPTH, SPREAD], hero: 'depth' }),
    // The standard Output section. Dry/wet loads at 100 %: Depth 0 % is already the bypass. On a gain,
    // Dry/wet scales the dip (the trough is 1 − Depth·Dry/wet).
    outputGroup({
      mix: { description: 'Balance between the steady sound and the pulsing one. At 50 % the dips are half as deep; at 100 % it is the tremolo alone.' },
    }),
  ],

  // The Visual step's wobble scene: it reads the state, so no wet export.
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'depth', topRight: 'spread', bottomLeft: 'mix', bottomRight: 'lfoOn', crosshairs: [{ x: 'spread', y: 'depth' }] },
  scene: 'wobble',

  render: 'faust',
  dsp: {
    file: 'tremolo.dsp',
    controls: {
      lfoInput: 'lfoInput', lfoOn: 'lfoOn', depth: 'depth', spread: 'spread', mix: 'mix', trim: 'trim',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
