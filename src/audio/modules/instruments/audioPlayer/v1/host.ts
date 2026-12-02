// The audio player's renderer (MODULE_DESIGN_STANDARD.md §4.2): what its stored values need of the
// voice's playback policy, and the unit that plays the track in one
// head dimension (unit.ts).

import type { ParamValues } from '../../../../../rack/types';
import type { HostInstrumentFactory, PlaybackRequirement } from '../../../instrumentHost';
import { createAudioPlayerUnit } from './unit';

export { STRETCH_ONLY, sinkLocks } from './locks';

/** What only the time-stretch engine plays, at the value where it changes nothing. */
const NEUTRAL: Readonly<Record<string, number | string>> = Object.freeze({
  pitch: 0, formant: 0, formantKeep: 'off', tonality: 8000,
});

/**
 * Pure: a player at its neutral values plays from a stream as well as from memory; reverse, and in
 * Stretch any stretch-only value off neutral, need the whole track decoded. Tape plays none of them,
 * and Quantize alone only rounds them. `stretch` needs nothing by itself: on a stream it plays as
 * tape, which changes nothing at 100 %.
 */
export function requirement(values: ParamValues): PlaybackRequirement {
  if (typeof values.speed === 'number' && values.speed < 0) return 'buffered';
  if (values.stretch === 'tape') return 'none';
  return Object.entries(NEUTRAL).some(([key, neutral]) => values[key] !== undefined && values[key] !== neutral) ? 'buffered' : 'none';
}

export const audioPlayerHost: HostInstrumentFactory = { requirement, createUnit: createAudioPlayerUnit };
