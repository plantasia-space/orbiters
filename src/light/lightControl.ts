/**
 * @file src/light/lightControl.ts
 * @description What light out knows about each light while it runs, and what a person does to one
 * by hand: its status as the desktop app last said it, whether it is held (frozen where it is), and
 * whether it is being identified (flashing, so it can be found in the room). None of it is saved:
 * it lasts as long as light out runs on this page.
 *
 * Its own small module, so the light actions and the dialog can read it without loading the
 * follower (`lightOut.ts`), which only `lightOutGate` loads.
 */

import type { LayerName } from './lightSettings';

/** How long a light flashes when it is identified, and how long each flash lasts. */
export const IDENTIFY_MS = 3000;
export const IDENTIFY_FLASH_MS = 250;

/**
 * Statuses besides the desktop app's own: `unsupported` (this app has no output of that kind) and
 * `second-lamp` (only one Bluetooth light is driven: there is one lamp).
 */
export interface LightControl {
  /** The outputs the desktop app drives (`bluetooth`, `dmx`); empty while light out is not running. */
  outputs: readonly string[];
  /** Each light's status, by id. */
  status: Readonly<Record<string, string>>;
  /** The lights held where they are. */
  held: readonly string[];
}

let control: LightControl = { outputs: [], status: {}, held: [] };
const identifying = new Map<string, number>();
const listeners = new Set<() => void>();
/** The running follower's "read again", or null. */
let wake: (() => void) | null = null;

const change = (next: Partial<LightControl>): void => {
  control = { ...control, ...next };
  listeners.forEach((listener) => listener());
};

/** What is known now. The same object until something changes. */
export const getLightControl = (): LightControl => control;

/** Shaped for `useSyncExternalStore`. Returns the unsubscribe. */
export function subscribeLightControl(listener: () => void): () => void {
  listeners.add(listener);
  // Somebody started looking: the follower starts asking for statuses that would otherwise go stale.
  wake?.();
  return () => {
    listeners.delete(listener);
    wake?.();
  };
}

/** Whether somebody looks at the statuses (the dialog is open): only then are they asked for. */
export const isLightControlWatched = (): boolean => listeners.size > 0;

/** Flash a light for a few seconds, so it can be found; then it follows again. */
export function identifyLight(id: string): void {
  identifying.set(id, Date.now() + IDENTIFY_MS);
  wake?.();
}

/** Hold a light where it is (it stops following, and stops flashing), or let it follow again. */
export function holdLight(id: string, hold: boolean): void {
  // Held is held now: a flash still running ends, and the light stays where it was following.
  if (hold) identifying.delete(id);
  if (hold === control.held.includes(id)) return;
  change({ held: hold ? [...control.held, id] : control.held.filter((entry) => entry !== id) });
  wake?.();
}

/** Until when a light is identified, or null. An identify that is over is forgotten. */
export function identifiedUntil(id: string, now: number): number | null {
  const until = identifying.get(id);
  if (until === undefined) return null;
  if (now < until) return until;
  identifying.delete(id);
  return null;
}

export const isLightHeld = (id: string): boolean => control.held.includes(id);

/** The follower's side: a light's status as it is now. */
export function setLightStatus(id: string, status: string | null): void {
  if ((control.status[id] ?? null) === status) return;
  const next = { ...control.status };
  if (status === null) delete next[id];
  else next[id] = status;
  change({ status: next });
}

/** A light taken out of the list: its status, hold and flash go with it (its id may come back). */
export function forgetLightControl(id: string): void {
  identifying.delete(id);
  if (!(id in control.status) && !control.held.includes(id)) return;
  const status = { ...control.status };
  delete status[id];
  change({ status, held: control.held.filter((entry) => entry !== id) });
}

/**
 * The follower started, with the app's outputs and its "read again". Returns its detach: a no-op once
 * a newer follower has attached, so a late stop never clears the one running now.
 */
export function attachLightControl(running: { outputs: readonly string[]; wake: () => void }): () => void {
  const reset = (outputs: readonly string[], next: (() => void) | null): void => {
    wake = next;
    identifying.clear();
    // A new run starts from nothing seen: no colour from the last one shows as if it were now.
    live = { lights: {}, layers: {}, starK: null, starColor: null };
    liveListeners.forEach((listener) => listener());
    change({ outputs: [...outputs], status: {}, held: [] });
  };
  const mine = running.wake;
  reset(running.outputs, mine);
  return () => {
    if (wake === mine) reset([], null);
  };
}

/** What one light or layer shows now: its colour (CSS, at full brightness). */
export interface LightShown {
  color: string;
  /** A layer's level input as read (closeness, the area's brightness, the sound), 0..1, before its amount. */
  input?: number | null;
}

/**
 * What light out is doing right now, for whoever looks (the dialog): what each light shows, what each
 * layer says and the star's temperature. Only what somebody draws is kept here: every value that
 * moves wakes whoever looks. The follower writes it only while somebody looks, so nothing is
 * computed for nobody.
 */
export interface LightLive {
  lights: Readonly<Record<string, LightShown>>;
  layers: Readonly<Partial<Record<LayerName, LightShown>>>;
  /** The star of the scene, in kelvin; null with no star. */
  starK: number | null;
  /** The star's own colour (CSS), as a light that takes its colour from the star shows it; null with no star. */
  starColor: string | null;
}

let live: LightLive = { lights: {}, layers: {}, starK: null, starColor: null };
const liveListeners = new Set<() => void>();

export const getLightLive = (): LightLive => live;

/** Shaped for `useSyncExternalStore`. Looking starts the follower writing it (and reading what only a look needs). */
export function subscribeLightLive(listener: () => void): () => void {
  liveListeners.add(listener);
  wake?.();
  return () => {
    liveListeners.delete(listener);
    // The last look gone: the follower stops reading what it read only to be looked at.
    if (!liveListeners.size) wake?.();
  };
}

export const isLightLiveWatched = (): boolean => liveListeners.size > 0;

const sameShown = (a: LightShown | undefined, b: LightShown | undefined): boolean =>
  a === b || (Boolean(a && b) && a?.color === b?.color && Math.abs((a?.input ?? -1) - (b?.input ?? -1)) < 0.005);

/**
 * The follower's side: the lights' colours as sent on one tick (`null` takes a light
 * out). One write, one word to the listeners, however many lights moved.
 */
export function setLightsShown(changes: Readonly<Record<string, LightShown | null>>): void {
  let lights: Record<string, LightShown> | null = null;
  for (const [id, shown] of Object.entries(changes)) {
    if (shown ? sameShown(live.lights[id], shown) : !(id in live.lights)) continue;
    lights ??= { ...live.lights };
    if (shown) lights[id] = shown;
    else delete lights[id];
  }
  if (!lights) return;
  live = { ...live, lights };
  liveListeners.forEach((listener) => listener());
}

/** The follower's side: what the layers say and the star, as last read. */
export function setLightInputsShown(next: Pick<LightLive, 'layers' | 'starK' | 'starColor'>): void {
  const same = next.starK === live.starK
    && next.starColor === live.starColor
    && (['cabin', 'window'] as const).every((name) => sameShown(next.layers[name], live.layers[name]));
  if (same) return;
  live = { ...live, ...next };
  liveListeners.forEach((listener) => listener());
}
