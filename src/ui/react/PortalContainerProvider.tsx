/**
 * PortalContainerProvider + usePortalContainer.
 *
 * Where the play UI's floating surfaces render through a Radix PORTAL (the numeric keypad, the
 * interaction/sensors menu and dialog, header menus, tooltips). Floating surfaces are shell, not the
 * Orbiter's look: they take the theme of the page they open on, like every menu and dialog on the
 * platform (root's in its feed; on the app's own page, play or Studio, the user's chrome theme through
 * the bridge in orbitersUI.css). So the container imposes no palette of its own.
 * It carries THIS voice's look tokens (`--color1/2/3`, `--orbiters-font-family`) only for the few
 * portalled surfaces that are the Orbiter's content (the kit Playback drawer reads `--color1/3`), plus
 * `.orbiters-portal-scope`, which is how orbitersUI.css finds it.
 *
 * Body-level (not inside the cell) on purpose: the feed card cell is `overflow:hidden` and a
 * container-query root, so portaling into it would clip a fixed dialog and re-anchor it to the
 * tiny card. A plain body-level div is visually inert (it has no box) and lets fixed dialogs
 * center on the viewport exactly as before, while still carrying the orbiter theme.
 *
 * …EXCEPT while that cell is fullscreen, which is the one case where body-level is wrong. Fullscreen
 * is taken on the CELL (see `headerActions.ts`), and a browser paints ONLY the fullscreen element's
 * subtree — everything else in the document sits behind the `::backdrop`. So the body-level
 * container kept rendering perfectly and invisibly: tap a value box in a fullscreen cell and the
 * keypad never showed up (same for the menus, tooltips and dialogs). The container therefore FOLLOWS
 * the fullscreen element, and that decision lives here — one owner — instead of each surface
 * re-deciding where it may render. Inside a fullscreen cell the two constraints stop fighting: the
 * cell IS the viewport then, so its `overflow:hidden` clips nothing and its size-container box (which
 * is also the containing block for fixed children) is exactly the screen.
 *
 * Tokens are copied from the voice's themeRoot on `orbiters:design-updated` — the same event
 * the look runtime fires and that `useOrbiterColors` already listens to —
 * so the container tracks live theme edits with one listener and no polling.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useEngine } from './engine/EngineContext';
import { attachStudioChromeTheme } from '../studioChromeTheme';
import { floatsWearUserTheme } from '../floatsTheme';

const PortalContainerContext = createContext<HTMLElement | null>(null);

/** The per-voice, orbiter-themed element to portal chrome into. Null before the container mounts
 *  (first render / SSR) — callers pass `container ?? undefined` so Radix falls back to `<body>`. */
export function usePortalContainer(): HTMLElement | null {
  return useContext(PortalContainerContext);
}

/** The orbiter design tokens the portalled chrome needs. `--color1/2/3` drive the bridge's brand
 *  aliases; the font drives `--font-sans`. Neutral surface tokens (`--popover` …) come
 *  from the `.dark` class on the container, not from here. */
const TOKEN_VARS = [
  '--color1',
  '--color2',
  '--color3',
  '--orbiters-font-family',
  '--font-sans',
] as const;

/** The element whose computed design tokens are THIS voice's: the voice's React host (which inherits
 *  its cell's vars in the multi/feed realm), or `documentElement` for single-orbiter. Mirrors
 *  `resolveColorRoot` in react/parameters — the tile host is the per-voice theme root. */
function resolveThemeRoot(voiceId: string | null): Element | null {
  if (typeof document === 'undefined') return null;
  if (voiceId) {
    const host = document.getElementById(`orbiters-react-ui-root-${voiceId}`);
    if (host) return host;
  }
  return document.documentElement;
}

/** Where the container must live RIGHT NOW: the fullscreen element when THIS voice is the one
 *  filling the screen, `<body>` otherwise (the default, and every non-fullscreen case).
 *  `fs.contains(document.body)` means the whole page went fullscreen (`documentElement`, what
 *  single-orbiter does) — body is already inside the painted subtree, so nothing moves. */
function resolvePortalParent(voiceId: string | null): HTMLElement {
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  const fs = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
  if (!(fs instanceof HTMLElement) || fs.contains(document.body)) return document.body;
  const themeRoot = resolveThemeRoot(voiceId);
  return themeRoot && fs.contains(themeRoot) ? fs : document.body;
}

export function PortalContainerProvider({ children }: { children: ReactNode }) {
  const { voiceId } = useEngine();
  const [container, setContainer] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const el = document.createElement('div');
    // `.orbiters-portal-scope` names it for orbitersUI.css; no palette class, so what floats takes
    // the page's theme. Kept visually inert —
    // no size, position, transform or containment — so it doesn't affect layout and fixed children
    // resolve against the viewport (inside a fullscreen cell they resolve against that cell's box,
    // which is the screen).
    el.className = 'orbiters-portal-scope';
    if (voiceId) el.dataset.voiceId = voiceId;

    // Home the container where it can actually be SEEN, now and on every fullscreen transition.
    // Moving the element keeps its identity, so anything React has already portalled into it comes
    // along untouched — an open keypad survives the move rather than remounting.
    const rehome = () => {
      const parent = resolvePortalParent(voiceId);
      if (el.parentElement !== parent) parent.appendChild(el);
    };
    rehome();
    document.addEventListener('fullscreenchange', rehome);
    document.addEventListener('webkitfullscreenchange', rehome);

    // Copy the voice's design tokens onto the container (deterministic set-or-remove, so a voice
    // that defines no Color C falls back to the lib default instead of a stale value).
    const syncTokens = () => {
      const root = resolveThemeRoot(voiceId);
      if (!root) return;
      const cs = getComputedStyle(root);
      for (const name of TOKEN_VARS) {
        const value = cs.getPropertyValue(name).trim();
        if (value) el.style.setProperty(name, value);
        else el.style.removeProperty(name);
      }
    };
    syncTokens();
    // The app's own page has no theme of its own for what floats: the user's, as in the Studio.
    const detachTheme = floatsWearUserTheme() ? attachStudioChromeTheme(el) : null;
    // Tokens load async (after track data) and change on dimension/theme edits — re-copy then.
    document.addEventListener('orbiters:design-updated', syncTokens);
    setContainer(el);

    return () => {
      detachTheme?.();
      document.removeEventListener('orbiters:design-updated', syncTokens);
      document.removeEventListener('fullscreenchange', rehome);
      document.removeEventListener('webkitfullscreenchange', rehome);
      el.remove();
      setContainer((current) => (current === el ? null : current));
    };
  }, [voiceId]);

  return <PortalContainerContext.Provider value={container}>{children}</PortalContainerContext.Provider>;
}
