/**
 * @file src/ui/react/regions/stepsUi.ts
 * @description What a step sequencer's surface keeps for itself, per slot: this client's, never saved
 * (what it does to the patterns is). Which of its two modes shows (Notes or Patterns), the pad picked
 * last, Store waiting for a pad, what Copy took, and one level of Undo. The surface and the module's
 * screen read the same, so the screen follows the surface's switch.
 *
 * The mode alone is shared in a room: it is what the deck SHOWS, so everyone watching sees
 * the same, through the room's keyed view mirror. The rest is one hand's working state.
 */
import type { LaunchClock } from '../../../audio/modules/midi-effects/stepSequencer/v1/launch';
import * as React from 'react';

import { notifyLocalView, registerViewMirror } from '../../../room/roomPanelBridge';
import type { ParamValues } from '../../../rack/types';
import type { StepPattern, StepPatterns } from '../../../rack/stepPatterns';

export type StepsView = 'notes' | 'patterns';

export interface StepsUi {
  view: StepsView;
  /** The pad picked last (1 … 16), or null: the playing one. */
  selected: number | null;
  /** Store was pressed: the next pad tapped keeps what plays, until this time (performance.now()). */
  storeUntil: number;
  /** What Copy took. */
  clip: StepPattern | null;
  /** What the last Store, Paste, Clear, Apply or Mutate replaced: the set, and the playing values. */
  /** What Undo brings back, and the pattern that played when it was kept. */
  undo: { playing: number; patterns: StepPatterns; params: ParamValues } | null;
}

const NEW: StepsUi = Object.freeze({ view: 'notes', selected: null, storeUntil: 0, clip: null, undo: null });
const states = new Map<string, StepsUi>();
const listeners = new Set<() => void>();

/** Where each key points, so a mode switch can name its voice and slot on the room's mirror. */
const owners = new Map<string, { voiceId: string; dimensionId: string; slotId: string }>();

/** A slot's key: slot ids repeat across Orbiters and dimensions. */
export function stepsUiKey(voiceId: string | null | undefined, dimensionId: string | undefined, slotId: string): string {
  const key = frameStepsUiKey(voiceId ?? '', dimensionId, slotId);
  if (voiceId && !owners.has(key)) owners.set(key, { voiceId, dimensionId: dimensionId ?? '', slotId });
  return key;
}

/** A slot's key under a module frame's own key rather than a voice: never a deck, so never shared. */
export const frameStepsUiKey = (frame: string, dimensionId: string | undefined, slotId: string): string =>
  `${frame}:${dimensionId ?? ''}:${slotId}`;

/** The room mirror's key for a slot's mode: the voice is the mirror's own, the slot id goes last. */
const VIEW_KIND = 'steps-view';
const viewKey = (dimensionId: string, slotId: string) => `${VIEW_KIND}:${dimensionId}:${slotId}`;

export const stepsUiOf = (key: string): StepsUi => states.get(key) ?? NEW;

export function setStepsUi(key: string, patch: Partial<StepsUi>): void {
  const was = stepsUiOf(key);
  if ((Object.keys(patch) as (keyof StepsUi)[]).every((field) => was[field] === patch[field])) return;
  // A mode switch on a deck the room will not let this client switch does not happen here either.
  const owner = patch.view !== undefined && patch.view !== was.view ? owners.get(key) : undefined;
  if (owner && !notifyLocalView(owner.voiceId, viewKey(owner.dimensionId, owner.slotId), patch.view as StepsView)) return;
  states.set(key, { ...was, ...patch });
  listeners.forEach((listener) => listener());
}

// A peer's switch lands here whether or not a surface is open, so it opens on the room's mode.
registerViewMirror(
  VIEW_KIND,
  (voiceId, key, value) => {
    const rest = key.slice(VIEW_KIND.length + 1);
    const cut = rest.lastIndexOf(':');
    if ((value !== 'notes' && value !== 'patterns') || cut < 0) return false;
    setStepsUi(stepsUiKey(voiceId, rest.slice(0, cut), rest.slice(cut + 1)), { view: value });
    return true;
  },
  // The room let go of the voice: drop its index, never what its surface shows (the surface may stay
  // mounted after leaving the room; a key used again re-indexes itself).
  (voiceId) => {
    for (const [key, owner] of owners) if (owner.voiceId === voiceId) owners.delete(key);
  },
);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/**
 * A slot's pick, as a mounted editor of it makes it (the surface's, the module panel's): a tap on the
 * module's screen goes through the same one, so Store waiting for a pad, the pad picked last and
 * Shift all hold there too. The screen hands its own reading of the transport along: the editor that
 * hears the tap may have none (the panel's). The editor mounted last answers; none while none is.
 */
type StepsPick = (n: number, clock?: LaunchClock | null) => void;
const picks = new Map<string, StepsPick[]>();

export function registerStepsPick(key: string, pick: StepsPick): () => void {
  picks.set(key, [...(picks.get(key) ?? []), pick]);
  return () => {
    const left = (picks.get(key) ?? []).filter((one) => one !== pick);
    if (left.length) picks.set(key, left);
    else picks.delete(key);
  };
}

/** Picks pattern n through the slot's editor. False when none is mounted: the caller picks itself. */
export function pickThroughEditor(key: string, n: number, clock?: LaunchClock | null): boolean {
  const pick = picks.get(key)?.at(-1);
  if (!pick) return false;
  pick(n, clock);
  return true;
}

export function useStepsUi(key: string): StepsUi {
  return React.useSyncExternalStore(subscribe, () => stepsUiOf(key), () => NEW);
}
