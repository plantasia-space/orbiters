/**
 * @file src/ui/react/regions/useInstrumentSurfaces.ts
 * @description The surfaces the focused dimension's chain offers ({@link surfacesFor}), read live: the
 * Playback panel's tabs, and whether the panel is offered at all (none without an instrument).
 */
import * as React from 'react';
import { surfacesFor, surfaceOverride, type InstrumentSurfaceKind, type SurfaceTab } from './instrumentSurface';
import { useEngineDims, useEngineModules } from '../engine/EngineContext';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';

const lookup = (moduleId: string) => MODULE_CATALOG.get(moduleId)?.manifest;

/** A surface tab as the region shows it: its value and its name. */
export interface ShownTab extends SurfaceTab {
  value: string;
  /** The module's name ("Arpeggiator"); null for the piano roll and the waveform. */
  name: string | null;
}

const tabKey = (tabs: readonly ShownTab[]) => tabs.map((tab) => `${tab.value}=${tab.name}`).join('|');

/**
 * The surfaces the focused dimension's chain offers, the one it opens on first ({@link surfacesFor}).
 * The chains notify once a frame while axes move, so this keeps what it read and re-renders only
 * when it changes.
 */
export function useInstrumentSurfaces(): readonly ShownTab[] {
  const dims = useEngineDims();
  const modules = useEngineModules();
  const read = React.useCallback((): ShownTab[] => {
    const forced = typeof window !== 'undefined' ? surfaceOverride(window.location.search) : null;
    if (forced) return [{ kind: forced, slotId: null, value: forced, name: null }];
    const dimensionId = dims.active();
    const chain = dimensionId ? modules.getChains()[dimensionId] : undefined;
    return surfacesFor(chain, lookup).map((tab) => {
      const slot = tab.slotId ? chain?.find((s) => s.slotId === tab.slotId) : undefined;
      return { ...tab, value: tab.slotId ? `${tab.kind}:${tab.slotId}` : tab.kind, name: slot ? lookup(slot.moduleId)?.type ?? null : null };
    });
  }, [dims, modules]);
  const [tabs, setTabs] = React.useState(read);
  React.useEffect(() => {
    const update = () => {
      const next = read();
      setTabs((was) => (tabKey(was) === tabKey(next) ? was : next));
    };
    update();
    const offDims = dims.subscribe(update);
    const offModules = modules.subscribe(update);
    return () => {
      offDims();
      offModules();
    };
  }, [dims, modules, read]);
  return tabs;
}

/** The surface the region opens on: the first the chain offers, or null when it offers none. */
export function useInstrumentSurface(): InstrumentSurfaceKind | null {
  return useInstrumentSurfaces()[0]?.kind ?? null;
}
