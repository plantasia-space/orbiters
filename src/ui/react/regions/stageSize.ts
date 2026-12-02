/**
 * @file src/ui/react/regions/stageSize.ts
 * @description The play UI's size, measured against its OWN box (the tile), not the window.
 *
 * One measure feeds every layout decision in play: the box is the nearest `container-type` ancestor of
 * the play root (single play: `#orbiters-react-ui-root`; a Studio: its `.orb-studio__stage`; multi:
 * each `.multi-orbiter-cell`), the same box the CSS container queries resolve against, so the discrete
 * classes and the continuous `cq` sizing always agree. Each multi-Orbiter tile gets its own.
 *
 * - `w` / `h`: the size classes. PlayFrame writes them on the root (`data-w` / `data-h`) for the CSS;
 *   regions read them with `useStageSize`. Never `innerWidth`, never a second breakpoint.
 * - `navCollapsed`: the header's own menu collapse at the shared nav breakpoint (`breakpoints.ts`, the
 *   same function `viewport.ts` feeds from the window). The header and its menus only.
 */
import {
  createContext,
  createElement,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  computeNavViewportState,
  isMobileState,
} from '../../../config/breakpoints';

/** The box's width class: `wide` ≥ 1100 px, `medium` 560–1099, `narrow` < 560 (a phone held upright). */
export type StageWidth = 'wide' | 'medium' | 'narrow';
/** The box's height class: `tall` ≥ 640 px, `short` 420–639, `tiny` < 420 (a phone on its side, a small tile). */
export type StageHeight = 'tall' | 'short' | 'tiny';

export interface StageSize {
  w: StageWidth;
  h: StageHeight;
  /** Wide enough (≥ 900 px) for the sequencers' (Steps, Drums) expanded layout; below, their touch one. */
  seqExpanded: boolean;
  /** Below the shared nav breakpoint: the header folds its menus. The header and its menus only. */
  navCollapsed: boolean;
}

/** The size classes of a box (px). One place: tune the numbers here, nowhere else. */
export function stageSize(width: number, height: number): StageSize {
  return {
    w: width >= 1100 ? 'wide' : width >= 560 ? 'medium' : 'narrow',
    h: height >= 640 ? 'tall' : height >= 420 ? 'short' : 'tiny',
    seqExpanded: width >= 900,
    navCollapsed: isMobileState(computeNavViewportState(width, height)),
  };
}

const same = (a: StageSize, b: StageSize) =>
  a.w === b.w && a.h === b.h && a.seqExpanded === b.seqExpanded && a.navCollapsed === b.navCollapsed;

/**
 * The box to measure: the nearest `container-type` ancestor, falling back to the root itself. A
 * browser without container queries reports `containerType` as undefined or '' (not a container).
 */
function findMeasuredBox(from: HTMLElement): HTMLElement {
  let el: HTMLElement | null = from;
  while (el) {
    const containerType = getComputedStyle(el).containerType;
    if (containerType && containerType !== 'normal') return el;
    el = el.parentElement;
  }
  return from;
}

// Before a root mounts (and for anything rendered outside one): the window's. SSR-safe.
const DEFAULT_SIZE = stageSize(
  typeof window !== 'undefined' ? window.innerWidth : 1280,
  typeof window !== 'undefined' ? window.innerHeight : 800,
);

const StageSizeContext = createContext<StageSize>(DEFAULT_SIZE);

/**
 * Measures `target`'s box with a `ResizeObserver`. Takes the element itself, not a ref object: the
 * root can mount after its owner (inside the Studio's Suspense), and a ref object would give the
 * effect nothing to re-run on. `useLayoutEffect` lands the first measure before paint, so a tile
 * commits its classes on the first frame.
 */
export function useMeasuredStageSize(target: HTMLElement | null): StageSize {
  const [size, setSize] = useState<StageSize>(DEFAULT_SIZE);
  useLayoutEffect(() => {
    if (!target) return;
    const el = findMeasuredBox(target);
    const measure = () => {
      const rect = el.getBoundingClientRect();
      // A box not yet laid out (either axis zero) would misreport as tiny: keep the last real size.
      if (rect.width <= 0 || rect.height <= 0) return;
      setSize((prev) => {
        const next = stageSize(rect.width, rect.height);
        return same(prev, next) ? prev : next;
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [target]);
  return size;
}

export function StageSizeProvider({ value, children }: { value: StageSize; children: ReactNode }) {
  return createElement(StageSizeContext.Provider, { value }, children);
}

/** The stage's size (the tile in multi-Orbiter, the stage in the Studio, the window otherwise). */
export function useStageSize(): StageSize {
  return useContext(StageSizeContext);
}
