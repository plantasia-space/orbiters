// What a player starts from: the order of who decides its key, scale, tempo and launch grid. Pure.
//
// The audio leads. Its tempo and key are, in order, what its listener saved, what its owner saved,
// then what its analysis found (the server resolves those three into `effectiveSettings.sync`). The
// Orbiter's own values (its rack's `play`) are the base under them: they play only where the audio
// says nothing (a Notes Orbiter, an audio with no tempo or no key). Over all of it, what a player
// changes while playing, and what a room or a collection shares.

import { PITCH_CLASSES, type Tonality } from './tonality';

import { PLAY_SCALE_ID } from '../rack/constants';

type Json = Record<string, unknown>;
const isPlainObject = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);


/** Who a track's key came from: its listener, its owner, or its analysis. */
export type TrackTonalitySource = 'user' | 'owner' | 'analysis';

export interface TrackTonality {
  tonality: Tonality;
  source: TrackTonalitySource;
}

/** A stored `{ root, scale }`, or null when it has no usable root. The scale id stays as stored, one
 *  this build doesn't know too: it plays it as none (normalizeTonality), and a save sends it back
 *  unchanged rather than erase another build's scale. */
function storedTonality(value: unknown): Tonality | null {
  if (!isPlainObject(value) || !Number.isInteger(value.root)) return null;
  const root = value.root as number;
  if (root < 0 || root >= PITCH_CLASSES) return null;
  const scale = typeof value.scale === 'string' && PLAY_SCALE_ID.test(value.scale) ? value.scale : null;
  return { root, scale: scale as Tonality['scale'] };
}


/**
 * The key a track's audio leads with, and who set it; null when its audio says nothing. The server's
 * resolved answer (listener, owner, analysis: it reads the analysis, and decides who may see it),
 * else this person's own layer where nothing was resolved yet.
 */
export function resolveTrackTonalityFromTrackData(trackData: unknown): TrackTonality | null {
  if (!isPlainObject(trackData)) return null;
  const holders = [
    isPlainObject(trackData.track) ? trackData.track.metadata : null,
    isPlainObject(trackData.release) ? trackData.release.metadata : null,
    trackData.metadata,
  ].filter(isPlainObject);
  for (const metadata of holders) {
    const sync = isPlainObject(metadata.effectiveSettings) ? metadata.effectiveSettings.sync : null;
    if (!isPlainObject(sync)) continue;
    const tonality = storedTonality(sync.tonality);
    if (!tonality) continue;
    const source = sync.tonalitySource === 'user' || sync.tonalitySource === 'owner' ? sync.tonalitySource : 'analysis';
    return { tonality, source };
  }
  const userSync = isPlainObject(trackData.trackUserSettings) ? trackData.trackUserSettings.sync : null;
  const own = isPlainObject(userSync) ? storedTonality(userSync.tonality) : null;
  return own ? { tonality: own, source: 'user' } : null;
}
