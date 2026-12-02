/**
 * @file src/ui/react/regions/BusDimensionTargets.tsx
 * @description The Moon's and the Star's dimension buttons as MIDI targets, as the World's are.
 *
 * A press (a key, a pad, a button) picks that body and dimension the way the paired phone does: the
 * stage (play's or the Studio's) picks the dimension and takes the camera there; one switched off is
 * not picked, and a shared session that gates dimension switches gates this too. The targets live here, under the view rail, whichever body is shown: on the
 * picked body's buttons while they show (where they are learned), on hidden anchors for the other
 * body, so a pad learned on Moon II still answers while the World is on screen.
 */
import * as React from 'react';

import { useEngineCamera, useEngineVoiceId } from '../engine/EngineContext';
import { useValueTargets, valueTargetProps } from '../parameters';
import { BUS_BODIES, busDimensionId, type BusBody } from '../../../audio/mainBus';
import { DIMENSION_IDS, type DimensionId } from '../../../rack/constants';
import { CollapsedMidiAnchors } from './CollapsedMidiAnchors';
import { dimensionComponentId } from './DimensionSelector';
import { dimensionLabel } from './bodyDimensions';
import { useStageSlots } from './stageSlots';

const TARGETS = BUS_BODIES.flatMap((body) => DIMENSION_IDS.map((dimension) => {
  const dimensionId = busDimensionId(body, dimension);
  return { id: dimensionComponentId(dimensionId), body, dimension, dimensionId };
}));
const BY_ID = new Map(TARGETS.map((target) => [target.id, target]));
const IDS = TARGETS.map((target) => target.id);

/** The owner's re-match of its targets to the buttons on screen, run when a selector draws them. */
const resyncs = new Set<() => void>();

/**
 * The `{ id, data-automatable }` a Moon's or Star's dimension button carries. The selector drawing the
 * buttons calls it: each time it renders, the targets are matched again to the buttons it drew (a
 * dimension switched on draws one the owner has not seen).
 */
export function useBusDimensionProps(): (body: BusBody, dimension: DimensionId) => Record<string, string> {
  const voiceId = useEngineVoiceId();
  React.useEffect(() => {
    resyncs.forEach((resync) => resync());
  });
  return React.useCallback((body, dimension) => valueTargetProps(dimensionComponentId(busDimensionId(body, dimension)), voiceId), [voiceId]);
}

export function BusDimensionTargets() {
  const camera = useEngineCamera();
  const picked = useStageSlots()?.bodies?.picked ?? 'world';
  const held = React.useRef(new Map<string, boolean>());
  const onMidi = React.useCallback((id: string, value: number) => {
    // A press is any value above nothing after nothing; a release does nothing.
    const down = value > 0;
    const was = held.current.get(id) ?? false;
    held.current.set(id, down);
    if (!down || was) return;
    const target = BY_ID.get(id);
    if (target) camera.requestAxes?.(target.dimensionId);
  }, [camera]);
  const { domProps, sync } = useValueTargets(IDS, onMidi);
  React.useEffect(() => {
    resyncs.add(sync);
    return () => {
      resyncs.delete(sync);
    };
  }, [sync]);
  // The picked body's buttons carry their own; the other body's answer on anchors no one sees.
  const hidden = TARGETS.filter((target) => target.body !== picked);
  return (
    <CollapsedMidiAnchors
      learnable={false}
      items={hidden.map((target) => ({ componentId: target.id, label: dimensionLabel(target.dimension), midiProps: domProps(target.id) }))}
    />
  );
}
