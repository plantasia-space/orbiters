import { freezeManifest, type ModuleEnumOption, type ModuleManifest } from '../../../schema';
import { envelopeCurves } from '../../synthEnvelope';
import { matrixGroup, matrixKeys, type MatrixTarget } from '../../matrix';

// Pitched Percussion — spec: ps-fe/planning/audio-modules/instruments/pitchedPercussion/SPEC.md.
// A mallet strikes a modal body (twelve modes a voice) and a two-operator FM pair rings beside it,
// mixed by one knob. The defaults are the plainest struck voice: a marimba at its natural length,
// struck in the middle with a medium mallet, FM off.

/** The bodies, in the .dsp's order (ps_modal.lib's tables). */
export const BODIES = Object.freeze([
  { value: 'marimba', name: 'Marimba' },
  { value: 'vibraphone', name: 'Vibraphone' },
  { value: 'glockenspiel', name: 'Glockenspiel' },
  { value: 'kalimba', name: 'Kalimba' },
  { value: 'tubular', name: 'Tubular bells' },
  { value: 'bowl', name: 'Bowl' },
] as const);
export type BodyId = (typeof BODIES)[number]['value'];

/** The classic bell ratios, as rim marks on Ratio. */
export const FM_RATIO_MARKS = Object.freeze([1.4, 2, 3.5, 7.11]);

const OFF_ON = (caption: string, offNote: string, onNote: string) => ({
  toggle: true, enable: true,
  options: [
    { value: 'off', text: caption, caption: `${caption} · off: ${offNote}` },
    { value: 'on', text: caption, caption: `${caption} · on: ${onNote}` },
  ] satisfies ModuleEnumOption[],
}) as const;

/** A time in ms on its log travel. */
const time = (key: string, caption: string, min: number, max: number, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: 'ms', type: 'float', min, max, default: dflt, step: 1, precision: 0, curve: 'exp', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max, curveLow: 'exp', curveHigh: 'exp' }, description,
}) as const;

/** A 0 … 100 % amount. */
const percent = (key: string, caption: string, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: '%', type: 'float', min: 0, max: 100, default: dflt, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max }, description,
}) as const;

const AMP_CURVES = envelopeCurves('', 'The amp envelope\'s');

/**
 * The matrix's rows (the instruments standard §3.3): what it opens with, then the controls that bring
 * their row in when touched. No modulator of its own, so the MIDI tab only. A struck voice reads
 * Hardness, Position and Mix at the strike, as it reads their knobs.
 */
const MATRIX = matrixGroup({
  midi: [
    { value: 'pitch', name: 'Pitch', short: 'Pitch', scale: 'pitch', moves: 'the pitch', always: true },
    { value: 'hardness', name: 'Hardness', short: 'Hard', scale: 'percent', moves: 'the mallet\'s hardness', of: 'hardness', always: true },
    { value: 'level', name: 'Level', short: 'Level', scale: 'percent', moves: 'the note\'s level', of: 'level' },
    { value: 'index', name: 'FM index', short: 'Index', scale: 'percent', moves: 'the FM\'s brightness at the strike', of: 'fmIndex' },
    { value: 'position', name: 'Position', short: 'Pos', scale: 'percent', moves: 'where the strike lands', of: 'position' },
    { value: 'damping', name: 'Damping', short: 'Damp', scale: 'percent', moves: 'the upper modes\' damping', of: 'damping' },
    { value: 'mix', name: 'Mix', short: 'Mix', scale: 'percent', moves: 'the mix of body and FM', of: 'mix' },
    { value: 'vibrato', name: 'Vibrato', short: 'Vibrato', scale: 'vibrato', moves: 'the vibrato\'s depth (a 5.5 Hz sine)', rest: { wheel: 50 } },
  ] satisfies MatrixTarget[],
});

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.pitchedPercussion',
  version: '2.0.0',
  domain: 'sound',
  kind: 'instrument',
  type: 'Pitched percussion',
  label: null,
  plays: 'notes',

  groups: [
    {
      id: 'body',
      caption: 'Body',
      // The body menu in the title row, text only.
      inline: true,
      enums: [
        {
          param: 'body', menu: true,
          options: BODIES.map((body) => ({ value: body.value, text: body.name, name: body.name, caption: `Body · ${body.name} (from the next strike)` })),
        },
      ],
      params: [
        {
          key: 'body', caption: 'Body', type: 'enum', default: 'marimba', reactivity: 'live', mappable: false,
          description: 'What the mallet strikes. A new body takes over from the next strike: a ringing note keeps the body it was struck on.',
        },
        {
          key: 'ring', caption: 'Ring', unit: '%', type: 'float', min: 10, max: 400, default: 100, step: 1, precision: 0,
          curve: 'exp', reactivity: 'live', mapping: { min: 40, equilibrium: 100, max: 300, curveLow: 'exp', curveHigh: 'exp' },
          description: 'How long the body rings, against its natural length (100 %). Lower is a dead, muted hit; higher a long tail.',
        },
        percent('position', 'Position', 0, { min: 0, max: 70 }, 'Where the strike lands: 0 is the centre (the fundamental), 100 % the edge (more upper modes, hollower).'),
        {
          key: 'stretch', caption: 'Stretch', unit: '%', type: 'float', min: -50, max: 50, default: 0, step: 1, precision: 0,
          curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center' }, mapping: { min: -25, equilibrium: 0, max: 30 },
          description: 'Moves every mode toward the key (−, rounder, nearer harmonic) or away from it (+, more metallic).',
        },
        percent('damping', 'Damping', 50, { min: 20, max: 90 }, 'How much faster the upper modes die than the fundamental. 50 % is the body as it is; at 100 % only the fundamental rings on.'),
      ],
    },
    {
      id: 'mallet',
      caption: 'Mallet',
      params: [
        percent('hardness', 'Hardness', 50, { min: 25, max: 90 }, 'The mallet\'s contact time: 4 ms soft (yarn) to 0.1 ms hard (brass). A harder strike reaches higher modes.'),
      ],
    },
    {
      id: 'fm',
      caption: 'FM',
      params: [
        percent('mix', 'Mix', 0, { min: 0, max: 60 }, 'Body to FM, equal power. At 0 only the body sounds.'),
        {
          key: 'fmRatio', caption: 'Ratio', unit: null, type: 'float', min: 0.5, max: 12, default: 3.5, step: 0.01, precision: 2,
          curve: 'exp', reactivity: 'live', knob: { marks: FM_RATIO_MARKS, detent: 0.015 },
          mapping: { min: 2, equilibrium: 3.5, max: 7, curveLow: 'exp', curveHigh: 'exp' },
          description: 'The modulator against the carrier. Whole numbers are harmonic; 1.40, 3.50 and 7.11 are the classic bells.',
        },
        {
          key: 'fmIndex', caption: 'Index', unit: null, type: 'float', min: 0, max: 10, default: 3, step: 0.01, precision: 2,
          curve: 'lin', reactivity: 'live', mapping: { min: 1, equilibrium: 3, max: 7, curveLow: 'lin', curveHigh: 'exp' },
          description: 'How bright the FM strike is: the modulation\'s depth at the strike.',
        },
        time('fmSweep', 'Sweep', 5, 5000, 400, { min: 80, max: 2500 }, 'How fast the FM\'s brightness falls after the strike: short is a clang, then a pure tone; long stays bright.'),
      ],
    },
    {
      id: 'amp',
      caption: 'Amp',
      fold: true,
      envelope: { stages: ['attack', 'decay', 'sustain', 'release'], curves: AMP_CURVES.keys },
      params: [
        time('attack', 'Attack', 1, 5000, 1, { min: 1, max: 400 }, 'Time to full level after the strike. At 1 ms the strike is the mallet\'s; longer swells in.'),
        time('decay', 'Decay', 1, 5000, 300, { min: 80, max: 2000 }, 'Time from full level down to the sustain level. Silent at a sustain of 100 %.'),
        {
          ...percent('sustain', 'Sustain', 100, { min: 60, max: 0 }, 'The level held while the key is down. At 100 % the body\'s own decay is the only one.'),
          step: 0.1, precision: 1,
        },
        time('release', 'Release', 1, 10000, 4000, { min: 150, max: 8000 }, 'What letting the key go does: the body rings on this long, then is damped. Short is a damper.'),
        ...AMP_CURVES.params,
        percent('velocity', 'Velocity', 100, { min: 50, max: 0 }, 'How much a note\'s velocity moves its level. At 0 every note is full.'),
        {
          key: 'level', caption: 'Level', unit: 'dB', type: 'float', min: -60, max: 6, default: 0, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live', mapping: { min: -12, equilibrium: 0, max: 4 },
          description: 'How loud the instrument plays.',
        },
      ],
    },
    MATRIX,
    {
      id: 'voice',
      caption: 'Voice',
      fold: true,
      // One narrow column: Mono and Legato as buttons, then Glide as a small knob, Voices at the bottom.
      stack: true,
      modeGrid: 1,
      enums: [
        { param: 'mono', ...OFF_ON('Mono', 'chords play', 'one note at a time') },
        { param: 'legato', ...OFF_ON('Legato', 'every note strikes', 'a joined note re-tunes the ringing body, no new strike') },
      ],
      params: [
        {
          key: 'mono', caption: 'Mono', type: 'enum', default: 'off', reactivity: 'live',
          description: 'One note at a time: a new note takes over, and letting it go returns to the one still held.',
        },
        {
          key: 'legato', caption: 'Legato', type: 'enum', default: 'off', reactivity: 'live',
          description: 'With Mono, a note played over a held one re-tunes the ringing body without a new strike (a bowl\'s bend).',
        },
        {
          key: 'glide', caption: 'Glide', unit: 'ms', type: 'float', min: 0, max: 2000, default: 0, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mapping: { min: 30, equilibrium: 0, max: 400, curveLow: 'lin', curveHigh: 'exp' },
          description: 'How long a legato note takes to slide to its pitch. 0 jumps.',
        },
        {
          key: 'polyphony', caption: 'Voices', unit: null, type: 'int', control: 'box',
          min: 1, max: 16, default: 6, step: 1, precision: 0, curve: 'lin', reactivity: 'structural',
          description: 'How many notes can ring at once.',
        },
      ],
    },
  ],

  // The rails: Ring the number, Level the meter; Body (its list) and Stretch on the right. Over the body,
  // where the mallet lands (Position, across) and how hard it is (Hardness, up). A tap on the body plays it.
  screen: {
    topLeft: 'ring', bottomLeft: 'level', topRight: 'body', bottomRight: 'stretch',
    crosshairs: [{ x: 'position', y: 'hardness' }],
  },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'pitchedPercussion.dsp',
    // Every parameter is a control of the same name, but polyphony, mono and legato: the allocator's.
    controls: Object.fromEntries([
      'body', 'ring', 'position', 'stretch', 'damping', 'hardness', 'mix', 'fmRatio', 'fmIndex', 'fmSweep',
      'attack', 'decay', 'sustain', 'release', ...AMP_CURVES.keys, 'velocity', 'level', ...matrixKeys(MATRIX), 'glide',
    ].map((key) => [key, key])),
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
