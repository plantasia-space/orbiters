// What each backend of the voice's track can't play, for an audio player (MODULE_DESIGN_STANDARD.md
// §3: requirements and locks are different things; these are the locks).

import type { InstrumentLocks, ParameterLock, TrackBackend } from '../../../instrumentHost';
import { findParam, isNumberParam } from '../../../schema';
import { MODULE_MANIFEST } from './manifest';

/** The parameters only the time-stretch engine plays; a stream or a plain buffer plays tape. */
export const STRETCH_ONLY = Object.freeze(['stretch', 'pitch', 'quantize', 'formant', 'formantKeep', 'tonality'] as const);

const SPEED = findParam(MODULE_MANIFEST, 'speed');
const SPEED_MAX = isNumberParam(SPEED) ? SPEED.max : 400;

const STREAMED: ParameterLock = { reason: 'Streamed: speed only, as tape. Load the full track to unlock it.', unlock: 'load-full-track' };
/** A media element can't play backwards: a streamed speed stays live from a stop upwards. */
const STREAMED_FORWARD: ParameterLock = { reason: 'Streamed: forward only. Load the full track to play it backwards.', unlock: 'load-full-track', range: [0, SPEED_MAX] };
const STREAMED_PINNED: ParameterLock = { reason: 'Streamed on a phone: the speed stays at 100 %. Load the full track to unlock it.', unlock: 'load-full-track' };
const NO_STRETCH: ParameterLock = { reason: 'The time-stretch engine isn\'t running on this device: speed only, as tape.' };

/**
 * What a backend can't play. A unit reads these from the backend that actually runs, since the
 * time-stretch engine can fall back to a plain buffer. On a phone a stream's speed is pinned to
 * 100 %; elsewhere it plays forward only. A plain buffer still plays Quantize: in Tape it snaps the
 * speed.
 */
export function sinkLocks(backend: TrackBackend, { speedPinned = false }: { speedPinned?: boolean } = {}): InstrumentLocks {
  if (backend === 'stretch') return {};
  // Either way it plays Tape, whatever Stretch says.
  if (backend === 'buffer') {
    return { ...Object.fromEntries(STRETCH_ONLY.filter((key) => key !== 'quantize').map((key) => [key, NO_STRETCH])), stretch: { ...NO_STRETCH, plays: 'tape' } };
  }
  // What a stream can't play at all hides from the screen, its place saying so.
  const hidden: ParameterLock = { ...STREAMED, hide: 'Streamed' };
  return {
    ...Object.fromEntries(STRETCH_ONLY.map((key) => [key, hidden])),
    stretch: { ...hidden, plays: 'tape' },
    speed: speedPinned ? STREAMED_PINNED : STREAMED_FORWARD,
  };
}
