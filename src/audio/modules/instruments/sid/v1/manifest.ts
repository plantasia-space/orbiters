import { freezeManifest, type ModuleEnumOption, type ModuleManifest, type NotApplicable } from '../../../schema';
import { envelopeCurve, envelopeCurves } from '../../synthEnvelope';
import { lfoGroup } from '../../../sections';
import { lfoSource, matrixGroup, matrixKeys, type MatrixTarget } from '../../matrix';

// 8-bit Synth: the sound of the Commodore 64's SID chip: its four waves and their combinations, ring and sync
// against a partner, the chip's envelope shapes, one filter for the whole instrument (as the chip
// had) with a 6581 or 8580 voicing, the trackers' tricks (the chip arpeggio, the noise hit and the
// pitch drop), then an analog boost after the chip. Loads as a plain square: filter off, boost off.

/** The chip's waves and their combinations, in the .dsp's order. */
export const WAVES = Object.freeze([
  { value: 'triangle', name: 'Triangle', icon: 'module-lfo-tri', sound: 'soft, flute-like' },
  { value: 'saw', name: 'Saw', icon: 'module-lfo-saw-up', sound: 'bright and buzzy' },
  { value: 'pulse', name: 'Pulse', icon: 'module-lfo-square', sound: 'the C64 lead: hollow at 50 %, nasal when narrow' },
  { value: 'noise', name: 'Noise', icon: 'waveform-random', sound: 'the chip\'s noise, higher with the key: drums and wind' },
  { value: 'sawTri', name: 'Saw + Tri', sound: 'a thin, quiet organ buzz' },
  { value: 'pulseTri', name: 'Pulse + Tri', sound: 'the triangle gated by the pulse: hollow, reedy' },
  { value: 'pulseSaw', name: 'Pulse + Saw', sound: 'the saw gated by the pulse: a metallic buzz' },
  { value: 'pulseSawTri', name: 'All three', sound: 'the thinnest combination: a buzzing edge' },
] as const);

/** The chip's filter modes, in the .dsp's order. Off lets the voices round it. */
export const FILTER_MODES = Object.freeze([
  { value: 'off', name: 'Off', sound: 'no filter: the chip as it is' },
  { value: 'lowpass', name: 'LP', sound: 'low-pass: darker as the cutoff falls' },
  { value: 'bandpass', name: 'BP', sound: 'band-pass: a narrow, nasal band' },
  { value: 'highpass', name: 'HP', sound: 'high-pass: thinner as the cutoff rises' },
  { value: 'notch', name: 'Notch', sound: 'notch: a hollow cut at the cutoff' },
] as const);

const OFF_ON = (caption: string, offNote: string, onNote: string, na?: NotApplicable) => ({
  toggle: true, enable: true,
  options: [
    { value: 'off', text: caption, caption: `${caption} · off: ${offNote}` },
    { value: 'on', text: caption, caption: `${caption} · on: ${onNote}`, ...(na ? { na } : {}) },
  ] satisfies ModuleEnumOption[],
}) as const;

/** Only Triangle and Pulse + Tri ring, as on the chip: Ring greys for the other waves. */
const RING_NA: NotApplicable = { param: 'wave', values: ['saw', 'pulse', 'noise', 'sawTri', 'pulseSaw', 'pulseSawTri'], note: 'Only Triangle and Pulse + Tri ring, as on the chip' };

/** A time in ms on its log travel: an envelope's stage. */
const time = (key: string, caption: string, min: number, max: number, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: 'ms', type: 'float', min, max, default: dflt, step: 1, precision: 0, curve: 'exp', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max, curveLow: 'exp', curveHigh: 'exp' }, description,
}) as const;

/** A 0 … 100 % amount. */
const percent = (key: string, caption: string, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: '%', type: 'float', min: 0, max: 100, default: dflt, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max }, description,
}) as const;

/** An arpeggio step's offset, in semitones above the key. */
const step = (key: string, caption: string, mappingMax: number, description: string) => ({
  key, caption, unit: 'st', type: 'int', control: 'stepped', min: 0, max: 24, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
  mapping: { min: 0, equilibrium: 0, max: mappingMax }, description,
}) as const;

const AMP_CURVES = envelopeCurves('', 'The amp envelope\'s');
/** The filter envelope rises and falls back to 0: an AD, so two curves and no release. */
const FILTER_CURVE_KEYS = ['fAttackCurve', 'fDecayCurve'] as const;
const FILTER_CURVE_PARAMS = [
  envelopeCurve(FILTER_CURVE_KEYS[0], 'Attack curve', 'The filter envelope\'s rise: + fast at the start, − slow. 0 is straight.'),
  envelopeCurve(FILTER_CURVE_KEYS[1], 'Decay curve', 'The filter envelope\'s fall back to the cutoff: + fast at the start, − slow. 0 is straight.'),
] as const;

/** The matrix's rows: what it opens with, then the controls that bring their row in when touched. */
const PITCH: MatrixTarget = { value: 'pitch', name: 'Pitch', short: 'Pitch', scale: 'pitch', moves: 'the pitch', always: true };
const WIDTH: MatrixTarget = { value: 'width', name: 'Width', short: 'Width', scale: 'percent', moves: 'the pulse\'s width', of: 'pulseWidth', always: true };
// One filter for every note: only the instrument-wide sources reach it.
const CUTOFF: MatrixTarget = { value: 'cutoff', name: 'Cutoff', short: 'Cutoff', scale: 'cutoff', moves: 'the cutoff', of: 'cutoff', always: true, wide: true };
const INTERVAL: MatrixTarget = { value: 'interval', name: 'Interval', short: 'Intvl', scale: 'pitch', moves: 'the partner\'s interval (the sync sweep)', of: 'interval' };
const BOOST: MatrixTarget = { value: 'boost', name: 'Boost', short: 'Boost', scale: 'percent', moves: 'the analog boost', of: 'boost', wide: true };
const LEVEL: MatrixTarget = { value: 'level', name: 'Level', short: 'Level', scale: 'percent', moves: 'the note\'s level', of: 'level' };
const VIBRATO: MatrixTarget = { value: 'vibrato', name: 'Vibrato', short: 'Vibrato', scale: 'vibrato', moves: 'the vibrato\'s depth (a 5.5 Hz sine)', rest: { wheel: 50 } };
const LFO_ROW: MatrixTarget = { value: 'lfo', name: 'LFO', short: 'LFO', scale: 'percent', moves: 'the LFO\'s Amount', of: 'lfoAmount', wide: true };
const MATRIX = matrixGroup({
  modulation: { sources: [lfoSource('lfo', 'LFO', 'lfo')], targets: [PITCH, WIDTH, CUTOFF, INTERVAL, BOOST] },
  midi: [PITCH, WIDTH, CUTOFF, INTERVAL, BOOST, LEVEL, VIBRATO, LFO_ROW],
});

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.sid',
  version: '1.0.0',
  domain: 'sound',
  kind: 'instrument',
  type: '8-bit synth',
  label: null,
  plays: 'notes',

  groups: [
    {
      id: 'osc',
      caption: 'Oscillator',
      enums: [
        {
          param: 'wave', menu: true,
          // The combined waves have no glyph yet: their name stands in.
          options: WAVES.map((w) => ({ value: w.value, name: w.name, ...('icon' in w ? { icon: w.icon } : { text: w.name }), caption: `Wave · ${w.name}: ${w.sound}` })),
        },
      ],
      params: [
        {
          key: 'wave', caption: 'Wave', type: 'enum', default: 'pulse', reactivity: 'live', mappable: false,
          description: 'The chip\'s wave: Triangle, Saw, Pulse or Noise, or two or three of them combined (the chip\'s buzzy mixes). A change glides.',
        },
        {
          key: 'pulseWidth', caption: 'Width', unit: '%', type: 'float', min: 1, max: 99, default: 50, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 25, equilibrium: 50, max: 8 },
          description: 'The pulse\'s width, in every wave with Pulse: a square at 50 %, thinner and more nasal toward the edges (30 sounds as 70).',
        },
        {
          key: 'octave', caption: 'Octave', unit: null, type: 'int', control: 'stepped', min: -2, max: 2, default: 0, step: 1, precision: 0, curve: 'lin',
          display: 'signed', reactivity: 'live', mapping: { min: -1, equilibrium: 0, max: 1 },
          description: 'The whole instrument up or down by octaves.',
        },
      ],
    },
    {
      id: 'filter',
      caption: 'Filter',
      // The shared filter envelope is an AD: every strike restarts it, and it falls whatever the key does.
      envelope: { stages: ['fAttack', 'fDecay'], curves: FILTER_CURVE_KEYS },
      enums: [
        {
          param: 'filterMode', cols: 5,
          options: FILTER_MODES.map((m) => ({ value: m.value, text: m.name, caption: `Filter · ${m.name}: ${m.sound}` })),
        },
        {
          param: 'chip',
          options: [
            { value: '6581', text: '6581', caption: 'Chip · 6581: the first SID, dirty and dark, its filter distorting' },
            { value: '8580', text: '8580', caption: 'Chip · 8580: the later SID, clean and bright' },
          ],
        },
      ],
      params: [
        {
          key: 'filterMode', caption: 'Mode', type: 'enum', default: 'off', reactivity: 'live', mappable: false,
          description: 'The chip\'s filter, one for every note: off, low-pass, band-pass, high-pass or notch. A change glides.',
        },
        {
          key: 'chip', caption: 'Chip', type: 'enum', default: '6581', reactivity: 'live',
          description: 'Which SID the filter sounds like: the 6581 (dirty, darker, distorting with resonance) or the 8580 (clean).',
        },
        {
          key: 'cutoff', caption: 'Cutoff', unit: 'Hz', type: 'float', min: 30, max: 12000, default: 12000, step: 1, precision: 0,
          curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 1500, equilibrium: 12000, max: 200, curveLow: 'exp', curveHigh: 'log' },
          description: 'Where the filter works, over the chip\'s range (30 Hz – 12 kHz). One filter for every note.',
        },
        percent('resonance', 'Resonance', 0, { min: 40, max: 90 }, 'A peak at the cutoff, up to a whistle. The 6581\'s is weaker and rougher.'),
        {
          key: 'envAmount', caption: 'Envelope', unit: 'oct', type: 'float', min: -5, max: 5, default: 0, step: 0.01, precision: 2,
          curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -2, equilibrium: 0, max: 4 },
          description: 'How far the filter envelope moves the cutoff, up or down, in octaves. Every note restarts it.',
        },
        time('fAttack', 'Attack', 1, 5000, 2, { min: 1, max: 600 }, 'The filter envelope\'s rise. Every note restarts it, for the whole instrument.'),
        time('fDecay', 'Decay', 6, 10000, 400, { min: 60, max: 3000 }, 'The filter envelope\'s fall back to the cutoff, whether the key is held or not.'),
        ...FILTER_CURVE_PARAMS,
      ],
    },
    {
      id: 'amp',
      caption: 'Amp',
      envelope: { stages: ['attack', 'decay', 'sustain', 'release'], curves: AMP_CURVES.keys },
      params: [
        time('attack', 'Attack', 2, 8000, 2, { min: 2, max: 1000 }, 'Time to full level after a note on: the chip\'s straight rise.'),
        time('decay', 'Decay', 6, 24000, 300, { min: 60, max: 2400 }, 'Time from full level down to the sustain level.'),
        { ...percent('sustain', 'Sustain', 100, { min: 60, max: 0 }, 'The level held while the note is down.'), step: 0.1, precision: 1 },
        time('release', 'Release', 6, 24000, 200, { min: 40, max: 3000 }, 'Time to silence after a note off.'),
        ...AMP_CURVES.params,
        percent('velocity', 'Velocity', 100, { min: 50, max: 0 }, 'How much a note\'s velocity moves its level. The chip had none: at 0 every note is full.'),
        {
          key: 'boost', caption: 'Boost', unit: 'dB', type: 'float', min: 0, max: 24, default: 0, step: 0.1, precision: 1, curve: 'lin', reactivity: 'live',
          mapping: { min: 6, equilibrium: 0, max: 18 },
          description: 'A warm analog drive after the chip, as through a hot amp: warmth, then a driven edge. 0 is off; the level stays about the same.',
        },
        {
          key: 'level', caption: 'Level', unit: 'dB', type: 'float', min: -60, max: 6, default: 0, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live', mapping: { min: -12, equilibrium: 0, max: 4 },
          description: 'How loud the synth plays, after the boost.',
        },
      ],
    },
    {
      id: 'ring',
      caption: 'Ring & sync',
      fold: true,
      enums: [
        { param: 'ring', ...OFF_ON('Ring', 'the wave as it is', 'the triangle rung against the partner: bells, metal', RING_NA) },
        { param: 'sync', ...OFF_ON('Sync', 'the wave as it is', 'restarted by the partner: the sync scream') },
      ],
      params: [
        {
          key: 'ring', caption: 'Ring', type: 'enum', default: 'off', reactivity: 'live',
          description: 'The chip\'s ring mod: the triangle flipped by a partner at the Interval. Only Triangle and Pulse + Tri ring, as on the chip.',
        },
        {
          key: 'sync', caption: 'Sync', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Hard sync: the wave runs at the Interval above the key and restarts at the key\'s rate. Sweep the Interval for the scream.',
        },
        {
          key: 'interval', caption: 'Interval', unit: 'st', type: 'float', min: 0, max: 48, default: 12, step: 0.01, precision: 2, curve: 'lin', reactivity: 'live',
          mapping: { min: 7, equilibrium: 12, max: 31 },
          description: 'The partner\'s distance from the key, in semitones. The note keeps the key\'s pitch. Nothing while Ring and Sync are off.',
        },
        {
          key: 'fine', caption: 'Fine', unit: 'ct', type: 'float', min: -50, max: 50, default: 0, step: 1, precision: 0, curve: 'lin',
          display: 'signed', reactivity: 'live', knob: { origin: 'center' }, mapping: { min: 0, equilibrium: 0, max: 20 },
          description: 'The partner a little off the Interval: a slow beating.',
        },
      ],
    },
    {
      id: 'arp',
      caption: 'Chip arpeggio',
      fold: true,
      params: [
        step('arp2', '2nd', 7, 'The arpeggio\'s second step, in semitones above the key. All three at 0: no arpeggio.'),
        step('arp3', '3rd', 12, 'The arpeggio\'s third step, in semitones above the key.'),
        step('arp4', '4th', 12, 'The arpeggio\'s fourth step, in semitones above the key.'),
        {
          key: 'arpSpeed', caption: 'Speed', unit: 'steps/s', type: 'float', min: 10, max: 60, default: 50, step: 0.1, precision: 1, curve: 'lin', reactivity: 'live',
          mapping: { min: 25, equilibrium: 50, max: 60 },
          description: 'Steps a second: 50 is the C64\'s frame rate (PAL), 60 NTSC. Fast enough to sound as one chord.',
        },
      ],
    },
    {
      id: 'hit',
      caption: 'Attack',
      fold: true,
      params: [
        {
          key: 'noiseHit', caption: 'Noise', unit: 'ms', type: 'float', min: 0, max: 60, default: 0, step: 0.1, precision: 1, curve: 'lin', reactivity: 'live',
          mapping: { min: 10, equilibrium: 0, max: 40 },
          description: 'Noise for this long at each strike, then the wave: the chip\'s drum trick. 0 is off.',
        },
        {
          key: 'pitchDrop', caption: 'Drop', unit: 'st', type: 'float', min: 0, max: 48, default: 0, step: 0.1, precision: 1, curve: 'lin', reactivity: 'live',
          mapping: { min: 12, equilibrium: 0, max: 36 },
          description: 'Each note starts this far above the key and falls to it: kicks, toms, zaps. 0 is off.',
        },
        time('dropTime', 'Time', 5, 1000, 80, { min: 30, max: 300 }, 'How long the drop takes to reach the key.'),
      ],
    },
    lfoGroup({
      own: [
        percent('lfoAmount', 'Amount', 100, { min: 0, max: 100 }, 'How much of the LFO gets through to everything it moves, after the LFO\'s own Depth. The matrix can add to it: the mod wheel bringing the LFO in.'),
        {
          key: 'lfoDelay', caption: 'Delay', unit: 'ms', type: 'float', min: 0, max: 2000, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 150, equilibrium: 0, max: 800, curveLow: 'lin', curveHigh: 'exp' },
          description: 'Each note brings the LFO in over this time: the delayed vibrato of the C64 leads. Its share on the filter and the boost comes in at once.',
        },
      ],
      fold: true,
    }),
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
          curve: 'lin', reactivity: 'live', control: 'knob-s', mapping: { min: 30, equilibrium: 0, max: 300, curveLow: 'lin', curveHigh: 'exp' },
          description: 'How long a legato note takes to slide to its pitch. 0 jumps.',
        },
        {
          key: 'polyphony', caption: 'Voices', unit: null, type: 'int', control: 'box',
          min: 1, max: 16, default: 3, step: 1, precision: 0, curve: 'lin', reactivity: 'structural',
          description: 'How many notes can sound at once. The chip had three.',
        },
      ],
    },
  ],

  scene: null,
  // The rails: Width the number, Boost the meter; Cutoff and Resonance as ladders. Between them the
  // chip's wave, drawn as it leaves the filter and the boost.
  screen: { topLeft: 'pulseWidth', bottomLeft: 'boost', topRight: 'cutoff', bottomRight: 'resonance' },
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'sid.dsp',
    // Every parameter is a control of the same name, but polyphony, mono and legato: the allocator's.
    controls: Object.fromEntries([
      'wave', 'pulseWidth', 'octave',
      'filterMode', 'chip', 'cutoff', 'resonance', 'envAmount', 'fAttack', 'fDecay', ...FILTER_CURVE_KEYS,
      'attack', 'decay', 'sustain', 'release', ...AMP_CURVES.keys, 'velocity', 'level',
      'boost', 'ring', 'sync', 'interval', 'fine', 'arp2', 'arp3', 'arp4', 'arpSpeed', 'noiseHit', 'pitchDrop', 'dropTime',
      'lfoInput', 'lfoOn', 'lfoAmount', 'lfoDelay', ...matrixKeys(MATRIX), 'glide',
    ].map((key) => [key, key])),
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
