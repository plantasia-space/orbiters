import { freezeManifest, type ModuleManifest } from '../../../schema';

// Limiter — spec: ps-fe/planning/audio-modules/audio-effects/limiter/SPEC.md. A brickwall peak
// limiter with a fixed look-ahead, linked stereo and an automatic release. One group, the L2's
// controls: Threshold, Ceiling, Release. No Output section: the Ceiling is the output level, and a
// Dry/wet would let unlimited peaks past it (audio effects standard §1).

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.limiter',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Limiter',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'limiter',
      caption: 'Limiter',
      hero: 'threshold',
      // Threshold, Ceiling, Release; the Auto switch in the caption's row, at its right, over Release.
      inline: true,
      enum: {
        param: 'releaseMode', toggle: true,
        options: [
          { value: 'manual', text: 'Manual', caption: 'Release · Manual: Release alone sets how fast it lets go' },
          { value: 'auto', text: 'Auto', caption: 'Release · Auto: a lone peak lets go at Release, a long loud passage lets go more slowly' },
        ],
      },
      params: [
        {
          key: 'threshold', caption: 'Threshold', unit: 'dB', type: 'float',
          min: -24, max: 0, default: -1, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live',
          // At rest on the Ceiling's default: no gain. Both ends pull it down (louder): a little one
          // way, a lot the other.
          mapping: { min: -4, equilibrium: -1, max: -13 },
          description: 'Where limiting starts. Pull it down and everything gets louder by the same amount (Ceiling − Threshold), while the peaks above it are held at the ceiling.',
        },
        {
          key: 'ceiling', caption: 'Ceiling', unit: 'dB', type: 'float',
          min: -12, max: 0, default: -1, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live',
          mapping: { min: -3, equilibrium: -1, max: 0 },
          description: 'The highest peak that comes out, and the output level. No sample passes it; between the samples (dBTP) it holds within a quarter of a dB.',
        },
        {
          key: 'release', caption: 'Release', unit: 'ms', type: 'float',
          min: 1, max: 1000, default: 100, step: 1, precision: 0,
          curve: 'exp', display: null, reactivity: 'live',
          // No off value: rests on the default, faster one way, slower the other.
          mapping: { min: 30, equilibrium: 100, max: 400, curveLow: 'log', curveHigh: 'exp' },
          description: 'How fast it lets go after a peak. Short is louder but can distort low notes; long is cleaner but can pump.',
        },
        {
          key: 'releaseMode', caption: 'Auto', type: 'enum', default: 'auto', reactivity: 'live',
          description: 'Auto lets a lone peak go at Release and holds longer through loud passages, so it neither crackles nor pumps. Manual uses Release alone.',
        },
      ],
    },
  ],

  // Not on a Moon: a Moon plays beside the World, and the look-ahead's constant delay would comb with it.
  bodies: ['world', 'star'],

  screen: { topLeft: 'threshold', bottomLeft: 'ceiling' },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'limiter.dsp',
    controls: {
      threshold: 'threshold', ceiling: 'ceiling', release: 'release', releaseMode: 'releaseMode',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
