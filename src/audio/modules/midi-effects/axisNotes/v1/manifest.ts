import { freezeManifest, type ModuleManifest, type ModuleParam, type ModuleStripPage } from '../../../schema';
import { SCALE_IDS } from '../../../../../sync/tonality';
import { SCALE_NAMES } from '../../scale/v1/manifest';
import { DEFAULT_RATE } from '../../stepSequencer/v1/steps';
import { NOTE_VALUES } from '../../../../notes/timing';

/**
 * Axis Notes (ps.axisNotes): three inputs (Pitch, Velocity, Length) become notes inside set ranges,
 * on the transport's grid, whenever the Pitch input moves onto a new note. Up to three voices, each
 * with its own notes, velocity and length ranges. Any axis drives the inputs; the module knows nothing
 * of sensors. SPEC: ps-fe/planning/audio-modules/midi-effects/axisNotes/SPEC.md. Its screen is one
 * keyboard column a voice on one pitch axis (screen.ts); a tap picks the voice it edits.
 */

const OWN = { followTonality: ['off'] } as const;
const RANDOM_OFF = { param: 'randomOn', values: ['off'], note: 'Random is off' } as const;
const EXPRESSION_OFF = { param: 'expressionOn', values: ['off'], note: 'Expression is off' } as const;

/** Each voice's defaults: its notes as keys (C3 = 60), its velocity and its length in steps. A lead, a bass under it, a line over it. */
const VOICES = [
  { notes: [60, 84], vel: [40, 110], len: [0.5, 4] },
  { notes: [48, 72], vel: [50, 100], len: [1, 8] },
  { notes: [72, 96], vel: [30, 90], len: [0.25, 2] },
] as const;

const box = (key: string, caption: string, extra: Partial<ModuleParam>): ModuleParam => ({
  key, caption, type: 'int', control: 'box', step: 1, precision: 0, curve: 'lin', reactivity: 'live', ...extra,
} as ModuleParam);

const voiceParams = (v: number): ModuleParam[] => {
  const d = VOICES[v];
  const n = v + 1;
  return [
    box(`low${n}`, `Voice ${n} · Low note`, {
      display: 'note', min: 0, max: 127, default: d.notes[0], mapping: { min: d.notes[0] - 12, equilibrium: d.notes[0], max: d.notes[0] + 12 },
      description: 'The note Pitch 0 % plays. Above High, the range runs downwards.',
    }),
    box(`high${n}`, `Voice ${n} · High note`, {
      display: 'note', min: 0, max: 127, default: d.notes[1], mapping: { min: d.notes[1] - 12, equilibrium: d.notes[1], max: d.notes[1] + 12 },
      description: 'The note Pitch 100 % plays.',
    }),
    box(`velLow${n}`, `Voice ${n} · Low velocity`, {
      min: 1, max: 127, default: d.vel[0], mapping: { min: Math.max(1, d.vel[0] - 30), equilibrium: d.vel[0], max: Math.min(127, d.vel[0] + 30) },
      description: 'The velocity at Velocity 0 %. Above High, the input turns over: up plays softer.',
    }),
    box(`velHigh${n}`, `Voice ${n} · High velocity`, {
      min: 1, max: 127, default: d.vel[1], mapping: { min: Math.max(1, d.vel[1] - 30), equilibrium: d.vel[1], max: 127 },
      description: 'The velocity at Velocity 100 %.',
    }),
    box(`lenLow${n}`, `Voice ${n} · Low length`, {
      unit: 'steps', type: 'float', min: 0.25, max: 16, default: d.len[0], step: 0.25, precision: 2, curve: 'exp',
      mapping: { min: 0.25, equilibrium: d.len[0], max: 4 },
      description: 'How many steps a note rings at Length 0 %.',
    }),
    box(`lenHigh${n}`, `Voice ${n} · High length`, {
      unit: 'steps', type: 'float', min: 0.25, max: 16, default: d.len[1], step: 0.25, precision: 2, curve: 'exp',
      mapping: { min: 1, equilibrium: d.len[1], max: 16 },
      description: 'How many steps a note rings at Length 100 %.',
    }),
  ];
};

/** A voice's page: its three ranges as rows, Low · range · High, the same way round on every row. */
const voicePage = (v: number): ModuleStripPage => {
  const n = v + 1;
  return {
    title: `Voice ${n}`,
    ...(v > 0 ? { enable: `voice${n}` } : {}),
    params: [],
    table: {
      columns: [{ caption: 'Low · High', width: 196 }],
      labelWidth: 58,
      rowHeight: 30,
      rowGap: [4, 12],
      rows: [
        { label: 'Notes', cells: [{ low: `low${n}`, high: `high${n}` }] },
        { label: 'Velocity', cells: [{ low: `velLow${n}`, high: `velHigh${n}` }] },
        { label: 'Length', cells: [{ low: `lenLow${n}`, high: `lenHigh${n}` }] },
      ],
    },
  };
};

const voiceSwitch = (n: number) => ({
  param: `voice${n}`, toggle: true, enable: true,
  options: [
    { value: 'off', text: `Voice ${n}`, caption: `Voice ${n} · off` },
    { value: 'on', text: `Voice ${n}`, caption: `Voice ${n} · on: plays its own range with the same Pitch` },
  ],
}) as const;

export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.axisNotes',
  version: '1.2.0',
  domain: 'sound',
  kind: 'generator',
  type: 'Axis Notes',
  label: null,

  groups: [
    {
      id: 'play',
      caption: 'Play',
      hero: 'pitch',
      enums: [
        {
          param: 'repeat', toggle: true, enable: true,
          options: [
            { value: 'off', text: 'Repeat on hits', caption: 'Repeat on hits · off: a still Pitch is silence' },
            { value: 'on', text: 'Repeat on hits', caption: 'Repeat on hits · on: every hit plays the note the Pitch is on' },
          ],
        },
      ],
      params: [
        {
          key: 'pitch', caption: 'Pitch', unit: '%', type: 'float',
          min: 0, max: 100, default: 50, step: 0.01, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 0, equilibrium: 50, max: 100 },
          description: 'Where in each voice\'s range the note is. Moving it onto a new note plays that note on the next step.',
        },
        {
          key: 'velocity', caption: 'Velocity', unit: '%', type: 'float',
          min: 0, max: 100, default: 50, step: 0.01, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 0, equilibrium: 50, max: 100 },
          description: 'How hard the next note plays, within each voice\'s velocity range. Moving it alone plays nothing.',
        },
        {
          key: 'length', caption: 'Length', unit: '%', type: 'float',
          min: 0, max: 100, default: 50, step: 0.01, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 0, equilibrium: 50, max: 100 },
          description: 'How long the next note rings, within each voice\'s length range. Moving it alone plays nothing.',
        },
        {
          key: 'rate', caption: 'Rate', type: 'int', control: 'stepped',
          min: 0, max: NOTE_VALUES.length - 1, default: DEFAULT_RATE, step: 1, precision: 0, curve: 'lin', reactivity: 'live', mappable: false,
          description: 'The grid notes land on: the app\'s note values, straight and triplet. Kept while another dimension clocks it.',
        },
        {
          key: 'clock', caption: 'Clock', type: 'text', default: '', maxLength: 64, reactivity: 'live',
          description: 'Lands its notes on another dimension\'s hits instead of a note value: `<dimension>:<voices>` (`III:1,4`), empty for the note value.',
        },
        {
          key: 'repeat', caption: 'Repeat on hits', type: 'enum', default: 'on', reactivity: 'live',
          description: 'While another dimension clocks it. On: every hit plays the note the Pitch input is on, so a still input repeats it in the hits\' rhythm. Off: only a move onto a new note plays.',
        },
      ],
    },
    {
      id: 'ranges',
      caption: 'Ranges',
      // One tab a voice, its toggle switching it on; the screen picks the same tab by a tap on a column.
      strip: { tabs: true, steady: true, pages: [voicePage(0), voicePage(1), voicePage(2)] },
      enums: [voiceSwitch(2), voiceSwitch(3)],
      params: [
        {
          key: 'voice2', caption: 'Voice 2', type: 'enum', default: 'off', reactivity: 'live',
          description: 'A second voice: its own range, played from the same Pitch.',
        },
        {
          key: 'voice3', caption: 'Voice 3', type: 'enum', default: 'off', reactivity: 'live',
          description: 'A third voice: its own range, played from the same Pitch.',
        },
        ...voiceParams(0), ...voiceParams(1), ...voiceParams(2),
      ],
    },
    {
      id: 'tonality',
      caption: 'Tonality',
      stack: true,
      enums: [
        {
          param: 'followTonality', toggle: true, enable: true,
          options: [
            { value: 'off', icon: 'module-follow', text: 'Follow', caption: "Follow the Orbiter's tonality · off" },
            { value: 'on', icon: 'module-follow', text: 'Follow', caption: "Follow the Orbiter's tonality · on" },
          ],
        },
        {
          param: 'scale', menu: true, maxRows: 7, when: OWN,
          options: [
            { value: 'none', text: 'None', caption: 'Scale · none: every semitone' },
            ...SCALE_IDS.map((id) => ({ value: id, text: SCALE_NAMES[id], caption: `Scale · ${SCALE_NAMES[id]}` })),
          ],
        },
      ],
      params: [
        {
          key: 'followTonality', caption: "Follow the Orbiter's tonality", type: 'enum', default: 'on', reactivity: 'live',
          description: "On: the ranges' notes are the Orbiter's tonality, and follow it when it changes. Off: its own Root and Scale.",
        },
        {
          key: 'scale', caption: 'Scale', type: 'enum', default: 'major', reactivity: 'live',
          description: 'Its own scale, while not following. None: every semitone in the range.',
        },
        {
          key: 'root', caption: 'Root', type: 'int', control: 'stepped', display: 'pitch-class',
          min: 0, max: 11, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live', mappable: false,
          when: OWN,
          description: 'Its own root, while not following: C … B.',
        },
      ],
    },
    {
      id: 'random',
      caption: 'Random',
      fold: true,
      enum: {
        param: 'randomOn', toggle: true, enable: true,
        options: [
          { value: 'off', text: 'Random', caption: 'Random · off: takes nothing while off' },
          { value: 'on', text: 'Random', caption: 'Random · on: some notes skipped, velocities and lengths loosened' },
        ],
      },
      params: [
        {
          key: 'randomOn', caption: 'Random', type: 'enum', default: 'off', reactivity: 'structural',
          program: { constant: 'RANDOM', values: { off: 1, on: 2 } },
          description: 'Turns the Random section on. Off, it is not in the program at all.',
        },
        {
          key: 'chance', caption: 'Chance', unit: '%', type: 'int',
          min: 0, max: 100, default: 100, step: 1, precision: 0, curve: 'lin', reactivity: 'live', na: RANDOM_OFF,
          mapping: { min: 100, equilibrium: 100, max: 40 },
          description: 'The share of notes that play. The rest stay silent, the same on every peer in a room.',
        },
        {
          key: 'velRandom', caption: 'Velocity ±', type: 'int',
          min: 0, max: 64, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live', na: RANDOM_OFF,
          mapping: { min: 0, equilibrium: 0, max: 24 },
          description: 'Moves each note\'s velocity up or down by up to this much.',
        },
        {
          key: 'lenRandom', caption: 'Length ±', unit: '%', type: 'int',
          min: 0, max: 100, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live', na: RANDOM_OFF,
          mapping: { min: 0, equilibrium: 0, max: 50 },
          description: 'Makes each note longer or shorter by up to this share.',
        },
      ],
    },
    // Expression: plain controls an axis maps like any other (one axis may drive Velocity and the mod
    // wheel at once). The mod wheel and pressure are the host's (`host`), written to the instrument's
    // engine controls by the definition's `expression`; Slide is the .dsp's (each held key follows the
    // Pitch input). Off, nothing is written and nothing slides.
    {
      id: 'expression',
      caption: 'Expression',
      fold: true,
      enums: [
        {
          param: 'expressionOn', toggle: true, enable: true,
          options: [
            { value: 'off', text: 'Expression', caption: 'Expression · off: takes nothing while off' },
            { value: 'on', text: 'Expression', caption: 'Expression · on: the mod wheel, pressure and Slide' },
          ],
        },
        {
          param: 'slide', toggle: true, enable: true,
          options: [
            { value: 'off', text: 'Slide', caption: 'Slide · off (acts while Expression is on)' },
            { value: 'on', text: 'Slide', caption: 'Slide · on: the pitch glides between notes with the Pitch input' },
          ],
        },
      ],
      params: [
        {
          key: 'expressionOn', caption: 'Expression', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Turns the Expression section on. Off, nothing is written to the instrument and nothing slides.',
        },
        {
          key: 'modWheel', host: true, caption: 'Mod wheel', unit: '%', type: 'float',
          min: 0, max: 100, default: 0, step: 0.01, precision: 0, curve: 'lin', reactivity: 'live', na: EXPRESSION_OFF,
          mapping: { min: 0, equilibrium: 0, max: 100 },
          description: "The instrument's mod wheel. Map any axis to it, with its own range.",
        },
        {
          key: 'pressure', host: true, caption: 'Pressure', unit: '%', type: 'float',
          min: 0, max: 100, default: 0, step: 0.01, precision: 0, curve: 'lin', reactivity: 'live', na: EXPRESSION_OFF,
          mapping: { min: 0, equilibrium: 0, max: 100 },
          description: "The instrument's pressure (aftertouch), for instruments that read it. Map any axis to it.",
        },
        {
          key: 'slide', caption: 'Slide', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Each held note follows the Pitch input between two notes, so it glides like a theremin and lands on the next note.',
        },
        {
          key: 'slideAmount', caption: 'Slide amount', unit: '%', type: 'int',
          min: 0, max: 100, default: 100, step: 1, precision: 0, curve: 'lin', reactivity: 'live', na: EXPRESSION_OFF,
          mapping: { min: 0, equilibrium: 100, max: 100 },
          description: "How much of the bend's ±2 semitones Slide may use.",
        },
      ],
    },
  ],

  // No rails: the columns are the value. The corners are the picked voice's velocity (top) and
  // length (bottom) ranges, made by the screen; its notes are the two lines on the pitch axis.
  screen: { rows: true },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'axisNotes.dsp',
    controls: {
      pitch: 'pitch', velocity: 'velocity', length: 'length', rate: 'rate', repeat: 'repeat', voice2: 'voice2', voice3: 'voice3',
      followTonality: 'followTonality', scale: 'scale', root: 'root',
      low1: 'low1', high1: 'high1', low2: 'low2', high2: 'high2', low3: 'low3', high3: 'high3',
      velLow1: 'velLow1', velHigh1: 'velHigh1', velLow2: 'velLow2', velHigh2: 'velHigh2', velLow3: 'velLow3', velHigh3: 'velHigh3',
      lenLow1: 'lenLow1', lenHigh1: 'lenHigh1', lenLow2: 'lenLow2', lenHigh2: 'lenHigh2', lenLow3: 'lenLow3', lenHigh3: 'lenHigh3',
      chance: 'chance', velRandom: 'velRandom', lenRandom: 'lenRandom',
      expressionOn: 'expressionOn', slide: 'slide', slideAmount: 'slideAmount',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
