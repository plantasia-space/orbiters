import { freezeManifest, type ModuleManifest } from '../../../schema';

// The audio player: the Orbiter's track, streamed or decoded and time-stretched. Its renderer is
// host.ts (MODULE_DESIGN_STANDARD.md §4.2): the player is JavaScript and a WebAssembly stretch, so
// there is no .dsp. The transport (play, stop, seek, the loop, warp, the tempo) is the voice's, not
// this module's.
export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.trackPlayer',
  version: '1.0.0',
  domain: 'sound',
  kind: 'instrument',
  plays: 'track',
  type: 'Audio player',
  label: null,

  groups: [
    {
      id: 'speedPitch',
      caption: 'Speed & Pitch',
      inline: true,
      hero: 'speed',
      enums: [
        {
          param: 'stretch',
          toggle: true,
          options: [
            { value: 'tape', icon: 'module-tape', text: 'Tape', caption: 'Tape: pitch follows speed' },
            { value: 'stretch', icon: 'module-stretch', text: 'Stretch', caption: 'Stretch: pitch stays' },
          ],
        },
        {
          param: 'quantize',
          toggle: true,
          enable: true,
          options: [
            { value: 'off', text: 'Quantize', caption: 'Quantize · Off' },
            { value: 'on', text: 'Quantize', caption: 'Quantize · On: semitone steps' },
          ],
        },
      ],
      params: [
        {
          key: 'speed', caption: 'Speed', unit: '%', type: 'float',
          min: -100, max: 400, default: 100, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live',
          // Fills from 100 %, the normal speed, and rests there; 0 % (a stop) and 100 % are ticks it snaps to.
          knob: { origin: 'center', originValue: 100, sweep: 300, detent: 0.024, marks: [0, 100] },
          mapping: { min: 50, equilibrium: 100, max: 200 },
          description: '100 % plays as recorded, 0 % stops, below 0 plays backwards. With warp on it moves the tempo.',
        },
        {
          key: 'stretch', caption: 'Stretch', type: 'enum', default: 'stretch', reactivity: 'live',
          description: 'Tape: pitch follows speed. Stretch: pitch stays while the tempo moves.',
        },
        {
          key: 'quantize', caption: 'Quantize', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Semitone steps: Pitch in Stretch, Speed & pitch in Tape.',
        },
        {
          key: 'pitch', caption: 'Pitch', unit: 'st', type: 'float',
          min: -24, max: 24, default: 0, step: 0.01, precision: 2,
          curve: 'lin', display: 'db', reactivity: 'live',
          knob: { origin: 'center' },
          // In Tape the pitch follows speed alone: the knob's place stays empty, its value is kept.
          slot: 'pitch',
          when: { stretch: ['stretch'] },
          mapping: { min: -12, equilibrium: 0, max: 7 },
          description: 'Transposition with the tempo locked, in semitones (Stretch only).',
        },
      ],
    },
    {
      id: 'character',
      caption: 'Character',
      inline: true,
      enum: {
        param: 'formantKeep',
        toggle: true,
        enable: true,
        options: [
          { value: 'off', text: 'Keep formants', caption: 'Keep formants · Off' },
          { value: 'on', text: 'Keep formants', caption: 'Keep formants · On' },
        ],
      },
      params: [
        {
          key: 'formant', caption: 'Formant', unit: 'st', type: 'float',
          min: -12, max: 12, default: 0, step: 0.01, precision: 2,
          curve: 'lin', display: 'db', reactivity: 'live',
          knob: { origin: 'center' },
          mapping: { min: -5, equilibrium: 0, max: 7 },
          description: 'Moves the vocal and body resonances without moving the pitch.',
        },
        {
          key: 'formantKeep', caption: 'Keep formants', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Keeps the resonances where they were while pitch or tape speed moves.',
        },
        {
          key: 'tonality', caption: 'Tonality', unit: 'Hz', type: 'float',
          min: 1000, max: 16000, default: 8000, step: 1, precision: 0,
          curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 3000, equilibrium: 8000, max: 16000, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Above this frequency the stretch treats the sound as noise rather than tones.',
        },
      ],
    },
    {
      // An instrument has no Dry/wet: its Output is one Level.
      id: 'output',
      caption: 'Output',
      stack: true,
      params: [
        {
          key: 'level', caption: 'Level', unit: 'dB', type: 'float', control: 'knob-s',
          min: -60, max: 6, default: 0, step: 0.5, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live',
          mapping: { min: -12, equilibrium: 0, max: 6 },
          description: 'The player\'s level, for layered instruments.',
        },
      ],
    },
  ],

  // The screen's controls (module design laws, law 5): Speed on the number, Level on the meter,
  // Formant and the Tape / Stretch switch on the right rail, and the plant itself dragged. In Stretch,
  // across for Speed (the ground) and up and down for Pitch (its height). In Tape the two are one:
  // across for Speed & pitch, up and down for Level.
  screen: {
    topLeft: 'speed', bottomLeft: 'level', topRight: 'formant', bottomRight: 'stretch',
    crosshairs: [
      { x: 'speed', y: 'pitch', when: { stretch: ['stretch'] } },
      { x: 'speed', y: 'level', when: { stretch: ['tape'] } },
    ],
  },
  scene: null,
  wetExport: false,

  render: 'host',
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
