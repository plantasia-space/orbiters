/**
 * The load meter in the play header, only where no header is shared: single play (its one voice) and
 * the `?multi=` grid (its focused tile, the only one with a header). The Studio carries its own in the
 * Studio header, and a collection, queue or room one in theirs, for every stage at once.
 *
 * The grid's readings are bound by the grid itself (`createMultiOrbiterApp`); single play binds its
 * own here, from its one voice's rack and its scene's frames, for as long as the header is up.
 */
import { useLayoutEffect } from 'react';

import { bindPlayLoad, sceneFrameHost } from '../../../multi/playLoad';
import { resolveBootTargetFromUrl } from '../../../utils/urlParams';
import { useEngine, useEngineScene } from '../engine/EngineContext';
import { isStudioEnabled } from '../studio/session/studioMode';
import { MultiLoadMeter } from '../studio/load/MultiLoadMeter';

/** Which play header carries the meter: none under a shared header, and one per view. */
function carriesMeter(voiceId: string | null | undefined): boolean {
  if (isStudioEnabled()) return false;
  const kind = resolveBootTargetFromUrl().kind;
  return kind === 'single' ? voiceId == null : kind === 'multi';
}

export function PlayLoadMeter() {
  const engine = useEngine();
  const scene = useEngineScene();
  const sole = engine.voiceId == null;
  const shown = carriesMeter(engine.voiceId);
  // A layout effect: bound before the meter's first read (an effect, which runs after every layout effect).
  useLayoutEffect(() => {
    if (!shown || !sole) return undefined;
    return bindPlayLoad({ voiceIds: () => [null], frameHost: sceneFrameHost(() => scene.frames()), drawing: () => scene.drawing() });
  }, [shown, sole, scene]);
  if (!shown) return null;
  return (
    <span className="orbiters-react-ui__header-slot">
      <MultiLoadMeter place="play" />
    </span>
  );
}
