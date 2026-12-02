/**
 * @file src/ui/react/regions/surfaceShift.tsx
 * @description Shift on a play surface: one modifier for the whole surface, the Orbiter's standard.
 * The Shift key while it is held, or the surface's Shift button: held while it is pressed, kept on by
 * a short tap. What it flips is the surface's to say (a step sequencer's pattern tap: on the launch
 * grid, or at once).
 *
 * One state for the app: the key is one key, and a button left on stays on across the surfaces until
 * it is tapped again. One button for every sequencer: the design library's `ShiftButton`.
 */
import * as React from 'react';
import { ShiftButton as LibShiftButton } from 'plantasia.space-design/react/module-components';

let held = false;
/** The Shift buttons pressed now, each by its own token: one let go, or gone, never lets another's hold go. */
const pressers = new Set<symbol>();
let latched = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

const setHeld = (next: boolean) => {
  if (held === next) return;
  held = next;
  tell();
};
const onKey = (event: KeyboardEvent) => { if (event.key === 'Shift') setHeld(event.type === 'keydown'); };
// A key or a button let go while another window had the focus never says so.
const onBlur = () => {
  const was = pressers.size > 0;
  pressers.clear();
  if (was && !held) tell();
  setHeld(false);
};

function subscribe(listener: () => void): () => void {
  if (!listeners.size && typeof window !== 'undefined') {
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', onBlur);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && typeof window !== 'undefined') {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onBlur);
      held = false;
    }
  };
}

/**
 * Ctrl (or ⌘) on the press under way: a tap that stores in place of launching (a step sequencer's
 * pattern), a Solo or Mute that turns the others of its kind off (`useMixSwitch`). Read from the press
 * itself, so it is right however the key went down.
 *
 * On a Mac, Ctrl + click opens the context menu and never clicks: on a pattern's button (the surface's,
 * or a tile on the module's screen) that press is handed on as the click it was meant to be.
 */
let storePress = false;
const STORE_TARGETS = '.orbiters-react-ui__steps-strip-cell, [data-slot="pattern-pad"] button[aria-pressed], [data-slot="module-screen-tile"]';
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (event) => { storePress = event.ctrlKey || event.metaKey; }, true);
  // A pad pressed from the keyboard is no such press: the last pointer's Ctrl says nothing about it.
  window.addEventListener('keydown', () => { storePress = false; }, true);
  window.addEventListener('contextmenu', (event) => {
    if (!event.ctrlKey || event.button !== 0) return;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(STORE_TARGETS) : null;
    if (!target) return;
    event.preventDefault();
    storePress = true;
    target.click();
  }, true);
}

/** The store and only-this modifier as a tooltip names it: ⌘ on a Mac, Ctrl everywhere else. */
export const MOD_WORD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '') ? '⌘' : 'Ctrl';

/** Was the press under way made with Ctrl (or ⌘)? */
export const surfaceStore = (): boolean => storePress;

/** Shift as it stands now, for a handler that runs outside React's render (a tap on a module's screen). */
export const surfaceShift = (): boolean => held || pressers.size > 0 || latched;

/** Sets the button's part of Shift (the key's is the key's). */
export function setSurfaceShiftLatch(next: boolean): void {
  if (latched === next) return;
  latched = next;
  tell();
}

/** A Shift button's own press, under its token: Shift for as long as any is down. */
export function setSurfaceShiftPressed(button: symbol, next: boolean): void {
  if (pressers.has(button) === next) return;
  if (next) pressers.add(button);
  else pressers.delete(button);
  tell();
}

/** Shift on the surface: `on` (the key held or the button lit), and the button's own state. */
export function useSurfaceShift(): { on: boolean; latched: boolean; toggle: () => void } {
  const on = React.useSyncExternalStore(subscribe, surfaceShift, () => false);
  const lit = React.useSyncExternalStore(subscribe, () => latched, () => false);
  return { on, latched: lit, toggle: () => setSurfaceShiftLatch(!latched) };
}

const never = () => () => {};
const off = () => false;

/**
 * Shift for a reader that only sometimes cares (a module's screen, one hook for every module): while
 * `wanted` is false it listens to nothing, so a Shift pressed elsewhere redraws nothing here.
 */
export function useSurfaceShiftWhen(wanted: boolean): boolean {
  return React.useSyncExternalStore(wanted ? subscribe : never, wanted ? surfaceShift : off, off);
}

/**
 * The surface's Shift button: hold it, or tap it to keep it on. Lit while Shift is on (held on the
 * keyboard too). `title` says what it flips here. Its look is the library's, the same on every
 * sequencer; only its height follows the row it sits in.
 */
export function ShiftButton({ title, phone = false }: { title?: string; phone?: boolean }) {
  const shift = useSurfaceShift();
  // Its own token: gone from under the finger (the library's button says so), only its own hold goes.
  const [token] = React.useState(() => Symbol('shift button'));
  const onHeldChange = React.useCallback((next: boolean) => setSurfaceShiftPressed(token, next), [token]);
  return <LibShiftButton on={shift.on} onHeldChange={onHeldChange} onLatch={shift.toggle} title={title} style={{ flex: 'none', height: phone ? 40 : 28 }} />;
}
