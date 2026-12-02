/**
 * @file src/input/shortcutSettings.ts
 * @description Where Orbiters' keys come from, for the keyboard controller, the tooltips and the key
 * lists: the shortcut catalogue (every action and its default keys, served by the backend from its
 * config file) and the keys this person changed.
 *
 * A signed-in person's overrides live in their account (`settings.shortcuts`) and are edited in the
 * Plantasia Space settings; someone signed out has the default keys. Both are read at boot and again
 * whenever this page comes back to the front (the shared source does it the same way in every app):
 * changing a key happens on the settings page, so coming back to the Orbiter is the
 * moment the change has to land. Until the catalogue is read, no key does anything.
 */
import {
  createShortcutSource,
  findSection,
  formatChord,
  type ShortcutAction,
  type ShortcutCatalogue,
  type ShortcutOverrides,
} from 'entangled-worlds-orbiters-shared/shortcuts';
import { fetchJsonFromApi } from '../api/httpClient';
import { fetchUserSettings } from '../api/settingsApi';
import { resolveViewerAuth, viewerCacheKey } from '../auth/viewerAuth';

/** The catalogue's sections Orbiters answers: playing an Orbiter, and its Studio over it. */
export const ORBITERS_PLAY_SECTION = 'orbiters-play';
export const ORBITERS_STUDIO_SECTION = 'orbiters-studio';

/** What an Orbiters action acts on: the focused deck(s), or this machine and no deck. */
export type OrbitersShortcutScope = 'voice' | 'client';

const source = createShortcutSource({
  readCatalogue: async () => {
    const response = await fetchJsonFromApi('/system/shortcuts', { credentials: 'omit' });
    if (!response.ok) return undefined;
    const body = await response.json() as { shortcuts?: unknown };
    return body.shortcuts;
  },
  readAccount: async ({ fresh }) => {
    const settings = await fetchUserSettings({ fresh }) as { shortcuts?: unknown } | null;
    if (settings) return settings;
    // No answer: signed out means the defaults, but a signed-in person's read failed — keep their keys.
    const auth = await resolveViewerAuth().catch(() => null);
    return viewerCacheKey(auth) === 'anon' ? null : undefined;
  },
});

/** The catalogue in force (empty until read). */
export const shortcutCatalogue = (): ShortcutCatalogue => source.catalogue();

/** The overrides in force now. */
export const getShortcutOverrides = (): ShortcutOverrides => source.overrides();

/** Called whenever the catalogue or the overrides change; returns the unsubscribe. */
export const subscribeShortcutOverrides = (listener: () => void): (() => void) => source.subscribe(listener);

/** Read them again (`fresh`: past the page's one shared settings read). */
export const refreshShortcutOverrides = (options?: { fresh?: boolean }): Promise<void> => source.refresh(options);

/** Read at boot, and again each time this page comes back to the front. */
export const bindShortcutOverrides = (): void => source.bind();

/** Every Orbiters action (the Studio's first: it wins a key both name). */
export const orbitersActions = (): readonly ShortcutAction[] => source.actions(ORBITERS_STUDIO_SECTION, ORBITERS_PLAY_SECTION);

/** Every Orbiters action with its keys now. */
export const orbitersBindings = (): Map<string, readonly string[]> => source.bindings(orbitersActions());

/** One section of Orbiters' catalogue, if it has been read. */
export const orbitersSection = (sectionId: string) => findSection(source.catalogue(), sectionId);

const scopes = new WeakMap<readonly ShortcutAction[], Map<string, string>>();

/** What an action acts on, or undefined when the catalogue has no such action (yet). */
export function scopeOfShortcut(actionId: string): OrbitersShortcutScope | undefined {
  const list = orbitersActions();
  let map = scopes.get(list);
  if (!map) scopes.set(list, (map = new Map(list.map((action) => [action.id, action.scope]))));
  const scope = map.get(actionId);
  return scope === 'voice' || scope === 'client' ? scope : undefined;
}

/** The keys an action answers now (the person's, else the default); `[]` when it has none. */
export function shortcutKeysOf(actionId: string): readonly string[] {
  return orbitersBindings().get(actionId) ?? [];
}

/** An action's first key as people read it (`⌘Z`, `Ctrl+Z`, `A`), or null when it has none. */
export function shortcutLabelOf(actionId: string): string | null {
  const [first] = shortcutKeysOf(actionId);
  return first ? formatChord(first) : null;
}

/** For tests: set the catalogue directly. */
export const setShortcutCatalogueForTests = (catalogue: ShortcutCatalogue): void => source.setCatalogue(catalogue);
