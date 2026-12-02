import { outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';
import { EFFECT_RATES } from '../../../../notes/timing';

// Delay — spec: ps-fe/planning/audio-modules/audio-effects/delay/SPEC.md. A stereo feedback delay
// with Ping-pong as a toggle, synced to the tempo or free in ms, cuts and Freeze in the loop. Three
// groups: Time · Repeats · Output. Its home is a Moon, where the Studio starts Dry/wet at 100 %; as
// an insert it loads as a bypass (Dry/wet 0 %).

/** 1/8D, the default: a dotted eighth locks to the music without thinking. */
export const DEFAULT_RATE = EFFECT_RATES.findIndex((rate) => rate.id === '1/8D');

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.delay',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Delay',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'time',
      caption: 'Time',
      // Sync in the title row: a live Off / On, toggle-mappable (MDS §6.1). It picks which Time
      // takes the slot: a note value of the tempo, or milliseconds.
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
          key: 'sync', caption: 'Sync', type: 'enum', default: 'on', reactivity: 'live',
          description: 'Locks the echo time to the Orbiter\'s tempo. Off: set it in milliseconds.',
        },
        {
          key: 'rate', caption: 'Time', type: 'int', control: 'stepped',
          min: 0, max: EFFECT_RATES.length - 1, default: DEFAULT_RATE, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          slot: 'time', when: { sync: ['on'] },
          mapping: { min: DEFAULT_RATE - 1, equilibrium: DEFAULT_RATE, max: DEFAULT_RATE + 5 },
          description: 'The time between echoes, as a note length of the Orbiter\'s tempo.',
        },
        {
          key: 'timeMs', caption: 'Time', unit: 'ms', type: 'float',
          min: 1, max: 2000, default: 250, step: 1, precision: 0, curve: 'exp', display: null, reactivity: 'live',
          slot: 'time', when: { sync: ['off'] },
          mapping: { min: 500, equilibrium: 250, max: 60, curveLow: 'exp', curveHigh: 'exp' },
          description: 'The time between echoes, in milliseconds.',
        },
      ],
    },
    {
      id: 'repeats',
      caption: 'Repeats',
      // Ping-pong and Freeze in the title row: they change where the repeats land and whether they
      // end, not how they sound. Both live Off / On toggles, toggle-mappable.
      inline: true,
      enums: [
        {
          param: 'pingPong', toggle: true, enable: true,
          options: [
            { value: 'off', icon: 'module-pingpong', text: 'Ping-pong', caption: 'Ping-pong · off: each side echoes on its own side' },
            { value: 'on', icon: 'module-pingpong', text: 'Ping-pong', caption: 'Ping-pong · on: the echoes bounce from left to right' },
          ],
        },
        {
          param: 'freeze', toggle: true, enable: true,
          options: [
            { value: 'off', icon: 'lucide-snowflake', text: 'Freeze', caption: 'Freeze · off' },
            { value: 'on', icon: 'lucide-snowflake', text: 'Freeze', caption: 'Freeze · on: holds the echoes forever and stops new sound from getting in' },
          ],
        },
      ],
      hero: 'feedback',
      params: [
        {
          key: 'pingPong', caption: 'Ping-pong', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Bounces the echoes from left to right. Off: each side echoes on its own side.',
        },
        {
          key: 'freeze', caption: 'Freeze', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Holds the echoes forever and stops new sound from getting in.',
        },
        {
          key: 'feedback', caption: 'Feedback', unit: '%', type: 'float',
          min: 0, max: 95, default: 35, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 10, equilibrium: 35, max: 80 },
          description: 'How many echoes: more feedback, longer trails.',
        },
        {
          key: 'lowCut', caption: 'Low cut', unit: 'Hz', type: 'float',
          min: 20, max: 2000, default: 20, step: 1, precision: 0, curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 20, equilibrium: 20, max: 600, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Each echo loses more low end: the trail gets thinner.',
        },
        {
          key: 'highCut', caption: 'High cut', unit: 'Hz', type: 'float',
          min: 1000, max: 20000, default: 20000, step: 10, precision: 0, curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 20000, equilibrium: 20000, max: 2500, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Each echo loses more top: the trail gets darker, like tape.',
        },
      ],
    },
    // Dry/wet loads at 0 %: a bypass on an insert. On a Moon the Studio writes 100 %.
    outputGroup({ mix: { default: 0 } }),
  ],

  // No Scene 3D: in the Visual step its Panel 2D (its own screen) is its picture.
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'feedback', topRight: 'pingPong', bottomLeft: 'mix', bottomRight: 'freeze', crosshairs: [{ x: 'time', y: 'highCut', reverse: ['rate'] }] },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'delay.dsp',
    controls: {
      sync: 'sync', rate: 'rate', timeMs: 'timeMs', pingPong: 'pingPong', freeze: 'freeze',
      feedback: 'feedback', lowCut: 'lowCut', highCut: 'highCut', mix: 'mix', trim: 'trim',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
