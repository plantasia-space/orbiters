import { freezeManifest, type ModuleEnumOption, type ModuleManifest } from '../../../schema';
import { envelopeCurves } from '../../synthEnvelope';
import { lfoGroup } from '../../../sections';
import { lfoSource, matrixGroup, matrixKeys, type MatrixTarget } from '../../matrix';

// Subtractive Synth — spec: ps-fe/planning/audio-modules/instruments/subtractive/SPEC.md.
// The plain synth every Orbiter can start from: one morphing oscillator with a sub and noise, a
// 24 dB ladder low-pass with its own envelope, the amp envelope, one LFO and the modulation matrix
// (the instruments standard §3.3). Its header shows its real type only.


const OFF_ON = (caption: string, offNote: string, onNote: string) => ({
  toggle: true, enable: true,
  options: [
    { value: 'off', text: caption, caption: `${caption} · off: ${offNote}` },
    { value: 'on', text: caption, caption: `${caption} · on: ${onNote}` },
  ] satisfies ModuleEnumOption[],
}) as const;

/** A time in ms on its log travel: the amp's and the filter's ADSR stages. */
const time = (key: string, caption: string, max: number, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: 'ms', type: 'float', min: 1, max, default: dflt, step: 1, precision: 0, curve: 'exp', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max, curveLow: 'exp', curveHigh: 'exp' }, description,
}) as const;

/** A 0 … 100 % amount. */
const percent = (key: string, caption: string, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: '%', type: 'float', min: 0, max: 100, default: dflt, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max }, description,
}) as const;

/** The matrix's rows: what it opens with, then the controls that bring their row in when touched. */
const PITCH: MatrixTarget = { value: 'pitch', name: 'Pitch', short: 'Pitch', scale: 'pitch', moves: 'the pitch', always: true };
const SOUND: readonly MatrixTarget[] = [
  { value: 'wave', name: 'Wave', short: 'Wave', scale: 'percent', moves: 'the oscillator\'s Wave', of: 'wave', always: true },
  { value: 'cutoff', name: 'Cutoff', short: 'Cutoff', scale: 'cutoff', moves: 'the cutoff', of: 'cutoff', always: true },
];
// Level and the LFO's row come in like any other: when their knob is touched, or once they have an amount.
const LEVEL: MatrixTarget = { value: 'level', name: 'Level', short: 'Level', scale: 'percent', moves: 'the note\'s level', of: 'level' };
const MORE: readonly MatrixTarget[] = [
  { value: 'resonance', name: 'Resonance', short: 'Res', scale: 'percent', moves: 'the resonance', of: 'resonance' },
  { value: 'sub', name: 'Sub', short: 'Sub', scale: 'percent', moves: 'the sub\'s level', of: 'sub' },
  { value: 'noise', name: 'Noise', short: 'Noise', scale: 'percent', moves: 'the noise\'s level', of: 'noise' },
];
const VIBRATO: MatrixTarget = { value: 'vibrato', name: 'Vibrato', short: 'Vibrato', scale: 'vibrato', moves: 'the vibrato\'s depth (a 5.5 Hz sine)', rest: { wheel: 50 } };
const LFO_ROW: MatrixTarget = { value: 'lfo', name: 'LFO', short: 'LFO', scale: 'percent', moves: 'the LFO\'s Amount', of: 'lfoAmount', wide: true };
const MATRIX = matrixGroup({
  modulation: { sources: [lfoSource('lfo', 'LFO', 'lfo')], targets: [PITCH, ...SOUND, ...MORE] },
  midi: [PITCH, ...SOUND, LEVEL, ...MORE, VIBRATO, LFO_ROW],
});

const AMP_CURVES = envelopeCurves('', 'The amp envelope\'s');
const FILTER_CURVES = envelopeCurves('f', 'The filter envelope\'s');

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.subtractive',
  version: '3.1.0',
  domain: 'sound',
  kind: 'instrument',
  type: 'Subtractive synth',
  plays: 'notes',

  groups: [
    {
      id: 'osc',
      caption: 'Oscillator',
      params: [
        percent('wave', 'Wave', 0, { min: 25, max: 90 }, 'The oscillator\'s shape: a saw at 0, a square at 50, a narrow pulse at 100.'),
        percent('sub', 'Sub', 0, { min: 30, max: 80 }, 'A square one octave below.'),
        percent('noise', 'Noise', 0, { min: 10, max: 40 }, 'White noise, through the filter and the envelopes with the oscillator.'),
      ],
    },
    {
      id: 'filter',
      caption: 'Filter',
      envelope: { stages: ['fAttack', 'fDecay', 'fSustain', 'fRelease'], curves: FILTER_CURVES.keys },
      params: [
        {
          key: 'cutoff', caption: 'Cutoff', unit: 'Hz', type: 'float', min: 20, max: 20000, default: 20000, step: 1, precision: 0,
          curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 400, equilibrium: 20000, max: 120, curveLow: 'exp', curveHigh: 'log' },
          description: 'Where the 24 dB low-pass starts taking away. Fully open at 20 kHz.',
        },
        percent('resonance', 'Resonance', 0, { min: 40, max: 90 }, 'A peak at the cutoff; the filter sings on its own near 100 %.'),
        {
          key: 'envAmount', caption: 'Envelope', unit: 'oct', type: 'float', min: -5, max: 5, default: 0, step: 0.01, precision: 2,
          curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -2, equilibrium: 0, max: 4 },
          description: 'How far the filter envelope moves the cutoff, up or down, in octaves.',
        },
        time('fAttack', 'Attack', 5000, 2, { min: 1, max: 800 }, 'The filter envelope\'s rise.'),
        time('fDecay', 'Decay', 5000, 400, { min: 80, max: 2500 }, 'The filter envelope\'s fall to its sustain.'),
        percent('fSustain', 'Sustain', 0, { min: 30, max: 80 }, 'Where the filter envelope holds while the note is down.'),
        time('fRelease', 'Release', 10000, 300, { min: 60, max: 3000 }, 'The filter envelope\'s fall after the note ends.'),
        ...FILTER_CURVES.params,
      ],
    },
    {
      id: 'amp',
      caption: 'Amp',
      envelope: { stages: ['attack', 'decay', 'sustain', 'release'], curves: AMP_CURVES.keys },
      params: [
        time('attack', 'Attack', 5000, 5, { min: 1, max: 1200 }, 'Time to full level after a note on.'),
        time('decay', 'Decay', 5000, 300, { min: 80, max: 2000 }, 'Time from full level down to the sustain level.'),
        {
          ...percent('sustain', 'Sustain', 100, { min: 60, max: 0 }, 'The level held while the note is down.'),
          step: 0.1, precision: 1,
        },
        time('release', 'Release', 10000, 200, { min: 40, max: 4000 }, 'Time to silence after a note off.'),
        ...AMP_CURVES.params,
        percent('velocity', 'Velocity', 100, { min: 50, max: 0 }, 'How much a note\'s velocity moves its level. At 0 every note is full.'),
        {
          key: 'level', caption: 'Level', unit: 'dB', type: 'float', min: -60, max: 6, default: 0, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live', mapping: { min: -12, equilibrium: 0, max: 4 },
          description: 'How loud the synth plays.',
        },
      ],
    },
    lfoGroup({ own: [percent('lfoAmount', 'Amount', 100, { min: 0, max: 100 }, 'How much of the LFO gets through to everything it moves, after the LFO\'s own Depth. The matrix can add to it: the mod wheel bringing the LFO in.')], fold: true }),
    MATRIX,
    {
      id: 'voice',
      caption: 'Voice',
      fold: true,
      // One narrow column: Mono and Legato as buttons, then Glide as a small knob, Voices at the bottom.
      stack: true,
      modeGrid: 1,
      enums: [
        { param: 'mono', ...OFF_ON('Mono', 'chords play', 'one note at a time, the newest') },
        { param: 'legato', ...OFF_ON('Legato', 'every note strikes', 'a note played over a held one slides there, no new strike') },
      ],
      params: [
        {
          key: 'mono', caption: 'Mono', type: 'enum', default: 'off', reactivity: 'live',
          description: 'One note at a time: a new note takes over, and letting it go returns to the one still held.',
        },
        {
          key: 'legato', caption: 'Legato', type: 'enum', default: 'off', reactivity: 'live',
          description: 'With Mono, a note played over a held one keeps the envelopes going and glides to it.',
        },
        {
          key: 'glide', caption: 'Glide', unit: 'ms', type: 'float', min: 0, max: 2000, default: 0, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mapping: { min: 30, equilibrium: 0, max: 400, curveLow: 'lin', curveHigh: 'exp' },
          description: 'How long a legato note takes to slide to its pitch. 0 jumps.',
        },
        {
          key: 'polyphony', caption: 'Voices', unit: null, type: 'int', control: 'box',
          min: 1, max: 16, default: 6, step: 1, precision: 0, curve: 'lin', reactivity: 'structural',
          description: 'How many notes can sound at once.',
        },
      ],
    },
  ],

  // No rails (the Sheaf is the plot): Wave and Envelope above it, Release and Level under it; a
  // crosshair over the Sheaf, Cutoff across and Resonance up (the tie follows the cutoff as it sounds).
  screen: {
    rows: true, topLeft: 'wave', topRight: 'envAmount', bottomLeft: 'release', bottomRight: 'level',
    crosshairs: [{ x: 'cutoff', y: 'resonance' }],
  },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'subtractive.dsp',
    // Every parameter is a control of the same name, but polyphony, mono and legato: the allocator's.
    controls: Object.fromEntries([
      'wave', 'sub', 'noise', 'cutoff', 'resonance', 'envAmount', 'fAttack', 'fDecay', 'fSustain', 'fRelease',
      ...FILTER_CURVES.keys, 'attack', 'decay', 'sustain', 'release', ...AMP_CURVES.keys, 'velocity', 'level',
      'lfoInput', 'lfoOn', 'lfoAmount', ...matrixKeys(MATRIX), 'glide',
    ].map((key) => [key, key])),
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
