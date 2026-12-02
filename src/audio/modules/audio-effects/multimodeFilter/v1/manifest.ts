import { lfoConnection, outputGroup } from '../../../sections';
import { freezeManifest, type ModuleEnumOption, type ModuleManifest, type NotApplicable } from '../../../schema';

// Multimode Filter — spec: ps-fe/planning/audio-modules/audio-effects/multimodeFilter/SPEC.md.
// A resonant filter with an LFO (one of the Orbiter's nine, read in stereo by Phase or Spin) and an
// envelope follower moving its cutoff. Three groups: Filter · Modulation (the LFO and the Envelope as
// two tabs) · Output.

/** The responses, in the .dsp's order: it reads the option index. */
export const TYPES = Object.freeze([
  { value: 'lp', name: 'Low-pass', short: 'LP' },
  { value: 'hp', name: 'High-pass', short: 'HP' },
  { value: 'bp', name: 'Band-pass', short: 'BP' },
  { value: 'notch', name: 'Notch', short: 'Notch' },
  { value: 'morph', name: 'Morph', short: 'Morph' },
] as const);
export type FilterType = (typeof TYPES)[number]['value'];

/** The ladder offers low-pass and high-pass only; any other stored type plays as low-pass. */
export const LADDER_TYPES: readonly FilterType[] = Object.freeze(['lp', 'hp']);

const CLEAN_ONLY: NotApplicable = Object.freeze({ param: 'model', values: ['ladder'], note: 'Clean only' });

const TYPE_OPTIONS: readonly ModuleEnumOption[] = TYPES.map((t) => ({
  value: t.value,
  icon: t.value,
  caption: `Type · ${t.name}`,
  name: t.short === t.name ? t.name : `${t.name} (${t.short})`,
  ...(LADDER_TYPES.includes(t.value) ? {} : { na: CLEAN_ONLY }),
}));

const onOff = (name: string): readonly ModuleEnumOption[] => [
  { value: 'off', text: 'Off', caption: `${name} · Off` },
  { value: 'on', text: 'On', caption: `${name} · On` },
];

/** The cutoff's LFO: one of the Orbiter's nine, off until it is wanted. */
const LFO = lfoConnection({ prefix: 'lfo', title: 'LFO', off: true });

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.multimodeFilter',
  version: '1.3.0',                   // 1.1: the LFO and Envelope switches are live; 1.2: Model and Slope too; 1.3: the LFO is the Orbiter's
  domain: 'sound',
  kind: 'effect',
  type: 'Multimode filter',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'filter',
      caption: 'Filter',
      // Three menus in the caption's row: a second row of choices would not fit the 240 px drawer.
      inline: true,
      enums: [
        { param: 'type', options: TYPE_OPTIONS, menu: true },
        {
          param: 'model',
          menu: true,
          options: [
            { value: 'clean', text: 'Clean', caption: 'Model · Clean', name: 'Clean' },
            { value: 'ladder', text: 'Ladder', caption: 'Model · Ladder', name: 'Ladder' },
          ],
        },
        {
          param: 'slope',
          menu: true,
          options: [
            { value: '12', text: '12', caption: 'Slope 12 dB/oct', name: '12 dB/oct' },
            { value: '24', text: '24', caption: 'Slope 24 dB/oct', name: '24 dB/oct' },
          ],
        },
      ],
      hero: 'cutoff',
      params: [
        {
          key: 'type', caption: 'Type', type: 'enum', default: 'lp', reactivity: 'structural',
          description: 'The response: low-pass, high-pass, band-pass, notch, or Morph, which sweeps between them. The ladder offers low-pass and high-pass.',
        },
        {
          key: 'model', caption: 'Model', type: 'enum', default: 'clean', reactivity: 'live',
          description: 'The circuit: Clean is a state-variable filter that never self-oscillates; Ladder is a four-pole transistor ladder with drive that self-oscillates near full resonance.',
        },
        {
          key: 'slope', caption: 'Slope', type: 'enum', default: '12', reactivity: 'live',
          description: 'Filter steepness: 12 or 24 dB/oct.',
        },
        {
          key: 'cutoff', caption: 'Cutoff', unit: 'Hz', type: 'float',
          min: 20, max: 20000, default: 20000, step: 1, precision: 0,
          curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: {
            // Band-pass, notch and morph have no open position: they rest at 350 Hz (the default is low-pass's open 20 kHz).
            min: 150, equilibrium: 350, max: 3000, curveLow: 'exp', curveHigh: 'exp',
            byOption: {
              param: 'type',
              options: {
                lp: { min: 400, equilibrium: 20000, max: 80, curveLow: 'exp', curveHigh: 'log' },
                hp: { min: 150, equilibrium: 20, max: 2000, curveLow: 'log', curveHigh: 'exp' },
              },
            },
          },
          knob: { origin: 'start', sweep: 300 },
          description: 'The cutoff frequency, where the LFO and the envelope start from.',
        },
        {
          key: 'resonance', caption: 'Resonance', unit: '%', type: 'float',
          min: 0, max: 100, default: 0, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live',
          mapping: { min: 40, equilibrium: 0, max: 85 },
          description: 'Peak at the cutoff. Clean stays below self-oscillation; Ladder reaches it near 100 %.',
        },
        {
          key: 'morph', caption: 'Morph', unit: null, type: 'float',
          min: 0, max: 1, default: 0, step: 0.01, precision: 2,
          curve: 'lin', reactivity: 'live',
          mapping: { min: 0.5, equilibrium: 0, max: 1 },
          slot: 'character', when: { type: ['morph'], model: ['clean'] },
          description: 'With type Morph: sweeps low-pass, band-pass, high-pass, notch and back to low-pass.',
        },
        {
          key: 'drive', caption: 'Drive', unit: 'dB', type: 'float',
          min: 0, max: 24, default: 0, step: 0.5, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live',
          mapping: { min: 6, equilibrium: 0, max: 18 },
          slot: 'character', when: { model: ['ladder'] },
          description: 'On the ladder: gain into its saturating core. Level, in Output, makes it up.',
        },
      ],
    },
    {
      id: 'modulation',
      caption: 'Modulation',
      enums: [
        ...LFO.enums,
        { param: 'envEnabled', options: onOff('Envelope'), toggle: true, enable: true },
      ],
      // Two tabs, each one's hexagon its Off / On: one modulator's controls at a time. The LFO's is one
      // of the Orbiter's nine, its rate, Shape and Depth shown in place.
      strip: {
        tabs: true,
        toggle: 'hexagon',
        pages: [
          LFO.page(['lfoAmount', 'lfoPhase', 'lfoSpin']),
          { title: 'Envelope', enable: 'envEnabled', params: ['envAmount', 'envSensitivity', 'envAttack', 'envRelease'] },
        ],
      },
      params: [
        ...LFO.params,
        {
          key: 'lfoAmount', caption: 'Amount', unit: 'oct', type: 'float',
          min: 0, max: 8, default: 2, step: 0.1, precision: 1,
          curve: 'lin', reactivity: 'live',
          mapping: { min: 2, equilibrium: 0, max: 6 },
          description: 'How far the LFO sweeps the cutoff, in octaves, centred on it, after the LFO\'s own Depth.',
        },
        {
          key: 'lfoPhase', caption: 'Phase', unit: '°', type: 'float',
          min: 0, max: 360, default: 0, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', control: 'knob-s',
          mapping: { min: 90, equilibrium: 0, max: 270 },
          description: "The right channel's LFO offset from the left: 180° moves them in opposite directions. On a random Shape the two sides draw apart.",
        },
        {
          key: 'lfoSpin', caption: 'Spin', unit: '%', type: 'float',
          min: 0, max: 50, default: 0, step: 0.5, precision: 0,
          curve: 'lin', reactivity: 'live', control: 'knob-s',
          mapping: { min: 15, equilibrium: 0, max: 40 },
          description: "Runs the right channel's LFO this much faster than the left, on its own. Overrides Phase while above 0.",
        },
        {
          key: 'envEnabled', caption: 'Envelope', type: 'enum', default: 'off', reactivity: 'live',
          description: 'The envelope follower moving the cutoff, or not. It still runs while off, so the cost is the same either way and it switches while playing without a click.',
        },
        {
          key: 'envAmount', caption: 'Amount', unit: 'oct', type: 'float',
          min: -8, max: 8, default: 3, step: 0.1, precision: 1,
          curve: 'lin', reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -4, equilibrium: 0, max: 6 },
          description: 'How far the input level moves the cutoff, in octaves: above 0 hits open it, below 0 they close it.',
        },
        {
          key: 'envSensitivity', caption: 'Sensitivity', unit: 'dB', type: 'float',
          min: -40, max: 0, default: -20, step: 0.5, precision: 0,
          curve: 'lin', display: 'db', reactivity: 'live',
          mapping: { min: -30, max: -6 },
          description: 'The input level at which the envelope reaches its full Amount.',
        },
        {
          key: 'envAttack', caption: 'Attack', unit: 'ms', type: 'float',
          min: 1, max: 500, default: 10, step: 1, precision: 0,
          curve: 'exp', reactivity: 'live',
          mapping: { min: 1, max: 200, curveHigh: 'exp' },
          description: 'How fast the envelope rises with the input.',
        },
        {
          key: 'envRelease', caption: 'Release', unit: 'ms', type: 'float',
          min: 10, max: 2000, default: 200, step: 1, precision: 0,
          curve: 'exp', reactivity: 'live',
          mapping: { min: 60, max: 1500, curveLow: 'exp', curveHigh: 'exp' },
          description: 'How fast the envelope falls back when the input drops.',
        },
      ],
    },
    // The standard Output: Dry/wet (a half-wet sweep is an effect of its own) and Level.
    outputGroup({ trim: { description: 'Output make-up: resonance and drive change the level.' } }),
  ],

  // The Trail's places (the panel builds them). The crosshair is the module's own side of its LFO:
  // Amount (the trail's width) and Spin (the right trail pulling away); the rate is the bank LFO's.
  screen: { names: { lfoAmount: 'LFO amount', lfoSpin: 'LFO spin' }, topLeft: 'cutoff', topRight: 'resonance', bottomLeft: 'mix', bottomRight: 'type', crosshairs: [{ x: 'lfoAmount', y: 'lfoSpin', toggle: { x: 'lfoOn' } }] },
  scene: 'brightness',
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'multimodeFilter.dsp',
    controls: Object.fromEntries([
      'type', 'model', 'slope', 'cutoff', 'resonance', 'morph', 'drive',
      'lfoInput', 'lfoOn', 'lfoAmount', 'lfoPhase', 'lfoSpin',
      'envEnabled', 'envAmount', 'envSensitivity', 'envAttack', 'envRelease', 'mix', 'trim',
    ].map((key) => [key, key])),
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
