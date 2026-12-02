/**
 * @file src/ui/react/studio/release/releaseHandover.ts
 * Where the author goes once a release lands: the Orbiter's own page on the site, which follows
 * what the release is still waiting for (its export job) as it does for tracks and Worlds.
 */
import { entityPageUrl } from '../multiStage/entityMeta';

/**
 * The released Orbiter's page, or null when there is nowhere to go: no id, or no site configured
 * (`Constants.ROOT_BASE` then falls back to this app's own origin, which has no such page).
 */
export function releaseHandoverUrl(orbiterId: string | null | undefined, here: string | null = typeof window === 'undefined' ? null : window.location.origin): string | null {
  const url = entityPageUrl({ entityType: 'orbiter', orbiterId });
  if (!url) return null;
  try {
    return new URL(url).origin === here ? null : url;
  } catch {
    return null;
  }
}
