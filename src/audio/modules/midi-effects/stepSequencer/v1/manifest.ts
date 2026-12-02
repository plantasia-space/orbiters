import { freezeManifest, type ModuleManifest, type ModuleParam } from '../../../schema';
import { SCALE_IDS } from '../../../../../sync/tonality';
import { SCALE_NAMES } from '../../scale/v1/manifest';
import { DEFAULT_RATE, NO_SCALE, STEP_COUNT, STEP_FIELDS, defaultStep, patternKey, patternLabel, type StepField } from './steps';
import { NOTE_VALUES } from '../../../../notes/timing';
import { PATTERN_AT_PARAM, PATTERN_COUNT, PATTERN_NEXT_PARAM, PATTERN_PARAM, STEP_FIELD_RANGE } from '../../../../../rack/stepPatterns';
import { WRAP_BEATS } from '../../../engines/faust/musicalTime';

/**
 * Ephemeris · Step Sequencer (ps.stepSequencer): a row of 32 steps plays a melody on the transport's
 * steps, in the Orbiter's tonality. SPEC: ps-fe/planning/audio-modules/midi-effects/stepSequencer/SPEC.md.
 * Its screen is the Orbit (screen.ts); its pattern is edited on the instrument surface.
 *
 * The values here are the pattern that plays. The slot keeps 16 patterns beside them
 * (src/rack/stepPatterns.ts): Store copies what plays into one, a switch writes one into the values,
 * on the Orbiter's launch grid. Rate, Direction, Gate, Swing, Octave, the tonality and Euclid are the
 * module's, so a switch never changes the feel.
 */

/** While Follow is on, Root and Scale show the Orbiter's, locked; their own values wait for Follow off. */
const FOLLOWING = { param: 'followTonality', values: ['on'], note: "following the Orbiter's tonality" } as const;

/** Each step field's range, unit and caption (SPEC §8, Pattern). */
const FIELDS: Readonly<Record<StepField, { caption: string; unit?: string; precision: number; description: string }>> = {
  on: { caption: 'On', precision: 0, description: 'The step plays (1) or rests (0).' },
  note: { caption: 'Note', unit: 'st', precision: 0, description: "Semitones above the root, snapped down to the scale." },
  oct: { caption: 'Octave', unit: 'oct', precision: 0, description: 'Octaves up or down.' },
  len: { caption: 'Length', unit: 'steps', precision: 2, description: 'How long the note sounds, in steps, times Gate.' },
  vel: { caption: 'Velocity', precision: 0, description: 'How hard the note strikes.' },
  chance: { caption: 'Chance', unit: '%', precision: 0, description: 'How often the step plays; drawn the same on every peer of a room.' },
};

/** The 192 pattern parameters, step by step: on01, note01, … chance32. */
const PATTERN: ModuleParam[] = Array.from({ length: STEP_COUNT }, (_, i) => STEP_FIELDS.map((field): ModuleParam => {
  const f = { ...FIELDS[field], ...STEP_FIELD_RANGE[field] };
  return {
    key: patternKey(field, i), caption: `Step ${i + 1} · ${f.caption}`, unit: f.unit ?? null, type: field === 'len' ? 'float' : 'int',
    min: f.min, max: f.max, default: defaultStep(field, i), step: f.step, precision: f.precision, curve: 'lin',
    reactivity: 'live', pattern: true, description: f.description,
  };
})).flat();

/** A lane's length: 0 reads Loop (it follows Length). */
const laneLength = (key: string, caption: string): ModuleParam => ({
  key, caption, unit: 'steps', type: 'int', min: 0, max: 32, default: 0, step: 1, precision: 0, curve: 'lin',
  reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 7 },
  description: 'This lane loops over its own length (polymeter); Loop follows Length.',
});

/** What the surface keeps beside the steps: never a control of the unit, never mapped. */
const kept = (key: string, caption: string, min: number, max: number, dflt: number, description: string, o: { unit?: string; beats?: true } = {}): ModuleParam => ({
  // A beat is not always whole (a 7/8 bar is 3.5 beats).
  key, caption, unit: o.unit ?? null, type: o.beats ? 'float' : 'int', min, max, default: dflt, step: o.beats ? 0.001 : 1, precision: o.beats ? 3 : 0, curve: 'lin',
  reactivity: 'live', pattern: true, ui: true, description,
});

/** Which pattern plays, the switch that waits, and how far Mutate nudges. */
const PATTERNS: ModuleParam[] = [
  kept(PATTERN_PARAM, 'Pattern', 1, PATTERN_COUNT, 1, 'The pattern that plays, 1 … 16.'),
  kept(PATTERN_NEXT_PARAM, 'Pattern waiting', 0, PATTERN_COUNT, 0, "The pattern waiting for the launch grid's next boundary; 0: none."),
  kept(PATTERN_AT_PARAM, 'Pattern waiting, from', 0, WRAP_BEATS, 0, 'The beat the waiting pattern starts on (0: at once).', { beats: true }),
  kept('euclidMutate', 'Mutate', 0, 100, 30, 'How far the Mutate button nudges the written On row.', { unit: '%' }),
];

export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.stepSequencer',
  version: '1.2.0',
  domain: 'sound',
  kind: 'generator',
  type: 'Step sequencer',
  label: null,

  groups: [
    {
      id: 'play',
      caption: 'Play',
      enum: {
        param: 'direction', menu: true,
        options: [
          { value: 'forward', icon: 'module-forward', text: 'Forward', caption: 'Direction · Forward' },
          { value: 'backward', icon: 'module-backward', text: 'Backward', caption: 'Direction · Backward' },
          { value: 'pingpong', icon: 'module-pingpong', text: 'Ping-pong', caption: 'Direction · Ping-pong: the ends play once' },
          { value: 'random', icon: 'module-random', text: 'Random', caption: 'Direction · Random: the same draw on every peer' },
        ],
      },
      params: [
        {
          key: 'direction', caption: 'Direction', type: 'enum', default: 'forward', reactivity: 'live',
          description: 'Which way the steps run through the loop.',
        },
        {
          key: 'rate', caption: 'Rate', type: 'int', control: 'stepped',
          min: 0, max: NOTE_VALUES.length - 1, default: DEFAULT_RATE, step: 1, precision: 0, curve: 'lin', reactivity: 'live', mappable: false,
          description: 'How long a step is: the app\'s note values, straight, dotted and triplet. Kept while another dimension clocks it.',
        },
        {
          key: 'clock', caption: 'Clock', type: 'text', default: '', maxLength: 64, reactivity: 'live',
          description: 'Steps on another dimension\'s hits instead of a note value: `<dimension>:<voices>` (`III:1,4`), empty for the note value.',
        },
        {
          key: 'gate', caption: 'Gate', unit: '%', type: 'int', min: 10, max: 200, default: 100, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 30, equilibrium: 100, max: 200 },
          description: "Every step's length, times this.",
        },
        {
          key: 'swing', caption: 'Swing', unit: '%', type: 'int', min: 0, max: 100, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 60 },
          description: 'Delays every second step by up to half a step.',
        },
      ],
    },
    {
      id: 'loop',
      caption: 'Loop',
      strip: {
        tabs: true,
        pages: [
          { title: 'Loop', icon: 'module-loop', params: ['start', 'length'] },
          { title: 'Lanes', icon: 'module-lanes', params: ['octLength', 'lenLength', 'velLength', 'chanceLength'] },
        ],
      },
      params: [
        {
          key: 'start', caption: 'Start', type: 'int', control: 'stepped', min: 1, max: 32, default: 1, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 1, equilibrium: 1, max: 16 },
          description: 'The first step of the loop; it wraps over the 32 steps.',
        },
        {
          key: 'length', caption: 'Length', unit: 'steps', type: 'int', control: 'stepped', min: 1, max: 32, default: 16, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mapping: { min: 4, equilibrium: 16, max: 32 },
          description: 'How many steps the loop has (14 at 1/16 is a bar of 7/8).',
        },
        laneLength('octLength', 'Octave lane'),
        laneLength('lenLength', 'Length lane'),
        laneLength('velLength', 'Velocity lane'),
        laneLength('chanceLength', 'Chance lane'),
      ],
    },
    {
      id: 'pitch',
      caption: 'Pitch',
      enums: [
        {
          param: 'followTonality', toggle: true, enable: true,
          options: [
            { value: 'off', icon: 'module-follow', text: 'Follow', caption: "Follow the Orbiter's tonality · off" },
            { value: 'on', icon: 'module-follow', text: 'Follow', caption: "Follow the Orbiter's tonality · on" },
          ],
        },
        {
          param: 'keyTranspose', toggle: true, enable: true,
          options: [
            { value: 'off', icon: 'module-keys', text: 'Keys', caption: 'Keys transpose · off: while running, the keys are silent' },
            { value: 'on', icon: 'module-keys', text: 'Keys', caption: 'Keys transpose · on: the lowest held key moves the pattern' },
          ],
        },
        {
          param: 'scale', menu: true, maxRows: 7,
          options: [
            { value: NO_SCALE, text: 'No scale', caption: 'Scale · none', name: 'No scale' },
            ...SCALE_IDS.map((id) => ({ value: id, text: SCALE_NAMES[id], caption: `Scale · ${SCALE_NAMES[id]}` })),
          ],
        },
      ],
      params: [
        {
          key: 'followTonality', caption: "Follow the Orbiter's tonality", type: 'enum', default: 'on', reactivity: 'live',
          description: "On: plays in the Orbiter's tonality and follows it. Off: its own Root and Scale.",
        },
        {
          key: 'keyTranspose', caption: 'Keys transpose', type: 'enum', default: 'on', reactivity: 'live',
          description: 'While the transport runs, the lowest held key moves the pattern (60 plays it as drawn). Off: the keys are silent.',
        },
        {
          key: 'scale', caption: 'Scale', type: 'enum', default: NO_SCALE, reactivity: 'live', follows: { ...FOLLOWING, tonality: 'scale', none: NO_SCALE },
          description: 'Its own scale, while not following.',
        },
        {
          key: 'octaveShift', caption: 'Octave', unit: 'oct', type: 'int', control: 'stepped', display: 'signed',
          min: -3, max: 3, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -1, equilibrium: 0, max: 1 },
          description: 'Moves the whole pattern by octaves.',
        },
        {
          key: 'root', caption: 'Root', type: 'int', control: 'stepped', display: 'pitch-class',
          min: 0, max: 11, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live', mappable: false, follows: { ...FOLLOWING, tonality: 'root' },
          description: 'Its own root, while not following: C … B.',
        },
      ],
    },
    {
      id: 'euclid',
      caption: 'Euclid',
      enum: {
        param: 'euclid', toggle: true, enable: true,
        options: [
          { value: 'off', text: 'Euclid', caption: 'Euclid · off: the On row plays' },
          { value: 'on', text: 'Euclid', caption: 'Euclid · on: its rhythm plays in place of the On row, live' },
        ],
      },
      params: [
        {
          key: 'euclid', caption: 'Euclid', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Plays a Euclid rhythm in place of the On row, over the loop Length: nothing is written until Apply.',
        },
        {
          key: 'euclidHits', caption: 'Hits', type: 'int', control: 'stepped', min: 0, max: STEP_COUNT, default: 4, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 1, equilibrium: 4, max: 12 }, description: 'Onsets in the loop, spread as evenly as they go.',
        },
        {
          key: 'euclidRotate', caption: 'Rotate', type: 'int', control: 'stepped', min: 0, max: STEP_COUNT - 1, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 15 }, description: 'Turns the onsets later by steps.',
        },
      ],
    },
    {
      id: 'pattern',
      caption: 'Pattern',
      surface: 'steps',
      params: [...PATTERN, ...PATTERNS],
    },
  ],

  // The rails: Length the number, Direction under it, Rate at the right over the 16 patterns (the
  // screen's own corner). The orbit between them is the pattern's editor (screen.ts).
  screen: { topLeft: 'length', bottomLeft: 'direction', topRight: 'rate' },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'stepSequencer.dsp',
    controls: {
      rate: 'rate', direction: 'direction', gate: 'gate', swing: 'swing', start: 'start', length: 'length',
      octLength: 'octLength', lenLength: 'lenLength', velLength: 'velLength', chanceLength: 'chanceLength',
      octaveShift: 'octaveShift', followTonality: 'followTonality', root: 'root', scale: 'scale', keyTranspose: 'keyTranspose',
      euclid: 'euclid', euclidHits: 'euclidHits', euclidRotate: 'euclidRotate',
      ...Object.fromEntries(Array.from({ length: STEP_COUNT }, (_, i) => STEP_FIELDS.map((field) => [patternKey(field, i), patternLabel(field, i)])).flat()),
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
