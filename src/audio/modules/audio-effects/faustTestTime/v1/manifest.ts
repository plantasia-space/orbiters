import { freezeManifest, type ModuleManifest } from '../../../schema';

/**
 * Throwaway. Proves musical time on the audio thread end to end: a synced tremolo and a click on
 * each step, both from `ps_time.lib`. Deliberately in no catalogue: the harness reaches it directly,
 * so nothing user-facing can select it. Deleted once a real module syncs to the transport.
 */
export const MODULE_MANIFEST = freezeManifest({
  id: 'faust.testtime',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Tremolo',
  label: null,

  groups: [
    {
      id: 'time',
      caption: 'Time',
      enum: {
        param: 'rate',
        options: [
          { value: '1bar', caption: '1 bar' },
          { value: '1/2', caption: '1/2' },
          { value: '1/4', caption: '1/4' },
          { value: '1/8', caption: '1/8' },
          { value: '1/16', caption: '1/16' },
        ],
      },
      params: [
        {
          key: 'rate', caption: 'Rate', type: 'enum', default: '1/4', reactivity: 'live',
          description: 'One tremolo cycle, and one click, per this note value of the transport.',
        },
        {
          key: 'depth', caption: 'Depth', unit: '%', type: 'float',
          min: 0, max: 100, default: 100, step: 1, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 0, equilibrium: 50, max: 100 },
          description: 'How far the tremolo dips between steps.',
        },
        {
          key: 'click', caption: 'Click', unit: 'dB', type: 'float',
          min: -60, max: 0, default: -12, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live',
          mapping: { min: -60, equilibrium: -12, max: 0 },
          description: 'The level of the blip on each step.',
        },
      ],
    },
  ],

  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'faustTestTime.dsp',
    controls: { rate: 'rate', depth: 'depth', click: 'click' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
