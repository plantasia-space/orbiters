import { freezeManifest, type ModuleManifest } from '../../../schema';

/**
 * MIDI Monitor (ps.midiMonitor): shows what reaches its place in a rack and changes nothing. Notes,
 * controllers, bend and pressure pass through it bit-exact, so two of them around an effect show
 * before and after. View chooses its screen (Keys, the keyboard with the chord, bend and mod; or Log,
 * every message with where it came from); Freeze stops the screen. Both are display only: nothing
 * they hold reaches a note. SPEC: ps-fe/planning/audio-modules/midi-effects/midiMonitor/SPEC.md.
 */
export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.midiMonitor',
  version: '1.0.0',
  domain: 'sound',
  kind: 'midi',
  type: 'MIDI monitor',
  label: null,

  groups: [
    {
      id: 'view',
      caption: 'View',
      // 11 px of padding each side of the 52 px pads: the group's content box must be 52 wide, so 74.
      width: 74,
      enums: [
        {
          param: 'view', toggle: true, big: true,
          options: [
            { value: 'keys', text: 'Keys', caption: 'View · Keys: the keyboard, the chord, bend and mod wheel' },
            { value: 'log', text: 'Log', caption: 'View · Log: every note, controller, bend and pressure message, with its source' },
          ],
        },
        {
          param: 'freeze', toggle: true, enable: true, big: true,
          options: [
            { value: 'off', text: 'Freeze', caption: 'Freeze · off' },
            { value: 'on', text: 'Freeze', caption: 'Freeze · on: the screen stops where it is, in both views; messages keep passing' },
          ],
        },
      ],
      params: [
        {
          key: 'view', caption: 'View', type: 'enum', default: 'keys', reactivity: 'live',
          description: 'What the screen shows: Keys (the keyboard with the held notes, the chord, bend and mod wheel) or Log (every message that reaches it, with where it came from).',
        },
        {
          key: 'freeze', caption: 'Freeze', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Stops the screen where it is, in both views. Messages keep passing; turned off, the screen catches up.',
        },
      ],
    },
    {
      id: 'keys',
      caption: 'Keys',
      onScreen: true,
      params: [
        {
          key: 'octave', caption: 'Octave', type: 'int', min: -4, max: 4, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', ui: true,
          description: 'Moves the keys an octave down or up from where they follow the notes. Tap the arrows under the keys.',
        },
      ],
    },
  ],

  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'midiMonitor.dsp',
    controls: { view: 'view', freeze: 'freeze' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
