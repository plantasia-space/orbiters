import { freezeManifest, type ModuleEnumOption, type ModuleManifest } from '../../../schema';
import { envelopeCurves } from '../../synthEnvelope';
import { lfoGroup } from '../../../sections';
import { lfoSource, matrixGroup, matrixKeys, type MatrixTarget } from '../../matrix';

// FM Synth — spec: ps-fe/planning/audio-modules/instruments/fm/SPEC.md.
// Four operators A – D in phase modulation (DX-style), the classic eight four-operator algorithms,
// a wave per operator (the TX81Z's sine family), stepped ratios with Fine, feedback on D, one Timbre
// envelope for the modulators, the amp envelope, one LFO and the modulation matrix (the instruments
// standard §3.3). Loads as a
// pure sine at the key: every Level and amount at 0.


/** The operators, top of the screen's wiring to the bottom: modulation only flows D → C → B → A. */
export const OPERATORS = Object.freeze(['a', 'b', 'c', 'd'] as const);
export type Operator = (typeof OPERATORS)[number];

/**
 * RATIOS: an operator's frequency against the key, by stored index. ×½, then ×1 … ×16. Indices are
 * stored, so the table only ever grows at the end (the .dsp's `ratioOf` reads the same).
 */
export const RATIOS: readonly number[] = Object.freeze([0.5, ...Array.from({ length: 16 }, (_, i) => i + 1)]);
export const ratioAt = (index: number): number => RATIOS[Math.max(0, Math.min(RATIOS.length - 1, Math.round(index)))];
/** A ratio index as it reads: "×½", "×3". */
export const ratioName = (index: number): string => {
  const ratio = ratioAt(index);
  return ratio === 0.5 ? '×½' : `×${ratio}`;
};

/**
 * The eight algorithms (DX100 / TX81Z numbering, A = operator 1): the routes switched on (modulator,
 * then what it modulates) and the operators heard. A is always heard. The .dsp's switch table is
 * the same, by option index.
 */
export const ALGORITHMS = Object.freeze([
  { routes: [['d', 'c'], ['c', 'b'], ['b', 'a']], heard: ['a'] },
  { routes: [['c', 'b'], ['d', 'b'], ['b', 'a']], heard: ['a'] },
  { routes: [['c', 'b'], ['b', 'a'], ['d', 'a']], heard: ['a'] },
  { routes: [['d', 'c'], ['c', 'a'], ['b', 'a']], heard: ['a'] },
  { routes: [['b', 'a'], ['d', 'c']], heard: ['a', 'c'] },
  { routes: [['d', 'a'], ['d', 'b'], ['d', 'c']], heard: ['a', 'b', 'c'] },
  { routes: [['d', 'c']], heard: ['a', 'b', 'c'] },
  { routes: [], heard: ['a', 'b', 'c', 'd'] },
] as const satisfies readonly { routes: readonly (readonly [Operator, Operator])[]; heard: readonly Operator[] }[]);

const NAME = (op: Operator) => op.toUpperCase();
const list = (ops: readonly Operator[]) => ops.map(NAME).join(', ');
/** An algorithm's routes as read on its button: "D → C → B → A", "C → B, D → B, B → A". */
export function algorithmRoutes(index: number): string {
  const { routes } = ALGORITHMS[index];
  if (!routes.length) return 'no routes';
  // A chain that runs on reads as one line: D → C → B → A.
  const parts: Operator[][] = [];
  for (const [from, to] of routes) {
    const last = parts[parts.length - 1];
    if (last && last[last.length - 1] === from) last.push(to);
    else parts.push([from, to]);
  }
  return parts.map((part) => part.map(NAME).join(' → ')).join(', ');
}
/** Who is heard in an algorithm: "A", "A, C". */
export const algorithmHeard = (index: number): string => list(ALGORITHMS[index].heard);

/** The operators' waves, in the .dsp's order: the TX81Z's sine family. */
export const WAVES = Object.freeze([
  { value: 'sine', name: 'Sine', icon: 'sine', sound: 'the plain operator' },
  { value: 'half', name: 'Half', icon: 'module-wave-half', sound: 'brighter, a nasal edge' },
  { value: 'abs', name: 'Abs', icon: 'module-wave-abs', sound: 'an octave up, buzzy' },
  { value: 'alt', name: 'Alt', icon: 'module-wave-alt', sound: 'hollow, vocal' },
] as const);

const OFF_ON = (caption: string, offNote: string, onNote: string) => ({
  toggle: true, enable: true,
  options: [
    { value: 'off', text: caption, caption: `${caption} · off: ${offNote}` },
    { value: 'on', text: caption, caption: `${caption} · on: ${onNote}` },
  ] satisfies ModuleEnumOption[],
}) as const;

/** A time in ms on its log travel: an envelope's stage. */
const time = (key: string, caption: string, max: number, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: 'ms', type: 'float', min: 1, max, default: dflt, step: 1, precision: 0, curve: 'exp', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max, curveLow: 'exp', curveHigh: 'exp' }, description,
}) as const;

/** A 0 … 100 % amount. */
const percent = (key: string, caption: string, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: '%', type: 'float', min: 0, max: 100, default: dflt, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max }, description,
}) as const;

/** An operator's ratio index, read ×½ … ×16. */
const ratio = (op: Operator, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key: `${op}Ratio`, caption: 'Ratio', unit: null, type: 'int', control: 'stepped',
  min: 0, max: RATIOS.length - 1, default: dflt, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max }, description,
}) as const;

const fine = (op: Operator) => percent(`${op}Fine`, 'Fine', 0, { min: 0, max: 50 },
  `${NAME(op)}'s ratio raised by this much: inharmonic ratios, a bell's (×3 at 17 % is 3.51).`);
const opLevel = (op: Operator) => percent(`${op}Level`, 'Level', 0, { min: 25, max: 80 },
  `Modulating: how bright ${NAME(op)} makes what it modulates (its index). Heard: its loudness against A.`);
const wave = (op: Operator) => ({
  key: `${op}Wave`, caption: 'Wave', type: 'enum', default: 'sine', reactivity: 'live', mappable: false,
  description: `${NAME(op)}'s wave: Sine, Half (a nasal edge), Abs (an octave up, buzzy) or Alt (hollow, vocal).`,
}) as const;
const waveEnum = (op: Operator) => ({
  param: `${op}Wave`, menu: true,
  options: WAVES.map((w) => ({ value: w.value, icon: w.icon, name: w.name, caption: `${NAME(op)} wave · ${w.name}: ${w.sound}` })),
}) as const;
const onSwitch = (op: Operator) => ({
  key: `${op}On`, caption: NAME(op), type: 'enum', default: 'on', reactivity: 'live',
  description: `${NAME(op)} on or off. Off it is silent and modulates nothing; its settings are kept.`,
}) as const;

const AMP_CURVES = envelopeCurves('', 'The amp envelope\'s');
const TIMBRE_CURVES = envelopeCurves('t', 'The timbre envelope\'s');
/** The envelopes at 2:1 beside their knobs, the four values stacked under each. */
const ENVELOPE_SHAPE = { place: 'side', cells: 'stacked', width: 160, height: 80 } as const;
/** Every matrix column as wide as the Wave drop-down, every box filling it: equal cells. */
const column = (caption: string) => ({ caption, width: 44, fill: true });

/** The matrix's rows: what it opens with, then the controls that bring their row in when touched. */
const PITCH: MatrixTarget = { value: 'pitch', name: 'Pitch', short: 'Pitch', scale: 'pitch', moves: 'the pitch', always: true };
// Timbre has no knob of its own: it is every modulator's brightness, 100 % as the Levels set it.
const TIMBRE: MatrixTarget = { value: 'timbre', name: 'Timbre', short: 'Timbre', scale: 'percent', moves: 'every modulator\'s brightness', always: true };
const LEVEL: MatrixTarget = { value: 'level', name: 'Level', short: 'Level', scale: 'percent', moves: 'the note\'s level', of: 'level' };
const FEEDBACK: MatrixTarget = { value: 'feedback', name: 'Feedback', short: 'Fdbk', scale: 'percent', moves: 'D\'s feedback', of: 'feedback' };
const VIBRATO: MatrixTarget = { value: 'vibrato', name: 'Vibrato', short: 'Vibrato', scale: 'vibrato', moves: 'the vibrato\'s depth (a 5.5 Hz sine)', rest: { wheel: 50 } };
const LFO_ROW: MatrixTarget = { value: 'lfo', name: 'LFO', short: 'LFO', scale: 'percent', moves: 'the LFO\'s Amount', of: 'lfoAmount', wide: true };
const MATRIX = matrixGroup({
  modulation: { sources: [lfoSource('lfo', 'LFO', 'lfo')], targets: [PITCH, TIMBRE, FEEDBACK] },
  midi: [PITCH, TIMBRE, LEVEL, FEEDBACK, VIBRATO, LFO_ROW],
});

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.fm',
  version: '2.1.0',
  domain: 'sound',
  kind: 'instrument',
  type: 'FM synth',
  label: null,
  plays: 'notes',

  groups: [
    {
      id: 'ops',
      caption: 'Operators',
      inline: true,
      enums: [
        {
          param: 'algorithm',
          cols: 4,
          options: ALGORITHMS.map((_, i) => ({
            value: String(i + 1), icon: `module-alg-${i + 1}`,
            caption: `Algorithm ${i + 1} · ${algorithmRoutes(i)} · heard: ${algorithmHeard(i)}`,
          })),
        },
        ...OPERATORS.map(waveEnum),
        { param: 'bOn', ...OFF_ON('B', 'silent, its settings kept', 'heard or modulating') },
        { param: 'cOn', ...OFF_ON('C', 'silent, its settings kept', 'heard or modulating') },
        { param: 'dOn', ...OFF_ON('D', 'silent, its feedback too, its settings kept', 'heard or modulating') },
      ],
      table: {
        columns: [column('Wave'), column('Ratio'), column('Fine'), column('Level'), column('Feedback')],
        rows: [
          { label: 'A', cells: ['aWave', 'aRatio', null, null, null] },
          { label: 'B', enable: 'bOn', cells: ['bWave', 'bRatio', 'bFine', 'bLevel', null] },
          { label: 'C', enable: 'cOn', cells: ['cWave', 'cRatio', 'cFine', 'cLevel', null] },
          { label: 'D', enable: 'dOn', cells: ['dWave', 'dRatio', 'dFine', 'dLevel', 'feedback'] },
        ],
      },
      params: [
        {
          key: 'algorithm', caption: 'Algorithm', type: 'enum', default: '1', reactivity: 'live', mappable: false,
          description: 'Which operators modulate which (always downward, D → C → B → A) and which are heard. A change glides.',
        },
        wave('a'), wave('b'), wave('c'), wave('d'),
        onSwitch('b'), onSwitch('c'), onSwitch('d'),
        ratio('a', 1, { min: 0, max: 2 }, 'A\'s pitch against the key: ×1 is the key. A is always heard, in tune and at full level.'),
        ratio('b', 1, { min: 0, max: 4 }, 'B\'s frequency against the key.'),
        fine('b'), opLevel('b'),
        ratio('c', 2, { min: 1, max: 6 }, 'C\'s frequency against the key.'),
        fine('c'), opLevel('c'),
        ratio('d', 3, { min: 1, max: 8 }, 'D\'s frequency against the key.'),
        fine('d'), opLevel('d'),
        percent('feedback', 'Feedback', 0, { min: 30, max: 90 }, 'D modulates itself: a reedy edge, then a saw. Heard where D modulates with its Level up, or in algorithm 8.'),
      ],
    },
    {
      id: 'env',
      caption: 'Envelopes',
      strip: {
        tabs: true,
        pages: [
          {
            title: 'Amp', params: ['velocity', 'level'],
            envelope: { stages: ['attack', 'decay', 'sustain', 'release'], curves: AMP_CURVES.keys, ...ENVELOPE_SHAPE },
          },
          {
            title: 'Timbre', params: [],
            envelope: { stages: ['tAttack', 'tDecay', 'tSustain', 'tRelease'], curves: TIMBRE_CURVES.keys, ...ENVELOPE_SHAPE },
          },
        ],
      },
      params: [
        time('attack', 'Attack', 5000, 5, { min: 1, max: 1200 }, 'Time to full level after a note on.'),
        time('decay', 'Decay', 5000, 300, { min: 80, max: 2000 }, 'Time from full level down to the sustain level.'),
        { ...percent('sustain', 'Sustain', 100, { min: 60, max: 0 }, 'The level held while the note is down.'), step: 0.1, precision: 1 },
        time('release', 'Release', 10000, 200, { min: 40, max: 4000 }, 'Time to silence after a note off.'),
        ...AMP_CURVES.params,
        { ...percent('velocity', 'Velocity', 100, { min: 50, max: 0 }, 'How much a note\'s velocity moves its level. At 0 every note is full.') },
        {
          key: 'level', caption: 'Level', unit: 'dB', type: 'float', min: -60, max: 6, default: 0, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live', mapping: { min: -12, equilibrium: 0, max: 4 },
          description: 'How loud the instrument plays.',
        },
        time('tAttack', 'Attack', 5000, 1, { min: 1, max: 800 }, 'The timbre envelope\'s rise: a swell into brightness.'),
        time('tDecay', 'Decay', 5000, 600, { min: 60, max: 3000 }, 'The timbre envelope\'s fall to its sustain: short is the e-piano\'s bark, long a slow bell.'),
        {
          ...percent('tSustain', 'Sustain', 100, { min: 70, max: 10 }, 'Where the modulators\' brightness holds while the note is down. 100 % keeps it all.'),
          step: 0.1, precision: 1,
        },
        time('tRelease', 'Release', 10000, 300, { min: 60, max: 3000 }, 'The timbre envelope\'s fall after the note ends.'),
        ...TIMBRE_CURVES.params,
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

  scene: null,
  // The rails: Algorithm the number, Feedback the meter; the Timbre envelope's Decay and the amp's
  // Release as ladders. The rings between them are the operators' Level and Ratio.
  screen: { topLeft: 'algorithm', bottomLeft: 'feedback', topRight: 'tDecay', bottomRight: 'release', names: { tDecay: 'Timbre decay' } },
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'fm.dsp',
    // Every parameter is a control of the same name, but polyphony, mono and legato: the allocator's.
    controls: Object.fromEntries([
      'algorithm', 'aWave', 'bWave', 'cWave', 'dWave', 'bOn', 'cOn', 'dOn',
      'aRatio', 'bRatio', 'bFine', 'bLevel', 'cRatio', 'cFine', 'cLevel', 'dRatio', 'dFine', 'dLevel', 'feedback',
      'attack', 'decay', 'sustain', 'release', ...AMP_CURVES.keys, 'velocity', 'level',
      'tAttack', 'tDecay', 'tSustain', 'tRelease', ...TIMBRE_CURVES.keys,
      'lfoInput', 'lfoOn', 'lfoAmount', ...matrixKeys(MATRIX), 'glide',
    ].map((key) => [key, key])),
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
