/**
 * @file src/audio/modules/drivenControls.ts
 * @description Which of a dimension's knobs and toggles drive something: what play and the phone show.
 * A knob or a toggle that drives nothing does nothing there, so it is not shown. One rule for play's
 * knob row, the phone's sensors and what holds a release back. Kept apart from the naming of axes so the
 * phone's link can read it without loading the module catalog.
 */
import { AXIS_KEYS, type AxisKey } from '../../rack/constants';
import type { VoiceAxes } from './axisNames';

/** Per axis, whether its knob, and the first line's toggle under it, drive something. */
export interface DrivenControls {
  knobs: Readonly<Record<AxisKey, boolean>>;
  toggles: Readonly<Record<AxisKey, boolean>>;
}

/**
 * Only the first line of toggles is play's. Null while the voice holds none of the dimension's axes
 * (its rack on its way, a dimension let go of, an Orbiter saved before racks): then all of them show.
 * A dimension's axes always come with at least one line of toggles, so none means nothing was handed.
 */
export function drivenControls(axes: VoiceAxes | undefined): DrivenControls | null {
  if (!axes?.toggles.length) return null;
  const of = (list: (axis: AxisKey) => readonly unknown[] | undefined) =>
    Object.fromEntries(AXIS_KEYS.map((axis) => [axis, (list(axis)?.length ?? 0) > 0])) as Record<AxisKey, boolean>;
  return { knobs: of((axis) => axes.mappings[axis]), toggles: of((axis) => axes.toggles[0]?.[axis]) };
}
