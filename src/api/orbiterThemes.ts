/**
 * @file src/api/orbiterThemes.ts
 * @description Applies the design library's GLOBAL brand record to the document.
 *
 * SOURCE OF TRUTH: the theme catalog the dashboard publishes to the herbarium CDN, read with the
 * design lib's `loadThemeCatalog` — which throws rather than fall back to a baked copy. The brand
 * applier below and the default fonts (`ui/catalogFonts.js`) share one fetch.
 */
import { loadThemeCatalog, buildBrandVars } from 'plantasia.space-design/theme';
import { getHerbariumBase } from '../utils/cdnAssets';
import { adoptLookCatalog } from '../visual/lookTheme';

let catalogPromise: ReturnType<typeof loadThemeCatalog> | null = null;
/**
 * The published catalog, fetched once; a failure is not cached, so the next call tries again. Once
 * loaded, Orbiter looks read it too (`adoptLookCatalog`), in place of the copy baked into the library. The
 * fetch is shared, so no caller's abort signal is passed to it — one caller leaving must not fail
 * the others.
 */
export function loadDesignThemeCatalog(): ReturnType<typeof loadThemeCatalog> {
  if (!catalogPromise) {
    const baseUrl = getHerbariumBase() || undefined;
    catalogPromise = loadThemeCatalog({ baseUrl }).then((catalog) => {
      adoptLookCatalog(catalog);
      return catalog;
    }, (error) => {
      catalogPromise = null;
      throw error;
    });
  }
  return catalogPromise;
}

/**
 * Applies the catalog's GLOBAL brand record (brand primitives + entity accents) to `:root` once.
 * Theme-independent: it sits beneath the per-orbiter / chrome tokens and is NOT cleared on a theme
 * switch. Reuses the memoized catalog (no extra request). When the catalog has no brand (older
 * versions / before the first brand publish) `buildBrandVars` returns `{}` and nothing is written.
 * Mirrors the plantasia.space-root applier.
 */
export async function applyBrandVars(): Promise<void> {
  if (typeof document === 'undefined') return;
  let catalog;
  try {
    catalog = await loadDesignThemeCatalog();
  } catch (error) {
    console.error('[theme] the dashboard theme catalog failed, brand colours are not set:', error);
    return;
  }
  const root = document.documentElement;
  for (const [key, value] of Object.entries(buildBrandVars(catalog.brand))) {
    if (value) root.style.setProperty(key, value);
  }
}
