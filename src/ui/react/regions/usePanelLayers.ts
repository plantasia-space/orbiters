/**
 * @file src/ui/react/regions/usePanelLayers.ts
 * @description When each per-axis layer under the XYZ dials is on screen.
 *
 * A layer used to be visible only while its own panel was the active one. But leaving a panel does
 * not turn anything OFF — the Cosmic LFO panel has no exit handler at all, and the Sensors one only
 * tears down when no axis is active. So an LFO output left on kept running and an enabled sensor kept
 * driving while its control was gone from the screen, and the only way to switch one off was to
 * navigate back to the panel it came from.
 *
 * So a layer is on screen when its own panel is active, OR while any of x/y/z still has it enabled:
 *   - its own panel is active → FULL: every control that panel owns
 *   - enabled somewhere       → ENABLE-ONLY: the enable hexagons alone, so it stays reachable
 *   - neither                 → HIDDEN
 *
 * The same for every layer, whichever panel is open (Playback and the Cosmic LFO panel included): what is
 * on stays on screen. A layer never hides because another panel is crowded; entering a panel always
 * shows you what it owns, and what is running elsewhere stays reachable.
 *
 * Three layers: the Cosmic LFO (each axis's LFO output), the sensors, and the jam panel's own toggles
 * (the rack's tX / tY / tZ).
 * Adding a fourth later is one row of `LAYERS` — the rule itself stays in one place, which is what
 * keeps the layers from drifting apart as this gets refined.
 */
import { useEffect, useMemo, useState } from 'react';
import { useEngineLfo, useEngineSensors } from '../engine/EngineContext';
import { useActivePanel } from './useActivePanel';

const AXES = ['x', 'y', 'z'] as const;

/** One row per layer: its key, and the panel action that owns the layer's full form. */
const LAYERS = [
  { key: 'cosmic', action: 'cosmic-lfo' },
  { key: 'sensors', action: 'sensors' },
  { key: 'toggles', action: 'jamming' },
] as const;

export type LayerKey = (typeof LAYERS)[number]['key'];
export type LayerVisibility = 'full' | 'enable-only' | 'hidden';

/** The per-axis on/off a layer is driven by — the `sensors` surface's shape (the `lfo` one is read
 *  through it). */
interface AxisLayerSurface {
  isEnabled(axis: string, dimensionId?: string): boolean;
  subscribe(listener: () => void): () => void;
}

/**
 * True while ANY axis has this layer enabled.
 *
 * Re-read on the surface's own change subscription, which is event-driven (the bank's and the
 * sensors' change events), never per frame — so this costs nothing while an LFO is running. That
 * subscription also fires on a dimension switch, which matters: the enable is scoped per dimension,
 * so a layer running on one dimension correctly leaves the screen when you select another.
 */
function useAnyAxisEnabled(surface: AxisLayerSurface, dimensionId?: string): boolean {
  const [on, setOn] = useState(() => AXES.some((axis) => surface.isEnabled(axis, dimensionId)));
  useEffect(() => {
    const read = () => setOn(AXES.some((axis) => surface.isEnabled(axis, dimensionId)));
    // Read once on (re)subscribe: the surface may have changed between the initial state and the
    // listener landing — a remote peer claiming an axis, or a dimension switch.
    read();
    return surface.subscribe(read);
  }, [surface, dimensionId]);
  return on;
}

/**
 * How much of each per-axis layer the XYZ column should render right now. `togglesOn`: any of the
 * jam toggles is on (the caller reads them: they are per dimension, and the Studio pins one).
 * `dimensionId`: a Moon or Star dimension picked (`moon:II`), whose sensors are the ones read.
 */
export function usePanelLayers(togglesOn = false, dimensionId?: string): Record<LayerKey, LayerVisibility> {
  const action = useActivePanel()?.action;
  const lfo = useEngineLfo();
  const outputs = useMemo<AxisLayerSurface>(() => ({ isEnabled: (axis) => lfo.isOn(axis), subscribe: (listener) => lfo.subscribe(listener) }), [lfo]);
  // Both surfaces are read unconditionally — they are context lookups, and a hook cannot be called
  // once per table row.
  const enabled: Record<LayerKey, boolean> = {
    cosmic: useAnyAxisEnabled(outputs),
    sensors: useAnyAxisEnabled(useEngineSensors(), dimensionId),
    toggles: togglesOn,
  };

  return LAYERS.reduce(
    (acc, layer) => {
      if (action === layer.action) acc[layer.key] = 'full';
      else if (enabled[layer.key]) acc[layer.key] = 'enable-only';
      else acc[layer.key] = 'hidden';
      return acc;
    },
    {} as Record<LayerKey, LayerVisibility>,
  );
}
