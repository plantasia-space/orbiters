import { outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

// Stereo widener — spec: ps-fe/planning/audio-modules/audio-effects/stereoWidener/SPEC.md. Mid/side
// width with the level held: Width narrows (0 % is mono) or widens (200 %), Spread opens a mono sound
// into stereo, Bass mono keeps the lows in the middle. Two groups: Image · Output (Dry/wet, Level).
// Loads as a bypass (Width 100 %, Spread 0 %, Bass mono Off), the same on every body.

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.stereoWidener',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Stereo widener',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'image',
      caption: 'Image',
      hero: 'width',
      params: [
        {
          key: 'width', caption: 'Width', unit: '%', type: 'float',
          min: 0, max: 200, default: 100, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          // 100 % is the input: a detent there, narrower one way, wider the other.
          knob: { origin: 'start', detent: 0.03, marks: [100] },
          mapping: { min: 40, equilibrium: 100, max: 180 },
          description: 'How wide the stereo image is. Below 100 % the sound gathers to the middle (0 % is mono); above it the sides spread out. The loudness stays the same.',
        },
        {
          key: 'spread', caption: 'Spread', unit: '%', type: 'float',
          min: 0, max: 100, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          // A little either way from 0, never the full 100 on an axis.
          mapping: { min: 30, equilibrium: 0, max: 70 },
          description: 'Opens a mono sound into stereo by adding a delayed copy to one side and taking it from the other. It vanishes when the two sides are summed to mono.',
        },
        {
          key: 'bassMono', caption: 'Bass mono', unit: 'Hz', type: 'float',
          min: 20, max: 500, default: 20, step: 1, precision: 0, curve: 'exp', display: 'hz', reactivity: 'live',
          // Off (20 Hz) is the bypass: a gentle cut one way, a firm one the other.
          mapping: { min: 80, equilibrium: 20, max: 250, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Keeps everything below this frequency in the middle, so a wide sound keeps a solid, centred low end. Off at the bottom.',
        },
      ],
    },
    // The standard Output section. Dry/wet loads at 100 %: Width 100 % is already the bypass.
    outputGroup(),
  ],

  // The Visual step's position scene (width → the ring splits into a stereo pair drifting apart): it
  // reads the state, so no wet export.
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'width', topRight: 'spread', bottomLeft: 'mix', bottomRight: 'bassMono', crosshairs: [{ x: 'spread', y: 'width' }] },
  scene: 'position',

  render: 'faust',
  dsp: {
    file: 'stereoWidener.dsp',
    controls: { width: 'width', spread: 'spread', bassMono: 'bassMono', mix: 'mix', trim: 'trim' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
