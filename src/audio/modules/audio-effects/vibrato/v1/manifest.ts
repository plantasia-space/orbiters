import { lfoGroup, outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

// Vibrato — spec: ps-fe/planning/audio-modules/audio-effects/vibrato/SPEC.md. One short line per side
// whose read sways, so the pitch wavers above and below the note: Depth in cents, the sway one of the
// Orbiter's nine LFOs (its rate, Shape and Depth shared with whatever else reads it), Spread swings
// the two sides apart. Two groups: LFO · Output (the standard Dry/wet over Level). Loads as a bypass
// (Depth 0 ct) at any Dry/wet, on a Moon as on the World.

/** Depth's knob knee, ct: finer than linear below it. */
export const DEPTH_KNEE = 20;

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.vibrato',
  version: '1.1.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Vibrato',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    // The LFO the pitch wavers on, one of the Orbiter's nine (the tab's hexagon its on/off), Depth large.
    lfoGroup({
      hero: 'depth',
      own: [
        {
          key: 'depth', caption: 'Depth', unit: 'ct', type: 'float',
          // Up to 3 semitones each way, on a curve: the first half of the knob is 0 … 60 ct (a singer's
          // vibrato), the second half 60 … 300 ct (a warble, then a siren).
          min: 0, max: 300, default: 0, step: 0.01, precision: 0, curve: 'symlog', knee: DEPTH_KNEE, display: null, reactivity: 'live',
          // It starts at its range's end: half an axis a gentle vibrato, the other half a deep one.
          mapping: { min: 45, equilibrium: 0, max: 180, curveLow: 'exp', curveHigh: 'exp' },
          description: 'How far the pitch swings above and below the note, in cents (100 ct is a semitone, 300 ct three), after the LFO\'s own Depth. In tune with a sine; another Shape bends the pitch its own way.',
        },
        {
          key: 'spread', caption: 'Spread', unit: '%', type: 'float',
          min: 0, max: 100, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 50, equilibrium: 0, max: 100 },
          description: 'Swings the two sides apart: at 100 % one goes up while the other goes down, wide in stereo.',
        },
      ],
    }),
    // The standard Output at the helper's 100 %: Depth 0 is already the bypass at any Dry/wet.
    outputGroup({
      mix: { description: 'How much of the wavering sound you hear. 100 %: a vibrato. Lower: the dry note blends back in, a shimmer like a chorus.' },
    }),
  ],

  // The Visual step's wobble scene: it reads the state, so no wet export.
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'depth', topRight: 'spread', bottomLeft: 'mix', bottomRight: 'lfoOn', crosshairs: [{ x: 'spread', y: 'depth' }] },
  scene: 'wobble',

  render: 'faust',
  dsp: {
    file: 'vibrato.dsp',
    controls: {
      lfoInput: 'lfoInput', lfoOn: 'lfoOn', depth: 'depth', spread: 'spread', mix: 'mix', trim: 'trim',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
