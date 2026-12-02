import { DEFAULT_ORBITER_FALLBACK } from './orbiterFallback';
import { AXIS_ROTATION_CONSTRAINTS } from '../config/Constants';
import { getPlatformDefaults } from '../api/clientConfig';
import { nestEntangledWorldIntoTrack } from '../api/dataManager/normalizers';

interface AxisParamOverrides {
  label?: string;
  description?: string;
  initValue?: unknown;
  value?: unknown;
  defaultValue?: unknown;
}

function buildAxisParam(axis: string, overrides: AxisParamOverrides = {}) {
  const label = overrides.label || axis.toUpperCase();
  const {
    min,
    max,
    equilibrium,
    step,
  } = AXIS_ROTATION_CONSTRAINTS;

  const clamp = (value: unknown, lower: number, upper: number): number => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return equilibrium;
    return Math.min(upper, Math.max(lower, numeric));
  };

  return {
    axis,
    label,
    description: overrides.description || `${label} axis control`,
    min,
    max,
    initValue: clamp(overrides.initValue ?? equilibrium, min, max),
    value: clamp(overrides.value ?? overrides.initValue ?? equilibrium, min, max),
    defaultValue: clamp(overrides.defaultValue ?? overrides.initValue ?? equilibrium, min, max),
    minLimit: min,
    maxLimit: max,
    step: step,
  };
}

export function buildEditModeFallback({ trackId = getPlatformDefaults().trackId }: { trackId?: string | null } = {}) {
  
  const fallbackRelease = DEFAULT_ORBITER_FALLBACK.release || {};
  const fallbackMetadata = fallbackRelease.metadata || {};
  const orbiterId = fallbackMetadata.orbiterId || DEFAULT_ORBITER_FALLBACK.orbiterId || 'orbiter-fallback';

  const mappingDefaults = {
    x: buildAxisParam('x'),
    y: buildAxisParam('y'),
    z: buildAxisParam('z')
  };

  const fallbackCombined = {
    track: {
      trackId,
      version: 'edit',
      name: 'Edit Mode Track',
      displayName: 'Edit Mode Track',
      owner: 'Orbiters',
      defaultOrbiterId: orbiterId,
      defaultOrbiterVersion: fallbackRelease.version || 'fallback',
      defaultEntangledWorldId: 'edit-world',
      defaultEntangledWorldVersion: 'edit',
    },
    orbiter: {
      orbiterId,
      version: fallbackRelease.version || 'fallback',
      snapshotAt: null,
      status: 'fallback',
      metadata: fallbackMetadata,
      orbiterName: fallbackMetadata.orbiterName || fallbackMetadata.name || 'Fallback Orbiter',
      developer: fallbackMetadata.developer || 'Plantasia',
      availability: fallbackMetadata.availability ?? 'private',
      orbiterParams: mappingDefaults,
      orbiterJSONURL: fallbackMetadata.orbiterJSONURL || null,
      assets: fallbackRelease.assets || {},
      buildNotes: fallbackRelease.buildNotes || null,
      errorMessage: null,
    },
    entangledWorld: {
      worldId: 'edit-world',
      version: 'edit',
      snapshotAt: null,
      status: 'fallback',
      moonAmount: 0,
      metadata: {
        glow: { enabled: false },
        clouds: { enabled: false }
      },
    },
  };

  return {
    // Nest the world into the track so the edit-mode fallback path matches
    // every other combined producer — keeps Main.ts free of the re-patch.
    combined: nestEntangledWorldIntoTrack(fallbackCombined),
  };
}
