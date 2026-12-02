// The launch grid by name, as the pickers show it ('1 Bar', '1/16', '1/8T', 'None'), and in bars, as
// the deck keeps it. Pure.
//
// One conversion for every picker, the Orbiter's record and the assistant's tool: a bar count is that
// many bars; a note value is that note's length, so in 4/4 a 1/16 is a sixteenth of a bar.

import { QUANTIZE_PRESETS, quantizeStepBeats, type QuantizeGridId } from 'plantasia.space-design/react/timeline/quantize';
import { DEFAULT_METER_ID, sharedBeatsPerBar } from './meter';

export type LaunchGridName = QuantizeGridId;

/** Every name, longest first, 'none' (a launch fires at once) first of all. */
export const LAUNCH_GRID_NAMES: readonly LaunchGridName[] = Object.freeze(QUANTIZE_PRESETS.map((preset) => preset.id));

export const isLaunchGridName = (value: unknown): value is LaunchGridName =>
  typeof value === 'string' && (LAUNCH_GRID_NAMES as readonly string[]).includes(value);

/** The grid a name means, in bars of `meter` (0 = none); null for a name that is not one. */
export function launchGridBarsOf(name: LaunchGridName, meter: string = DEFAULT_METER_ID): number | null {
  if (name === 'none') return 0;
  const quarterBeatsPerBar = sharedBeatsPerBar(meter);
  const beats = quantizeStepBeats(name, quarterBeatsPerBar);
  return beats == null ? null : beats / quarterBeatsPerBar;
}

/** The name closest to a grid in bars of `meter` (0 or less: 'none'). */
export function launchGridNameOf(bars: number, meter: string = DEFAULT_METER_ID): LaunchGridName {
  if (!(bars > 0)) return 'none';
  let best: LaunchGridName = '1bar';
  let bestErr = Number.POSITIVE_INFINITY;
  for (const name of LAUNCH_GRID_NAMES) {
    const value = launchGridBarsOf(name, meter);
    if (!value) continue;
    const err = Math.abs(value - bars);
    if (err < bestErr) {
      bestErr = err;
      best = name;
    }
  }
  return best;
}
