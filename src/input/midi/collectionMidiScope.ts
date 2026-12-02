/**
 * @file src/input/midi/collectionMidiScope.ts
 * @description Where a collection's stage controls save their MIDI mappings — on the COLLECTION
 * (per stage, whatever is loaded in it) or on the ORBITER (travelling with what is loaded) — as the
 * MIDI learn header reads it.
 *
 * The choice is owned by the collection app (`createCollectionApp`), which stores it with the
 * mappings and tells the MIDI controller. This module is only the bridge to the header: every tile
 * renders its own header from a separate React root, so they read one module-level value instead of
 * a prop threaded through each root. Nothing is offered (`null`) outside a real collection.
 */

export type CollectionMidiScope = 'collection' | 'orbiter';

export interface CollectionMidiScopeOffer {
  scope: CollectionMidiScope;
  /** Set the scope. The owner saves it and re-keys the live controls. */
  choose: (scope: CollectionMidiScope) => void;
}

let offer: CollectionMidiScopeOffer | null = null;
const listeners = new Set<() => void>();

/** What the header shows: the current scope and how to change it, or null where there is no choice. */
export function getCollectionMidiScope(): CollectionMidiScopeOffer | null {
  return offer;
}

/** The collection app publishes the choice (and `null` when it goes away). */
export function setCollectionMidiScope(next: CollectionMidiScopeOffer | null): void {
  offer = next;
  listeners.forEach((listener) => listener());
}

export function subscribeCollectionMidiScope(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
