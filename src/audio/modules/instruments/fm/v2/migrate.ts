import { toMatrix } from '../../matrix';

/**
 * v1 → v2: the Mod wheel section, the LFO's amounts and Vel → Timbre became cells of the matrix.
 * The pitch, the LFO's and the wheel's Timbre and the wheel's hold on the LFO sound as they did, each
 * alone (the LFO's and the wheel's Timbre multiplied, now they add).
 *
 * Vel → Timbre keeps its number and its sense (a harder key is brighter) and no more: it took the
 * brightness down from full for a soft key, on the velocity curve; the cell adds to it, in a straight
 * line, so a full key is brighter than it was.
 */
export const migrate = toMatrix({
  // Semitones of the Pitch row's 12.
  lfoPitch: ['m_lfo_pitch', 100 / 12],
  lfoTimbre: ['m_lfo_timbre', 1],
  modTimbre: ['m_wheel_timbre', 1],
  velTimbre: ['m_velocity_timbre', 1],
});
