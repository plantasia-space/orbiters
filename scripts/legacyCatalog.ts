/**
 * @file scripts/legacyCatalog.ts
 * @description The module catalogues as the old-engine converter (src/rack/legacy.ts) asks them: a
 * sound module's version, number parameters and starting mappings, and the visual module it suggests
 * (the Studio's Auto visuals, without the Blur: too heavy to put on every old Orbiter with a Reverb),
 * with that module's own starting mappings.
 */
import type { LegacyCatalog } from '../src/rack/legacy';
import { MODULE_CATALOG } from '../src/audio/modules/catalog';
import { findParam, isMappable, isNumberParam, listParams, mappingDefaults, whenHolds, type ModuleManifest } from '../src/audio/modules/schema';
import { SCENE_CATALOG } from '../src/visual/scene/catalog';
import { suggestedVisual } from '../src/ui/react/studio/rack/stageRack';

const numberParam = (manifest: ModuleManifest | null | undefined, key: string) => {
  const param = findParam(manifest, key);
  return isNumberParam(param) ? param : null;
};

/** Auto visuals the backfill leaves out. */
const SKIPPED_VISUALS = new Set(['ps.blur']);

export const LEGACY_CATALOG: LegacyCatalog = {
  version: (moduleId) => MODULE_CATALOG.get(moduleId)?.manifest.version ?? null,
  param: (moduleId, key) => {
    const param = numberParam(MODULE_CATALOG.get(moduleId)?.manifest, key);
    return param && { min: param.min, max: param.max, default: param.default };
  },
  suggest: (moduleId, key, params) => {
    const manifest = MODULE_CATALOG.get(moduleId)?.manifest;
    const param = numberParam(manifest, key);
    return param && mappingDefaults(param, (option) => params[option] ?? findParam(manifest, option)?.default);
  },
  mappable: (moduleId, params) => {
    const manifest = MODULE_CATALOG.get(moduleId)?.manifest;
    // A hidden parameter moves nothing you hear: only those shown at the slot's values (its defaults
    // where it stores none).
    const values = Object.fromEntries(listParams(manifest).map(({ param }) => [param.key, params[param.key] ?? ('default' in param ? param.default : undefined)]));
    return listParams(manifest).flatMap(({ param }) => (isMappable(param) && whenHolds(param.when, values) ? [param.key] : []));
  },
  visualFor: (moduleId) => {
    const suggested = suggestedVisual({ moduleId, moduleVersion: MODULE_CATALOG.get(moduleId)?.manifest.version ?? null });
    if (!suggested || SKIPPED_VISUALS.has(suggested.manifest.id)) return null;
    const { manifest } = suggested;
    return { moduleId: manifest.id, version: manifest.version, embedded: Boolean(manifest.link), ...(manifest.react ? { react: manifest.react } : {}) };
  },
  visualSuggest: (moduleId, key) => {
    // A visual module's knobs share the sound modules' parameter shape.
    const param = numberParam(SCENE_CATALOG.get(moduleId)?.manifest as unknown as ModuleManifest | undefined, key);
    return param && mappingDefaults(param);
  },
};
