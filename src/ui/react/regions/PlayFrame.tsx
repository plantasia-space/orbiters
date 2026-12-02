/**
 * @file src/ui/react/regions/PlayFrame.tsx
 * @description The play UI's root: the one box every region is laid out in.
 *
 * It measures itself (the tile in multi-Orbiter, the stage in the Studio, the window otherwise) and
 * writes the size classes on the root (`data-w` / `data-h`, `useStageSize`), and marks when an input
 * surface is on screen (`data-surface`). The CSS lays out the fixed places from those three alone:
 * the header, the readout, the knobs, the two rails and the surface's box, which takes what the
 * others leave. On a short box the knobs go compact, on a tiny one they fold to a one-line strip
 * (by the height class), so the surface keeps the room; no region measures its neighbours.
 *
 * The mixer (`data-mixer`) lives with whatever else is open as long as they don't meet. Nothing moves,
 * resizes for it. Where they meet, the last one opened wins: opening the mixer shows Jamming (which
 * never meets it) in place of the panel until it closes, without switching the panel itself, and a
 * readout screen under it hides in place (the others stay); opening a panel or the readout that lands
 * under it closes the mixer.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StageSizeProvider, useMeasuredStageSize } from './stageSize';
import { registerControlTooltips } from './useControlTooltips';
import { MixerJammingContext, useActivePanel } from './useActivePanel';
import { useInfoPanelStore } from './InfoPanelStoreContext';

/** How long the mixer, and what it covers or gives back, takes to fade (orbitersUI.css). */
export const MIXER_FADE_MS = 200;

/** A panel's own layers: they fade out before Jamming shows in their place. */
const PANEL_LAYERS = '.orbiters-react-ui__playback.is-active, .orbiters-react-ui__cosmic-stack';

/** The knobs: Jamming's own, so they count only while another panel makes them taller. */
const AXIS_COLUMN = '.orbiters-react-ui__axis-column';

/** What the open mixer may meet: the open panel's layers, the knobs a panel makes taller, the readout's. */
const MEETS_MIXER = [
  '.orbiters-react-ui__playback',
  '.orbiters-react-ui__cosmic-stack',
  AXIS_COLUMN,
  '.orbiters-react-ui__info-panel',
  '.orbiters-react-ui__monitor-column',
].join(', ');

/** Of those, the readout's own layers; the rest are the panel's. */
const INFO_LAYERS = '.orbiters-react-ui__info-panel, .orbiters-react-ui__monitor-column';

/** The box what these elements draw takes, without their padding; null when they draw nothing. */
function drawnBox(parts: Iterable<Element>): DOMRect | null {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const el of parts) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  return right > left ? new DOMRect(left, top, right - left, bottom - top) : null;
}

/** A readout column is as wide as its third of the frame; what it shows is its contents. */
const layerBox = (el: Element): DOMRect | null => (el.matches(INFO_LAYERS) ? drawnBox(el.children) : el.getBoundingClientRect());

const meets = (a: DOMRect, b: DOMRect | null): b is DOMRect =>
  !!b && a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0
  && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const MixerOpenContext = createContext<[boolean, (open: boolean) => void] | null>(null);

/** The mixer's open state, owned by the frame (it makes room for it); outside a frame, its own. */
export function useMixerOpen(): [boolean, (open: boolean) => void] {
  const own = useState(false);
  return useContext(MixerOpenContext) ?? own;
}

export function PlayFrame({ children }: { children: ReactNode }) {
  // Held in state, not a ref object: the root can mount after its owner (inside the Studio's
  // Suspense), and the measure follows the element itself.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  // The root also registers its controls with the control-tooltip system, so hovering a button or a
  // knob shows what it is.
  const attach = useCallback((el: HTMLDivElement | null) => {
    if (!el) return undefined;
    setRoot(el);
    const stopTooltips = registerControlTooltips(el);
    return () => {
      stopTooltips();
      setRoot(null);
    };
  }, []);
  const size = useMeasuredStageSize(root);
  const panel = useActivePanel();
  const [mixerOpen, setMixer] = useState(false);
  // The open mixer met the panel: the screen shows Jamming until the mixer closes or a panel is picked.
  const [asJamming, setAsJamming] = useState(false);
  const surface = panel?.action === 'playback' && !asJamming;
  // Which was opened last: the mixer, or a panel or the readout. It wins where they meet.
  const last = useRef<'mixer' | 'other'>('mixer');
  const openMixer = useCallback((open: boolean) => {
    if (open) last.current = 'mixer';
    else setAsJamming(false);
    setMixer(open);
  }, []);
  const mixer = useMemo<[boolean, (open: boolean) => void]>(() => [mixerOpen, openMixer], [mixerOpen, openMixer]);
  const panelSeen = useRef(panel?.id);
  // The panel's layers fading out before Jamming shows (data-leaving).
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const info = useInfoPanelStore();
  const [infoMode, setInfoMode] = useState(() => info.getMode());
  useEffect(() => info.subscribe(() => {
    const now = info.getMode();
    if (now) last.current = 'other';
    setInfoMode(now);
  }), [info]);
  useLayoutEffect(() => {
    if (panel?.id !== panelSeen.current) {
      // A panel picked: it is what shows now. Jamming opens nothing: it never meets the mixer.
      setAsJamming(false);
      if (panel && panel.action !== 'jamming') last.current = 'other';
      panelSeen.current = panel?.id;
    }
    if (!root || !mixerOpen) return undefined;
    const jamming = asJamming || panel?.action === 'jamming';
    // Measured again whenever any of them changes: showing Jamming moves the readout's screens.
    const observer = new ResizeObserver(() => fit());
    const fit = () => {
      const faders = drawnBox(root.querySelectorAll('.orbiters-mixer__column > *'));
      if (!faders) return;
      const layers = [...root.querySelectorAll(MEETS_MIXER)].filter((el) => !(jamming && el.matches(AXIS_COLUMN)));
      layers.forEach((el) => observer.observe(el));
      const met = layers.filter((el) => meets(faders, layerBox(el)));
      // Opened after the mixer: only what lands under it now closes it, not a screen it already hides.
      if (last.current !== 'mixer') {
        if (met.some((el) => !el.hasAttribute('data-under-mixer'))) openMixer(false);
        return;
      }
      root.querySelectorAll(INFO_LAYERS).forEach((el) => el.toggleAttribute('data-under-mixer', met.includes(el)));
      if (leaving.current || !met.some((el) => !el.matches(INFO_LAYERS))) return;
      const fading = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (fading) root.querySelectorAll(PANEL_LAYERS).forEach((el) => el.setAttribute('data-leaving', ''));
      leaving.current = setTimeout(() => {
        leaving.current = null;
        setAsJamming(true);
      }, fading ? MIXER_FADE_MS : 0);
    };
    fit();
    observer.observe(root);
    // What mounts after showing Jamming lands a frame later.
    const frame = requestAnimationFrame(() => requestAnimationFrame(fit));
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [root, mixerOpen, panel, asJamming, infoMode, openMixer]);
  // Closed, nothing stays hidden; shown as Jamming, nothing is still leaving.
  useLayoutEffect(() => {
    if (mixerOpen && !asJamming) return;
    if (!mixerOpen && leaving.current) {
      clearTimeout(leaving.current);
      leaving.current = null;
    }
    root?.querySelectorAll(mixerOpen ? '[data-leaving]' : '[data-under-mixer], [data-leaving]').forEach((el) => {
      el.removeAttribute('data-under-mixer');
      el.removeAttribute('data-leaving');
    });
  }, [root, mixerOpen, asJamming]);
  return (
    <div
      className="orbiters-react-ui"
      data-ui-react-region="root"
      data-w={size.w}
      data-h={size.h}
      data-surface={surface || undefined}
      data-mixer={mixerOpen || undefined}
      ref={attach}
    >
      <MixerOpenContext.Provider value={mixer}>
        <MixerJammingContext.Provider value={asJamming}>
          <StageSizeProvider value={size}>{children}</StageSizeProvider>
        </MixerJammingContext.Provider>
      </MixerOpenContext.Provider>
    </div>
  );
}
