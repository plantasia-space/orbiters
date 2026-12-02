import { freezeManifest, type ModuleManifest, type ModuleParam } from '../../../schema';
import { CUSTOM } from './chord';
import { EMPTY, MAX_NOTES, MIN_NOTES, OFFSET_MAX, SHAPES, cellKey, defaultCell } from './shapes';

/**
 * Chord (ps.chord): each played note becomes a chord of up to six notes, from a chord set (a chord for
 * each note of the octave, counted from the Orbiter's root) or built In key on the Orbiter's scale;
 * then inverted, tilted and optionally strummed. Always the Orbiter's tonality: no Follow switch, no own
 * root or scale. SPEC: ps-fe/planning/audio-modules/midi-effects/chord/SPEC.md. Its screen is Keys
 * (screen.ts), where taps edit the set.
 */

/** set0n0 … set11n5: chord j's offset c, in semitones from the played key; −25 = empty. Edited on the screen. */
const CELLS: ModuleParam[] = Array.from({ length: 12 }, (_, j) => Array.from({ length: MAX_NOTES }, (_, c): ModuleParam => ({
  key: cellKey(j, c), caption: `Chord ${j + 1} · Note ${c + 1}`, unit: 'st', type: 'int',
  min: EMPTY, max: OFFSET_MAX, default: defaultCell(j, c), step: 1, precision: 0, curve: 'lin', reactivity: 'live', pattern: true,
  description: `Note ${c + 1} of the chord on the note ${j} semitones above the root, in semitones from the played key; −25 is empty. Tap the keys on the screen.`,
}))).flat();

export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.chord',
  version: '1.0.0',
  domain: 'sound',
  kind: 'midi',
  type: 'Chord',
  label: null,
  // Each chord note is a lane the instrument voices: n lanes in, n × Notes out.
  lanesOut: { param: 'notes' },

  groups: [
    {
      id: 'chord',
      hero: 'notes',
      caption: 'Chord',
      inline: true,
      enums: [
        {
          param: 'source', toggle: true,
          options: [
            { value: 'set', text: 'Set', caption: 'Source · Set: a chord for each note of the octave' },
            { value: 'inKey', text: 'In key', caption: "Source · In key: a shape built on the Orbiter's scale" },
          ],
        },
        {
          param: 'capture', toggle: true, enable: true, when: { source: ['set'] },
          options: [
            { value: 'off', text: 'Capture', caption: 'Capture · off' },
            { value: 'on', text: 'Capture', caption: 'Capture · on: the next chord you hold is stored in the chord being edited' },
          ],
        },
      ],
      params: [
        {
          key: 'source', caption: 'Source', type: 'enum', default: 'set', reactivity: 'live',
          description: "Where the chord comes from: the set (a chord for each note of the octave, counted from the Orbiter's root), or a shape built on the Orbiter's scale.",
        },
        {
          key: 'capture', caption: 'Capture', type: 'enum', default: 'off', reactivity: 'live', ui: true,
          description: 'Armed, the next chord you hold (on the keys or a MIDI keyboard) is stored in the chord being edited, counted from its lowest note. Then it switches off.',
        },
        {
          key: 'chordSet', caption: 'Set', type: 'int', control: 'stepped',
          min: 0, max: CUSTOM, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live', ui: true,
          slot: 'pick', when: { source: ['set'] },
          description: 'The chord set: picking one loads its twelve chords. It reads Custom after an edit on the keys.',
        },
        {
          key: 'shape', caption: 'Shape', type: 'int', control: 'stepped',
          min: 0, max: SHAPES.length - 1, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          slot: 'pick', when: { source: ['inKey'] },
          mapping: { min: 0, equilibrium: 0, max: SHAPES.findIndex((shape) => shape.id === 'ninth') },
          description: "The chord built on each note, by degrees of the Orbiter's scale (with no scale, the played note's major).",
        },
        {
          key: 'notes', caption: 'Notes', type: 'int', control: 'stepped',
          min: MIN_NOTES, max: MAX_NOTES, default: 3, step: 1, precision: 0, curve: 'lin', reactivity: 'structural',
          description: "How many notes each chord plays. Each is a voice of the instrument: past its voices, the instrument's Voices are lowered to fit.",
        },
      ],
    },
    {
      id: 'voicing',
      caption: 'Voicing',
      params: [
        {
          key: 'level', caption: 'Level', unit: '%', type: 'int',
          min: 0, max: 100, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 0, equilibrium: 0, max: 100 },
          description: "The added notes' velocity, as a share of the played note's. At 0 % only the played note sounds.",
        },
        {
          key: 'tilt', caption: 'Tilt', unit: '%', type: 'int', display: 'signed',
          min: -100, max: 100, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          knob: { origin: 'center', detent: 0.015 },
          mapping: { min: -50, equilibrium: 0, max: 50 },
          description: 'Balances the chord: up brightens the top notes and softens the bottom, down the other way.',
        },
        {
          key: 'invert', caption: 'Invert', type: 'int', control: 'stepped', display: 'signed',
          min: -5, max: 5, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -2, equilibrium: 0, max: 2 },
          description: 'Inversions: +1 moves the lowest note up an octave, +2 the two lowest; −1 moves the highest down.',
        },
      ],
    },
    {
      id: 'strum',
      caption: 'Strum',
      inline: true,
      enum: {
        param: 'strumOrder', toggle: true,
        options: [
          { value: 'up', icon: 'module-ord-up', caption: 'Order · Up: the lowest note first' },
          { value: 'down', icon: 'module-ord-down', caption: 'Order · Down: the highest note first' },
        ],
      },
      params: [
        {
          key: 'strumOrder', caption: 'Order', type: 'enum', default: 'up', reactivity: 'live',
          description: 'Which end of the chord the strum starts from.',
        },
        {
          key: 'strum', caption: 'Strum', unit: 'ms', type: 'float',
          min: 1, max: 500, default: 1, step: 1, precision: 0, curve: 'log', reactivity: 'live',
          mapping: { min: 1, equilibrium: 1, max: 120, curveHigh: 'log' },
          description: 'The time between two chord notes. At the bottom, 0 ms: the whole chord at once. Every note ends with the key.',
        },
      ],
    },
    {
      id: 'set',
      caption: 'Set',
      onScreen: true,
      params: [
        {
          key: 'editChord', caption: 'Editing', type: 'int', min: 0, max: 11, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', pattern: true, ui: true,
          description: 'The chord of the set being edited, by semitones above the root. Tap its cell on the screen.',
        },
        {
          key: 'octave', caption: 'Octave', type: 'int', min: -4, max: 4, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', ui: true,
          description: 'Moves the keys an octave down or up from where they follow the chord, to add a note beyond them. Tap the arrows under the keys. Picking another chord brings them back; while a note plays they follow it.',
        },
        ...CELLS,
      ],
    },
  ],

  // The number counts the notes that sound (a reading); Level is the meter, Strum and Tilt the right
  // rail's ladders. The cells and keys are played on the screen (screen.ts).
  screen: { bottomLeft: 'level', topRight: 'strum', bottomRight: 'tilt' },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'chord.dsp',
    controls: {
      source: 'source', shape: 'shape', level: 'level', tilt: 'tilt', invert: 'invert', strum: 'strum', strumOrder: 'strumOrder',
      ...Object.fromEntries(CELLS.map((param) => [param.key, param.key])),
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
