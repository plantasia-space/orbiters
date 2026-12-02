import { freezeManifest, type ModuleGroup, type ModuleManifest, type ModuleParam, type NumberParam } from '../../../schema';
import { CHOKES, PADS, PAD_DEFAULTS, PAD_NUMBERS, muteKey, nameParam, padKey, type PadNumber } from './pads';

// Analog Drum Synth — spec: ps-fe/planning/audio-modules/instruments/analogDrumSynth/SPEC.md.
// A kit of sixteen pads on the Drum Sequencer's keys, each a small subtractive voice: two morphing
// oscillators, noise, a pitch envelope, a 24 dB ladder low-pass with audio-rate cutoff mod, a 12 dB
// high-pass, drive, a one-shot attack–hold–decay amp envelope. The kit row moves every pad at once.

type Rule = (d: number, min: number, max: number) => { min: number; max: number };
/** ÷f ← d → ×g, clamped to the range. */
const times = (f: number, g = f): Rule => (d, min, max) => ({ min: Math.max(min, d / f), max: Math.min(max, d * g) });
/** d − a ← d → d + b, clamped to the range. */
const plus = (a: number, b = a): Rule => (d, min, max) => ({ min: Math.max(min, d - a), max: Math.min(max, d + b) });

interface PadSpec {
  caption: string;
  unit: string | null;
  min: number;
  max: number;
  step: number;
  precision: number;
  curve: 'lin' | 'exp';
  rule: Rule;
  display?: string;
  center?: boolean;
  description: string;
}

/** The pad set (spec §3, Pad NN): every pad has these, with its own defaults. */
const PAD_SPECS: Readonly<Record<PadNumber, PadSpec>> = {
  tune: { caption: 'Tune', unit: 'Hz', min: 20, max: 8000, step: 0.1, precision: 1, curve: 'exp', display: 'hz', rule: times(1.4), description: 'Osc 1\'s pitch, in Hz: a kick sits near 50 Hz.' },
  shape1: { caption: 'Osc 1', unit: '%', min: 0, max: 100, step: 1, precision: 0, curve: 'lin', rule: plus(20), description: 'Osc 1\'s shape: sine at 0, triangle at 33, saw at 67, square at 100, and every blend between.' },
  shape2: { caption: 'Osc 2', unit: '%', min: 0, max: 100, step: 1, precision: 0, curve: 'lin', rule: plus(20), description: 'Osc 2\'s shape, the same morph as Osc 1.' },
  interval: { caption: 'Interval', unit: 'st', min: -24, max: 24, step: 0.01, precision: 2, curve: 'lin', display: 'signed', center: true, rule: plus(2), description: 'Osc 2 against Osc 1, in semitones. Odd intervals (+6.4, +11.1) make metal.' },
  mix: { caption: '1/2 mix', unit: '%', min: 0, max: 100, step: 1, precision: 0, curve: 'lin', rule: plus(30), description: 'Osc 1 at 0, Osc 2 at 100.' },
  noise: { caption: 'Noise', unit: '%', min: 0, max: 100, step: 1, precision: 0, curve: 'lin', rule: plus(30), description: 'Tone against noise: the oscillators only at 0, noise only at 100.' },
  noisePost: { caption: 'Noise post', unit: '%', min: 0, max: 100, step: 1, precision: 0, curve: 'lin', rule: plus(40), description: 'Where the noise goes: all through the filters at 0, all past them at 100. A snare\'s crack skips the low-pass.' },
  pitch: { caption: 'Pitch env', unit: 'st', min: -24, max: 36, step: 0.1, precision: 1, curve: 'lin', display: 'signed', center: true, rule: plus(6, 12), description: 'How far above (or below) its pitch a strike starts, falling back over Pitch decay: the kick\'s sweep.' },
  pitchDecay: { caption: 'Pitch decay', unit: 'ms', min: 1, max: 2000, step: 1, precision: 0, curve: 'exp', rule: times(2), description: 'How long the pitch takes to fall back.' },
  cutoff: { caption: 'Cutoff', unit: 'Hz', min: 20, max: 20000, step: 1, precision: 0, curve: 'exp', display: 'hz', rule: times(2), description: 'Where the 24 dB low-pass starts taking away. Fully open at 20 kHz.' },
  reso: { caption: 'Resonance', unit: '%', min: 0, max: 100, step: 1, precision: 0, curve: 'lin', rule: plus(20, 30), description: 'A peak at the cutoff. Near 100 % the filter rings: a tuned ping for blocks and toms.' },
  audioMod: { caption: 'Audio mod', unit: '%', min: 0, max: 100, step: 1, precision: 0, curve: 'lin', rule: plus(20, 30), description: 'Osc 1 moves the cutoff at audio rate, up to four octaves each way: bells, cowbells, cymbals.' },
  fEnv: { caption: 'Filter env', unit: 'oct', min: -6, max: 6, step: 0.01, precision: 2, curve: 'lin', display: 'signed', center: true, rule: plus(1, 2), description: 'How far a strike opens (or closes) the cutoff, in octaves.' },
  fDecay: { caption: 'Filter decay', unit: 'ms', min: 1, max: 5000, step: 1, precision: 0, curve: 'exp', rule: times(2), description: 'How long the filter envelope takes to fall back.' },
  hp: { caption: 'High-pass', unit: 'Hz', min: 10, max: 20000, step: 1, precision: 0, curve: 'exp', display: 'hz', rule: times(2), description: 'A 12 dB high-pass after the low-pass. 10 Hz is its lowest.' },
  drive: { caption: 'Drive', unit: '%', min: 0, max: 100, step: 1, precision: 0, curve: 'lin', rule: plus(10, 30), description: 'The pad\'s output fed back before the filter: grit, then howl.' },
  attack: { caption: 'Attack', unit: 'ms', min: 0.1, max: 500, step: 0.1, precision: 1, curve: 'exp', rule: times(2, 4), description: 'How long a strike takes to reach full level.' },
  hold: { caption: 'Hold', unit: 'ms', min: 0, max: 500, step: 1, precision: 0, curve: 'lin', rule: plus(5, 40), description: 'How long the peak holds before the decay: punch.' },
  decay: { caption: 'Decay', unit: 'ms', min: 5, max: 8000, step: 1, precision: 0, curve: 'exp', rule: times(2), description: 'How long the strike takes to die away.' },
  level: { caption: 'Level', unit: 'dB', min: -60, max: 6, step: 0.1, precision: 1, curve: 'lin', display: 'db', center: true, rule: plus(12, 3), description: 'The pad\'s level in the kit.' },
  pan: { caption: 'Pan', unit: '%', min: -100, max: 100, step: 1, precision: 0, curve: 'lin', display: 'signed', center: true, rule: plus(50), description: 'Where the pad sits in the stereo kit.' },
};

/** Pad n's number parameter `base`, its suggested mapping written from its default (spec §3). */
function padParam(base: PadNumber, pad: number): NumberParam {
  const s = PAD_SPECS[base];
  const d = PAD_DEFAULTS[pad - 1][base];
  const { min, max } = s.rule(d, s.min, s.max);
  return {
    key: padKey(base, pad), caption: s.caption, unit: s.unit, type: 'float', min: s.min, max: s.max, default: d,
    step: s.step, precision: s.precision, curve: s.curve, reactivity: 'live',
    ...(s.display ? { display: s.display } : {}),
    ...(s.center ? { knob: { origin: 'center' as const } } : {}),
    mapping: { min, equilibrium: d, max, ...(s.curve === 'exp' ? { curveLow: 'exp' as const, curveHigh: 'exp' as const } : {}) },
    description: s.description,
  };
}

/** Pad n's group: the pad set, its choke group, its name (folded; the panel shows the selected pad). */
function padGroup(pad: number): ModuleGroup {
  const choke = padKey('choke', pad);
  return {
    id: `pad${String(pad).padStart(2, '0')}`,
    caption: PADS[pad - 1].name,
    fold: true,
    enums: [{
      param: choke,
      options: CHOKES.map((value) => ({ value, text: value === 'off' ? 'Off' : value, caption: value === 'off' ? 'Choke · off' : `Choke · group ${value}` })),
    }],
    params: [
      ...PAD_NUMBERS.map((base) => padParam(base, pad)),
      {
        key: choke, caption: 'Choke', type: 'enum', default: PAD_DEFAULTS[pad - 1].choke, reactivity: 'live', mappable: false,
        description: 'A strike of this pad cuts every other pad of the same group: closed hat cuts open hat.',
      },
      nameParam(pad),
    ],
  };
}

const kitOffset = (key: string, caption: string, unit: string, range: number, step: number, precision: number, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit, type: 'float', min: -range, max: range, default: 0, step, precision, curve: 'lin', display: 'signed', reactivity: 'live',
  knob: { origin: 'center' }, mapping: { min: mapping.min, equilibrium: 0, max: mapping.max }, description,
}) as const;
const kitFactor = (key: string, caption: string, mapping: { min: number; max: number }, description: string) => ({
  key, caption, unit: '%', type: 'float', min: 25, max: 400, default: 100, step: 1, precision: 0, curve: 'exp', reactivity: 'live',
  mapping: { min: mapping.min, equilibrium: 100, max: mapping.max, curveLow: 'exp', curveHigh: 'exp' }, description,
}) as const;

/** The kit row: offsets every pad takes, in each parameter's own domain (the .dsp folds them per lane). */
export const KIT_KEYS = ['tune', 'tone', 'resonance', 'audioMod', 'highPass', 'drive', 'attackScale', 'decayScale', 'velocity', 'level'] as const;

/** Every pad parameter the note layer reads: written into the lanes (the pad set) or kept there (the choke group, the mute). */
const LANE_KEYS = PADS.flatMap(({ n }) => [...PAD_NUMBERS, 'choke', 'mute'].map((base) => padKey(base, n)));

/** mute01 … mute16: a pad that never strikes, set on the screen (Shift-tap, or hold, on its ring). */
const MUTES: ModuleParam[] = PADS.map(({ n, name }) => ({
  key: muteKey(n), caption: `${name} · Mute`, type: 'int', min: 0, max: 1, default: 0, step: 1, precision: 0, curve: 'lin',
  reactivity: 'live', pattern: true, description: `${name} stays silent (1). Shift-tap its ring on the screen, or hold it.`,
}));

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.analogDrumSynth',
  version: '1.0.0',
  domain: 'sound',
  kind: 'instrument',
  type: 'Analog drum synth',
  plays: 'notes',
  notesMode: 'kit',

  groups: [
    {
      id: 'kit',
      caption: 'Kit',
      params: [
        kitOffset('tune', 'Tune', 'st', 24, 0.1, 1, { min: -7, max: 7 }, 'Every pad\'s pitch, in semitones.'),
        kitOffset('tone', 'Tone', 'oct', 4, 0.1, 1, { min: -2, max: 2 }, 'Every pad\'s cutoff, in octaves: darker down, brighter up.'),
        kitOffset('resonance', 'Resonance', '%', 100, 1, 0, { min: -30, max: 50 }, 'Added to every pad\'s Resonance.'),
        kitOffset('audioMod', 'Audio mod', '%', 100, 1, 0, { min: -30, max: 50 }, 'Added to every pad\'s Audio mod: cleaner down, metallic up.'),
        kitOffset('highPass', 'High-pass', 'oct', 4, 0.1, 1, { min: -1, max: 3 }, 'Every pad\'s high-pass, in octaves: up thins the kit.'),
        kitOffset('drive', 'Drive', '%', 100, 1, 0, { min: -15, max: 50 }, 'Added to every pad\'s Drive: cleaner down, dirtier up.'),
        kitFactor('attackScale', 'Attack', { min: 50, max: 400 }, 'Every pad\'s attack, as a factor: sharper down, softer up.'),
        kitFactor('decayScale', 'Decay', { min: 40, max: 250 }, 'Every pad\'s decays (amp, pitch, filter), as a factor: tight down, long tails up.'),
        {
          key: 'velocity', caption: 'Velocity', unit: '%', type: 'float', min: 0, max: 100, default: 100, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mapping: { min: 50, equilibrium: 100, max: 0 },
          description: 'How much a strike\'s velocity moves its level. At 0 every strike is full.',
        },
        {
          key: 'level', caption: 'Level', unit: 'dB', type: 'float', min: -60, max: 6, default: 0, step: 0.1, precision: 1,
          curve: 'lin', display: 'db', reactivity: 'live', knob: { origin: 'center', originValue: 0 }, mapping: { min: -12, equilibrium: 0, max: 4 },
          description: 'The kit\'s output level.',
        },
      ],
    },
    ...PADS.map(({ n }) => padGroup(n)),
    { id: 'mutes', caption: 'Mutes', onScreen: true, params: MUTES },
    {
      id: 'voice',
      caption: 'Voices',
      fold: true,
      params: [
        {
          key: 'polyphony', caption: 'Voices', unit: null, type: 'int', control: 'box',
          min: 1, max: 16, default: 6, step: 1, precision: 0, curve: 'lin', reactivity: 'structural',
          description: 'How many strikes can ring at once, shared by all sixteen pads.',
        },
      ],
    },
  ],

  scene: null,
  // The screen's corners: the kit's four that play best live. Tone and Drive stay where they're let go;
  // Shift as they're let go (on a phone, tap then drag) glides them back, as an effect strip does.
  screen: { topLeft: 'tune', bottomLeft: 'decayScale', topRight: 'tone', bottomRight: 'drive', momentary: ['tone', 'drive'] },
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'analogDrumSynth.dsp',
    controls: Object.fromEntries(KIT_KEYS.map((key) => [key, key])),
    lanes: LANE_KEYS,
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
