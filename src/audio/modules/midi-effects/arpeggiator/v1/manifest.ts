import { freezeManifest, type ModuleManifest, type ModuleParam } from '../../../schema';
import {
  DEFAULT_RATE, GRID_FIELDS, GRID_STEPS, ORDERS, ORDER_LABELS, REPEATS_INFINITE, RESTARTS, defaultGridStep, gridKey, gridLabel, type GridField,
} from './arp';
import { FIRST_BEAT_VALUE, NOTE_VALUES } from '../../../../notes/timing';

/**
 * Arpeggiator (ps.arpeggiator): plays the held notes one after another (or together) on the
 * transport's steps, in an order, across shifted cycles, with an optional rhythm grid. SPEC:
 * ps-fe/planning/audio-modules/midi-effects/arpeggiator/SPEC.md. Its screen is the Vine on the
 * staff (screen.ts); its grid is edited on the instrument surface.
 */

/** Each grid field's range, unit and caption (SPEC §8, Grid). */
const FIELDS: Readonly<Record<GridField, { caption: string; unit?: string; max: number; description: string }>> = {
  on: { caption: 'On', max: 1, description: 'The step plays (1); 0 rests, and the note waits for the next step that plays.' },
  lvl: { caption: 'Level', unit: '%', max: 100, description: "The step's loudness, times the velocity." },
  len: { caption: 'Length', unit: '%', max: 100, description: "The step's length, times Gate." },
  chord: { caption: 'Chord', max: 1, description: 'The step plays every held note at once (1).' },
};

/** The 64 grid parameters, step by step: on01, lvl01, … chord16. */
const GRID: ModuleParam[] = Array.from({ length: GRID_STEPS }, (_, i) => GRID_FIELDS.map((field): ModuleParam => {
  const f = FIELDS[field];
  return {
    key: gridKey(field, i), caption: `Step ${i + 1} · ${f.caption}`, unit: f.unit ?? null, type: 'int', min: 0, max: f.max,
    default: defaultGridStep(field), step: 1, precision: 0, curve: 'lin', reactivity: 'live', pattern: true, description: f.description,
  };
})).flat();

const OFF_ON = (caption: string, offNote: string, onNote: string, icon: string) => ({
  toggle: true, enable: true, big: true,
  options: [
    { value: 'off', icon, text: caption, caption: `${caption} · off: ${offNote}` },
    { value: 'on', icon, text: caption, caption: `${caption} · on: ${onNote}` },
  ],
}) as const;

const NO_RESTART = { param: 'restart', values: ['off'], note: 'only acts with a restart' } as const;

export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.arpeggiator',
  version: '1.1.0',
  domain: 'sound',
  kind: 'generator',
  type: 'Arpeggiator',
  label: null,
  latch: 'hold',

  groups: [
    {
      id: 'play',
      caption: 'Play',
      strip: {
        tabs: true,
        steady: true,
        labels: 'selected',
        pages: [
          { title: 'Play', icon: 'lucide-play', menu: 'order', params: ['rate', 'gate', 'swing'], hero: 'rate' },
          { title: 'Shift', icon: 'lucide-trending-up', menu: 'shiftMode', params: ['distance', 'distanceDeg', 'steps'] },
          { title: 'Velocity', icon: 'lucide-signal', params: ['velAmount', 'velFixed', 'velRandom'] },
          { title: 'Cycle', icon: 'lucide-repeat', menu: 'restart', params: ['repeats', 'crescendo'] },
        ],
      },
      enums: [
        {
          param: 'order', menu: true, above: true, maxRows: 7,
          options: ORDERS.map((order) => ({ value: order, icon: `module-ord-${order.toLowerCase()}`, text: ORDER_LABELS[order], name: ORDER_LABELS[order], caption: `Order · ${ORDER_LABELS[order]}` })),
        },
        {
          param: 'shiftMode', above: true,
          options: [
            { value: 'semitones', text: 'st', caption: 'Shift by semitones' },
            { value: 'degrees', text: 'deg', caption: "Shift by degrees of the Orbiter's scale" },
            { value: 'inversions', text: 'inv', caption: 'Shift by inversions' },
          ],
        },
        {
          param: 'restart', menu: true, above: true,
          options: RESTARTS.map((restart) => ({ value: restart.id, text: restart.label, name: restart.label, caption: `Restart every · ${restart.label}` })),
        },
      ],
      params: [
        {
          key: 'order', caption: 'Order', type: 'enum', default: 'up', reactivity: 'live',
          description: 'The order the held notes play in, from the next step.',
        },
        {
          key: 'rate', caption: 'Rate', type: 'int', control: 'stepped',
          min: FIRST_BEAT_VALUE, max: NOTE_VALUES.length - 1, default: DEFAULT_RATE, step: 1, precision: 0, curve: 'lin', reactivity: 'live', mappable: false,
          description: 'How long a step is: straight, dotted and triplet note values. Kept while another dimension clocks it.',
        },
        {
          key: 'clock', caption: 'Clock', type: 'text', default: '', maxLength: 64, reactivity: 'live',
          description: 'Plays its next note on another dimension\'s hits instead of a note value: `<dimension>:<voices>` (`III:1,4`), empty for the note value.',
        },
        {
          key: 'gate', caption: 'Gate', unit: '%', type: 'int', min: 1, max: 150, default: 50, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', knob: { marks: [100] }, mapping: { min: 20, equilibrium: 50, max: 100 },
          description: 'How long each note sounds, as a share of its step. Over 100 % it overlaps the next (legato).',
        },
        {
          key: 'swing', caption: 'Swing', unit: '%', type: 'int', min: 0, max: 100, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 60 },
          description: 'Delays every second step by up to half a step.',
        },
        {
          key: 'shiftMode', caption: 'Shift by', type: 'enum', default: 'semitones', reactivity: 'live',
          description: 'How each cycle after the first moves: by semitones, by degrees of the scale, or to the next inversion.',
        },
        {
          key: 'distance', caption: 'Distance', unit: 'st', type: 'int', control: 'stepped', display: 'signed',
          min: -24, max: 24, default: 12, step: 1, precision: 0, curve: 'lin', reactivity: 'live', knob: { origin: 'center' },
          slot: 'distance', when: { shiftMode: ['semitones'] }, mapping: { min: 7, equilibrium: 12, max: 24 },
          description: 'How far each shifted cycle moves, in semitones.',
        },
        {
          key: 'distanceDeg', caption: 'Distance', unit: 'deg', type: 'int', control: 'stepped', display: 'signed',
          min: -14, max: 14, default: 7, step: 1, precision: 0, curve: 'lin', reactivity: 'live', knob: { origin: 'center' },
          slot: 'distance', when: { shiftMode: ['degrees'] }, mapping: { min: 2, equilibrium: 7, max: 14 },
          description: "How far each shifted cycle moves, in degrees of the Orbiter's scale.",
        },
        {
          key: 'steps', caption: 'Steps', type: 'int', control: 'stepped',
          min: 0, max: 8, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 3 },
          description: 'How many shifted cycles follow the played one. 0 plays the held pitches only.',
        },
        {
          key: 'velAmount', caption: 'Played', unit: '%', type: 'int', min: 0, max: 100, default: 100, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 100, max: 100 },
          description: 'How much of the played velocity is kept; the rest is Fixed.',
        },
        {
          key: 'velFixed', caption: 'Fixed', type: 'int', control: 'box', min: 1, max: 127, default: 100, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', na: { param: 'velAmount', values: ['100'], note: 'only heard below Played 100 %' },
          mapping: { min: 64, equilibrium: 100, max: 127 },
          description: 'The velocity every note leans to below Played 100 %.',
        },
        {
          key: 'velRandom', caption: 'Random', unit: '%', type: 'int', min: 0, max: 100, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 50 },
          description: 'Moves each velocity up or down at random, the same on every peer.',
        },
        {
          key: 'restart', caption: 'Restart every', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Where the line starts again: every beat, bar or few bars. Off counts from the start.',
        },
        {
          key: 'repeats', caption: 'Repeats', unit: '×', type: 'int', control: 'stepped',
          min: 1, max: REPEATS_INFINITE, default: REPEATS_INFINITE, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          na: NO_RESTART, mapping: { min: 1, equilibrium: REPEATS_INFINITE, max: REPEATS_INFINITE },
          description: 'How many figures play after each restart before it rests. ∞ never rests.',
        },
        {
          key: 'crescendo', caption: 'Crescendo', unit: '/ figure', type: 'int', control: 'stepped', display: 'signed',
          min: -32, max: 32, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live', knob: { origin: 'center' },
          na: NO_RESTART, mapping: { min: -16, equilibrium: 0, max: 16 },
          description: 'Added to the velocity for each figure since the restart.',
        },
      ],
    },
    {
      id: 'switches',
      caption: '',
      enums: [
        { param: 'hold', ...OFF_ON('Hold', 'the line stops when the keys are released', 'the line keeps playing after the keys are released', 'lucide-pin') },
        { param: 'grid', ...OFF_ON('Grid', 'every step plays', 'the 16-step pattern shapes the rhythm', 'lucide-columns-4') },
      ],
      params: [
        {
          key: 'hold', caption: 'Hold', type: 'enum', default: 'off', reactivity: 'live',
          description: 'The notes keep playing after the keys are released, until the next chord.',
        },
        {
          key: 'grid', caption: 'Grid', type: 'enum', default: 'off', reactivity: 'live',
          description: 'A 16-step pattern shapes the rhythm: rests, levels, lengths and chords.',
        },
      ],
    },
    {
      id: 'pattern',
      caption: 'Grid',
      surface: 'arpeggio',
      params: [
        {
          key: 'gridLength', caption: 'Length', unit: 'steps', type: 'int', control: 'stepped',
          min: 1, max: GRID_STEPS, default: GRID_STEPS, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 4, equilibrium: GRID_STEPS, max: GRID_STEPS },
          description: 'How many grid steps loop.',
        },
        ...GRID,
      ],
    },
  ],

  // No rails (the staff runs the width): the corners are the captions; the crosshair over the staff
  // swings every second step across and moves each shifted cycle up or down.
  screen: {
    rows: true, topLeft: 'order', topRight: 'rate', bottomLeft: 'gate', bottomRight: 'steps',
    names: { steps: 'Cycles' },
    crosshairs: [{ x: 'swing', y: 'distance' }],
  },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'arpeggiator.dsp',
    controls: {
      order: 'order', rate: 'rate', gate: 'gate', swing: 'swing', shiftMode: 'shiftMode', distance: 'distance', distanceDeg: 'distanceDeg',
      steps: 'steps', velAmount: 'velAmount', velFixed: 'velFixed', velRandom: 'velRandom', restart: 'restart', repeats: 'repeats',
      crescendo: 'crescendo', hold: 'hold', grid: 'grid', gridLength: 'gridLength',
      ...Object.fromEntries(Array.from({ length: GRID_STEPS }, (_, i) => GRID_FIELDS.map((field) => [gridKey(field, i), gridLabel(field, i)])).flat()),
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
