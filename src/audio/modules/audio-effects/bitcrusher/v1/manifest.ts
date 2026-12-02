import { outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.bitcrusher',
  version: '1.1.0',                   // 1.1: dB controls converted at block rate (cost)
  domain: 'sound',
  kind: 'effect',
  type: 'Bitcrusher',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'distortion',
      caption: 'Distortion',
      enum: {
        param: 'mode',
        options: [
          { value: 'fold', icon: 'fold', caption: 'Fold' },
          { value: 'clip', icon: 'clip', caption: 'Clip' },
          { value: 'wrap', icon: 'wrap', caption: 'Wrap' },
        ],
      },
      params: [
        {
          key: 'mode', caption: 'Mode', type: 'enum', default: 'clip', reactivity: 'live',
          description: 'What happens to peaks above the clip level: fold back, flat-top, or wrap around.',
        },
        {
          key: 'clipLevel', caption: 'Clip level', unit: 'dB', type: 'float',
          min: -48, max: 0, default: 0, step: 0.01, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live',
          mapping: { min: -12, equilibrium: 0, max: -36 },
          description: 'Threshold the mode acts above. Also the output ceiling.',
        },
        {
          key: 'drive', caption: 'Drive', unit: 'dB', type: 'float',
          min: 0, max: 48, default: 0, step: 0.01, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live',
          mapping: { min: 12, equilibrium: 0, max: 36 },
          description: 'Input gain; more drive, more of the signal crosses the clip level.',
        },
      ],
    },
    {
      id: 'crush',
      hero: 'resolution',
      caption: 'Crush',
      // Resolution, the primary (88 px), over a number box, in one column.
      stack: true,
      params: [
        {
          key: 'resolution', caption: 'Resolution', unit: 'bit', type: 'int', control: 'stepped',
          min: 1, max: 24, default: 24, step: 1, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 8, equilibrium: 24, max: 3, curveLow: 'exp', curveHigh: 'log' },
          description: 'Bit depth. 24 is off; lower is coarser and louder in error.',
        },
        {
          key: 'downsample', caption: 'Downsampling', unit: '×', type: 'int', control: 'box',
          min: 1, max: 100, default: 1, step: 1, precision: 0,
          curve: 'exp', display: null, reactivity: 'live',
          mapping: { min: 4, equilibrium: 1, max: 40, curveLow: 'log', curveHigh: 'exp' },
          description: 'Sample-and-hold factor. 1× is off; pitch and speed never change.',
        },
      ],
    },
    outputGroup({
      mix: { description: 'Balance between the dry and the crushed signal.' },
      trim: { description: 'Output make-up for the level a low clip level or resolution takes away.' },
    }),
  ],

  screen: { rows: true, topLeft: 'mode', topRight: 'drive', bottomLeft: 'resolution', bottomRight: 'downsample' },
  scene: 'grit',
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'bitcrusher.dsp',
    controls: {
      mode: 'mode', clipLevel: 'clipLevel', drive: 'drive',
      resolution: 'resolution', downsample: 'downsample', mix: 'mix', trim: 'trim',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
