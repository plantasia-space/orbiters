/**
 * @file entityResolver.ts
 * @description Deterministic resolver that loads Tracks → Orbiters → Entangled Worlds,
 * respecting hydrated payloads and emitting rich debug metadata.
 * 
 * Key Features:
 * - Single-pass resolution (no double-loading)
 * - Hydration-aware (reuses pre-fetched data)
 * - Deterministic fallback chain (Track → Orbiter → World)
 * - Rich debug metadata for troubleshooting
 * 
 * @version 1.0.0
 * @author 𝐵𝓇𝓊𝓃𝒶 𝒢𝓊𝒶𝓇𝓃𝒾𝑒𝓇𝒾
 * @license MIT
 * @date 2025-11-01
 */

import { applyOrbiterSessionHydration, assembleConfig } from '../api/dataManager/assembler';
import { loadFromHydratedSession } from '../api/dataManager/hydration';
import { sanitizeId } from './sessionDescriptor';
import { Constants } from '../config/Constants';
import { sessionShape } from './sessionShape';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

interface SessionResolutionInput {
  descriptor?: Loose;
  hydratedBlobs?: Loose;
  source?: string;
}

export interface SessionResolutionResult {
  ok: boolean;
  track: Loose | null;
  orbiter: Loose | null;
  entangledWorld: Loose | null;
  request: Loose | null;
  debug: {
    source: string;
    descriptor: Loose;
    hydrated: Loose;
    strategy: string;
    steps: Loose[];
    fallbacks: Loose[];
    warnings: Loose[];
    errors: Loose[];
    resolved?: Loose;
    performance: Loose;
    cachedSession: boolean;
  };
  error: Error | undefined;
}

const ENTITY_KEYS = (['track', 'orbiter', 'entangledWorld'] as const);

function normalizeDescriptor(descriptor: Loose = {}) {
  return {
    trackId: sanitizeId(descriptor.trackId),
    trackVersion: sanitizeId(descriptor.trackVersion),
    orbiterId: sanitizeId(descriptor.orbiterId),
    orbiterVersion: sanitizeId(descriptor.orbiterVersion),
    entangledWorldId: sanitizeId(descriptor.entangledWorldId),
    entangledWorldVersion: sanitizeId(descriptor.entangledWorldVersion),
  };
}

function hasHydratedPayload(hydrated: Loose = {}) {
  return Boolean(hydrated.trackSession || hydrated.orbiterSession || hydrated.entangledWorldSession);
}

function buildStep({ entity, requested, resolved, hydrated, track, orbiter }: Loose) {
  const step: Loose = {
    entity,
    requested: requested ?? null,
    resolved: resolved ?? null,
    hydrated: Boolean(hydrated),
    fallback: null,
    status: resolved ? 'resolved' : 'missing',
  };

  // Detect orbiter fallback scenarios
  if (entity === 'orbiter' && !requested && resolved && track?.defaultOrbiterId === resolved) {
    step.fallback = 'track-default';
  }
  
  // Detect world fallback scenarios
  if (entity === 'entangledWorld') {
    const defaultWorld = track?.defaultEntangledWorldId || orbiter?.defaultEntangledWorldId || null;
    if (!requested && resolved && defaultWorld === resolved) {
      step.fallback = 'track-orbiter-default';
    }
  }
  
  // Detect override scenarios (requested but got different)
  if (requested && resolved && requested !== resolved) {
    step.fallback = 'resolved-different';
    step.status = 'overridden';
  }
  
  return step;
}

/**
 * Checks if the session is already cached in Constants.
 * @param descriptor - Normalized descriptor
 */
function isSessionCached(descriptor: Loose): boolean {
  try {
    const configKey = Constants.buildConfigKey(descriptor);
    const cached = Constants.getCurrentConfig(configKey);
    return Boolean(cached);
  } catch {
    return false;
  }
}

/**
 * Resolves session entities using deterministic ordering (Track → Orbiter → Entangled World).
 * 
 * Resolution Strategy:
 * 1. If hydrated payloads exist → use loadFromHydratedSession
 * 2. Otherwise → use assembleConfig (network fetch with caching)
 * 3. Detect and report fallbacks, cache hits, and errors
 * 
 */
export async function resolveSessionEntities({
  descriptor = {},
  hydratedBlobs = {},
  source = 'unknown',
}: SessionResolutionInput = {}): Promise<SessionResolutionResult> {
  const startTime = performance.now();
  const normalizedDescriptor = normalizeDescriptor(descriptor);
  const hydratedFlags = {
    track: Boolean(hydratedBlobs?.trackSession),
    orbiter: Boolean(hydratedBlobs?.orbiterSession),
    entangledWorld: Boolean(hydratedBlobs?.entangledWorldSession),
  };
  
  const cachedSession = isSessionCached(normalizedDescriptor);

  const debug: SessionResolutionResult['debug'] = {
    source,
    descriptor: normalizedDescriptor,
    hydrated: { ...hydratedFlags },
    strategy: hasHydratedPayload(hydratedBlobs) ? 'hydrated-first' : 'network',
    cachedSession,
    steps: [],
    fallbacks: [],
    warnings: [],
    errors: [],
    performance: {
      startTime,
      endTime: 0,
      durationMs: 0,
    },
  };

  // Preflight validation
  if (!sessionShape(normalizedDescriptor)) {
    const error = new Error('A trackId or an orbiterId is required to resolve session entities.');
    debug.errors.push({ stage: 'preflight', message: error.message });
    debug.performance.endTime = performance.now();
    debug.performance.durationMs = debug.performance.endTime - startTime;
    
    return {
      ok: false,
      track: null,
      orbiter: null,
      entangledWorld: null,
      request: null,
      debug,
      error,
    };
  }

  let combined: Loose = null;
  let caughtError: Loose = null;

  const stageLabel = debug.strategy === 'hydrated-first' ? 'hydrate-load' : 'assemble-config';

  try {
    if (debug.strategy === 'hydrated-first') {
      combined = await loadFromHydratedSession({
        trackSession: hydratedBlobs.trackSession ?? null,
        orbiterSession: hydratedBlobs.orbiterSession ?? null,
        entangledWorldSession: hydratedBlobs.entangledWorldSession ?? null,
        descriptor: normalizedDescriptor,
      });
    } else {
      combined = await assembleConfig(normalizedDescriptor);
    }

    if (hydratedBlobs.orbiterSession && combined) {
      if (!combined.orbiter || typeof combined.orbiter !== 'object') {
        combined.orbiter = {};
      }
      applyOrbiterSessionHydration(combined.orbiter, hydratedBlobs.orbiterSession);
    }
  } catch (error) {
    caughtError = error instanceof Error ? error : new Error(String(error));
    debug.errors.push({
      stage: stageLabel,
      entity: null,
      message: caughtError.message,
      stack: caughtError.stack,
    });
  }

  if (!combined || caughtError) {
    const error =
      caughtError || new Error('Failed to assemble session configuration (no payload returned).');
    if (!caughtError) {
      debug.errors.push({ stage: stageLabel, entity: null, message: error.message });
    }
    debug.performance.endTime = performance.now();
    debug.performance.durationMs = debug.performance.endTime - startTime;
    
    return {
      ok: false,
      track: null,
      orbiter: null,
      entangledWorld: null,
      request: null,
      debug,
      error,
    };
  }

  const track = combined.track ?? null;
  const orbiter = combined.orbiter ?? null;
  const entangledWorld = combined.entangledWorld ?? null;
  const resolvedRequest = combined.request ?? {};

  // Build ordered entity resolution steps
  const orderedEntities = {
    track: {
      requested: normalizedDescriptor.trackId,
      resolved: track?.trackId ?? resolvedRequest.trackId ?? null,
      hydrated: hydratedFlags.track,
    },
    orbiter: {
      requested: normalizedDescriptor.orbiterId,
      resolved: orbiter?.orbiterId ?? resolvedRequest.orbiterId ?? null,
      hydrated: hydratedFlags.orbiter,
    },
    entangledWorld: {
      requested: normalizedDescriptor.entangledWorldId,
      resolved: entangledWorld?.worldId ?? resolvedRequest.entangledWorldId ?? null,
      hydrated: hydratedFlags.entangledWorld,
    },
  };

  ENTITY_KEYS.forEach((entity) => {
    const step = buildStep({
      entity,
      requested: orderedEntities[entity].requested,
      resolved: orderedEntities[entity].resolved,
      hydrated: orderedEntities[entity].hydrated,
      track,
      orbiter,
    });
    debug.steps.push(step);
    
    if (step.fallback) {
      debug.fallbacks.push({ entity, reason: step.fallback });
    }
    
    // Add warnings for overrides
    if (step.status === 'overridden') {
      debug.warnings.push({
        entity,
        message: `Requested ${entity} '${step.requested}' was not available, using '${step.resolved}' instead.`,
      });
    }
  });

  debug.resolved = {
    trackId: orderedEntities.track.resolved,
    orbiterId: orderedEntities.orbiter.resolved,
    entangledWorldId: orderedEntities.entangledWorld.resolved,
  };
  
  debug.performance.endTime = performance.now();
  debug.performance.durationMs = debug.performance.endTime - startTime;

  const result = {
    ok: true,
    track,
    orbiter,
    entangledWorld,
    request: resolvedRequest,
    debug,
    error: undefined,
  };

  // Auto-log if debugging is enabled
  if (shouldLogResolution()) {
    try { console.debug(formatResolutionLog(result)); } catch (_) {}
  }

  return result;
}

export default resolveSessionEntities;

// ============================================================================
// Helper Functions for Testing and Debugging
// ============================================================================

/**
 * Formats the resolution result for console logging.
 */
export function formatResolutionLog(result: SessionResolutionResult): string {
  const { ok, debug } = result;
  const lines = [
    `\n${'='.repeat(80)}`,
    `Session Resolution ${ok ? '✅ SUCCESS' : '❌ FAILED'}`,
    `${'='.repeat(80)}`,
    `Source: ${debug.source}`,
    `Strategy: ${debug.strategy}${debug.cachedSession ? ' (cached)' : ''}`,
    `Duration: ${debug.performance.durationMs.toFixed(2)}ms`,
    '',
    'Input Descriptor:',
    `  trackId: ${debug.descriptor.trackId || 'null'}`,
    `  orbiterId: ${debug.descriptor.orbiterId || 'null'}`,
    `  entangledWorldId: ${debug.descriptor.entangledWorldId || 'null'}`,
    '',
    'Resolution Steps:',
  ];

  debug.steps.forEach((step: Loose) => {
    const icon = step.status === 'resolved' ? '✓' : step.status === 'overridden' ? '⚠' : '✗';
    const hydrated = step.hydrated ? ' [hydrated]' : '';
    const fallback = step.fallback ? ` (${step.fallback})` : '';
    lines.push(`  ${icon} ${step.entity}: ${step.resolved || 'missing'}${hydrated}${fallback}`);
  });

  if (debug.fallbacks.length > 0) {
    lines.push('', 'Fallbacks Applied:');
    debug.fallbacks.forEach((fb: Loose) => {
      lines.push(`  - ${fb.entity}: ${fb.reason}`);
    });
  }

  if (debug.warnings.length > 0) {
    lines.push('', 'Warnings:');
    debug.warnings.forEach((warning: Loose) => {
      lines.push(`  ⚠ ${warning.entity}: ${warning.message}`);
    });
  }

  if (debug.errors.length > 0) {
    lines.push('', 'Errors:');
    debug.errors.forEach((error: Loose) => {
      lines.push(`  ✗ [${error.stage}] ${error.message}`);
    });
  }

  lines.push('', 'Final Resolution:');
  lines.push(`  trackId: ${debug.resolved?.trackId || 'null'}`);
  lines.push(`  orbiterId: ${debug.resolved?.orbiterId || 'null'}`);
  lines.push(`  entangledWorldId: ${debug.resolved?.entangledWorldId || 'null'}`);
  lines.push(`${'='.repeat(80)}\n`);

  return lines.join('\n');
}

/**
 * Checks if resolution logging is enabled.
 */
export function shouldLogResolution(): boolean {
  return typeof window !== 'undefined' && Boolean((window as { __DEBUG_SESSION_RESOLUTION?: unknown }).__DEBUG_SESSION_RESOLUTION);
}
