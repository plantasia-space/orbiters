/**
 * Makes a step sequencer's waiting pattern switch. A tap only names the pattern and its beat in the
 * slot's values (`patternNext`, `patternAt`); this hears it, wherever it came from, and does the rest:
 *
 * 1. it hands the voice the pattern's values to write on that beat, on the sample (`launch`: at once
 *    when stopped, or when the beat is already behind, as for a peer that hears the switch late);
 * 2. once the voice says they are in force, it writes them into the slot with which pattern plays,
 *    and nothing waiting: the slot's values are again the pattern that plays.
 *
 * A switch taken back, or another one named, takes the write back first. Pure of React and of the
 * engine: the host says where the chains are and how to write.
 */
import type { ParamValues, SlotPattern } from '../../../../../rack/types';
import {
  STEP_SEQUENCER_ID, isStepPatterns, patternAt, patternsOf, queuedPattern, storedValues, switchPattern, type StepPatterns,
} from '../../../../../rack/stepPatterns';

/** A slot as the launcher reads it. */
export interface LauncherSlot {
  slotId: string;
  moduleId: string;
  params?: ParamValues;
  pattern?: SlotPattern;
}

export interface PatternLauncherHost {
  /** The voice's chains now, by dimension. */
  chains(): Readonly<Record<string, readonly LauncherSlot[]>>;
  /**
   * The values in force together from beat `atBeat` on the running voice; `done` once they are. Null
   * takes back the write still waiting. `done(false)`: the write was let go unmade (the unit running
   * the slot was rebuilt). False when nothing runs the slot.
   */
  launch(dimensionId: string, slotId: string, values: ParamValues | null, atBeat?: number, done?: (inForce?: boolean) => void): boolean;
  /**
   * The set and the values, into the slot (the rack it saves, or the running voice), together. No undo
   * step of its own: the tap that named the switch is the step, and undoing it must not name it again.
   */
  write(dimensionId: string, slotId: string, patterns: StepPatterns, params: ParamValues): void;
}

export interface PatternLauncher {
  /** The chains changed: hear what waits now. */
  sync(): void;
  dispose(): void;
}

interface Waiting {
  pattern: number;
  at: number;
  /** Its values are in force and written into the slot: only the slot's own word that nothing waits is left to hear. */
  made?: boolean;
}

const contentOf = (slot: LauncherSlot): StepPatterns | null => (isStepPatterns(slot.pattern) ? slot.pattern : null);

export function createPatternLauncher(host: PatternLauncherHost): PatternLauncher {
  const waiting = new Map<string, Waiting>();
  let disposed = false;
  const keyOf = (dimensionId: string, slotId: string) => `${dimensionId}\u0000${slotId}`;

  const find = (dimensionId: string, slotId: string): LauncherSlot | undefined =>
    host.chains()[dimensionId]?.find((slot) => slot.slotId === slotId && slot.moduleId === STEP_SEQUENCER_ID);

  /**
   * The pattern's values are in force: the slot's values become it. The entry stays, marked made,
   * until the slot itself says nothing waits: a host may write the values one by one, each heard here
   * with the switch still named, and none of those is a switch to make again.
   */
  const commit = (dimensionId: string, slotId: string, entry: Waiting): void => {
    const key = keyOf(dimensionId, slotId);
    if (waiting.get(key) !== entry || entry.made) return;
    const slot = find(dimensionId, slotId);
    const still = slot ? queuedPattern(slot.params) : null;
    if (!slot || !still || still.pattern !== entry.pattern || still.at !== entry.at) {
      waiting.delete(key);
      return;
    }
    entry.made = true;
    const edit = switchPattern(contentOf(slot), slot.params, entry.pattern);
    host.write(dimensionId, slotId, edit.patterns, edit.params);
  };

  /** The voice let the write go unmade (its unit was rebuilt): the switch still waits, so it is asked for again. */
  const dropped = (dimensionId: string, slotId: string, entry: Waiting): void => {
    const key = keyOf(dimensionId, slotId);
    if (waiting.get(key) !== entry || entry.made) return;
    waiting.delete(key);
    setTimeout(() => { if (!disposed) sync(); }, 0);
  };

  function sync(): void {
    const seen = new Set<string>();
    for (const [dimensionId, slots] of Object.entries(host.chains())) {
      for (const slot of slots) {
        if (slot.moduleId !== STEP_SEQUENCER_ID) continue;
        const key = keyOf(dimensionId, slot.slotId);
        seen.add(key);
        const next = queuedPattern(slot.params);
        const was = waiting.get(key);
        if (!next) {
          if (was) {
            waiting.delete(key);
            if (!was.made) host.launch(dimensionId, slot.slotId, null);
          }
          continue;
        }
        if (was && was.pattern === next.pattern && was.at === next.at) continue;
        const entry: Waiting = { pattern: next.pattern, at: next.at };
        waiting.set(key, entry);
        const values = storedValues(patternAt(patternsOf(contentOf(slot), slot.params), next.pattern));
        const done = (inForce = true) => (inForce ? commit(dimensionId, slot.slotId, entry) : dropped(dimensionId, slot.slotId, entry));
        // Beat 0 is "at once" (`pickPattern`), wherever the playhead is: before the grid's first beat too.
        const atBeat = next.at > 0 ? next.at : Number.NEGATIVE_INFINITY;
        // Nothing runs it: nothing to wait for.
        if (!host.launch(dimensionId, slot.slotId, values, atBeat, done)) done();
      }
    }
    // A slot gone with its switch waiting: nothing is left to make it on.
    for (const key of [...waiting.keys()]) if (!seen.has(key)) waiting.delete(key);
  }

  return {
    sync,
    dispose() {
      disposed = true;
      waiting.clear();
    },
  };
}
