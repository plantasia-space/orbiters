import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_THEME_PRESET_ID, themeCatalog, type DesignThemeCatalog } from 'plantasia.space-design/theme';
import { adoptLookCatalog, lookCatalog, lookTheme, subscribeLookCatalog } from '../../src/visual/lookTheme';

/** The baked catalog with the default preset's dark highlight changed, as a dashboard edit would publish it. */
function published(dark: Record<string, string>): DesignThemeCatalog {
  const copy = structuredClone(themeCatalog) as DesignThemeCatalog;
  const preset = copy.presets.find((p) => p.id === DEFAULT_THEME_PRESET_ID)!;
  const styles = (preset as unknown as { styles: Record<string, Record<string, string>> }).styles;
  Object.assign(styles.dark, dark);
  return copy;
}

describe('look catalog', () => {
  it('reads the published catalog once adopted, and tells its readers', () => {
    const baked = lookCatalog();
    const listener = vi.fn();
    const off = subscribeLookCatalog(listener);
    try {
      adoptLookCatalog(published({ highlight: '#ff0000' }));
      expect(listener).toHaveBeenCalledTimes(1);
      expect(lookTheme(null)?.colors.highlight).toBe('#ff0000');
    } finally {
      off();
      adoptLookCatalog(baked);
    }
  });

});
