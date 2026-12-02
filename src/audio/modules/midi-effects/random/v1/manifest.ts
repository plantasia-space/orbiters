import { freezeManifest, type ModuleManifest } from '../../../schema';

/**
 * Random (ps.random): by chance, moves a note up or down by a whole number of intervals, in semitones
 * or in degrees of the Orbiter's tonality, the same on every peer in a room. SPEC:
 * ps-fe/planning/audio-modules/midi-effects/random/SPEC.md; its screen is Dream, after Méliès
 * (screen.ts).
 */
export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.random',
  version: '1.0.0',
  domain: 'sound',
  kind: 'midi',
  type: 'Random',
  label: null,

  groups: [
    {
      id: 'draw',
      hero: 'chance',
      caption: 'Draw',
      enum: {
        param: 'mode',
        options: [
          { value: 'random', text: 'Random', caption: 'Random · each moved note draws one of the moves' },
          { value: 'alternate', text: 'Alternate', caption: 'Alternate · the moves in turn: up, down, further up…' },
        ],
      },
      params: [
        {
          key: 'mode', caption: 'Mode', type: 'enum', default: 'random', reactivity: 'live',
          description: 'Random: a moved note draws one of the moves. Alternate: the moves in turn, one place per note.',
        },
        {
          key: 'chance', caption: 'Chance', unit: '%', type: 'int',
          min: 0, max: 100, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 0, equilibrium: 0, max: 60 },
          description: 'How likely a note is moved. 0 % never, 100 % every note. The same notes move on every peer in a room.',
        },
        {
          key: 'choices', caption: 'Choices', type: 'int', control: 'stepped',
          min: 1, max: 24, default: 1, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 1, equilibrium: 1, max: 4 },
          description: 'How many intervals a moved note can land on, each way.',
        },
      ],
    },
    {
      id: 'interval',
      caption: 'Interval',
      enums: [
        {
          param: 'sign',
          options: [
            { value: 'up', text: '+', caption: 'Up · notes only move up' },
            { value: 'down', text: '−', caption: 'Down · notes only move down' },
            { value: 'both', text: '±', caption: 'Both ways · up or down' },
          ],
        },
        {
          param: 'followTonality', toggle: true, enable: true,
          options: [
            { value: 'off', icon: 'module-follow', text: 'Follow', caption: "Follow the Orbiter's tonality · off: the interval is semitones" },
            { value: 'on', icon: 'module-follow', text: 'Follow', caption: "Follow the Orbiter's tonality · on: the interval is degrees of its scale" },
          ],
        },
      ],
      params: [
        {
          key: 'sign', caption: 'Direction', type: 'enum', default: 'both', reactivity: 'live',
          description: 'Which way a note moves: up, down, or either.',
        },
        {
          key: 'followTonality', caption: "Follow the Orbiter's tonality", type: 'enum', default: 'off', reactivity: 'live',
          description: "On: the interval counts degrees of the Orbiter's scale. Off: semitones.",
        },
        {
          key: 'semitones', caption: 'Interval', unit: 'st', type: 'int', control: 'stepped',
          min: 1, max: 24, default: 12, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          slot: 'interval', when: { followTonality: ['off'] },
          mapping: { min: 12, equilibrium: 12, max: 7 },
          description: 'One step of a move, in semitones. 12 st is an octave.',
        },
        {
          key: 'degrees', caption: 'Interval', unit: 'deg', type: 'int', control: 'stepped',
          min: 1, max: 14, default: 7, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          slot: 'interval', when: { followTonality: ['on'] },
          mapping: { min: 7, equilibrium: 7, max: 2 },
          description: "One step of a move, in degrees of the Orbiter's scale. 7 deg is an octave in a seven-note scale.",
        },
      ],
    },
  ],

  // The screen's places (module design laws, law 5): Chance the number, Direction and Mode the right rail.
  screen: {
    topLeft: 'chance', topRight: 'sign', bottomRight: 'mode',
    // The sky: how many stars (the moves), and how high they reach.
    crosshairs: [{ x: 'choices', y: 'interval' }],
  },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'random.dsp',
    controls: {
      chance: 'chance', mode: 'mode', choices: 'choices', sign: 'sign', followTonality: 'followTonality',
      semitones: 'semitones', degrees: 'degrees',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
