/**
 * @file src/ui/react/regions/deckView.ts
 * @description What a deck's surfaces SHOW, apart from its values: the Playback tab, the piano roll's
 * Notes · Envelopes view and the lane it shows, the drum sequencer's pad function and the rest of its
 * view. Kept per voice and key, outside React, so a room peer's switch lands whether or not the surface
 * is open, and a late joiner's surface opens on the room's.
 *
 * In a room every key rides the keyed view mirror (`roomPanelBridge`): a switch on a deck everyone
 * watches switches it for everyone. One the room will not take (not your deck) does not happen here
 * either, so nobody shows a view the others do not. Outside a room it is simply the surface's own.
 */
import * as React from 'react';

import { notifyLocalView, registerViewMirror } from '../../../room/roomPanelBridge';

/** A kind of view: the key's first segment, and what a value of it may be. */
export interface DeckViewKind {
  kind: string;
  /** True for a value this kind knows; a peer's junk is refused before it is kept. */
  accepts(value: string): boolean;
}

const values = new Map<string, string>();
const listeners = new Set<() => void>();
const idOf = (voiceId: string | null, key: string) => `${voiceId ?? ''}\n${key}`;

/** A view key: the kind, then whatever tells two of it apart on one voice (a dimension, a slot). */
export const deckViewKey = (kind: DeckViewKind, ...parts: (string | null | undefined)[]): string =>
  [kind.kind, ...parts.map((part) => part ?? '')].join(':');

/** The value shown, or null while nobody has picked one (the surface's own default). */
export const deckViewOf = (voiceId: string | null, key: string): string | null => values.get(idOf(voiceId, key)) ?? null;

function land(voiceId: string | null, key: string, value: string): void {
  if (values.get(idOf(voiceId, key)) === value) return;
  values.set(idOf(voiceId, key), value);
  listeners.forEach((listener) => listener());
}

/** A local switch. False when the room refused it: the surface keeps showing what everyone sees. */
export function setDeckView(voiceId: string | null, key: string, value: string): boolean {
  if (voiceId && !notifyLocalView(voiceId, key, value)) return false;
  land(voiceId, key, value);
  return true;
}

/** Make a kind known to the room mirror: a peer's value of it lands here, checked first. */
export function defineDeckView(kind: string, accepts: (value: string) => boolean): DeckViewKind {
  const defined = { kind, accepts };
  registerViewMirror(
    kind,
    (voiceId: string, key: string, value: string) => {
      if (!accepts(value)) return false;
      land(voiceId, key, value);
      return true;
    },
    // The room let the voice go (a dealt card is a new voice): what it showed goes with it.
    (voiceId: string) => {
      const prefix = `${voiceId}\n${kind}`;
      let dropped = false;
      for (const id of values.keys()) if (id.startsWith(prefix)) dropped = values.delete(id) || dropped;
      if (dropped) listeners.forEach((listener) => listener());
    },
  );
  return defined;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** The value shown for a key, and the switch that changes it. */
export function useDeckView(voiceId: string | null, key: string): [string | null, (value: string) => boolean] {
  const value = React.useSyncExternalStore(subscribe, () => deckViewOf(voiceId, key), () => null);
  const set = React.useCallback((next: string) => setDeckView(voiceId, key, next), [voiceId, key]);
  return [value, set];
}
