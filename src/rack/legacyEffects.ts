// The old engine's effects (the deleted Tone catalogue), reduced to what the backfill of Orbiters
// released on it reads: each preset those Orbiters used, what it fixed and which parameters its axis
// moved, and the new module each one becomes. Pure data; legacy.ts reads it.
//
// Only WHICH parameters an old axis moved carries over: each becomes a mapping of the new module's
// matching parameter, shaped as the module suggests for a new mapping (at rest it has no effect,
// each end clearly something), so every converted axis is heard and rests as a bypass. The old
// ranges are not kept: many moved too little to hear on the new modules.

export interface LegacyPreset {
  /** What the preset fixed (an LFO's shape, a delay's note value, a filter's type). */
  fixed?: Readonly<Record<string, string | number>>;
  /** The old parameters its axis moved. */
  moves: readonly string[];
}

export interface LegacyEffect {
  presets: Readonly<Record<string, LegacyPreset>>;
  /** The new module. */
  moduleId: string;
  /** Its values that no axis moves, from the preset's fixed choices. */
  statics: (fixed: Readonly<Record<string, string | number>>) => Record<string, string | number>;
  /** Old parameter → the new one it becomes; null: no counterpart, dropped (the report lists it). */
  params: Readonly<Record<string, string | null>>;
  /** It sounds only roughly like the old one (the report says so). */
  approximate?: true;
}

/** The delay's note values (its `rate` steps), by the old Tone notation. */
const DELAY_RATE: Readonly<Record<string, number>> = Object.freeze({ '4n': 2, '8n': 5, '16n': 8 });

const lfoFilter = ['baseFrequency', 'depth', 'wet', 'frequency'] as const;

export const LEGACY_EFFECTS: Readonly<Record<string, LegacyEffect>> = Object.freeze({
  'tone.autofilter': {
    presets: {
      square: { fixed: { type: 'square' }, moves: lfoFilter },
      triangle: { fixed: { type: 'triangle' }, moves: lfoFilter },
      sine: { fixed: { type: 'sine' }, moves: lfoFilter },
    },
    moduleId: 'ps.multimodeFilter',
    // Its LFO is one of the Orbiter's nine now: on, at that LFO's rate and Shape (the old shape and
    // the old axis on the rate are not the module's to keep).
    statics: () => ({ type: 'lp', lfoOn: 'on' }),
    params: { baseFrequency: 'cutoff', depth: 'lfoAmount', frequency: null, wet: 'mix' },
  },
  'tone.autopanner': {
    presets: { triangle: { fixed: { type: 'triangle' }, moves: ['depth', 'frequency'] } },
    moduleId: 'ps.autoPanner',
    statics: () => ({}),
    // Its rate and Shape are the Orbiter LFO's it reads now, not the module's: the old axis on the
    // rate is dropped.
    params: { depth: 'amount', frequency: null },
  },
  'tone.autowah': {
    presets: {
      soft: { moves: ['sensitivity', 'baseFrequency', 'octaves', 'wet'] },
      wide: { moves: ['sensitivity', 'baseFrequency', 'octaves', 'wet'] },
    },
    moduleId: 'ps.multimodeFilter',
    // The old wah's narrow peak (Q 6).
    statics: () => ({ type: 'bp', envEnabled: 'on', resonance: 85 }),
    params: { baseFrequency: 'cutoff', octaves: 'envAmount', sensitivity: 'envSensitivity', wet: 'mix' },
    approximate: true,
  },
  'tone.biquadFilter': {
    presets: {
      lowpass: { fixed: { type: 'lowpass' }, moves: ['frequency'] },
      highpass: { fixed: { type: 'highpass' }, moves: ['frequency'] },
    },
    moduleId: 'ps.multimodeFilter',
    statics: (fixed) => ({ type: fixed.type === 'highpass' ? 'hp' : 'lp' }),
    params: { frequency: 'cutoff' },
  },
  'tone.bitcrusher': {
    presets: {
      smooth: { moves: ['bits', 'wet'] },
      grit: { moves: ['bits', 'wet'] },
      shatter: { moves: ['bits', 'wet'] },
    },
    moduleId: 'ps.bitcrusher',
    statics: () => ({}),
    params: { bits: 'resolution', wet: 'mix' },
  },
  'tone.chebyshev': {
    presets: { ridge: { moves: ['order', 'wet'] } },
    moduleId: 'ps.waveshaper',
    statics: () => ({}),
    params: { order: 'amount', wet: 'mix' },
    approximate: true,
  },
  'tone.chorus': {
    presets: { deep: { moves: ['depth', 'frequency', 'delayTime', 'wet'] } },
    moduleId: 'ps.chorus',
    statics: () => ({ mode: 'classic' }),
    // Its rate is the Orbiter LFO's it reads now: the old axis on it is dropped.
    params: { depth: 'depth', frequency: null, delayTime: null, wet: 'mix' },
  },
  'tone.distortion': {
    presets: { warm: { moves: ['distortion', 'wet'] } },
    moduleId: 'ps.saturator',
    statics: () => ({ character: 'warm' }),
    params: { distortion: 'drive', wet: 'mix' },
    approximate: true,
  },
  'tone.eq3': {
    presets: { high: { fixed: { frequency: 3500 }, moves: ['gain'] } },
    moduleId: 'ps.parametricEq',
    // Band 7 is a high shelf; it starts at 3500 Hz, where the old preset sat.
    statics: (fixed) => ({ band7On: 'on', band7Shape: 'highShelf', band7Freq: Number(fixed.frequency ?? 3500) }),
    params: { gain: 'band7Gain' },
  },
  'tone.frequencyshifter': {
    presets: { up: { moves: ['frequency', 'wet'] } },
    moduleId: 'ps.frequencyShifter',
    statics: () => ({}),
    params: { frequency: 'shift', wet: 'mix' },
  },
  'tone.jcreverb': {
    presets: {
      hall: { moves: ['roomSize', 'wet'] },
      cloud: { moves: ['roomSize', 'wet'] },
    },
    moduleId: 'ps.reverb',
    statics: () => ({}),
    params: { roomSize: 'decay', wet: 'mix' },
    approximate: true,
  },
  'tone.phaser': {
    presets: { slow: { moves: ['frequency', 'baseFrequency', 'octaves', 'Q', 'wet'] } },
    moduleId: 'ps.phaser',
    statics: () => ({}),
    // Its rate is the Orbiter LFO's it reads now: the old axis on it is dropped.
    params: { frequency: null, baseFrequency: 'centre', octaves: 'depth', Q: 'feedback', wet: 'mix' },
  },
  'tone.pingpongdelay': {
    presets: {
      '4n': { fixed: { delayTime: '4n' }, moves: ['wet', 'feedback'] },
      '8n': { fixed: { delayTime: '8n' }, moves: ['wet', 'feedback'] },
      '16n': { fixed: { delayTime: '16n' }, moves: ['wet', 'feedback'] },
    },
    moduleId: 'ps.delay',
    statics: (fixed) => ({ sync: 'on', pingPong: 'on', rate: DELAY_RATE[String(fixed.delayTime)] ?? DELAY_RATE['8n'] }),
    params: { feedback: 'feedback', wet: 'mix' },
  },
  'tone.reverb': {
    presets: { mid: { moves: ['wet', 'decay', 'preDelay'] } },
    moduleId: 'ps.reverb',
    statics: () => ({}),
    params: { decay: 'decay', preDelay: 'preDelay', wet: 'mix' },
  },
  'tone.tremolo': {
    presets: { slow: { moves: ['frequency', 'depth', 'wet'] } },
    moduleId: 'ps.tremolo',
    statics: () => ({}),
    // Its rate is the Orbiter LFO's it reads now, not the module's: the old axis on it is dropped.
    params: { frequency: null, depth: 'depth', wet: 'mix' },
  },
  'tone.vibrato': {
    presets: { tape: { moves: ['frequency', 'depth', 'wet'] } },
    moduleId: 'ps.vibrato',
    statics: () => ({}),
    // Its rate is the Orbiter LFO's it reads now: the old axis on it is dropped.
    params: { frequency: null, depth: 'depth', wet: 'mix' },
    approximate: true,
  },
});

/** Old ids that named the same effect. */
export const LEGACY_EFFECT_ALIASES: Readonly<Record<string, string>> = Object.freeze({ 'tone.biquad': 'tone.biquadFilter' });

/**
 * The old granular engine: one engine on the track, each preset an aspect of it. It becomes the
 * Granular instrument in World I, in place of the audio player, every aspect on World I's axis of the
 * same letter. Its crossfade with the track (`wet`, `dryLevel`) is the new Mix, which an instrument
 * keeps at its default so each aspect is heard on its own; the first aspect's axis also moves it.
 */
export const LEGACY_GRANULAR = Object.freeze({
  effectId: 'granular',
  moduleId: 'ps.granular',
  /** Each aspect: the new parameter it moves. */
  presets: {
    position: 'grainPosition',
    spray: 'grainSpray',
    grains: 'grainDensity',
    size: 'grainSize',
    direction: 'grainReverse',
    seek: 'grainSeek',
  } as Readonly<Record<string, string>>,
});

/**
 * The old Tempo & Pitch effect on the track: it set the playback rate, and becomes the World I
 * head's (audio player or Granular) Speed, or its Pitch for a pitch preset that kept the tempo. Its
 * range is kept as it was (it is exact): `value(v)` is the new value at the old input `v`; `stretch`:
 * the head's Stretch (tape: pitch follows speed). Presets this table doesn't know are dropped.
 */
export interface LegacyTempoPreset {
  stretch: 'tape' | 'stretch';
  key: 'speed' | 'pitch';
  value: (v: number) => number;
  approximate?: true;
}

const semitonesToSpeed = (st: number) => 100 * 2 ** (st / 12);
/** A signed rate of −1 … 3 over ±100: reverse through a stop to 3× forward. */
const speedReverse = (v: number) => 100 * (-1 + (4 * (v + 100)) / 200);

export const LEGACY_TEMPO_EFFECT = 'tone.tempoPitch';
export const LEGACY_TEMPO: Readonly<Record<string, LegacyTempoPreset>> = Object.freeze({
  // Rate 0.84 … 1.16 over ±16 %; 0 … 2 over ±100 %.
  tempoFine: { stretch: 'tape', key: 'speed', value: (v) => 100 + v },
  tempoWide: { stretch: 'tape', key: 'speed', value: (v) => 100 + v },
  tempoFineStretch: { stretch: 'stretch', key: 'speed', value: (v) => 100 + v },
  tempoWideStretch: { stretch: 'stretch', key: 'speed', value: (v) => 100 + v },
  // Semitones on tape move the speed; with the tempo locked they are the head's Pitch.
  pitchFine: { stretch: 'tape', key: 'speed', value: semitonesToSpeed, approximate: true },
  pitchWide: { stretch: 'tape', key: 'speed', value: semitonesToSpeed, approximate: true },
  pitchFineStretch: { stretch: 'stretch', key: 'pitch', value: (v) => v },
  pitchWideStretch: { stretch: 'stretch', key: 'pitch', value: (v) => v },
  speedReverseTape: { stretch: 'tape', key: 'speed', value: speedReverse },
  speedReverseStretch: { stretch: 'stretch', key: 'speed', value: speedReverse },
});

/**
 * A Tempo & Pitch preset by id. Older ids of the semitone presets (`tempoPitch-<n>`), from before the
 * catalogue named them, have their range in semitones on tape.
 */
export function legacyTempoPreset(id: string): LegacyTempoPreset | null {
  if (Object.prototype.hasOwnProperty.call(LEGACY_TEMPO, id)) return LEGACY_TEMPO[id];
  return /^tempoPitch-\d+$/.test(id) ? { stretch: 'tape', key: 'speed', value: semitonesToSpeed, approximate: true } : null;
}
