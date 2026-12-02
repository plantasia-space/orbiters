/**
 * @file src/ui/react/regions/latentSpots.ts
 * @description A Latent Generator's Spots: sixteen places in its space (X, Y, Z) to come back to, as
 * many as a sequencer's patterns, kept and recalled as its patterns are. A tap on a stored Spot goes back there; Store, then a
 * pad, keeps where the point is in that pad (Ctrl or ⌘ + a pad keeps it at once); Clear empties the
 * one picked last. The surface's strip and the screen's corner tiles read one state per slot.
 *
 * Spots are play state: kept for the session here, by the same key as a step sequencer's surface
 * (`stepsUiKey`), never in the rack.
 */
import * as React from 'react';

/** The module whose Spots these are (the play monitor feeds them to its screen). */
export const LATENT_GENERATOR_ID = 'ps.latentGenerator';

export const SPOT_COUNT = 16;
/** How long Store waits for a pad ("Store, then a pad"), as a pattern's Store does. */
const STORE_ARMED_MS = 4000;

import type { Place as Spot } from '../../../audio/modules/midi-effects/latentGenerator/v1/place';

export type { Spot };
export { spotAt } from '../../../audio/modules/midi-effects/latentGenerator/v1/place';

export interface SpotsState {
  spots: readonly (Spot | null)[];
  /** Store is waiting for a pad. */
  storing: boolean;
  /** The pad picked last (Clear's), or null. */
  picked: number | null;
}

const EMPTY: SpotsState = { spots: Array(SPOT_COUNT).fill(null), storing: false, picked: null };
const states = new Map<string, SpotsState>();
const listeners = new Map<string, Set<() => void>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

const read = (key: string): SpotsState => states.get(key) ?? EMPTY;
function set(key: string, next: SpotsState) {
  states.set(key, next);
  listeners.get(key)?.forEach((listener) => listener());
}

/** The slot's Spots as they stand (for a read at a press, outside React). */
export const latentSpotsOf = (key: string): SpotsState => read(key);

/** The slot's Spots, re-read when they change. */
export function useLatentSpots(key: string): SpotsState {
  const subscribe = React.useCallback((listener: () => void) => {
    const set = listeners.get(key) ?? new Set();
    set.add(listener);
    listeners.set(key, set);
    return () => { set.delete(listener); };
  }, [key]);
  return React.useSyncExternalStore(subscribe, () => read(key), () => EMPTY);
}

/** Store: the next pad tapped keeps the place (for a few seconds); tapped again, it stops waiting. */
export function armSpotStore(key: string): void {
  clearTimeout(timers.get(key));
  const storing = !read(key).storing;
  set(key, { ...read(key), storing });
  if (storing) timers.set(key, setTimeout(() => set(key, { ...read(key), storing: false }), STORE_ARMED_MS));
}

/**
 * A pad tapped: with Store waiting (or `store`, Ctrl or ⌘ held), it keeps `here`; otherwise a stored
 * Spot is where to go, returned. An empty pad, not storing, does nothing.
 */
export function pickSpot(key: string, index: number, here: Spot, store: boolean): Spot | null {
  const state = read(key);
  if (store || state.storing) {
    clearTimeout(timers.get(key));
    set(key, { spots: state.spots.map((s, i) => (i === index ? { ...here } : s)), storing: false, picked: index });
    return null;
  }
  const spot = state.spots[index];
  if (spot) set(key, { ...state, picked: index });
  return spot;
}

/** Empties the pad picked last. */
export function clearSpot(key: string): void {
  const state = read(key);
  if (state.picked === null) return;
  set(key, { ...state, spots: state.spots.map((s, i) => (i === state.picked ? null : s)) });
}
