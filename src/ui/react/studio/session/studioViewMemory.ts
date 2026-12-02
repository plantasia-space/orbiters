/**
 * @file src/ui/react/studio/session/studioViewMemory.ts
 * @description What the Studio remembers of how a person left it, in this browser: the dock's size
 * (one for every Orbiter), and per Orbiter the step it was on and whether the dock was hidden. It is
 * the person's view, not the Orbiter's: nothing of it is saved with the Orbiter, so co-editors and
 * play mode never see it and changing it never asks for a save. Storage that fails (private mode,
 * blocked site data) only means the Studio opens as it does the first time. A `?perf=` run neither
 * reads nor writes it, so its numbers don't depend on how this browser left the Studio.
 */
import { DOCK_MAX_SIZE, DOCK_MIN_SIZE } from 'plantasia.space-design/react/module-drawer';
import { isStudioStep, type StudioStepId } from '../shell/studioSteps';
import { PERF_BUILD, PERF_ON } from '../../../../perf/perf';
import { prefsBag } from '../../../../config/deviceStorage';

const SIZE_KEY = 'orbiters.studio.dockSize';
const VIEWS_KEY = 'orbiters.studio.views';
const ONE_GROUP_SEEN_KEY = 'orbiters.studio.oneGroupSeen';
const PHONE_NOTE_HIDDEN_KEY = 'orbiters.studio.phoneNoteHidden';
/** A benchmark measures the Studio's own defaults and leaves nothing behind. */
const kept = !(PERF_BUILD && PERF_ON);
/** Orbiters remembered at once; the one left longest ago is forgotten first. */
const MAX_VIEWS = 50;
/** A drag resizes the dock every frame: its size is written once it rests. */
const SIZE_WRITE_DELAY_MS = 300;

export interface RememberedView {
  step?: StudioStepId;
  dockOpen?: boolean;
}

interface ViewSnapshot {
  step: string;
  dockOpen: boolean;
  dockSize: number;
}

interface ViewStore {
  getSnapshot: () => ViewSnapshot;
  subscribe: (fn: () => void) => () => void;
}

function read(key: string): string | null {
  return kept ? prefsBag.getItem(key) : null;
}

function write(key: string, value: string): void {
  // Private mode or blocked storage: the Studio opens as the first time next time.
  if (kept) prefsBag.setItem(key, value);
}

function readViews(): Record<string, RememberedView> {
  try {
    const views = JSON.parse(read(VIEWS_KEY) ?? '{}');
    return views && typeof views === 'object' && !Array.isArray(views) ? views : {};
  } catch {
    return {};
  }
}

/** Whether the module picker's One group has been seen (it is then named just "One"). */
export const readOneGroupSeen = (): boolean => read(ONE_GROUP_SEEN_KEY) === '1';
export const markOneGroupSeen = (): void => write(ONE_GROUP_SEEN_KEY, '1');
/** "Don't show again" on the phone note: this device only. */
export const readPhoneNoteHidden = (): boolean => read(PHONE_NOTE_HIDDEN_KEY) === '1';
export const hidePhoneNote = (): void => write(PHONE_NOTE_HIDDEN_KEY, '1');

/** The dock size last left, inside the dock's range; null when none was. */
export function recalledDockSize(): number | null {
  const size = Number(read(SIZE_KEY));
  return Number.isFinite(size) && size >= DOCK_MIN_SIZE && size <= DOCK_MAX_SIZE ? size : null;
}

/** The step and dock state this Orbiter was left with; empty when it never was. */
export function recalledView(orbiterId: string): RememberedView {
  const view = readViews()[orbiterId];
  if (!view || typeof view !== 'object') return {};
  return {
    ...(typeof view.step === 'string' && isStudioStep(view.step) ? { step: view.step } : {}),
    ...(typeof view.dockOpen === 'boolean' ? { dockOpen: view.dockOpen } : {}),
  };
}

/**
 * Keep the view written as it changes: the size for every Orbiter, the step and dock state for the
 * one `orbiterId()` names (none: only the size). An Orbiter opened counts as used, so it is the last
 * one forgotten. Returns the unsubscribe.
 */
export function rememberStudioView(view: ViewStore, orbiterId: () => string | null): () => void {
  let last = view.getSnapshot();
  let lastId: string | null = null;
  let sizeTimer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = view.subscribe(() => {
    const next = view.getSnapshot();
    if (next.dockSize !== last.dockSize) {
      if (sizeTimer) clearTimeout(sizeTimer);
      sizeTimer = setTimeout(() => {
        sizeTimer = null;
        write(SIZE_KEY, String(view.getSnapshot().dockSize));
      }, SIZE_WRITE_DELAY_MS);
    }
    const id = orbiterId();
    if (id && (id !== lastId || next.step !== last.step || next.dockOpen !== last.dockOpen)) {
      const { [id]: _left, ...others } = readViews();
      // Most recent last, so trimming drops the Orbiters left longest ago.
      const recent = Object.entries(others).slice(-(MAX_VIEWS - 1));
      write(VIEWS_KEY, JSON.stringify(Object.fromEntries([...recent, [id, { step: next.step, dockOpen: next.dockOpen }]])));
    }
    last = next;
    lastId = id;
  });
  return () => {
    if (sizeTimer) clearTimeout(sizeTimer);
    unsubscribe();
  };
}
