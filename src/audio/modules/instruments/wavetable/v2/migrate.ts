import type { ParamValues } from '../../../schema';

/**
 * v1 → v2: the filter's Key knob became the matrix's Key → Cutoff cell, which reads the same (100 %
 * an octave per octave around C3): the two add up, as they did in the sound. Every other cell keeps
 * its key and its value; the built-in bend is the bend's cell on Pitch, at rest at its two semitones.
 */
export function migrate(stored: ParamValues): { params: ParamValues; renames: Record<string, string> } {
  const { keyTrack, ...params } = stored;
  if (typeof keyTrack === 'number' && keyTrack !== 0) {
    params.m_key_cutoff = Math.min(100, keyTrack + (typeof stored.m_key_cutoff === 'number' ? stored.m_key_cutoff : 0));
  }
  return { params, renames: { keyTrack: 'm_key_cutoff' } };
}
