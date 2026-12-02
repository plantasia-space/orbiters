/**
 * @file src/audio/modules/drivenTargets.ts
 * @description What the axis driver and the toggle driver ask of whatever a mapping names, one seam
 * for every kind (rack/targets.ts names them): the range an axis drives it over, the two values a toggle
 * flips it between, how it reads, how a driven value is written into it, and how it lets go once nothing
 * drives it. A slot's runtime is built here; the voice brings the others (the visual runtime, the Main
 * mix, another body's axis, the Ring) and the table is keyed by kind, so a kind without one does not
 * compile. The drivers know none of them.
 */
import { TARGET_KINDS, decodeTarget, type TargetKind, type TargetRef } from '../../rack';
import { MODULE_CATALOG } from './catalog';
import { findParam, switchValues, type ModuleParam, type ParamValue } from './schema';

/** One thing a mapping names, as the drivers meet it. */
export interface DrivenTarget {
  /**
   * The parameter an axis would drive, or undefined when this target has none by that name (the driver
   * keeps live numbers only). `onMove`: written only when the axis moves, never on a compile (a control
   * with a life of its own, like another body's axis: setting the mapping or rebuilding the chain must
   * not snap it to where this axis stands).
   */
  axis(parameter: string): { param: ModuleParam; onMove?: boolean } | undefined;
  /**
   * The [off, on] values a toggle flips `parameter` between, or null when it is no switch of this target.
   * Absent: this target has no switches (its `read` is a toggle's too, so it is absent as well).
   */
  toggle?(parameter: string): readonly [ParamValue, ParamValue] | null;
  /**
   * The switches of this target follow their toggle both ways: toggle off sets the switch's other
   * value, where a module's switch gives the panel value back. For a switch that has no panel value of
   * its own, because it is itself live state a hand also changes (the transport's buttons).
   */
  mirror?: boolean;
  /** The value of `parameter` as it runs, for the switches this target has. */
  read?(parameter: string): ParamValue | undefined;
  /**
   * Write a value into `parameter`. `axis`: an axis moved it, many times a frame, so the UI is told once a
   * frame; `toggle`: a switch flipped (or was handed back), told now.
   */
  write(parameter: string, value: ParamValue, via: 'axis' | 'toggle'): void;
}

type RefOf<K extends TargetKind> = Extract<TargetRef, { kind: K }>;

/** Whether the axes of `dimensionId` drive `module.parameter` now. */
export type Drives = (dimensionId: string, module: string, parameter: string) => boolean;

/** One kind of target, as the voice runs it. */
export interface DrivenKind<R extends TargetRef> {
  /** The target a mapping of this kind names in the dimension, or undefined when the dimension has none. */
  of(dimensionId: string, ref: R): DrivenTarget | undefined;
  /**
   * The dimension's axes changed: every parameter of this kind that nothing drives any more gets its
   * resting value back (the rack's, the look's). `drives`: whether a dimension's axes still drive one.
   * Absent: a parameter let go stays where its axis left it.
   */
  release?(dimensionId: string, drives: Drives): void;
}

/** Every kind's runtime; a kind left out is a compile error. */
export type DrivenKinds = { readonly [K in TargetKind]: DrivenKind<RefOf<K>> };

export function createDrivenTargets(kinds: DrivenKinds) {
  const kindOf = (ref: TargetRef) => kinds[ref.kind] as DrivenKind<TargetRef>;
  return {
    /** The target `module` names in the dimension, or undefined. */
    of(dimensionId: string, module: string): DrivenTarget | undefined {
      const ref = decodeTarget(module);
      return kindOf(ref).of(dimensionId, ref);
    },
    /** Give every kind the chance to let go of what nothing drives any more. */
    release(dimensionId: string, drives: Drives): void {
      for (const kind of TARGET_KINDS) kinds[kind].release?.(dimensionId, drives);
    },
  };
}

export type DrivenTargets = ReturnType<typeof createDrivenTargets>;

/** What a slot's runtime needs of the voice. */
export interface SlotHost {
  /** The slot running in the dimension's chain, if any. */
  slot(dimensionId: string, slotId: string): { moduleId: string } | undefined;
  read(dimensionId: string, slotId: string, key: string): ParamValue | undefined;
  write(dimensionId: string, slotId: string, key: string, value: ParamValue, via: 'axis' | 'toggle'): void;
}

/** A slot of the dimension's chain: its manifest says what an axis drives and what a toggle flips. */
export function slotKind(host: SlotHost): DrivenKind<RefOf<'slot'>> {
  return {
    of(dimensionId, { slotId }) {
      const slot = host.slot(dimensionId, slotId);
      const manifest = slot && MODULE_CATALOG.get(slot.moduleId)?.manifest;
      if (!manifest) return undefined;
      return {
        axis: (parameter) => {
          const param = findParam(manifest, parameter);
          return param ? { param } : undefined;
        },
        toggle: (parameter) => switchValues(manifest, parameter),
        read: (key) => host.read(dimensionId, slotId, key),
        write: (key, value, via) => host.write(dimensionId, slotId, key, value, via),
      };
    },
  };
}
