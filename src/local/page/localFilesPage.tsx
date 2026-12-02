/**
 * @file src/local/page/localFilesPage.tsx
 * @description The local files browser as a standalone page, for the main site to frame.
 *
 * A third Vite entry, beside the downloads page and for the same reasons. The library it reads is
 * this origin's IndexedDB and this origin's private file system: the main site is a different
 * origin and can see neither, so it frames this page rather than rebuilding the list. And the page
 * starts no audio engine, no renderer and no collection — a view over storage should not be able
 * to fail on any of the things that make a player heavy. (It does still PULL the audio vendor
 * chunk, because the library module reaches the release cache and the byte registry through the
 * app's shared config; the downloads page has the same seam. Nothing is started, but the bytes are
 * fetched, and trimming that graph is worth its own pass.)
 *
 * Everything visible lives in `LocalFilesBrowser`, which the studio's own panel renders too. This
 * file is only what a standalone document needs and the studio already has: the theme class, the
 * icon base, the language, and a root to render into.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { IconProvider } from 'plantasia.space-design/icons';
// The library's compiled Tailwind, imported once here for the same reason the app imports it once
// at its own shell root: this page has no Tailwind pass, so anything bespoke is in the stylesheet.
import 'plantasia.space-design/styles.css';
import '../../css/fonts.css';
import { LocalFilesBrowser } from './LocalFilesBrowser';
import { getHerbariumBase } from '../../utils/cdnAssets';
import { attachStudioChromeTheme } from '../../ui/studioChromeTheme';
import { initI18n } from '../../i18n/index';
import '../../ui/catalogFonts';

async function boot() {
  const host = document.getElementById('local-files-root');
  if (!host) return;

  // The library components are light-on-dark here, as they are in the player.
  document.documentElement.classList.add('dark');
  // Inside the site's frame the page paints no background of its own — see the stylesheet.
  if (window.self !== window.top) document.documentElement.classList.add('is-framed');

  // The USER's own chrome preset, the same one the studio's dock, drawer and local-files panel
  // follow. Without it this page painted the design library's defaults while the site around it
  // painted the person's theme, and the seam between the frame and its host was visible. It reads
  // the same `/me/users/settings` the rest of the app does — the session cookie reaches the API
  // from here, since this origin and the site are same-site, so the framed page is the signed-in
  // viewer and not an anonymous one.
  attachStudioChromeTheme(document.documentElement);

  // Language first, so nothing renders in English and then swaps.
  await initI18n().catch(() => {});

  createRoot(host).render(
    <StrictMode>
      {/* The library's baked icon base is PRODUCTION herbarium. Without this provider a dev or
          staging build would ask a different origin for every icon. The app shell does the same at
          its own root, which is why the browser component does not carry one. */}
      <IconProvider baseUrl={getHerbariumBase() || undefined}>
        <LocalFilesBrowser />
      </IconProvider>
    </StrictMode>,
  );
}

void boot();
