/**
 * @file src/ui/react/studio/mappings/mapMode.ts
 * @description The Studio's map mode: one switch for the whole Mappings device (its header's Map),
 * and, per body and dimension, which axis or toggle is picked. While it is on, the Orbiter's own
 * knobs and toggles on the stage are the selectors (as MIDI map mode makes every control a target):
 * a touch picks one, and the modules' controls then offer themselves to it. Off, the device keeps
 * showing the last one picked.
 *
 * It is one mode or the other with MIDI learn: arming Map leaves MIDI learn, and MIDI learn (its M
 * key, its header button) disarms Map. Shift+M is Map's key while the device is on screen; M stays
 * MIDI learn's.
 *
 * Whether it is LIVE for a body and dimension is map mode's to say, not the stage's or a card's: the
 * Mappings device registers where it is on screen (`useMapDevice`), and Map holds only there and only
 * while that dimension is on. The stage and the cards just ask (`live`, `axis`, `toggle`).
 *
 * View state, never saved: it lives in the session's view so the device (ModulesDock) and the stage
 * (StageControls → XYZControls) read the same pick.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { tutorialSignal } from '../../../../utils/tutorialSignal';
import type { AxisKey } from '../../../../audio/modules/axisMapping';
import { onShortcut } from '../../../../input/KeyboardController';
import type { BodyKey, DimensionId } from '../rack/stageRack';

/**
 * Map mode's colour, everywhere it shows: the picked control on the stage, the modules' map badges,
 * the armed Map. Red, so mapping an axis never reads as MIDI learn (green) or a selection (blue).
 * The theme's own red (`--destructive`, resolved where it is used, so the dark drawer gets the dark
 * one); `--orb-map-pick` overrides it. orbitersUI.css writes the same expression.
 */
export const MAP_ACCENT = 'var(--orb-map-pick, var(--destructive, #ff3b4a))';

/** What the device's list shows: an axis's mappings, or a toggle's switches. */
export type MapKind = 'axis' | 'toggle';

/** The picked axis and toggle of one dimension, and which of the two the list shows. */
export type MapPick = { kind: MapKind; axis: AxisKey; toggle: AxisKey };

export type MapModeView = {
  /** The device's Map is on: the stage's knobs and toggles pick, the modules' controls offer themselves. */
  armed: boolean;
  /** Per `body.dimension`. */
  picks: Readonly<Record<string, MapPick>>;
};

/** The Mappings devices on screen, by mount: the `body.dimension` each shows, and whether that dimension is on. */
export type MapDevices = Readonly<Record<string, { at: string; on: boolean }>>;

export const MAP_MODE_AT_REST: MapModeView = Object.freeze({ armed: false, picks: Object.freeze({}) });
export const NO_MAP_DEVICES: MapDevices = Object.freeze({});
const PICK_AT_REST: MapPick = Object.freeze({ kind: 'axis', axis: 'x', toggle: 'x' });

/** The slice of the session this needs (its view store). */
type ViewStore = {
  subscribe(listener: () => void): () => void;
  getSnapshot(): { mapMode?: MapModeView; mapDevices?: MapDevices };
  patch(next: { mapMode: MapModeView } | { mapDevices: MapDevices }): void;
};

const keyOf = (body: BodyKey, dimension: DimensionId) => `${body}.${dimension}`;

/**
 * Map mode for the picked body and dimension: whether it is on, whether it is live, what is picked, and
 * the two ways to change it. Picking an axis or a toggle shows its list; it does not switch map mode on or
 * off.
 *
 * `live`: Map is on, a Mappings device shows this dimension, and the dimension is on: the stage picks and
 * the controls offer themselves. `axis` / `toggle`: the one the controls offer themselves to, or null.
 */
export function useMapMode(session: { view: ViewStore }, body: BodyKey, dimension: DimensionId) {
  // Only the two fields read here: the rest of the view (the autosave status) must not redraw a device.
  const mode = useSyncExternalStore(session.view.subscribe, () => session.view.getSnapshot().mapMode) ?? MAP_MODE_AT_REST;
  const mapDevices = useSyncExternalStore(session.view.subscribe, () => session.view.getSnapshot().mapDevices);
  const key = keyOf(body, dimension);
  const pick = mode.picks[key] ?? PICK_AT_REST;
  const live = mode.armed && Object.values(mapDevices ?? NO_MAP_DEVICES).some((device) => device.at === key && device.on);
  const setArmed = useCallback((armed: boolean) => {
    const current = session.view.getSnapshot().mapMode ?? MAP_MODE_AT_REST;
    session.view.patch({ mapMode: { ...current, armed } });
    if (armed) tutorialSignal('orbiter-map-on');
  }, [session]);
  /** Pick an axis (`axis`) or a toggle (`toggle`): the list shows it. */
  const select = useCallback((kind: MapKind, axis: AxisKey) => {
    const current = session.view.getSnapshot().mapMode ?? MAP_MODE_AT_REST;
    const was = current.picks[key] ?? PICK_AT_REST;
    const next = { ...was, kind, ...(kind === 'axis' ? { axis } : { toggle: axis }) };
    session.view.patch({ mapMode: { ...current, picks: { ...current.picks, [key]: next } } });
  }, [session, key]);
  return {
    armed: mode.armed,
    live,
    axis: live && pick.kind === 'axis' ? pick.axis : null,
    toggle: live && pick.kind === 'toggle' ? pick.toggle : null,
    pick,
    setArmed,
    select,
  };
}

/**
 * The Mappings device is on screen showing this body and dimension, as long as it is mounted (`on`: the
 * dimension is on). Registered before paint, so a card never draws a frame without its badges.
 */
export function useMapDevice(session: { view: ViewStore }, body: BodyKey, dimension: DimensionId, on: boolean) {
  const id = useId();
  useLayoutEffect(() => {
    const devices = session.view.getSnapshot().mapDevices ?? NO_MAP_DEVICES;
    session.view.patch({ mapDevices: { ...devices, [id]: { at: keyOf(body, dimension), on } } });
  }, [session, id, body, dimension, on]);
  useLayoutEffect(() => () => {
    const { [id]: _gone, ...devices } = session.view.getSnapshot().mapDevices ?? NO_MAP_DEVICES;
    session.view.patch({ mapDevices: devices });
  }, [session, id]);
}

/** MIDI learn marks the page with this class while it is on (MidiLearnUiController). */
const MIDI_LEARN_CLASS = 'midi-learn-mode';

export const isMidiLearnOn = () => typeof document !== 'undefined' && document.body.classList.contains(MIDI_LEARN_CLASS);

/**
 * While the Mappings device is mounted: Shift+M toggles its Map while `enabled` (its Map button is not
 * inert), and MIDI learn turning on disarms Map. The key is the Studio catalogue's, which wins it over
 * play's M (MIDI learn, which would take Shift+M too) — held down as well, so a repeat never reaches
 * MIDI learn and disarms Map.
 */
export function useMapModeKeys(armed: boolean, setArmed: (armed: boolean) => void, enabled: boolean) {
  const latest = useRef({ armed, setArmed, enabled });
  latest.current = { armed, setArmed, enabled };
  useEffect(() => {
    const release = onShortcut('orbiters.studio.map', () => {
      if (latest.current.enabled) latest.current.setArmed(!latest.current.armed);
    });
    // Also on mount: MIDI learn may have come on while the device was off screen.
    const yieldToMidi = () => {
      if (isMidiLearnOn() && latest.current.armed) latest.current.setArmed(false);
    };
    yieldToMidi();
    const observer = new MutationObserver(yieldToMidi);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => {
      release();
      observer.disconnect();
    };
  }, []);
}
