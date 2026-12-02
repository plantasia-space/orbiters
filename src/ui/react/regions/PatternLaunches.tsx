/**
 * @file src/ui/react/regions/PatternLaunches.tsx
 * @description Makes every step sequencer's waiting pattern switch for this Orbiter, whichever surface
 * is open (`patternLauncher.ts`). Mounted once with the Orbiter's UI: it draws nothing.
 *
 * In the Studio the switch goes into the rack it saves, in the undo step of the tap that named it
 * (the stage's `setSlotPattern`);
 * in play, into the running voice for the session. In a room every peer's launcher makes the switch
 * on the same beat from the values that named it, so the launcher's own write never travels.
 */
import * as React from 'react';

import { useEngineModules } from '../engine/EngineContext';
import { createPatternLauncher } from '../../../audio/modules/midi-effects/stepSequencer/v1/patternLauncher';
import type { ParamValues } from '../../../rack/types';
import type { StepPatterns } from '../../../rack/stepPatterns';
import { useStageSlots } from './stageSlots';

type Values = Record<string, number | string>;

/**
 * The set and the values into a slot: the rack in the Studio, else the running voice. `launch`: the
 * write that makes a waiting switch, which is no undo step of its own.
 */
export function useSlotPatternsWrite(launch = false) {
  const modules = useEngineModules();
  const slots = useStageSlots();
  return React.useCallback((dimensionId: string, slotId: string, patterns: StepPatterns, params: ParamValues) => {
    const values = params as Values;
    if (slots?.setSlotPattern) {
      slots.setSlotPattern(dimensionId, slotId, patterns, true, values, launch);
      return;
    }
    // A switch made on its beat is made by every peer's own launcher: it stays here. A player's edit travels.
    if (launch) {
      modules.setPattern(dimensionId, slotId, patterns);
      modules.setParams(dimensionId, slotId, values);
    } else {
      modules.editSlot(dimensionId, slotId, { pattern: patterns, values: { ...values } });
    }
  }, [modules, slots, launch]);
}

export function PatternLaunches(): null {
  const modules = useEngineModules();
  const write = useSlotPatternsWrite(true);
  const writer = React.useRef(write);
  writer.current = write;
  React.useEffect(() => {
    const launcher = createPatternLauncher({
      chains: () => modules.getChains(),
      launch: (dimensionId, slotId, values, atBeat, done) => modules.launchParams(dimensionId, slotId, values, atBeat, done),
      write: (dimensionId, slotId, patterns, params) => writer.current(dimensionId, slotId, patterns, params),
    });
    launcher.sync();
    const off = modules.subscribe(() => launcher.sync());
    return () => {
      off();
      launcher.dispose();
    };
  }, [modules]);
  return null;
}
