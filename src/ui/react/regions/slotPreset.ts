/**
 * @file src/ui/react/regions/slotPreset.ts
 * @description A module preset loaded onto a running slot in play: the edits that make the voice's slot
 * sound as the preset does, for the session (in a room, every peer's). The rack is not touched.
 *
 * A play edit's values only overwrite the keys it names, so every parameter is written: one the preset
 * leaves at its default goes back to it. The LFO inputs stay the slot's (the LFO wiring is the
 * Orbiter's, never the patch's), as when a preset loads in the Studio. One module changing can take the
 * chain past the lane budget: the instrument's Voices come down to fit, as an edit's do.
 */
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { fitVoices } from '../../../audio/modules/laneBudget';
import { POLYPHONY_KEY, listParams } from '../../../audio/modules/schema';
import { lfoInputDefaults } from '../../../audio/modules/sections';
import { applyModulePreset, type PlantasiaPreset } from '../../../presets';
import { DRUM_SEQUENCER_ID } from '../../../rack/drumPattern';
import { STEP_SEQUENCER_ID } from '../../../rack/stepPatterns';
import type { SlotEdit } from '../../../room/slotEdits';
import type { EngineModuleSlot } from '../engine/engineTypes';

export interface SlotPresetEdit {
  slotId: string;
  edit: SlotEdit;
}

/**
 * The edits loading `preset` onto `slot` in `chain` makes: the slot's own first, then the instrument's
 * Voices when they had to come down. Throws a PresetError for a preset of another module.
 */
export function slotPresetEdits(chain: readonly EngineModuleSlot[], slot: EngineModuleSlot, preset: PlantasiaPreset, listed?: { library: string; id: string }): SlotPresetEdit[] {
  const loaded = applyModulePreset({ slotId: slot.slotId, moduleId: slot.moduleId, moduleVersion: null, params: slot.params ?? {}, pattern: slot.pattern, assets: slot.assets }, preset, MODULE_CATALOG, listed);
  const manifest = MODULE_CATALOG.get(slot.moduleId)?.manifest;
  const values: Record<string, number | string> = {};
  for (const { param } of listParams(manifest)) {
    // A monitor control is the listener's, never a preset's.
    if (param.monitor) continue;
    const value = loaded.params[param.key] ?? param.default;
    if (value !== undefined) values[param.key] = value as number | string;
  }
  if (manifest) for (const [key, fallback] of lfoInputDefaults(manifest)) values[key] = slot.params?.[key] ?? fallback;

  const edit: SlotEdit = { values };
  // A sequencer's beats or patterns come with the preset; one saved without them plays its values alone.
  if (slot.moduleId === STEP_SEQUENCER_ID || slot.moduleId === DRUM_SEQUENCER_ID) edit.pattern = loaded.pattern ?? null;
  if (loaded.assets) edit.assets = { ...loaded.assets };

  const fit = fitVoices(chain.map((item) => (item.slotId === slot.slotId ? { ...item, params: values } : item)));
  if (!fit?.instrument) return [{ slotId: slot.slotId, edit }];
  if (fit.instrument === slot.slotId) {
    values[POLYPHONY_KEY] = fit.to;
    return [{ slotId: slot.slotId, edit }];
  }
  return [{ slotId: slot.slotId, edit }, { slotId: fit.instrument, edit: { values: { [POLYPHONY_KEY]: fit.to } } }];
}
