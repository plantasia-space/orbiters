/**
 * @file src/ui/react/regions/SnapshotMenu.tsx
 * @description The header's snapshot menu: the voice's slots, each recalling the play state it
 * holds, storing where the voice stands now, or taking a name; the glide time a recall travels over;
 * and the keys that do the same from the keyboard. Two rows to start, more as the player adds them
 * (up to the ten keys of the number row); a slot that holds a snapshot is always shown.
 *
 * The camera carries the slot the voice stands at as a small number; while a glide from a slot
 * travels, the number is the slot it travels to, in the warning ink, over a bar that fills in the
 * glide time (a CSS animation: nothing runs per frame here).
 *
 * The design library's `CornerButton` + `Popover`, as the settings menu beside it; rows are its
 * `Button`s, a slot's number its `Badge`, a name being edited its `Input`, the glide time its
 * `ValueSlider`, the keys its `Kbd`.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Badge, Button, CornerButton, Input, Kbd, Popover, PopoverContent, PopoverTrigger } from 'plantasia.space-design/react';
import { ValueSlider } from 'plantasia.space-design/react/arrow';
import { Camera, Check, Pencil, Plus, Save } from 'lucide-react';
import { useEngineSnapshots } from '../engine/EngineContext';
import { MAX_GLIDE_MS, SNAPSHOT_SLOT_COUNT, slotNumber } from '../../../input/playSnapshot';
import { MAX_SNAPSHOT_NAME_LENGTH } from '../../../api/playSnapshotService';
import { getT } from '../../../i18n/index';
import { usePortalContainer } from '../PortalContainerProvider';
import { useStageSize } from './stageSize';

const formatSeconds = (value: number) => `${value.toFixed(1)} s`;
/** The keys as this keyboard prints them. */
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
const OPTION = MAC ? '⌥' : 'Alt';
const SHIFT = MAC ? '⇧' : 'Shift';
/** Rows shown before the player adds any. */
const FIRST_ROWS = 2;

export function SnapshotMenu() {
  const t = getT();
  const snapshots = useEngineSnapshots();
  const { slots } = snapshots;
  const portalContainer = usePortalContainer();
  const { navCollapsed } = useStageSize();
  const kept = useSyncExternalStore(slots.subscribe, slots.list);
  const glideSec = useSyncExternalStore(slots.subscribe, slots.glideSec);
  const glide = useSyncExternalStore(snapshots.subscribeRecall, snapshots.glide);
  const standing = useSyncExternalStore(snapshots.subscribeRecall, snapshots.standingSlot);
  const glidingTo = glide?.slot ?? -1;
  // How many rows the player has asked for; every slot up to the last that holds one is shown anyway.
  const [added, setAdded] = useState(FIRST_ROWS);
  const lastKept = kept.reduce((last, entry, slot) => (entry ? slot : last), -1);
  const rows = Math.min(SNAPSHOT_SLOT_COUNT, Math.max(added, lastKept + 1));
  const [open, setOpen] = useState(false);
  // The slot that holds where the voice stands: read when the menu opens and whenever the slots or
  // the voice change while it is open (the play state moves all the time, and nothing here needs to
  // follow it while the menu is shut), then the slot last recalled, which is where the voice stands
  // or is gliding to.
  const [current, setCurrent] = useState(-1);
  useEffect(() => {
    if (open) setCurrent(snapshots.current());
  }, [open, kept, snapshots]);
  // Then, as the camera: the slot a glide travels to, or the one the voice stands at (none once it
  // moves away), whether recalled or stored here or from the keyboard.
  useEffect(() => snapshots.subscribeRecall(() => {
    setCurrent(snapshots.glide()?.slot ?? snapshots.standingSlot());
  }), [snapshots]);
  // Opening is also when the slots are wanted: read from the platform the first time.
  useEffect(() => {
    if (open) void slots.load();
  }, [open, slots]);
  // The slot whose name is being edited, and the name as typed so far.
  const [renaming, setRenaming] = useState<{ slot: number; name: string } | null>(null);
  useEffect(() => {
    if (!open) setRenaming(null);
  }, [open]);
  const keepName = () => {
    if (renaming) snapshots.rename(renaming.slot, renaming.name);
    setRenaming(null);
  };

  const gliding = glidingTo >= 0;
  const shownSlot = gliding ? glidingTo : standing;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <CornerButton
          kind="kick"
          icon={<Camera />}
          className={gliding ? 'orbiters-react-ui__snapshot-gliding' : undefined}
          aria-label={gliding
            ? t('snapshots.gliding', { number: slotNumber(glidingTo) })
            : standing >= 0 ? t('snapshots.standing', { number: slotNumber(standing) }) : t('snapshots.button')}
          dropIndicator="down"
        >
          {shownSlot >= 0 && (
            <span className="orbiters-react-ui__snapshot-indicator" aria-hidden="true">
              {slotNumber(shownSlot)}
              {glide && (
                // One element per glide, so a new glide starts its bar again.
                <span
                  key={glide.startedAt}
                  className="orbiters-react-ui__snapshot-progress"
                  style={{ animationDuration: `${glide.durationMs}ms`, animationDelay: `${glide.startedAt - Date.now()}ms` }}
                />
              )}
            </span>
          )}
        </CornerButton>
      </PopoverTrigger>
      <PopoverContent
        align={navCollapsed ? 'center' : 'start'}
        side="bottom"
        className="orbiters-react-ui__sync-settings"
        container={portalContainer ?? undefined}
        // Escape while a name is being edited leaves the name as it was, and the menu open.
        onEscapeKeyDown={(e) => {
          if (!renaming) return;
          e.preventDefault();
          setRenaming(null);
        }}
        // The glide value box opens the on-screen keypad, a dialog portalled outside this popover:
        // keep the menu open under it, as the settings menu does.
        onFocusOutside={(e) => {
          if ((e.target as HTMLElement | null)?.closest?.('.ps-numkbd-dialog')) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          const el = e.target as HTMLElement | null;
          if (el?.closest?.('.ps-numkbd-dialog, [data-slot="dialog-overlay"]')) e.preventDefault();
        }}
      >
        {kept.slice(0, rows).map((entry, slot) => {
          const number = slotNumber(slot);
          const isCurrent = slot === current;
          const tone = slot === glidingTo ? 'warning' : isCurrent ? 'positive' : 'neutral';
          const badge = <Badge variant={entry ? 'default' : 'outline'} tone={tone}>{number}</Badge>;
          if (renaming?.slot === slot) {
            return (
              <div key={slot} className="orbiters-react-ui__sync-settings-row">
                {badge}
                <Input
                  autoFocus
                  className="orbiters-react-ui__snapshot-name"
                  value={renaming.name}
                  maxLength={MAX_SNAPSHOT_NAME_LENGTH}
                  placeholder={t('snapshots.slot', { number })}
                  aria-label={t('snapshots.nameField', { number })}
                  onChange={(e) => setRenaming({ slot, name: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') keepName(); }}
                />
                <Button variant="ghost" size="icon" aria-label={t('snapshots.keepName')} onClick={keepName}>
                  <Check />
                </Button>
              </div>
            );
          }
          return (
            <div key={slot} className="orbiters-react-ui__sync-settings-row">
              <Button
                variant={isCurrent ? 'secondary' : 'ghost'}
                size="sm"
                disabled={!entry}
                aria-label={t('snapshots.recall', { number })}
                aria-current={isCurrent ? 'true' : undefined}
                className="orbiters-react-ui__snapshot-recall"
                // A recall that lands makes the slot the current one (heard above); a refused one leaves it.
                onClick={() => snapshots.recallSlot(slot)}
              >
                {badge}
                <span className="orbiters-react-ui__snapshot-label">
                  {entry ? entry.name ?? t('snapshots.slot', { number }) : t('snapshots.empty')}
                </span>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={!entry}
                aria-label={t('snapshots.renameTo', { number })}
                onClick={() => setRenaming({ slot, name: entry?.name ?? '' })}
              >
                <Pencil />
              </Button>
              <Button variant="ghost" size="icon" aria-label={t('snapshots.storeTo', { number })} onClick={() => snapshots.save(slot)}>
                <Save />
              </Button>
            </div>
          );
        })}
        {rows < SNAPSHOT_SLOT_COUNT && (
          <Button variant="ghost" size="sm" className="orbiters-react-ui__snapshot-add" onClick={() => setAdded(rows + 1)}>
            <Plus />
            {t('snapshots.addSlot')}
          </Button>
        )}
        <div className="orbiters-react-ui__sync-settings-block">
          <span className="orbiters-react-ui__sync-settings-rowlabel">{t('snapshots.glide')}</span>
          <ValueSlider
            className="orbiters-react-ui__sync-settings-offset-row"
            label={t('snapshots.glide')}
            value={glideSec}
            min={0}
            max={MAX_GLIDE_MS / 1000}
            step={0.1}
            precision={1}
            defaultValue={0}
            format={formatSeconds}
            onValueChange={slots.setGlideSec}
            onValueCommit={slots.setGlideSec}
          />
        </div>
        {!navCollapsed && (
          <div className="orbiters-react-ui__snapshot-keys">
            <span><Kbd>{OPTION}</Kbd> <Kbd>1</Kbd> {t('snapshots.keysRecall')}</span>
            <span><Kbd>{OPTION}</Kbd> <Kbd>{SHIFT}</Kbd> <Kbd>1</Kbd> {t('snapshots.keysStore')}</span>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
