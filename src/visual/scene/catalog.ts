// The visual modules this build offers, resolved by id and version like a sound slot's module. A group
// may hold several; a sound module's suggestion names its group's first. Definitions are validated here (validateSceneManifest): an invalid one is
// refused, never half-loaded. The test glow (a suggested module's stand-in) joins a test run only.

import { listParams, parseVersion, type ModuleManifest } from '../../audio/modules/schema';
import type { ParamValues } from '../../rack/types';
import { validateSceneManifest } from '../modules/schema';
import type { SceneGroup } from '../sceneGroups';
import type { SceneModuleDefinition } from './types';
import grainDiskModule from '../modules/grainDisk/v1';
import loFiModule from '../modules/loFi/v1';
import glowModule from '../modules/glow/v1';
import ringModule from '../modules/ring/v1';
import blurModule from '../modules/blur/v1';
import lensModule from '../modules/lens/v1';
import testGlowModule from '../modules/testGlow/v1';

export interface SceneCatalog {
  get(moduleId: string): SceneModuleDefinition | null;
  /** Every module, in catalog order: what the picker offers. */
  list(): SceneModuleDefinition[];
  /** The active definition for a stored id and version (same major), else null. */
  resolve(moduleId: string, moduleVersion: string | null | undefined): SceneModuleDefinition | null;
  /** The module a sound module offering this group suggests: the group's first. */
  forGroup(group: SceneGroup | string | null | undefined): SceneModuleDefinition | null;
}

export function createSceneCatalog(definitions: readonly SceneModuleDefinition[]): SceneCatalog {
  const byId = new Map<string, SceneModuleDefinition>();
  const byGroup = new Map<string, SceneModuleDefinition>();
  for (const definition of definitions) {
    const { ok, errors } = validateSceneManifest(definition?.manifest);
    const { id, group } = definition?.manifest ?? {};
    if (!ok || byId.has(id)) {
      console.warn('[scene] module refused', id, errors[0]?.message ?? 'its id is taken');
      continue;
    }
    byId.set(id, definition);
    if (!byGroup.has(group)) byGroup.set(group, definition);
  }
  return Object.freeze({
    get: (moduleId: string) => byId.get(moduleId) ?? null,
    list: () => [...byId.values()],
    resolve(moduleId: string, moduleVersion: string | null | undefined) {
      const definition = byId.get(moduleId);
      const stored = parseVersion(moduleVersion);
      if (!definition || !stored) return null;
      // An older or newer minor or patch loads as is; another major has no path yet.
      return stored.major === parseVersion(definition.manifest.version)!.major ? definition : null;
    },
    forGroup: (group: SceneGroup | string | null | undefined) => (group ? byGroup.get(group) ?? null : null),
  });
}

const MODULES = [ringModule, glowModule, blurModule, lensModule, grainDiskModule, loFiModule];
export const SCENE_CATALOG = createSceneCatalog(import.meta.env?.MODE === 'test' ? [...MODULES, testGlowModule] : MODULES);

/** A visual module's knobs as they run: the module's defaults, then the stored values. */
export const sceneValues = (definition: SceneModuleDefinition, params: Readonly<ParamValues> | undefined): ParamValues => ({
  ...Object.fromEntries(listParams(definition.manifest as unknown as ModuleManifest).map(({ param }) => [param.key, param.default as number])),
  ...params,
});

/** How a Scene knob's value reads: its precision, then its unit ("80 %"). */
export const sceneFormat = (param: { precision?: number | null; unit?: string | null }) => {
  const unit = param.unit ? (param.unit === '%' ? ' %' : ` ${param.unit}`) : '';
  return (value: number) => `${value.toFixed(param.precision ?? 0)}${unit}`;
};

/** The knobs a module's card shows, in order: the ones its manifest exposes, else all of them. */
export const exposedParams = (definition: SceneModuleDefinition) => {
  const params = listParams(definition.manifest as unknown as ModuleManifest).map(({ param }) => param);
  const { exposes } = definition.manifest;
  return exposes ? exposes.flatMap((key) => params.filter((param) => param.key === key)) : params;
};
