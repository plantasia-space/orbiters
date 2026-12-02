/**
 * @file src/i18n/index.ts
 * @description Lightweight wrapper around i18next: initialization, language resolution/persistence,
 * and the `getT()` accessor the UI uses to translate at render time.
 */
import i18next from 'i18next';
import type { TFunction } from 'i18next';
import enTranslations from './locales/en.json';
import esTranslations from './locales/es.json';

export type LanguageCode = 'en' | 'es';

const SUPPORTED_LANGUAGES: readonly string[] = ['en', 'es'];

/**
 * Normalizes a browser or URL language hint to one of the supported language codes.
 */
function normalizeLanguageCode(lang: unknown): LanguageCode {
  if (!lang || typeof lang !== 'string') {
    return 'en';
  }
  const lower = lang.toLowerCase();
  if (lower.startsWith('es')) {
    return 'es';
  }
  return 'en';
}

/**
 * The language hint a HOST gave this document, from the URL — a `?lang=` / `?language=` param, or
 * the same name in the fragment.
 *
 * The fragment matters for the pages the main site FRAMES (`local.html`, `offline.html`). Those
 * are precached by exact URL, and the service worker matches a precached entry on pathname plus
 * SEARCH — so a `?lang=` on a framed page is a precache miss, which offline is a blank frame in
 * the one situation those pages exist for. A fragment is never sent with the request at all, so it
 * carries the site's language across without touching what the cache is keyed on.
 *
 * @returns the raw hint, or null when the host gave none
 */
function languageHintFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const search = new URLSearchParams(window.location.search);
  const fragment = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
  return search.get('lang') || search.get('language') || fragment.get('lang') || fragment.get('language');
}

/**
 * Which language to load: what the host asked for, and otherwise what the browser is set to.
 *
 * The presence of the hint is what decides, not its value. Normalising first and testing the
 * RESULT — which is what this did — can only ever answer 'en' or 'es', so the test always passed
 * and a document with no hint at all was served English however the browser was set.
 *
 */
function resolveInitialLanguage(): LanguageCode {
  const hint = languageHintFromUrl();
  if (hint) return normalizeLanguageCode(hint);
  return typeof navigator !== 'undefined'
    ? normalizeLanguageCode(navigator.language || navigator.languages?.[0])
    : 'en';
}

/**
 * Initializes i18next with bundled resources and sets the `<html lang>` attribute.
 */
export async function initI18n(): Promise<TFunction> {
  const initialLanguage = resolveInitialLanguage();

  await i18next.init({
    lng: initialLanguage,
    fallbackLng: 'en',
    debug: false,
    resources: {
      en: { translation: enTranslations },
      es: { translation: esTranslations },
    },
    interpolation: {
      escapeValue: false,
    },
  });

  if (typeof document !== 'undefined') {
    document.documentElement.lang = i18next.language;
  }

  return i18next.t;
}

/**
 * @returns Currently active language code.
 */
export function getCurrentLanguage(): LanguageCode {
  // i18next only ever holds a supported code here: `init` and `changeLanguage` set nothing else.
  return (i18next.language || 'en') as LanguageCode;
}

/**
 * Updates the active language (if supported), syncs DOM state, and dispatches a global event.
 */
export async function changeLanguage(lang: LanguageCode): Promise<void> {
  if (!SUPPORTED_LANGUAGES.includes(lang)) {
    return;
  }

  await i18next.changeLanguage(lang);

  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
  }

  if (typeof window !== 'undefined') {
    const url = new URL(window.location.href);
    url.searchParams.set('lang', lang);
    window.history.replaceState({}, '', url);

    window.dispatchEvent(new CustomEvent('languageChanged', {
      detail: { language: lang },
    }));
  }
}

/**
 * @returns Shortcut to the i18next translate function.
 */
export function getT(): TFunction {
  return i18next.t;
}

// NOTE: the old `applyTranslations()` DOM-walker + `applyElementTranslations()` were
// removed. They translated the vanilla UI's `data-i18n-key` / `data-i18n-attr-*` nodes, but the
// React migration replaced that DOM entirely — no `data-i18n` nodes remain. React regions
// now read translations directly via `getT()` at render time, so the walker was dead code.

export default i18next;
