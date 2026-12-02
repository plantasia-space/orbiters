/**
 * @file src/world/skyFile.ts
 * @description Which real sky a world shows, and where that sky's file is.
 *
 * The sky behind a scene is the real night sky seen from the world's host star. The backend works it
 * out once per host and serves it as one small binary file (`GET /sky/worlds/:exoplanetId`, a
 * redirect to the CDN). A world with no catalogue planet, or whose host has no file yet, shows
 * Earth's own night sky (`GET /sky/earth`). Nothing is invented: no seeded stars, no painted box.
 *
 * Read by the scene (`SceneSpace.ts`) and by a download (`collectionManifest.ts`), so both name the
 * same URL — the URL is what the offline worker answers for.
 */
import { resolveApiBase } from '../api/httpClient';
import { stellarDataOf } from '../orbiter/play/setupStar';
import { extractPreview } from './worldTextureUrls';

/** The catalogue planet a world is made from, or null (Earth's sky then). */
export function skyPlanetOf(world: unknown): string | null {
  const id = stellarDataOf(world)?.exoplanetId;
  return typeof id === 'string' && id ? id : null;
}

/** The look a world's author saved for its sky (`preview.starfield`), or null for the default look. */
export function skyLookOf(world: unknown): unknown {
  const metadata = (world as { metadata?: unknown } | null)?.metadata;
  return metadata && typeof metadata === 'object' ? (extractPreview(metadata).starfield ?? null) : null;
}

/** Where a planet's sky file is (null planet: Earth's), or null with no API configured. */
export function skyFileUrl(planet: string | null): string | null {
  const base = resolveApiBase();
  if (!base) return null;
  return planet ? `${base}/sky/worlds/${encodeURIComponent(planet)}` : `${base}/sky/earth`;
}
