import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from 'plantasia.space-design/react';
import { Check, SavePen } from 'lucide-react';

import { getT } from '../../../../i18n/index';
import { isDemoReadOnly } from '../../../../offline/offlineMode';
import { type RackRecord } from '../../../../rack';
import { type PresetKind, type PlantasiaPreset } from '../../../../presets';
import { listOrbiterPresets, type PresetLibraryEntry } from '../../../../api/orbiterPresetService';
import { officialPreset, officialPresets, type OfficialPresetGroup } from '../../../../presets/presetLibrary';
import { describePresetError, targetLoadedFrom } from './PresetLibraryDialog';
import { loadedRack, targetModuleId, type PresetTarget, type PresetVoicesFit } from './presetTargets';
import { byName, focusFilterOnOpen } from '../shell/picker';
import type { createStudioSession } from '../session/studioSession';
import type { BodyKey } from './stageRack';

type Session = ReturnType<typeof createStudioSession>;

const tr = (key: string, defaultValue: string, options: Record<string, unknown> = {}) =>
  getT()(`studio.presets.${key}`, { defaultValue, ...options }) as string;

/** Which presets a menu lists: one level's, and for a module that module's, for a body that body's. */
export interface PresetQuery {
  kind: PresetKind;
  moduleId?: string;
  bodyKind?: BodyKey;
}

type Listed = { library: string; id: string };

/**
 * The quick way to a preset: a menu off its button, the place's presets in it (each published
 * library's, then the user's own), filtered by name as one types, picked with a click or Enter —
 * the same list as the module picker's. Where a pick goes is the caller's (`onPick`): the Studio's
 * rack, or in play the running voice. Saving, importing and tidying the library stay in the Studio's
 * full library dialog, one item away at the bottom (`onManage`).
 */
export function PresetMenu({
  query,
  loadedFrom = '',
  onPick,
  onManage,
  surfaceClassName,
  container,
  quiet = false,
  side = 'top',
  align = 'start',
  open: openProp,
  onOpenChange,
  tooltip,
  children,
}: {
  /** Null: the place is gone (its module removed while the menu was open). */
  query: PresetQuery | null;
  /** The listed preset the place was loaded from, as `library/preset`: ticked. */
  loadedFrom?: string;
  /** Loads the preset (throws a PresetError, or a refused load, to say why it didn't). */
  onPick: (preset: PlantasiaPreset, listed?: Listed) => void;
  onManage?: () => void;
  /** The theme the menu wears: the Studio's chrome, or in play the Orbiter's own. */
  surfaceClassName: string;
  container?: HTMLElement | null;
  /** The user's own list unread is not said (in play, a listener with no account has none). */
  quiet?: boolean;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  /** Controlled, for a key that opens it (else it keeps its own). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The button's hint (inside the menu's trigger, so both reach the button). */
  tooltip?: string;
  /** The button it opens from. */
  children: ReactNode;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent className={surfaceClassName} container={container ?? undefined}>{tooltip}</TooltipContent>
        </Tooltip>
      ) : <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>}
      <DropdownMenuContent side={side} align={align} container={container ?? undefined} className={`${surfaceClassName} p-0`} style={{ width: 280 }}>
        {open && (
          <PresetList
            query={query}
            loadedFrom={loadedFrom}
            quiet={quiet}
            onPick={onPick}
            onDone={() => setOpen(false)}
            onManage={onManage && (() => {
              setOpen(false);
              onManage();
            })}
          />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The Studio's: a place in the session's rack, loaded as one rack edit; the full library one item away. */
export function PresetDropUp({ session, target, onManage, onVoicesFit, ...menu }: {
  session: Session;
  target: PresetTarget;
  onManage?: (target: PresetTarget) => void;
  onVoicesFit?: (fit: PresetVoicesFit) => void;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  tooltip?: string;
  children: ReactNode;
}) {
  const rackNow = () => session.docStore.getSnapshot().doc.rack as RackRecord;
  const moduleId = useSyncExternalStore(session.docStore.subscribe, () => targetModuleId(rackNow(), target));
  const loadedFrom = useSyncExternalStore(session.docStore.subscribe, () => targetLoadedFrom(rackNow(), target));
  const kind = target.kind as PresetKind;
  const bodyKind = target.kind === 'body' ? target.body : undefined;
  const query = useMemo(() => (kind === 'module' && !moduleId ? null : { kind, moduleId, bodyKind }), [kind, moduleId, bodyKind]);
  return (
    <PresetMenu
      {...menu}
      query={query}
      loadedFrom={loadedFrom}
      surfaceClassName="dark orb-studio__portal-surface"
      onPick={(preset, listed) => {
        // The rack as it is when the preset arrives, not as it was at the click.
        const loaded = loadedRack(rackNow(), target, preset, listed);
        session.replaceRack(loaded.rack);
        if (loaded.voices) onVoicesFit?.(loaded.voices);
      }}
      onManage={onManage && (() => onManage(target))}
    />
  );
}

function PresetList({ query, loadedFrom, quiet, onPick, onDone, onManage }: {
  query: PresetQuery | null;
  loadedFrom: string;
  quiet: boolean;
  onPick: (preset: PlantasiaPreset, listed?: Listed) => void;
  onDone: () => void;
  onManage?: () => void;
}) {
  const [official, setOfficial] = useState<OfficialPresetGroup[]>([]);
  const [mine, setMine] = useState<PresetLibraryEntry[]>([]);
  const [reading, setReading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Shut while a preset was on its way: the pick is dropped, not loaded into a place nobody is looking at.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const takeFocus = useCallback(() => (focusFilterOnOpen() ? input.current : root.current)?.focus(), []);
  useEffect(() => {
    const frame = requestAnimationFrame(takeFocus);
    return () => cancelAnimationFrame(frame);
  }, [takeFocus]);

  useEffect(() => {
    if (!query) return undefined;
    const controller = new AbortController();
    const done = (task: Promise<unknown>) => task.catch(() => {});
    // Either list may fail alone: what could be read still lists.
    void Promise.all([
      done(officialPresets(query).then((groups) => { if (!controller.signal.aborted) setOfficial(groups); })),
      isDemoReadOnly() ? Promise.resolve() : done(listOrbiterPresets({ kind: query.kind, moduleId: query.moduleId, signal: controller.signal })
        .then((entries) => { if (!controller.signal.aborted) setMine(entries); })
        // The user's own list unread is said, not shown as an empty library.
        .catch((failure) => { if (!controller.signal.aborted && !quiet) setError(describePresetError(failure).text); })),
    ]).then(() => { if (!controller.signal.aborted) setReading(false); });
    return () => controller.abort();
  }, [query, quiet]);

  const load = async (read: () => Promise<PlantasiaPreset> | PlantasiaPreset, listed?: Listed) => {
    setBusy(true);
    setError(null);
    try {
      const preset = await read();
      if (!open.current) return;
      onPick(preset, listed);
      onDone();
    } catch (failure) {
      setError(describePresetError(failure).text);
    } finally {
      setBusy(false);
    }
  };

  const mark = (on: boolean) => <Check aria-hidden className="flex-none" style={{ width: 14, height: 14, opacity: on ? 1 : 0 }} />;
  const any = official.some((group) => group.presets.length > 0) || mine.length > 0;

  return (
    <Command
      ref={root}
      tabIndex={-1}
      filter={byName}
      loop
      onPointerEnter={(event) => event.pointerType !== 'touch' && !root.current?.contains(document.activeElement) && takeFocus()}
      onKeyDown={(event) => {
        // Every key but Escape stays in the list: the menu around it would read a letter as a jump.
        if (event.key !== 'Escape') event.stopPropagation();
      }}
    >
      <CommandInput ref={input} placeholder={tr('filter', 'Filter presets')} aria-label={tr('filter', 'Filter presets')} disabled={!query} />
      {error !== null && <p role="alert" className="px-2 py-1.5 text-xs" style={{ margin: 0, color: 'var(--destructive)' }}>{error}</p>}
      <CommandList>
        {!query ? <div className="px-2 py-1.5 text-sm text-muted-foreground">{tr('moduleGone', 'That module is no longer in the rack.')}</div>
          : reading ? <div className="px-2 py-1.5 text-sm text-muted-foreground">{tr('reading', 'Reading presets…')}</div>
          : any ? <CommandEmpty>{tr('noMatch', 'No preset matches')}</CommandEmpty>
          : <div className="px-2 py-1.5 text-sm text-muted-foreground">{tr('empty', 'No presets saved here yet.')}</div>}
        {official.map((group) => (
          <CommandGroup key={group.library.id} heading={group.library.name}>
            {group.presets.map((item) => (
              <CommandItem
                key={item.id}
                value={`${group.library.id}/${item.id}`}
                keywords={[item.name]}
                disabled={busy}
                title={item.description || undefined}
                onSelect={() => void load(() => officialPreset(group.library, item.id), { library: group.library.id, id: item.id })}
              >
                {mark(loadedFrom === `${group.library.id}/${item.id}`)}
                {item.name}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        {mine.length > 0 && (
          <CommandGroup heading={tr('mine', 'Mine')}>
            {mine.map((item) => (
              <CommandItem
                key={item.id}
                value={`mine/${item.id}`}
                keywords={[item.name]}
                disabled={busy || !item.document}
                title={item.document ? undefined : tr('unreadable', 'This version of Orbiters cannot read this preset. You can still export or delete it.')}
                onSelect={() => { const document = item.document; if (document) void load(() => document); }}
              >
                {mark(false)}
                {item.name}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {onManage && (<>
        <CommandSeparator alwaysRender />
        <CommandGroup forceMount>
          <CommandItem value="__manage" keywords={['']} forceMount onSelect={onManage}>
            <SavePen aria-hidden className="flex-none" style={{ width: 14, height: 14 }} />
            {tr('manage', 'Save, import & manage…')}
          </CommandItem>
        </CommandGroup>
        </>)}
      </CommandList>
    </Command>
  );
}
