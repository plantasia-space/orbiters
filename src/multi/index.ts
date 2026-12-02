/**
 * @file src/multi/index.ts
 * @description Public package entry for the multi-voice runtime (`orbiters/multi`). A host app
 * imports this to run ONE shared realm — one AudioContext + one WebGLRenderer/canvas/render loop —
 * and render N orbiter voices into DOM cells the host owns (e.g. feed cards as compositor cells).
 *
 * This module is the package's ONLY public boundary: hosts import `orbiters/multi`, never deep
 * paths into `src/`. The deployed orbiters app composes these same modules directly (Main.ts), so
 * there is no fork and the single-orbiter path is untouched.
 *
 * Host contract:
 * - Client-only: dynamic-import this module in the browser. Importing evaluates the full app
 *   graph, so the host bundler must transpile this package's raw ESM/TS/JSX + CSS imports
 *   (Next: `transpilePackages`).
 * - Await `initI18n()` once before the first voice mounts chrome. It also reads the host's client
 *   config (the private-media address the voices build track audio from), as the app page does at
 *   boot; a slow or missing answer leaves today's API addresses in place.
 * - Config is injected via the same host globals the app page uses — `window.API_BASE`,
 *   `window.API_VERSION` (httpClient.ts) and the CDN globals (utils/cdnAssets.ts). No Vite env
 *   is required outside this repo's own build.
 * - Styles: React chrome carries its own CSS imports (design-lib styles + region sheets). The
 *   app's page-global stylesheet (src/css/style.css — html/body backgrounds, resets) is
 *   deliberately NOT imported here: a host owns its own page.
 * - Fonts are NO LONGER a host obligation. They ship in `plantasia.space-design`, so a host that
 *   imports `plantasia.space-design/styles/fonts.css` (as every Plantasia app does) has a real
 *   face behind every family the token contract can name, and fetches nothing from a third-party
 *   font host. A host that imports neither that stylesheet nor faces of its own gets system
 *   fallbacks — not a broken request, just the wrong typeface.
 * - The KTX2 transcoder IS still a host obligation and resolves against the HOST origin: serve
 *   `/basis/…` (the shared world loader hardcodes `setTranscoderPath('/basis/')`).
 */
export { createMultiOrbiterApp, MAX_CONCURRENT_VOICE_BOOTS } from './createMultiOrbiterApp';
export { createViewportCompositor } from './renderHost';
export { applyHostPerformanceMode } from '../config/performanceMode';
export { makeOrbiterVoiceSession, VOICE_LOAD_TIMEOUT_MS } from './makeOrbiterVoiceSession';
export { makeAudioVoiceSession } from './makeAudioVoiceSession';
export { voiceRegistry } from '../voice/VoiceRegistry';
import { initI18n as initAppI18n } from '../i18n/index';
import { loadClientConfig } from '../api/clientConfig';

/** The host's one await before the first voice: copy, and the client config (private-media address, platform defaults). */
export async function initI18n(): Promise<unknown> {
  const [i18n] = await Promise.all([initAppI18n(), loadClientConfig()]);
  return i18n;
}
