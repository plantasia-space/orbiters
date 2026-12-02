/**
 * @file src/ui/react/regions/shortcutsHelp.tsx
 * @description The keys, where people find them: `useShortcutLabel` gives a control its current key
 * (for a menu row), `?` opens the keys sheet (the library's ShortcutsDialog, three columns to look
 * up at a glance), and ⌘K opens the command menu (the library's CommandDialog): every action, each
 * with its key, the one picked done at once.
 *
 * All of it reads the shortcut catalogue (the backend's) with this person's own keys on top
 * (shortcutSettings), so what it shows is what the keyboard does. Both dialogs are one per page, mounted the first time.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import {
  CommandMenu,
  ShortcutKeys,
  ShortcutsDialog,
  type ShortcutsDialogSection,
} from 'plantasia.space-design/react';
import {
  chordParts,
  localName,
  localPartName,
  mergedKeyParts,
  shortcutPlatform,
} from 'entangled-worlds-orbiters-shared/shortcuts';
import {
  ORBITERS_PLAY_SECTION,
  ORBITERS_STUDIO_SECTION,
  orbitersBindings,
  orbitersSection,
  shortcutKeysOf,
  shortcutLabelOf,
  subscribeShortcutOverrides,
} from '../../../input/shortcutSettings';
import { isShortcutHandled, onShortcut, runShortcut } from '../../../input/KeyboardController';
import { getCurrentLanguage, getT } from '../../../i18n/index';
import { isStudioEnabled } from '../studio/session/studioMode';
import { attachStudioChromeTheme } from '../../studioChromeTheme';

/** Re-render when the keys change (the catalogue or this person's); then `shortcutLabelOf` reads the new ones. */
export function useShortcutOverrides(): void {
  useSyncExternalStore(subscribeShortcutOverrides, orbitersBindings, orbitersBindings);
}

/** An action's first key as people read it ("⌘Z", "A"), following this person's keys; null when none. */
export function useShortcutLabel(actionId: string): string | null {
  useShortcutOverrides();
  return shortcutLabelOf(actionId);
}

export { shortcutLabelOf };

type Which = 'sheet' | 'commands' | null;
let which: Which = null;
const listeners = new Set<() => void>();
const show = (next: Which) => {
  which = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The sheet's columns: play's three, and the Studio's own keys while it is open. */
function sheetSections(): ShortcutsDialogSection[] {
  const language = getCurrentLanguage();
  const platform = shortcutPlatform();
  const columns = (orbitersSection(ORBITERS_PLAY_SECTION)?.sheet ?? []).map((column) => ({
    id: column.id,
    label: localName(column, language),
    items: column.rows.map((row) => ({
      id: row.id,
      label: localName(row, language),
      keys: mergedKeyParts(row.actions.map((id) => shortcutKeysOf(id)), platform),
    })),
  }));
  const studio = orbitersSection(ORBITERS_STUDIO_SECTION);
  if (!isStudioEnabled() || !studio) return columns;
  const [group] = studio.groups;
  return [...columns, {
    id: 'studio',
    // Titled by the section's part, the surface's own name ("Orbiter Studio", English in every language).
    label: localPartName(studio, language) ?? (group ? localName(group, language) : localName(studio, language)),
    items: studio.actions.map((action) => ({
      id: action.id,
      label: localName(action, language),
      keys: shortcutKeysOf(action.id).map((keys) => chordParts(keys, platform) ?? [keys]),
    })),
  }];
}

/** A key as the library's keys show it. */
/** `?` is what people press there (the key's place is `/`, with or without Shift): say `?`. */
function helpParts(keys: string, platform: ReturnType<typeof shortcutPlatform>): string[] {
  return keys === 'Shift?+Slash' ? ['?'] : (chordParts(keys, platform) ?? [keys]);
}

function SheetAside() {
  const t = getT();
  const platform = shortcutPlatform();
  const [help] = shortcutKeysOf('orbiters.play.help');
  const [commands] = shortcutKeysOf('orbiters.play.commands');
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {help ? <><ShortcutKeys parts={helpParts(help, platform)} /> {t('shortcuts.opensThis')}</> : null}
      {help && commands ? <span aria-hidden> · </span> : null}
      {commands ? <><ShortcutKeys parts={chordParts(commands, platform) ?? [commands]} /> {t('shortcuts.everyCommand')}</> : null}
    </span>
  );
}

/** Every action people can pick: in the catalogue, a command, and doing something here right now. */
function commandGroups() {
  const language = getCurrentLanguage();
  const platform = shortcutPlatform();
  const sections = [orbitersSection(ORBITERS_PLAY_SECTION), isStudioEnabled() ? orbitersSection(ORBITERS_STUDIO_SECTION) : undefined]
    .filter((section) => section !== undefined);
  const actions = sections.flatMap((section) => section.actions)
    .filter((action) => action.command !== false && isShortcutHandled(action.id));
  const groups = new Map(sections.flatMap((section) => section.groups).map((group) => [group.id, group]));
  return [...groups.values()].map((group) => ({
    id: group.id,
    label: localName(group, language),
    items: actions
      .filter((action) => action.group === group.id)
      .map((action) => {
        const [keys] = shortcutKeysOf(action.id);
        return {
          id: action.id,
          label: localName(action, language),
          keys: keys ? (chordParts(keys, platform) ?? [keys]) : undefined,
          onSelect: () => runShortcut(action.id),
        };
      }),
  })).filter((group) => group.items.length > 0);
}

function Dialogs() {
  const open = useSyncExternalStore(subscribe, () => which, () => null);
  // The list of keys and the command menu are the person's chrome, not the Orbiter's content: while
  // one is open, the person's Plantasia Space theme paints them, as it paints the Studio's dialogs.
  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const anchor = document.createElement('span');
    anchor.hidden = true;
    document.body.append(anchor);
    const detach = attachStudioChromeTheme(anchor);
    return () => {
      detach();
      anchor.remove();
    };
  }, [open]);
  useShortcutOverrides();
  const t = getT();
  const container = (typeof document !== 'undefined' ? document.fullscreenElement : null) as HTMLElement | null;
  const close = (isOpen: boolean) => {
    if (!isOpen) show(null);
  };
  return (
    <>
      <ShortcutsDialog
        open={open === 'sheet'}
        onOpenChange={close}
        title={t('shortcuts.title')}
        aside={<SheetAside />}
        sections={open === 'sheet' ? sheetSections() : []}
        searchLabel={t('shortcuts.search')}
        emptyLabel={(query) => t('shortcuts.empty', { query })}
        noKeyLabel={t('shortcuts.noKey')}
        footer={t('shortcuts.footer')}
        container={container}
        className="dark orb-studio__portal-surface"
      />
      <CommandMenu
        open={open === 'commands'}
        onOpenChange={close}
        title={t('shortcuts.commands')}
        placeholder={t('shortcuts.commandsSearch')}
        emptyLabel={t('shortcuts.commandsEmpty')}
        groups={open === 'commands' ? commandGroups() : []}
        container={container}
        className="dark orb-studio__portal-surface"
      />
    </>
  );
}

let mounted = false;

function open(next: Exclude<Which, null>): void {
  if (!mounted && typeof document !== 'undefined') {
    mounted = true;
    const host = document.createElement('div');
    host.setAttribute('data-orbiters-shortcuts-help', '');
    document.body.append(host);
    createRoot(host).render(<Dialogs />);
  }
  show(which === next ? null : next);
}

/** Open the keys sheet (`?`). */
export const openShortcutsHelp = (): void => open('sheet');
/** Open the command menu (⌘K). */
export const openCommandMenu = (): void => open('commands');

/** `?` and ⌘K. Registered once per page; the returned release unregisters both. */
let bound: (() => void) | null = null;
export function bindShortcutsHelp(): () => void {
  if (!bound) {
    const releases = [
      onShortcut('orbiters.play.help', () => openShortcutsHelp()),
      onShortcut('orbiters.play.commands', () => openCommandMenu()),
    ];
    bound = () => releases.forEach((release) => release());
  }
  return bound;
}
