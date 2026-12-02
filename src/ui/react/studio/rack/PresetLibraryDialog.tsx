import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  ScrollArea,
} from 'plantasia.space-design/react';
import { AlertTriangle, Bug, Check, CopyPlus, Download, Pencil, Trash2, Upload, X } from 'lucide-react';

import { getCurrentLanguage, getT } from '../../../../i18n/index';
import { siteUrl } from '../../../../config/siteUrl';
import { DEMO_WRITE_CODE, OFFLINE_WRITE_CODE, isDemoReadOnly } from '../../../../offline/offlineMode';
import { type RackRecord } from '../../../../rack';
import {
  PresetError,
  parsePreset,
  presetFilename,
  serializePreset,
  type PresetKind,
} from '../../../../presets';
import {
  canUpdateLibraryPresets,
  createOrbiterPreset,
  deleteOrbiterPreset,
  listOrbiterPresets,
  PresetLibraryError,
  replaceOrbiterPreset,
  updateLibraryPreset,
  type PresetLibraryEntry,
} from '../../../../api/orbiterPresetService';
import { officialPreset, officialPresets, type OfficialPresetGroup } from '../../../../presets/presetLibrary';
import { rackRulesInWords } from './rackRefusal';
import { currentPreset, loadedRack, targetModuleId, type PresetTarget, type PresetVoicesFit } from './presetTargets';
import { rackOf } from './stageRack';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

const tr = (key: string, defaultValue: string, options: Record<string, unknown> = {}) =>
  getT()(`studio.presets.${key}`, { defaultValue, ...options }) as string;

/** The server's limits on a stored preset, mirrored so a file is refused before it is sent. */
const MAX_NAME_LENGTH = 80;
const MAX_FILE_BYTES = 256 * 1024;

const label = (target: PresetTarget): string => target.kind === 'rack'
  ? tr('orbiterTitle', 'Orbiter presets')
  : target.kind === 'body'
    ? tr(`${target.body}Title`, `${target.body[0].toUpperCase()}${target.body.slice(1)} presets`)
    : tr('moduleTitle', 'Module presets');

/** A section of the list: a published library's name, then the user's own presets. */
const sectionTitle = { margin: '8px 0 0', fontSize: 12, opacity: 0.72 } as const;

/** What the dialog says after an action: a note, or an error, which a `report` (its codes) makes a bug to report. */
type Message = { text: string; error?: true; report?: string };

/** What went wrong, in words: library codes and refused loads are worded here, preset errors already are. */
export function describePresetError(error: unknown): Message {
  // A refused load (rack.replace's precheck) carries its reason; a preset or library error, its own words or code.
  const reason = (error as { reason?: unknown } | null)?.reason;
  if (typeof reason === 'string') {
    if (reason === 'mixedKinds') return { text: tr('mixedKinds', "This preset mixes audio and MIDI instruments: World II and III can't hold an instrument when World I plays audio, so it was not loaded."), error: true };
    // The rules travel as `rackStructure:rule@path;…`: a preset that breaks them is a bug in the preset.
    if (reason.startsWith('rackStructure:')) {
      const rules = reason.slice('rackStructure:'.length);
      return { text: tr('rackStructure', 'This preset was not loaded: {{rules}}.', { rules: rackRulesInWords(rules) }), error: true, report: rules.split(';').join('\n') };
    }
    if (reason === 'invalidRack') return { text: tr('invalidRack', 'This preset could not be read as a rack.'), error: true, report: reason };
  }
  return { text: libraryError(error), error: true };
}

function libraryError(error: unknown): string {
  if (error instanceof PresetError) return error.message;
  const code = error instanceof PresetLibraryError ? error.code : String((error as { message?: unknown })?.message ?? error);
  switch (code) {
    case DEMO_WRITE_CODE: return tr('demo', 'The demo does not save presets.');
    case OFFLINE_WRITE_CODE: return tr('offline', 'Presets cannot be saved while offline.');
    case 'presetNameInvalid': return tr('nameInvalid', 'Preset names are 1 to {{max}} characters.', { max: MAX_NAME_LENGTH });
    case 'presetDocumentTooLarge': return tr('tooLarge', 'This preset is larger than 256 KB.');
    case 'presetNotFound': return tr('notFound', 'That preset is no longer in your library.');
    case 'adminRequired': return tr('moderatorsOnly', 'Only moderators can update a library preset.');
    case 'that preset is no longer in the library': return tr('libraryGone', 'That preset is no longer in the library.');
    case 'presetFormatUnsupported':
    case 'presetKindInvalid':
    case 'presetCreatedAtInvalid':
    case 'presetDocumentInvalid':
    case 'presetDocumentRequired':
    case 'modulePresetInvalid':
    case 'bodyPresetInvalid':
    case 'rackPresetInvalid': return tr('invalid', 'This is not a preset this version of Orbiters can store.');
    default: return tr('failed', 'The preset library is not available right now. Try again.');
  }
}

/** Where a library lists the preset the target module was loaded from, as `library/preset`; empty when from none. */
export function targetLoadedFrom(rack: RackRecord, target: PresetTarget): string {
  if (target.kind !== 'module') return '';
  const loaded = rackOf(rack, target.body, target.dimension).find((slot) => slot.slotId === target.slotId)?.preset;
  return loaded?.library && loaded.id ? `${loaded.library}/${loaded.id}` : '';
}

/** Save an entry as an .orb file: a readable preset canonical, one this build cannot read as stored. */
function download(item: PresetLibraryEntry) {
  const text = item.document ? serializePreset(item.document) : `${JSON.stringify(item.stored, null, 2)}\n`;
  const blob = new Blob([text], { type: 'application/vnd.plantasia.orb' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = item.document ? presetFilename(item.document) : `${item.id}.orb`;
  // Attached and revoked a moment later: some browsers drop a download whose URL is gone at click.
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function PresetLibraryDialog({
  open,
  onOpenChange,
  session,
  target,
  onVoicesFit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: Session;
  target: PresetTarget | null;
  /** A module preset's load lowered an instrument's Voices to fit the lane budget: the dock says so. */
  onVoicesFit?: (fit: PresetVoicesFit) => void;
}) {
  // The rack as the session holds it now. Only the target's module is watched: a knob writing a
  // value must not re-render the dialog (open or shut).
  const rackNow = () => session.docStore.getSnapshot().doc.rack as RackRecord;
  // One edit; once the rack took it, the Voices lane fitting lowered (if it did) go to the dock.
  const load = (loaded: ReturnType<typeof loadedRack>) => {
    session.replaceRack(loaded.rack);
    if (loaded.voices) onVoicesFit?.(loaded.voices);
  };
  const [entries, setEntries] = useState<PresetLibraryEntry[]>([]);
  // The published libraries' presets for this place, listed above the user's own. Read-only.
  const [official, setOfficial] = useState<OfficialPresetGroup[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  // The library preset being loaded: one of those refused is a bug to report (the user's own files are theirs).
  const loading = useRef('');
  const fail = (error: unknown) => setMessage(describePresetError(error));
  const [deleting, setDeleting] = useState<PresetLibraryEntry | null>(null);
  // One of the user's own presets being renamed (also right after "Save a copy", to name the copy).
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  // A moderator's "Update in library", waiting for its confirmation.
  const [updating, setUpdating] = useState<{ library: { id: string; name: string }; id: string; name: string } | null>(null);
  const [moderator, setModerator] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const kind = target?.kind as PresetKind | undefined;
  const moduleId = useSyncExternalStore(session.docStore.subscribe, () => (target ? targetModuleId(rackNow(), target) : undefined));
  // The library preset the module was loaded from: the one a moderator can update with the module's values.
  const loadedFrom = useSyncExternalStore(session.docStore.subscribe, () => (target ? targetLoadedFrom(rackNow(), target) : ''));
  // A module preset library without its module (removed while open) has nothing to list or load.
  const moduleGone = kind === 'module' && !moduleId;
  // Only the latest list request lands, so a slow first fetch never overwrites a later refresh.
  const requestId = useRef(0);
  // Rises when the dialog closes or shows another place: an official preset still on its way then is dropped.
  const visit = useRef(0);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!kind || moduleGone) return;
    const id = ++requestId.current;
    const next = await listOrbiterPresets({ kind, moduleId, signal });
    if (id === requestId.current) setEntries(next);
  }, [kind, moduleId, moduleGone]);

  useEffect(() => {
    // Another library: none of the last one's list or message carries over.
    setEntries([]);
    setOfficial([]);
    setMessage(null);
    setRenaming(null);
    setUpdating(null);
    visit.current += 1;
    if (!open || !target || !kind || moduleGone) return undefined;
    const controller = new AbortController();
    // Offered to moderators only (the server refuses anyone else whatever is shown here).
    if (kind === 'module' && !isDemoReadOnly()) void canUpdateLibraryPresets().then((can) => { if (!controller.signal.aborted) setModerator(can); });
    // The official presets are an extra: when they can't be read, the user's own still list.
    void officialPresets({ kind, moduleId, bodyKind: target.kind === 'body' ? target.body : undefined }).then((groups) => {
      if (!controller.signal.aborted) setOfficial(groups);
    }).catch(() => {});
    // The demo has no account: it lists the official presets and has no library of its own to ask for.
    if (!isDemoReadOnly()) void refresh(controller.signal).catch((error) => {
      if (!controller.signal.aborted) fail(error);
    });
    return () => controller.abort();
    // Target fields and the current module id are the identity of this filtered library.
  }, [open, target, kind, moduleId, refresh, moduleGone]);

  if (!target) return null;
  const title = label(target);
  // The bug form opens with where it happened (library, module, preset), the rules broken, then the words:
  // in that order, so a long refusal cut short by the form keeps what tells us what went wrong.
  const reportUrl = message?.report && loading.current
    ? siteUrl(getCurrentLanguage(), `/feedback/bug?${new URLSearchParams({
      message: [[title, moduleId, loading.current].filter(Boolean).join(' · '), message.report, message.text].join('\n\n'),
    })}`)
    : null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    loading.current = '';
    try {
      await action();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="dark orb-studio__portal-surface" style={{ maxWidth: 560 }}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{tr('description', 'Save, load, import, or export .orb presets.')}</DialogDescription>
        </DialogHeader>

        {moduleGone ? (
          <p style={{ margin: 0 }}>{tr('moduleGone', 'That module is no longer in the rack.')}</p>
        ) : (
        <>
        <div style={{ display: 'flex', gap: 8 }}>
          <Input value={name} maxLength={MAX_NAME_LENGTH} placeholder={tr('namePlaceholder', 'Preset name')} aria-label={tr('namePlaceholder', 'Preset name')} onChange={(event) => setName(event.target.value)} />
          <Button disabled={busy || !name.trim()} onClick={() => void run(async () => {
            await createOrbiterPreset(currentPreset(name, rackNow(), target));
            setName('');
            await refresh();
          })}>{tr('save', 'Save current')}</Button>
        </div>

        <ScrollArea style={{ maxHeight: 300 }}>
          <div style={{ display: 'grid', gap: 8, padding: '4px 12px 4px 4px' }}>
            {official.map((group) => (
              <div key={group.library.id} style={{ display: 'grid', gap: 8 }}>
                <p style={sectionTitle}>{group.library.name}</p>
                {group.presets.map((item) => (
                  <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Button
                      variant="ghost"
                      style={{ flex: 1, justifyContent: 'flex-start' }}
                      disabled={busy}
                      title={item.description || undefined}
                      onClick={() => void run(async () => {
                        const visiting = visit.current;
                        loading.current = `${group.library.id}/${item.id}`;
                        // Read first: the rack is taken as it is when the preset arrives, not as it was at the click.
                        const preset = await officialPreset(group.library, item.id);
                        if (visiting !== visit.current) return;
                        load(loadedRack(rackNow(), target, preset, { library: group.library.id, id: item.id }));
                        onOpenChange(false);
                      })}
                    >{item.name}</Button>
                    {moderator && loadedFrom === `${group.library.id}/${item.id}` && (
                      <Button variant="ghost" disabled={busy} title={tr('updateLibraryHint', "Write this module's values over this library preset")}
                        onClick={() => setUpdating({ library: group.library, id: item.id, name: item.name })}>{tr('updateLibrary', 'Update in library')}</Button>
                    )}
                    <Button variant="ghost" size="icon" aria-label={tr('copyOne', 'Save a copy of {{name}}', { name: item.name })} title={tr('copy', 'Save a copy')} disabled={busy} onClick={() => void run(async () => {
                      const preset = await officialPreset(group.library, item.id);
                      // Named apart from the original, within the user library's own limits, and opened for a name of its own.
                      const suffix = tr('copySuffix', ' copy');
                      const copy = await createOrbiterPreset({ ...preset, name: `${preset.name.trim().slice(0, MAX_NAME_LENGTH - suffix.length)}${suffix}` });
                      // The copy is saved even if the list can't be read again right now.
                      await refresh().catch(() => {});
                      setRenaming({ id: copy.id, name: copy.name });
                      setMessage({ text: tr('copied', 'Saved a copy to your presets.') });
                    })}>
                      <CopyPlus aria-hidden />
                    </Button>
                  </div>
                ))}
              </div>
            ))}
            {official.length > 0 && <p style={sectionTitle}>{tr('mine', 'Mine')}</p>}
            {!entries.length && <p style={{ opacity: 0.72, margin: '12px 0' }}>{tr('empty', 'No presets saved here yet.')}</p>}
            {entries.map((item) => (renaming?.id === item.id && item.document ? (
              <form key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }} onSubmit={(event) => {
                event.preventDefault();
                const next = renaming.name.trim();
                const document = item.document;
                if (!next || !document) return;
                void run(async () => {
                  if (next !== item.name) await replaceOrbiterPreset(item.id, { ...document, name: next });
                  setRenaming(null);
                  await refresh();
                });
              }}>
                <Input autoFocus value={renaming.name} maxLength={MAX_NAME_LENGTH} aria-label={tr('renameOne', 'Rename {{name}}', { name: item.name })}
                  onChange={(event) => setRenaming({ id: item.id, name: event.target.value })} />
                <Button type="submit" variant="ghost" size="icon" aria-label={tr('renameSave', 'Save the name')} title={tr('renameSave', 'Save the name')} disabled={busy || !renaming.name.trim()}>
                  <Check aria-hidden />
                </Button>
                <Button type="button" variant="ghost" size="icon" aria-label={tr('cancel', 'Cancel')} title={tr('cancel', 'Cancel')} onClick={() => setRenaming(null)}>
                  <X aria-hidden />
                </Button>
              </form>
            ) : (
              <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Button
                  variant="ghost"
                  style={{ flex: 1, justifyContent: 'flex-start' }}
                  disabled={busy || !item.document}
                  title={item.document ? undefined : tr('unreadable', 'This version of Orbiters cannot read this preset. You can still export or delete it.')}
                  onClick={() => {
                    if (!item.document) return;
                    loading.current = '';
                    try {
                      load(loadedRack(rackNow(), target, item.document));
                      onOpenChange(false);
                    } catch (error) {
                      fail(error);
                    }
                  }}
                >{item.name}</Button>
                {item.document && (
                  <Button variant="ghost" size="icon" aria-label={tr('renameOne', 'Rename {{name}}', { name: item.name })} title={tr('rename', 'Rename')} disabled={busy} onClick={() => setRenaming({ id: item.id, name: item.name })}>
                    <Pencil aria-hidden />
                  </Button>
                )}
                <Button variant="ghost" size="icon" aria-label={tr('exportOne', 'Export {{name}}', { name: item.name })} title={tr('export', 'Export')} onClick={() => download(item)}>
                  <Download aria-hidden />
                </Button>
                <Button variant="ghost" size="icon" aria-label={tr('deleteOne', 'Delete {{name}}', { name: item.name })} title={tr('delete', 'Delete')} disabled={busy} onClick={() => setDeleting(item)}>
                  <Trash2 aria-hidden />
                </Button>
              </div>
            )))}
          </div>
        </ScrollArea>
        </>
        )}

        {message?.error ? (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden />
            <AlertDescription>
              <p>{message.text}</p>
              {reportUrl && (
                <Button variant="outline" size="sm" asChild>
                  <a href={reportUrl} target="_blank" rel="noopener noreferrer"><Bug aria-hidden /> {tr('report', 'Report bug')}</a>
                </Button>
              )}
            </AlertDescription>
          </Alert>
        ) : message && <p role="status" style={{ margin: 0 }}>{message.text}</p>}
        <input ref={file} type="file" hidden accept=".orb,application/vnd.plantasia.orb,application/json,.json" onChange={(event) => {
          const selected = event.target.files?.[0];
          event.target.value = '';
          if (!selected) return;
          void run(async () => {
            if (selected.size > MAX_FILE_BYTES) throw new PresetLibraryError('presetDocumentTooLarge');
            const read = parsePreset(await selected.text());
            // The library stores names trimmed and at most 80 characters; a hand-named file is fitted.
            const imported = { ...read, name: read.name.trim().slice(0, MAX_NAME_LENGTH) };
            await createOrbiterPreset(imported);
            setMessage({ text: imported.kind === target.kind
              ? tr('imported', 'Preset imported.')
              : tr('importedElsewhere', 'Imported to {{kind}} presets.', { kind: imported.kind }) });
            await refresh();
          });
        }} />
        <DialogFooter style={{ justifyContent: 'space-between' }}>
          <Button variant="ghost" disabled={busy} onClick={() => file.current?.click()}><Upload aria-hidden /> {tr('import', 'Import file')}</Button>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{tr('close', 'Close')}</Button>
        </DialogFooter>
      </DialogContent>
      </Dialog>
      <AlertDialog open={updating !== null} onOpenChange={(next) => !next && setUpdating(null)}>
        <AlertDialogContent className="dark orb-studio__portal-surface">
          <AlertDialogHeader>
            <AlertDialogTitle>{tr('updateLibraryTitle', 'Update “{{name}}” in {{library}}?', { name: updating?.name ?? '', library: updating?.library.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>{tr('updateLibraryDescription', "This module's values as they are now replace this preset's in the library. Its name and place stay. Nobody gets the change until the library is published again from the dashboard.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr('cancel', 'Cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              const item = updating;
              setUpdating(null);
              if (item) void run(async () => {
                // The module as it is at the confirmation, under the library preset's own name.
                await updateLibraryPreset(item.library.id, item.id, currentPreset(item.name, rackNow(), target));
                setMessage({ text: tr('updatedLibrary', 'Updated in {{library}}. Publish it from the dashboard for everyone to get it.', { library: item.library.name }) });
              });
            }}>{tr('updateLibraryConfirm', 'Update preset')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={deleting !== null} onOpenChange={(next) => !next && setDeleting(null)}>
        <AlertDialogContent className="dark orb-studio__portal-surface">
          <AlertDialogHeader>
            <AlertDialogTitle>{tr('deleteTitle', 'Delete “{{name}}”?', { name: deleting?.name ?? ''})}</AlertDialogTitle>
            <AlertDialogDescription>{tr('deleteDescription', 'This removes the preset from your library. Orbiters that loaded it keep their copied values.')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr('cancel', 'Cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              const item = deleting;
              setDeleting(null);
              if (item) void run(async () => {
                await deleteOrbiterPreset(item.id);
                await refresh();
              });
            }}>{tr('deleteConfirm', 'Delete preset')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
