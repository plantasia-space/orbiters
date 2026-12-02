import type { KitBody } from '../../../schema';
import { NAME_LENGTH, PADS, ampAt, padName, padNow } from './pads';

/**
 * The module body (the GUI design's): Kit, what moves the whole kit most large, the shaping four
 * medium, Velocity, Level and Voices small; Sound, the selected pad's four sections side by side,
 * each led by what is turned most.
 */
export const ANALOG_DRUM_BODY = Object.freeze<KitBody>({
  pads: PADS.length,
  kit: [
    { id: 'large', tier: 'large', rows: 1, keys: ['tune', 'tone', 'decayScale', 'drive'] },
    { id: 'medium', tier: 'medium', keys: ['resonance', 'audioMod', 'highPass', 'attackScale'] },
    { id: 'small', tier: 'small', keys: ['velocity', 'level', 'polyphony'] },
  ],
  sound: [
    { id: 'osc', title: 'Osc', glyph: 'sine', hero: 'tune', keys: ['shape1', 'shape2', 'interval', 'mix'] },
    { id: 'noise', title: 'Noise · pitch', glyph: 'noise', keys: ['noise', 'noisePost', 'pitch', 'pitchDecay'] },
    { id: 'filter', title: 'Filter', glyph: 'lp', hero: 'cutoff', keys: ['reso', 'audioMod', 'hp', 'fEnv', 'fDecay'] },
    { id: 'amp', title: 'Amp', glyph: 'env', hero: 'decay', keys: ['attack', 'hold', 'level', 'drive', 'pan'], step: 'choke' },
  ],
  key: (pad) => PADS[pad - 1].key,
  name: padName,
  defaultName: (pad) => PADS[pad - 1].name,
  nameLength: NAME_LENGTH,
  lit: (values, pad, seconds) => ampAt(padNow(values, pad), seconds * 1000),
});
