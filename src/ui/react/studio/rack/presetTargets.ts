/**
 * @file src/ui/react/studio/rack/presetTargets.ts
 * @description Where a preset is saved from and loaded into in the Studio: one module slot, one body,
 * or the whole rack. The preset dialog and the `preset.*` capabilities share these, so a preset the
 * assistant saves or loads is the one the dialog would.
 */
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { fitVoices } from '../../../../audio/modules/laneBudget';
import { slotLfoInputs } from '../../../../audio/modules/sections';
import { DIMENSION_IDS, type RackRecord } from '../../../../rack';
import {
  applyBodyPreset,
  applyModulePreset,
  applyRackPreset,
  createBodyPreset,
  createModulePreset,
  createRackPreset,
  type PlantasiaPreset,
} from '../../../../presets';
import { bodyOf, rackOf, withRack, type BodyKey, type DimensionId } from './stageRack';

export type PresetTarget =
  | { kind: 'module'; body: BodyKey; dimension: DimensionId; slotId: string }
  | { kind: 'body'; body: BodyKey }
  | { kind: 'rack' };

/** The module in the target's slot; none for a body or the rack, or once the slot is gone. */
export function targetModuleId(rack: RackRecord, target: PresetTarget): string | undefined {
  if (target.kind !== 'module') return undefined;
  return rackOf(rack, target.body, target.dimension).find((slot) => slot.slotId === target.slotId)?.moduleId;
}

/** The target as it is now, as a preset named `name`. */
export function currentPreset(name: string, rack: RackRecord, target: PresetTarget): PlantasiaPreset {
  if (target.kind === 'rack') return createRackPreset(name, rack);
  if (target.kind === 'body') {
    const body = bodyOf(rack, target.body);
    if (!body) throw new Error(`This Orbiter has no ${target.body}.`);
    return createBodyPreset(name, target.body, body);
  }
  const slot = rackOf(rack, target.body, target.dimension).find((item) => item.slotId === target.slotId);
  if (!slot) throw new Error('That module is no longer in the rack.');
  return createModulePreset(name, slot);
}

/** Lane fitting's part in a module preset's load: the instrument whose Voices came down, from and to. */
export type PresetVoicesFit = { slotId: string; from: number; to: number };

/**
 * The rack with `preset` loaded into the target, and the Voices lane fitting lowered to make room, if
 * it did. `listed`: where a published library lists the preset, for the module to remember.
 */
export function loadedRack(rack: RackRecord, target: PresetTarget, preset: PlantasiaPreset, listed?: { library: string; id: string }): { rack: RackRecord; voices?: PresetVoicesFit } {
  if (target.kind === 'rack') {
    // A rack preset is sound: the Orbiter keeps what it plays in (its key, tempo, launch grid).
    const { play: _theirs, ...loaded } = applyRackPreset(preset, MODULE_CATALOG);
    return { rack: rack.play ? { ...loaded, play: rack.play } : loaded };
  }
  if (target.kind === 'body') return { rack: applyBodyPreset(rack, target.body, preset, MODULE_CATALOG) };
  const slots = rackOf(rack, target.body, target.dimension);
  const slot = slots.find((item) => item.slotId === target.slotId);
  if (!slot) throw new Error('That module is no longer in the rack.');
  const loaded = applyModulePreset(slot, preset, MODULE_CATALOG, listed);
  // The LFOs it reads stay the slot's (its dimension's own, as on add); Dry/wet is the preset's.
  const manifest = MODULE_CATALOG.get(loaded.moduleId)?.manifest;
  const next = manifest ? { ...loaded, params: slotLfoInputs(manifest, loaded.params, slot.params, DIMENSION_IDS.indexOf(target.dimension) + 1) } : loaded;
  // One module changes, as an edit does: past the lane budget, the instrument's Voices come down to fit.
  // Not even one voice fits: the rack goes on as it is, and the load is refused for the budget.
  const edited = slots.map((item) => item === slot ? next : item);
  const fit = fitVoices(edited);
  const loadedInto = withRack(rack, target.body, target.dimension, fit?.slots ?? edited) as RackRecord;
  return fit?.instrument ? { rack: loadedInto, voices: { slotId: fit.instrument, from: fit.from, to: fit.to } } : { rack: loadedInto };
}
