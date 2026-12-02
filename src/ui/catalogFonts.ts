/**
 * @file src/ui/catalogFonts.ts
 * @description Puts the dashboard's default-theme fonts on a page Orbiters runs on its own.
 *
 * The design library's tokens carry no font family: `--font-sans` / `--font-serif` / `--font-mono` /
 * `--font-title` come only from the theme catalog the dashboard publishes. They go in one
 * `<style id="theme-fonts">` (dark on `:root`, light on `:root.light`), the same element
 * plantasia.space-root renders on its server — so inside root this finds it and does nothing, and
 * any inline font a theme or look writes sits on top of it without ever being overwritten. A failed
 * catalog is reported, never replaced by a font named here.
 *
 * Imported for its side effect by every page entry.
 */
import { buildFontCss, DEFAULT_THEME_PRESET_ID, getPreset, THEME_FONTS_STYLE_ID } from 'plantasia.space-design/theme';
import { loadDesignThemeCatalog } from '../api/orbiterThemes';

export async function applyCatalogFonts(): Promise<void> {
  if (typeof document === 'undefined' || document.getElementById(THEME_FONTS_STYLE_ID)) return;
  try {
    const catalog = await loadDesignThemeCatalog();
    const preset = getPreset(catalog, DEFAULT_THEME_PRESET_ID);
    if (!preset) throw new Error(`Theme catalog has no "${DEFAULT_THEME_PRESET_ID}" preset`);
    if (document.getElementById(THEME_FONTS_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = THEME_FONTS_STYLE_ID;
    style.textContent = buildFontCss(preset);
    document.head.prepend(style);
  } catch (error) {
    console.error('[theme-fonts] the dashboard theme catalog failed, fonts are not set:', error);
  }
}

void applyCatalogFonts();
