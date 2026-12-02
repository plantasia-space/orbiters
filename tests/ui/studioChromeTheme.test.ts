// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { fetchUserSettings } from '../../src/api/settingsApi';
import { loadThemeCatalog, resolvePreset } from 'plantasia.space-design/theme';
import {
  attachStudioChromeTheme,
  resetStudioChromeThemeForTests,
  studioChromeRef,
} from '../../src/ui/studioChromeTheme';
import { prefsBag } from '../../src/config/deviceStorage';

vi.mock('../../src/api/settingsApi', () => ({
  fetchUserSettings: vi.fn(),
}));

vi.mock('../../src/utils/cdnAssets.ts', () => ({
  getHerbariumBase: () => 'https://herbarium.test',
}));

vi.mock('plantasia.space-design/theme', () => ({
  DEFAULT_THEME_PRESET_ID: 'ps-default',
  loadThemeCatalog: vi.fn(() => Promise.resolve({ presets: [] })),
  resolvePreset: vi.fn((_catalog, id, mode, fonts) => ({
    preset: { uid: id },
    vars: {
      '--background': `${id}-${mode}-background`,
      '--foreground': `${id}-${mode}-foreground`,
    },
    fonts,
  })),
}));

/** The mocks above, as the tests drive them. */
const settings = vi.mocked(fetchUserSettings);
const presets = resolvePreset as unknown as Mock<(catalog: unknown, id: string, mode: string, fonts?: unknown) => unknown>;

const SETTINGS_FONTS = {
  body: {
    family: "'Orbit', sans-serif",
    importUrl: 'https://fonts.test/orbit.css',
  },
  title: {
    family: "'Inter', sans-serif",
    importUrl: 'https://fonts.test/inter.css',
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  // The resolved theme is cached module-globally (resolved once in production); reset between tests
  // so each case re-resolves with its own mocked settings/catalog.
  resetStudioChromeThemeForTests();
  presets.mockImplementation((_catalog, id, mode, fonts) => ({
    preset: { uid: id },
    vars: {
      '--background': `${id}-${mode}-background`,
      '--foreground': `${id}-${mode}-foreground`,
    },
    fonts,
  }));
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  delete document.body.dataset.orbStudioChromeTheme;
  localStorage.clear(); // the cold-load fast-start cache lives here — isolate it per test
});

// A test that fails half way must not leave surfaces (and their auth listener) attached.
afterEach(() => resetStudioChromeThemeForTests());

/** Attach `target` (put in the document first, as a mounted surface is) and let its resolve land. */
async function themed(target: HTMLElement, attach: (el: HTMLElement) => unknown = attachStudioChromeTheme) {
  if (!target.isConnected) document.body.appendChild(target);
  attach(target);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('the Studio chrome theme', () => {
  it('prefers the canonical theme id over stale label and variantMap fields', async () => {
    settings.mockResolvedValue({
      version: 1,
      general: { themeMode: 'dark' },
      design: {
        fonts: SETTINGS_FONTS,
        theme: {
          id: 'cacao-love',
          label: 'Northern Lights',
          variantMap: {
            light: 'northern-lights::light',
            dark: 'northern-lights::dark',
          },
        },
      },
    });
    const target = document.createElement('aside');

    await themed(target);

    expect(loadThemeCatalog).toHaveBeenCalledWith({
      baseUrl: 'https://herbarium.test',
      signal: undefined,
    });
    expect(resolvePreset).toHaveBeenCalledWith(
      { presets: [] },
      'cacao-love',
      'dark',
      SETTINGS_FONTS,
    );
    expect(target.style.getPropertyValue('--background')).toBe('cacao-love-dark-background');
    expect(target.style.getPropertyValue('--font-sans')).toBe("'Orbit', sans-serif");
    expect(document.body.dataset.orbStudioChromeTheme).toBe('on');
    expect(document.body.style.getPropertyValue('--orb-studio-chrome-background')).toBe(
      'cacao-love-dark-background',
    );
  });

  it('backfills surface-critical portal tokens a preset omits (popover/card from background)', async () => {
    // The portal CSS bridge has no per-token fallback (unset → invalid), so a preset
    // without `--popover` used to render portalled dropdowns TRANSPARENT. The portal writer must
    // guarantee those tokens from the nearest sibling the preset did set.
    settings.mockResolvedValue({
      version: 1,
      general: { themeMode: 'dark' },
      design: { theme: { id: 'cacao-love' } },
    });
    const target = document.createElement('aside');

    await themed(target);

    const body = document.body.style;
    expect(body.getPropertyValue('--orb-studio-chrome-popover')).toBe('cacao-love-dark-background');
    expect(body.getPropertyValue('--orb-studio-chrome-popover-foreground')).toBe(
      'cacao-love-dark-foreground',
    );
    expect(body.getPropertyValue('--orb-studio-chrome-card')).toBe('cacao-love-dark-background');
    // EVERY bridged token must end up defined (any omission is invalid) — the full
    // surface set derives from background/foreground when the preset sets nothing closer.
    expect(body.getPropertyValue('--orb-studio-chrome-secondary')).toBe('cacao-love-dark-background');
    expect(body.getPropertyValue('--orb-studio-chrome-muted')).toBe('cacao-love-dark-background');
    expect(body.getPropertyValue('--orb-studio-chrome-accent')).toBe('cacao-love-dark-background');
    expect(body.getPropertyValue('--orb-studio-chrome-accent-foreground')).toBe(
      'cacao-love-dark-foreground',
    );
    expect(body.getPropertyValue('--orb-studio-chrome-primary')).toBe('cacao-love-dark-foreground');
    expect(body.getPropertyValue('--orb-studio-chrome-primary-foreground')).toBe(
      'cacao-love-dark-background',
    );
    // The target element keeps preset-only vars (it inherits normally; no cycle there).
    expect(target.style.getPropertyValue('--popover')).toBe('');
  });

  it('derives background/foreground from a card-only preset so the bridge can still paint', async () => {
    // A preset may name only a card/popover surface. Those are the roots every other portal token
    // backfills from, so derive them rather than leaving the whole mirror unpaintable.
    settings.mockResolvedValue({
      version: 1,
      general: { themeMode: 'dark' },
      design: { theme: { id: 'card-only' } },
    });
    presets.mockImplementation((_catalog, id) => ({
      preset: { uid: id },
      vars: { '--card': 'ink', '--card-foreground': 'chalk' },
    }));
    const target = document.createElement('aside');

    await themed(target);

    expect(document.body.dataset.orbStudioChromeTheme).toBe('on');
    expect(document.body.style.getPropertyValue('--orb-studio-chrome-background')).toBe('ink');
    expect(document.body.style.getPropertyValue('--orb-studio-chrome-foreground')).toBe('chalk');
  });

  it('leaves the portal bridge OFF when a resolve yields no paintable surface', async () => {
    // With the bridge ON but nothing mirrored, every bridged token resolves INVALID (there is no
    // fallback) and portalled panels render TRANSPARENT — the scene shows through the confirm
    // dialog. Staying off keeps the library's own dark tokens, which are opaque.
    settings.mockResolvedValue({
      version: 1,
      general: { themeMode: 'dark' },
      design: { theme: { id: 'empty-styles' } },
    });
    presets.mockImplementation((_catalog, id) => ({ preset: { uid: id }, vars: {} }));
    const target = document.createElement('aside');

    await themed(target);

    expect(document.body.dataset.orbStudioChromeTheme).toBeUndefined();
    expect(document.body.style.getPropertyValue('--orb-studio-chrome-background')).toBe('');
  });

  it('falls back to the library DEFAULT (never the stale variantMap) when the theme id does not resolve', async () => {
    presets.mockImplementation((_catalog, id, mode, fonts) => {
      if (id === 'missing-old-id') {
        return { preset: null, vars: {}, fonts: undefined };
      }
      return {
        preset: { uid: id },
        vars: {
          '--background': `${id}-${mode}-background`,
          '--foreground': `${id}-${mode}-foreground`,
        },
        fonts,
      };
    });
    settings.mockResolvedValue({
      general: { themeMode: 'light' },
      design: {
        theme: {
          id: 'missing-old-id',
          // Stale leftover from a previous pick — must NEVER be used as a resolution source.
          variantMap: {
            light: 'northern-lights::light',
          },
        },
      },
    });
    const target = document.createElement('aside');

    await themed(target);

    // The canonical id is tried first, then the library default — the stale variantMap ref
    // (`northern-lights`) is never a candidate (matches plantasia.space-root / entangled-worlds).
    expect(resolvePreset).toHaveBeenNthCalledWith(1, { presets: [] }, 'missing-old-id', 'light', undefined);
    expect(resolvePreset).toHaveBeenNthCalledWith(2, { presets: [] }, 'ps-default', 'light', undefined);
    expect(resolvePreset).not.toHaveBeenCalledWith({ presets: [] }, 'northern-lights', 'light', undefined);
    expect(target.style.getPropertyValue('--background')).toBe('ps-default-light-background');
  });

  it('detaching clears the surface, and the portal mirror only once the last surface is gone', async () => {
    settings.mockResolvedValue({
      general: { themeMode: 'dark' },
      design: { theme: { id: 'twister' } },
    });
    document.documentElement.style.setProperty('--color1', '#ff00aa');
    const header = document.createElement('header');
    const dock = document.createElement('aside');
    document.body.append(header, dock);
    const detachHeader = attachStudioChromeTheme(header);
    const detachDock = attachStudioChromeTheme(dock);
    await vi.waitFor(() => expect(dock.style.getPropertyValue('--background')).toBe('twister-dark-background'));

    // The dock closing must not take the theme from the header's menus.
    detachDock();
    expect(dock.style.getPropertyValue('--background')).toBe('');
    expect(document.body.style.getPropertyValue('--orb-studio-chrome-background')).toBe('twister-dark-background');

    detachHeader();
    detachHeader(); // twice is harmless
    expect(header.style.getPropertyValue('--background')).toBe('');
    expect(document.body.style.getPropertyValue('--orb-studio-chrome-background')).toBe('');
    expect(document.body.dataset.orbStudioChromeTheme).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue('--color1')).toBe('#ff00aa');
  });

  it('persists the resolved theme to localStorage (version-INDEPENDENT) after a resolve', async () => {
    settings.mockResolvedValue({
      general: { themeMode: 'dark' },
      design: { theme: { id: 'cacao-love' }, fonts: SETTINGS_FONTS },
    });

    await themed(document.createElement('aside'));

    const raw = prefsBag.getItem('orbiters.studioChromeTheme.v1');
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!);
    // The fast-start cache is NOT version-stamped — it's last-known-good vars that survive a
    // catalog/lib-version bump (freshness comes from the background resolve, not from invalidation).
    expect(parsed.version).toBeUndefined();
    expect(parsed.vars['--background']).toBe('cacao-love-dark-background');
  });

  it('cold-load: paints the persisted theme synchronously, before any settings/catalog network', async () => {
    // Seed localStorage as a prior session's resolve would have, then re-import the module so its
    // module-load hydration re-reads it. No `version` field (the cache is version-INDEPENDENT)
    // — this also proves a version-less entry still loads on cold start.
    prefsBag.setItem('orbiters.studioChromeTheme.v1',
      JSON.stringify({ vars: { '--background': 'persisted-background' }, fonts: null }),
    );
    vi.resetModules();
    const mod = await import('../../src/ui/studioChromeTheme');

    const target = document.createElement('aside');
    document.body.appendChild(target);
    mod.attachStudioChromeTheme(target); // persisted fast-path: paints synchronously

    // No await: the persisted vars are already on the element (no network was waited on).
    expect(target.style.getPropertyValue('--background')).toBe('persisted-background');

    await new Promise((r) => setTimeout(r, 0)); // let the background resolve settle (irrelevant here)
    mod.resetStudioChromeThemeForTests();
  });

  it('a surface detached while its resolve was in flight is not painted, nor the mirror turned back on', async () => {
    let release!: () => void;
    settings.mockReturnValueOnce(
      new Promise((res) => { release = () => res({ general: { themeMode: 'dark' }, design: { theme: { id: 'twister' } } }); }),
    );
    const target = document.createElement('aside');
    document.body.appendChild(target);
    const detach = attachStudioChromeTheme(target);
    detach();
    release();
    await new Promise((r) => setTimeout(r, 10));
    expect(target.style.getPropertyValue('--background')).toBe('');
    expect(document.body.dataset.orbStudioChromeTheme).toBeUndefined();
  });

  it('a surface that left the document without being detached is let go (a ref told only null)', async () => {
    settings.mockResolvedValue({ general: { themeMode: 'dark' }, design: { theme: { id: 'twister' } } });
    const sheet = document.createElement('aside');
    await themed(sheet, studioChromeRef);
    expect(document.body.dataset.orbStudioChromeTheme).toBe('on');
    sheet.remove();
    studioChromeRef(null);
    await Promise.resolve();
    expect(document.body.dataset.orbStudioChromeTheme).toBeUndefined();
    expect(sheet.style.getPropertyValue('--background')).toBe('');
  });
});
