import { sessionDescriptorSignature, sanitizeId } from './sessionDescriptor';
import { resolveSessionEntities } from './entityResolver';
import { hydrateTrackDurationFromWaveform } from './trackDurationHydration';
import type { SessionResolutionResult } from './entityResolver';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

function hasResolvedDuration(track: Loose = null) {
  const durationSec = Number(
    track?.durationSec ??
    track?.metadata?.durationSec ??
    track?.metadata?.audioAnalysis?.duration_sec,
  );
  return Number.isFinite(durationSec) && durationSec > 0;
}

function hasWaveformFallback(track: Loose = null) {
  return Boolean(track?.waveformJSONURL || track?.waveformURL || track?.waveformJsonUrl);
}

/**
 * Lightweight cache + orchestration layer around entity resolution.
 * Ensures descriptor signatures are deduped and optional hooks run on fresh resolutions.
 */
export class SessionResolutionService {
  declare onResolved: ((result: SessionResolutionResult) => unknown) | null;
  declare lastResult: Loose;
  declare lastSignature: Loose;
  declare cache: Map<Loose, Loose>;
  constructor({ onResolved }: { onResolved?: (result: SessionResolutionResult) => unknown; } = {}) {
    this.cache = new Map<Loose, Loose>();
    this.lastSignature = null;
    this.lastResult = null;
    this.onResolved = typeof onResolved === 'function' ? onResolved : null;
  }

  normalizeDescriptor(descriptor: Loose = {}) {
    return {
      trackId: sanitizeId(descriptor.trackId),
      trackVersion: sanitizeId(descriptor.trackVersion),
      orbiterId: sanitizeId(descriptor.orbiterId),
      orbiterVersion: sanitizeId(descriptor.orbiterVersion),
      entangledWorldId: sanitizeId(descriptor.entangledWorldId),
      entangledWorldVersion: sanitizeId(descriptor.entangledWorldVersion),
    };
  }

  hasSignature(signature: Loose) {
    return this.cache.has(signature);
  }

  async resolve({ descriptor = {}, hydratedBlobs = {}, source = 'unknown' }: { descriptor?: Loose; hydratedBlobs?: Loose; source?: string } = {}) {
    const normalizedDescriptor = this.normalizeDescriptor(descriptor);
    const signature = sessionDescriptorSignature(normalizedDescriptor);

    if (this.cache.has(signature)) {
      return this.cache.get(signature);
    }

    const result = await resolveSessionEntities({
      descriptor: normalizedDescriptor,
      hydratedBlobs,
      source,
    });

    if (result?.ok && result?.track) {
      result.track = await hydrateTrackDurationFromWaveform(result.track, { timeoutMs: 1500 });
    }

    if (this.onResolved && result?.ok) {
      await this.onResolved(result);
    }

    // Only cache successful resolutions that don't rely on fallback entities.
    // If the resolution used fallbacks (e.g. 403 on private orbiter before auth token arrived),
    // we must not cache it — a subsequent call after auth should re-resolve with real data.
    const hasFallbackEntities = result?.debug?.fallbacks?.length > 0;
    const allowCacheWithoutHydratedDuration = result?.ok &&
      result?.track &&
      !hasResolvedDuration(result.track) &&
      hasWaveformFallback(result.track);
    if (result?.ok && !hasFallbackEntities && !allowCacheWithoutHydratedDuration) {
      this.cache.set(signature, result);
    }
    this.lastSignature = signature;
    this.lastResult = result;

    return result;
  }

  clearCache() {
    this.cache.clear();
    this.lastSignature = null;
    this.lastResult = null;
  }

  getLastResult() {
    return this.lastResult;
  }
}

export default SessionResolutionService;
