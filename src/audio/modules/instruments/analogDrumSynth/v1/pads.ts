/**
 * The Analog Drum Synth's pads: their keys and names, the default kit, the pad set's parameters, and
 * each pad's values as its lane takes them. Pure: the note layer calls `kitPads` whenever a value it
 * reads changes; the manifest, the keymap and the panel read the same tables.
 *
 * Every conversion that would cost a logarithm or a transcendental function in the voice is made here,
 * once per change: the pad's Hz to a key and to octaves, dB to a gain, the pan to two gains, the tone ↔
 * noise and pre ↔ post balances to three gains. The .dsp adds, multiplies and reads tables.
 */
import { textValue, type KitPad, type ParamValues, type TextParam } from '../../../schema';

/** One pad on its key (the Drum Sequencer's voices 1 … 16, their General MIDI keys) and its default name. */
export interface PadInfo {
  /** 1 … 16. */
  n: number;
  key: number;
  name: string;
}

export const PADS: readonly PadInfo[] = Object.freeze(([
  [36, 'Kick'], [38, 'Snare'], [37, 'Rim'], [39, 'Clap'],
  [42, 'Closed hat'], [46, 'Open hat'], [45, 'Low tom'], [47, 'Mid tom'],
  [50, 'High tom'], [51, 'Ride'], [49, 'Crash'], [70, 'Shaker'],
  [54, 'Tambourine'], [76, 'Block'], [40, 'Soft snare'], [55, 'Splash'],
] as const).map(([key, name], i) => Object.freeze({ n: i + 1, key, name })));

export const PAD_COUNT = PADS.length;
/** A pad's name: at most this many characters. */
export const NAME_LENGTH = 12;
/** `01` … `16`. */
export const nn = (pad: number): string => String(pad).padStart(2, '0');
/** A pad's stored key: `tune01`, `name16`. */
export const padKey = (base: string, pad: number): string => `${base}${nn(pad)}`;

/** A pad's mute (0 / 1): set on the screen, a muted pad never strikes. */
export const muteKey = (pad: number): string => padKey('mute', pad);
export const padMuted = (values: ParamValues, pad: number): boolean => number(values[muteKey(pad)], 0) >= 1;

/** The choke groups, in the menu's order: Off, then 1 … 4. */
export const CHOKES = Object.freeze(['off', '1', '2', '3', '4'] as const);

/** The pad set's numbers, in the panel's order. */
export const PAD_NUMBERS = [
  'tune', 'shape1', 'shape2', 'interval', 'mix', 'noise', 'noisePost', 'pitch', 'pitchDecay', 'cutoff', 'reso', 'audioMod',
  'fEnv', 'fDecay', 'hp', 'drive', 'attack', 'hold', 'decay', 'level', 'pan',
] as const;
export type PadNumber = (typeof PAD_NUMBERS)[number];
type PadValues = Record<PadNumber, number> & { choke: (typeof CHOKES)[number] };

/** A pad's value when the default kit doesn't list one. */
const BASE: PadValues = {
  tune: 200, shape1: 0, shape2: 0, interval: 0, mix: 0, noise: 0, noisePost: 0, pitch: 0, pitchDecay: 50, cutoff: 20000, reso: 0,
  audioMod: 0, fEnv: 0, fDecay: 200, hp: 10, drive: 0, attack: 0.1, hold: 0, decay: 300, level: 0, pan: 0, choke: 'off',
};

/** The default kit, pad by pad: what differs from BASE. Osc 2 takes Osc 1's shape unless it says. */
const KIT: readonly Partial<PadValues>[] = [
  { tune: 50, pitch: 24, pitchDecay: 40, hold: 10, decay: 450, drive: 15 },
  { tune: 185, shape1: 33, shape2: 33, interval: 9, mix: 35, noise: 55, noisePost: 60, pitch: 5, pitchDecay: 20, cutoff: 8000, hp: 150, decay: 180 },
  { tune: 1700, shape1: 100, shape2: 100, interval: 5.1, mix: 50, cutoff: 3000, reso: 60, hp: 500, decay: 25 },
  { noise: 100, cutoff: 1200, reso: 40, fEnv: 1, fDecay: 30, hp: 600, decay: 220, level: -2 },
  { tune: 400, shape1: 100, shape2: 100, interval: 6.4, mix: 50, noise: 30, cutoff: 9000, audioMod: 40, hp: 7000, decay: 50, choke: '1', pan: 15 },
  { tune: 400, shape1: 100, shape2: 100, interval: 6.4, mix: 50, noise: 30, cutoff: 9000, audioMod: 40, hp: 7000, decay: 420, choke: '1', pan: 15 },
  { tune: 90, shape2: 33, interval: 12, mix: 15, pitch: 7, pitchDecay: 80, cutoff: 6000, decay: 350, pan: -25 },
  { tune: 130, shape2: 33, interval: 12, mix: 15, pitch: 7, pitchDecay: 70, cutoff: 6000, decay: 300, pan: -5 },
  { tune: 180, shape2: 33, interval: 12, mix: 15, pitch: 7, pitchDecay: 60, cutoff: 6000, decay: 260, pan: 15 },
  { tune: 520, shape1: 100, shape2: 100, interval: 11.1, mix: 50, noise: 15, cutoff: 9000, audioMod: 50, hp: 5000, decay: 1400, pan: -30 },
  { tune: 460, shape1: 100, shape2: 100, interval: 6.9, mix: 50, noise: 40, cutoff: 9000, audioMod: 60, hp: 4000, decay: 1800, pan: 30 },
  { noise: 100, hp: 6000, attack: 15, decay: 80 },
  { tune: 2200, shape1: 100, shape2: 100, interval: 7.7, mix: 50, noise: 40, cutoff: 10000, audioMod: 30, hp: 8000, decay: 150, pan: 40 },
  { tune: 900, shape1: 33, shape2: 33, pitch: 2, pitchDecay: 5, cutoff: 1800, reso: 80, hp: 300, decay: 40, pan: -40 },
  { tune: 200, shape1: 33, shape2: 33, interval: 9, mix: 35, noise: 40, noisePost: 40, pitch: 3, pitchDecay: 20, cutoff: 4000, hp: 150, decay: 120, level: -4 },
  { tune: 560, shape1: 100, shape2: 100, interval: 6.9, mix: 50, noise: 40, cutoff: 9000, audioMod: 60, hp: 5000, decay: 600, pan: 45 },
];

/** Pad n's defaults (1 … 16). */
export const PAD_DEFAULTS: readonly Readonly<PadValues>[] = Object.freeze(KIT.map((own) => Object.freeze({
  ...BASE, ...own, shape2: own.shape2 ?? own.shape1 ?? BASE.shape2,
})));

/** The kit row's defaults, the neutral ones: the kit's values only move the pads away from theirs. */
export const KIT_DEFAULTS = Object.freeze({
  tune: 0, tone: 0, resonance: 0, audioMod: 0, highPass: 0, drive: 0, attackScale: 100, decayScale: 100, velocity: 100, level: 0,
});

/** A pad's name parameter (a text): what its key is called everywhere, the author's to change. */
export const nameParam = (pad: number): TextParam => ({
  key: padKey('name', pad), caption: 'Name', type: 'text', default: PADS[pad - 1].name, maxLength: NAME_LENGTH, reactivity: 'live',
  description: 'The pad\'s name: shown on the pad and wherever its key is named (the Drum Sequencer, the Piano Roll). Empty reads as the default.',
});

/** A pad's name at these values (the default when empty). */
export const padName = (values: ParamValues, pad: number): string => textValue(nameParam(pad), values[padKey('name', pad)]);
/** Six characters at most: a key's short name. */
export const padShort = (values: ParamValues, pad: number): string => padName(values, pad).slice(0, 6).trimEnd();

const number = (value: unknown, fallback: number): number => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : fallback;
};
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

/** Pad n's stored value of `base`, its default when absent. */
export const padValue = (values: ParamValues, pad: number, base: PadNumber): number => number(values[padKey(base, pad)], PAD_DEFAULTS[pad - 1][base]);

/** Pad n's choke group, 0 (Off) … 4. */
export function padChoke(values: ParamValues, pad: number): number {
  const stored = String(values[padKey('choke', pad)] ?? PAD_DEFAULTS[pad - 1].choke);
  const index = CHOKES.indexOf(stored as (typeof CHOKES)[number]);
  return index < 0 ? CHOKES.indexOf(PAD_DEFAULTS[pad - 1].choke) : index;
}

/** The kit's time factors (Attack, Decay), 0.25 … 4. */
const scale = (values: ParamValues, key: 'attackScale' | 'decayScale'): number => clamp(number(values[key], 100), 25, 400) / 100;

/** The voice's ring after the amp envelope has run: the hard zero at −60 dB, plus the steal's fade. */
const TAIL_SECONDS = 0.005;

/** How long a strike of pad n keeps its lane, seconds: the amp envelope at the kit's factors, then 5 ms. */
export function padBusy(values: ParamValues, pad: number): number {
  const ms = padValue(values, pad, 'attack') * scale(values, 'attackScale') + padValue(values, pad, 'hold')
    + padValue(values, pad, 'decay') * scale(values, 'decayScale');
  return ms / 1000 + TAIL_SECONDS;
}

/** The golden ratio's fraction: pads struck on one sample don't start their oscillators in phase. */
const GOLDEN = 0.6180339887;

/**
 * Pad n's values as its lane's controls take them (the .dsp's `<name><lane>`, tagged `ps_notes:lane`):
 * keys, octaves, fractions, seconds and gains, never Hz or dB. The kit row stays in the .dsp.
 */
export function padLanes(values: ParamValues, pad: number): Record<string, number> {
  const v = (base: PadNumber) => padValue(values, pad, base);
  const log2 = (hz: number) => Math.log2(hz);
  const n = clamp(v('noise'), 0, 100) / 100;
  const q = clamp(v('noisePost'), 0, 100) / 100;
  const gN = Math.sin(n * Math.PI / 2);
  const theta = (clamp(v('pan'), -100, 100) / 100 + 1) * Math.PI / 4;
  return {
    tuneKey: 69 + 12 * log2(clamp(v('tune'), 20, 8000) / 440),
    shapeA: clamp(v('shape1'), 0, 100) / 100,
    shapeB: clamp(v('shape2'), 0, 100) / 100,
    interval: clamp(v('interval'), -24, 24),
    mix: clamp(v('mix'), 0, 100) / 100,
    // Tone ↔ noise, then the noise pre ↔ post the filters: constant power both ways.
    gTone: Math.cos(n * Math.PI / 2),
    gPre: gN * Math.cos(q * Math.PI / 2),
    gPost: gN * Math.sin(q * Math.PI / 2),
    pitch: clamp(v('pitch'), -24, 36),
    pitchDecay: clamp(v('pitchDecay'), 1, 2000) / 1000,
    cutoffOct: log2(clamp(v('cutoff'), 20, 20000)),
    reso: clamp(v('reso'), 0, 100) / 100,
    audioMod: clamp(v('audioMod'), 0, 100) / 100,
    fEnv: clamp(v('fEnv'), -6, 6),
    fDecay: clamp(v('fDecay'), 1, 5000) / 1000,
    hpOct: log2(clamp(v('hp'), 10, 20000)),
    drive: clamp(v('drive'), 0, 100) / 100,
    attack: clamp(v('attack'), 0.1, 500) / 1000,
    hold: clamp(v('hold'), 0, 500) / 1000,
    decay: clamp(v('decay'), 5, 8000) / 1000,
    levelGain: 10 ** (clamp(v('level'), -60, 6) / 20),
    panL: Math.cos(theta),
    panR: Math.sin(theta),
    phase: (GOLDEN * pad) % 1,
  };
}

const OSC_PITCH = Object.freeze({ keys: Object.freeze(['tuneKey']) });

/**
 * The kit's pads at these values (the definition's `kit`): every pad that isn't muted sounds, each on
 * its key. A muted pad is left out, so its key reaches no lane: it takes no voice and chokes nothing.
 */
export function kitPads(values: ParamValues): readonly KitPad[] {
  return PADS.filter(({ n }) => !padMuted(values, n)).map(({ n, key }) => {
    const lanes = padLanes(values, n);
    // A strike's tune moves the oscillators (their key); a pad that is all noise, unmodulated, has no pitch.
    const pitched = lanes.gTone > 1e-6 || lanes.audioMod > 0;
    return { key, lanes, busy: padBusy(values, n), choke: padChoke(values, n), ...(pitched ? { pitch: OSC_PITCH } : null) };
  });
}

/** A pad's values with the kit row folded in, as the voice plays them (the screen and the panel's readouts). */
export function padNow(values: ParamValues, pad: number) {
  const v = (base: PadNumber) => padValue(values, pad, base);
  const kit = (key: keyof typeof KIT_DEFAULTS) => number(values[key], KIT_DEFAULTS[key]);
  const a = scale(values, 'attackScale');
  const d = scale(values, 'decayScale');
  return {
    tune: v('tune') * 2 ** (kit('tune') / 12),
    cutoff: clamp(v('cutoff') * 2 ** kit('tone'), 20, 20000),
    hp: clamp(v('hp') * 2 ** kit('highPass'), 10, 20000),
    reso: clamp(v('reso') + kit('resonance'), 0, 100),
    audioMod: clamp(v('audioMod') + kit('audioMod'), 0, 100),
    drive: clamp(v('drive') + kit('drive'), 0, 100),
    attack: v('attack') * a,
    hold: v('hold'),
    decay: v('decay') * d,
    pitchDecay: v('pitchDecay') * d,
    fDecay: v('fDecay') * d,
  };
}

/** The amp envelope at t ms after a strike, 0 … 1 (spec §4.6): attack, hold, then linear in dB to −60 dB, then 0. */
export function ampAt(pad: { attack: number; hold: number; decay: number }, t: number): number {
  if (t < 0) return 0;
  if (t < pad.attack) return t / Math.max(0.1, pad.attack);
  const u = t - pad.attack - pad.hold;
  if (u < 0) return 1;
  return u >= pad.decay ? 0 : 10 ** (-3 * u / Math.max(1, pad.decay));
}
