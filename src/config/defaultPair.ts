/**
 * @file src/config/defaultPair.ts
 * @description The orbiter and world anything falls back to, and the copy a download leaves behind.
 *
 * Rung 2 and rung 3 of the one resolution order every surface follows (`userDefaultPair.ts` owns the
 * description of all three): the signed-in person's own pair, then the platform's. A file on this
 * machine is the plainest case — it has no author and no track document, so nobody ever paired it —
 * and the assembler reaches here too whenever a track's orbiter has gone away.
 *
 * This lived inside `local/localLibrary.ts`, where it was only ever about dropped files. It moved
 * because a DOWNLOAD needs the same answer: with no connection the settings read fails, the platform
 * defaults (client config) cannot be read, and the chain runs all the way down to the in-app fallback constants —
 * whose ids (`orbiter-fallback`, `fallback-world`) are then REQUESTED from the API, fail, and leave a
 * plain sphere where a world should be. That is the "wrong fallback" a local file landed on offline.
 *
 * So the pair is something a download stores, and {@link primeDefaultPair} makes that copy available
 * after the live chain cannot answer. It is not a fourth rung: what was stored IS the answer this
 * order produced when there was a connection, captured at download time.
 */
import { DEFAULT_ORBITER_FALLBACK } from '../defaults/orbiterFallback';
import { DEFAULT_ENTANGLED_WORLD_FALLBACK } from '../defaults/entangledWorldFallback';
import { getPlatformDefaults, hasClientConfig } from '../api/clientConfig';
import { hasResolvedUserDefaultPair, resolveUserDefaultPair } from './userDefaultPair';
import {
  fetchEntangledWorldRelease,
  fetchOrbiterRelease,
} from '../api/dataManager/loaders';
import {
  readLiveDefaultPair,
  readDefaultPairGeneration,
  readPlatformPair,
  readStoredDefaultPair,
  resetDefaultPairState,
  storeLiveDefaultPair,
  storeOfflineDefaultPair,
  storePlatformPair,
} from './defaultPairState';
import type { DefaultPair, DefaultPairRelease } from './defaultPairState';

/** One half of a pair, as the preferred-orbiter and preferred-world lookups answer it. */
interface PairHalf {
  id: string | null;
  version: string | number | null;
  release: DefaultPairRelease | null;
}

/** What the platform rung answered, and whether it was a real answer (not a network failure). */
interface PlatformPairResult {
  pair: DefaultPair;
  answered: boolean;
}

/** A loose read of an API payload: the shape is the server's, not checked here. */
type Payload = Record<string, unknown> | null | undefined;


/** The in-app pair. Carries releases, so nothing has to be fetched to use it — see the note above. */
function inAppFallbackPair(): DefaultPair {
  return {
    orbiterId: DEFAULT_ORBITER_FALLBACK.orbiterId,
    orbiterVersion: DEFAULT_ORBITER_FALLBACK.release?.version ?? null,
    orbiterRelease: DEFAULT_ORBITER_FALLBACK.release,
    worldId: DEFAULT_ENTANGLED_WORLD_FALLBACK.worldId,
    worldVersion: DEFAULT_ENTANGLED_WORLD_FALLBACK.release?.version ?? null,
    worldRelease: DEFAULT_ENTANGLED_WORLD_FALLBACK.release,
  };
}

/**
 * The platform's own pair: the default Orbiter and World an admin set (dashboard Content → Default
 * Entities, delivered in the client config), each half the in-app fallback when none is set.
 * Resolved once.
 */
async function resolvePlatformPair(generation: number): Promise<PlatformPairResult> {
  const stored = readPlatformPair();
  if (stored) return { pair: stored, answered: true };
  const inApp = inAppFallbackPair();
  // No client config (offline, a failed read): the platform's choice is unknown, not "none".
  if (!hasClientConfig()) return { pair: inApp, answered: false };
  const { orbiterId, worldId } = getPlatformDefaults();
  // Quiet: nobody asked for these; a refusal is said by what falls back, not by a toast. The halves
  // are independent: a refused Orbiter (gone, private) never costs the World, and vice versa.
  const [orbiterResult, worldResult] = await Promise.allSettled([
    orbiterId ? fetchOrbiterRelease(orbiterId, { version: null, quiet: true, useFallback: false }) : null,
    worldId ? fetchEntangledWorldRelease(worldId, { version: null, quiet: true }) : null,
  ]);
  // No connection (fetch's TypeError, a timeout) is not an answer: a later lookup must retry, and a
  // stored offline pair may stand in. A server's refusal IS one: that half is the in-app fallback.
  const offline = [orbiterResult, worldResult].find((r) => r.status === 'rejected' && isNetworkFailure(r.reason));
  if (offline) {
    console.info('[defaults] platform default pair not readable; using the in-app fallback pair', (offline as PromiseRejectedResult).reason?.message || offline);
    return { pair: inApp, answered: false };
  }
  const releaseOf = (r: PromiseSettledResult<unknown>) => (r.status === 'fulfilled' ? ((r.value as Payload)?.release || null) : null) as DefaultPairRelease | null;
  const orbiterRelease = releaseOf(orbiterResult);
  const worldRelease = releaseOf(worldResult);
  const resolved: DefaultPair = {
    orbiterId: orbiterRelease ? orbiterId : inApp.orbiterId,
    orbiterVersion: orbiterRelease ? orbiterRelease.version ?? null : inApp.orbiterVersion,
    orbiterRelease: orbiterRelease || inApp.orbiterRelease,
    worldId: worldRelease ? worldId : inApp.worldId,
    worldVersion: worldRelease ? worldRelease.version ?? null : inApp.worldVersion,
    worldRelease: worldRelease || inApp.worldRelease,
  };
  return { pair: storePlatformPair(resolved, generation) || resolved, answered: true };
}

/** A request that never reached the server (no connection, a timeout), as opposed to a refusal. */
function isNetworkFailure(error: unknown): boolean {
  const err = error as { name?: string } | null;
  return error instanceof TypeError || err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.name === 'NetworkError';
}

async function resolvePreferredOrbiter(orbiterId: string | null, offline: DefaultPair | null, platform: DefaultPair): Promise<PairHalf> {
  if (!orbiterId) return {
    id: platform.orbiterId,
    version: platform.orbiterVersion,
    release: platform.orbiterRelease,
  };
  try {
    const payload = (await fetchOrbiterRelease(orbiterId, { version: null, useFallback: false })) as Payload;
    const release = (payload?.release || null) as DefaultPairRelease | null;
    if (release) {
      return { id: orbiterId, version: release.version ?? null, release };
    }
  } catch {
    // A stored release for this same live choice is the offline answer immediately below.
  }
  if (offline?.orbiterId === orbiterId && offline.orbiterRelease) {
    return { id: orbiterId, version: offline.orbiterVersion, release: offline.orbiterRelease };
  }
  return { id: platform.orbiterId, version: platform.orbiterVersion, release: platform.orbiterRelease };
}

async function resolvePreferredWorld(worldId: string | null, offline: DefaultPair | null, platform: DefaultPair): Promise<PairHalf> {
  if (!worldId) return {
    id: platform.worldId,
    version: platform.worldVersion,
    release: platform.worldRelease,
  };
  try {
    const payload = (await fetchEntangledWorldRelease(worldId, { version: null })) as Payload;
    const release = (payload?.release || null) as DefaultPairRelease | null;
    if (release) {
      return { id: worldId, version: release.version ?? null, release };
    }
  } catch {
    // A stored release for this same live choice is the offline answer immediately below.
  }
  if (offline?.worldId === worldId && offline.worldRelease) {
    return { id: worldId, version: offline.worldVersion, release: offline.worldRelease };
  }
  return { id: platform.worldId, version: platform.worldVersion, release: platform.worldRelease };
}

/**
 * The pair to use when nothing chose one.
 *
 * The pair always carries both releases. The platform session already hands them over; a user's
 * chosen ids are resolved here. Local files build their synthetic track hydration directly from this
 * object, so returning ids with null releases would make those files fail before the assembler could
 * repair them. The two halves remain independent.
 *
 * A stored pair is considered only after the live settings/platform chain cannot answer. That keeps
 * an offline boot faithful without allowing yesterday's download to override today's online choice.
 */
export async function resolveDefaultPair(): Promise<DefaultPair> {
  const live = readLiveDefaultPair();
  if (live) return live;
  const generation = readDefaultPairGeneration();

  const preferred = await resolveUserDefaultPair();
  const userAnswered = hasResolvedUserDefaultPair();
  const platformResult = await resolvePlatformPair(generation);
  if (generation !== readDefaultPairGeneration()) return resolveDefaultPair();
  const platform = platformResult.pair;
  const offline = readStoredDefaultPair();

  // A stored copy is an offline fallback, not a cache in front of the account. Even a live answer
  // saying "no custom pair" sends that half to the platform. Only a platform half that then cannot
  // be read may come from the stored copy.
  if (!userAnswered && platformResult.answered) {
    return storeLiveDefaultPair({ ...platform, resolvedAt: Date.now() }, generation) || resolveDefaultPair();
  }
  if (!userAnswered && !platformResult.answered) {
    return offline || platform;
  }

  const resolvedAt = Date.now();
  const fallback = platformResult.answered ? platform : (offline || platform);
  const [orbiter, world] = await Promise.all([
    resolvePreferredOrbiter(preferred.orbiterId, offline, fallback),
    resolvePreferredWorld(preferred.worldId, offline, fallback),
  ]);
  if (generation !== readDefaultPairGeneration()) return resolveDefaultPair();
  const resolved: DefaultPair = {
    orbiterId: orbiter.id,
    orbiterVersion: orbiter.version,
    orbiterRelease: orbiter.release,
    worldId: world.id,
    worldVersion: world.version,
    worldRelease: world.release,
  };
  return storeLiveDefaultPair({ ...resolved, resolvedAt }, generation) || resolveDefaultPair();
}

/**
 * The platform's pair alone (rung 3): what a room opens, where every player must open the same one.
 * Never the person's own, nor a download's stored copy (that one is the person's pair); one that
 * cannot be read throws, so the load fails for that player rather than open another World.
 */
export async function resolveRoomPlatformPair(): Promise<DefaultPair> {
  const { pair, answered } = await resolvePlatformPair(readDefaultPairGeneration());
  if (!answered) throw new Error('the platform pair could not be read');
  return pair;
}

/**
 * Make a stored pair available to the chain's offline fallback.
 *
 * Called by the offline boot with what a download kept. Two things are required and both were learned
 * the hard way:
 *
 * **Both ids.** Half an answer leaves the other half walking the chain it cannot complete.
 *
 * **Both RELEASES.** A pair is not just two ids to everything that reads it: a file on this machine
 * builds its synthetic release from `orbiterRelease` and `worldRelease` INLINE
 * (`local/localLibrary.ts`). Priming ids with null releases therefore produced a local entry with no
 * hydration at all, and the assembler fell through to fetching the entry's own `local:…` id as a
 * track — a 400, and a file that would not play. With the releases in hand this is shaped exactly
 * like the platform's pair, which is the only shape every caller already handles.
 *
 * @returns whether it was taken
 */
export function primeDefaultPair(
  pair: { orbiterId?: string | null; orbiterVersion?: string | number | null; worldId?: string | null; worldVersion?: string | number | null; resolvedAt?: unknown } | null,
  { orbiterRelease = null, worldRelease = null }: { orbiterRelease?: DefaultPairRelease | null; worldRelease?: DefaultPairRelease | null } = {},
): boolean {
  const orbiterId = typeof pair?.orbiterId === 'string' && pair.orbiterId.trim() ? pair.orbiterId.trim() : null;
  const worldId = typeof pair?.worldId === 'string' && pair.worldId.trim() ? pair.worldId.trim() : null;
  if (!orbiterId || !worldId) return false;
  // A pair with no releases is worse than no pair: see above. Refused rather than half-installed.
  if (!orbiterRelease || !worldRelease) return false;
  storeOfflineDefaultPair({
    orbiterId,
    orbiterVersion: pair?.orbiterVersion ?? null,
    orbiterRelease,
    worldId,
    worldVersion: pair?.worldVersion ?? null,
    worldRelease,
    resolvedAt: Number(pair?.resolvedAt) || 0,
  });
  return true;
}

/** Forget everything — the tests, and a sign-in that changes who is asking. */
export function resetDefaultPair(): void {
  resetDefaultPairState();
}
