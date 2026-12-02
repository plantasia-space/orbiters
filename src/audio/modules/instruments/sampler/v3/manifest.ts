import { freezeManifest, type ModuleEnumOption, type ModuleManifest } from '../../../schema';
import { envelopeCurves } from '../../synthEnvelope';
import { lfoGroup } from '../../../sections';
import { lfoSource, matrixGroup, matrixKeys, type MatrixTarget } from '../../matrix';

// Sampler — spec: ps-fe/planning/audio-modules/instruments/sampler/SPEC.md.
// A real instrument under the keys, from a sample library: where in each zone to play (start, end,
// loop), a tune, the amp envelope, one LFO and the modulation matrix (the instruments standard §3.3).
// No filter: a Filters module after it
// shapes every voice at once for the cost of one. Its header shows its real type only.

/** The first library's first instrument: what a fresh Sampler plays. */
export const DEFAULT_INSTRUMENT = 'builtin:vcsl/kawai-grand';

const AMP_CURVES = envelopeCurves('', 'The amp envelope\'s');

const OFF_ON = (caption: string, offNote: string, onNote: string, na?: ModuleEnumOption['na']) => ({
  toggle: true, enable: true,
  options: [
    { value: 'off', text: caption, caption: `${caption} · off: ${offNote}`, ...(na ? { na } : {}) },
    { value: 'on', text: caption, caption: `${caption} · on: ${onNote}`, ...(na ? { na } : {}) },
  ] satisfies ModuleEnumOption[],
}) as const;

/** A time in ms on its log travel: the amp envelope's stages. */
const time = (key: string, caption: string, max: number, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: 'ms', type: 'float', min: 1, max, default: dflt, step: 1, precision: 0, curve: 'exp', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max, curveLow: 'exp', curveHigh: 'exp' }, description,
}) as const;

/** A 0 … 100 % amount, one decimal. */
const place = (key: string, caption: string, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: '%', type: 'float', min: 0, max: 100, default: dflt, step: 0.1, precision: 1, curve: 'lin', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max }, description,
}) as const;

/** A 0 … 100 % amount, whole. */
const percent = (key: string, caption: string, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: '%', type: 'float', min: 0, max: 100, default: dflt, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max }, description,
}) as const;

/** The matrix's rows. Level and the LFO's row come in when their knob is touched, or once they have an amount. */
const PITCH: MatrixTarget = { value: 'pitch', name: 'Pitch', short: 'Pitch', scale: 'pitch', moves: 'the pitch', always: true };
const LEVEL: MatrixTarget = { value: 'level', name: 'Level', short: 'Level', scale: 'percent', moves: 'the note\'s level', of: 'level' };
const VIBRATO: MatrixTarget = { value: 'vibrato', name: 'Vibrato', short: 'Vibrato', scale: 'vibrato', moves: 'the vibrato\'s depth (a 5.5 Hz sine)', rest: { wheel: 50 } };
const LFO_ROW: MatrixTarget = { value: 'lfo', name: 'LFO', short: 'LFO', scale: 'percent', moves: 'the LFO\'s Amount', of: 'lfoAmount', wide: true };
const MATRIX = matrixGroup({
  modulation: { sources: [lfoSource('lfo', 'LFO', 'lfo')], targets: [PITCH, LEVEL] },
  midi: [PITCH, LEVEL, VIBRATO, LFO_ROW],
});

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.sampler',
  version: '3.1.0',
  domain: 'sound',
  kind: 'instrument',
  type: 'Sampler',
  plays: 'notes',

  assets: [
    { key: 'instrument', kind: 'sampleInstrument', caption: 'Instrument', default: DEFAULT_INSTRUMENT },
  ],

  groups: [
    {
      id: 'sample',
      caption: 'Sample',
      enums: [
        { param: 'oneShot', ...OFF_ON('One-shot', 'the note-off ends the note', 'every strike plays to End') },
        { param: 'loop', ...OFF_ON('Loop', 'the note ends at End', 'the read turns back to Loop start', { param: 'oneShot', values: ['on'], note: 'ignored while One-shot is on' }) },
      ],
      params: [
        {
          key: 'oneShot', caption: 'One-shot', type: 'enum', default: 'off', reactivity: 'live',
          description: 'On: every strike plays to End whatever the note-off does (drums).',
        },
        {
          key: 'loop', caption: 'Loop', type: 'enum', default: 'off', reactivity: 'live',
          description: 'On: when the read reaches End it turns back to Loop start, and keeps looping through the release.',
        },
        place('start', 'Start', 0, { min: 5, max: 50 }, 'Where a strike starts reading, in % of each zone. Acts from the next note.'),
        place('end', 'End', 100, { min: 70, max: 20 }, 'Where the read stops, or turns back with Loop on, in % of each zone.'),
        {
          ...place('loopStart', 'Loop start', 50, { min: 30, max: 90 }, 'Where the loop turns back to, in % of Start … End.'),
          na: { param: 'loop', values: ['off'], note: 'only while Loop is on' },
        },
        {
          key: 'transpose', caption: 'Transpose', unit: 'st', type: 'int', control: 'stepped', min: -24, max: 24, default: 0,
          step: 1, precision: 0, curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -12, equilibrium: 0, max: 12 },
          description: 'Moves the pitch of every zone in semitones; the key map stays where it is.',
        },
        {
          key: 'fine', caption: 'Fine', unit: 'ct', type: 'float', min: -100, max: 100, default: 0, step: 1, precision: 0,
          curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -20, equilibrium: 0, max: 20 },
          description: 'Fine tuning, in cents.',
        },
      ],
    },
    {
      id: 'amp',
      caption: 'Amp',
      envelope: { stages: ['attack', 'decay', 'sustain', 'release'], curves: AMP_CURVES.keys },
      params: [
        time('attack', 'Attack', 5000, 1, { min: 1, max: 1200 }, 'Time to full level after a note on. 1 ms keeps the sample\'s own attack.'),
        time('decay', 'Decay', 5000, 300, { min: 80, max: 2000 }, 'Time from full level down to the sustain level.'),
        place('sustain', 'Sustain', 100, { min: 60, max: 0 }, 'The level held while the note is down. 100 % plays the sample as recorded.'),
        time('release', 'Release', 10000, 200, { min: 40, max: 4000 }, 'Time to silence after a note off.'),
        ...AMP_CURVES.params,
        percent('velocity', 'Velocity', 100, { min: 50, max: 0 }, 'How much a note\'s velocity moves its level. At 0 every note is full. The velocity layer follows the note whatever this says.'),
        {
          key: 'level', caption: 'Level', unit: 'dB', type: 'float', min: -60, max: 6, default: 0, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live', mapping: { min: -12, equilibrium: 0, max: 4 },
          description: 'How loud the instrument plays.',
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
        { param: 'legato', ...OFF_ON('Legato', 'every note strikes', 'a note played over a held one bends the sample there, no new strike') },
      ],
      params: [
        {
          key: 'mono', caption: 'Mono', type: 'enum', default: 'off', reactivity: 'live',
          description: 'One note at a time: a new note takes over, and letting it go returns to the one still held.',
        },
        {
          key: 'legato', caption: 'Legato', type: 'enum', default: 'off', reactivity: 'live',
          description: 'With Mono, a note played over a held one keeps the sample playing and only moves its pitch.',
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

  // No rails (the zone is the plot, Start, End and Loop its handles): Transpose and Fine above it,
  // Level and Loop under it. A tap on a zone's node plays it.
  screen: { rows: true, topLeft: 'transpose', topRight: 'fine', bottomLeft: 'level', bottomRight: 'loop' },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'sampler.dsp',
    // Every parameter is a control of the same name, but polyphony, mono and legato: the allocator's.
    controls: Object.fromEntries([
      'oneShot', 'loop', 'start', 'end', 'loopStart', 'transpose', 'fine',
      'attack', 'decay', 'sustain', 'release', ...AMP_CURVES.keys, 'velocity', 'level',
      'lfoInput', 'lfoOn', 'lfoAmount', ...matrixKeys(MATRIX), 'glide',
    ].map((key) => [key, key])),
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
