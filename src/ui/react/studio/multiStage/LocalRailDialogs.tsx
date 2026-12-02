/**
 * @file src/ui/react/studio/multiStage/LocalRailDialogs.tsx
 * @description The local rail's two dialogs.
 *
 * The MISSING list — what the rail's "N missing" counter opens: every remembered file the disk no
 * longer has where it was, a Locate per row, and one "Search a folder" for all of them. Not an
 * error dialog: it never interrupts playback and can be left half-done.
 *
 * The AIFF question — the one thing an import asks. A browser that cannot play AIFF (Chrome,
 * Firefox) gets a WAV copy of each file, but only once the person agrees; one question per drop,
 * however many AIFF files it carried. Everything else dropped is analysed in the background, and
 * the rail's header says so in a line.
 *
 * Library components: `Dialog`, `AlertDialog`, `Button`.
 */
import {
  AlertDialog,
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
} from 'plantasia.space-design/react';
import type { LocalRailProps } from './localRail';

type TFn = (key: string, opts?: Record<string, unknown>) => string;

const MUTED = 'var(--color-muted-foreground, rgba(255,255,255,0.55))';
const ROW_BORDER = '1px solid color-mix(in oklab, var(--color-foreground, #ffffff) 10%, transparent)';

export function LocalMissingDialog({ rail, t }: { rail: LocalRailProps; t: TFn }) {
  const count = rail.missingEntries.length;
  return (
    <Dialog open={rail.missingOpen} onOpenChange={(open) => rail.onSetMissingOpen(open)}>
      <DialogContent className="dark orb-studio__portal-surface" style={{ maxWidth: 520 }}>
        <DialogHeader>
          <DialogTitle>{t('studio.local.missingDialog.title', { count })}</DialogTitle>
          <DialogDescription>{t('studio.local.missingDialog.lead')}</DialogDescription>
        </DialogHeader>
        <div style={{ display: 'flex', flexDirection: 'column', maxHeight: '50vh', overflowY: 'auto' }}>
          {rail.missingEntries.map((entry) => (
            <div
              key={entry.id}
              style={{ display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center', gap: 12, padding: '9px 0', borderTop: ROW_BORDER }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.name}</div>
                {entry.folder ? (
                  <div style={{ fontSize: 11, color: MUTED, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.folder}</div>
                ) : null}
              </div>
              <Button variant="outline" size="sm" onClick={() => rail.onAction(entry.id, 'locate')}>
                {t('studio.local.missingDialog.locate')}
              </Button>
            </div>
          ))}
        </div>
        <DialogFooter style={{ alignItems: 'center', gap: 10 }}>
          <Button variant="outline" onClick={() => rail.onSearchFolder()} disabled={count === 0}>
            {t('studio.local.missingDialog.searchAll', { count })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Names shown in the AIFF question before the rest are counted. */
const AIFF_NAMES_SHOWN = 4;

export function LocalAiffDialog({ rail, t }: { rail: LocalRailProps; t: TFn }) {
  const names = rail.aiffAsk?.names ?? [];
  const count = names.length;
  const shown = names.slice(0, AIFF_NAMES_SHOWN);
  const more = count - shown.length;
  return (
    // Closing it any other way (Escape, the overlay) is the safe answer: nothing is written.
    <AlertDialog open={count > 0} onOpenChange={(open: boolean) => { if (!open) rail.onAiffAnswer(false); }}>
      <AlertDialogContent className="dark orb-studio__portal-surface" style={{ maxWidth: 480 }}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('studio.local.aiffDialog.title', { count })}</AlertDialogTitle>
          <AlertDialogDescription>{t('studio.local.aiffDialog.lead', { count })}</AlertDialogDescription>
        </AlertDialogHeader>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {shown.map((name, i) => (
            <div
              key={`${i}-${name}`}
              style={{ fontSize: 13, padding: '7px 0', borderTop: ROW_BORDER, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            >
              {name}
            </div>
          ))}
          {more > 0 ? (
            <div style={{ fontSize: 12, color: MUTED, padding: '7px 0', borderTop: ROW_BORDER }}>
              {t('studio.local.aiffDialog.more', { count: more })}
            </div>
          ) : null}
        </div>
        {/* Plain buttons, not `AlertDialogAction`: the library paints that one destructive, and
            nothing here is destroyed (see the offline dialog). */}
        <AlertDialogFooter style={{ gap: 8 }}>
          <Button variant="ghost" onClick={() => rail.onAiffAnswer(false)}>
            {t('studio.local.aiffDialog.skip', { count })}
          </Button>
          <Button onClick={() => rail.onAiffAnswer(true)}>{t('studio.local.aiffDialog.convert', { count })}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
