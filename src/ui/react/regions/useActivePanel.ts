/**
 * @file src/ui/react/regions/useActivePanel.ts
 * @description Read the active interaction PANEL (the PanelManager mode) inside a
 * region, re-rendering whenever it changes.
 *
 * The "panels" (Jamming / Sensors / Cosmic LFO / Playback / MIDI) are interaction
 * MODES, not layout regions: they all share ONE constant chrome (header, volume
 * rail, XYZ gauges, transport, interaction menu) and each one only ADDS or REMOVES
 * a few controls on top of that base — Jamming is the base with nothing extra
 * (`PanelManager.ts`). React regions encode that by rendering the constant chrome
 * always, and gating the per-panel extras on the active panel's `action`:
 *   - `sensors`     → the per-axis sensor toggles (under each XYZ knob)
 *   - `cosmic-lfo`  → the Cosmic LFO sub-panel
 *   - `playback`    → the waveform + zoom strip
 *
 * The active panel is not the WHOLE story for the first two: leaving a panel does not
 * disable what it started, so a layer that is still running keeps its enable hexagon on
 * screen. `usePanelLayers` composes this hook with the layer's own enabled state —
 * regions wanting that rule should use it rather than comparing `action` themselves.
 *
 * Returns the active `PanelOption` (id + action + label), or `undefined` before the
 * PanelManager has activated a panel — which correctly resolves to the Jamming base
 * (no extras), the right default for the play UI.
 */
import { createContext, useContext } from 'react';
import { useEnginePanels } from '../engine/EngineContext';
import { useEngineSubscription } from '../engine/useEngineSubscription';
import type { PanelOption } from '../engine/engineTypes';
import { useStageSlots } from './stageSlots';
import { useInstrumentSurfaces } from './useInstrumentSurfaces';

/** The panels only the World has: the Cosmic LFO drives its axes, Playback shows its waveform or notes. */
const WORLD_ONLY_PANELS: readonly string[] = Object.freeze(['cosmic-lfo', 'playback']);

/** Whether a panel is one only the World has. */
export const isWorldOnlyPanel = (action: string): boolean => WORLD_ONLY_PANELS.includes(action);

/** True while a Moon or Star dimension is picked: the World-only panels are neither offered nor drawn. */
export function useWorldOnlyPanelsHidden(): boolean {
  return !!useStageSlots()?.axesDimension;
}

/** What decides which panels are offered: a Moon or Star picked, and whether the dimension has a surface. */
export interface PanelsOffered { worldOnlyHidden: boolean; surface: boolean }

/** Read what decides which panels are offered (the dimension's surfaces only re-render on a change). */
export function usePanelsOffered(): PanelsOffered {
  const worldOnlyHidden = useWorldOnlyPanelsHidden();
  const surface = useInstrumentSurfaces().length > 0;
  return { worldOnlyHidden, surface };
}

/**
 * Whether a panel is offered: not a World-only one while a Moon or Star is picked, and not Playback
 * in a dimension without an instrument (it has no surface to show).
 */
export const isPanelOffered = (action: string, offered: PanelsOffered): boolean =>
  !(offered.worldOnlyHidden && isWorldOnlyPanel(action)) && !(action === 'playback' && !offered.surface);

/** True while the open mixer shows Jamming in place of a panel it meets (PlayFrame). */
export const MixerJammingContext = createContext(false);

/**
 * The panel the screen shows. A panel not offered (a World-only one while a Moon or Star dimension is
 * picked, Playback in a dimension without an instrument) shows as Jamming, in full, and so does any panel the open mixer meets: the panel itself is not
 * switched (nothing reaches the room or the other voices), so it is there again after.
 */
export function useActivePanel(): PanelOption | undefined {
  const panels = useEnginePanels();
  // Re-read whenever the panel switches (React menu OR the legacy chrome) —
  // `panels.subscribe` keys on `orbiters:panel-change`.
  useEngineSubscription(panels);
  const offered = usePanelsOffered();
  const underMixer = useContext(MixerJammingContext);
  const activeId = panels.active();
  const list = panels.list();
  const active = list.find((p) => p.id === activeId);
  const asJamming = active && (!isPanelOffered(active.action, offered) || (underMixer && active.action !== 'jamming'));
  return asJamming ? list.find((p) => p.action === 'jamming') : active;
}
