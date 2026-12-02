/**
 * @file src/ui/react/studio/mappings/useBodyAxes.ts
 * @description The World's and the Moon's axes as the Main mix panel shows them: each axis of each
 * dimension that is on, read from the parameter manager where the voice keeps it (the stage's own
 * values, a Star axis's drive included) and turned there by a hand, as the stage's knob turns it.
 * Values are the axes' 0…1 travel (rest at 0.5), the units a Star mapping onto a body axis uses.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEngineDims, useEngineParams } from '../../engine/EngineContext';
import type { ParamController } from '../../engine/engineTypes';
import { busDimensionId } from '../../../../audio/mainBus';
import { degreesToRack, rackToDegrees } from '../../../../audio/modules/axisMapping';
import { bodyAxisKey, parseBodyAxisKey } from '../../../../audio/modules/audio-effects/bodyAxes/latest';
import { AXIS_KEYS, DIMENSION_IDS, type DimensionId } from '../../../../rack/constants';

/** A hand's priority, as the stage's knobs write (`useParameter`'s default). */
const HAND = 100;

interface Target { key: string; axis: string; engineId: string }

/** `was` when `next` holds the same values (an axis that didn't move), else `next`. */
const same = (was: Record<string, number>, next: Record<string, number>) => {
  const keys = Object.keys(next);
  return keys.length === Object.keys(was).length && keys.every((k) => was[k] === next[k]) ? was : next;
};

export function useBodyAxes(world: readonly DimensionId[], moon: readonly DimensionId[]): {
  values: Readonly<Record<string, number>>;
  /** The knobs' keys (`world_I_x`), the same array while the dimensions on are. */
  keys: readonly string[];
  set: (key: string, value: number, commit: boolean) => void;
} {
  const params = useEngineParams();
  const dims = useEngineDims();
  // The World's dimensions run under the voice's own ids, in order; the Moon's under the bus's.
  const worldIds = dims.list().map((d) => d.id).join('|');
  const signature = `${world.join(',')}|${moon.join(',')}|${worldIds}`;
  const targets = useMemo<Target[]>(() => {
    const ids = worldIds ? worldIds.split('|') : [];
    const out: Target[] = [];
    for (const d of world) {
      const engineId = ids[DIMENSION_IDS.indexOf(d)];
      if (engineId) for (const axis of AXIS_KEYS) out.push({ key: bodyAxisKey(`world.${d}`, axis), axis, engineId });
    }
    for (const d of moon) for (const axis of AXIS_KEYS) out.push({ key: bodyAxisKey(`moon.${d}`, axis), axis, engineId: busDimensionId('moon', d) });
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  const byKey = useMemo(() => new Map(targets.map((t) => [t.key, t])), [targets]);
  const keys = useMemo(() => targets.map((t) => t.key), [targets]);
  const read = useCallback(() => Object.fromEntries(targets.map((t) => [t.key, degreesToRack(Number(params.get(t.axis, t.engineId) ?? 0))])), [params, targets]);
  const [values, setValues] = useState<Record<string, number>>(read);
  const controllers = useRef(new Map<string, ParamController>());
  useEffect(() => {
    setValues(read());
    // The axes move up to every frame (a hand, the LFO, a Star axis): one render per frame at most.
    let frame = 0;
    const changed = () => {
      // The same object while no axis moved: nothing downstream rebuilds for a frame that changed nothing.
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; setValues((was) => same(was, read())); });
    };
    const subscribed: [ParamController, string][] = [];
    for (const t of targets) {
      const controller: ParamController = { onParameterChanged: changed };
      params.subscribe(controller, t.axis, HAND, t.engineId);
      controllers.current.set(t.key, controller);
      subscribed.push([controller, t.axis]);
    }
    return () => {
      if (frame) cancelAnimationFrame(frame);
      for (const [controller, axis] of subscribed) params.unsubscribe(controller, axis);
      controllers.current.clear();
    };
  }, [params, targets, read]);
  const set = useCallback((key: string, value: number, commit: boolean) => {
    const t = byKey.get(key);
    if (!t || !parseBodyAxisKey(key)) return;
    params.setDimensionValue(t.axis, t.engineId, rackToDegrees(value), controllers.current.get(key), HAND,
      commit ? { updateIntent: 'commit', notifyIfUnchanged: true } : { updateIntent: 'live' });
  }, [params, byKey]);
  return { values, keys, set };
}
