// Which language a document loads in. The pages the main site FRAMES have no way to say it but
// the URL, and the fragment is the only part of a URL that does not change what the service
// worker's precache is keyed on.
import { describe, it, expect, beforeEach, vi } from 'vitest';

/** Boot i18n at a given URL and browser language, and report what it chose. */
async function languageAt(url: string, navigatorLanguage = 'en-GB') {
  vi.resetModules();
  const location = new URL(url);
  vi.stubGlobal('window', {
    location: { href: location.href, search: location.search, hash: location.hash },
    dispatchEvent: () => true,
    history: { replaceState: () => {} },
  });
  vi.stubGlobal('navigator', { language: navigatorLanguage, languages: [navigatorLanguage] });
  const { initI18n, getCurrentLanguage } = await import('../../src/i18n/index');
  await initI18n();
  return getCurrentLanguage();
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe('the language a page opens in', () => {
  it('follows the browser when nothing in the URL says otherwise', async () => {
    // The bug this replaces: the hint was normalised BEFORE it was tested, so "no hint" became
    // "en" and passed the test — and a Spanish browser was served English on every page with no
    // parameter, which is every framed page.
    expect(await languageAt('https://orbiters.test/local.html', 'es-ES')).toBe('es');
    expect(await languageAt('https://orbiters.test/local.html', 'en-GB')).toBe('en');
  });

  it('takes a query parameter over the browser', async () => {
    expect(await languageAt('https://orbiters.test/?lang=es', 'en-GB')).toBe('es');
    expect(await languageAt('https://orbiters.test/?language=es', 'en-GB')).toBe('es');
    expect(await languageAt('https://orbiters.test/?lang=en', 'es-ES')).toBe('en');
  });

  // How the main site tells a framed page what language it is being read in. A query string would
  // miss the precached entry — Workbox keys those on pathname plus search — and offline that miss
  // is a blank frame. A fragment is never sent with the request at all.
  it('takes a fragment, which is what a framed page is given', async () => {
    expect(await languageAt('https://orbiters.test/local.html#lang=es', 'en-GB')).toBe('es');
    expect(await languageAt('https://orbiters.test/offline.html#lang=en', 'es-ES')).toBe('en');
  });

  it('prefers the query string when a document somehow carries both', async () => {
    expect(await languageAt('https://orbiters.test/local.html?lang=en#lang=es', 'es-ES')).toBe('en');
  });

  it('falls back to English for a language we do not have', async () => {
    expect(await languageAt('https://orbiters.test/local.html', 'de-DE')).toBe('en');
    expect(await languageAt('https://orbiters.test/local.html#lang=de', 'es-ES')).toBe('en');
  });
});
