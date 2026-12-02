import { wheelToAmounts } from '../../wheelMigrate';
import { toMatrix } from '../../matrix';
import type { ParamValues } from '../../../schema';

/** v1 → v2: the mod wheel's destination menu and one amount became an amount per destination. */
const toV2 = wheelToAmounts({ vibrato: 'modVibrato', cutoff: 'modCutoff', lfo: 'modLfo' });

/** What each amount that went into the matrix became, and the factor from its unit to its row's %. */
const cells = toMatrix({
  // Each LFO moved its own half: semitones of a Pitch row's 12, octaves of a Cutoff row's 5, the width as it was.
  lfo1Pitch: ['m_lfo1_pitch', 100 / 12],
  lfo2Pitch: ['m_lfo2_pitch2', 100 / 12],
  lfo1Width: ['m_lfo1_tone1', 1],
  lfo2Width: ['m_lfo2_tone2', 1],
  lfo1Cutoff: ['m_lfo1_cutoff1', 100 / 5],
  lfo2Cutoff: ['m_lfo2_cutoff2', 100 / 5],
  // The wheel opened both filters 4 octaves at 100 %.
  modCutoff: ['m_wheel_cutoff1', 4 / 5],
  // Key tracking is Key → Cutoff: 100 % an octave per octave, as before.
  f1Key: ['m_key_cutoff1', 1],
  f2Key: ['m_key_cutoff2', 1],
}, ['lfo1', 'lfo2']);

const LEVEL_OFF = -60;
const number = (value: unknown, otherwise: number) => (typeof value === 'number' ? value : otherwise);

/**
 * v2 → v3: the wheel's amounts, the LFOs' amounts, Key and Env < Vel became cells of the matrix, with
 * the same sound.
 *
 * - LFO 1 moved Osc 1's pitch alone: the Pitch row moves both, so Pitch 2 takes it back from Osc 2.
 * - The wheel's Cutoff opened both filters: a cell on each.
 * - A tremolo took its amp down from full, (1 − a / 2) + (a / 2) · LFO: the cell with that shape, and
 *   the amp's Level takes the part held back.
 * - Env < Vel scaled both filter envelopes by the velocity, (1 − a) + a · velocity: each envelope's
 *   amount keeps the part every note has, and Vel → Envelope adds the rest.
 */
function toV3(stored: ParamValues): { params: ParamValues; renames: Record<string, string>; scales: Record<string, number> } {
  const { lfo1Level, lfo2Level, envVel, ...rest } = stored;
  const { params, renames, scales } = cells(rest);
  if (typeof params.m_lfo1_pitch === 'number') params.m_lfo1_pitch2 = -params.m_lfo1_pitch;
  if (typeof params.m_wheel_cutoff1 === 'number') params.m_wheel_cutoff2 = params.m_wheel_cutoff1;
  // A mapping's range follows its amount by the ratio its own value took, so it rests where the
  // stored value is.
  const own: Record<string, number> = {};
  ([[1, lfo1Level], [2, lfo2Level]] as const).forEach(([n, level]) => {
    const tremolo = Math.max(0, Math.min(100, number(level, 0))) / 100;
    if (tremolo <= 0) return;
    params[`m_lfo${n}_amp${n}`] = (100 * tremolo) / (2 - tremolo);
    own[`m_lfo${n}_amp${n}`] = 1 / (2 - tremolo);
    const amp = number(stored[`amp${n}Level`], 0);
    // −60 dB is off: it stays off.
    if (amp > LEVEL_OFF) params[`amp${n}Level`] = Math.max(LEVEL_OFF + 0.1, amp + 20 * Math.log10(1 - tremolo / 2));
  });
  const touch = Math.max(0, Math.min(100, number(envVel, 0))) / 100;
  if (touch > 0) {
    ([1, 2] as const).forEach((n) => {
      const amount = number(stored[`f${n}Env`], 0);
      if (amount === 0) return;
      params[`f${n}Env`] = amount * (1 - touch);
      params[`m_velocity_env${n}`] = (amount * touch * 100) / 5;
    });
    // Env < Vel's mapping follows Filter 1's cell: its % of that envelope's amount, in the row's octaves.
    own.m_velocity_env1 = number(stored.f1Env, 0) / 5;
  }
  return {
    params,
    renames: { ...renames, lfo1Level: 'm_lfo1_amp1', lfo2Level: 'm_lfo2_amp2', envVel: 'm_velocity_env1' },
    scales: { ...scales, ...own },
  };
}

export function migrate(params: ParamValues) {
  // A v1 rack still names the wheel's menu: that first, then the matrix; a mapping follows both renames.
  if (!('modDest' in params) && !('modAmount' in params)) return toV3(params);
  const first = toV2(params);
  const second = toV3(first.params);
  return { ...second, renames: { ...Object.fromEntries(Object.entries(first.renames).map(([from, to]) => [from, second.renames[to] ?? to])), ...second.renames } };
}
