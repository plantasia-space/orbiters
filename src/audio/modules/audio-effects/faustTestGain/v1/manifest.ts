import { freezeManifest, type ModuleManifest } from '../../../schema';

/**
 * Throwaway. This module exists to prove the FAUST host and the manifest v2 contract, and is
 * deleted once the first real module has taken its place. It is deliberately in no catalogue: the
 * harness reaches it directly, so nothing user-facing can select it.
 */
export const MODULE_MANIFEST = freezeManifest({
  id: 'faust.testgain',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Gain',
  label: null,

  groups: [
    {
      id: 'level',
      caption: 'Level',
      params: [
        {
          key: 'gain',
          caption: 'Gain',
          unit: 'x',
          type: 'float',
          min: 0, max: 2, default: 1,
          step: 0.001, precision: 2,
          curve: 'lin',
          display: null,
          reactivity: 'live',
          mapping: { min: 0.5, equilibrium: 1, max: 2 },
          description: 'Linear gain, smoothed in the .dsp by si.smoo.',
        },
      ],
    },
  ],

  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'faustTestGain.dsp',
    controls: { gain: 'gain' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
