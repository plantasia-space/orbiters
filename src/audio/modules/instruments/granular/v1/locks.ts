// What each backend of the voice's track can't play, for Granular (MODULE_DESIGN_STANDARD.md §3: the
// locks, not the requirement). The grains read the whole decoded track inside the time-stretch engine.

import type { InstrumentLocks, ParameterLock, TrackBackend } from '../../../instrumentHost';
import { listParams } from '../../../schema';
import { sinkLocks } from '../../audioPlayer/v1/locks';
import { MODULE_MANIFEST } from './manifest';

/** The keys only the time-stretch engine's grains play: every grain parameter, and Dry/wet. */
export const GRAIN_KEYS = Object.freeze(listParams(MODULE_MANIFEST).map(({ param }) => param.key).filter((key) => key === 'mix' || key.startsWith('grain')));

const STREAMED: ParameterLock = { reason: 'Streamed: the grains read the whole track. Load it to hear them; until then the track plays as it is.', unlock: 'load-full-track' };
const NO_STRETCH: ParameterLock = { reason: 'The time-stretch engine isn\'t running on this device: no grains.' };

/**
 * Streamed, the grains and Dry/wet lock, and the included player's controls lock as the Track
 * player's do (Speed stays live forward): Granular is only a plain player there until the track is
 * loaded. On a plain buffer (the engine fell back) the grains lock and
 * the player keeps what a buffer plays.
 */
export function granularLocks(backend: TrackBackend, { speedPinned = false }: { speedPinned?: boolean } = {}): InstrumentLocks {
  if (backend === 'stretch') return {};
  if (backend === 'buffer') {
    return { ...sinkLocks('buffer'), ...Object.fromEntries(GRAIN_KEYS.map((key) => [key, NO_STRETCH])) };
  }
  // The player's own locks as the Audio player has them: a streamed Speed stays live forward.
  return { ...sinkLocks('stream', { speedPinned }), ...Object.fromEntries(GRAIN_KEYS.map((key) => [key, STREAMED])) };
}
