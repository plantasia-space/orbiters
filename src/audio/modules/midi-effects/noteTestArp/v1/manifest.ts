import { freezeManifest, type ModuleManifest } from '../../../schema';

/**
 * Test only: an arpeggiator that keeps no state, so every peer in a room plays the same steps. It is
 * in no catalogue; a development build offers it behind `?noteModules=1` (devNoteModules.ts).
 */
export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'test.notes.arp',
  version: '1.0.0',
  domain: 'sound',
  kind: 'generator',
  type: 'Test arpeggiator',
  label: null,

  groups: [
    {
      id: 'steps',
      caption: 'Steps',
      params: [
        {
          key: 'rate', caption: 'Steps per beat', unit: null, type: 'int', control: 'stepped',
          min: 1, max: 8, default: 4, step: 1, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          description: 'How many steps each beat has.',
        },
        {
          key: 'mode', caption: 'Order', unit: null, type: 'int', control: 'stepped',
          min: 0, max: 2, default: 0, step: 1, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          description: '0 up, 1 down, 2 random (the same draw on every peer of a room).',
        },
      ],
    },
  ],

  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'noteTestArp.dsp',
    controls: { rate: 'rate', mode: 'mode' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
