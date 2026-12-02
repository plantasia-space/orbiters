/**
 * @file src/ui/react/regions/generatorSlot.ts
 * @description The generator a surface edits (Ephemeris' steps, the Arpeggiator's keys and grid):
 * the focused dimension's generator slot, and the writes to its values (and to its assets: the
 * Sampler's instrument), and to the Star's Main mix, which no slot holds.
 */
import * as React from 'react';

import { useEngineDims, useEngineModules } from '../engine/EngineContext';
import type { EngineModuleSlot } from '../engine/engineTypes';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { useMixSwitch, useStageSlots } from './stageSlots';
import { surfaceGenerator } from './instrumentSurface';
import { STAR_MIXER_PARAMS, isOneOf } from '../../../rack/constants';
import type { MixerValues } from '../../../audio/mainBus';
import { channelSwitchOf, mixerSwitchOf } from '../../../audio/mixSwitches';
import { slotIsOff } from '../../../audio/modules/power';
import { PresetError, type PlantasiaPreset } from '../../../presets';
import { slotPresetEdits } from './slotPreset';

type Values = Record<string, number | string>;

const lookup = (moduleId: string) => MODULE_CATALOG.get(moduleId)?.manifest;

/**
 * The focused dimension and the slot a surface edits, re-read when the chains or the focus change:
 * `slotId`'s when given (each surface tab names its module), else the generator's.
 */
export function useGenerator(slotId?: string | null): { dimensionId: string; slot: EngineModuleSlot } | null {
  const pick = React.useCallback((chain: readonly EngineModuleSlot[] | undefined) => (
    slotId ? chain?.find((s) => s.slotId === slotId) ?? null : surfaceGenerator(chain, lookup)
  ), [slotId]);
  return useFocusedSlot(pick);
}

/** The focused dimension's instrument (the first in its chain): the piano roll's power is its. */
export function useInstrument(): { dimensionId: string; slot: EngineModuleSlot } | null {
  return useFocusedSlot(pickInstrument);
}
const pickInstrument = (chain: readonly EngineModuleSlot[] | undefined) =>
  chain?.find((slot) => lookup(slot.moduleId)?.kind === 'instrument') ?? null;

/** The focused dimension and the slot `pick` finds in its chain, re-read when the chains or the focus change. */
function useFocusedSlot(pick: (chain: readonly EngineModuleSlot[] | undefined) => EngineModuleSlot | null): { dimensionId: string; slot: EngineModuleSlot } | null {
  const dims = useEngineDims();
  const modules = useEngineModules();
  const read = React.useCallback(() => {
    const dimensionId = dims.active();
    const slot = pick(dimensionId ? modules.getChains()[dimensionId] : undefined);
    return dimensionId && slot ? { dimensionId, slot } : null;
  }, [dims, modules, pick]);
  const [state, setState] = React.useState(read);
  React.useEffect(() => {
    const update = () => setState((was) => {
      const next = read();
      return was && next && was.dimensionId === next.dimensionId && was.slot === next.slot ? was : next;
    });
    update();
    const offDims = dims.subscribe(update);
    const offModules = modules.subscribe(update);
    return () => {
      offDims();
      offModules();
    };
  }, [dims, modules, read]);
  return state;
}

export type Generator = NonNullable<ReturnType<typeof useGenerator>>;

/**
 * Writes to a slot's values (a generator's surface, a module's screen in the monitor): in the Studio
 * into the rack it saves (`commit` ends the gesture, one undo step), in play into the running voice for
 * the session (in a room, every peer's: a gesture not yet committed is a hand on the knob).
 */
export function useSlotWrite(generator: Generator | null) {
  const modules = useEngineModules();
  const dims = useEngineDims();
  const slots = useStageSlots();
  const mixSwitch = useMixSwitch();
  return React.useCallback((changes: Values, commit: boolean) => {
    if (!generator || !Object.keys(changes).length) return;
    const { dimensionId, slot } = generator;
    // A Channel's Solo or Mute is the mix's: ⌘ on the press clears the others of its kind.
    const pressed = commit ? channelSwitchOf(dimensionId, dims.list().map((d) => d.id), slot, changes) : null;
    if (pressed) mixSwitch(pressed);
    else if (slots?.setSlotParams) slots.setSlotParams(dimensionId, slot.slotId, changes, commit);
    else modules.editSlot(dimensionId, slot.slotId, { values: { ...changes } }, { held: !commit });
  }, [generator, slots, modules, dims, mixSwitch]);
}

/**
 * A module's power where its surface or screen shows it (the library's ModulePowerButton): on while
 * the slot plays, a press bypasses it or brings it back, as the panel's own power does.
 */
export function useSlotPower(dimensionId: string | null | undefined, slot: EngineModuleSlot | null | undefined): { on: boolean; toggle: () => void } {
  const modules = useEngineModules();
  const on = !slotIsOff(slot);
  const slotId = slot?.slotId;
  const toggle = React.useCallback(() => {
    if (dimensionId && slotId) modules.setBypass(dimensionId, slotId, on ? 1 : 0);
  }, [modules, dimensionId, slotId, on]);
  return { on, toggle };
}

/**
 * Writes to the Star's Main mix (its screen in the monitor), as `useSlotWrite` writes a slot's: in the
 * Studio into the rack it saves, as the drawer's panel does (`commit` ends the gesture, one undo step);
 * in play into the mix the voice runs, for the session, one play undo step per gesture. A key the mix
 * doesn't have is left out.
 */
export function useMixerWrite() {
  const modules = useEngineModules();
  const slots = useStageSlots();
  const mixSwitch = useMixSwitch();
  return React.useCallback((changes: Values, commit: boolean) => {
    for (const [key, value] of Object.entries(changes)) {
      if (!isOneOf(STAR_MIXER_PARAMS, key)) continue;
      // A body's Solo or Mute is the mix's: ⌘ on the press clears the others of its kind.
      const pressed = commit ? mixerSwitchOf(key) : null;
      if (pressed) {
        mixSwitch({ ...pressed, on: value === 'on' });
        continue;
      }
      if (slots?.setMixerParam) slots.setMixerParam(key, value, commit);
      else modules.setMixerParam(key, value as MixerValues[typeof key], { held: !commit });
    }
  }, [slots, modules, mixSwitch]);
}

/**
 * Picks what one of the slot's assets plays (the Sampler's instrument), as the values are written: in
 * the Studio into the rack, one undo step; in play into the running voice for the session (in a room,
 * every peer's).
 */
export function useAssetWrite(generator: Generator | null) {
  const modules = useEngineModules();
  const slots = useStageSlots();
  return React.useCallback((key: string, ref: string) => {
    if (!generator) return;
    const { dimensionId, slot } = generator;
    if (slots?.setSlotAsset) slots.setSlotAsset(dimensionId, slot.slotId, key, ref);
    else modules.editSlot(dimensionId, slot.slotId, { assets: { [key]: ref } });
  }, [generator, slots, modules]);
}

/**
 * Loads a module preset onto a slot where its screen shows (the monitor's header): in the Studio into
 * the rack it saves, as the dock's preset menu does (one undo step); in play into the running voice for
 * the session (in a room, every peer's). Throws when the preset can't load (another module's, a refusal).
 */
export function useSlotPreset(dimensionId: string | null | undefined, slot: EngineModuleSlot | null | undefined) {
  const modules = useEngineModules();
  const slots = useStageSlots();
  return React.useCallback((preset: PlantasiaPreset, listed?: { library: string; id: string }) => {
    if (!dimensionId || !slot) return;
    if (slots?.loadSlotPreset) {
      slots.loadSlotPreset(dimensionId, slot.slotId, preset, listed);
      return;
    }
    // The slot as the voice holds it now: the preset may have arrived after the menu opened.
    const chain = modules.getChains()[dimensionId] ?? [];
    const live = chain.find((item) => item.slotId === slot.slotId && item.moduleId === slot.moduleId);
    if (!live) throw new PresetError('That module is no longer in the rack.');
    const [own, ...fitted] = slotPresetEdits(chain, live, preset, listed);
    // A room that refuses the edit: said, not shown as loaded.
    if (!modules.editSlot(dimensionId, own.slotId, own.edit)) throw new PresetError('The room did not take this preset. Try again.');
    for (const { slotId, edit } of fitted) modules.editSlot(dimensionId, slotId, edit);
  }, [modules, slots, dimensionId, slot]);
}
