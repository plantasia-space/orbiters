import { freezeManifest, type ModuleEnumOption, type ModuleManifest } from '../../../schema';
import { lfoConnection } from '../../../sections';
import { envelopeCurves } from '../../synthEnvelope';
import { lfoSource, matrixGroup, matrixKeys, type MatrixTarget } from '../../matrix';

// Analog Synth — spec: ps-fe/planning/audio-modules/instruments/analog/SPEC.md.
// Two complete paths in one voice: Osc 1 (with its sub), Osc 2 (Free · Sync · Ring · AM) and noise
// into two multimode state-variable filters (LP · BP · HP · Notch · Vowel, 12 or 24 dB, in series or
// in parallel), two amps with a pan, four looping envelopes, two LFOs, the modulation matrix (the
// instruments standard §3.3), drift and unison. Loads as one saw through an open Filter 1: path 2 is
// fed by nothing. The panel: the sources as a table, always in view, the rest as tabs, then the
// Matrix; the Patch screen beside.

/** The paths' numbers: oscillator, filter, amp and LFO N belong together. */
export type Path = 1 | 2;

/** The oscillators' shapes, in the .dsp's order. */
export const SHAPES = Object.freeze([
  { value: 'sine', name: 'Sine', icon: 'sine' },
  { value: 'saw', name: 'Saw', icon: 'sawup' },
  { value: 'pulse', name: 'Pulse', icon: 'square' },
] as const);

/** Osc 2's modes, in the .dsp's order. */
export const MODES = Object.freeze([
  { value: 'free', name: 'Free', sound: 'Osc 2 on its own pitch' },
  { value: 'sync', name: 'Sync', sound: 'restarted by Osc 1 every cycle: the tearing lead' },
  { value: 'ring', name: 'Ring', sound: 'multiplied by Osc 1: bells, gongs, robot voices' },
  { value: 'am', name: 'AM', sound: 'Osc 1 at half depth plus sidebands: the beating organ' },
] as const);

/** The filter types, in the .dsp's order. Vowel is the formant type: two band-passes at a vowel's formants. */
export const FILTER_TYPES = Object.freeze([
  { value: 'lp', name: 'Low-pass', text: 'LP', icon: 'lp' },
  { value: 'bp', name: 'Band-pass', text: 'BP', icon: 'bp' },
  { value: 'hp', name: 'High-pass', text: 'HP', icon: 'hp' },
  { value: 'notch', name: 'Notch', text: 'Notch', icon: 'notch' },
  { value: 'formant', name: 'Vowel', text: 'Vowel', icon: undefined },
] as const);

/** The envelopes' loops, in the .dsp's order. */
export const LOOPS = Object.freeze([
  { value: 'off', name: 'Off', text: 'Loop', sound: 'plays once' },
  { value: 'adr', name: 'AD-R', text: 'AD-R', sound: 'attack and decay repeat while the key is held' },
  { value: 'adrr', name: 'ADR-R', text: 'ADR-R', sound: 'attack, decay and release repeat while the key is held' },
] as const);

/** Unison: oscillator sets per note voice, a constant of the program (`U` in the .dsp). */
export const UNISON = Object.freeze([
  { value: 'off', name: 'Off', sets: 1, sound: 'one oscillator set per note' },
  { value: '2', name: '2', sets: 2, sound: 'two sets, detuned' },
  { value: '4', name: '4', sets: 4, sound: 'four sets, detuned' },
] as const);

/** The vowels Vowel glides through, A at 0 % to U at 100 %. */
export const VOWELS = Object.freeze(['A', 'E', 'I', 'O', 'U'] as const);

const OFF_ON = (caption: string, offNote: string, onNote: string) => ({
  toggle: true, enable: true,
  options: [
    { value: 'off', text: caption, caption: `${caption} · off: ${offNote}` },
    { value: 'on', text: caption, caption: `${caption} · on: ${onNote}` },
  ] satisfies ModuleEnumOption[],
}) as const;

/** A two-option choice as two buttons naming both sides (Poly · Mono). */
const PAIR = (caption: string, off: [string, string], on: [string, string]) => ({
  above: true,
  options: [
    { value: 'off', text: off[0], caption: `${caption} · ${off[0]}: ${off[1]}` },
    { value: 'on', text: on[0], caption: `${caption} · ${on[0]}: ${on[1]}` },
  ] satisfies ModuleEnumOption[],
}) as const;

/** A time in ms on its log travel. */
const time = (key: string, caption: string, max: number, dflt: number, mapping: { min: number; max: number }, description: string, min = 1) => ({
  key, caption, unit: 'ms', type: 'float', min, max, default: dflt, step: 1, precision: 0, curve: 'exp', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max, curveLow: 'exp', curveHigh: 'exp' }, description,
}) as const;

/** A 0 … 100 % amount. */
const percent = (key: string, caption: string, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: '%', type: 'float', min: 0, max: 100, default: dflt, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: dflt, max: mapping.max }, description,
}) as const;

/** A signed amount, ± around 0. */
const signed = (key: string, caption: string, unit: string, range: number, step: number, precision: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit, type: 'float', min: -range, max: range, default: 0, step, precision, curve: 'lin', display: 'signed', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: 0, max: mapping.max }, description,
}) as const;

/** A level in dB, −60 (silent) … +6. */
const decibels = (key: string, caption: string, description: string) => ({
  key, caption, unit: 'dB', type: 'float', min: -60, max: 6, default: 0, step: 0.1, precision: 1, curve: 'lin', display: 'db', reactivity: 'live',
  mapping: { min: -12, equilibrium: 0, max: 4 }, description,
}) as const;

/**
 * A choice made only in the panel: built in or out (`program.constant`, its options 1 … n in the .dsp's
 * order), so only the chosen option is in the program. A change rebuilds the instrument.
 */
const built = (constant: string, options: readonly { value: string }[]) => ({
  reactivity: 'structural', program: { constant, values: Object.fromEntries(options.map((option, i) => [option.value, i + 1])) },
}) as const;
const LOOP_CONSTANTS: Readonly<Record<string, string>> = { loop: 'LOOP_A1', a2Loop: 'LOOP_A2', f1Loop: 'LOOP_F1', f2Loop: 'LOOP_F2' };

// ── The sources (the table) ─────────────────────────────────────────────────
const shapeParam = (n: Path) => ({
  key: `o${n}Shape`, caption: 'Wave', type: 'enum', default: 'saw', reactivity: 'live', mappable: false,
  description: `Osc ${n}'s wave: Sine, Saw or Pulse. A change crossfades.`,
}) as const;
const shapeEnum = (n: Path) => ({
  param: `o${n}Shape`,
  options: SHAPES.map((shape) => ({ value: shape.value, icon: shape.icon, name: shape.name, caption: `Osc ${n} · ${shape.name}` })),
}) as const;
const onParam = (key: string, who: string, dflt: 'on' | 'off', more = '') => ({
  key, caption: 'On', type: 'enum', default: dflt, reactivity: 'live',
  description: `${who} on or off. Off it leaves the mix; its settings are kept.${more}`,
}) as const;
const octave = (n: Path) => ({
  key: `o${n}Octave`, caption: 'Octave', unit: 'oct', type: 'int', min: -3, max: 3, default: 0, step: 1, precision: 0,
  curve: 'lin', display: 'signed', reactivity: 'live', mapping: { min: -1, equilibrium: 0, max: 1 }, description: `Moves Osc ${n} up or down in whole octaves.`,
}) as const;
const semi = (n: Path) => ({
  key: `o${n}Semi`, caption: 'Semi', unit: 'st', type: 'int', min: -12, max: 12, default: 0, step: 1, precision: 0,
  curve: 'lin', display: 'signed', reactivity: 'live', mapping: { min: -5, equilibrium: 0, max: 7 }, description: `Osc ${n} in semitones.`,
}) as const;
const fine = (n: Path) => signed(`o${n}Detune`, 'Fine', 'ct', 100, 1, 0, { min: -15, max: 15 },
  n === 1 ? 'Osc 1 tuned in cents.' : 'Osc 2 tuned in cents: a few against Osc 1 is the classic beating pair.');
const level = (n: Path) => percent(`o${n}Level`, 'Level', 100, { min: 50, max: 0 },
  `Osc ${n}'s level in the mix. The mix only ever turns down, so a lone source at 50 % is at half.`);
const width = (n: Path) => ({
  ...percent(`o${n}Width`, 'Tone', 50, { min: 35, max: 12 }, `The pulse's width under Pulse: 50 % is a square, narrower is thinner.`),
  min: 5, max: 50,
  na: { param: `o${n}Shape`, values: ['sine', 'saw'], note: `Osc ${n} isn't a pulse` },
}) as const;
const balance = (key: string, who: string) => ({
  ...percent(key, 'To filter', 0, { min: 25, max: 100 }, `Where ${who} goes: Filter 1 at 0 %, Filter 2 at 100 %, both between (equal power).`),
  mapping: { min: 25, equilibrium: 0, max: 100 },
}) as const;
const pitchEnv = (n: Path) => ({
  ...signed(`o${n}PitchEnv`, `Osc ${n} env`, 'st', 48, 0.1, 1, { min: -12, max: 24 }, `Where Osc ${n}'s pitch starts on a strike, falling to the key in Time.`),
}) as const;
const pitchTime = (n: Path) => time(`o${n}PitchTime`, 'Time', 5000, 100, { min: 10, max: 1500 },
  `How long Osc ${n}'s pitch takes to reach the key (95 % of the way).`);

// ── The filters ─────────────────────────────────────────────────────────────
// 26 px at the smallest drawer, so a row of 64 px knobs fits under it; it grows from Medium up.
const FILTER_ENVELOPE = { place: 'above', cells: 'inline', width: 340, height: 26 } as const;
const F1_CURVES = envelopeCurves('f1', 'Filter 1\'s envelope\'s');
const F2_CURVES = envelopeCurves('f2', 'Filter 2\'s envelope\'s');
const AMP1_CURVES = envelopeCurves('', 'Amp 1\'s envelope\'s');
const AMP2_CURVES = envelopeCurves('a2', 'Amp 2\'s envelope\'s');

const typeParam = (n: Path) => ({
  key: `f${n}Type`, caption: 'Type', type: 'enum', default: 'lp', ...built(`TYPE${n}`, FILTER_TYPES),
  description: `Filter ${n}'s response: low-pass, band-pass, high-pass, notch, or Vowel (two band-passes at a vowel's formants). Only the chosen type is built: a change rebuilds the instrument.`,
}) as const;
const typeEnum = (n: Path) => ({
  param: `f${n}Type`, menu: true, row: true,
  options: FILTER_TYPES.map((type) => ({
    value: type.value, text: type.text, name: type.name, ...(type.icon ? { icon: type.icon } : {}),
    caption: `Filter ${n} · ${type.value === 'formant' ? 'Vowel: a vowel, A → U (Vowel replaces Resonance)' : type.name}`,
  })),
}) as const;
const slopeParam = (n: Path) => ({
  key: `f${n}Slope`, caption: 'Slope', type: 'enum', default: '24', reactivity: 'live',
  description: `Filter ${n}'s slope: 12 dB a octave (one stage) or 24 (two). Both peak alike.`,
}) as const;
const slopeEnum = (n: Path) => ({
  param: `f${n}Slope`, menu: true, row: true,
  options: [
    { value: '12', text: '12 dB', name: '12 dB/oct', caption: `Filter ${n} · 12 dB/oct` },
    { value: '24', text: '24 dB', name: '24 dB/oct', caption: `Filter ${n} · 24 dB/oct` },
  ],
}) as const;
const loopParam = (key: string, who: string) => ({
  key, caption: 'Loop', type: 'enum', default: 'off', ...built(LOOP_CONSTANTS[key], LOOPS),
  description: `${who}'s envelope: once, or repeating while the key is held (AD-R, ADR-R). Only the chosen loop is built: a change rebuilds the instrument.`,
}) as const;
const loopEnum = (key: string, who: string) => ({
  param: key, menu: true, row: true,
  options: LOOPS.map((loop) => ({ value: loop.value, text: loop.text, name: loop.name, caption: `${who} loop · ${loop.name}: ${loop.sound}` })),
}) as const;
const cutoff = (n: Path) => ({
  key: `f${n}Cutoff`, caption: 'Cutoff', unit: 'Hz', type: 'float', min: 20, max: 20000, default: 20000, step: 1, precision: 0,
  curve: 'exp', display: 'hz', reactivity: 'live',
  mapping: { min: 400, equilibrium: 20000, max: 120, curveLow: 'exp', curveHigh: 'log' },
  description: `Filter ${n}'s cutoff. Open (20 kHz) a low-pass passes everything.`,
  ...(n === 2 ? { slot: 'cut2', when: { f2Follow: ['off'] } } : {}),
}) as const;
const resonance = (n: Path) => ({
  ...percent(`f${n}Resonance`, 'Resonance', 0, { min: 40, max: 90 }, `Filter ${n}'s peak at the cutoff: flat at 0, a ringing Q of about 12 at 100 %. Never self-oscillates.`),
  slot: `res${n}`, when: { [`f${n}Type`]: ['lp', 'bp', 'hp', 'notch'] },
}) as const;
const vowel = (n: Path) => ({
  ...percent(`f${n}Vowel`, 'Vowel', 0, { min: 20, max: 100 }, `The vowel under Vowel: A, E, I, O, U across the travel, gliding between neighbours. The cutoff moves it.`),
  slot: `res${n}`, when: { [`f${n}Type`]: ['formant'] },
}) as const;
const envAmount = (n: Path) => signed(`f${n}Env`, 'Envelope', 'oct', 5, 0.01, 2, { min: -2, max: 4 }, `How far Filter ${n}'s envelope moves its cutoff, in octaves, up or down.`);
const drive = (n: Path) => percent(`f${n}Drive`, 'Drive', 0, { min: 20, max: 70 }, `Saturation into Filter ${n}. 0 is untouched.`);
const fStages = (n: Path) => [
  time(`f${n}Attack`, 'Attack', 5000, 2, { min: 1, max: 400 }, `Filter ${n}'s envelope rise.`),
  time(`f${n}Decay`, 'Decay', 5000, 400, { min: 60, max: 2000 }, `Filter ${n}'s envelope fall to its sustain.`),
  percent(`f${n}Sustain`, 'Sustain', 0, { min: 30, max: 0 }, `Where Filter ${n}'s envelope holds while the key is down.`),
  time(`f${n}Release`, 'Release', 10000, 300, { min: 40, max: 3000 }, `Filter ${n}'s envelope fall after the key is let go.`),
] as const;

// ── The amps ────────────────────────────────────────────────────────────────
const sustain = (key: string, who: string) => ({ ...percent(key, 'Sustain', 100, { min: 60, max: 0 }, `${who}: the level held while the key is down.`), step: 0.1, precision: 1 }) as const;
const pan = (key: string, who: string) => signed(key, 'Pan', '%', 100, 1, 0, { min: -50, max: 50 }, `Where ${who} sits, left to right.`);

// ── The LFOs ────────────────────────────────────────────────────────────────
// Each reads one of the Orbiter's nine (`lfoConnection`): LFO 1 its place's X, LFO 2 its Y. Each keeps
// its own Amount, after the LFO's Depth.
const LFO1 = lfoConnection({ prefix: 'lfo1', title: 'LFO 1' });
const LFO2 = lfoConnection({ prefix: 'lfo2', title: 'LFO 2', second: true });
const lfoAmount = (n: Path) => percent(`lfo${n}Amount`, 'Amount', 100, { min: 0, max: 100 }, `How much of LFO ${n} gets through to everything it moves, after the LFO's own Depth. The matrix can add to it: the mod wheel bringing the LFO in.`);

// ── The matrix ──────────────────────────────────────────────────────────────
/**
 * The matrix's rows: what it opens with, then the controls that bring their row in when touched.
 * A row per half where the halves differ: Pitch moves both oscillators and Pitch 2 Osc 2 on top;
 * Tone, Cutoff, Resonance, the filter envelope's amount and the amp are each path's own.
 */
const half = (value: string, name: string, short: string, scale: MatrixTarget['scale'], moves: string, of: (n: Path) => string) => (n: Path, always?: true): MatrixTarget => ({
  value: `${value}${n}`, name: `${name} ${n}`, short: `${short} ${n}`, scale, moves: moves.replace('#', String(n)), of: of(n), ...(always ? { always } : {}),
});
const tone = half('tone', 'Tone', 'Tone', 'percent', 'Osc #\'s pulse width', (n) => `o${n}Width`);
const cutoffRow = half('cutoff', 'Cutoff', 'Cut', 'cutoff', 'Filter #\'s cutoff', (n) => `f${n}Cutoff`);
const resRow = half('res', 'Resonance', 'Res', 'percent', 'Filter #\'s resonance', (n) => `f${n}Resonance`);
const envRow = half('env', 'Envelope', 'Env', 'cutoff', 'how far Filter #\'s envelope moves its cutoff', (n) => `f${n}Env`);
const ampRow = half('amp', 'Amp', 'Amp', 'percent', 'path #\'s level', (n) => `amp${n}Level`);
const PITCH: MatrixTarget = { value: 'pitch', name: 'Pitch', short: 'Pitch', scale: 'pitch', moves: 'the pitch of both oscillators', always: true };
const PITCH2: MatrixTarget = { value: 'pitch2', name: 'Pitch 2', short: 'Pitch 2', scale: 'pitch', moves: 'Osc 2\'s pitch alone', of: 'o2Semi' };
const NOISE: MatrixTarget = { value: 'noise', name: 'Noise', short: 'Noise', scale: 'percent', moves: 'the noise\'s level', of: 'noiseLevel' };
const LEVEL: MatrixTarget = { value: 'level', name: 'Level', short: 'Level', scale: 'percent', moves: 'the note\'s level', of: 'level' };
const VIBRATO: MatrixTarget = { value: 'vibrato', name: 'Vibrato', short: 'Vibrato', scale: 'vibrato', moves: 'the vibrato\'s depth (a 5.5 Hz sine)', rest: { wheel: 50 } };
const lfoRow = (n: Path): MatrixTarget => ({ value: `lfo${n}`, name: `LFO ${n}`, short: `LFO ${n}`, scale: 'percent', moves: `LFO ${n}'s Amount`, of: `lfo${n}Amount`, wide: true });
const SOUND: readonly MatrixTarget[] = [
  PITCH, tone(1, true), cutoffRow(1, true), PITCH2, tone(2), cutoffRow(2), resRow(1), resRow(2), envRow(1), envRow(2), ampRow(1), ampRow(2), NOISE,
];
const MATRIX = matrixGroup({
  modulation: { sources: [lfoSource('lfo1', 'LFO 1', 'lfo1'), lfoSource('lfo2', 'LFO 2', 'lfo2')], targets: SOUND },
  midi: [...SOUND, LEVEL, VIBRATO, lfoRow(1), lfoRow(2)],
});

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.analog',
  version: '3.2.0',
  domain: 'sound',
  kind: 'instrument',
  type: 'Analog synth',
  label: null,
  plays: 'notes',
  // Amp 2's release counts as much as Amp 1's: a voice is busy until the longer one ends.
  releases: ['a2Release'],

  groups: [
    {
      id: 'sources',
      caption: '',
      enums: [
        {
          param: 'o2Mode',
          options: MODES.map((mode) => ({ value: mode.value, text: mode.name, name: mode.name, caption: `Osc 2 · ${mode.name}: ${mode.sound}` })),
        },
        shapeEnum(1), shapeEnum(2),
        { param: 'o1On', ...OFF_ON('Osc 1', 'out of the mix, its settings kept; Ring and AM still read it', 'in the mix') },
        { param: 'o2On', ...OFF_ON('Osc 2', 'out of the mix, its settings kept', 'in the mix') },
        { param: 'noiseOn', ...OFF_ON('Noise', 'out of the mix, its settings kept', 'in the mix') },
      ],
      table: {
        columns: ['Wave', 'Octave', 'Semi', 'Fine', 'Level', 'Tone', 'Sync', 'To filter'].map((caption) => ({ caption, width: 74, fill: true })),
        rows: [
          { label: '1', enable: 'o1On', cells: ['o1Shape', 'o1Octave', 'o1Semi', 'o1Detune', 'o1Level', 'o1Width', null, 'o1Balance'] },
          { label: 'S', cells: [null, null, null, null, 'o1Sub', null, null, null] },
          { label: '2', enable: 'o2On', cells: ['o2Shape', 'o2Octave', 'o2Semi', 'o2Detune', 'o2Level', 'o2Width', 'o2Sync', 'o2Balance'] },
          { label: 'N', enable: 'noiseOn', cells: [null, null, null, null, 'noiseLevel', 'noiseColor', null, 'noiseBalance'] },
        ],
        // The rows take the drawer's height: 7 px apart in the smallest, up to 23.
        rowGap: [7, 23],
      },
      params: [
        {
          key: 'o2Mode', caption: 'Osc 2', type: 'enum', default: 'free', ...built('MODE2', MODES),
          description: 'What Osc 2 does: Free on its own pitch, Sync restarted by Osc 1 (Sync sweeps its timbre), Ring multiplied by Osc 1, AM Osc 1 with sidebands. Only the chosen mode is built: a change rebuilds the instrument.',
        },
        onParam('o1On', 'Osc 1 (and its sub)', 'on', ' Ring and AM read it even when off.'),
        shapeParam(1), octave(1), semi(1), fine(1), level(1), width(1), balance('o1Balance', 'Osc 1 and its sub'),
        percent('o1Sub', 'Sub', 0, { min: 30, max: 80 }, 'A square one octave under Osc 1 (a sine under Sine), on Osc 1\'s path.'),
        onParam('o2On', 'Osc 2', 'off'),
        shapeParam(2), octave(2), semi(2), fine(2), level(2), width(2),
        {
          key: 'o2Sync', caption: 'Sync', unit: 'oct', type: 'float', min: 0, max: 4, default: 0, step: 0.01, precision: 2,
          curve: 'lin', reactivity: 'live', mapping: { min: 0.8, equilibrium: 0, max: 3 },
          na: { param: 'o2Mode', values: ['free', 'ring', 'am'], note: 'only under Sync' },
          description: 'Under Sync: how far above its own pitch Osc 2 runs between Osc 1\'s restarts. The sync sweep.',
        },
        balance('o2Balance', 'Osc 2'),
        onParam('noiseOn', 'Noise', 'off'),
        percent('noiseLevel', 'Level', 50, { min: 20, max: 80 }, 'The noise\'s level in the mix.'),
        { ...percent('noiseColor', 'Tone', 100, { min: 30, max: 60 }, 'The noise\'s color: dark at 0 % (200 Hz), white at 100 %.'), mapping: { min: 30, equilibrium: 100, max: 60 } },
        balance('noiseBalance', 'the noise'),
      ],
    },
    {
      id: 'patch',
      caption: 'Patch',
      width: 696,
      enums: [
        typeEnum(1), slopeEnum(1), loopEnum('f1Loop', 'Filter 1'),
        typeEnum(2), slopeEnum(2),
        {
          param: 'f2Follow', menu: true, row: true,
          options: [
            { value: 'off', text: 'Off', name: 'Off', caption: 'Follow · Off: Filter 2 has its own cutoff' },
            { value: 'on', text: 'Filter 1', name: 'Filter 1', caption: 'Follow · Filter 1: Filter 1\'s cutoff, plus an offset' },
          ],
        },
        loopEnum('f2Loop', 'Filter 2'),
        loopEnum('loop', 'Amp 1'), loopEnum('a2Loop', 'Amp 2'),
        ...LFO1.enums, ...LFO2.enums,
        {
          param: 'unison', above: true,
          options: UNISON.map((u) => ({ value: u.value, text: u.name, caption: `Unison · ${u.name}: ${u.sound}` })),
        },
        { param: 'mono', ...PAIR('Mono', ['Poly', 'chords play'], ['Mono', 'one note at a time, the newest']) },
        { param: 'legato', ...PAIR('Legato', ['Retrig', 'every note strikes'], ['Legato', 'a note played over a held one slides there, no new strike']) },
      ],
      strip: {
        tabs: true,
        pages: [
          {
            title: 'Filter 1', menus: ['f1Type', 'f1Slope', 'f1Loop'],
            params: ['f1Cutoff', 'f1Resonance', 'f1Vowel', 'f1Env', 'f1Drive', 'f1ToF2'],
            envelope: { stages: ['f1Attack', 'f1Decay', 'f1Sustain', 'f1Release'], curves: F1_CURVES.keys, ...FILTER_ENVELOPE },
          },
          {
            title: 'Filter 2', menus: ['f2Type', 'f2Slope', 'f2Follow', 'f2Loop'],
            params: ['f2Cutoff', 'f2Offset', 'f2Resonance', 'f2Vowel', 'f2Env', 'f2Drive'],
            envelope: { stages: ['f2Attack', 'f2Decay', 'f2Sustain', 'f2Release'], curves: F2_CURVES.keys, ...FILTER_ENVELOPE },
          },
          {
            title: 'Amp 1', menus: ['loop'], params: ['amp1Level', 'amp1Pan'],
            envelope: { stages: ['attack', 'decay', 'sustain', 'release'], curves: AMP1_CURVES.keys, ...FILTER_ENVELOPE },
          },
          {
            title: 'Amp 2', menus: ['a2Loop'], params: ['amp2Level', 'amp2Pan'],
            envelope: { stages: ['a2Attack', 'a2Decay', 'a2Sustain', 'a2Release'], curves: AMP2_CURVES.keys, ...FILTER_ENVELOPE },
          },
          { title: 'Mod', params: ['o1PitchEnv', 'o1PitchTime', 'o2PitchEnv', 'o2PitchTime'] },
          LFO1.page(['lfo1Amount']),
          LFO2.page(['lfo2Amount']),
          {
            title: 'Voice', id: 'voice', menus: ['unison', 'mono', 'legato'],
            params: ['polyphony', 'glide', 'uniDetune', 'drift', 'velocity', 'level'],
          },
        ],
      },
      params: [
        // Filter 1
        typeParam(1), slopeParam(1), loopParam('f1Loop', 'Filter 1'),
        cutoff(1), resonance(1), vowel(1), envAmount(1), drive(1),
        percent('f1ToF2', 'F1 → F2', 0, { min: 25, max: 100 }, 'How much of Filter 1\'s output also feeds Filter 2: in series.'),
        ...fStages(1), ...F1_CURVES.params,
        // Filter 2
        typeParam(2), slopeParam(2),
        {
          key: 'f2Follow', caption: 'Follow', type: 'enum', default: 'off', reactivity: 'live',
          description: 'On: Filter 2\'s cutoff is Filter 1\'s (with all its movement) plus Offset; its own Cutoff, Envelope, Key and LFO stop counting.',
        },
        loopParam('f2Loop', 'Filter 2'),
        cutoff(2),
        {
          ...signed('f2Offset', 'Offset', 'oct', 5, 0.01, 2, { min: -1, max: 2 }, 'Under Follow: Filter 2\'s cutoff this far from Filter 1\'s, in octaves.'),
          slot: 'cut2', when: { f2Follow: ['on'] },
        },
        resonance(2), vowel(2), envAmount(2), drive(2),
        ...fStages(2), ...F2_CURVES.params,
        // Amp 1: the kit's envelope
        loopParam('loop', 'Amp 1'),
        time('attack', 'Attack', 5000, 5, { min: 1, max: 1200 }, 'Amp 1: time to full level after a note on.'),
        time('decay', 'Decay', 5000, 300, { min: 80, max: 2000 }, 'Amp 1: time from full level down to the sustain level.'),
        sustain('sustain', 'Amp 1'),
        time('release', 'Release', 10000, 200, { min: 40, max: 4000 }, 'Amp 1: time to silence after a note off.'),
        ...AMP1_CURVES.params,
        decibels('amp1Level', 'Level', 'Path 1\'s level. −60 dB is off: Serial plays Filter 1 through Filter 2 only.'),
        pan('amp1Pan', 'path 1'),
        // Amp 2
        loopParam('a2Loop', 'Amp 2'),
        time('a2Attack', 'Attack', 5000, 5, { min: 1, max: 1200 }, 'Amp 2: time to full level after a note on.'),
        time('a2Decay', 'Decay', 5000, 300, { min: 80, max: 2000 }, 'Amp 2: time from full level down to the sustain level.'),
        sustain('a2Sustain', 'Amp 2'),
        time('a2Release', 'Release', 10000, 200, { min: 40, max: 4000 }, 'Amp 2: time to silence after a note off.'),
        ...AMP2_CURVES.params,
        decibels('amp2Level', 'Level', 'How loud path 2 plays in the mix. −60 dB is off.'),
        pan('amp2Pan', 'path 2'),
        // The pitch envelopes
        pitchEnv(1), pitchTime(1), pitchEnv(2), pitchTime(2),
        // LFOs
        ...LFO1.params, lfoAmount(1), ...LFO2.params, lfoAmount(2),
        // Voice
        {
          key: 'unison', caption: 'Unison', type: 'enum', default: 'off', reactivity: 'structural',
          program: { constant: 'U', values: Object.fromEntries(UNISON.map((u) => [u.value, u.sets])) },
          description: 'Stacked oscillator sets per note: Off, 2 or 4, detuned by Spread, into the same filters. Each set costs about an Osc 1 and Osc 2 more per voice.',
        },
        {
          key: 'mono', caption: 'Mono', type: 'enum', default: 'off', reactivity: 'live',
          description: 'One note at a time: a new note takes over, and letting it go returns to the one still held.',
        },
        {
          key: 'legato', caption: 'Legato', type: 'enum', default: 'off', reactivity: 'live',
          description: 'With Mono, a note played over a held one keeps the envelopes going and glides to it.',
        },
        {
          key: 'polyphony', caption: 'Voices', unit: null, type: 'int', control: 'box',
          min: 1, max: 16, default: 6, step: 1, precision: 0, curve: 'lin', reactivity: 'structural',
          description: 'How many notes can sound at once. 6 by default: each voice runs two whole paths.',
        },
        {
          key: 'glide', caption: 'Glide', unit: 'ms', type: 'float', min: 0, max: 2000, default: 0, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mapping: { min: 30, equilibrium: 0, max: 400, curveLow: 'lin', curveHigh: 'exp' },
          description: 'How long a legato note takes to slide to its pitch. 0 jumps.',
        },
        {
          key: 'uniDetune', caption: 'Spread', unit: 'ct', type: 'float', min: 0, max: 50, default: 12, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mapping: { min: 6, equilibrium: 12, max: 35 },
          na: { param: 'unison', values: ['off'], note: 'Unison is off' },
          description: 'How far the unison sets spread apart, in cents.',
        },
        {
          key: 'drift', caption: 'Drift', unit: 'ct', type: 'float', min: 0, max: 50, default: 0, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mapping: { min: 5, equilibrium: 0, max: 25 },
          description: 'An analog pair\'s tuning error: each oscillator a little off on every strike, and wandering slowly, so the two beat.',
        },
        percent('velocity', 'Velocity', 100, { min: 50, max: 0 }, 'How much a note\'s velocity moves both amps. At 0 every note is full.'),
        decibels('level', 'Level', 'How loud the synth plays, after both paths.'),
      ],
    },
    MATRIX,
  ],

  // The rails: Filter 1's Cutoff the number, its Resonance (Vowel, with Vowel) the meter; Glide and
  // Level the ladders. The bench itself is the rest of the control (screen.ts).
  screen: {
    topLeft: 'f1Cutoff', bottomLeft: 'res1', topRight: 'glide', bottomRight: 'level',
  },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'analog.dsp',
    // Every parameter is a control of the same name, but polyphony, unison and the choices built in
    // or out (they shape the program), mono and legato (the allocator's). The waves stay live: a
    // release's recipe takes at most eight program constants a module.
    controls: Object.fromEntries([
      'o1On', 'o1Shape', 'o1Octave', 'o1Semi', 'o1Detune', 'o1Level', 'o1Width', 'o1Balance', 'o1Sub', 'o1PitchEnv', 'o1PitchTime',
      'o2On', 'o2Shape', 'o2Octave', 'o2Semi', 'o2Detune', 'o2Level', 'o2Width', 'o2Sync', 'o2Balance', 'o2PitchEnv', 'o2PitchTime',
      'noiseOn', 'noiseLevel', 'noiseColor', 'noiseBalance',
      'f1Slope', 'f1Cutoff', 'f1Resonance', 'f1Vowel', 'f1Env', 'f1Drive', 'f1ToF2',
      'f1Attack', 'f1Decay', 'f1Sustain', 'f1Release', ...F1_CURVES.keys,
      'f2Slope', 'f2Follow', 'f2Cutoff', 'f2Offset', 'f2Resonance', 'f2Vowel', 'f2Env', 'f2Drive',
      'f2Attack', 'f2Decay', 'f2Sustain', 'f2Release', ...F2_CURVES.keys,
      'attack', 'decay', 'sustain', 'release', ...AMP1_CURVES.keys, 'amp1Level', 'amp1Pan',
      'a2Attack', 'a2Decay', 'a2Sustain', 'a2Release', ...AMP2_CURVES.keys, 'amp2Level', 'amp2Pan',
      ...LFO1.keys, 'lfo1Amount',
      ...LFO2.keys, 'lfo2Amount',
      ...matrixKeys(MATRIX),
      'glide', 'uniDetune', 'drift', 'velocity', 'level',
    ].map((key) => [key, key])),
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
