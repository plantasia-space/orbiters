/**
 * Which note heads are being compiled on this device right now: per engine (its voice id, null for
 * a page's only Orbiter) and head dimension, the slots of the chain being built. A head taken from
 * memory, the device's store or a release is never here: only a real compile (seconds the first
 * time a chain is used), so a panel can show it is getting ready. Display only; the old head keeps
 * playing until the new one is in place.
 */

interface Build { token: number; slotIds: ReadonlySet<string> }

const builds = new Map<string, Build>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

const keyOf = (owner: string | null, dimensionId: string) => `${owner ?? ''}|${dimensionId}`;
const ownerPrefix = (owner: string | null) => `${owner ?? ''}|`;

/** The dimension's chain is compiling for the sync numbered `token`. */
export function setHeadBuild(owner: string | null, dimensionId: string, token: number, slotIds: readonly string[]): void {
  builds.set(keyOf(owner, dimensionId), { token, slotIds: new Set(slotIds) });
  changed();
}

/** Its build is over: only the sync that set it clears it, or any (no token) when a newer sync takes the dimension. */
export function clearHeadBuild(owner: string | null, dimensionId: string, token?: number): void {
  const key = keyOf(owner, dimensionId);
  const build = builds.get(key);
  if (!build || (token !== undefined && build.token !== token)) return;
  builds.delete(key);
  changed();
}

export const headBuilding = (owner: string | null, dimensionId: string, slotId: string): boolean =>
  builds.get(keyOf(owner, dimensionId))?.slotIds.has(slotId) ?? false;

export const anyHeadBuilding = (owner: string | null): boolean => {
  const prefix = ownerPrefix(owner);
  for (const key of builds.keys()) if (key.startsWith(prefix)) return true;
  return false;
};

export function onHeadBuilds(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
