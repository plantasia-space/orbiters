import { wheelToAmounts } from '../../wheelMigrate';
import { toMatrix } from '../../matrix';
import type { ParamValues } from '../../../schema';

/** v1 → v2: the mod wheel's destination menu and one amount became an amount per destination. */
const toV2 = wheelToAmounts({ vibrato: 'modVibrato', cutoff: 'modCutoff', lfo: 'modLfo', wave: 'modWave' });

/** What each parameter that went into the matrix became, and the factor from its unit to its row's %. */
const CELLS: Readonly<Record<string, readonly [string, number]>> = Object.freeze({
  // The LFO's amounts: semitones of the Pitch row's 12, octaves of the Cutoff row's 5, Wave's own %.
  lfoPitch: ['m_lfo_pitch', 100 / 12],
  lfoCutoff: ['m_lfo_cutoff', 100 / 5],
  lfoWave: ['m_lfo_wave', 1],
  // The wheel's: the cutoff's was 4 octaves at 100 %, Wave's half its travel.
  modCutoff: ['m_wheel_cutoff', 4 / 5],
  modWave: ['m_wheel_wave', 0.5],
  // Key tracking is Key → Cutoff: 100 % an octave per octave, as before.
  keyTrack: ['m_key_cutoff', 1],
});

/**
 * v2 → v3: the Mod wheel section, the LFO's amounts and Key tracking became cells of the matrix, with
 * the same sound. The wheel's LFO amount (how much it held back at rest) is the LFO's Amount now, and
 * the wheel adds what it held back.
 */
const toV3 = toMatrix(CELLS);

export function migrate(params: ParamValues) {
  // A v1 rack still names the wheel's menu: that first, then the matrix; a mapping follows both renames.
  if (!('modDest' in params) && !('modAmount' in params)) return toV3(params);
  const first = toV2(params);
  const second = toV3(first.params);
  return { ...second, renames: { ...Object.fromEntries(Object.entries(first.renames).map(([from, to]) => [from, second.renames[to] ?? to])), ...second.renames } };
}
