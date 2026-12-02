import { freezeManifest, type ModuleManifest, type ModuleParam, type NotApplicable } from '../../../schema';
import { PADS, PAD_COUNT, PAD_KNOBS, SNAP_TYPES, TYPES, muteKey, nn, padDefault, padKey } from './voice';

// Hybrid Drum Synth — spec: ps-fe/planning/audio-modules/instruments/hybridDrumSynth/SPEC.md.
// A kit (instruments standard §3.8): sixteen pads on the Drum Sequencer's keys, each a type built
// from an oscillator, a struck body and noise. Every pad knob's middle is its type as designed.
// The panel: the kit screen at the left picks the pad; Kit 3 × 2, the pad's set in a row, Voices folded.

/** Types without a body, without noise: the knob is dimmed with its reason (never hidden). */
const NO_BODY = TYPES.filter((t) => !t.body).map((t) => t.id);
const NO_NOISE = TYPES.filter((t) => !t.noise).map((t) => t.id);
const NO_SNAP = TYPES.filter((t) => !SNAP_TYPES.includes(t.id)).map((t) => t.id);

/** A pad's knob, every type the same way: its middle is the type as designed (spec §4). */
function padParams(pad: number): ModuleParam[] {
  const key = (base: string) => padKey(base, pad);
  const d = (base: (typeof PAD_KNOBS)[number]) => padDefault(base, pad) as number;
  const empty: NotApplicable = { param: key('type'), values: ['empty'], note: 'An empty pad is silent' };
  const na = (values: readonly string[], note: string): NotApplicable[] => [empty, { param: key('type'), values, note }];
  const tune = d('tune');
  const decay = d('decay');
  return [
    {
      key: key('type'), caption: 'Type', type: 'enum', default: String(padDefault('type', pad)), reactivity: 'live', mappable: false,
      description: 'What the pad is: a kick, a snare, a tom … Empty is silent. Changing it while the beat plays glides the sound there.',
    },
    {
      key: key('choke'), caption: 'Choke', type: 'enum', default: String(padDefault('choke', pad)), reactivity: 'live', mappable: false,
      description: 'A strike cuts every other pad of the same group: a closed hat cuts the open hat.',
    },
    {
      key: key('tune'), caption: 'Tune', unit: 'st', type: 'float', min: -24, max: 24, default: tune, step: 0.01, precision: 2,
      curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center', originValue: 0 }, na: empty,
      mapping: { min: Math.max(-24, tune - 7), equilibrium: tune, max: Math.min(24, tune + 7) },
      description: 'The pad\'s pitch, oscillator and body together, in semitones from its type as designed.',
    },
    {
      key: key('decay'), caption: 'Decay', unit: '×', type: 'float', min: 0.125, max: 8, default: decay, step: 0.01, precision: 2,
      curve: 'exp', reactivity: 'live', knob: { origin: 'center', originValue: 1 }, na: empty,
      mapping: { min: decay * 0.4, equilibrium: decay, max: Math.min(8, decay * 3), curveLow: 'exp', curveHigh: 'exp' },
      description: 'How long the pad rings, every layer, against its type as designed (×1). A longer ring is never louder.',
    },
    {
      key: key('tone'), caption: 'Tone', unit: '%', type: 'float', min: -100, max: 100, default: d('tone'), step: 1, precision: 0,
      curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center' }, na: empty,
      mapping: { min: -60, equilibrium: d('tone'), max: 60 },
      description: 'Darker or brighter: the strike, the body\'s high ring, the metal and the noise. Never the pitch.',
    },
    {
      key: key('snap'), caption: 'Snap', unit: '%', type: 'float', min: -100, max: 100, default: 0, step: 1, precision: 0,
      curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center' },
      na: na(NO_SNAP, 'Snap moves a sweep or a click: Kick, Snare, Tom and Rim'),
      mapping: { min: -60, equilibrium: 0, max: 80 },
      description: 'Softer or harder: how far the pitch falls at the strike and how loud the click is. −100 % none, +100 % double.',
    },
    {
      key: key('body'), caption: 'Body', unit: 'dB', type: 'float', min: -60, max: 12, default: d('body'), step: 0.1, precision: 1,
      curve: 'lin', display: 'db', reactivity: 'live', knob: { origin: 'center', originValue: 0 },
      na: na(NO_BODY, 'This type has no body'),
      mapping: { min: -18, equilibrium: d('body'), max: 9 },
      description: 'The struck body (skin, wood, bell or jingles) against its type as designed; −60 dB is off.',
    },
    {
      key: key('noise'), caption: 'Noise', unit: 'dB', type: 'float', min: -60, max: 12, default: 0, step: 0.1, precision: 1,
      curve: 'lin', display: 'db', reactivity: 'live', knob: { origin: 'center', originValue: 0 },
      na: na(NO_NOISE, 'This type has no noise'),
      mapping: { min: -18, equilibrium: 0, max: 9 },
      description: 'The noise (a click, the wires, air, a hiss) against its type as designed; −60 dB is off.',
    },
    {
      key: key('level'), caption: 'Level', unit: 'dB', type: 'float', min: -60, max: 6, default: 0, step: 0.1, precision: 1,
      curve: 'lin', display: 'db', reactivity: 'live', knob: { origin: 'center', originValue: 0 }, na: empty,
      mapping: { min: -12, equilibrium: 0, max: 4 },
      description: 'The pad\'s level in the kit.',
    },
    {
      key: key('pan'), caption: 'Pan', unit: '%', type: 'float', min: -100, max: 100, default: 0, step: 1, precision: 0,
      curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center' }, na: empty,
      mapping: { min: -50, equilibrium: 0, max: 50 },
      description: 'Where the pad sits in the stereo kit, equal power.',
    },
  ];
}

const PAD_NUMBERS = Array.from({ length: PAD_COUNT }, (_, i) => i + 1);

/**
 * Every parameter that reaches the .dsp only through the lanes: each pad's set, and the kit's Tune,
 * Decay and Tone folded in; the mutes keep a pad from its lane.
 */
const LANE_KEYS = ['tune', 'decay', 'tone', ...PAD_NUMBERS.flatMap((pad) => ['type', ...PAD_KNOBS, 'choke', 'mute'].map((base) => padKey(base, pad)))];

/** mute01 … mute16: a pad that never strikes, set on the screen (Shift-tap, or hold still, on its hexagon). */
const MUTES: ModuleParam[] = PAD_NUMBERS.map((pad) => ({
  key: muteKey(pad), caption: `${PADS[pad - 1].name} · Mute`, type: 'int', min: 0, max: 1, default: 0, step: 1, precision: 0, curve: 'lin',
  reactivity: 'live', pattern: true, description: `Pad ${nn(pad)} stays silent (1). Shift-tap its hexagon on the screen, or hold it still.`,
}));

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.hybridDrumSynth',
  version: '1.0.0',
  domain: 'sound',
  kind: 'instrument',
  type: 'Hybrid drum synth',
  label: null,
  plays: 'notes',
  notesMode: 'kit',

  groups: [
    {
      id: 'kit',
      caption: 'Kit',
      params: [
        {
          key: 'tune', caption: 'Tune', unit: 'st', type: 'float', min: -12, max: 12, default: 0, step: 0.01, precision: 2,
          curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -5, equilibrium: 0, max: 7 },
          description: 'Tunes the whole kit, added to every pad\'s Tune.',
        },
        {
          key: 'decay', caption: 'Decay', unit: '%', type: 'float', min: 25, max: 400, default: 100, step: 1, precision: 0,
          curve: 'exp', reactivity: 'live', knob: { origin: 'center', originValue: 100 },
          mapping: { min: 40, equilibrium: 100, max: 250, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Scales every pad\'s ring: tight below 100 %, roomy above.',
        },
        {
          key: 'tone', caption: 'Tone', unit: '%', type: 'float', min: -100, max: 100, default: 0, step: 1, precision: 0,
          curve: 'lin', display: 'signed', reactivity: 'live', knob: { origin: 'center' },
          mapping: { min: -60, equilibrium: 0, max: 60 },
          description: 'Darker or brighter, the whole kit: added to every pad\'s Tone.',
        },
        {
          key: 'highPass', caption: 'High-pass', unit: 'Hz', type: 'float', min: 10, max: 4000, default: 10, step: 1, precision: 0,
          curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 10, equilibrium: 10, max: 1200, curveHigh: 'exp' },
          description: 'A 12 dB high-pass on the whole kit: thins it out from the bottom. 10 Hz lets everything through.',
        },
        {
          key: 'velocity', caption: 'Velocity', unit: '%', type: 'float', min: 0, max: 100, default: 100, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mapping: { min: 50, equilibrium: 100, max: 0 },
          description: 'How much a strike\'s velocity moves its level. At 0 every strike is full.',
        },
        {
          key: 'level', caption: 'Level', unit: 'dB', type: 'float', min: -60, max: 6, default: 0, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live', knob: { origin: 'center', originValue: 0 },
          mapping: { min: -12, equilibrium: 0, max: 4 },
          description: 'The kit\'s output level.',
        },
      ],
    },
    {
      id: 'pad',
      caption: 'Pad',
      enums: PAD_NUMBERS.flatMap((pad) => [
        {
          param: padKey('type', pad), menu: true, maxRows: TYPES.length,
          options: TYPES.map((t) => ({ value: t.id, text: t.name, name: t.name, caption: `Type · ${t.name}` })),
        },
        {
          param: padKey('choke', pad), menu: true,
          options: [['off', 'Off', 'No choke'], ['1', '1', 'Group 1'], ['2', '2', 'Group 2'], ['3', '3', 'Group 3'], ['4', '4', 'Group 4']]
            .map(([value, text, name]) => ({ value, text: `Choke ${text}`, name, caption: `Choke · ${name}` })),
        },
      ]),
      strip: {
        select: 'screen',
        pages: PAD_NUMBERS.map((pad) => ({
          title: nn(pad),
          menu: padKey('type', pad),
          menus: [padKey('choke', pad)],
          // One row: two rows of 64 px knobs don't fit the smallest drawer.
          params: PAD_KNOBS.map((base) => padKey(base, pad)),
        })),
      },
      params: PAD_NUMBERS.flatMap(padParams),
    },
    { id: 'mutes', caption: 'Mutes', onScreen: true, params: MUTES },
    {
      id: 'voice',
      caption: 'Voices',
      fold: true,
      params: [
        {
          key: 'polyphony', caption: 'Voices', unit: null, type: 'int', control: 'box',
          min: 1, max: 16, default: 6, step: 1, precision: 0, curve: 'lin', reactivity: 'structural',
          description: 'How many pads can ring at once, shared by all sixteen.',
        },
      ],
    },
  ],

  scene: null,
  // The screen's corners: the kit's Tune and Decay on the left, Tone and High-pass on the right. A drag
  // stays where it is let go; Shift as Tone or High-pass is let go (on a phone, tap then drag) glides it back.
  screen: { topLeft: 'tune', bottomLeft: 'decay', topRight: 'tone', bottomRight: 'highPass', momentary: ['tone', 'highPass'] },
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'hybridDrumSynth.dsp',
    controls: { velocity: 'velocity', level: 'level', highPass: 'highPass' },
    lanes: LANE_KEYS,
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
