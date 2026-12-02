/**
 * @file tests/offline/uiAssetPrecache.test.ts
 * @description The icons an offline boot needs, and the requests it must not make to get them.
 *
 * Two rules, and the second is the one that regresses quietly: the URLs are requested BARE, because
 * the worker's icon route keys on the path alone; and nothing is requested at all unless a worker is
 * controlling the page, because otherwise every download pays seventy-odd round trips that nobody
 * stores.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let precache: typeof import('../../src/offline/uiAssetPrecache');
let requested: string[];

function setController(controlling: boolean) {
  (globalThis.navigator as { serviceWorker?: unknown }).serviceWorker = { controller: controlling ? {} : null };
}

beforeEach(async () => {
  if (!globalThis.navigator) (globalThis as { navigator?: object }).navigator = {};
  requested = [];
  globalThis.fetch = vi.fn(async (url) => {
    requested.push(String(url));
    return { ok: true, status: 200, async json() { return {}; } };
  }) as unknown as typeof fetch;
  vi.resetModules();
  precache = await import('../../src/offline/uiAssetPrecache');
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis.navigator as { serviceWorker?: unknown }).serviceWorker;
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('which interface assets an offline boot needs', () => {
  it('names the manifest and every icon the library ships', async () => {
    const urls = await precache.resolveUiAssetUrls();
    expect(urls.some((url) => url.endsWith('/assets/icons/manifest.json'))).toBe(true);
    // The library's baked list is the floor. A handful of the icon-only transport controls, which
    // are the ones whose absence turns a player into blank squares.
    for (const name of ['play', 'pause', 'loop', 'stop']) {
      expect(urls.some((url) => url.endsWith(`/assets/icons/${name}.svg`))).toBe(true);
    }
  });

  it('asks for them WITHOUT a query string, because the worker route keys on the path', async () => {
    // The library itself requests `manifest.json?t=<now>` and `icon.svg?v=<version>`; neither is
    // stable. Storing under those would store a new entry per reload and match none of them.
    const urls = await precache.resolveUiAssetUrls();
    for (const url of urls) expect(url).not.toContain('?');
  });

  it('de-duplicates, so a manifest repeating a baked path is stored once', async () => {
    const urls = await precache.resolveUiAssetUrls();
    expect(new Set(urls).size).toBe(urls.length);
  });
});

describe('warming the worker', () => {
  it('requests nothing when no worker is controlling the page', async () => {
    setController(false);
    const result = await precache.precacheUiAssets();
    expect(result.skipped).toBe('no-worker');
    expect(result.requested).toBe(0);
    expect(requested).toHaveLength(0);
  });

  it('requests nothing when the browser has no service workers at all', async () => {
    const result = await precache.precacheUiAssets();
    expect(result.skipped).toBe('no-worker');
    expect(requested).toHaveLength(0);
  });

  it('asks for every icon once when a worker is there to keep them', async () => {
    setController(true);
    const result = await precache.precacheUiAssets();
    expect(result.requested).toBeGreaterThan(50);
    expect(result.stored).toBe(result.requested);
    // One extra: the manifest is read before the list is built, to pick up any renamed path.
    expect(requested.length).toBe(result.requested + 1);
  });

  it('counts a failure instead of throwing — a dropped glyph must not fail a download', async () => {
    setController(true);
    globalThis.fetch = vi.fn(async (url) => {
      if (String(url).endsWith('/play.svg')) throw new Error('network');
      return { ok: true, status: 200, async json() { return {}; } };
    }) as unknown as typeof fetch;
    const result = await precache.precacheUiAssets();
    expect(result.failed).toBe(1);
    expect(result.stored).toBe(result.requested - 1);
  });
});
