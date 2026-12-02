/**
 * @file src/ui/react/regions/CaptureDialog.tsx
 * @description The RECORD flow — the capture-format picker dialog (ported from the legacy
 * `ButtonGroup.showCapturePresetModal`). Opened by the Transport RECORD button via
 * `captureDialogStore`; the user picks a fixed aspect ratio (persisted) then clicks "Record in a new
 * window", which opens the capture window (`openCaptureWindow`) — the SAME capture engine the legacy
 * flow used. Besides the presets, "Custom" opens the window unlocked: the size is set THERE (its own
 * size panel, by dragging or by numbers), the one place a custom size is chosen, and it locks on Record. Recording starts ONLY from the CTA (a user gesture, so `window.open` isn't blocked),
 * never as a side effect of selecting an aspect.
 */
import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Button,
  FourCornerCard,
} from 'plantasia.space-design/react';
import { Scaling } from 'lucide-react';
import { useEngine } from '../engine/EngineContext';
import { useEngineSubscription, type EngineSubscribable } from '../engine/useEngineSubscription';
import {
  CAPTURE_ASPECTS,
  clampCustomCaptureSide,
  customCaptureId,
  getCaptureAspect,
  getLastCustomCaptureId,
  parseCustomCaptureId,
  setCaptureAspect,
} from '../../../export/captureSettings';
import { openCaptureWindow } from '../../../export/captureWindow';
import notifications from '../../../core/AppNotifications';
import { getT } from '../../../i18n/index';
import { isCaptureDialogOpen, closeCaptureDialog, subscribeCaptureDialog, getCaptureDialogVoiceId } from './captureDialogStore';
import { usePortalContainer } from '../PortalContainerProvider';

/** Stable identity for `useEngineSubscription` (re-render the dialog on open/close). */
const CAPTURE_DIALOG_SUBSCRIBABLE: EngineSubscribable = { subscribe: subscribeCaptureDialog };

const PREVIEW_MAX_PX = 34;
/** The option that opens an unlocked window sized in the window itself (its format id is `<w>:<h>`). */
const CUSTOM_OPTION = 'custom';

/** Where a Custom window starts: the last custom size used, or else this window's own size. */
function customStartId() {
  return getLastCustomCaptureId()
    ?? customCaptureId(clampCustomCaptureSide(window.innerWidth), clampCustomCaptureSide(window.innerHeight));
}

function previewSize(width: number, height: number) {
  const w = Number(width) || 1;
  const h = Number(height) || 1;
  return {
    width: Math.round(w >= h ? PREVIEW_MAX_PX : Math.max(12, (w / h) * PREVIEW_MAX_PX)),
    height: Math.round(h >= w ? PREVIEW_MAX_PX : Math.max(12, (h / w) * PREVIEW_MAX_PX)),
  };
}

export function CaptureDialog() {
  useEngineSubscription(CAPTURE_DIALOG_SUBSCRIBABLE);
  const { voiceId, transport } = useEngine();
  const portalContainer = usePortalContainer();
  // Every tile mounts a CaptureDialog, but capture is single-focus. Only the dialog whose
  // voice OPENED the record flow renders, so one RECORD click no longer pops all N dialogs at once.
  // (null === null for single-orbiter, so its one dialog always matches.)
  const open = isCaptureDialogOpen() && getCaptureDialogVoiceId() === voiceId;
  const t = getT();

  // `selected` is a preset id, or CUSTOM_OPTION (the stored format is then a custom size).
  const [selected, setSelected] = useState<string>(() => (parseCustomCaptureId(getCaptureAspect()) ? CUSTOM_OPTION : getCaptureAspect()));
  const customActive = selected === CUSTOM_OPTION;

  const onRecord = () => {
    // Recording opens a separate window; quiet the WHOLE source realm here so the user focuses on what's
    // being recorded rather than every other stage/feed-card still sounding in their ears (product call:
    // pause all, not just the one whose RECORD was pressed — applies to a collection AND the shared feed
    // realm where several cards can play at once). Single-orbiter = the one voice, byte-identical. Pause
    // only a voice that is actually playing, so a stopped stage isn't flipped into a spurious paused state.
    transport.pauseEveryVoice();
    // Synchronous within the click handler → keeps the user gesture so `window.open` isn't blocked.
    // Pass this dialog's voice so an embedded host (feed realm) can target the right track.
    // The id the window opens at: the preset, or the clamped custom size (remembered for next time).
    // A custom window opens UNLOCKED: its own size panel keeps sizing live until Record is pressed.
    const formatId = customActive ? setCaptureAspect(customStartId()) : selected;
    const captureWindow = openCaptureWindow(formatId, { voiceId, freeSizing: customActive });
    if (!captureWindow) {
      notifications.showToast(t('capture.windowBlocked'), 'warning', 4000);
    }
    closeCaptureDialog();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) closeCaptureDialog();
      }}
    >
      <DialogContent className="orbiters-capture-dialog" data-ui-interactive container={portalContainer ?? undefined}>
        <DialogHeader>
          <DialogTitle>{t('capture.presetTitle')}</DialogTitle>
        </DialogHeader>
        <p className="orbiters-capture-dialog__description">{t('capture.presetDescription')}</p>
        <div
          className="orbiters-capture-dialog__options"
          role="radiogroup"
          aria-label={t('capture.presetTitle')}
        >
          {CAPTURE_ASPECTS.map((format) => {
            const active = format.id === selected;
            const preview = previewSize(format.width, format.height);
            return (
              <button
                key={format.id}
                type="button"
                role="radio"
                aria-checked={active}
                className="orbiters-capture-dialog__option"
                data-active={active || undefined}
                onClick={() => setSelected(setCaptureAspect(format.id))}
              >
                {/* Brand corner-bracket card: success-green corners when selected, the neutral
                    border token otherwise (FourCornerCard from the design kit). */}
                <FourCornerCard
                  cornerColors={active ? 'var(--highlight)' : 'var(--color-border)'}
                  className="orbiters-capture-dialog__option-card"
                  contentClassName="orbiters-capture-dialog__option-content"
                  // The corner colour is the "this format is selected" signal, so it has to be
                  // readable at rest rather than only while the pointer is over the option.
                  alwaysShowCorners
                >
                  <span className="orbiters-capture-dialog__option-preview-row" aria-hidden="true">
                    <span
                      className="orbiters-capture-dialog__option-preview"
                      style={{ width: `${preview.width}px`, height: `${preview.height}px` }}
                    />
                  </span>
                  <span className="orbiters-capture-dialog__option-title">{format.id}</span>
                  <span className="orbiters-capture-dialog__option-meta">{`${format.width}×${format.height}`}</span>
                </FourCornerCard>
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={customActive}
            className="orbiters-capture-dialog__option"
            data-active={customActive || undefined}
            onClick={() => setSelected(CUSTOM_OPTION)}
          >
            <FourCornerCard
              cornerColors={customActive ? 'var(--highlight)' : 'var(--color-border)'}
              className="orbiters-capture-dialog__option-card"
              contentClassName="orbiters-capture-dialog__option-content"
              alwaysShowCorners
            >
              <span className="orbiters-capture-dialog__option-preview-row" aria-hidden="true">
                <Scaling size={20} />
              </span>
              <span className="orbiters-capture-dialog__option-title">{t('capture.customTitle')}</span>
              <span className="orbiters-capture-dialog__option-meta">{t('capture.customMeta')}</span>
            </FourCornerCard>
          </button>
        </div>
        <div className="orbiters-capture-dialog__footer">
          <Button variant="ghost" onClick={() => closeCaptureDialog()}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="successOutlined"
            onClick={onRecord}
            title={t('capture.recordCtaTitle')}
            aria-label={t('capture.recordCtaTitle')}
          >
            <span className="orbiters-capture-dialog__rec-dot" aria-hidden="true" />
            {t('capture.recordCta')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
