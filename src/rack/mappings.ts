// What becomes of mappings when a rack changes. Pure; see constants.ts and targets.ts (what a mapping
// can reach).

import { AXIS_KEYS, isBodyAxes, type AxisKey } from './constants';
import { decodeTarget, ownerSlotOf, type MappedSlot, type NamedTarget } from './targets';

/** Is a parameter of this module version live, so an axis may drive it? */
export type IsLiveParam = (moduleId: string, moduleVersion: string | null, key: string) => boolean;

/**
 * The mappings a dimension keeps when a rack of it (its sound rack, or its visual rack) goes from
 * `before` to `after` — the one rule for every rack edit, so the Studio and the runtimes agree:
 *
 * - a module **removed**: its mappings go with it (the design clears them);
 * - a module **replaced** by another (the slot now holds a different module): they go too — another
 *   module's parameter of the same name is not the one that was mapped;
 * - the same module at **another version**: each stays while its parameter is still live there
 *   (checked only when `isLive` is given), and keeps its range; the driver fits it to the new one;
 * - a module **moved** within the rack: they stay (a mapping names the slot, not a position); moved
 *   to another dimension it is removed from this one;
 * - a mapping onto a slot of the **other rack** stays: a sound edit never drops a visual module's
 *   mappings, nor the reverse (each names its own slot);
 * - a Star dimension's **Body axes removed**: the mappings onto the World's and Moon's axes go with it
 *   (it is where they are made);
 * - anything else not in the rack (the Star's mixer) is not the rack's to drop.
 *
 * The same rule keeps a toggle line's switches (pass the line's mappings per axis, and a toggle's
 * test for `isLive`). Returns the same object when nothing goes.
 */
export function mappingsAfterRackEdit<M extends Readonly<Record<AxisKey, readonly NamedTarget[]>>>(
  mappings: M,
  before: readonly MappedSlot[],
  after: readonly MappedSlot[],
  isLive?: IsLiveParam,
): M {
  const was = new Map(before.map((slot) => [slot.slotId, slot]));
  const now = new Map(after.map((slot) => [slot.slotId, slot]));
  const axesGone = before.some(isBodyAxes) && !after.some(isBodyAxes);
  const keeps = (mapping: NamedTarget) => {
    if (axesGone && decodeTarget(mapping.module).kind === 'bodyAxis') return false;
    // Anything no slot holds (the Star's mixer and body axes) is not the rack's to drop.
    const slotId = ownerSlotOf(mapping.module);
    const old = slotId === null ? undefined : was.get(slotId);
    if (!old) return true;
    const slot = now.get(slotId!);
    if (!slot || slot.moduleId !== old.moduleId) return false;
    // A parameter must still be live in the new version.
    if (isLive && (slot.moduleVersion ?? null) !== (old.moduleVersion ?? null)) {
      return isLive(slot.moduleId, slot.moduleVersion ?? null, mapping.parameter);
    }
    return true;
  };
  if (AXIS_KEYS.every((axis) => mappings[axis].every(keeps))) return mappings;
  const next = { ...mappings } as Record<AxisKey, readonly NamedTarget[]>;
  for (const axis of AXIS_KEYS) next[axis] = mappings[axis].filter(keeps);
  return next as unknown as M;
}
