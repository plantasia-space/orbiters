import { freezeManifest, type ModuleEnumOption, type ModuleManifest } from '../../../schema';
import { envelopeCurves } from '../../synthEnvelope';
import { lfoConnection } from '../../../sections';
import { WAVETABLES } from '../../../../wavetables/recipes';
import { MIDI_SOURCES, lfoSource, matrixGroup, matrixKeys, type MatrixSource, type MatrixTarget } from '../../matrix';

// Wavetable Synth — spec: ps-fe/planning/audio-modules/instruments/wavetable/SPEC.md.
// Two scanning wavetable oscillators (sixteen built-in tables × 8 frames), each with one effect (FM ·
// Sync · Warp · Fold), a sine sub, one 12 dB state-variable filter with its own envelope, an amp
// and a mod envelope, two LFOs, the modulation matrix (the instruments standard §3.3: its envelope and
// LFOs on one tab, what the player sends on the other, ten targets down) and unison. Loads as one
// sine (Sine → Saw at Position 0) through an open filter, Osc 2 and the sub off, every cell at 0 but
// the bend's two semitones.


/** The oscillators' numbers. */
export type Osc = 1 | 2;

/** The effects, in the .dsp's order. Amount stays when the effect changes. */
export const EFFECTS = Object.freeze([
  { value: 'fm', name: 'FM', sound: 'the other oscillator modulates this one\'s phase' },
  { value: 'sync', name: 'Sync', sound: 'a faster read, restarted every cycle' },
  { value: 'warp', name: 'Warp', sound: 'the cycle squeezed and stretched, a pulse width for any wave' },
  { value: 'fold', name: 'Fold', sound: 'the wave folded back on itself' },
] as const);

/** The filter types, in the .dsp's order: outputs of one state-variable filter. */
export const FILTER_TYPES = Object.freeze([
  { value: 'lp', name: 'Low-pass', icon: 'lp' },
  { value: 'bp', name: 'Band-pass', icon: 'bp' },
  { value: 'hp', name: 'High-pass', icon: 'hp' },
  { value: 'notch', name: 'Notch', icon: 'notch' },
] as const);

export { cellKey } from '../../matrix';

/** The Modulation tab's sources: the instrument's own envelope and LFOs. */
const OWN_SOURCES: readonly MatrixSource[] = Object.freeze([
  { value: 'modEnv', name: 'Mod env', short: 'Env', reads: 'the Mod envelope, 0 … 1', wide: false },
  lfoSource('lfo1', 'LFO 1', 'l1'),
  lfoSource('lfo2', 'LFO 2', 'l2'),
]);

/** Every source, the Modulation tab's then the MIDI tab's. */
export const SOURCES: readonly MatrixSource[] = Object.freeze([...OWN_SOURCES, ...MIDI_SOURCES]);

/**
 * The matrix's sound targets (rows): what it opens with, then the controls that bring their row in
 * when touched. Pitch moves both oscillators and the sub; Pitch 2 moves Osc 2 on top.
 */
export const TARGETS: readonly MatrixTarget[] = Object.freeze([
  { value: 'pitch', name: 'Pitch', short: 'Pitch', scale: 'pitch', moves: 'the pitch of both oscillators and the sub', always: true },
  { value: 'pos1', name: 'Position 1', short: 'Pos 1', scale: 'percent', moves: 'Osc 1\'s Position', of: 'pos1', always: true },
  { value: 'cutoff', name: 'Cutoff', short: 'Cutoff', scale: 'cutoff', moves: 'the cutoff', of: 'cutoff', always: true },
  { value: 'pos2', name: 'Position 2', short: 'Pos 2', scale: 'percent', moves: 'Osc 2\'s Position', of: 'pos2' },
  { value: 'pitch2', name: 'Pitch 2', short: 'Pitch 2', scale: 'pitch', moves: 'Osc 2\'s pitch alone', of: 'semi2' },
  { value: 'fx1', name: 'Effect 1', short: 'Fx 1', scale: 'percent', moves: 'Osc 1\'s effect', of: 'fxAmt1' },
  { value: 'fx2', name: 'Effect 2', short: 'Fx 2', scale: 'percent', moves: 'Osc 2\'s effect', of: 'fxAmt2' },
  { value: 'gain2', name: 'Gain 2', short: 'Gain 2', scale: 'percent', moves: 'Osc 2\'s gain', of: 'gain2' },
  { value: 'resonance', name: 'Resonance', short: 'Res', scale: 'percent', moves: 'the resonance', of: 'resonance' },
  { value: 'unison', name: 'Unison', short: 'Unison', scale: 'percent', moves: 'Unison\'s Amount', of: 'unisonAmount' },
]);
// An LFO's row comes in when its Amount is touched, or once it has an amount.
const LFO_ROWS: readonly MatrixTarget[] = ([1, 2] as const).map((n) => (
  { value: `lfo${n}`, name: `LFO ${n}`, short: `LFO ${n}`, scale: 'percent', moves: `LFO ${n}'s Amount`, of: `l${n}Amount`, wide: true }
));
const MATRIX = matrixGroup({
  modulation: { sources: OWN_SOURCES, targets: TARGETS },
  midi: [...TARGETS, ...LFO_ROWS],
});

/** The screen's two views, a display choice. */
export const VIEWS = Object.freeze([
  { value: 'rings', name: 'Rings' },
  { value: 'terrain', name: 'Terrain' },
] as const);

const OFF_ON = (caption: string, offNote: string, onNote: string) => ({
  toggle: true, enable: true,
  options: [
    { value: 'off', text: caption, caption: `${caption} · off: ${offNote}` },
    { value: 'on', text: caption, caption: `${caption} · on: ${onNote}` },
  ] satisfies ModuleEnumOption[],
}) as const;

/** A time in ms on its log travel. */
const time = (key: string, caption: string, max: number, dflt: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: 'ms', type: 'float', min: 1, max, default: dflt, step: 1, precision: 0, curve: 'exp', reactivity: 'live',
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

const small = <T extends object>(param: T) => ({ ...param, control: 'knob-s' }) as T & { control: 'knob-s' };
const box = <T extends object>(param: T) => ({ ...param, control: 'box' }) as T & { control: 'box' };

// ── The oscillators ─────────────────────────────────────────────────────────
const tableEnum = (n: Osc) => ({
  param: `table${n}`, menu: true, maxRows: 16,
  options: WAVETABLES.map((table) => ({
    value: table.key, text: `${n} ${table.caption.replace(' → ', '→').replace('Triangle', 'Tri')}`, name: `${table.category} · ${table.caption}`,
    caption: `Osc ${n} table · ${table.caption}: ${table.sound} (from the next note)`,
  })),
}) as const;
const effectEnum = (n: Osc) => ({
  param: `fx${n}`, menu: true, above: true,
  options: EFFECTS.map((effect) => ({
    value: effect.value, text: effect.name, name: effect.name,
    caption: `Osc ${n} effect · ${effect.name}: ${effect.sound}${effect.value === 'fm' ? (n === 1 ? ' (Osc 2)' : ' (Osc 1)') : ''}`,
  })),
}) as const;
const oscParams = (n: Osc) => [
  {
    key: `osc${n}On`, caption: `Osc ${n}`, type: 'enum', default: n === 1 ? 'on' : 'off', reactivity: 'live',
    description: n === 1
      ? 'Osc 1 on or off. Off it leaves the mix; its settings are kept.'
      : 'Osc 2 on or off. Off it leaves the mix, but still feeds Osc 1\'s FM; its settings are kept.',
  },
  {
    key: `table${n}`, caption: `Table ${n}`, type: 'enum', default: 'sineSaw', reactivity: 'live', mappable: false,
    description: `Osc ${n}'s wavetable: eight waves Position moves across, the tamest first. A change lands on the next note.`,
  },
  {
    // Chosen only here: only the chosen effect is built (`FX1`, `FX2`), a change rebuilds the head.
    key: `fx${n}`, caption: `Effect ${n}`, type: 'enum', default: 'fm', reactivity: 'structural',
    program: { constant: `FX${n}`, values: Object.fromEntries(EFFECTS.map((effect, i) => [effect.value, i + 1])) },
    description: `What Osc ${n}'s effect does with its Amount: FM (the other oscillator), Sync, Warp or Fold. Only the chosen one is built: a change rebuilds the instrument.`,
  },
  {
    key: `pos${n}`, caption: `Position ${n}`, unit: '%', type: 'float', min: 0, max: 100, default: 0, step: 0.1, precision: 1,
    curve: 'lin', reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 70, curveLow: 'lin', curveHigh: 'lin' },
    description: `Where Osc ${n} reads its table: 0 % its first wave (the tamest), 100 % its last, morphing between.`,
  },
  {
    key: `fxAmt${n}`, caption: `Amount ${n}`, unit: '%', type: 'float', min: 0, max: 100, default: 0, step: 1, precision: 0,
    curve: 'lin', reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 60, curveLow: 'lin', curveHigh: 'lin' },
    description: `How much Osc ${n}'s effect does. 0 is none.`,
  },
  {
    ...signed(`detune${n}`, 'Detune', 'ct', 50, 1, 0, n === 1 ? { min: -10, max: 10 } : { min: 0, max: 15 },
      n === 1 ? 'Osc 1 tuned in cents.' : 'Osc 2 tuned in cents: a few against Osc 1 is a chorus.'),
    control: 'box',
  },
  {
    key: `semi${n}`, caption: 'Semi', unit: 'st', type: 'int', min: -24, max: 24, default: 0, step: 1, precision: 0,
    curve: 'lin', display: 'signed', reactivity: 'live', control: 'box', mapping: { min: -12, equilibrium: 0, max: 12 },
    description: n === 1 ? 'Osc 1 in semitones against the key.' : 'Osc 2 in semitones against the key: also the FM ratio.',
  },
  box(n === 1
    ? percent('gain1', 'Gain', 100, { min: 60, max: 100 }, 'Osc 1\'s level in the mix (squared, so the low half is fine).')
    : percent('gain2', 'Gain', 100, { min: 40, max: 100 }, 'Osc 2\'s level in the mix while it is on (squared, so the low half is fine).')),
] as const;

// ── The envelopes ───────────────────────────────────────────────────────────
const AMP_CURVES = envelopeCurves('', 'The amp envelope\'s');
const FILTER_CURVES = envelopeCurves('f', 'The filter envelope\'s');
const MOD_CURVES = envelopeCurves('m', 'The mod envelope\'s');
// One graph size on every Mod sources tab: 300 × 34 in the smallest drawer, the library grows it to
// 86 at Medium and 120 at Full (the group's `center`).
const ENVELOPE = { place: 'above', cells: 'stacked', width: 300, height: 34 } as const;

// ── The LFOs ────────────────────────────────────────────────────────────────
// Each reads one of the Orbiter's nine (`lfoConnection`): LFO 1 its place's X, LFO 2 its Y. Each keeps
// its own Amount, after the LFO's Depth.
const LFO1 = lfoConnection({ prefix: 'l1', title: 'LFO 1' });
const LFO2 = lfoConnection({ prefix: 'l2', title: 'LFO 2', second: true });
const lfoAmount = (n: 1 | 2) => small(percent(`l${n}Amount`, 'Amount', 100, { min: 0, max: 100 }, `How much of LFO ${n} gets through to everything it moves, after the LFO's own Depth. The matrix can add to it: the mod wheel bringing the LFO in.`));

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.wavetable',
  version: '2.2.0',
  domain: 'sound',
  kind: 'instrument',
  type: 'Wavetable synth',
  label: null,
  plays: 'notes',

  groups: [
    {
      id: 'osc',
      caption: 'Oscillators',
      enums: [
        tableEnum(1), tableEnum(2), effectEnum(1), effectEnum(2),
        { param: 'osc1On', ...OFF_ON('Osc 1', 'out of the mix, its settings kept', 'in the mix') },
        { param: 'osc2On', ...OFF_ON('Osc 2', 'out of the mix (still Osc 1\'s FM source), its settings kept', 'in the mix') },
        { param: 'subOn', ...OFF_ON('Sub', 'out of the mix, its settings kept', 'in the mix') },
      ],
      // The sources' set-once numbers as a grid: rows 1 · 2 · Sub, every box one width.
      table: {
        // Spread over the group's width: every box one width, a grid (the hexagon and label take 42 px).
        columns: ['Detune', 'Semi', 'Gain'].map((caption) => ({ caption, width: 84, fill: true })),
        rows: [
          { label: '1', enable: 'osc1On', cells: ['detune1', 'semi1', 'gain1'] },
          { label: '2', enable: 'osc2On', cells: ['detune2', 'semi2', 'gain2'] },
          { label: 'Sub', enable: 'subOn', cells: [null, 'subOctave', 'subGain'] },
        ],
        rowGap: [4, 14],
      },
      strip: {
        tabs: true,
        // The tables in the title row, the effects on the line under it, the played knobs at the bottom:
        // in a drawer too short for the table over them, in a row at its right.
        pages: [{
          title: 'Oscillators', menus: ['table1', 'table2', 'fx1', 'fx2'], params: ['pos1', 'fxAmt1', 'pos2', 'fxAmt2'],
          compact: { under: 352, cols: 4, beside: true },
        }],
      },
      // Four knobs and the table's three 84 px columns (measured in the GUI design).
      width: 336,
      params: [
        ...oscParams(1), ...oscParams(2),
        {
          key: 'subOn', caption: 'Sub', type: 'enum', default: 'off', reactivity: 'live',
          description: 'The sub on or off: a sine one or two octaves under the key. Its settings are kept.',
        },
        {
          key: 'subOctave', caption: 'Octave', unit: 'oct', type: 'int', min: -2, max: -1, default: -1, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', control: 'box', mapping: { min: -2, equilibrium: -1, max: -1 },
          description: 'The sub one octave under the key, or two. A change glides.',
        },
        box(percent('subGain', 'Gain', 60, { min: 20, max: 100 }, 'The sub\'s level in the mix while it is on (squared, as the gains).')),
      ],
    },
    {
      id: 'filter',
      caption: 'Filter',
      enums: [{
        param: 'filterType',
        options: FILTER_TYPES.map((type) => ({ value: type.value, icon: type.icon, name: type.name, caption: `Filter · ${type.name} · 12 dB/oct` })),
      }],
      strip: { tabs: true, pages: [{ title: 'Filter', menus: ['filterType'], params: ['cutoff', 'resonance'], cols: 1, compact: { under: 296, cols: 2 } }] },
      params: [
        {
          key: 'filterType', caption: 'Type', type: 'enum', default: 'lp', reactivity: 'live', mappable: false,
          description: 'The filter\'s response: low-pass, band-pass, high-pass or notch, 12 dB a octave. A change glides.',
        },
        {
          key: 'cutoff', caption: 'Cutoff', unit: 'Hz', type: 'float', min: 20, max: 20000, default: 20000, step: 1, precision: 0,
          curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 400, equilibrium: 20000, max: 120, curveLow: 'exp', curveHigh: 'log' },
          description: 'The filter\'s cutoff. Open (20 kHz) a low-pass passes everything.',
        },
        percent('resonance', 'Resonance', 0, { min: 40, max: 90 }, 'The peak at the cutoff: flat at 0, a ringing Q of 25 at 100 %. Never self-oscillates.'),
      ],
      // Cutoff over Resonance (side by side in a short drawer): the group is as wide as one knob and the type glyphs.
      width: 206,
    },
    {
      id: 'mod',
      caption: 'Mod sources',
      enums: [...LFO1.enums, ...LFO2.enums],
      strip: {
        tabs: true,
        pages: [
          {
            title: 'Amp', id: 'ampEnv', params: ['velocity', 'level'],
            envelope: { stages: ['attack', 'decay', 'sustain', 'release'], curves: AMP_CURVES.keys, ...ENVELOPE },
          },
          {
            title: 'Filter', id: 'filterEnv', params: ['envAmount'],
            envelope: { stages: ['fAttack', 'fDecay', 'fSustain', 'fRelease'], curves: FILTER_CURVES.keys, ...ENVELOPE },
          },
          {
            title: 'Mod', id: 'modEnv', params: [],
            envelope: { stages: ['mAttack', 'mDecay', 'mSustain', 'mRelease'], curves: MOD_CURVES.keys, ...ENVELOPE },
          },
          { ...LFO1.page(['l1Amount']), id: 'lfo1' },
          { ...LFO2.page(['l2Amount']), id: 'lfo2' },
        ],
      },
      // The graphs' width and the tile's padding; every tab's block centred over a knob row held at 77 px.
      width: 322,
      center: { row: 77 },
      params: [
        time('attack', 'Attack', 5000, 5, { min: 1, max: 1200 }, 'Time to full level after a note on.'),
        time('decay', 'Decay', 5000, 300, { min: 80, max: 2000 }, 'Time from full level down to the sustain level.'),
        { ...percent('sustain', 'Sustain', 100, { min: 60, max: 0 }, 'The level held while the key is down.'), step: 0.1, precision: 1 },
        time('release', 'Release', 10000, 200, { min: 40, max: 4000 }, 'Time to silence after a note off.'),
        ...AMP_CURVES.params,
        small(percent('velocity', 'Velocity', 100, { min: 50, max: 0 }, 'How much a note\'s velocity moves its level. At 0 every note is full.')),
        small({
          key: 'level', caption: 'Level', unit: 'dB', type: 'float', min: -60, max: 6, default: 0, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live', mapping: { min: -12, equilibrium: 0, max: 4 }, description: 'How loud the instrument plays.',
        }),
        time('fAttack', 'Attack', 5000, 2, { min: 1, max: 800 }, 'The filter envelope\'s rise.'),
        time('fDecay', 'Decay', 5000, 400, { min: 80, max: 2500 }, 'The filter envelope\'s fall to its sustain.'),
        percent('fSustain', 'Sustain', 0, { min: 30, max: 80 }, 'Where the filter envelope holds while the key is down.'),
        time('fRelease', 'Release', 10000, 300, { min: 60, max: 3000 }, 'The filter envelope\'s fall after the key is let go.'),
        ...FILTER_CURVES.params,
        small(signed('envAmount', 'Envelope', 'oct', 5, 0.01, 2, { min: -2, max: 4 }, 'How far the filter envelope moves the cutoff, in octaves, up or down.')),
        time('mAttack', 'Attack', 5000, 1, { min: 1, max: 1500 }, 'The mod envelope\'s rise.'),
        time('mDecay', 'Decay', 5000, 800, { min: 100, max: 4000 }, 'The mod envelope\'s fall to its sustain.'),
        { ...percent('mSustain', 'Sustain', 0, { min: 0, max: 80 }, 'Where the mod envelope holds while the key is down.'), step: 0.1, precision: 1 },
        time('mRelease', 'Release', 10000, 300, { min: 60, max: 3000 }, 'The mod envelope\'s fall after the key is let go.'),
        ...MOD_CURVES.params,
        ...LFO1.params, lfoAmount(1), ...LFO2.params, lfoAmount(2),
      ],
    },
    MATRIX,
    {
      id: 'voice',
      caption: 'Voice',
      fold: true,
      // Two by two under the caption, at every drawer height: the switches, then the number boxes.
      modeGrid: 2,
      rows: 2,
      enums: [
        {
          param: 'mono', toggle: true,
          options: [
            { value: 'off', text: 'Mono', caption: 'Mono · off: chords play' },
            { value: 'on', text: 'Mono', caption: 'Mono · on: one note at a time' },
          ],
        },
        {
          param: 'legato', toggle: true,
          options: [
            { value: 'off', text: 'Legato', caption: 'Legato · off: every note strikes' },
            { value: 'on', text: 'Legato', caption: 'Legato · on: a joined note doesn\'t restart the envelopes' },
          ],
        },
        {
          param: 'unisonMode',
          options: [
            { value: 'classic', text: 'Classic', caption: 'Unison · Classic: copies detuned' },
            { value: 'position', text: 'Position', caption: 'Unison · Position: copies spread across the table' },
          ],
        },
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
          key: 'unisonMode', caption: 'Unison mode', type: 'enum', default: 'classic', reactivity: 'live',
          description: 'How the unison copies spread: Classic in pitch, Position across the table. A change glides.',
        },
        {
          key: 'polyphony', caption: 'Voices', unit: null, type: 'int', control: 'box',
          min: 1, max: 16, default: 6, step: 1, precision: 0, curve: 'lin', reactivity: 'structural',
          description: 'How many notes can sound at once. Voices × Unison is at most 16.',
        },
        small({
          key: 'glide', caption: 'Glide', unit: 'ms', type: 'float', min: 0, max: 2000, default: 0, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mapping: { min: 30, equilibrium: 0, max: 400, curveLow: 'lin', curveHigh: 'exp' },
          description: 'How long a legato note takes to slide to its pitch. 0 jumps.',
        }),
        {
          key: 'unison', caption: 'Unison', unit: null, type: 'int', control: 'box',
          min: 1, max: 4, default: 1, step: 1, precision: 0, curve: 'lin', reactivity: 'structural',
          program: { constant: 'U', perVoice: true },
          description: 'Copies of each oscillator per note, 1 (off) to 4, spread by Amount. Each copy costs about an oscillator pair more per voice.',
        },
        box({
          ...percent('unisonAmount', 'Amount', 30, { min: 0, max: 80 }, 'How far the unison copies spread: Classic up to ±50 ct, Position up to ±25 % of the table.'),
          na: { param: 'unison', values: ['1'], note: 'Unison is 1' },
        }),
      ],
    },
    {
      // The screen's view, set by the glyphs in its corner: a display choice, saved with the rack.
      id: 'screen',
      caption: 'Screen',
      onScreen: true,
      enums: [{ param: 'view', options: VIEWS.map((view) => ({ value: view.value, text: view.name, caption: `Screen · ${view.name}` })) }],
      params: [{
        key: 'view', caption: 'View', type: 'enum', default: 'rings', reactivity: 'live', ui: true,
        description: 'The screen\'s picture: Rings (each table as growth rings) or Terrain (each table as a receding stack).',
      }],
    },
  ],

  // The rails: the filter's Resonance the number, its Cutoff the meter, Level the ladder below the view
  // glyphs (they keep the top right). The waves are the rest of the control (screen.ts).
  screen: {
    topLeft: 'resonance', bottomLeft: 'cutoff', bottomRight: 'level',
  },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'wavetable.dsp',
    // Every parameter is a control of the same name, but polyphony, unison and the effects (they
    // shape the program), mono and legato (the allocator's) and view (the screen's).
    controls: Object.fromEntries([
      'osc1On', 'table1', 'pos1', 'fxAmt1', 'detune1', 'semi1', 'gain1',
      'osc2On', 'table2', 'pos2', 'fxAmt2', 'detune2', 'semi2', 'gain2',
      'subOn', 'subOctave', 'subGain',
      'filterType', 'cutoff', 'resonance',
      'attack', 'decay', 'sustain', 'release', ...AMP_CURVES.keys, 'velocity', 'level',
      'fAttack', 'fDecay', 'fSustain', 'fRelease', ...FILTER_CURVES.keys, 'envAmount',
      'mAttack', 'mDecay', 'mSustain', 'mRelease', ...MOD_CURVES.keys,
      ...LFO1.keys, 'l1Amount', ...LFO2.keys, 'l2Amount',
      ...matrixKeys(MATRIX),
      'unisonMode', 'unisonAmount', 'glide',
    ].map((key) => [key, key])),
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
