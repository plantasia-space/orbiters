import { outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';
import { EFFECT_RATES } from '../../../../notes/timing';

// Frequency shifter — spec: ps-fe/planning/audio-modules/audio-effects/frequencyShifter/SPEC.md.
// Single sideband: every frequency moves by the same number of Hz, so harmonics stop lining up;
// Spread shifts the sides apart, a low cut keeps the bass dry, and the Spiral feeds the output back
// through a delay so each repeat is shifted again. Three groups: Shift · Spiral · Output. Any rack,
// insert or send; it loads as a bypass (Dry/wet 0 %), and on a Moon the Studio writes 100 %.

/** 1/8, the Spiral's synced default. */
export const DEFAULT_RATE = EFFECT_RATES.findIndex((rate) => rate.id === '1/8');
/** Both tapers' knee, Hz: finer than linear within ±10 Hz, logarithmic beyond. */
export const KNEE = 10;

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.frequencyShifter',
  version: '1.0.1',
  domain: 'sound',
  kind: 'effect',
  type: 'Frequency shifter',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'shift',
      caption: 'Shift',
      hero: 'shift',
      params: [
        {
          key: 'shift', caption: 'Shift', unit: 'Hz', type: 'float',
          // Symmetric-log: fine near 0, kHz at the ends, 0 at twelve o'clock. Loads at +50 Hz, a shift
          // anyone hears, while Dry/wet stays at 0 %.
          min: -5000, max: 5000, default: 50, step: 0.01, precision: 2, curve: 'symlog', knee: KNEE,
          display: null, reactivity: 'live', knob: { origin: 'center', detent: 0.02, marks: [0] },
          // The low side sweeps through 0 into a small downshift, the high side into the metallic range.
          mapping: { min: -50, equilibrium: 50, max: 800, curveLow: 'lin', curveHigh: 'exp' },
          description: 'Moves every frequency by the same number of Hz, so the harmonics stop lining up. A few Hz beats and swirls; more turns metallic. Below zero it shifts down.',
        },
        {
          key: 'spread', caption: 'Spread', unit: 'Hz', type: 'float',
          min: 0, max: 1000, default: 0, step: 0.01, precision: 1, curve: 'symlog', knee: KNEE,
          display: null, reactivity: 'live',
          // Both ends positive: a negative spread is a mirror, not a new sound.
          mapping: { min: 4, equilibrium: 0, max: 60, curveLow: 'lin', curveHigh: 'exp' },
          description: 'Shifts the left side up and the right side down by half this much, so the sound swirls across the stereo field.',
        },
        {
          key: 'lowCut', caption: 'Low cut', unit: 'Hz', type: 'float',
          min: 20, max: 1000, default: 20, step: 1, precision: 0, curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 20, equilibrium: 20, max: 300, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Keeps everything below this frequency out of the shifter, so the bass stays solid and in tune.',
        },
      ],
    },
    {
      id: 'spiral',
      caption: 'Spiral',
      // Sync in the title row: a live Off / On, toggle-mappable (MDS §6.1). It picks which Time takes
      // the slot: a note value of the tempo, or milliseconds.
      inline: true,
      enum: {
        param: 'sync', toggle: true, enable: true,
        options: [
          { value: 'off', text: 'Sync', caption: 'Sync · off: the time in milliseconds' },
          { value: 'on', text: 'Sync', caption: 'Sync · on: the time as a note value of the Orbiter\'s tempo' },
        ],
      },
      params: [
        {
          key: 'sync', caption: 'Sync', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Locks the Spiral\'s time to the Orbiter\'s tempo. Off: set it in milliseconds.',
        },
        {
          key: 'feedback', caption: 'Feedback', unit: '%', type: 'float',
          min: 0, max: 95, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 20, equilibrium: 0, max: 75 },
          description: 'Feeds the sound back through the shifter, so each repeat moves one more step up or down.',
        },
        {
          key: 'rate', caption: 'Time', type: 'int', control: 'stepped',
          min: 0, max: EFFECT_RATES.length - 1, default: DEFAULT_RATE, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          slot: 'time', when: { sync: ['on'] },
          mapping: { min: DEFAULT_RATE - 3, equilibrium: DEFAULT_RATE, max: DEFAULT_RATE + 3 },
          description: 'The time between one repeat and the next. Short ones blur into a rising shimmer; long ones step like a staircase.',
        },
        {
          key: 'timeMs', caption: 'Time', unit: 'ms', type: 'float',
          min: 1, max: 1000, default: 120, step: 1, precision: 0, curve: 'exp', display: null, reactivity: 'live',
          slot: 'time', when: { sync: ['off'] },
          mapping: { min: 250, equilibrium: 120, max: 30, curveLow: 'exp', curveHigh: 'exp' },
          description: 'The time between one repeat and the next. Short ones blur into a rising shimmer; long ones step like a staircase.',
        },
      ],
    },
    // Dry/wet loads at 0 %: a bypass on an insert. On a Moon the Studio writes 100 %.
    outputGroup({
      mix: { default: 0, description: 'Balance between the dry and the shifted sound. At 50 % small shifts beat like a phaser; 100 % is the shifted sound alone.' },
    }),
  ],

  // The Visual step's pitch scene: it reads Shift (down → redshift, up → blueshift), not a wet tap.
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'shift', topRight: 'spread', bottomLeft: 'mix', bottomRight: 'feedback', crosshairs: [{ x: 'time', y: 'lowCut', reverse: ['rate'] }] },
  scene: 'pitch',

  render: 'faust',
  dsp: {
    file: 'frequencyShifter.dsp',
    controls: {
      shift: 'shift', spread: 'spread', lowCut: 'lowCut', sync: 'sync', rate: 'rate', timeMs: 'timeMs',
      feedback: 'feedback', mix: 'mix', trim: 'trim',
    },
  },
  // On a Moon the World side carries the dry, the band under Low cut included: the return leaves it out
  // once the effect is in (Dry/wet 0 % = a bypass: the whole sound passes).
  context: [{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }],
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
