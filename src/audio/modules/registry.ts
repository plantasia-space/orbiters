// The module registry — one active version per module id, and how a stored version resolves to it
// (MODULE_DESIGN_STANDARD.md §5, §10). Pure: definitions arrive as an argument, nothing is imported
// from module folders here, so the edit runtime, the Studio and the tests each build the registry
// they need from the same code.

import type { Domain } from '../../rack/constants';
import {
  validateDefinition, parseVersion, compareVersions, slotNotes, isAudioDevice, type ModuleDefinition, type ModuleIssue, type ModuleKind, type ParamValues,
} from './schema';

/**
 * How a stored `moduleId@moduleVersion` met this build:
 * - `exact`: the active version.
 * - `upgraded`: an older version of the same major; loads as is.
 * - `newer`: a later version of the same major than this build knows; loads, its extra
 *   parameters (if any) are kept untouched in the slot.
 * - `migrated`: an older major, rewritten by the active major's `migrate`.
 * - `missing`: no path. The Studio shows it; it is never dropped silently.
 */
export const RESOLVE_STATUS = Object.freeze({
  EXACT: 'exact',
  UPGRADED: 'upgraded',
  NEWER: 'newer',
  MIGRATED: 'migrated',
  MISSING: 'missing',
} as const);
export type ResolveStatus = (typeof RESOLVE_STATUS)[keyof typeof RESOLVE_STATUS];

export interface ResolvedModule {
  status: ResolveStatus;
  definition: ModuleDefinition | null;
  fromVersion: string | null;
  reason: string | null;
}

/** A stored slot brought forward: its params at the active version, and any key renames. */
export interface UpgradedSlot extends ResolvedModule {
  params: ParamValues;
  renames: Record<string, string>;
  /** By new key: the factor its stored values took (a mapping's range takes it too). */
  scales: Record<string, number>;
  moduleVersion: string | null;
}

/** A definition refused at load, with the reason. */
export interface RejectedModule {
  id: string | null;
  version: string | null;
  errors: ModuleIssue[];
}

export interface ModuleRegistry {
  resolve(moduleId: string, moduleVersion: string | null | undefined): ResolvedModule;
  upgradeSlot(slot: { moduleId: string; moduleVersion: string | null; params?: ParamValues }): UpgradedSlot;
  /** For validateRack's `resolveKind`: the kind of any version that resolves, else undefined. */
  resolveKind(moduleId: string, moduleVersion: string | null): ModuleKind | undefined;
  /** For validateRack's `resolveDomain`: which rack any version that resolves goes in, else undefined. */
  resolveDomain(moduleId: string, moduleVersion: string | null): Domain | undefined;
  /** For validateRack's `resolveScene`: what scene a version that resolves offers, null for none, else undefined. */
  resolveScene(moduleId: string, moduleVersion: string | null): string | null | undefined;
  /** For validateRack's `resolveNotes`: what the module does with notes at these values, else undefined. */
  resolveNotes(moduleId: string, moduleVersion: string | null, params: ParamValues): ReturnType<typeof slotNotes>;
  get(moduleId: string): ModuleDefinition | null;
  /** The picker's list for new slots: deprecated modules are left out unless asked for. */
  list(options?: { kind?: ModuleKind | null; includeDeprecated?: boolean }): ModuleDefinition[];
  readonly rejected: readonly Readonly<RejectedModule>[];
}

/** Definitions are checked here, so anything may be passed: an invalid one is refused, not trusted. */
export function createModuleRegistry(definitions: readonly unknown[] = []): ModuleRegistry {
  const active = new Map<string, ModuleDefinition>();
  /** Definitions refused at load, with the reason. An invalid module is missing, not half-loaded. */
  const rejected: RejectedModule[] = [];

  for (const input of definitions) {
    const { ok, errors } = validateDefinition(input);
    const loose = input as Partial<ModuleDefinition> | null | undefined;
    const id = loose?.id ?? loose?.manifest?.id ?? null;
    const registered = id === null ? undefined : active.get(id);
    if (!ok || id === null) {
      rejected.push({ id, version: loose?.version ?? null, errors });
    } else if (registered) {
      rejected.push({
        id,
        version: loose?.version ?? null,
        errors: [{ code: 'DUPLICATE', path: 'id', message: `${id} is already registered at ${registered.version}` }],
      });
    } else {
      // Validated above: a sound definition.
      active.set(id, Object.freeze(input as ModuleDefinition));
    }
  }

  const rejectedReason = (moduleId: string): string | null => {
    const entry = rejected.find((item) => item.id === moduleId);
    return entry ? `${moduleId} failed validation: ${entry.errors[0]?.message ?? 'invalid'}` : null;
  };

  function resolve(moduleId: string, moduleVersion: string | null | undefined): ResolvedModule {
    const missing = (reason: string): ResolvedModule => ({ status: RESOLVE_STATUS.MISSING, definition: null, fromVersion: moduleVersion ?? null, reason });
    const definition = active.get(moduleId);
    if (!definition) return missing(rejectedReason(moduleId) ?? `unknown module ${moduleId}`);
    const stored = parseVersion(moduleVersion);
    if (!stored) return missing(`${moduleId} has no readable version (${moduleVersion ?? 'none'})`);

    // A registered definition passed validation, so its version parses.
    const current = parseVersion(definition.version)!;
    const result = (status: ResolveStatus): ResolvedModule => ({ status, definition, fromVersion: moduleVersion ?? null, reason: null });
    if (stored.major > current.major) {
      return missing(`${moduleId}@${moduleVersion} is newer than this build (${definition.version})`);
    }
    if (stored.major < current.major) {
      // Only a v2+ carries a migrate (schema.ts); a v1 has no path from a pre-release 0.x.
      if (typeof definition.migrate !== 'function') {
        return missing(`${moduleId}@${moduleVersion}: ${definition.version} has no migrate from that major`);
      }
      return result(RESOLVE_STATUS.MIGRATED);
    }
    const order = compareVersions(moduleVersion as string, definition.version);
    if (order === 0) return result(RESOLVE_STATUS.EXACT);
    return result(order < 0 ? RESOLVE_STATUS.UPGRADED : RESOLVE_STATUS.NEWER);
  }

  /**
   * Bring a stored slot (or module preset) forward to the active version.
   * Saves always write the active version, so anything but `exact` marks the rack as changed.
   */
  function upgradeSlot({ moduleId, moduleVersion, params = {} }: Parameters<ModuleRegistry['upgradeSlot']>[0]): UpgradedSlot {
    const resolved = resolve(moduleId, moduleVersion);
    const base: UpgradedSlot = { ...resolved, params: { ...params }, renames: {}, scales: {}, moduleVersion: moduleVersion ?? null };
    const { definition } = resolved;
    if (resolved.status === RESOLVE_STATUS.MISSING || !definition) return base;
    if (resolved.status !== RESOLVE_STATUS.MIGRATED || !definition.migrate) {
      return { ...base, moduleVersion: definition.version };
    }
    try {
      const migrated = definition.migrate({ ...params }, moduleVersion as string);
      if (!migrated || typeof migrated.params !== 'object' || migrated.params === null) {
        throw new Error('migrate returned no { params }');
      }
      return {
        ...base,
        params: { ...migrated.params },
        renames: { ...(migrated.renames ?? {}) },
        scales: { ...(migrated.scales ?? {}) },
        moduleVersion: definition.version,
      };
    } catch (error) {
      return {
        ...base,
        status: RESOLVE_STATUS.MISSING,
        definition: null,
        reason: `${moduleId}: migrate from ${moduleVersion} failed (${(error as Error | null)?.message ?? error})`,
      };
    }
  }

  const registry: ModuleRegistry = {
    resolve,
    upgradeSlot,
    resolveKind(moduleId, moduleVersion) {
      return resolve(moduleId, moduleVersion).definition?.kind;
    },
    resolveDomain(moduleId, moduleVersion) {
      return resolve(moduleId, moduleVersion).definition?.manifest.domain;
    },
    resolveScene(moduleId, moduleVersion) {
      const { definition } = resolve(moduleId, moduleVersion);
      if (!definition) return undefined;
      // Only an audio device (instrument, effect) may carry a scene.
      return isAudioDevice(definition.kind) ? definition.manifest.scene ?? null : null;
    },
    resolveNotes(moduleId, moduleVersion, params) {
      const { definition } = resolve(moduleId, moduleVersion);
      return definition ? slotNotes(definition.manifest, params) : undefined;
    },
    get(moduleId) {
      return active.get(moduleId) ?? null;
    },
    list({ kind = null, includeDeprecated = false } = {}) {
      return [...active.values()].filter((definition) => (kind === null || definition.kind === kind)
        && (includeDeprecated || definition.authoring?.deprecated !== true));
    },
    rejected: Object.freeze(rejected.map((entry) => Object.freeze(entry))),
  };
  return Object.freeze(registry);
}
