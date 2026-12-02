/**
 * @file src/ui/react/studio/session/previewSession.ts
 * @description Plays what the Studio's preview picks choose (the world in the header, the audio in the
 * module that plays the track). The preview audio and world are fields of the
 * Studio document; this follows them onto the live stage by asking the voice for the same in-place
 * session swap the collection studio uses (`orbiters:session-load`), always with the Orbiter being
 * edited (none in the demo). No audio picked plays the track the editor opened with; no world picked
 * keeps the world the stage opened on, whatever audio is picked (the two are chosen apart).
 */

import { rackPlaysNoTrack } from '../../../../audio/modules/loadPlan';
import { STUDIO_PREVIEW_SOURCE } from '../../../../session/sessionController';
import type { StudioDoc } from './studioSession';

/** What the preview follows: the Orbiter, the track and the world. */
interface PreviewIds {
  trackId: string;
  orbiterId: string | null;
  worldId: string | null;
}

const keyOf = ({ trackId, orbiterId, worldId }: PreviewIds): string => `${trackId}|${orbiterId}|${worldId ?? ''}`;

/** The options of {@link followPreview}. */
export interface FollowPreviewOptions {
  session: { docStore: { subscribe: (fn: () => void) => () => void; getSnapshot: () => { doc: StudioDoc } } };
  /** the Orbiter being edited (null: none, the demo) */
  orbiterId: string | null;
  /** what the stage is playing now, and the world it shows */
  live: { trackId: string; worldId: string | null };
  /**
   * the world the stage shows, read when `live.worldId` is not known yet (the track still
   * loading): pinned at the first change, before any pick lands
   */
  shownWorld?: () => string | null;
  /** play the document's picks right away, not only once they change */
  applyNow?: boolean;
  /** where the voice listens for session loads */
  target?: EventTarget;
}

/**
 * @returns stops following
 */
export function followPreview({ session, orbiterId, live, shownWorld = () => null, target = window, applyNow = false }: FollowPreviewOptions): () => void {
  // The world no pick keeps: the one the stage opened on, read once it is known.
  let openWorld: string | null = live.worldId;
  const baseWorld = () => (openWorld ??= shownWorld());
  let current = keyOf({ trackId: live.trackId, orbiterId, worldId: baseWorld() });
  // The track the stage plays now: what a notes instrument keeps.
  let playing = live.trackId;
  const wanted = (): PreviewIds => {
    const { doc } = session.docStore.getSnapshot();
    return {
      // A rack with no track instrument plays no track: swapping the stage's track would rebuild the
      // voice for nothing. The preview track takes over once a track instrument is back.
      trackId: rackPlaysNoTrack(doc.rack) ? playing : doc.previewTrack?.id ?? live.trackId,
      orbiterId,
      worldId: doc.previewWorld?.id ?? baseWorld(),
    };
  };
  const sync = () => {
    // Learnt only now: the stage was already showing it, so it is no change to ask for.
    if (openWorld === null && baseWorld() !== null && current === keyOf({ trackId: playing, orbiterId, worldId: null })) {
      current = keyOf({ trackId: playing, orbiterId, worldId: openWorld });
    }
    const ids = wanted();
    const key = keyOf(ids);
    if (key === current) return;
    current = key;
    playing = ids.trackId;
    // No Orbiter (the demo): none is named, so the track keeps its own default Orbiter.
    const request = { trackId: ids.trackId, ...(orbiterId ? { orbiterId } : {}), entangledWorldId: ids.worldId };
    target.dispatchEvent(
      new CustomEvent('orbiters:session-load', {
        detail: {
          session: { ...request, requested: request, source: STUDIO_PREVIEW_SOURCE },
          payload: { source: STUDIO_PREVIEW_SOURCE },
        },
      }),
    );
  };
  if (applyNow) sync();
  // Every document change lands here (a rename too); only a change of what plays reaches the voice.
  return session.docStore.subscribe(sync);
}
