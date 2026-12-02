import { outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

// Compressor — spec: ps-fe/planning/audio-modules/audio-effects/compressor/SPEC.md. A linked-stereo
// bus compressor with a soft knee and a side-chain high-pass. Three groups: Detector · Envelope ·
// Output (Makeup before Dry/wet, for parallel compression).

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.compressor',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Compressor',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'detector',
      caption: 'Detector',
      hero: 'threshold',
      params: [
        {
          key: 'threshold', caption: 'Threshold', unit: 'dB', type: 'float',
          min: -60, max: 0, default: -18, step: 0.5, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live',
          // Fills from 0 dB down: more arc, more of the mix touched.
          knob: { origin: 'center', originValue: 0 },
          // At rest, as close to bypass as a threshold goes: 0 dB (with Knee's rest, 0 dB, exact below
          // full scale).
          mapping: { min: -6, equilibrium: 0, max: -36 },
          description: 'Level above which the compressor turns the signal down.',
        },
        {
          key: 'ratio', caption: 'Ratio', unit: ':1', type: 'float',
          // Loads at 1:1: bypass, bit for bit, until Ratio is raised.
          min: 1, max: 20, default: 1, step: 0.1, precision: 1,
          curve: 'exp', display: null, reactivity: 'live',
          mapping: { min: 2, equilibrium: 1, max: 12, curveLow: 'lin', curveHigh: 'exp' },
          description: 'How hard it turns down what goes over the threshold. 1:1 is off.',
        },
        {
          key: 'knee', caption: 'Knee', unit: 'dB', type: 'float',
          min: 0, max: 24, default: 6, step: 0.5, precision: 1,
          curve: 'lin', display: null, reactivity: 'live',
          // At rest a hard corner: the least compression under the threshold.
          mapping: { min: 6, equilibrium: 0, max: 18 },
          description: 'Width of the soft region around the threshold: 0 is a hard corner.',
        },
      ],
    },
    {
      id: 'envelope',
      caption: 'Envelope',
      params: [
        {
          key: 'attack', caption: 'Attack', unit: 'ms', type: 'float',
          min: 0.1, max: 200, default: 12, step: 0.1, precision: 1,
          curve: 'exp', display: null, reactivity: 'live',
          mapping: { min: 1, equilibrium: 12, max: 80, curveLow: 'log', curveHigh: 'exp' },
          description: 'How fast it clamps down once the signal goes over. Slower lets transients through.',
        },
        {
          key: 'release', caption: 'Release', unit: 'ms', type: 'float',
          min: 5, max: 2000, default: 180, step: 1, precision: 0,
          curve: 'exp', display: null, reactivity: 'live',
          mapping: { min: 40, equilibrium: 180, max: 1000, curveLow: 'log', curveHigh: 'exp' },
          description: 'How fast it lets go once the signal falls back. Fast pumps; slow recovers smoothly.',
        },
        {
          key: 'sidechainHp', caption: 'SC high-pass', unit: 'Hz', type: 'float',
          min: 20, max: 500, default: 20, step: 1, precision: 0,
          curve: 'exp', display: null, reactivity: 'live',
          mapping: { min: 60, equilibrium: 20, max: 250, curveLow: 'exp', curveHigh: 'exp' },
          description: 'The detector ignores the lows below it, so a kick doesn\'t duck the whole mix. It never filters the sound. Off at 20 Hz.',
        },
      ],
    },
    outputGroup({
      makeup: { description: 'Gain on the compressed signal, before Dry/wet. Manual: it never follows the reduction.' },
      mix: { description: 'Balance between the dry and the compressed signal: below 100 % is parallel compression.' },
      trim: { description: 'The module\'s output level, dry included.' },
    }),
  ],

  screen: { topLeft: 'ratio', topRight: 'makeup', bottomLeft: 'mix', bottomRight: 'knee', crosshairs: [{ x: 'attack', y: 'release' }] },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'compressor.dsp',
    controls: {
      threshold: 'threshold', ratio: 'ratio', knee: 'knee',
      attack: 'attack', release: 'release', sidechainHp: 'sidechainHp',
      makeup: 'makeup', mix: 'mix', trim: 'trim',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
