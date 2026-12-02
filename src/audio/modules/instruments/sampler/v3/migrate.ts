import { wheelToAmounts } from '../../wheelMigrate';
import { toCell } from '../../matrix';
import type { ParamValues } from '../../../schema';

/** v1 → v2: the mod wheel's destination menu and one amount became an amount per destination. */
const toV2 = wheelToAmounts({ lfo: 'modVibrato', level: 'modLevel', pitch: 'modPitch' });

/** What each pitch amount that went into the matrix became, and the factor from its unit to the Pitch row's %. */
const CELLS: Readonly<Record<string, readonly [string, number]>> = Object.freeze({
  // The LFO's: semitones of the row's 12. The wheel's: 2 semitones at 100 %.
  lfoPitch: ['m_lfo_pitch', 100 / 12],
  modPitch: ['m_wheel_pitch', 2 / 12],
});

const LEVEL_MIN = -60;
const fraction = (value: unknown) => (typeof value === 'number' ? Math.max(0, Math.min(100, value)) / 100 : 0);

/**
 * v2 → v3: the Mod wheel section and the LFO's amounts became cells of the matrix.
 *
 * Level is one sum now, level × (1 + the row's amounts), where each of the two it replaces took the
 * level down from full: the tremolo (1 − a / 2) + (a / 2) · LFO, the wheel's swell (1 − a) + a · wheel.
 * Each becomes the cell with the same shape and the Level knob takes the part held back, so either
 * alone sounds as it did. Two things cannot be carried over: a swell past 50 % (a cell adds 100 % at
 * most: the wheel up is as loud as before, the wheel at rest is half that), and the two at once
 * (they multiplied, now they add).
 *
 * The wheel's vibrato was the LFO's, deeper; it is the instrument's own vibrato now, as deep.
 */
function toV3(stored: ParamValues): { params: ParamValues; renames: Record<string, string>; scales: Record<string, number> } {
  const { modVibrato, lfoLevel, modLevel, ...rest } = stored;
  const params: ParamValues = Object.fromEntries(Object.entries(rest).filter(([key]) => !(key in CELLS)));
  for (const [from, [to, factor]] of Object.entries(CELLS)) Object.assign(params, toCell(stored, from, to, factor));
  // Stored only when it left its default (50): the Vibrato cell rests there too.
  if (typeof modVibrato === 'number') params.m_wheel_vibrato = modVibrato;
  const tremolo = fraction(lfoLevel);
  const swell = Math.min(0.5, fraction(modLevel));
  if (tremolo > 0) params.m_lfo_level = (100 * tremolo) / (2 - tremolo);
  if (swell > 0) params.m_wheel_level = (100 * swell) / (1 - swell);
  const kept = (1 - tremolo / 2) * (1 - swell);
  if (kept < 1) params.level = Math.max(LEVEL_MIN, (typeof stored.level === 'number' ? stored.level : 0) + 20 * Math.log10(kept));
  return {
    params,
    renames: {
      ...Object.fromEntries(Object.entries(CELLS).map(([from, [to]]) => [from, to])),
      modVibrato: 'm_wheel_vibrato', lfoLevel: 'm_lfo_level', modLevel: 'm_wheel_level',
    },
    // A mapping's range follows its amount: a level cell by the ratio its own value took, so the
    // mapping rests where the stored value is.
    scales: {
      ...Object.fromEntries(Object.values(CELLS).map(([to, factor]) => [to, factor])),
      ...(tremolo > 0 ? { m_lfo_level: Number(params.m_lfo_level) / (100 * tremolo) } : {}),
      // A swell past 50 % became a full cell: the ratio is that of the value stored, not of the cap.
      ...(swell > 0 ? { m_wheel_level: Number(params.m_wheel_level) / (100 * fraction(modLevel)) } : {}),
    },
  };
}

export function migrate(params: ParamValues) {
  // A v1 rack still names the wheel's menu: that first, then the matrix; a mapping follows both renames.
  if (!('modDest' in params) && !('modAmount' in params)) return toV3(params);
  const first = toV2(params);
  const second = toV3(first.params);
  return { ...second, renames: { ...Object.fromEntries(Object.entries(first.renames).map(([from, to]) => [from, second.renames[to] ?? to])), ...second.renames } };
}
