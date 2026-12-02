/**
 * @file src/audio/modules/toggleDriver.ts
 * @description What makes a dimension's X/Y/Z toggles flip the switches mapped to them, in a voice:
 * subscribed to the parameter manager per dimension (`x-toggle` …, like the axes), it sets each
 * mapped switch when its toggle turns on and gives it back its panel value when the toggle turns off,
 * from any source (a hand in the jam panel, MIDI, a room peer), whatever the UI is showing.
 *
 * What a mapping names (a slot, a Scene, the Main mix, the World's Ring) is the host's to run (`target`,
 * see drivenTargets.ts). A toggle flips a two-state switch between its two values, or sets a live number
 * to the value the mapping gives (its maximum, its minimum with `inverse`); both hand the panel value
 * back. A target that cannot be read cannot hand a value back, so a toggle does not take it. A target
 * that mirrors (the transport) sets the other value instead: the switch is live state of its own.
 *
 * The panel value is what the switch held when the toggle took it. A switch a toggle maps is locked
 * on its panel, so that value cannot change behind the toggle's back; a chain rebuilt from the rack
 * starts from the panel values again, and a toggle that is on takes them afresh.
 */
import { AXIS_KEYS, MAX_TOGGLE_LINES, MODULE_BYPASS, targetKindOf, type AxisKey, type ToggleMapping } from '../../rack';
import { createDimensionFollower, type FollowerHost } from './dimensionFollower';
import { fitToParam } from './axisMapping';
import type { DrivenTarget } from './drivenTargets';
import { isMappable, type ParamValue } from './schema';

/** What each toggle of a line flips, per axis. */
export type ToggleMappings = Readonly<Record<AxisKey, readonly ToggleMapping[]>>;

export const NO_TOGGLES: readonly ToggleMappings[] = Object.freeze([]);

/**
 * The parameter-manager name of a toggle: `x-toggle` for the first line, `x-toggle-2` … `x-toggle-4`
 * for the others.
 */
export function toggleParam(axis: AxisKey, line = 0): string {
  return line === 0 ? `${axis}-toggle` : `${axis}-toggle-${line + 1}`;
}

/** Every toggle's parameter-manager name, all `MAX_TOGGLE_LINES` lines, first line first. */
export const TOGGLE_PARAMS: readonly string[] = Object.freeze(
  Array.from({ length: MAX_TOGGLE_LINES }, (_, line) => AXIS_KEYS.map((axis) => toggleParam(axis, line))).flat(),
);

/** A toggle's value is on from the middle of its 0…1 travel up (a MIDI CC, a peer's float). */
export const isToggleOn = (value: unknown): boolean => typeof value === 'number' && value >= 0.5;

export interface ToggleDriverHost extends FollowerHost {
  /** What `module` names in the dimension (a slot, the Ring), if it has it. */
  target(dimensionId: string, module: string): DrivenTarget | undefined;
}

/** One switch, resolved: where it writes, what toggle on sets, and the panel value it holds back. */
interface Compiled {
  slotId: string;
  key: string;
  target: DrivenTarget;
  /** The value toggle on sets. */
  set: ParamValue;
  /** The panel value, while the toggle holds the switch; undefined when it does not. */
  panel: ParamValue | undefined;
  /** What toggle off sets, for a switch that follows its toggle (see `DrivenTarget.mirror`); else undefined. */
  off?: ParamValue;
  /** A mirrored switch: what its toggle was when last applied (unset before the first), so only a change moves it. */
  lastOn?: boolean;
  /** A mirrored switch: the last apply wrote and the switch did not take it (refused); the next apply goes again. */
  pending?: boolean;
}

const sameKey = (a: Compiled, b: Compiled) => a.slotId === b.slotId && a.key === b.key;

const sameContent = (a: readonly ToggleMappings[], b: readonly ToggleMappings[]) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function createToggleDriver(host: ToggleDriverHost) {
  // Takes the panel value the first time; sets the switch whenever it is not what toggle on sets
  // (a mapping changed to the other state while its toggle is on moves it too).
  const hold = (entry: Compiled) => {
    const current = entry.target.read?.(entry.key);
    if (entry.panel === undefined) entry.panel = current ?? entry.set;
    if (current !== entry.set) entry.target.write(entry.key, entry.set, 'toggle');
  };

  const release = (entry: Compiled) => {
    // A mirrored switch has nothing to give back: it stays as the toggle left it.
    if (entry.off !== undefined) {
      entry.panel = undefined;
      return;
    }
    if (entry.panel === undefined) return;
    const panel = entry.panel;
    entry.panel = undefined;
    if (entry.target.read?.(entry.key) !== panel) entry.target.write(entry.key, panel, 'toggle');
  };

  /** Resolve each mapping to its slot and the value toggle on sets; one that no longer resolves is skipped. */
  const resolve = (dimensionId: string, lines: readonly ToggleMappings[]) => {
    const out = new Map<string, Compiled[]>();
    lines.forEach((line, index) => {
      for (const axis of AXIS_KEYS) {
        const entries: Compiled[] = [];
        for (const mapping of line[axis]) {
          const target = host.target(dimensionId, mapping.module);
          if (!target) continue;
          const values = target.toggle?.(mapping.parameter);
          if (values) {
            entries.push({
              slotId: mapping.module, key: mapping.parameter, target, set: values[mapping.inverse ? 0 : 1], panel: undefined,
              ...(target.mirror ? { off: values[mapping.inverse ? 1 : 0] } : {}),
            });
            continue;
          }
          // A live number: it is set to a value and handed back, so the target must be one it can read.
          const param = target.read && target.axis(mapping.parameter)?.param;
          if (!param || !isMappable(param)) continue;
          const wanted = mapping.on ?? (mapping.inverse ? param.min : param.max);
          entries.push({ slotId: mapping.module, key: mapping.parameter, target, set: fitToParam(wanted, param), panel: undefined });
        }
        if (entries.length) out.set(toggleParam(axis, index), entries);
      }
    });
    return out;
  };

  const follower = createDimensionFollower<readonly ToggleMappings[], Compiled>(host, {
    empty: NO_TOGGLES,
    same: sameContent,
    /**
     * A switch still mapped, to the same state, keeps holding its panel value; one that left gets it
     * back. After a rebuild (`fresh`) a slot runs its panel parameters again, so only a bypass (which
     * a running slot carries over) keeps the panel value held for it; a target no slot holds (a Scene,
     * the Main mix, the Ring) keeps what it had, so its held panel value stays held too.
     */
    compile(dimensionId, lines, previous, fresh) {
      const compiled = resolve(dimensionId, lines);
      if (!previous) return compiled;
      const kept = new Set<Compiled>();
      for (const [name, entries] of compiled) {
        for (const entry of entries) {
          const before = previous.get(name)?.find((e) => sameKey(e, entry) && e.set === entry.set
            && (!fresh || e.key === MODULE_BYPASS || targetKindOf(e.slotId) !== 'slot'));
          if (before) {
            entry.panel = before.panel;
            entry.lastOn = before.lastOn;
            entry.pending = before.pending;
            kept.add(before);
          }
        }
      }
      for (const entries of previous.values()) {
        for (const entry of entries) {
          if (kept.has(entry) || fresh) continue;
          // Taken again by another toggle (or the same one to the other state): that one holds it now.
          const moved = [...compiled.values()].flat().find((e) => sameKey(e, entry));
          if (moved) moved.panel = entry.panel;
          else release(entry);
        }
      }
      return compiled;
    },
    /** A toggle flipped: on holds its switches, off gives them their panel values back. */
    apply(_dimensionId, _name, entries, value) {
      const on = isToggleOn(value);
      for (const entry of entries) {
        if (entry.off !== undefined) {
          // Follows its toggle, but only when it moves: a toggle at rest (off, as every one starts)
          // leaves a switch that is live state of its own (loop is on by default) as it is.
          const first = entry.lastOn === undefined;
          // A rebuild or a retarget applies the toggle where it is again: unchanged moves nothing, so
          // a hand that changed the switch since is not overwritten.
          if (!first && entry.lastOn === on && !entry.pending) continue;
          if (on) hold(entry);
          else if (!first) {
            entry.panel = undefined;
            if (entry.target.read?.(entry.key) !== entry.off) entry.target.write(entry.key, entry.off, 'toggle');
          }
          // The toggle is where it is now, whatever the switch did: a later off must act. A write the
          // switch did not take (no transport yet) is tried again by the next apply, not lost.
          entry.lastOn = on;
          entry.pending = !(first && !on) && entry.target.read?.(entry.key) !== (on ? entry.set : entry.off);
        } else if (on) hold(entry);
        else release(entry);
      }
    },
  });

  return {
    /** What the dimension's toggles flip, line by line; the same content again changes nothing. */
    set: (dimensionId: string, lines: readonly ToggleMappings[]) => follower.set(dimensionId, lines),
    /** The dimension's chain changed: its slots run their panel values again. */
    chainChanged: (dimensionId: string) => follower.chainChanged(dimensionId),
    /** What its mappings name changed with no rebuild (a Scene came or went): resolved again, holds kept. */
    retarget: (dimensionId: string) => follower.retarget(dimensionId),
    /** A switch's panel value while a toggle holds it (undefined when none does). */
    held(dimensionId: string, slotId: string, key: string): ParamValue | undefined {
      return follower.find(dimensionId, (e) => e.slotId === slotId && e.key === key)?.panel;
    },
    /** Stop, giving every held switch its panel value back. */
    dispose: () => follower.dispose((_dimensionId, entry) => release(entry)),
    /** Stop and write nothing: what it held goes with the chain it held it in. */
    halt: () => follower.dispose(),
  };
}

export type ToggleDriver = ReturnType<typeof createToggleDriver>;
