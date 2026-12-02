import { freezeManifest, type ModuleManifest } from '../../../schema';

/**
 * Test only: moves every note by whole semitones. It proves a MIDI effect in the chain and is in no
 * catalogue; a development build offers it behind `?noteModules=1` (devNoteModules.ts).
 */
export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'test.notes.transpose',
  version: '1.0.0',
  domain: 'sound',
  kind: 'midi',
  type: 'Test transpose',
  label: null,

  groups: [
    {
      id: 'pitch',
      caption: 'Pitch',
      params: [
        {
          key: 'semitones', caption: 'Transpose', unit: 'st', type: 'int', control: 'stepped',
          min: -48, max: 48, default: 0, step: 1, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          description: 'Moves every note that begins by this many semitones.',
        },
      ],
    },
  ],

  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'noteTestTranspose.dsp',
    controls: { semitones: 'semitones' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
