import { freezeManifest, type ModuleManifest } from '../../../schema';

/**
 * Pitch (ps.pitch): moves each note by semitones, or by degrees of the Orbiter's tonality, then keeps
 * it inside a note range. SPEC: ps-fe/planning/audio-modules/midi-effects/pitch/SPEC.md; its screen
 * is the Stairs (screen.ts).
 */
export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.pitch',
  version: '1.0.0',
  domain: 'sound',
  kind: 'midi',
  type: 'Pitch',
  label: null,

  groups: [
    {
      id: 'pitch',
      hero: 'semitones',
      caption: 'Pitch',
      inline: true,
      enum: {
        param: 'unit',
        options: [
          { value: 'semitones', text: 'st', caption: 'Semitones' },
          { value: 'degrees', text: 'deg', caption: "Degrees of the Orbiter's scale" },
        ],
      },
      params: [
        {
          key: 'unit', caption: 'Unit', type: 'enum', default: 'semitones', reactivity: 'live',
          description: "Semitones, or degrees of the Orbiter's tonality. Each keeps its own Transpose.",
        },
        {
          key: 'semitones', caption: 'Transpose', unit: 'st', type: 'int', control: 'stepped',
          min: -48, max: 48, default: 0, step: 1, precision: 0, curve: 'lin', display: 'signed', reactivity: 'live',
          knob: { origin: 'center' }, slot: 'shift', when: { unit: ['semitones'] },
          mapping: { min: -12, equilibrium: 0, max: 7 },
          description: 'Moves every note that begins by this many semitones.',
        },
        {
          key: 'degrees', caption: 'Transpose', unit: 'deg', type: 'int', control: 'stepped',
          min: -28, max: 28, default: 0, step: 1, precision: 0, curve: 'lin', display: 'signed', reactivity: 'live',
          knob: { origin: 'center' }, slot: 'shift', when: { unit: ['degrees'] },
          mapping: { min: -7, equilibrium: 0, max: 2 },
          description: "Moves every note that begins by this many degrees of the Orbiter's scale.",
        },
      ],
    },
    {
      id: 'range',
      caption: 'Range',
      enum: {
        param: 'rangeMode',
        options: [
          { value: 'block', text: 'Block', caption: 'Block · a note outside is not played' },
          { value: 'fold', text: 'Fold', caption: 'Fold · by octaves into the range' },
          { value: 'limit', text: 'Limit', caption: 'Limit · to the nearer edge' },
        ],
      },
      params: [
        {
          key: 'rangeMode', caption: 'Range mode', type: 'enum', default: 'fold', reactivity: 'live',
          description: 'What a note outside the range does: not played, moved by octaves into it, or pinned to its nearer edge.',
        },
        {
          key: 'lowest', caption: 'Lowest', type: 'int', control: 'box', display: 'note',
          min: 0, max: 127, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 24, equilibrium: 0, max: 48 },
          description: 'The lowest note let out (C3 = 60).',
        },
        {
          key: 'range', caption: 'Range', unit: 'st', type: 'int', control: 'box',
          min: 0, max: 127, default: 127, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 60, equilibrium: 127, max: 24 },
          description: 'How far above Lowest notes may go.',
        },
      ],
    },
  ],

  // The screen's places (module design laws, law 5): the shift the number, Range mode under it, Lowest
  // the right rail's foot (its top, the highest note let out, is the screen's own: Lowest + Range).
  screen: { topLeft: 'shift', bottomLeft: 'rangeMode', bottomRight: 'lowest' },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'pitch.dsp',
    controls: { unit: 'unit', semitones: 'semitones', degrees: 'degrees', rangeMode: 'rangeMode', lowest: 'lowest', range: 'range' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
