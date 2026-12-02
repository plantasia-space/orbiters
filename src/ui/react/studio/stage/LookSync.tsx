/**
 * @file src/ui/react/studio/stage/LookSync.tsx
 * @description While the Studio is open it drives what the stage shows of the look: the document's
 * record (so every `look.*` edit applies live) and the body and dimension picked on its stage. Play's
 * own dimension switches take over again when the Studio closes. Renders nothing.
 */
import { useEffect, useSyncExternalStore } from 'react';

import { useEngineLook } from '../../engine/EngineContext';
import type { RackRecord } from '../../../../rack';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

/** @param rackKnown the document holds the Orbiter's own record (until then it holds a stand-in, never shown). */
export function LookSync({ session, rackKnown }: { session: Session; rackKnown: boolean }) {
  const look = useEngineLook();
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const rack = useSyncExternalStore(session.docStore.subscribe, () => session.docStore.getSnapshot().doc.rack) as RackRecord | undefined;
  const body = view.stage.body;
  const dimension = view.stage.dimension[body];

  useEffect(() => {
    look.drive(true);
    return () => look.drive(false);
  }, [look]);

  useEffect(() => {
    if (!rackKnown || !rack) return;
    look.setRecord(rack);
    look.show(body, dimension);
  }, [look, rackKnown, rack, body, dimension]);

  return null;
}
