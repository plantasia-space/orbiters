/**
 * @file src/ui/react/regions/PlayStageSlots.tsx
 * @description What play hands its own stage when no Studio wraps it (stageSlots.ts): a pick on the
 * body switcher takes the camera there, as it always has, and with the Moon or the Star picked the
 * view rail shows that body's dimensions and the axes and toggles drive the one picked there, as
 * the Studio's stage does. The World keeps the engine's dimensions (the play UI's own buttons, the
 * keys, MIDI). Which Moon and Star dimensions there are is the released rack's answer
 * (`modules.bodyDimensions`); an Orbiter saved before racks has none, and the Moon stays a camera.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';

import { useEngineCamera, useEngineModules } from '../engine/EngineContext';
import { useEngineSnapshot } from '../engine/useEngineSubscription';
import type { BodyDimensions } from '../engine/engineTypes';
import { NO_BODY_DIMENSIONS, offersBody } from '../../../voice/voiceRack';
import { busDimensionId, parseBusDimensionId, type BusBody } from '../../../audio/mainBus';
import type { DimensionId } from '../../../rack/constants';
import { BodyDimensionButtons, dimensionLabel, useBodyDimensionKeys } from './bodyDimensions';
import { useBusDimensionProps } from './BusDimensionTargets';
import { StageSlotsContext, useCameraAxes, useStageSlots, type StageSlots } from './stageSlots';


function PlayStageProvider({ children }: { children: ReactNode }) {
  const camera = useEngineCamera();
  const focus = useEngineSnapshot(camera, () => camera.getFocus());
  const modules = useEngineModules();
  const body: BusBody | null = focus === 'world' ? null : focus;
  // The same object until another Orbiter plays: a frame of axis-driven chain changes redraws nothing.
  const bodyDimensions = useSyncExternalStore(modules.subscribe, () => modules.bodyDimensions?.() ?? NO_BODY_DIMENSIONS);
  const on = body ? bodyDimensions[body] : NO_BODY_DIMENSIONS.moon;
  // A camera left on a body this Orbiter doesn't have goes back to the World.
  useEffect(() => {
    if (body && !offersBody(bodyDimensions, body)) camera.setFocus('world');
  }, [camera, body, bodyDimensions]);
  // Per body, the dimension picked last, for the Orbiter it was picked on (another starts on its
  // first); one switched off (or none yet) falls back to the first on.
  const [picks, setPicks] = useState<{ of: BodyDimensions; at: Partial<Record<BusBody, DimensionId>> }>({ of: bodyDimensions, at: {} });
  const held = body && picks.of === bodyDimensions ? picks.at[body] : undefined;
  const picked = body && on.length ? (held && on.includes(held) ? held : on[0]) : null;

  const pickFor = useCallback((id: DimensionId, at: BusBody) => {
    setPicks((current) => {
      const kept = current.of === bodyDimensions ? current.at : {};
      return kept[at] === id && current.of === bodyDimensions ? current : { of: bodyDimensions, at: { ...kept, [at]: id } };
    });
  }, [bodyDimensions]);
  const pick = useCallback((id: DimensionId) => {
    if (body) pickFor(id, body);
  }, [body, pickFor]);
  // A pick made off the stage (the paired phone's `moon:II`): the body's own dimension, as a tap here.
  // The camera already went to the body; the World's dimension is the engine's.
  useEffect(() => camera.onAxesRequest?.((dimensionId) => {
    const at = dimensionId ? parseBusDimensionId(dimensionId) : null;
    if (!dimensionId) camera.setFocus('world');
    // A dimension this Orbiter has switched on: picked, and the camera goes to its body.
    else if (at && bodyDimensions[at.body].includes(at.dimension as DimensionId)) {
      pickFor(at.dimension as DimensionId, at.body);
      camera.setFocus(at.body);
    }
  }), [camera, bodyDimensions, pickFor]);
  // A body with no dimensions on (an Orbiter saved before racks) leaves the keys to the World.
  useBodyDimensionKeys(() => ({ body: body && on.length ? body : 'world', on }), (id, at) => {
    if (at !== 'world') pickFor(id, at);
  });

  const axesDimension = body && picked ? busDimensionId(body, picked) : undefined;
  useCameraAxes(axesDimension);
  const busProps = useBusDimensionProps();

  const value = useMemo<StageSlots>(() => ({
    studio: false,
    bodies: {
      picked: focus,
      pick: (next) => camera.setFocus(next),
      enabled: () => camera.available(),
      shown: (at) => offersBody(bodyDimensions, at),
    },
    dimensionSelector: body && picked ? <BodyDimensionButtons on={on} picked={picked} pick={pick} label={dimensionLabel} midiProps={(id) => busProps(body, id)} /> : undefined,
    axesDimension,
  }), [focus, camera, body, picked, on, pick, axesDimension, bodyDimensions, busProps]);

  return <StageSlotsContext.Provider value={value}>{children}</StageSlotsContext.Provider>;
}

/** Play's stage slots, unless a Studio already hands its own. */
export function PlayStageSlots({ children }: { children: ReactNode }) {
  return useStageSlots() ? <>{children}</> : <PlayStageProvider>{children}</PlayStageProvider>;
}
