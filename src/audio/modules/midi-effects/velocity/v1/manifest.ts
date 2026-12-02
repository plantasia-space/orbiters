import { freezeManifest, type ModuleManifest } from '../../../schema';

/**
 * Velocity (ps.velocity): reshapes each note's velocity through a curve, from an input window to an
 * output range, with an optional random spread every peer draws alike. SPEC:
 * ps-fe/planning/audio-modules/midi-effects/velocity/SPEC.md. Its screen is the in → out plot
 * (screen.ts), with the window and the range as handles.
 */
export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.velocity',
  version: '1.0.0',
  domain: 'sound',
  kind: 'midi',
  type: 'Velocity',
  label: null,

  groups: [
    {
      id: 'curve',
      hero: 'drive',
      caption: 'Curve',
      params: [
        {
          key: 'drive', caption: 'Drive', unit: '%', type: 'int', display: 'signed',
          min: -100, max: 100, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          knob: { origin: 'center', detent: 0.02 }, mapping: { min: -50, equilibrium: 0, max: 60 },
          description: 'Up: soft notes come out louder. Down: loud notes come out softer.',
        },
        {
          key: 'compand', caption: 'Compand', unit: '%', type: 'int', display: 'signed',
          min: -100, max: 100, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          knob: { origin: 'center', detent: 0.02 }, mapping: { min: -60, equilibrium: 0, max: 50 },
          description: 'Up: quiet notes quieter and loud ones louder. Down: every note towards the middle.',
        },
        {
          key: 'random', caption: 'Random', type: 'int',
          min: 0, max: 64, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 0, equilibrium: 0, max: 24 },
          description: 'Moves each note up or down by up to this much, the same on every peer in a room.',
        },
      ],
    },
    {
      id: 'in',
      caption: 'In',
      enum: {
        param: 'mode',
        options: [
          { value: 'clip', text: 'Clip', caption: 'Clip · a velocity outside the window is pinned to its edge' },
          { value: 'gate', text: 'Gate', caption: 'Gate · a note outside the window is not played' },
          { value: 'fixed', text: 'Fixed', caption: 'Fixed · every note plays at Fixed' },
        ],
      },
      params: [
        {
          key: 'mode', caption: 'Mode', type: 'enum', default: 'clip', reactivity: 'live',
          description: 'What a velocity outside the window does: pinned to its edge, not played, or every note at Fixed.',
        },
        {
          key: 'lowest', caption: 'Lowest', type: 'int', control: 'box',
          min: 1, max: 127, default: 1, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 1, equilibrium: 1, max: 40 },
          description: 'The softest velocity the curve reads.',
        },
        {
          key: 'range', caption: 'Range', type: 'int', control: 'box',
          min: 0, max: 126, default: 126, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 126, equilibrium: 126, max: 60 },
          description: 'How far above Lowest the window reaches (up to 127).',
        },
        {
          key: 'fixed', caption: 'Fixed', type: 'int', control: 'box',
          min: 1, max: 127, default: 100, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          na: { param: 'mode', values: ['clip', 'gate'], note: 'only in Fixed mode' },
          mapping: { min: 64, equilibrium: 100, max: 127 },
          description: 'The velocity every note plays at, in Fixed mode.',
        },
      ],
    },
    {
      id: 'out',
      caption: 'Out',
      stack: true,
      params: [
        {
          key: 'outHigh', caption: 'Out high', type: 'int', control: 'box',
          min: 1, max: 127, default: 127, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 80, equilibrium: 127, max: 127 },
          description: 'What the top of the window comes out as.',
        },
        {
          key: 'outLow', caption: 'Out low', type: 'int', control: 'box',
          min: 1, max: 127, default: 1, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 1, equilibrium: 1, max: 60 },
          description: 'What the bottom of the window comes out as. Above Out high, the curve turns over: loud in, soft out.',
        },
      ],
    },
  ],

  // No rails (the plot is the value): Mode and Random are the label row's captions, the bottom row stays
  // a reading; the crosshair bends the curve, Compand across and Drive up. The handles keep the window
  // and the output range.
  screen: { rows: true, topLeft: 'mode', topRight: 'random', crosshairs: [{ x: 'compand', y: 'drive' }] },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'velocity.dsp',
    controls: {
      drive: 'drive', compand: 'compand', random: 'random', mode: 'mode', lowest: 'lowest', range: 'range', fixed: 'fixed',
      outLow: 'outLow', outHigh: 'outHigh',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
