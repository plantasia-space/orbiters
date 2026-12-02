/**
 * @file src/ui/react/studio/shell/PhoneStudioNote.tsx
 * @description A calm note on a phone: the Studio works best on a computer.
 *
 * A phone can edit, but it has less memory, and a big Orbiter may make the page reload. Said every
 * time the Studio opens on a phone (mounting the shell is opening it), once the Orbiter is there to
 * edit (never stacked on the first load), until "Don't show again" is ticked, which this device
 * remembers.
 * Information, not a warning: no red, no device names. Never on a computer, nor where nothing can
 * be edited (the demo, offline).
 *
 * Library components: `AlertDialog`, `Checkbox`, `Label`, `Button` (the library's AlertDialogAction
 * is always the destructive red, wrong for a note).
 */
import { useId, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Checkbox,
  Label,
} from 'plantasia.space-design/react';
import { isMobileDevice } from '../../../../config/Constants';
import { isDemoReadOnly, isOfflineReadOnly } from '../../../../offline/offlineMode';
import { getT } from '../../../../i18n/index';
import { PERF_BUILD, PERF_ON } from '../../../../perf/perf';
import { hidePhoneNote, readPhoneNoteHidden } from '../session/studioViewMemory';

const tr = (key: string, defaultValue: string) => getT()(`studio.phoneNote.${key}`, { defaultValue }) as string;

export function PhoneStudioNote({ editable }: { editable: boolean }) {
  // Per device, so read once. A benchmark measures the Studio without it.
  const [due, setDue] = useState(() => isMobileDevice() && !(PERF_BUILD && PERF_ON) && !readPhoneNoteHidden());
  const [hide, setHide] = useState(false);
  // Once shown it stays until answered: the Orbiter reloading underneath does not blink it away.
  const shown = useRef(false);
  const ok = useRef<HTMLButtonElement>(null);
  const boxId = useId();
  if (!due || isDemoReadOnly() || isOfflineReadOnly()) return null;
  if (!shown.current && !editable) return null;
  shown.current = true;
  const close = () => {
    if (hide) hidePhoneNote();
    setDue(false);
  };
  return (
    <AlertDialog open onOpenChange={(next) => { if (!next) close(); }}>
      <AlertDialogContent
        className="dark orb-studio__portal-surface"
        // "Got it" takes the first focus: a stray Enter must not tick the box.
        onOpenAutoFocus={(e) => { e.preventDefault(); ok.current?.focus(); }}
      >
        {/* Left on a phone too: the library centres a dialog's header below its small breakpoint. */}
        <AlertDialogHeader style={{ textAlign: 'left' }}>
          <AlertDialogTitle>{tr('title', 'The Studio works best on a computer')}</AlertDialogTitle>
          <AlertDialogDescription>
            {tr('body', 'You can edit here, but a phone has less memory: a big Orbiter may make the page reload. Your work is saved as you go.')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Label htmlFor={boxId}>
          <Checkbox id={boxId} checked={hide} onCheckedChange={(value: unknown) => setHide(value === true)} />
          {tr('hide', "Don't show again")}
        </Label>
        <AlertDialogFooter>
          <Button ref={ok} onClick={close}>{tr('ok', 'Got it')}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
