/**
 * @file src/ui/react/regions/ClipLaunches.tsx
 * @description Makes every dimension's waiting clip launch for this Orbiter, whichever surface is open
 * (`clipLauncher.ts`). Mounted once with the Orbiter's UI: it draws nothing.
 *
 * In the Studio the made launch goes into the rack it saves, in the undo step of the tap that named it;
 * in play, into the running voice for the session. In a room every peer's launcher makes the launch on
 * the same beat from the set that named it, so the launcher's own write never travels.
 */
import * as React from 'react';

import { useEngineModules } from '../engine/EngineContext';
import { createClipLauncher } from '../../../audio/notes/clipLauncher';
import type { NoteClipSet } from '../../../rack/clipSet';
import type { NoteClip } from '../../../rack/types';
import { useStageSlots } from './stageSlots';

export function ClipLaunches(): null {
  const modules = useEngineModules();
  const slots = useStageSlots();
  const write = React.useRef(slots?.setClips);
  write.current = slots?.setClips;
  React.useEffect(() => {
    const launcher = createClipLauncher<NoteClip>({
      sets: () => Object.fromEntries(Object.keys(modules.getChains()).map((dimensionId) => [dimensionId, modules.getClips(dimensionId)])),
      player: {
        swap: (dimensionId, clip, atBeat, done) => modules.launchClip(dimensionId, clip, atBeat, done),
        cancel: (dimensionId) => modules.cancelClipLaunch(dimensionId),
      },
      write: (dimensionId, set: NoteClipSet) => {
        if (write.current) write.current(dimensionId, set, true, true);
        else modules.commitClips(dimensionId, set);
      },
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
