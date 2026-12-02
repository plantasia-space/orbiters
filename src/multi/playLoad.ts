/**
 * The load meter's readings where play has no collection around it: single play and the
 * `?multi=` grid. Same capability as the collection's (`load.read`, through `bindRealmLoad`), so one
 * meter and the assistant read it alike. The sound is worked out from the rack each voice is running
 * (`orbiterLoad`, the Studio meter's table), not a stored reading: play has no collection card to keep
 * one. The visuals are measured live from the frames, once for the whole view.
 */
import { orbiterLoad, type RackLike } from '../audio/modules/moduleLoad';
import { bindRealmLoad, playInfoOf } from '../ui/react/engine/playCapabilities';
import type { SceneFrames } from '../visual/scene/runtime';
import { watchRealmVisuals, type FrameProbeHost, type RealmDrawing } from './realmVisualLoad';
import { stagesLoad, type StageLoad, type StagesLoad } from './stagesLoad';

/** The voices' sound, each from the rack it runs. `null` in `voiceIds`: single play's one voice. */
export function voicesSound(voiceIds: readonly (string | null)[]): StagesLoad | null {
  const stages = voiceIds.map((voiceId): StageLoad | null => {
    const info = playInfoOf(voiceId);
    if (!info) return null;
    const rack = info.rack();
    // What plays, by the name a person knows it by: the audio's, else the Orbiter's (its info view's first row).
    const title = info.audio()?.title ?? info.getTags('orbiter')[0]?.value ?? null;
    if (!rack) return { title, load: null };
    const { total, step } = orbiterLoad(rack as unknown as RackLike);
    return { title, load: { total, step } };
  });
  return stagesLoad(stages, stages.length);
}

/** A frame host whose frames may come and go (the scene is built after the header): `refresh` follows them. */
export interface RefreshingFrameHost extends FrameProbeHost {
  refresh(): void;
}

/** One voice's own scene loop as a frame host, for single play (the grid draws through its compositor). */
export function sceneFrameHost(frames: () => SceneFrames | null): RefreshingFrameHost {
  let probe: Parameters<NonNullable<FrameProbeHost['setFrameProbe']>>[0] = null;
  let held: SceneFrames | null = null;
  const onFrame = ({ nowSec }: { nowSec: number }) => probe?.onFrame(nowSec * 1000);
  const hold = (next: SceneFrames | null) => {
    held?.removeRenderCallback(onFrame);
    held?.setDrawProbe?.(null);
    held = next;
    if (!held || !probe) return;
    held.addRenderCallback(onFrame);
    held.setDrawProbe?.({ everyMs: probe.everyMs, onDraw: probe.onDraw });
  };
  return {
    setFrameProbe(next) {
      probe = next;
      hold(next ? frames() : null);
    },
    refresh() {
      const now = probe ? frames() : null;
      if (now !== held) hold(now);
    },
  };
}

export interface PlayLoadSource {
  /** The voices playing now. */
  voiceIds(): readonly (string | null)[];
  /** Where the view's frames are drawn; null: nothing draws (audio only). */
  frameHost: FrameProbeHost | RefreshingFrameHost | null;
  /** The visual modules drawing now; null: nothing on show. */
  drawing(): RealmDrawing | null;
}

/** Bind the view's load readings. Frames are watched from the first read on: a view nothing reads costs nothing. Returns the unbind. */
export function bindPlayLoad(source: PlayLoadSource): () => void {
  let visuals: ReturnType<typeof watchRealmVisuals> | null = null;
  const unbind = bindRealmLoad({
    sound: () => voicesSound(source.voiceIds()),
    visuals: () => {
      const host = source.frameHost;
      if (!host) return null;
      visuals ??= watchRealmVisuals(host, source.drawing);
      (host as Partial<RefreshingFrameHost>).refresh?.();
      return visuals.read();
    },
  });
  return () => {
    unbind();
    visuals?.dispose();
  };
}
