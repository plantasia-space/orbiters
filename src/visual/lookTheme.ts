/**
 * @file src/visual/lookTheme.ts
 * @description What a stored look means against the design library's theme catalog: the themes an
 * Orbiter can pick (their three colours and two faces), the fonts, and a Panel look resolved row by
 * row — each colour and font with its value and whether it is the look's own or its theme's.
 *
 * A theme's colours are its dark style's primary, secondary and highlight. The Orbiter's play UI is dark; a stored `<uid>::light` reads the light style. Its faces are its title and body font ids. A Ring
 * without a colour of its own takes the look's primary, as the World's ring drew by default (the
 * look runtime lends it).
 */
import { DEFAULT_THEME_PRESET_ID, getCatalogFonts, getPreset, getStyle, themeCatalog, type DesignThemeCatalog, type DesignThemePreset } from 'plantasia.space-design/theme';
import { useSyncExternalStore } from 'react';
import { LOOK_COLORS, LOOK_FONTS, type LookColor, type LookFont, type LookPanel } from '../rack';

/** A look font the catalog does not know falls back to the dashboard's body font. */
const FALLBACK_FAMILY = 'var(--font-sans)';

export interface LookFontOption {
  id: string;
  label: string;
  /** A CSS font-family list. Every catalog family ships with the design library: no stylesheet to fetch. */
  family: string;
}

export interface LookThemeOption {
  /** The id a look stores (the preset's permanent uid). */
  id: string;
  label: string;
  colors: Record<LookColor, string>;
  /** Font ids. */
  fonts: Record<LookFont, string>;
}

// ── The catalog a look reads ─────────────────────────────────────────────────
// The dashboard publishes the catalog; the copy baked into the design library is only the first
// paint. `adoptLookCatalog` swaps in the published one once it loads (src/api/orbiterThemes.ts), so a
// theme edited in the dashboard reaches an Orbiter's look the same way it reaches the Studio chrome,
// without a library release. Readers re-read on `subscribeLookCatalog`.
let catalog: DesignThemeCatalog = themeCatalog;
let fontOptions: readonly LookFontOption[] = [];
let fontsById = new Map<string, LookFontOption>();
let themes: readonly LookThemeOption[] = [];
let defaultTheme: LookThemeOption;
const listeners = new Set<() => void>();

function themeOption(preset: DesignThemePreset, variant: 'dark' | 'light' = 'dark'): LookThemeOption {
  const style = getStyle(preset, variant) ?? {};
  const body = preset.fontBody ?? fontOptions[0]?.id ?? '';
  return {
    id: variant === 'light' ? `${preset.uid}::light` : preset.uid,
    label: preset.label,
    colors: { primary: style.primary ?? '#ffffff', secondary: style.secondary ?? '#000000', highlight: style.highlight ?? '' },
    fonts: { title: preset.fontTitle ?? body, body },
  };
}

function index(): void {
  fontOptions = Object.freeze(getCatalogFonts(catalog).map(({ id, label, family }) => ({ id, label, family })));
  fontsById = new Map(fontOptions.map((font) => [font.id, font]));
  themes = Object.freeze(catalog.presets.map((preset) => themeOption(preset)));
  defaultTheme = themeOption(getPreset(catalog, DEFAULT_THEME_PRESET_ID) ?? catalog.presets[0]);
}
index();

/** Read the looks from this catalog (the dashboard's published one) and tell every reader. */
export function adoptLookCatalog(next: DesignThemeCatalog): void {
  if (next === catalog) return;
  catalog = next;
  index();
  listeners.forEach((listener) => listener());
}

/** Called after the catalog changes; returns the unsubscribe. */
export function subscribeLookCatalog(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The catalog looks are read from now. */
export const lookCatalog = (): DesignThemeCatalog => catalog;

/** The catalog looks are read from, re-rendering the component when the published one arrives. */
export const useLookCatalog = (): DesignThemeCatalog => useSyncExternalStore(subscribeLookCatalog, lookCatalog);

/** Every theme an Orbiter can pick, in the catalog's order (the default first). */
export const lookThemes = (): readonly LookThemeOption[] => themes;

/** Every font a look can pick. */
export const lookFontOptions = (): readonly LookFontOption[] => fontOptions;

/**
 * A stored theme id (a uid, a legacy slug, either with `::dark` / `::light`) as a theme: null is the
 * default theme; an id the catalog doesn't know is undefined.
 */
export function lookTheme(id: string | null): LookThemeOption | undefined {
  if (id === null) return defaultTheme;
  const [presetId, variant] = id.split('::');
  const preset = getPreset(catalog, presetId);
  return preset ? themeOption(preset, variant === 'light' ? 'light' : 'dark') : undefined;
}

/** Whether a theme id is one a look may store. */
export const isLookTheme = (id: string): boolean => lookTheme(id) !== undefined;

/** A font by id; an unknown id is undefined. */
export const lookFont = (id: string): LookFontOption | undefined => fontsById.get(id);

/** `#rgb` or `#rrggbb`: the only colours a look stores. */
export const isLookColor = (value: string): boolean => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);

export interface ResolvedPanel {
  theme: LookThemeOption;
  colors: Record<LookColor, { value: string; own: boolean }>;
  fonts: Record<LookFont, { font: LookFontOption; own: boolean }>;
}

/** A Panel look, row by row: each colour and font the look's own, else its theme's. */
export function resolvePanel(panel: LookPanel): ResolvedPanel {
  const theme = lookTheme(panel.theme) ?? defaultTheme;
  const colors = Object.fromEntries(LOOK_COLORS.map((key) => {
    const own = panel.colors[key];
    return [key, { value: own ?? theme.colors[key], own: own !== undefined }];
  })) as ResolvedPanel['colors'];
  const fonts = Object.fromEntries(LOOK_FONTS.map((key) => {
    const own = panel.fonts[key];
    const font = (own && lookFont(own)) || lookFont(theme.fonts[key]) || { id: theme.fonts[key], label: theme.fonts[key], family: FALLBACK_FAMILY };
    return [key, { font, own: own !== undefined }];
  })) as ResolvedPanel['fonts'];
  return { theme, colors, fonts };
}


