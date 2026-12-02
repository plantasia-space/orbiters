// Granular's renderer (MODULE_DESIGN_STANDARD.md §4.2): what its stored values need of the voice's
// playback policy, and the unit that plays in one head dimension (unit.ts).

import type { HostInstrumentFactory, PlaybackRequirement } from '../../../instrumentHost';
import { createGranularUnit } from './unit';

export { GRAIN_KEYS, granularLocks } from './locks';

/**
 * The grains read the whole decoded track, whatever the values: a Granular always asks for the
 * buffered player. On a stream it plays the track as it is, with every control but Level locked,
 * until the track is loaded.
 */
export function requirement(): PlaybackRequirement {
  return 'buffered';
}

export const granularHost: HostInstrumentFactory = { requirement, createUnit: createGranularUnit };
