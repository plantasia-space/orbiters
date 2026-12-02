/**
 * @file src/audio/modules/axisDriver.ts
 * @description What makes an axis drive the parameters mapped to it, in a voice: subscribed to the
 * parameter manager per dimension, it writes each mapped parameter's value into the running chain
 * whenever that dimension's axis moves, from any source (a hand on the stage or in the drawer, the
 * LFO, MIDI, a sensor, a room peer), whatever the UI is showing.
 *
 * Mappings are compiled when they are set and again when the dimension's chain changes: each one
 * resolved to its slot and its parameter's range once, so a move costs a curve and a comparison
 * per mapping, and a write only when the value changes. Structural parameters never drive.
 *
 * An axis drives a live number over its range, or flips a two-state switch (a live choice of two, a
 * bypass) once it crosses the mapping's threshold. Either is the target's to answer.
 *
 * What a mapping names (a slot, a Scene, the Star's mixer, a World or Moon axis, the Ring) is the
 * host's to run (`target`, see drivenTargets.ts): one driver for every target.
 */
import { AXIS_KEYS } from '../../rack';
import { drivenValue, fitToParam, NO_MAPPINGS, switchIsOn, type AxisMapping, type AxisMappings } from './axisMapping';
import { createDimensionFollower, type FollowerHost } from './dimensionFollower';
import type { DrivenTarget } from './drivenTargets';
import { isMappable, type NumberParam, type ParamValue } from './schema';

export interface AxisDriverHost extends FollowerHost {
  /** What `module` names in the dimension (a slot, a Scene, the mixer, a body axis, the Ring), if it has it. */
  target(dimensionId: string, module: string): DrivenTarget | undefined;
}

/** One mapping, resolved: where it writes, the range it fits into, and the value it last wrote. */
interface Compiled {
  slotId: string;
  key: string;
  mapping: AxisMapping;
  target: DrivenTarget;
  /** The number's range; null for a switch, which writes one of its two `values`. */
  param: NumberParam | null;
  values: readonly [ParamValue, ParamValue] | null;
  last: ParamValue;
  /** Written only when the axis moves (see `DrivenTarget.axis`); `seen` once it has read where the axis stands. */
  onMove: boolean;
  seen: boolean;
}

/** Mappings with the same content are the same mapping: a rack cloned by undo changes nothing. */
const sameContent = (a: AxisMappings, b: AxisMappings) =>
  AXIS_KEYS.every((axis) => a[axis] === b[axis] || JSON.stringify(a[axis]) === JSON.stringify(b[axis]));

export function createAxisDriver(host: AxisDriverHost) {
  const follower = createDimensionFollower<AxisMappings, Compiled>(host, {
    empty: NO_MAPPINGS,
    same: sameContent,
    /**
     * Resolve each mapping to its slot and range, per axis. A mapping that was already compiled,
     * unchanged, keeps the value it last wrote (so an edit elsewhere rewrites nothing) unless the
     * chain was rebuilt (`fresh`), which runs its panel values again.
     */
    compile(dimensionId, mappings, previous, fresh) {
      const out = new Map<string, Compiled[]>();
      for (const axis of AXIS_KEYS) {
        const entries: Compiled[] = [];
        for (const mapping of mappings[axis]) {
          const target = host.target(dimensionId, mapping.module);
          if (!target) continue;
          const driven = target.axis(mapping.parameter);
          // A live number is driven over its range; a structural parameter rebuilds the voice, and a
          // menu has no range, so neither is. A two-state switch is flipped past the threshold.
          const param = driven && isMappable(driven.param) ? driven.param : null;
          const values = param ? null : target.toggle?.(mapping.parameter) ?? null;
          if (!param && !values) continue;
          const onMove = !!driven?.onMove;
          // A rebuilt chain runs its panel values again; a target outside the chain is where it was.
          const before = fresh && !onMove ? undefined : previous?.get(axis)?.find((entry) =>
            entry.slotId === mapping.module && entry.key === mapping.parameter && JSON.stringify(entry.mapping) === JSON.stringify(mapping));
          entries.push({ slotId: mapping.module, key: mapping.parameter, mapping, target, param, values, last: before?.last ?? Number.NaN, onMove, seen: before?.seen ?? false });
        }
        out.set(axis, entries);
      }
      return out;
    },
    /** The axis moved (degrees): each mapping writes its value, and only when it changed. */
    apply(_dimensionId, _axis, entries, degrees) {
      if (typeof degrees !== 'number' || !Number.isFinite(degrees)) return;
      for (const entry of entries) {
        const value = entry.param
          ? fitToParam(drivenValue(entry.mapping, degrees), entry.param)
          : entry.values![switchIsOn(entry.mapping, degrees) ? 1 : 0];
        if (entry.onMove && !entry.seen) {
          // Where the axis stands when the mapping is compiled: the next move writes.
          entry.seen = true;
          entry.last = value;
          continue;
        }
        if (value === entry.last) continue;
        entry.last = value;
        // A switch changes rarely: the UI hears of it now, and a bypass lands on the module itself.
        entry.target.write(entry.key, value, entry.param ? 'axis' : 'toggle');
      }
    },
  });

  return {
    /** What the dimension's axes drive; the same content again changes nothing. */
    set: (dimensionId: string, mappings: AxisMappings) => follower.set(dimensionId, mappings),
    /** The dimension's chain changed: a slot may have gone, come back, or been rebuilt from scratch. */
    chainChanged: (dimensionId: string) => follower.chainChanged(dimensionId),
    /** Whether the dimension's axes drive `key` of `slotId` (what a mapping's module names) now. */
    drives: (dimensionId: string, slotId: string, key: string) => !!follower.find(dimensionId, (e) => e.slotId === slotId && e.key === key),
    dispose: () => follower.dispose(),
  };
}

export type AxisDriver = ReturnType<typeof createAxisDriver>;
