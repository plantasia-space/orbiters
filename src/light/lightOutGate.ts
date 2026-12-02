/**
 * @file src/light/lightOutGate.ts
 * @description Whether light out runs on this page. It runs only when all three hold:
 *
 *   1. the desktop app is hosting the page and offers a light (`window.electron.light`);
 *   2. the person switched it on: the account setting `features.lightOut`;
 *   3. they may use it: the feature is released to everyone, or they are in the Beta program
 *      (`account.betaProgram`). The same rule the site applies to every staged feature.
 *
 * Anything else and nothing is loaded: the module that follows the view is a separate chunk, asked
 * for only after all three are known. In a browser this returns before any request is made. The
 * light itself is first touched by the first state sent, never by this check.
 */

import { fetchUserSettings } from '../api/settingsApi';
import { isFeatureReleased } from '../api/clientConfig';
import { onConfigurationIdentityChange } from '../config/configurationMirror';
import { onShortcut } from '../input/KeyboardController';
import type { LightBridge } from './lightOut';

const FEATURE = 'lightOut';
/** The key that opens the light settings, in the shortcut catalogue. */
export const LIGHT_SHORTCUT = 'orbiters.play.light';

/** The desktop app's light, or null anywhere else. */
export function lightBridge(): LightBridge | null {
  try {
    const light = typeof window !== 'undefined'
      ? (window as unknown as { electron?: { light?: Partial<LightBridge> } }).electron?.light
      : null;
    return light && typeof light.setState === 'function' && typeof light.release === 'function'
      ? (light as LightBridge)
      : null;
  } catch {
    return null;
  }
}

/** Rules 2 and 3, from the account's settings and the feature's stage. */
export function mayUseLightOut(settings: unknown, released: boolean): boolean {
  const s = (settings ?? {}) as { features?: Record<string, unknown>; account?: { betaProgram?: unknown } };
  if (s.features?.[FEATURE] !== true) return false;
  return released || s.account?.betaProgram === true;
}

/** The running follower's stop, once it has started; null while light out is not mounted. */
let mounted: Promise<(options?: { save?: boolean }) => void> | null = null;
let asked = 0;
let bound = false;
let releaseShortcut: (() => void) | null = null;
let dialogLoaded = false;
let asking: Promise<object | null> | null = null;
const listeners = new Set<() => void>();

/** Whether light out runs on this page: what decides that its settings are offered. */
export const isLightOutOn = (): boolean => mounted !== null;

/** Shaped for `useSyncExternalStore`. Returns the unsubscribe. */
export function subscribeLightOut(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Open the light settings (or close them). The dialog is its own chunk, asked for on first use. */
export function openLightSettings(): void {
  if (!mounted) return;
  dialogLoaded = true;
  void import('./LightDialog').then((module) => module.toggleLightDialog());
}

function setMounted(next: typeof mounted): void {
  if (mounted === next) return;
  mounted = next;
  // The key exists only while there is something to open: an action nobody handles is not listed.
  releaseShortcut?.();
  releaseShortcut = next ? onShortcut(LIGHT_SHORTCUT, openLightSettings, { throttleMs: 300 }) : null;
  listeners.forEach((listener) => listener());
}

function unmount({ save = true }: { save?: boolean } = {}): void {
  const running = mounted;
  setMounted(null);
  void running?.then((stop) => stop({ save }), () => {});
  if (running && dialogLoaded) void import('./LightDialog').then((module) => module.closeLightDialog());
}

/**
 * Mount light out if this page should have it, and take it down if it should not (any more). Safe
 * to call from every voice's boot: one follower per page, and the settings read is the shared one.
 */
export async function mountLightOut(): Promise<void> {
  const bridge = lightBridge();
  if (!bridge) return;
  if (!bound) {
    bound = true;
    // Somebody else signed in: their own switch decides, and their own settings drive the light.
    // Taken down first, without saving: what the follower holds is the person's who left.
    onConfigurationIdentityChange(() => {
      unmount({ save: false });
      void mountLightOut();
    });
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) unmount();
    });
  }
  const mine = ++asked;
  // While it runs, the question is "is it still on?": the switch lives on the site's settings page,
  // so the answer this page already holds cannot say. Asked again only then.
  // One question at a time: several voices booting together share the answer.
  const settings = await (asking ??= fetchUserSettings({ fresh: mounted !== null }).finally(() => { asking = null; }));
  if (mine !== asked) return;
  if (!mayUseLightOut(settings, isFeatureReleased(FEATURE))) {
    unmount();
    return;
  }
  if (mounted) return;
  const stored = (settings as { light?: unknown } | null)?.light;
  const starting = import('./lightOut').then((module) => module.startLightOut(bridge, stored));
  setMounted(starting);
  starting.catch(() => {
    if (mounted === starting) setMounted(null);
  });
}

/** Test-only. */
export function __resetLightOutGateForTests(): void {
  releaseShortcut?.();
  releaseShortcut = null;
  listeners.clear();
  dialogLoaded = false;
  asking = null;
  mounted = null;
  asked = 0;
  bound = false;
}
