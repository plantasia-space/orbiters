import { freezeManifest, type ModuleManifest, type ModuleParam } from '../../../schema';
import { FIRST_BEAT_VALUE, NOTE_VALUES, noteValueIndex } from '../../../../notes/timing';
import { DEFAULT_RATE, MAX_REPEATS, ZERO_MS, muteKey } from './echo';

/**
 * Note Echo (ps.noteEcho): plays each note again after a delay, a set number of times, each repeat
 * quieter (or louder) and optionally transposed. SPEC:
 * ps-fe/planning/audio-modules/midi-effects/noteEcho/SPEC.md. Its screen is Bounce (screen.ts), where
 * a tap on a landing mutes that repeat.
 */

/** mute1 … mute15: a repeat that stays silent (Reason's dots), edited on the screen. */
const MUTES: ModuleParam[] = Array.from({ length: MAX_REPEATS }, (_, i) => ({
  key: muteKey(i + 1), caption: `Repeat ${i + 1} · Mute`, type: 'int', min: 0, max: 1, default: 0, step: 1, precision: 0, curve: 'lin',
  reactivity: 'live', pattern: true, description: `Repeat ${i + 1} stays silent (1). Tap its landing on the screen.`,
}));

export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.noteEcho',
  version: '1.0.0',
  domain: 'sound',
  kind: 'midi',
  type: 'Note echo',
  label: null,
  // Each repeat is a lane the instrument voices: n lanes in, n × (Repeats + 1) out.
  lanesOut: { param: 'repeats', add: 1 },

  groups: [
    {
      id: 'delay',
      hero: 'repeats',
      caption: 'Delay',
      inline: true,
      enum: {
        param: 'sync', toggle: true, enable: true,
        options: [
          { value: 'off', text: 'Sync', caption: 'Sync · off: the delay in ms' },
          { value: 'on', text: 'Sync', caption: 'Sync · on: the delay as a note value on the tempo' },
        ],
      },
      params: [
        {
          key: 'sync', caption: 'Sync', type: 'enum', default: 'on', reactivity: 'live',
          description: 'The delay as a note value on the tempo, or in milliseconds.',
        },
        {
          key: 'rate', caption: 'Delay', type: 'int', control: 'stepped',
          min: FIRST_BEAT_VALUE, max: NOTE_VALUES.length - 1, default: DEFAULT_RATE, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          slot: 'delay', when: { sync: ['on'] },
          mapping: { min: noteValueIndex('1/4'), equilibrium: DEFAULT_RATE, max: noteValueIndex('1/16') },
          description: 'How far apart the repeats fall: straight, dotted and triplet note values.',
        },
        {
          key: 'timeMs', caption: 'Delay', unit: 'ms', type: 'float',
          min: ZERO_MS, max: 1000, default: 250, step: 1, precision: 0, curve: 'log', reactivity: 'live',
          slot: 'delay', when: { sync: ['off'] },
          mapping: { min: 500, equilibrium: 250, max: 60, curveLow: 'log', curveHigh: 'log' },
          description: 'How far apart the repeats fall, in milliseconds. At the bottom, 0 ms: every repeat at once, a chord.',
        },
        {
          key: 'repeats', caption: 'Repeats', unit: '×', type: 'int', control: 'stepped',
          min: 1, max: MAX_REPEATS, default: 1, step: 1, precision: 0, curve: 'lin', reactivity: 'structural',
          description: 'How many times each note plays again. Each repeat is a voice of the instrument: more than its voices allow is refused.',
        },
      ],
    },
    {
      id: 'repeat',
      caption: 'Per repeat',
      params: [
        {
          key: 'level', caption: 'Level', unit: '%', type: 'int',
          min: 0, max: 100, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 0, equilibrium: 0, max: 100 },
          description: "The first repeat's velocity, as a share of the played note's. At 0 % nothing repeats.",
        },
        {
          key: 'feedback', caption: 'Feedback', unit: '%', type: 'int',
          min: 10, max: 150, default: 100, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          knob: { origin: 'center', originValue: 100, marks: [100], detent: 0.015 },
          mapping: { min: 50, equilibrium: 100, max: 130 },
          description: 'Each further repeat, times this: under 100 % they fade, over 100 % they swell.',
        },
        {
          key: 'pitch', caption: 'Pitch', unit: 'st', type: 'int', control: 'stepped', display: 'signed',
          min: -12, max: 12, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -12, equilibrium: 0, max: 7 },
          description: 'Added on every repeat: +7 st plays +7, +14, +21. A repeat past the keyboard is silent.',
        },
      ],
    },
    {
      id: 'input',
      caption: 'Input',
      enum: {
        param: 'input', toggle: true, big: true,
        options: [
          { value: 'thru', icon: 'module-midi-effect', text: 'Thru', caption: 'Input · Thru: the played note sounds, then its repeats' },
          { value: 'mute', icon: 'module-block', text: 'Mute', caption: 'Input · Mute: only the repeats sound' },
        ],
      },
      params: [
        {
          key: 'input', caption: 'Input', type: 'enum', default: 'thru', reactivity: 'live',
          description: 'Whether the played note sounds, or only its repeats.',
        },
      ],
    },
    { id: 'mutes', caption: 'Mutes', onScreen: true, params: MUTES },
  ],

  // The number counts the repeats that sound (a reading); Level is the meter, Repeats and Pitch the right
  // rail's ladders; the crosshair spaces the landings (Delay, longer to the right) and grows or dies the
  // bounces (Feedback). A tap on a landing still mutes it.
  screen: {
    bottomLeft: 'level', topRight: 'repeats', bottomRight: 'pitch',
    crosshairs: [{ x: 'delay', y: 'feedback', reverse: ['rate'] }],
  },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'noteEcho.dsp',
    controls: {
      sync: 'sync', rate: 'rate', timeMs: 'timeMs', level: 'level', feedback: 'feedback', pitch: 'pitch', input: 'input',
      ...Object.fromEntries(Array.from({ length: MAX_REPEATS }, (_, i) => [muteKey(i + 1), muteKey(i + 1)])),
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
