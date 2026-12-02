import { freezeManifest, type ModuleManifest } from '../../../schema';

const OFF_ON = (caption: string, offNote: string, onNote: string) => ({
  toggle: true, enable: true,
  options: [
    { value: 'off', text: caption, caption: `${caption} · off: ${offNote}` },
    { value: 'on', text: caption, caption: `${caption} · on: ${onNote}` },
  ],
}) as const;

/**
 * Test only: the smallest `notes` instrument, a saw per note voice. It proves the note path end to
 * end and is in no catalogue; a development build offers it behind `?noteModules=1` (devNoteModules.ts).
 */
export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'test.notes.instrument',
  version: '1.1.0',
  domain: 'sound',
  kind: 'instrument',
  type: 'Test synth',
  label: null,
  plays: 'notes',

  groups: [
    {
      id: 'envelope',
      caption: 'Envelope',
      params: [
        {
          key: 'attack', caption: 'Attack', unit: 'ms', type: 'float',
          min: 1, max: 5000, default: 5, step: 1, precision: 0,
          curve: 'exp', display: null, reactivity: 'live',
          description: 'Time to full level after a note on.',
        },
        {
          key: 'decay', caption: 'Decay', unit: 'ms', type: 'float',
          min: 1, max: 5000, default: 100, step: 1, precision: 0,
          curve: 'exp', display: null, reactivity: 'live',
          description: 'Time from full level down to the sustain level.',
        },
        {
          key: 'sustain', caption: 'Sustain', unit: '%', type: 'float',
          min: 0, max: 100, default: 70, step: 0.1, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          description: 'The level held while the note is down.',
        },
        {
          key: 'release', caption: 'Release', unit: 'ms', type: 'float',
          min: 1, max: 10000, default: 200, step: 1, precision: 0,
          curve: 'exp', display: null, reactivity: 'live',
          description: 'Time to silence after a note off.',
        },
        {
          key: 'velocity', caption: 'Velocity', unit: '%', type: 'float',
          min: 0, max: 100, default: 100, step: 1, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          description: 'How much a note\'s velocity moves its level. At 0 every note is full.',
        },
      ],
    },
    {
      id: 'voice',
      caption: 'Voice',
      enums: [
        { param: 'mono', ...OFF_ON('Mono', 'every note sounds', 'one note at a time, the newest') },
        { param: 'legato', ...OFF_ON('Legato', 'every note strikes', 'a note played over a held one slides there, no new strike') },
      ],
      params: [
        {
          key: 'polyphony', caption: 'Polyphony', unit: null, type: 'int', control: 'box',
          min: 1, max: 16, default: 8, step: 1, precision: 0,
          curve: 'lin', display: null, reactivity: 'structural',
          description: 'How many notes can sound at once.',
        },
        {
          key: 'mono', caption: 'Mono', type: 'enum', default: 'off', reactivity: 'live',
          description: 'One note at a time: a new note takes over, and letting it go returns to the one still held.',
        },
        {
          key: 'legato', caption: 'Legato', type: 'enum', default: 'off', reactivity: 'live',
          description: 'With Mono, a note played over a held one keeps the envelope going and glides to it.',
        },
        {
          key: 'glide', caption: 'Glide', unit: 'ms', type: 'float',
          min: 0, max: 2000, default: 0, step: 1, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          description: 'How long a legato note takes to slide to its pitch. 0 jumps.',
        },
        {
          key: 'level', caption: 'Level', unit: 'dB', type: 'float',
          min: -60, max: 6, default: 0, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live',
          description: 'Output level.',
        },
      ],
    },
  ],

  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'noteTest.dsp',
    controls: {
      attack: 'attack', decay: 'decay', sustain: 'sustain', release: 'release', velocity: 'velocity', glide: 'glide', level: 'level',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
