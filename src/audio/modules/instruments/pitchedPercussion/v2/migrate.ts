import type { ParamValues } from '../../../schema';

/**
 * v1 → v2: Touch became Vel → Hardness in the matrix, with the same sound. Touch moved the hardness
 * round the middle velocity; the cell adds from velocity 0 up, so the Hardness knob takes the half
 * that sat under the middle (as far as its travel goes).
 */
export function migrate(stored: ParamValues): { params: ParamValues; renames: Record<string, string> } {
  const { velHardness, ...params } = stored;
  if (typeof velHardness === 'number' && velHardness !== 0) {
    params.m_velocity_hardness = velHardness;
    params.hardness = Math.max(0, (typeof stored.hardness === 'number' ? stored.hardness : 50) - velHardness / 2);
  }
  return { params, renames: { velHardness: 'm_velocity_hardness' } };
}
