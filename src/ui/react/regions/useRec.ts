/**
 * @file src/ui/react/regions/useRec.ts
 * @description The voice's REC as a surface reads it: on or off, what is armed, and the module the
 * player is looking at (what REC arms when it is turned on with nothing armed). A source with no REC
 * (a module chain on the site) reads it off, with nothing armed.
 */
import * as React from 'react';
import type { EngineModules, EngineModuleSlot, RecArm, RecState } from '../engine/engineTypes';
import { armKey } from '../../../voice/recParts';
import { DRUM_SEQUENCER_ID } from '../../../rack/drumPattern';
import { STEP_SEQUENCER_ID } from '../../../rack/stepPatterns';
import { useEngineModules, useEngineTransport } from '../engine/EngineContext';

/** What a surface reads of a voice's REC; absent where there is none. */
export type RecModules = Partial<Pick<EngineModules, 'rec' | 'subscribeRec' | 'focusRec' | 'armRec' | 'recordPattern'>>;

const NO_REC: RecState = Object.freeze({ on: false, arms: Object.freeze([]), focus: null });

/** The voice's REC; re-renders when it changes. */
export function useRec(modules: RecModules): RecState {
  return React.useSyncExternalStore(
    React.useCallback((listener: () => void) => modules.subscribeRec?.(listener) ?? (() => {}), [modules]),
    () => modules.rec?.() ?? NO_REC,
  );
}

/** Is this module armed? */
export const isArmed = (rec: RecState, arm: RecArm | null): boolean => !!arm && rec.arms.some((a) => armKey(a) === armKey(arm));

/** While a surface shows a module, it is the one REC arms when nothing is armed. */
export function useRecFocus(arm: RecArm | null, modules: RecModules): void {
  const key = arm ? armKey(arm) : '';
  React.useEffect(() => (arm && modules.focusRec ? modules.focusRec(arm) : undefined), [modules, key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** What a header's Arm takes (the library's ModuleArmButton, ModulePanel's `arm`). */
export interface ArmControl {
  armed: boolean;
  recording: boolean;
  onArmedChange: (armed: boolean) => void;
}

/** A header's Arm from what a surface already reads: whether it is armed, REC on, and playing. */
export function armControl(arm: RecArm, armed: boolean, recOn: boolean, playing: boolean, modules: Pick<EngineModules, 'armRec'>): ArmControl {
  return { armed, recording: armed && recOn && playing, onArmedChange: (on) => { modules.armRec(arm, on); } };
}

/**
 * An Arm for a header, drawn in one place wherever the module shows: right after its power and its
 * action. Null where nothing records (`arm` null), and then it listens to nothing; otherwise it
 * re-renders only when its own state changes (armed, recording).
 */
export function useArm(arm: RecArm | null): ArmControl | null {
  const modules = useEngineModules();
  const transport = useEngineTransport();
  const key = arm ? armKey(arm) : '';
  const state = React.useSyncExternalStore(
    React.useCallback((listener: () => void) => {
      if (!key) return () => {};
      const offRec = modules.subscribeRec(listener);
      const offTransport = transport.subscribe(listener);
      return () => { offRec(); offTransport(); };
    }, [modules, transport, key]),
    () => {
      if (!arm) return '';
      const rec = modules.rec();
      return `${isArmed(rec, arm) ? 1 : 0}${rec.on && transport.isPlaying() ? 1 : 0}`;
    },
    () => '',
  );
  if (!arm) return null;
  return armControl(arm, state[0] === '1', state[1] === '1', true, modules);
}

/** The arm a module's slot records with: a Drum Sequencer's or a Step Sequencer's; null for the rest. */
export function slotArm(dimensionId: string | null | undefined, slot: Pick<EngineModuleSlot, 'slotId' | 'moduleId'> | null | undefined): RecArm | null {
  if (!dimensionId || !slot) return null;
  if (slot.moduleId === DRUM_SEQUENCER_ID) return { kind: 'drums', dimensionId, slotId: slot.slotId };
  if (slot.moduleId === STEP_SEQUENCER_ID) return { kind: 'steps', dimensionId, slotId: slot.slotId };
  return null;
}
