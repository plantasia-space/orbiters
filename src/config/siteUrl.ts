/**
 * A page of the site (`/playground`, `/feedback/bug`) in the user's language, absolute, or null when
 * the site's origin is not configured.
 *
 * Read from `VITE_ROOT_BASE` and nothing else. `Constants.ROOT_BASE` would be the obvious source and
 * is the wrong one here: it falls back to `window.location.origin`, which for this app is the
 * ORBITER's origin, not the site's — so an unset variable would not fail, it would quietly link to
 * `orbiter.plantasia.space/en/playground`, and that path does not exist. A missing origin comes back
 * null so the caller draws no link at all.
 */
export function siteUrl(lang: string, path: string): string | null {
  let configured: string | undefined;
  try {
    configured = import.meta.env?.VITE_ROOT_BASE;
  } catch {
    configured = undefined;
  }
  const base = String(configured || '').replace(/\/+$/, '');
  if (!base) return null;
  // Only the language part: the site's routes are `/en`, `/es`, never `/en-GB`. Trimmed first,
  // because whitespace is truthy — `'  '` would otherwise survive as a locale segment and mint a
  // route with a space in it.
  const locale = String(lang || '').trim().split('-')[0].toLowerCase() || 'en';
  return `${base}/${locale}${path}`;
}
