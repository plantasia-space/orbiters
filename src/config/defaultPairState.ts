/** A release a default pair carries: what the API answered, or the in-app fallback. */
export interface DefaultPairRelease {
  version?: string | number | null;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

/** The orbiter and world anything falls back to, with both releases in hand. */
export interface DefaultPair {
  orbiterId: string | null;
  orbiterVersion: string | number | null;
  orbiterRelease: DefaultPairRelease | null;
  worldId: string | null;
  worldVersion: string | number | null;
  worldRelease: DefaultPairRelease | null;
  resolvedAt?: number;
}

let platformPair: DefaultPair | null = null;
let livePair: DefaultPair | null = null;
let storedPair: DefaultPair | null = null;
let generation = 0;

export function readDefaultPairGeneration(): number {
  return generation;
}

export function readPlatformPair(): DefaultPair | null {
  return platformPair;
}

export function storePlatformPair(pair: DefaultPair, expectedGeneration: number = generation): DefaultPair | null {
  if (expectedGeneration !== generation) return null;
  platformPair = pair;
  return pair;
}

export function readLiveDefaultPair(): DefaultPair | null {
  return livePair;
}

export function storeLiveDefaultPair(pair: DefaultPair, expectedGeneration: number = generation): DefaultPair | null {
  if (expectedGeneration !== generation) return null;
  livePair = pair;
  return pair;
}

export function readStoredDefaultPair(): DefaultPair | null {
  return storedPair;
}

export function storeOfflineDefaultPair(pair: DefaultPair): DefaultPair {
  storedPair = pair;
  return pair;
}

/** Drop every answer held for the previous identity without importing the resolution graph. */
export function resetDefaultPairState(): void {
  generation += 1;
  platformPair = null;
  livePair = null;
  storedPair = null;
}
